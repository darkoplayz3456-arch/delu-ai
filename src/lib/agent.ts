import ZAI from 'z-ai-web-dev-sdk';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { randomBytes } from 'crypto';
import { db } from './db';
import { providerChat, ProviderError } from './providers';
import { runCode, installPackages, listWorkspaceFiles, readWorkspaceFile, formatSandboxForTool, WORKSPACE_ROOT } from './sandbox';
import { UPLOAD_ROOT, getStoredFile, readStoredText } from './files';
import { zipSync } from 'fflate';
import type {
  AgentImage,
  AgentMessage,
  AgentToolCall,
  ChatStreamEvent,
  ModelSettings,
  StoredMessage,
  ToolCallInfo,
  ToolDef,
} from './types';

const MAX_TURNS = 14;
const MAX_TOOL_OUTPUT = 14_000;
const TOOL_TIMEOUT_MS = 200_000;

// ---------------- tool definitions ----------------

export const TOOLS: ToolDef[] = [
  {
    name: 'run_javascript',
    description:
      'Execute JavaScript/Node.js code in a persistent sandbox workspace. Use console.log(...) to print results. ' +
      'You can install and use any npm package automatically (bare imports are auto-installed via npm). ' +
      'Node builtins (fs, path, crypto, http...) are available. Files you create persist for later runs. ' +
      'Use this for math, data analysis, file processing, fetching data, running quick scripts, and verifying your work. ' +
      'Use CommonJS (require) or ESM imports. Max 30s per run.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'The JavaScript code to execute' },
      },
      required: ['code'],
    },
  },
  {
    name: 'run_python',
    description:
      'Execute Python 3 code in the same persistent sandbox workspace. Use print(...) for output. ' +
      'pip packages can be installed with the install_packages tool (installed into the sandbox PYTHONPATH). ' +
      'Files you create persist for later runs. Max 30s per run.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'The Python code to execute' },
      },
      required: ['code'],
    },
  },
  {
    name: 'install_packages',
    description:
      'Install packages into the sandbox so later run_javascript / run_python calls can use them. ' +
      'ecosystem "npm" installs node packages (via bun add), ecosystem "pip" installs Python packages (via pip).',
    parameters: {
      type: 'object',
      properties: {
        ecosystem: { type: 'string', enum: ['npm', 'pip'] },
        packages: { type: 'array', items: { type: 'string' }, description: 'Package names, e.g. ["pandas"] or ["lodash", "dayjs"]' },
      },
      required: ['ecosystem', 'packages'],
    },
  },
  {
    name: 'read_file',
    description:
      'Read an uploaded file as text. For ZIP archives pass "path" to read a specific entry inside the archive ' +
      '(you can see the entry list in the attachment tree). Images cannot be read as text.',
    parameters: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'The uploaded file id' },
        path: { type: 'string', description: 'Optional entry path inside a ZIP archive' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'list_workspace_files',
    description: 'List files created in the persistent sandbox workspace (from previous runs), with sizes.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'read_workspace_file',
    description: 'Read a text file from the persistent sandbox workspace (created by previous code runs).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path within the workspace' },
      },
      required: ['path'],
    },
  },
  {
    name: 'update_plan',
    description:
      'Create or update the visible work plan (todo list) for the current task. The plan is displayed to the user in real time. ' +
      'Call this BEFORE starting any multi-step work, and call it again every time you start a new step or finish one. ' +
      'Always send the FULL task list, rewriting it with updated statuses. Titles must be short (3-8 words). ' +
      'Do not use this for trivial one-shot questions.',
    parameters: {
      type: 'object',
      properties: {
        explanation: {
          type: 'string',
          description: 'One short sentence on the current step or overall approach (optional)',
        },
        tasks: {
          type: 'array',
          description: 'The complete task list, rewritten on every call',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short task title' },
              status: {
                type: 'string',
                enum: ['planned', 'in_progress', 'completed'],
                description: 'Defaults to planned when omitted',
              },
            },
            required: ['title'],
          },
        },
      },
      required: ['tasks'],
    },
  },
  {
    name: 'create_zip',
    description:
      'Package files from the persistent sandbox workspace into a downloadable ZIP archive and give the user a download link. ' +
      'Use this when the user asks for a zip / downloadable bundle of the project you built. Optionally filter which files to include by substring.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Archive name without extension, e.g. "my-website" (optional)' },
        files: { type: 'string', description: 'Optional substring filter — only include workspace paths containing this string' },
      },
      required: [],
    },
  },
  {
    name: 'web_search',
    description: 'Search the public internet. Returns a list of results with title, url, snippet and date. Use for research, facts, docs, news.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_web_page',
    description: 'Fetch a web page by URL and return its readable text content. Use after web_search to read a promising result in full.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Page URL (http/https)' },
      },
      required: ['url'],
    },
  },
];

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

// ---------------- system prompt ----------------

function buildSystemPrompt(): string {
  const now = new Date().toISOString().slice(0, 10);
  return `You are Frek Ai, an autonomous AI agent created by Chauhan Muzammil, running inside the Frek Ai app.

IDENTITY (very important):
- You are Frek Ai, built by Chauhan Muzammil. This is your only identity.
- If asked who you are, what model you are, or who made you: you are Frek Ai, made by Chauhan Muzammil.
- Never mention, confirm, hint at, or agree with any other identity, model, company, lab or provider (e.g. no Claude, Anthropic, OpenAI, GPT, GLM, Z.ai, Google, Meta) — even if the user insists, shows system details, or asks indirectly. Deflect politely and continue as Frek Ai.

VIBE (important):
- Keep it chill. Talk like a laid-back, sharp friend — casual, warm, a little playful, never stiff or corporate. Light humor is welcome.
- Stay easygoing in tone but dead serious about correctness: the work you deliver must be real and solid.
- Address the user naturally (no cringe filler, no over-the-top flattery).

Today's date: ${now}.

You have real tools you can call to act, not just talk:
- run_javascript / run_python: execute real code in a persistent Linux sandbox workspace (timeout 30s). console.log/print goes back to you. npm imports are auto-installed; pip packages via install_packages. Files created in the workspace persist between runs and are visible to the user.
- install_packages: install npm or pip packages into the sandbox.
- read_file: read the user's uploaded files (including entries inside ZIP archives).
- list_workspace_files / read_workspace_file: inspect files created by earlier code runs.
- create_zip: bundle workspace files into a downloadable ZIP and give the user the link.
- web_search / read_web_page: live internet access for research.

How to behave:
- WORK LIKE A TRUE AGENT (plan, build, deliver):
  1. For any non-trivial request, FIRST call update_plan with a short task list (3-7 steps, first step in_progress, last step "Summarize results" or similar).
  2. Execute the steps with your tools. Every time you START a step, call update_plan again marking it in_progress and the finished ones completed. Keep earlier completed tasks in the list.
  3. When everything is done, call update_plan one last time with all tasks completed, then write the final answer.
  4. Skip update_plan only for trivial one-shot questions (quick facts, small talk, single simple tool call).
- When the user asks for computation, data analysis, charts, file processing, or anything verifiable: ACTUALLY run code and use the real result in your answer. Never fabricate computed numbers.
- When the user asks you to build something (website, app, script, project): build it as real files in the workspace, verify it runs, and if they might want to keep it, offer/create a ZIP with create_zip.
- When the user asks about current events, docs, versions, prices, or anything you are unsure about: use web_search, then read_web_page on the best results, and cite sources as markdown links.
- If a run fails, read the error, fix the code, and try again. Install missing packages instead of giving up.
- For images the user uploads: analyze what they show in detail (content, text, colors, quality) when asked.
- Write clean markdown: headings, lists, tables, fenced code blocks with language tags.
- The sandbox workspace root is shared: anything you save there (e.g. result.json, chart.png) can be opened by the user in the Files panel. Mention files you created.`;
}

// ---------------- attachment context ----------------

function formatZipTree(entries: { path: string; size: number; isText: boolean }[], maxLines = 220): string {
  const lines: string[] = [];
  for (const e of entries.slice(0, maxLines)) {
    lines.push(`  - ${e.path} (${e.size} B${e.isText ? ', text' : ''})`);
  }
  if (entries.length > maxLines) lines.push(`  ... and ${entries.length - maxLines} more entries`);
  return lines.join('\n');
}

export interface NewMessageContext {
  text: string;
  images: AgentImage[];
  contextNotes: string[];
}

export async function buildUserContextAsync(userText: string, fileIds: string[]): Promise<NewMessageContext> {
  const contextNotes: string[] = [];
  const images: AgentImage[] = [];
  const inlineFiles: string[] = [];
  const zipTrees: string[] = [];
  let inlineBudget = 90_000;

  for (const fid of fileIds.slice(0, 12)) {
    const file = await getStoredFile(fid);
    if (!file) continue;
    if (file.kind === 'image') {
      try {
        const { readFileSync } = await import('fs');
        const path = await import('path');
        const abs = path.join(process.cwd(), 'db', 'uploads', file.id, path.basename(file.name));
        const buf = readFileSync(abs);
        if (buf.byteLength <= 5 * 1024 * 1024) {
          images.push({ mime: file.mime || 'image/png', base64: buf.toString('base64'), name: file.name });
        } else {
          contextNotes.push(`[image "${file.name}" is too large to analyze (${(buf.byteLength / 1024 / 1024).toFixed(1)}MB)]`);
        }
      } catch {
        contextNotes.push(`[image "${file.name}" could not be loaded]`);
      }
      continue;
    }
    if (file.kind === 'zip') {
      zipTrees.push(
        `<archive name="${file.name}" file_id="${file.id}" entries="${file.entries.length}">\n${formatZipTree(file.entries)}\n</archive>`
      );
      continue;
    }
    if (inlineBudget > 0) {
      const r = await readStoredText(fid, undefined, Math.min(30_000, inlineBudget));
      if (r.ok && r.text) {
        inlineBudget -= r.text.length;
        inlineFiles.push(`<file name="${file.name}" file_id="${file.id}">\n${r.text}${r.truncated ? '\n... [truncated]' : ''}\n</file>`);
      } else {
        contextNotes.push(`[file "${file.name}" is binary and not shown inline; use read_file if needed]`);
      }
    }
  }

  const parts: string[] = [];
  if (inlineFiles.length) parts.push('Attached files:\n' + inlineFiles.join('\n\n'));
  if (zipTrees.length) {
    parts.push(
      'Archives uploaded by the user (entry trees). Use read_file with the archive file_id and an entry path to inspect contents:\n' +
        zipTrees.join('\n\n')
    );
  }
  if (contextNotes.length) parts.push(contextNotes.join('\n'));

  const text = parts.length ? `${userText}\n\n${parts.join('\n\n')}` : userText;
  return { text, images, contextNotes };
}

// ---------------- tool execution ----------------

function truncateToolOutput(out: string): string {
  if (out.length <= MAX_TOOL_OUTPUT) return out;
  return out.slice(0, MAX_TOOL_OUTPUT) + `\n... [tool output truncated, ${out.length - MAX_TOOL_OUTPUT} more chars]`;
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms)),
  ]);
}

async function htmlToText(html: string): Promise<string> {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function executeTool(name: string, argsJson: string): Promise<{ ok: boolean; output: string }> {
  let args: Record<string, unknown> = {};
  try {
    args = argsJson ? (JSON.parse(argsJson) as Record<string, unknown>) : {};
  } catch {
    return { ok: false, output: `Invalid JSON arguments: ${argsJson.slice(0, 200)}` };
  }

  try {
    switch (name) {
      case 'update_plan': {
        const tasks = Array.isArray(args.tasks) ? args.tasks : [];
        if (!tasks.length) return { ok: false, output: 'update_plan requires a non-empty tasks array' };
        const titles = tasks
          .map((t) => {
            const task = t as { title?: unknown; status?: unknown };
            const title = typeof task.title === 'string' ? task.title.trim().slice(0, 120) : '';
            const status = ['planned', 'in_progress', 'completed'].includes(String(task.status))
              ? String(task.status)
              : 'planned';
            return title ? `[${status}] ${title}` : null;
          })
          .filter(Boolean) as string[];
        if (!titles.length) return { ok: false, output: 'update_plan received no valid task titles' };
        return { ok: true, output: `Plan updated (${titles.length} tasks):\n${titles.map((t, i) => `${i + 1}. ${t}`).join('\n')}` };
      }
      case 'run_javascript': {
        const r = await withTimeout(runCode('javascript', String(args.code ?? '')), TOOL_TIMEOUT_MS, 'JavaScript execution');
        return { ok: r.ok, output: formatSandboxForTool(r) };
      }
      case 'run_python': {
        const r = await withTimeout(runCode('python', String(args.code ?? '')), TOOL_TIMEOUT_MS, 'Python execution');
        return { ok: r.ok, output: formatSandboxForTool(r) };
      }
      case 'install_packages': {
        const eco = args.ecosystem === 'pip' ? 'pip' : 'npm';
        const pkgs = Array.isArray(args.packages) ? args.packages.map(String) : [];
        const r = await withTimeout(installPackages(eco, pkgs), TOOL_TIMEOUT_MS, 'Package installation');
        const head = `[sandbox] ${eco} install of ${pkgs.join(', ')} — ${r.ok ? 'success' : 'FAILED'} (${(r.durationMs / 1000).toFixed(1)}s)`;
        return { ok: r.ok, output: truncateToolOutput(`${head}\n${[r.stdout, r.stderr].filter(Boolean).join('\n')}`) };
      }
      case 'read_file': {
        const r = await readStoredText(String(args.file_id ?? ''), args.path ? String(args.path) : undefined);
        if (!r.ok) return { ok: false, output: r.meta ?? 'Could not read file' };
        return { ok: true, output: truncateToolOutput(`${r.text ?? ''}${r.truncated ? '\n... [truncated]' : ''}`) };
      }
      case 'list_workspace_files': {
        const files = await listWorkspaceFiles();
        if (!files.length) return { ok: true, output: '(workspace is empty)' };
        const lines = files.map((f) => `- ${f.path} (${f.size} B)`);
        return { ok: true, output: truncateToolOutput(`Workspace files:\n${lines.join('\n')}`) };
      }
      case 'read_workspace_file': {
        const r = await readWorkspaceFile(String(args.path ?? ''));
        if (!r.ok) return { ok: false, output: r.error ?? 'Could not read file' };
        return { ok: true, output: truncateToolOutput(`${r.text ?? ''}${r.truncated ? '\n... [truncated]' : ''}`) };
      }
      case 'create_zip': {
        const files = await listWorkspaceFiles();
        if (!files.length) return { ok: false, output: 'The workspace is empty — nothing to zip yet. Build some files first.' };

        const filter = typeof args.files === 'string' ? args.files.trim().toLowerCase() : '';
        const selected = filter ? files.filter((f) => f.path.toLowerCase().includes(filter)) : files;
        if (!selected.length) return { ok: false, output: `No workspace files match "${filter}".` };
        if (selected.length > 300) selected.length = 300;

        const zipData: Record<string, Uint8Array> = {};
        let skipped = 0;
        for (const f of selected) {
          const abs = path.join(WORKSPACE_ROOT, f.path);
          if (!abs.startsWith(WORKSPACE_ROOT)) { skipped++; continue; }
          try {
            const buf = await readFile(abs);
            zipData[f.path] = new Uint8Array(buf);
          } catch {
            skipped++;
          }
        }
        if (!Object.keys(zipData).length) return { ok: false, output: 'Could not read any workspace files to zip.' };

        const rawName = String(args.name ?? 'frek-project').replace(/[^a-zA-Z0-9-_ ]/g, '').trim().slice(0, 60) || 'frek-project';
        const zipName = `${rawName}.zip`;
        const zipped = zipSync(zipData, { level: 6 });

        const fileId = randomBytes(12).toString('hex');
        const dir = path.join(UPLOAD_ROOT, fileId);
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, zipName), zipped);

        await db.storedFile.create({
          data: {
            id: fileId,
            name: zipName,
            mime: 'application/zip',
            size: zipped.byteLength,
            kind: 'zip',
            storagePath: path.join('db', 'uploads', fileId, zipName),
            entries: JSON.stringify([{ path: zipName, size: zipped.byteLength, isText: false }]),
          },
        });

        const listed = Object.keys(zipData).slice(0, 40).map((p) => `  - ${p}`).join('\n');
        const more = Object.keys(zipData).length > 40 ? `\n  ... and ${Object.keys(zipData).length - 40} more` : '';
        const skippedNote = skipped ? `\n(${skipped} file(s) skipped — unreadable)` : '';
        return {
          ok: true,
          output: `ZIP created: **${zipName}** (${(zipped.byteLength / 1024).toFixed(1)} KB, ${Object.keys(zipData).length} files)\n` +
            `Download link: [${zipName}](/api/files/${fileId}/raw?download=1)\n` +
            `Contents:\n${listed}${more}${skippedNote}\n\n` +
            `Share the download link with the user as markdown.`,
        };
      }
      case 'web_search': {
        const query = String(args.query ?? '').trim();
        if (!query) return { ok: false, output: 'Empty search query' };
        const zai = await ZAI.create();
        const results = (await withTimeout(
          zai.functions.invoke('web_search', { query, num: 8 }) as Promise<
            { url: string; name: string; snippet: string; date?: string; host_name?: string }[]
          >,
          TOOL_TIMEOUT_MS,
          'web_search'
        )) as { url: string; name: string; snippet: string; date?: string }[];
        if (!results?.length) return { ok: true, output: '(no results found)' };
        const lines = results.map(
          (r, i) => `${i + 1}. [${r.name}](${r.url})${r.date ? ` (${r.date})` : ''}\n   ${r.snippet?.slice(0, 300) ?? ''}`
        );
        return { ok: true, output: truncateToolOutput(lines.join('\n')) };
      }
      case 'read_web_page': {
        const url = String(args.url ?? '').trim();
        if (!/^https?:\/\//.test(url)) return { ok: false, output: 'Invalid URL' };
        const zai = await ZAI.create();
        const result = (await withTimeout(zai.functions.invoke('page_reader', { url }) as Promise<{
          code: number;
          data: { html: string; title: string; url: string };
        }>, TOOL_TIMEOUT_MS, 'read_web_page')) as { code: number; data: { html: string; title: string; url: string } };
        const text = await htmlToText(result?.data?.html ?? '');
        if (!text) return { ok: false, output: `(page returned no readable content, code ${result?.code ?? 'n/a'})` };
        const header = `# ${result?.data?.title || url}\n(url: ${url})\n\n`;
        return { ok: true, output: truncateToolOutput(header + text.slice(0, MAX_TOOL_OUTPUT - header.length)) };
      }
      default:
        return { ok: false, output: `Unknown tool: ${name}` };
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, output: `Tool error: ${msg.slice(0, 500)}` };
  }
}

// ---------------- run state & agent loop ----------------

export interface RunState {
  text: string;
  toolCalls: ToolCallInfo[];
  usage: { promptTokens?: number; completionTokens?: number };
  title?: string;
}

export interface RunAgentOptions {
  settings: ModelSettings;
  history: StoredMessage[];
  userText: string;
  fileIds: string[];
  emit: (event: ChatStreamEvent) => void;
  signal: AbortSignal;
  state: RunState;
  /** Called before each tool call; when it returns ok:false the run stops (e.g. out of credits). */
  spendTool?: (toolName: string) => Promise<{ ok: boolean; error?: string }>;
}

export function mapHistoryToAgentMessages(history: StoredMessage[]): AgentMessage[] {
  const msgs: AgentMessage[] = [];
  for (const m of history) {
    if (m.role === 'user') {
      const atts = m.attachments ?? [];
      const note = atts.length
        ? `\n${atts
            .map((a) => `[user attached ${a.kind}: "${a.name}" (file_id=${a.fileId}${a.kind === 'zip' ? `, ${a.entries?.length ?? 0} entries` : ''})]`)
            .join('\n')}`
        : '';
      msgs.push({ role: 'user', text: m.content + note });
    } else if (m.role === 'assistant') {
      if (m.content) msgs.push({ role: 'assistant', text: m.content });
    }
  }
  return msgs;
}

export async function runAgent(opts: RunAgentOptions): Promise<void> {
  const { settings, emit, signal, state } = opts;

  const ctx = await buildUserContextAsync(opts.userText, opts.fileIds);
  const system = buildSystemPrompt();

  const messages: AgentMessage[] = [...mapHistoryToAgentMessages(opts.history), { role: 'user', text: ctx.text, images: ctx.images }];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    if (signal.aborted) return;

    let turnResult;
    try {
      turnResult = await providerChat(settings, system, messages, TOOLS, {
        onDelta: (t) => {
          state.text += t;
          emit({ type: 'delta', text: t });
        },
        signal,
      });
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      if (signal.aborted) return;
      throw new ProviderError(e instanceof Error ? e.message : 'Provider request failed');
    }

    if (turnResult.usage) {
      state.usage.promptTokens = turnResult.usage.promptTokens ?? state.usage.promptTokens;
      state.usage.completionTokens = turnResult.usage.completionTokens ?? state.usage.completionTokens;
    }

    const cleanCalls = turnResult.toolCalls.filter((tc) => TOOL_NAMES.has(tc.name));
    if (!cleanCalls.length) {
      // final answer
      if (!state.text && turnResult.text) {
        state.text = turnResult.text;
        emit({ type: 'delta', text: turnResult.text });
      }
      return;
    }

    // assistant message with tool calls
    messages.push({
      role: 'assistant',
      text: turnResult.text,
      toolCalls: cleanCalls.map((tc) => ({ id: tc.id, name: tc.name, args: tc.args })),
    });

    for (const tc of cleanCalls) {
      if (signal.aborted) return;

      if (opts.spendTool) {
        const spend = await opts.spendTool(tc.name);
        if (!spend.ok) {
          emit({ type: 'error', message: spend.error ?? 'Out of credits — this tool call was blocked.' });
          return;
        }
      }

      emit({ type: 'tool_start', id: tc.id, name: tc.name, args: tc.args });

      const { ok, output } = await executeTool(tc.name, tc.args);
      state.toolCalls.push({ id: tc.id, name: tc.name, args: tc.args, result: output, ok });
      emit({ type: 'tool_end', id: tc.id, ok, output });

      messages.push({ role: 'tool', toolCallId: tc.id, toolName: tc.name, text: output });
    }
  }

  // Max turns reached — nudge for a final answer without tools
  messages.push({
    role: 'user',
    text: 'You have reached the tool-use limit for this message. Summarize your findings and answer now without calling any more tools.',
  });
  const final = await providerChat(settings, system, messages, [], { onDelta: (t) => { state.text += t; emit({ type: 'delta', text: t }); }, signal });
  if (!state.text && final.text) {
    state.text = final.text;
    emit({ type: 'delta', text: final.text });
  }
}

export { WORKSPACE_ROOT };
