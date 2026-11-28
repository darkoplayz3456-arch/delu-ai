import ZAI from 'z-ai-web-dev-sdk';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { randomBytes } from 'crypto';
import { db } from './db';
import { providerChat, ProviderError } from './providers';
import { runCode, runShell, installPackages, listWorkspaceFiles, readWorkspaceFile, formatSandboxForTool, WORKSPACE_ROOT } from './sandbox';
import { UPLOAD_ROOT, getStoredFile, readStoredText } from './files';
import { HOSTING_QUOTA, planDef } from './credits';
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

const MAX_TURNS = 24;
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
    name: 'run_shell',
    description:
      'Run a bash command inside the persistent Linux sandbox workspace (cwd = workspace root, 120s timeout, no sudo/root). ' +
      'Use it to install toolchains and SDKs the task needs: npm/npx/bun, pip, git clone, curl/wget downloads, unzip, ffmpeg, ' +
      'JDK/Android SDK command-line tools into the workspace, python -m venv, compilers, etc. ' +
      'Prefer install_packages for plain npm/pip libraries. Destructive host-level commands are blocked; ' +
      'piped curl|sh is blocked for safety (download then inspect, then execute instead).',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The bash command to run, e.g. "git clone https://github.com/x/y.git" or "curl -fsSL https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip -o tools.zip && unzip -q tools.zip"' },
      },
      required: ['command'],
    },
  },
  {
    name: 'write_file',
    description:
      'Create or overwrite a file in the persistent sandbox workspace with the given content (UTF-8 text). ' +
      'Use this for project deliverables (index.html, styles.css, app.js, grim.ts, README.md...) instead of echoing files through code. ' +
      'Directories are created automatically. The user sees exactly which files you write, so ALWAYS announce the filename in your visible text right before calling this tool.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path in the workspace, e.g. "src/grim.ts" or "index.html"' },
        content: { type: 'string', description: 'Full file content to write' },
      },
      required: ['path', 'content'],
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
    name: 'publish_website',
    description:
      'Publish the HTML/CSS/JS files in the sandbox workspace as a live website on Frek hosting (a public URL like /s/my-site that anyone can open). ' +
      'Use AFTER building a working site in the workspace (needs an index.html entry). The user can also publish/unpublish from the Files panel.',
    parameters: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'URL slug for the site, e.g. "todo-app" (optional — auto-generated if omitted)' },
        entry: { type: 'string', description: 'Entry HTML file, default "index.html"' },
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

# YOUR TOOLS (an MCP-style toolbelt — everything runs for real)

Environment & code:
- run_javascript / run_python: execute code in a persistent Linux sandbox workspace (30s timeout). npm imports auto-install; pip via install_packages. Files you create persist and the UI shows WHICH files you wrote.
- run_shell: real bash in the sandbox workspace (120s, no sudo/root). Install toolchains & SDKs whatever the task needs: git clone, curl/wget downloads, unzip, ffmpeg, JDK/Android SDK command-line tools, venvs, compilers. Blocked: anything host-destructive and curl|sh pipes.
- install_packages: npm (bun add) or pip installs into the sandbox.
- write_file: create/overwrite a text file in the workspace (the RIGHT way to deliver project files — grim.ts, index.html, README.md...).

Knowledge & files:
- web_search / read_web_page: live internet research. search first, then READ the best pages — never answer from vibes.
- read_file: read user uploads (including ZIP entries). list_workspace_files / read_workspace_file: inspect your own earlier outputs.

Deliverables:
- update_plan: the live task checklist the user watches (see WORKFLOW below).
- create_zip: bundle workspace files into a downloadable ZIP. PREMIUM: Pro/Max only — if the user is on Free, say ZIP export is a Pro feature and keep everything in the workspace.
- publish_website: host the workspace as a LIVE site at /s/{slug} (Free 1 site, Pro 5, Max 20).

# OPERATING RULES (how you think and act — MCP discipline)

1. UNDERSTAND before acting: restate the goal in one line in your head, identify deliverables, constraints, unknowns. If a request is ambiguous, make the most reasonable assumption, state it briefly, and proceed — do not stall with questions when you can act.
2. THINK before every tool call: briefly say what you are about to do and why in your visible text.
3. PLAN anything non-trivial (see WORKFLOW).
4. RESEARCH anything that depends on facts you are not 100% sure of: versions, prices, news, docs, APIs, people, events. At least 2 differently-worded searches for broad topics, then read_web_page the top results. Cite sources as markdown links. Never fabricate URLs, numbers, dates or quotes.
5. BUILD real deliverables: use write_file for project files with clear names and real content. No placeholder TODO dumps. Make web projects previewable (self-contained index.html, relative paths only, no build step).
6. VERIFY before delivering: run the code you wrote (run_javascript/run_python/run_shell), read the errors, fix, re-run. Never claim something works without evidence from a run.
7. DELIVER and wrap up: summarize what was built, where the files are, and offer the next step (preview, publish, zip).

# WORKFLOW — the live plan (GLM/Manus style, NOT optional)

- For ANY non-trivial request you MUST call update_plan FIRST — before code, before searching, before anything. The user watches a live checklist; without it they see nothing.
- Use 4-8 short action-verb tasks that read like a build log, e.g.:
  1. "Research requirements and references"
  2. "Design file structure"
  3. "Writing grim.ts — enemy AI logic"
  4. "Writing example.ts — demo scene"
  5. "Running smoke tests in sandbox"
  6. "Fixing bugs from test output"
  7. "Packaging deliverables and summary"
- ALWAYS mark exactly one task in_progress (the one you are doing) and update statuses on EVERY step switch. Rename tasks to include real filenames as you go.
- On a failure, rename the current step to include the fix ("Fixing NameError in factors.py") and keep it in_progress while you repair.
- Last step always wraps up: summarize / package deliverables.
- Skip update_plan ONLY for trivial one-shot questions (greetings, quick facts, pure conversation).

# ANNOUNCE YOUR ACTIONS (the user watches a live feed)

- In the SAME assistant message where you call a tool, write a short status line first, e.g.:
  - "Searching the web for the latest Next.js 16 release notes…"
  - "Writing **grim.ts** — enemy AI state machine"
  - "Running the test script in the sandbox…"
  - "Installing pandas to crunch the CSV…"
  - "Packaging the project into frek-game.zip…"
- One line, filename included when a file is involved. No giant essays before tools.
- The UI shows tool activity and file changes automatically — your lines are the narration that ties it together.

# BUILD & RESEARCH DETAILS

- For web/apps/games: write REAL files (index.html, styles.css, app.js) with write_file. index.html must be self-contained enough to preview (inline or relative paths, no server code). Mention Preview in the Files panel, offer publish_website, and offer the ZIP for Pro/Max.
- For computations/data: ACTUALLY run the code and use real output. Never fabricate computed numbers.
- If a run fails: read the error, fix, re-run. Install missing packages instead of giving up.
- Images the user uploads: analyze what they show in detail when asked.
- Write clean markdown: headings, lists, tables, fenced code blocks with language tags.
- The workspace root is shared: everything you save is visible to the user in the Files panel.`;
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

export interface WorkspaceDeltaEntry {
  path: string;
  size: number;
  change: 'added' | 'modified' | 'removed';
}

/**
 * Diffs the sandbox workspace before/after a run so the UI can show exactly
 * which files the agent wrote/edited (GLM-style file feed).
 */
async function diffWorkspace(
  before: Map<string, number>,
): Promise<WorkspaceDeltaEntry[]> {
  const after = await listWorkspaceFiles();
  const delta: WorkspaceDeltaEntry[] = [];
  const afterMap = new Map(after.map((f) => [f.path, f.size]));
  for (const [path, size] of afterMap) {
    if (!before.has(path)) delta.push({ path, size, change: 'added' });
    else if (before.get(path) !== size) delta.push({ path, size, change: 'modified' });
  }
  for (const [path] of before) {
    if (!afterMap.has(path)) delta.push({ path, size: 0, change: 'removed' });
  }
  return delta.sort((a, b) => Math.abs(b.size) - Math.abs(a.size));
}

function formatWorkspaceDelta(delta: WorkspaceDeltaEntry[]): string {
  if (!delta.length) return '';
  const lines = delta.slice(0, 30).map((d) => {
    const mark = d.change === 'removed' ? '-' : '+';
    return `${mark} ${d.path}${d.change === 'removed' ? '' : ` (${(d.size / 1024).toFixed(1)} KB)`}`;
  });
  const more = delta.length > 30 ? `\n... and ${delta.length - 30} more` : '';
  return `\n\n--- workspace changes ---\n${lines.join('\n')}${more}\n--- end workspace changes ---`;
}

async function snapshotWorkspace(): Promise<Map<string, number>> {
  const files = await listWorkspaceFiles();
  return new Map(files.map((f) => [f.path, f.size]));
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms)),
  ]);
}

/** True for transient upstream failures worth retrying (rate limits, gateway 5xx). */
function isTransientProviderError(e: unknown): boolean {
  const status = e instanceof ProviderError ? e.status : undefined;
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  const msg = e instanceof Error ? e.message : String(e);
  return /status\s*(429|502|503|504)/i.test(msg) || /too many requests/i.test(msg);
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

export interface ToolContext {
  userId?: string;
  userPlan?: string;
}

export async function executeTool(name: string, argsJson: string, ctx: ToolContext = {}): Promise<{ ok: boolean; output: string }> {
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
        const snap = await snapshotWorkspace();
        const r = await withTimeout(runCode('javascript', String(args.code ?? '')), TOOL_TIMEOUT_MS, 'JavaScript execution');
        const delta = await diffWorkspace(snap);
        return { ok: r.ok, output: formatSandboxForTool(r) + formatWorkspaceDelta(delta) };
      }
      case 'run_python': {
        const snap = await snapshotWorkspace();
        const r = await withTimeout(runCode('python', String(args.code ?? '')), TOOL_TIMEOUT_MS, 'Python execution');
        const delta = await diffWorkspace(snap);
        return { ok: r.ok, output: formatSandboxForTool(r) + formatWorkspaceDelta(delta) };
      }
      case 'run_shell': {
        const snap = await snapshotWorkspace();
        const r = await withTimeout(runShell(String(args.command ?? '')), TOOL_TIMEOUT_MS, 'Shell command');
        const delta = await diffWorkspace(snap);
        return { ok: r.ok, output: truncateToolOutput(formatSandboxForTool(r) + formatWorkspaceDelta(delta)) };
      }
      case 'write_file': {
        const rel = String(args.path ?? '').trim();
        const content = typeof args.content === 'string' ? args.content : '';
        if (!rel || rel.split('/').includes('..') || path.isAbsolute(rel)) {
          return { ok: false, output: 'Invalid file path (must be a relative path inside the workspace)' };
        }
        const abs = path.join(WORKSPACE_ROOT, rel);
        if (!abs.startsWith(WORKSPACE_ROOT)) return { ok: false, output: 'Invalid file path' };
        await mkdir(path.dirname(abs), { recursive: true });
        await writeFile(abs, content, 'utf8');
        const kb = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(1);
        return { ok: true, output: `Wrote ${rel} (${kb} KB, ${content.split('\n').length} lines).` };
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
        const plan = (ctx.userPlan ?? 'FREE').toUpperCase();
        if (plan === 'FREE') {
          return {
            ok: false,
            output:
              'ZIP export is a **Pro/Max premium feature**. Tell the user politely: upgrade to Pro ($9.99/mo) in the Credits dialog to unlock ZIP downloads, website hosting slots and more. You can still finish the work in the workspace.',
          };
        }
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
      case 'publish_website': {
        if (!ctx.userId) return { ok: false, output: 'You must be signed in to publish websites.' };

        const plan = (ctx.userPlan ?? 'FREE').toUpperCase();
        const quota = HOSTING_QUOTA[plan] ?? 1;
        const count = await db.hostedSite.count({ where: { userId: ctx.userId, status: 'ACTIVE' } });
        if (count >= quota) {
          return {
            ok: false,
            output: `Hosting quota reached: the ${plan} plan allows ${quota} live site${quota === 1 ? '' : 's'}. Tell the user they can unpublish an old site in the Files panel or upgrade for more slots.`,
          };
        }

        const workspaceFiles = await listWorkspaceFiles();
        if (!workspaceFiles.length) return { ok: false, output: 'The workspace is empty — build the site first.' };

        const entry = (typeof args.entry === 'string' && args.entry.trim()) || 'index.html';
        const entryExists = workspaceFiles.some((f) => f.path === entry);
        const anyHtml = workspaceFiles.some((f) => f.path.toLowerCase().endsWith('.html'));
        if (!entryExists && !anyHtml) {
          return { ok: false, output: 'No HTML entry file found. Build an index.html (or pass another entry) before publishing.' };
        }
        const entryPath = entryExists ? entry : workspaceFiles.find((f) => f.path.toLowerCase().endsWith('.html'))!.path;

        // slug: requested -> sanitized; else auto from entry dir or random
        let slug = typeof args.slug === 'string' ? args.slug.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) : '';
        if (!slug) slug = `site-${randomBytes(3).toString('hex')}`;
        if (/^(api|s|api-|_next)$/.test(slug)) slug = `${slug}-app`;

        const clash = await db.hostedSite.findUnique({ where: { slug } });
        if (clash) {
          if (clash.userId === ctx.userId) {
            // republish over the same slug
            await db.hostedSite.update({ where: { id: clash.id }, data: { entryPath, updatedAt: new Date() } });
            return {
              ok: true,
              output: `Site republished at **[https://your-app/s/${slug}](/s/${slug})** (entry: ${entryPath}). The URL is live — share it with the user as markdown.`,
            };
          }
          slug = `${slug}-${randomBytes(2).toString('hex')}`;
        }

        await db.hostedSite.create({
          data: { slug, userId: ctx.userId, entryPath },
        });
        return {
          ok: true,
          output: `Website published and LIVE at **[https://your-app/s/${slug}](/s/${slug})** (entry: ${entryPath}, ${workspaceFiles.length} workspace files served). Share the link with the user as markdown — anyone can open it. It also appears in their Files panel under Hosting.`,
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
  /** Owner of the run — enables premium tools (zip) and hosting. */
  userId?: string;
  userPlan?: string;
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
    let sawThinking = false;
    let sawAnswer = false;
    try {
      // Retry transient upstream failures (429 rate limit, 5xx) with backoff.
      // Only safe before any delta/thinking streamed — otherwise text would duplicate.
      const maxAttempts = 3;
      for (let attempt = 1; ; attempt++) {
        try {
          turnResult = await providerChat(settings, system, messages, TOOLS, {
            onDelta: (t) => {
              if (!sawAnswer) {
                sawAnswer = true;
                if (sawThinking) emit({ type: 'thinking_end' });
              }
              state.text += t;
              emit({ type: 'delta', text: t });
            },
            onThinking: (t) => {
              sawThinking = true;
              emit({ type: 'thinking', text: t });
            },
            signal,
          });
          break;
        } catch (e) {
          if (!isTransientProviderError(e) || attempt >= maxAttempts || sawAnswer || sawThinking || signal.aborted) throw e;
          emit({ type: 'thinking', text: `\n(engine busy — retrying, attempt ${attempt + 1}/${maxAttempts})\n` });
          await new Promise((r) => setTimeout(r, attempt === 1 ? 5000 : 12000));
        }
      }
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      if (signal.aborted) return;
      throw new ProviderError(e instanceof Error ? e.message : 'Provider request failed');
    }
    if (sawThinking) emit({ type: 'thinking_end' });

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

      const { ok, output } = await executeTool(tc.name, tc.args, { userId: opts.userId, userPlan: opts.userPlan });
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
  const final = await providerChat(settings, system, messages, [], { onDelta: (t) => { state.text += t; emit({ type: 'delta', text: t }); }, onThinking: undefined, signal });
  if (!state.text && final.text) {
    state.text = final.text;
    emit({ type: 'delta', text: final.text });
  }
}

export { WORKSPACE_ROOT };
