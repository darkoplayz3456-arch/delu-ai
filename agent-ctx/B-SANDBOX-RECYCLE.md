# Task B-SANDBOX-RECYCLE — Daytona sandbox auto-recycle pool + keep-alive

Agent: B-SANDBOX-RECYCLE
Date: 2026-12-21
Scope: sandbox pool lifecycle (recycle/keep-alive/fallback) for the Daytona cloud VM.

## Files changed (all inside my ownership)

1. `src/lib/daytona.ts` (extended, 504 → ~660 lines)
   - Exported `DaytonaSandboxDto` (raw control-plane DTO incl. `labels`, `lastActivityAt`, `autoStopInterval`).
   - New low-level pool API — thin wrappers over the exact endpoints the client already used in production (GET /sandbox, GET /sandbox/{id}, POST /sandbox, POST /sandbox/{id}/start, DELETE /sandbox/{id}, toolbox /process/execute): `listDaytonaSandboxes`, `getDaytonaSandbox`, `startDaytonaSandbox(id, maxPolls)`, `deleteDaytonaSandboxById`, `createPoolSandbox(labels, waitMs)`, `pingDaytonaSandbox` (trivial `true` exec). All catch internally, never throw.
   - Assignment + re-sync helpers: `setUserSandbox` (writes `daytona_sandbox_<uid>` row), `clearUserSandbox`, `syncWorkspaceUp(userId)` — reuses the private `syncUp` (VmFile rows → toolbox files API; NOT shell-coupled).
   - `ensureSandbox` gained step 2.5: dynamic `import('./vm-recycler')` → `takeIdlePoolSandbox(userId)` claims a pre-warmed reserve before any direct create (no static cycle); step 3 (create) is now cap-aware via `ensureCreateSlot()` — returns null → callers degrade to the local VM.
2. `src/lib/vm-recycler.ts` (NEW, the engine) — see design below.
3. `src/lib/sandbox.ts` (minimal edit) — `VmStatus` gains `cloud: { configured, source }` via `getDaytonaKey()`; local exec paths untouched.
4. `src/app/api/vm/keepalive/route.ts` — existing ping kept; adds `markUserActive`, best-effort `User.lastSeenAt` update, fire-and-forget `ensureSandboxPool()` → `recycleAll()`, responds `{ ok, status, error, pool }`.
5. `src/app/api/vm/daytona/route.ts` — GET `?action=pool` → boots pool + telemetry; POST `{action:'recycle'}` → `recycleAll({force:true})` (any authed user; SecurityEvent skipped — not imported). Key save/clear unchanged.
6. `src/app/api/vm/status/route.ts` — adds `pool: recycleTelemetry()` and `provider: 'daytona'|'local'` (daytona only when configured AND host lacks native exec).
7. `scripts/daytona-keepalive.ts` (REWRITE, production daemon) — 150s tick; single-instance lock via AppSetting `vm_keepalive_lock` (stale-expiring 4 min, second instance exits 0); key from env `DAYTONA_API_KEY` else DB AppSetting `daytona_api_key` (env key is bootstrapped into DB); GET /sandbox verify — 401/403 logs FATAL + exit 1, network errors retry next tick; then `recycleAll({force:true})` (pool enforce + idle-stale recycle + top-up) + `keepAlivePool()` (ping every running sandbox via toolbox exec, start stopped-fresh ones) + `persistTelemetry()` (AppSetting `vm_recycle_telemetry`); SIGINT/SIGTERM → lock release + exit 0. `import type { PrismaClient }` makes it a module (avoids global-script name collisions in tsc).
8. `src/lib/linux-vm.ts` — NOT touched (local VM spec strings are correct as-is; the 4 GB statement belongs to the cloud snapshot, already stated in `daytonaStatus()`).

## Recycle/keep-alive design (who calls what, TTLs, caps)

- `ensureSandboxPool()` — singleton (globalThis-backed, HMR-safe). Boot = hydrate AppSetting seeds → list sandboxes → reconcile → detached full pass. Backs off 30 s between failed boots.
- `recycleAll({force})` — 60 s global throttle (force bypasses; script passes force each 150 s tick; keepalive route uses throttled). One pass = delete broken (state error/failed) → delete stopped-stale (>30 min by lastActivityAt) → delete idle (>20 min: released via `releaseSandbox`, or remote-silent with no active heartbeat) → cap enforcement (ours-running ≤ POOL_MAX=4; evict oldest unassigned reserve first, never a heartbeat-protected user VM) → top-up to POOL_MIN=2 (slot reserved synchronously as `creating`, `autoStopInterval:0`, `automaticDeletion:false`) → fire `acquireSandbox(uid)` for every affected user (re-assign + re-sync).
- `acquireSandbox(userId)` — 1) healthy assignment (API-verified when cache stale) → 2) `takeIdlePoolSandbox` (atomic claim + verify/revive: POST start + bounded wait if stopped/creating) → 3) `recycleForAcquire` (evict one stale/idle + create fresh, `recycled:true`) → 4) `{fallback:true}`. Steps 2/3 fire `syncWorkspaceUp`.
- `daytonaShell/RunCode/KeepAlive` (agent + routes) reach the pool implicitly through `ensureSandbox` step 2.5, so pool sandboxes are consumed before any direct create; quota-create-failure adopt path preserved.
- Keeps-warm channels: app heartbeat (client → /api/vm/keepalive every 4 min → exec + `markUserActive`) and the standalone daemon ping sweep (150 s). A sandbox is recycled only when BOTH channels are silent for 20 min (assigned) or it was explicitly released (TTL 20 min) — so idle recycling can never kill an active user.
- Caps/TTLs: POOL_MIN 2, POOL_MAX 4 (`DAYTONA_POOL_MIN/MAX` env overrides), IDLE_TTL 20 min, STOPPED_STALE 30 min, RECYCLE_THROTTLE 60 s.
- Persistence: `vm_assignments` (uid→sandboxId JSON), `daytona_sandbox_<uid>` rows (legacy format kept in sync), `vm_recycle_telemetry` (JSON, written each pass/tick) — the status route merges daemon-written telemetry until the app process boots its own pool.
- NEVER throws out of the public API; every Daytona failure recorded in `lastError` + log ring (`recent`, last 40 actions).

## Workspace re-sync hook (choice + rationale)

Chose the clean path: `syncWorkspaceUp(userId)` in daytona.ts wraps the existing private `syncUp` (VmFile rows → `/files/upload-v2` toolbox API, 60 files / 8 MB caps) — it is NOT coupled to the VM shell, so the recycler can call it directly after any assignment change (claim/recycle/acquire), fire-and-forget with result logged (`sync` action). The deleted-`vm_assignments`-entry-only alternative was rejected because the sync function is directly callable and `daytonaShell` re-syncs per command anyway. Verified live: after the recycler deleted a user's stale sandbox, the user's keepalive claimed reserve `cc69ff6c…`, `sync` log fired, and `/home/daytona/workspace/hello-from-cloud.txt` existed in the NEW sandbox.

## Probe results (real Daytona API, scripts/probe-recycle.ts — run once, then DELETED)

- GET /sandbox: 200, items with `state`, `labels`, `cpu/memory/disk` (GB), `lastActivityAt`, `autoStopInterval`.
- Boot pass: deleted legacy `397becc8…` (`stopped-stale 277min`, had no android-agent label, both DB users mapped to it); created reserve `cc69ff6c…` = "2 vCPU / 4 GB RAM / 8 GB disk" (snapshot defaults).
- Create-API finding: POST /sandbox with `cpu/memory/disk` + snapshot → 400 "Cannot specify Sandbox resources when using a snapshot" — pool create therefore uses `daytona-medium` snapshot defaults (which ARE the 4 GB / 8 GB target spec).
- Org quota: after 2 running 4 GB sandboxes (8 GB of the 10 GiB tier), a third create was rejected — recycler recorded `create-failed` and acquire correctly degraded to `fallback:true` (local VM) instead of churning.
- `acquireSandbox(probe)` second run: claimed reserve `cc69ff6c…`, ping `{"ok":true}`, scrubbed probe artifacts from DB.
- Daemon one-tick run (timeout SIGINT): pinged both sandboxes (`ping-ok — exec true`), `pool=2 healthy=2 assigned=1 … min/max=2/4`, exit 0 on SIGINT.
- Authed route tests via signed session: POST /api/vm/keepalive → `{ok:true, status:"… cc69ff6c… state started (2 vCPU / 4 GB RAM / 8 GB disk…)…", pool.assigned:2}`; GET /api/vm/daytona?action=pool and POST {action:'recycle'} → 200 with live telemetry (recycle pass stable, `ok:true`). Unauthed → 401.

## Verification

- `bunx tsc --noEmit`: error list byte-identical to the pre-existing baseline (probe-*/mini-services/examples/ChatInput/test-daytona-lib) — zero errors in touched files.
- dev.log: all routes 200, only pre-existing warnings (vmshell.ts dynamic-require note from another agent's file).
- Runtime data: owner's Daytona key stored in AppSetting `daytona_api_key` (so app + daemon share it; env unset).
- No test files; probe deleted; dev server not restarted; lint intentionally not run (owner will).

## Notes for integrator

- Start the daemon on always-on hosts: `nohup bun scripts/daytona-keepalive.ts > keepalive.log 2>&1 &` (idempotent; a second instance exits cleanly via the lock).
- `assigned` sandboxes of users who merely close the tab are recycled after 20 min of silence on BOTH the app heartbeat and remote activity; on return they get a reserve sandbox with their workspace already pushed.

## 2026-12-30 — VM CONTINUITY (recycle → chat-summary bridge)

The "recycled VM loses the project's why" gap is closed (`src/lib/continuity.ts`):

- Recycler records a per-user `vm_recycle_notice:<userId>` AppSetting whenever a
  sandbox the user worked in is destroyed (all dropAssignment paths carry a reason:
  idle TTL, cap evict, claim-fail, unhealthy acquire).
- Next `runAgent` consumes the notice (read-and-delete) and injects sections
  1e (RECYCLE RECOVERY: what survived / what reset / mandatory behavior) + 1f
  (PROJECT RECAP) into the system prompt; user sees a "Continuity restored" toast.
- Recap = deterministic (no LLM): last 6 conversations (goal/outcome/tools),
  workspace file inventory, previously installed packages. Also fires on any
  brand-new conversation (`hasHistory=false`) so context carries across chats.
- Guardrails layer (`src/lib/guardrails.ts`) screens every tool call pre-exec:
  root-wipe / mkfs / dd-to-block-device / fork-bomb / power actions / mass kill /
  vault+environ reads blocked with model-readable refusals; web fetches screened
  for prompt-injection payloads (20/20 unit checks in scripts/guardrails-verify.ts).
- Verified on production: continuity-prod-check.ts — user with history opens a
  new chat → "Fresh chat" notice fires → agent answers "what am I building"
  correctly from the recap alone.
