# Task 2-c — OAuth connector plugins (GitHub / Gmail / Google, zero pasted secrets)

Agent: 2-c (connector plugins agent)
Date: 2026-12-29
Status: complete, verified (tsc clean on touched files, db:push ok, verify script + live curl e2e of all 4 endpoints).

## What was built
One-click OAuth connectors: users connect Google/GitHub by clicking a button in Settings → Plugins → Connected accounts. The PLATFORM's own OAuth apps hold the client secrets server-side (via getSecret vault); users NEVER paste tokens. Tokens are stored AES-256-GCM encrypted and auto-injected into plugin actions (plugin_call), with Google auto-refresh.

## Files changed (all new unless noted)
1. `prisma/schema.prisma` (edit) — added `ConnectedAccount` model (userId+provider unique, label, scopes, accessTokenEnc, refreshTokenEnc, expiresAt) + `connectedAccounts` relation on User. `bun run db:push` succeeded.
2. `src/lib/connectors.ts` (NEW) — the connector core:
   - `PROVIDERS` meta map: google (authorize accounts.google.com/o/oauth2/v2/auth, scopes gmail.readonly + gmail.send + calendar.readonly + userinfo.email, access_type=offline & prompt=consent; token oauth2.googleapis.com/token; userinfo oauth2/v2/userinfo) and github (login/oauth/authorize, scopes repo + read:user; access_token endpoint; api.github.com/user).
   - `buildAuthorizeUrl(provider, origin, state)` (pure, used by start route + verify script), `isProviderConfigured`, `connectorCallbackPath`.
   - `encryptToken` / `decryptToken` — AES-256-GCM, scrypt key from ENCRYPTION_SECRET (fallback physix-local-dev-secret), format `enc:conn:v1:<iv>:<tag>:<ct>`, random IV per value, tamper → null. NOTE: security.ts has NO encrypt/decrypt helpers (task brief was wrong) — helpers follow the dbsync.ts AES-256-GCM pattern instead.
   - `getConnectedAccount` (decrypts), `upsertConnectedAccount` (encrypts), `deleteConnectedAccount`.
   - `ensureFreshToken(userId, provider)` — google: auto-refresh via oauth2.googleapis.com/token when expiry -60s < now, persists new accessTokenEnc+expiresAt; github: returns as-is (tokens don't expire).
   - `connectorProviderForPlugin(pluginId)`: github→github; gmail/google_calendar/google_drive/google_sheets→google; `connectorTokenField(provider)`: token / access_token.
   - `accountsDb()` — dbx-style resilient client: falls back to a fresh PrismaClient when a long-running dev server booted before prisma generate added the model.
3. `src/app/api/connectors/route.ts` (NEW) — GET: session required (401 JSON otherwise) → `{ accounts: [{provider, label, scopes, createdAt, connected}], configured: { google, github } }` — NEVER tokens.
4. `src/app/api/connectors/[provider]/start/route.ts` (NEW) — GET: 401 unless session; 404 unknown provider; 501 JSON with setup info when getSecret empty; else crypto-random state + `kk_conn_state_<provider>` httpOnly cookie (sameSite none, secure, 10 min), redirect to authorize URL.
5. `src/app/api/connectors/[provider]/callback/route.ts` (NEW) — GET: session required (fail → `/?error=connector_auth_required`), verifies state cookie vs query, exchanges code with platform client secret, fetches userinfo (label = google email / github login), AES-encrypts + upserts, redirects `/?connected=<provider>`; failures → `/?error=<provider>_connector_*`.
6. `src/app/api/connectors/[provider]/route.ts` (NEW) — DELETE: session required, deletes the row (tokens destroyed).
7. `src/lib/plugin-executor.ts` (edit) — `callPlugin` already receives userId from agent.ts case 'plugin_call' (line ~2400), so **agent.ts was NOT edited**. Zero-secrets fallback: when a connector-backed plugin's token field is missing (no stored PluginKey or empty value), `ensureFreshToken` supplies the token from ConnectedAccount; on success output gets a `(used your connected <Provider> account)` line; not-connected error message now hints the one-click connect. `listEnabledPlugins` also unlocks connector plugins when the provider's account exists (so the agent inventory shows them after OAuth).
8. `src/lib/plugins.ts` (edit) — `connector?: 'google'|'github'` added to PluginDef AND PluginField; `fc()` helper marks token fields connector-fillable; github/gmail/google_drive/google_calendar/google_sheets flagged. New actions: gmail `labels` (gmail/v1/users/me/labels), google_calendar `calendar_list` (calendar/v3/users/me/calendarList) + `calendar_today` (primary events with timeMin/timeMax template), google_drive `drive_list` (drive/v3/files?pageSize=15). google_calendar/google_drive plugin defs already existed (Productivity) — flagged + extended.
9. `src/components/agent/PluginsView.tsx` (edit) — "Connected accounts" section at top of catalog view: Google/GitHub cards with lucide Mail/Github icons, connection status from GET /api/connectors, Connect button (anchor → /api/connectors/<p>/start), Disconnect (DELETE + reload), disabled "Not configured on this deployment" when configured flag false (this sandbox: google configured, github NOT). Plugin cards + detail view show "Use connected account" badge (green) when connected, "OAuth" badge otherwise; detail auth box explains zero-paste; save() allows empty keys when the connector covers the plugin.
10. `src/components/agent/ChatApp.tsx` (edit — ONLY allowed touch) — existing searchParams effect also parses `connected`, toasts "GitHub connected — the agent can use it now." (provider-aware), strips both error+connected params; added connector error-code messages.
11. `scripts/connectors-verify.ts` (NEW) — prints scope lists, builds authorize URLs with fake origin/env, proves encrypt/decrypt roundtrip + tamper detection, prints plugin→provider mapping. Run: `bun --preload ./scripts/bun-preload.ts scripts/connectors-verify.ts`.

Untouched per constraints: models.ts/providers.ts/files.ts/[...seg]/media.ts/LandingView/ToolCallCard/use-agent-runtime.ts/store.ts/agent.ts.

## Verification output
- `bunx tsc --noEmit`: zero errors in src/ or scripts/connectors-verify.ts (only pre-existing errors in examples/, mini-services/, scripts/probe-*; agent.ts sharp error predates this task — agent.ts untouched).
- `bun run db:push`: "Your database is now in sync" / "already in sync".
- verify script: callback paths correct, roundtrip ok true, tamper→null true, random IV true, mappings correct.
- Live curl e2e (temp minted session, cleaned up after): unauth → 401 JSON on all 4 routes; GET /api/connectors → `{"accounts":[],"configured":{"google":true,"github":false}}`; google/start → 302 to accounts.google.com with access_type=offline&prompt=consent + kk_conn_state_google cookie; github/start → 501 JSON (not configured here); callback bad state → `/?error=google_connector_state`; DELETE → `{ok:true}`. DB roundtrip: tokens stored `enc:conn:v1:…`, plaintext never persisted.
- lint: only pre-existing LandingView.tsx errors (not my files, forbidden to touch).

## How plugin_call consumes connected tokens
agent.ts `callPlugin(ctx.userId ?? '', pluginId, actionId, params)` → executor loads PluginKey; if the connector token field is missing and the plugin maps to a provider, `ensureFreshToken(userId, provider)` returns the (refreshed) access token → injected as `keys[tokenField]` → applyAuth bearer header → output notes "(used your connected Google / Gmail account)". Pasted keys still take precedence when present.
