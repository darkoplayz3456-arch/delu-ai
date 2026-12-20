# Task 9 — Android Agent: VM workspace panel upgrade (ArtifactPanel)

Agent: Android Agent
Date: 2026-12-20
Scope: make the artifact panel surface the new cloud VM backend (file tree, editor, real terminal, live preview).

## Files changed

1. `src/lib/store.ts` — ONE allowed edit: added `"terminal"` to the `ArtifactTab` union (line 270). Nothing else touched.
2. `src/components/agent/ArtifactPanel.tsx` — full rewrite (~2770 lines).

No API routes, no other src/lib files, ChatInput / SettingsDialog / ChatMessages / HomeView / Sidebar / AuthScreen untouched. ChatApp.tsx read-only.

## Tab → endpoint mapping

| Tab | Data source | Notes |
|---|---|---|
| Screen (computer) | store `computerEvents` | unchanged activity feed |
| Files | `GET /api/vm/files?tree=1`, `GET ?path=`, `POST /api/vm/files` ({path,content} / {mkdir}), `DELETE ?path=`, thumbnails via `GET /api/vm/serve/<path>` | new tree browser + Monaco editor |
| Terminal (NEW) | `POST /api/vm/exec`, `GET /api/vm/status` (badge) | xterm.js; cwd/history persist in module vars |
| Console | `POST /api/sandbox/run` + store entries | unchanged |
| Preview | `GET /api/vm/files?tree=1` (index.html detection), iframe `GET /api/vm/serve/index.html` | device toggle kept |
| Ports | `GET /api/vm/status` gate; native → `/api/sandbox/ports` (+ `/api/sandbox/ports` POST/DELETE host card) | cloud → empty state |

## Files tab (upgraded)

- Flat `tree=1` rows built into a nested tree (dirs first, client-side expand/collapse; root-level dirs auto-expanded on first load).
- Toolbar: New file / New folder (inline composer, path validated against `.`/`..`), Refresh, usage bar `Math.min(100, used/quotaBytes*100)`, file count, "Host site" button only when `.html` exists AND mode === native (HostingDialog preserved).
- Row actions: edit (text <= 200KB, non-binary, non-media), download (media → `/api/sandbox/files/raw?path=` anchor; others → `GET ?path=` then Blob, base64→Uint8Array for binary), delete (window.confirm → DELETE, closes editor if the deleted path covered the open file).
- Editor: Monaco via `dynamic(() => import("@monaco-editor/react"), { ssr: false })`, custom `physix-dark` theme (bg #141416, fg #d4d4d8, cursor #e0763c) defined in `beforeMount`; fontSize 13, ui-monospace stack; bottom 60% of the tab (tree top 40%); Save via toolbar + `Ctrl/Cmd+S` (both `editor.addCommand` and a window keydown listener; ref-guarded so double fire is safe); amber dirty dot; refreshes tree after save and bumps `workspaceVersion`.
- Image rows render inline thumbnails from `/api/vm/serve/<path>`; clicking opens a full image view with open-in-new-tab.
- Legacy attachment viewer (uploads/ZIP archives) preserved as a collapsed "Session uploads" section at the bottom of the tree; Files TabsContent uses `forceMount` so open-editor state survives tab switches.
- Refetches on `workspaceVersion` bumps (agent file writes / console runs).

## Terminal tab (new)

- xterm.js (`@xterm/xterm` + `@xterm/addon-fit`, CSS imported in the client component), theme bg #0d0d0f / fg #d4d4d8 / cursor #e0763c / selection #33333855, fontSize 12.5.
- Prompt `root@physix-vm:${cwd}# ` with cwd from the last exec response (starts `~`, updated on every response that carries `cwd`).
- Enter → `POST /api/vm/exec`; output `\n` → `\r\n` before writing; `\x00CLEAR\x00` (or `clear`) → `term.clear()` + prompt without leading blank line; non-zero exitCode echoed dim.
- Line editing: backspace, left/right/home/end (Ctrl+A/E), Ctrl+U/K, printable insert incl. paste; Arrow Up/Down history (module-level array, max 200, survives remounts).
- Ctrl+C → `^C` + fresh prompt (busy state shows an explanatory dim note instead); Ctrl+L → clear.
- Busy handling: extra submits ignored; a single queued command (queue depth 1) is echoed and auto-run after the current one; BUSY chip in header.
- Auto-fit via FitAddon + ResizeObserver; focused on mount (tab activation remounts the component). "cloud VM" / "native engine" badge from cached `GET /api/vm/status`.

## Preview tab (upgraded)

- Fetches `?tree=1`, requires a root-level `index.html` file; iframe `src=/api/vm/serve/index.html`, `sandbox="allow-scripts allow-forms allow-modals allow-popups"`, dark checker backdrop, spinner overlay until load.
- Refresh remounts the iframe via key bump; desktop/mobile toggle preserved; open-in-new-tab uses `/api/vm/serve/index.html`.
- No index.html → exact required empty state text. Legacy `/api/sandbox/preview` dropped (no feature loss: entry selector was replaced by the strict index.html contract).

## Ports tab (gated)

- `mode === 'native'` → full legacy list + WorkspaceHostCard; `mode === 'cloud'` (or status fetch failed) → required empty state text; status unresolved → spinner.

## Design language

Panel bg #0a0a0b, surfaces #141416, borders #26262a, text #ececee / #9d9da4, active tab underline 2px #e0763c, terminal #0d0d0f. Underline tab strip via TabsList/TabsTrigger class overrides (incl. dark: variants). No emojis; no NVIDIA NIM / GLM strings.

## Verification

- `bunx tsc --noEmit`: zero errors in ArtifactPanel.tsx and store.ts (remaining project errors are pre-existing/out of scope: `examples/websocket/*`, `skills/image-edit/*`).
- `bunx eslint src/components/agent/ArtifactPanel.tsx src/lib/store.ts`: clean (exit 0).
- `bun run lint`: repo-wide failures exist only in `src/lib/vmshell.ts` (pre-existing `require()` imports — backend agent owns that file).
- dev.log: `GET / 200`, no compile errors after the rewrite. Note: curl from the agent shell can't reach localhost:3000 (sandbox network isolation) — verified through dev.log + preview gateway instead.
- Environment note (not mine to fix): init script's `prisma db push` fails (`DATABASE_URL` expects postgres but schema/validation mismatch) — app still boots; integrator should confirm DB setup.

## Manual wiring / follow-ups for the integrator

1. Terminal scrollback resets when switching tabs (component remounts); cwd + command history persist via module vars. If scrollback persistence is desired, move to a forceMount + visibility strategy.
2. "Host site" (HostingDialog) is shown only in native mode — confirm that dialog's backend actually works there; it was inherited from the old Workspace tab.
3. The legacy "Workspace" tab id is still in the `ArtifactTab` union but has no trigger/content anymore (Files replaces it). Nothing in the codebase sets `"workspace"` (verified by grep), so no dead UI will render; drop the union member in a later cleanup if desired.
4. Media downloads use `/api/sandbox/files/raw` per contract; if that endpoint is removed someday, switch to `fetch(vmServeUrl(path)) → blob`.
5. If the cloud exec ever grows an abort endpoint, wire Ctrl+C while busy to it (currently explains that interruption isn't possible).
