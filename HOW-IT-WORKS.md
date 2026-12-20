# Android Agent — How It Works (No API Key Needed)

> Android Agent is an autonomous, Manus-style AI agent — **an independent project**.
> It plans, researches the live internet, writes and runs real code in a sandbox,
> installs npm/pip packages, packages ZIPs, and analyzes your files. It works
> the moment you open it — **no API key required**.
>
> Accounts are **OTP-verified real Gmail only** (no fake accounts, no alts),
> powered by a **credits economy**: 1,500 credits on sign up + 300 free every
> day, plus referral rewards, vouchers and premium plans.

---

## 1. Why no API key is needed

Most "bring your own key" AI apps are dead on arrival: the user must create
accounts at OpenAI or Anthropic, generate a secret key, paste it in, and pay
per token before anything works.

Android Agent removes that wall by shipping with a **built-in engine**:

| Layer | What it does | Key needed? |
| --- | --- | --- |
| Built-in engine (`provider: "zai"`) | Talks to the GLM model family through the server-side `z-ai-web-dev-sdk`, which carries its own embedded credentials | **No** |
| BYOK providers (OpenAI / Anthropic / OpenRouter / Groq / DeepSeek / GLM via Z.ai API / custom) | Optional upgrades for users who want other models | Yes (user's own key) |

### The mechanism, step by step

1. The browser never talks to a model vendor. It only calls our own backend:
   `POST /api/chat` (an SSE stream).
2. On the server, `src/lib/providers.ts` picks a provider **family** from the
   user's settings. When the user has not configured anything, the settings
   default to `provider: "zai"`, `apiKey: ""` — and that is valid.
3. For the built-in engine, the server calls `ZAI.create()` from
   `z-ai-web-dev-sdk`. The SDK resolves its own auth (credentials bundled with
   the deployment environment), so the app supplies **zero secrets**.
4. The SDK's streaming endpoint returns raw SSE bytes. Android Agent decodes the
   byte stream, splits `data:` frames, parses OpenAI-format chunks and merges
   them into text deltas + tool-call deltas (this is the part that makes
   streamed answers and tool calls appear live in the UI).
5. Tool calls (search, page reader, sandbox, …) are executed **on the server**
   through the same SDK (`zai.functions.invoke('web_search')`,
   `('page_reader')`) — again with no user key.

Result: a first-time visitor signs up, sends "research X and compute Y", and
gets real streamed answers, real web research and real code execution — all
without ever seeing an API key field.

### Honesty note about the built-in engine

The built-in endpoint routes to a managed GLM backend; requests that ask for a
specific model id (e.g. `glm-4.6`) are accepted but served by the engine's
current default GLM model. That is why the UI shows **"Auto (GLM)"** for the
built-in engine, while **explicit model selection** is available through the
optional `GLM (Z.ai API)` provider or any BYOK provider (see §5).

---

## 2. What the agent can actually do (tools)

`src/lib/agent.ts` defines the toolset exposed to the model:

| Tool | Capability |
| --- | --- |
| `update_plan` | Publishes/updates the live **work plan** (Manus-style todo list) shown in the chat |
| `run_javascript` | Executes Node.js in a **persistent sandbox workspace** (npm imports auto-install) |
| `run_python` | Executes Python 3 in the same workspace |
| `install_packages` | `bun add` for npm, `pip --target` for Python — packages persist |
| `read_file` | Reads uploaded files, including entries **inside ZIP archives** |
| `list_workspace_files` / `read_workspace_file` | Inspects files the agent created earlier |
| `create_zip` | **Packages workspace files into a downloadable ZIP** served from `/api/files/…/raw?download=1` |
| `web_search` | Live internet search |
| `read_web_page` | Fetches a URL and extracts readable text for research |

Sandbox guarantees (`src/lib/sandbox.ts`):

- Persistent workspace at `db/sandbox/` — files survive across runs and are
  visible in the app's Files/Workspace panel.
- 30 s timeout per run, output truncated to protect context.
- Path-safety checks on every workspace read.

---

## 3. The agent loop (plan → build → deliver)

`runAgent()` in `src/lib/agent.ts` is a multi-turn loop (up to 14 turns):

```
user message ──▶ build context (attachments: images → vision,
                 ZIPs → entry trees, text → inline)
      │
      ▼
┌─▶ providerChat(system prompt + history + tools)
│        │
│        ├─ text deltas ──▶ SSE 'delta' ──▶ UI streams live
│        └─ tool calls ──▶ SSE 'tool_start'
│                 │
│                 ▼
│          executeTool(name, args)
│                 │
│                 ├─ result ──▶ SSE 'tool_end' + appended to history
│                 └─ loop back ▲ (next turn)
└──────────────────┘
      │
      ▼  no more tool calls
final answer ──▶ persisted to SQLite (Prisma)
```

The system prompt enforces Manus-like behavior:

1. For non-trivial requests, **first publish a plan** with `update_plan`
   (3–7 steps, first step `in_progress`).
2. Work the steps with real tools; re-emit the plan each time a step starts
   or finishes.
3. Finish with the whole plan `completed`, then deliver the answer.

The plan lives in normal tool-call data, so it is streamed live **and**
persisted — reopening an old conversation still shows the plan that was used.

---

## 4. Accounts: OTP-verified Gmail + alt checker

Android Agent deliberately makes fake accounts impractical:

1. **Gmail only** — `/api/auth/otp/*` accepts `@gmail.com` / `@googlemail.com`
   addresses only. Disposable domains are block-listed too.
2. **Canonical inbox identity** — Gmail ignores dots, so `f.r.e.k@gmail.com` is
   the same inbox as `frek@gmail.com`; Frek treats them as one account
   (`canonicalGmail()` in `src/lib/altguard.ts`).
3. **OTP verification** — sign-up and sign-in require a 6-digit code:
   `POST /api/auth/otp/request` → code (hashed with SHA-256, 10-minute expiry,
   max 5 attempts, 45 s resend cooldown) → `POST /api/auth/otp/verify`.
   Delivery uses Resend when `RESEND_API_KEY` + `RESEND_FROM` are set; the
   sandbox preview surfaces the code in-app instead.
4. **Network fingerprinting** — a salted SHA-256 of IP + user-agent
   (`networkFromRequest`) throttles sign-ups to **3 accounts / network / day**
   and OTP requests to **5 / email / hour** and **12 / network / day**.
   Accounts sharing a fingerprint are auto-flagged (`altFlagged`).
5. **Sessions** — 30-day DB-backed sessions via `SameSite=None; Secure`
   httpOnly cookie **and** a Bearer token in `localStorage` for cross-site
   preview iframes.

## 4.1 Credits economy (coins, plans, referrals, vouchers)

| Rule | Value |
| --- | --- |
| Sign-up bonus | **1,500 credits** |
| Daily claim (24 h cooldown) | **+300 credits** |
| Referral (both sides) | **+500 credits** |
| Agent run (per assistant message) | −10 credits |
| Sandbox tool call (`run_*`, `install_*`) | −4 credits |
| Web tools (`web_search`, `read_web_page`) | −2 credits |
| `create_zip` | −6 credits |
| Plan reads, file reads, `update_plan` | free |
| Per-message spend cap | 60 credits |

- Every movement is written to the `CreditLedger` (type, amount, balance
  after, note) and visible in the **Credits & rewards** dialog.
- **Vouchers** (`Voucher` + `VoucherRedemption` tables, one redemption per
  user): seeded codes `FREK-WELCOME` (+1000), `FREK500` (+500),
  `BLACKFRIDAY` (+1500), `MUZAMMIL` (+2500).
- **Referrals**: every account gets a unique `FRK-XXXXXX` code; when a new
  user signs up with it, both sides get +500 (`applyReferral`).
- **Plans**: `FREE` (default), `PRO` $9.99 → 12,000 credits/mo, `MAX` $29.99
  → 50,000 credits/mo. Checkout is mocked at `POST /api/plans/checkout`
  (instant activation, 30 days) — attach a real payment provider there.
- The chat route enforces the balance **before** the run and per tool call
  (`spendCredits`); the SSE stream ends with a `credits` event so the UI
  badge stays live.

## 4.2 Data & files

- Every conversation is owned by a user (`Conversation.userId`) — list,
  read, rename, delete and chat routes all verify ownership server-side.
- Uploads (images / ZIP / text) are stored on disk (`db/uploads/…`) with
  metadata in SQLite (`StoredFile`), so they can be re-sent to the model or
  previewed later.
- ZIPs the agent builds are stored the same way and served with
  `content-disposition: attachment` via `?download=1`.
- Chat history, titles (auto-generated), tool results and plans are all
  persisted, so a refresh or sign-out never loses work.

---

## 5. Model selection

| Provider | Models | Key |
| --- | --- | --- |
| **Android Agent engine** (default) | Auto (GLM) — picked for you | none |
| **GLM (Z.ai API)** | `glm-4.6`, `glm-4.5`, `glm-4.5-air`, `glm-4.5-flash`, `glm-4.5v`, `glm-4-plus`, `glm-4-long`, `glm-4-flash` | Z.ai key |
| OpenAI | `gpt-4o`, `gpt-4o-mini`, `gpt-4.1`, `gpt-4.1-mini`, `o4-mini` | OpenAI key |
| Anthropic | `claude-sonnet-4-5`, `claude-opus-4-1`, `claude-3-7-sonnet`, `claude-3-5-haiku` | Anthropic key |
| OpenRouter | `z-ai/glm-4.6`, `z-ai/glm-4.5-air`, `openai/gpt-4o`, `anthropic/claude-sonnet-4`, `google/gemini-2.5-flash`, `deepseek/deepseek-chat` | OpenRouter key |
| Groq | Llama 3.3 / Llama 4 Scout / Maverick | Groq key |
| DeepSeek | `deepseek-chat`, `deepseek-reasoner` | DeepSeek key |
| Custom | Any OpenAI-compatible endpoint | your endpoint |

The header has a quick **model picker** (check-marked current model); the full
provider/key configuration lives in Settings. Provider families:
`zai` → SDK stream, `anthropic` → Anthropic SSE, everything else →
OpenAI-compatible SSE via `fetch`.

---

## 6. Architecture map

```
src/
├── app/
│   ├── page.tsx                  → renders <ChatApp/> (the only route)
│   ├── layout.tsx                → metadata, fonts, theme, toaster
│   └── api/
│       ├── auth/{register,login,logout,me}   → account + session cookie
│       ├── chat                              → SSE agent stream
│       ├── conversations[/{id}]              → per-user CRUD
│       ├── files/upload, files/[id]/raw      → uploads + ZIP entry preview
│       └── sandbox/{run,files}               → manual sandbox + workspace
├── lib/
│   ├── agent.ts        → system prompt, tools, agent loop
│   ├── providers.ts    → zai / openai-family / anthropic streaming
│   ├── sandbox.ts      → persistent code workspace (node + python)
│   ├── files.ts        → upload storage, ZIP extraction (fflate)
│   ├── auth.ts         → scrypt hashing, DB sessions, cookie helpers
│   ├── models.ts       → provider/model catalog (single source of truth)
│   ├── types.ts        → shared client/server types + plan derivation
│   ├── chat-client.ts  → robust SSE consumption (partial frames safe)
│   └── store.ts        → zustand: settings (persisted), auth, UI state
├── components/agent/
│   ├── ChatApp.tsx     → shell: auth gate, header, user menu, footer
│   ├── AuthScreen.tsx  → sign in / create account (animated)
│   ├── Sidebar.tsx     → conversations, brand, credit
│   ├── ChatMessages.tsx→ markdown, streaming cursor, plan panel
│   ├── PlanPanel.tsx   → Manus-style live work plan
│   ├── ToolCallCard.tsx→ collapsible tool runs with re-run
│   ├── ChatInput.tsx   → composer, drag-drop, paste, abort
│   ├── ArtifactPanel.tsx → Files / Console / Workspace tabs
│   └── SettingsDialog.tsx → provider + model configuration
prisma/schema.prisma   → User, Session, Conversation, Message, StoredFile
db/sandbox/            → persistent agent workspace
db/uploads/            → stored user uploads
```

---

## 7. Try it

1. Open the app → create an account (or sign in).
2. Ask something real: *"Research the top 3 JS frameworks in 2025, then run
   Python to chart their GitHub stars."*
3. Watch Android Agent: publish a plan → call `web_search` / `read_web_page` → run
   sandbox code → mark steps complete → deliver results with sources.
4. Open the Files/Console panel to inspect everything it created.

---

**Android Agent — an independent project.**
