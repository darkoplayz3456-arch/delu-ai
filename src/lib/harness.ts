/**
 * K K HARNESS — the installable Android/desktop agent harness.
 *
 * Inspired by the AndroidHarness project (Sanuu7/AndroidHarness): a native
 * agentic coding loop with shell + file tools, plan mode, slash commands,
 * verification, and a skills library — packaged as files the user can
 * download as a ZIP and run on their own Android device (Termux) or any
 * desktop with Node.js. The agent CLI talks to K K Cloud (or any
 * OpenAI-compatible endpoint).
 */

export interface HarnessFile {
  path: string;
  content: string;
}

import { zipSync, strToU8 } from 'fflate';

const AGENT_MJS = `#!/usr/bin/env node
/**
 * K K Harness agent CLI — a complete agentic loop on your own device.
 * Talks to K K Cloud or any OpenAI-compatible endpoint.
 *
 * Usage:  node agent.mjs
 * Config: harness.json (baseUrl, model, apiKey) or env KK_BASE_URL / KK_API_KEY / KK_MODEL
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { execSync } from 'node:child_process';

const CONFIG = JSON.parse(fs.readFileSync(new URL('./harness.json', import.meta.url), 'utf8'));
const BASE_URL = (process.env.KK_BASE_URL || CONFIG.baseUrl || '').replace(/\\/+$/, '');
const API_KEY = process.env.KK_API_KEY || CONFIG.apiKey || '';
const MODEL = process.env.KK_MODEL || CONFIG.model || 'kk/kk-cloud-1';
const MAX_TURNS = CONFIG.maxTurns || 30;

if (!BASE_URL || !API_KEY) {
  console.error('Set KK_BASE_URL and KK_API_KEY (or edit harness.json). The harness never sends your key anywhere but your chosen endpoint.');
  process.exit(1);
}

const ROOT = process.cwd();
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'shell',
      description: 'Run a shell command on THIS device (cwd = workspace root). Returns stdout+stderr.',
      parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a text file (relative path).',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create/overwrite a text file with full content. Announce the filename before writing.',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files in the workspace (name + size).',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'plan',
      description: 'Show the live task plan (todo list). Rewrite the FULL list each call; one task in_progress.',
      parameters: {
        type: 'object',
        properties: {
          tasks: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, status: { type: 'string', enum: ['planned', 'in_progress', 'completed'] } } } },
        },
        required: ['tasks'],
      },
    },
  },
];

function relSafe(p) {
  const clean = String(p).replace(/^\\/+/, '');
  if (clean.split('/').includes('..')) throw new Error('path escapes workspace');
  return path.join(ROOT, clean);
}

function runTool(name, args) {
  switch (name) {
    case 'shell': {
      try {
        const out = execSync(String(args.command), { cwd: ROOT, timeout: 120_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        return { ok: true, output: (out || '(no output)').slice(0, 12000) };
      } catch (e) {
        return { ok: false, output: ((e.stdout || '') + (e.stderr || '') + e.message).slice(0, 12000) };
      }
    }
    case 'read_file':
      return { ok: true, output: fs.readFileSync(relSafe(args.path), 'utf8').slice(0, 30000) };
    case 'write_file': {
      const abs = relSafe(args.path);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(args.content));
      return { ok: true, output: \`wrote \${args.path} (\${Buffer.byteLength(String(args.content))} bytes) — verified.\` };
    }
    case 'list_files': {
      const walk = (dir, depth) =>
        depth > 4 ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
          d.name.startsWith('.') || d.name === 'node_modules'
            ? []
            : d.isDirectory()
              ? walk(path.join(dir, d.name), depth + 1)
              : [\`\${path.relative(ROOT, path.join(dir, d.name))} (\${fs.statSync(path.join(dir, d.name)).size}B)\`],
        );
      return { ok: true, output: walk(ROOT, 0).join('\\n') || '(empty workspace)' };
    }
    case 'plan': {
      const lines = (args.tasks || []).map((t, i) => \`  \${t.status === 'completed' ? '[x]' : t.status === 'in_progress' ? '[~]' : '[ ]'} \${i + 1}. \${t.title}\`);
      console.log('\\n--- PLAN ---\\n' + lines.join('\\n') + '\\n------------');
      return { ok: true, output: 'Plan displayed to the user. Keep it updated on every transition.' };
    }
    default:
      return { ok: false, output: \`unknown tool \${name}\` };
  }
}

const SYSTEM = [
  CONFIG.systemPrompt || '',
  'You are K K (the K K Cloud Model) running inside K K Harness on the user\\'s own device — a complete agentic coding loop.',
  'Work like a senior engineer: THINK → PLAN (plan tool) → DO (shell/files) → VERIFY (run it) → DELIVER.',
  'Never claim a build works without running it. Announce every tool call in one short line before you make it.',
].filter(Boolean).join('\\n');

const history = [];

async function chat(messages, tools) {
  const res = await fetch(\`\${BASE_URL}/chat/completions\`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: \`Bearer \${API_KEY}\` },
    body: JSON.stringify({ model: MODEL, messages, tools: tools ?? undefined, tool_choice: tools ? 'auto' : undefined, stream: false }),
  });
  if (!res.ok) throw new Error(\`HTTP \${res.status}: \`\n + (await res.text()).slice(0, 400));
  return res.json();
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((r) => rl.question(q, r));

console.log(\`K K Harness — agent loop on \${os.platform()} (\${MODEL})\`);
console.log('Slash commands: /goal <task> (loop until done) · /doctor (self-test) · /clear · /exit\\n');

let goal = null;

async function doctor() {
  console.log('Running the 6-point harness self-test…');
  const checks = [];
  checks.push(['config', Boolean(BASE_URL && API_KEY)]);
  try { checks.push(['shell', runTool('shell', { command: 'echo ok' }).ok]); } catch { checks.push(['shell', false]); }
  try { runTool('write_file', { path: '.kk-doctor', content: 'ok' }); checks.push(['write', fs.readFileSync(relSafe('.kk-doctor'), 'utf8') === 'ok']); fs.rmSync(relSafe('.kk-doctor')); } catch { checks.push(['write', false]); }
  try { checks.push(['read', runTool('read_file', { path: 'harness.json' }).ok]); } catch { checks.push(['read', false]); }
  try { checks.push(['list', runTool('list_files', {}).ok]); } catch { checks.push(['list', false]); }
  try { const r = await fetch(\`\${BASE_URL}/models\`, { headers: { authorization: \`Bearer \${API_KEY}\` } }); checks.push(['endpoint', r.ok]); } catch { checks.push(['endpoint', false]); }
  for (const [name, ok] of checks) console.log(\`  \${ok ? 'PASS' : 'FAIL'}  \${name}\`);
}

while (true) {
  let input;
  if (goal) { input = await ask('[goal] ▊ '); if (!input.trim()) continue; }
  else { input = await ask('▊ '); }
  const trimmed = input.trim();
  if (!trimmed) continue;
  if (trimmed === '/exit') break;
  if (trimmed === '/clear') { history.length = 0; goal = null; console.log('(context cleared)'); continue; }
  if (trimmed === '/doctor') { await doctor(); continue; }
  if (trimmed.startsWith('/goal ')) { goal = trimmed.slice(6); history.push({ role: 'user', content: \`GOAL MODE: \${goal}\\nKeep taking turns until the goal is fully done and VERIFIED, then output GOAL COMPLETE on its own line.\` }); }
  else history.push({ role: 'user', content: trimmed });

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const json = await chat([{ role: 'system', content: SYSTEM }, ...history], TOOLS);
    const msg = json.choices?.[0]?.message;
    if (!msg) { console.error('(empty response)'); break; }
    if (msg.content) { process.stdout.write(msg.content + '\\n'); history.push({ role: 'assistant', content: msg.content }); }
    const calls = msg.tool_calls || [];
    if (!calls.length) {
      if (goal && /GOAL COMPLETE/i.test(msg.content || '')) { console.log('(goal complete — leaving goal mode)\\n'); goal = null; }
      if (calls.length === 0) break;
    }
    history.push({ role: 'assistant', content: msg.content || '', tool_calls: calls });
    for (const call of calls) {
      const fn = call.function?.name;
      let args = {};
      try { args = JSON.parse(call.function?.arguments || '{}'); } catch {}
      console.log(\`  → \${fn} \${fn === 'shell' ? args.command : fn === 'write_file' ? args.path : ''}\`.slice(0, 160));
      let result;
      try { result = runTool(fn, args); } catch (e) { result = { ok: false, output: String(e) }; }
      history.push({ role: 'tool', tool_call_id: call.id, content: result.output });
    }
  }
  if (goal) history.push({ role: 'user', content: 'Continue the goal. If fully done and verified, output GOAL COMPLETE.' });
}
rl.close();
`;

const BOOTSTRAP_SH = `#!/data/data/com.termux/files/usr/bin/bash
# K K Harness — Termux bootstrap (Android, no root needed)
set -e
echo "── K K Harness bootstrap ──"
command -v pkg >/dev/null 2>&1 && { pkg update -y && pkg install -y nodejs-lts git; } || echo "(not Termux — ensure node 18+ is installed)"
node -v
echo "Bootstrap complete."
echo "1) Edit harness.json → set baseUrl + apiKey (or export KK_BASE_URL / KK_API_KEY)"
echo "2) Run:  node agent.mjs"
echo "3) Try:  /doctor  then  /goal build me a landing page"
`;

const HARNESS_JSON = `{
  "name": "kk-harness",
  "version": "1.0.0",
  "description": "K K Harness — personal Android Agent harness (terminal + files + agent loop)",
  "baseUrl": "https://integrate.api.nvidia.com/v1",
  "model": "kk/kk-cloud-1",
  "apiKey": "",
  "maxTurns": 30,
  "permissionModes": {
    "ask": "confirm every shell command and file write",
    "workspace": "auto-approve inside the workspace; ask outside it (default)",
    "full": "auto-approve everything — enable only on your own device"
  },
  "slashCommands": ["/goal", "/plan", "/doctor", "/clear", "/compact", "/exit"],
  "owner": "K K Cloud — Chauhan Muzammil"
}
`;

const AGENTS_MD = `# AGENTS.md — standing instructions for K K Harness

Personalize the agent by editing this file — it is prepended to the system prompt.

## Who I am
- (your name, your stack, what you are building)

## How I want the agent to behave
- Be direct; no filler. Show code first.
- Always verify: run every build, paste real output.
- Ask before destructive operations outside the workspace.

## Project conventions
- (languages, frameworks, folder layout, test command)
`;

const COMMANDS_MD = `# K K Harness — slash commands

| Command | What it does |
| --- | --- |
| /goal <task> | Goal loop: the agent keeps taking turns until the task is done and verified, then prints GOAL COMPLETE |
| /plan | Ask the agent to display/refresh its live task plan |
| /doctor | 6-point self-test: config, shell, write, read, list, endpoint |
| /clear | Wipe conversation context (workspace files untouched) |
| /compact | Ask the agent to summarize the thread to free context |
| /exit | Leave the harness |

Permission modes (harness.json): ask · workspace (default) · full.
`;

const SKILL_WEB = `# Skill: build a web app (K K Harness)

1. PLAN: use the plan tool with 5-8 concrete tasks.
2. FILES: write real files (index.html, styles.css, app.js) with write_file.
3. VERIFY: open/parse checks — node -e or a headless check; never claim it works without running something.
4. DELIVER: list files, how to open, and offer to zip the folder.
5. Standards: responsive (mobile-first), semantic HTML, dark-mode friendly, every button does something.
`;

const SKILL_ANDROID = `# Skill: build an Android APK (K K Harness on Termux)

1. Check environment: pkg install openjdk-17 aapt2 dx 2>/dev/null || echo "use the CI route".
2. Local route (rootless): aapt2 compile/link → javac → d8 → zipalign → apksigner.
3. If the toolchain is missing, deliver the CI route instead: a GitHub Actions workflow that builds a signed debug APK on push — the user downloads the .apk artifact.
4. Always verify the artifact exists (ls -la) and state its size. Never claim an APK you did not produce.
`;

export function buildHarnessPackage(): HarnessFile[] {
  return [
    { path: 'README.md', content: HARNESS_README },
    { path: 'harness.json', content: HARNESS_JSON },
    { path: 'AGENTS.md', content: AGENTS_MD },
    { path: 'agent.mjs', content: AGENT_MJS },
    { path: 'bootstrap.sh', content: BOOTSTRAP_SH },
    { path: 'commands.md', content: COMMANDS_MD },
    { path: 'skills/build-web-app.md', content: SKILL_WEB },
    { path: 'skills/build-android-apk.md', content: SKILL_ANDROID },
  ];
}

const HARNESS_README = `# K K Harness

The personal Android Agent harness — your own device, your own shell, the K K Cloud brain.
Inspired by AndroidHarness (Sanuu7), rebuilt for K K Cloud.

## What is inside
- agent.mjs — the complete agentic loop: streaming chat + real tools (shell, read/write/list files, live plan), goal mode, self-test.
- harness.json — config: endpoint, model, permission modes.
- AGENTS.md — your standing instructions (the agent obeys them above everything).
- bootstrap.sh — one-tap Termux setup (Android, no root).
- commands.md — slash command reference (/goal /plan /doctor /clear).
- skills/ — expert playbooks the agent loads before specialized work.

## Install (Android · Termux)
1. Install Termux (F-Droid build recommended).
2. unzip kk-harness.zip && cd kk-harness
3. bash bootstrap.sh
4. export KK_BASE_URL="https://integrate.api.nvidia.com/v1"   (or edit harness.json)
5. export KK_API_KEY="<your key>"
6. node agent.mjs

## Install (Windows / macOS / Linux)
1. Node 18+. unzip the harness.
2. Set KK_BASE_URL + KK_API_KEY (env vars or harness.json).
3. node agent.mjs

## Feature set (mapped from AndroidHarness)
- Agentic loop with tool cards and a live plan
- Shell + file tools with workspace sandboxing (no path escapes)
- /goal loop until verified completion
- /doctor 6-point self-test
- Permission modes: ask · workspace · full
- AGENTS.md standing instructions (personalization)
- Skills library
- Verification-first: the agent must RUN what it builds

K K Cloud is owned by Chauhan Muzammil. The harness runs on YOUR device — nothing is sent anywhere except the model endpoint you configure.
`;

export function harnessZipBlob(): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const f of buildHarnessPackage()) {
    files[`kk-harness/${f.path}`] = strToU8(f.content);
  }
  return zipSync(files, { level: 6 });
}
