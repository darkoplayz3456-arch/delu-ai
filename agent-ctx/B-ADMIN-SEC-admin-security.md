# Task B-ADMIN-SEC — Super admin, security, admin API, Google Sign-In

Agent: B-ADMIN-SEC (admin/security agent)
Date: 2026-12-21
Status: complete, runtime-verified end-to-end (fresh dev server + curl).

## Files created
1. `src/lib/security.ts` — clientIpHash, rateLimit (in-memory sliding window, fails open), trackAuthFailure/authFailuresBlocked/clearAuthFailures (per-email login lockout), recordSecurityEvent (never throws, flushes), detectJailbreak (conservative regex set), sanitizeUserText, assertSafeString. ALSO exports `dbx`.
2. `src/lib/admin.ts` — SUPER_ADMIN_EMAIL, ensureSuperAdmin() (seeds darkoplayz3456@gmail.com / ADMIN / plan MAX / password hash only when creating or hash empty; seeds "Welcome to Android Agent" info announcement if none), requireAdmin(req) (session → DB row, role===ADMIN && !suspended), adminForbidden().
3. `src/app/api/admin/route.ts` — GET overview.
4. `src/app/api/admin/users/route.ts` — GET ?q= search (50), POST { userId, plan } plan edit.
5. `src/app/api/admin/announce/route.ts` — POST create / POST { deleteId } soft-delete / DELETE ?id= soft-delete.
6. `src/app/api/admin/warn/route.ts` — POST { userId, message } (Warning + warnedCount++ + admin_action event).
7. `src/app/api/admin/suspend/route.ts` — POST { userId, suspended, reason? } (ADMIN targets → 403).
8. `src/app/api/admin/security/route.ts` — GET ?kind=&limit= (≤200, default 50).
9. `src/app/api/announcements/route.ts` — GET public top-3 active.
10. `src/app/api/me/warnings/route.ts` — GET unseen / POST { ids[] } mark seen.
11. `src/app/api/me/session-state/route.ts` — GET { suspended, suspendedReason, plan, role, unseenWarnings }.
12. `src/app/api/auth/google/route.ts` — 501 + numbered setup steps + redirectUri when GOOGLE_CLIENT_ID/SECRET missing; else 302 to Google consent with `g_state` httpOnly cookie (sameSite none/secure, 10 min).
13. `src/app/api/auth/google/callback/route.ts` — state verify → token exchange → userinfo → upsert by email (googleId, avatar, random passwordHash for new accounts via ensureUserRow) → suspended blocked (/?error=suspended) → same session cookie shape as password login (`frek_session`, sessionCookieOptions) → 302 `/`. All failures → /?error=<code> + SecurityEvent(auth_fail).

## Files modified
- `src/app/api/[...seg]/route.ts` — ONLY the auth handlers:
  - login: 8/min/IP rateLimit (429 + rate_limit event), per-email lockout 5 fails/10min (429), auth_fail event from the 3rd failure for that email, generic 'Wrong email or password' kept, suspended → 403 `Your account is suspended: <reason>` (message exact per spec), clearAuthFailures on success.
  - register: 5/min/IP (429 + rate_limit event), explicit flushDbNow after ensureUserRow.
  - device: 10/min/IP (429 + rate_limit event), suspension check added (403 same message), explicit flushDbNow.
  - me: fire-and-forget `void ensureSuperAdmin().catch(()=>{})`; loads DB row; suspended → 200 `{ user:null, suspended:true, reason }`; throttled (5 min) lastSeenAt update + flush; non-suspended returns `{ user: { ...tokenUser, plan: <fresh from row>, role } }`.
  - Verified `await flushDbNow()` after writes; dispatcher flush also still runs.

## Important: `dbx` (read this, other agents)
The dev server boots before `prisma generate` in this sandbox, so the running process's `@prisma/client` can be STALE (no SecurityEvent/Warning/Announcement delegates; User rows lack role/suspended). `dbx` (exported from src/lib/security.ts) probes `Prisma.dmmf` and returns the shared `db` when current, else lazily builds a fresh PrismaClient (real Node require via `require('module').createRequire` after cache clear — NOTE: webpack's ESM interop of `import { createRequire } from 'module'` yields undefined in the Next server bundle; the runtime `require('module')` works). On fresh processes/deployments `dbx === db` semantics; fallback only ever activates in stale local dev where flushDbNow is a no-op anyway. If your route touches new models/fields (role, suspended, googleId, warnedCount, lastSeenAt, Warning, SecurityEvent, Announcement), use `dbx` from '@/lib/security' the same way.

## Incident note for integrator
During verification the sandbox's original dev-server process died (no error in dev.log — likely OOM, it held ~2GB RSS; nothing implicated in code). The system did NOT auto-restart it, so I started `bun run dev` again exactly as the system runs it (nohup, appended to dev.log). Current server is healthy; fresh boot uses the current Prisma client.

## Verified behaviors (curl, real)
- Super admin seeded by GET /api/auth/me (fire-and-forget) and awaited on GET /api/admin; login with DRCAT works; welcome announcement seeded.
- Non-admin → all /api/admin* → 403 `Super admin only`.
- announce create/list/soft-delete; public /api/announcements shows active only.
- warn → warning visible via /api/me/warnings; POST marks seen; session-state unseenWarnings reflects.
- suspend → login 403 with reason; /api/auth/me returns suspended payload; /api/me/session-state mirrors; ADMIN target → 403.
- plan change (PRO) reflected immediately in /api/auth/me (me prefers fresh DB plan over token).
- register 5/min → 6th 429 (+ rate_limit event); login 5 email failures → 6th 429 (+ auth_fail events from #3).
- GET /api/auth/google unconfigured → 501 with setup steps + redirectUri; callback bad state → 302 /?error=google_state.
- `bunx tsc --noEmit`: zero errors in my files (pre-existing errors elsewhere: examples/, mini-services/, scripts/, skills/image-edit, src/lib/vmshell.ts, src/lib/daytona.ts, src/components/agent/ChatInput.tsx — not mine).
- Scoped eslint on all my files: clean.
- Test rows (rl1–rl5, testuser-sectest, test SecurityEvents, "Maintenance window" announcement) were cleaned from the DB afterwards; only the super admin + welcome announcement remain.

## Deviations (deliberate)
- Added suspension check to device sign-in (spec listed only rate limit; without it a suspended device account would bypass suspension).
- `dbx` resilience layer (needed because the sandbox dev server predates prisma generate; documented above).
- GET /api/admin also seeds via awaited ensureSuperAdmin per spec (runs before auth check — idempotent, needed so the owner can always sign in).
- /api/auth/me refreshes plan/role from the DB row (additive fields `role`, fresh `plan` — additive, no shape breaks).
- auth_fail events are logged for every failure once the count ≥3 (literal reading of spec).
