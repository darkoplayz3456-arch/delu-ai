# Task 2-a — Big-zip pipeline fix (upload / list / preview up to 200MB)

Agent: big-zip-pipeline
Date: 2026-12-29

## Problem
Large `.zip` uploads failed or could not be previewed: upload buffered the whole body
in memory with a flat 100MB cap, eagerly extracted EVERY entry at upload time
(fflate, in-memory), and stored the full entries JSON in the DB. The raw entry route
only worked because of that eager `__extracted/` extraction. Big zips OOM'd / hit the
cap / produced 0-entry attachments.

## Root-cause changes (LAZY pipeline)
Uploads now stream to disk and are left UNEXTRACTED; listing comes from the ZIP
central directory (yauzl — no decompression) or a streaming tar header walk; single
entries are extracted on demand with hard caps.

## Files changed
- `src/lib/zipfs.ts` (NEW): standalone lazy archive lib (fs/path/zlib/yauzl only, no
  db/server-only imports, script-safe). Exports `listArchive`, `archiveMeta`,
  `probeArchive`, `readArchiveEntry`, `openArchiveEntryStream`, `extractArchiveToDir`,
  `sanitizeArchiveEntryPath` (traversal guard), `guessArchiveEntryMime`,
  `isTextualEntryName`, `archiveFormatForName` (zip | tar | targz), caps
  (`ARCHIVE_LIST_MAX_ENTRIES=2000`, `ARCHIVE_TEXT_PREVIEW_BYTES=1MB`,
  `ARCHIVE_ENTRY_STREAM_MAX_BYTES=256MB`, `ARCHIVE_TAR_ENTRY_MAX_BYTES=128MB`).
  yauzl 3.x dropped `Entry.isDirectory()` — replicated via trailing slash + MS-DOS
  attr bit. Tar walk validates header checksums (rejects random binary/plain .gz).
- `src/lib/files.ts`: `MAX_ARCHIVE_UPLOAD_BYTES=200MB` for archives (100MB others);
  `saveUploadedFile` streams `file.stream()` → disk (`__source.zip` for zips,
  original name for tar/tgz), validates via `probeArchive` (zip CD read gives exact
  entryCount; tar = first-header checksum probe), stores ONLY `entries: "[]"` in DB,
  returns `entryCount` metadata; NO extraction. Added `archiveSourcePath`,
  `storedFileVisibleToUser` (best-effort ownership), in-memory listing cache
  (TTL 10min, 400 files), `getStoredFile(fileId, {hydrateEntries})` hydrates the
  entry tree from disk for lazy archives (agent prompt keeps working without
  touching agent.ts), `readStoredText` falls back to lazy single-entry extraction
  (agent read_file works), `classify` now treats .tar/.tgz/.tar.gz as kind 'zip',
  `importZipToWorkspace` uses `extractArchiveToDir` from disk (no whole-archive
  buffer). Legacy `streamExtractZip`/`readRawZip` kept untouched for debug scripts.
- `src/lib/types.ts`: `AttachmentRef.entryCount?: number` added (additive).
- `src/app/api/[...seg]/route.ts`: `filesRawGET` now requires a session (401) +
  ownership check (403), resolves the whole-archive payload via `archiveSourcePath`
  (fixes agent-created zips whose payload sits under their own name), and falls back
  to lazy single-entry serving from the unextracted archive (preview=1 → 400KB
  truncated JSON; otherwise streamed with guessed mime) when `__extracted/<entry>`
  doesn't exist. New helper `lazyArchiveEntryResponse`.
- `src/app/api/files/[id]/zip-list/route.ts` (NEW): GET, session + ownership +
  kind==='zip' guards; `?limit=<1..2000>`; returns central-directory listing
  `entries[{path,sizeBytes,compressedSize,isDir,fileCount}]` + totals
  (entryCount/fileCount/dirCount/totalUncompressedBytes/totalCompressedBytes/
  archiveBytes/truncated/maxEntries/format). runtime nodejs, maxDuration 300.
- `src/app/api/files/[id]/zip-entry/route.ts` (NEW): GET `?entry=<path>[&download=1]`;
  default = JSON text preview capped at 1MB (`truncated` flag) with binary detection
  (`binary:true` + downloadUrl); `download=1` = lazy stream, mime from the ext map.
  Same guards (401/403/404/400).
- `src/components/agent/ArtifactPanel.tsx`: new `ZipBrowser` component — fetches
  /zip-list once, caches in state, searchable (case-insensitive substring), flat
  rows with sizes, `max-h-96 overflow-y-auto`, "Load more" paging (300/page, DOM
  capped), truncated-index notice, retry on error; `ZipArchiveCard` renders it when
  `attachment.entries` is empty (all new uploads) and keeps the legacy tree for old
  archives; badge uses `entryCount` fallback. Entry clicks reuse the existing
  preview flow (raw route preview/download — now lazily served).
- `package.json`: added `yauzl@^3` (pure JS, no native build) + `@types/yauzl` (dev).
- `scripts/make-test-zips.ts` (NEW): builds /tmp/zips/small.zip (28 files, ~1MB),
  /tmp/zips/big.zip (5001 files, 114.62MB uncompressed / 25.69MB zip), small.tgz.
- `scripts/zip-verify.ts` (NEW): direct lib checks (listing counts, page cap,
  1MB entry cap, binary detection, traversal + missing-entry guards, extraction).
- `scripts/zip-route-smoke.ts` (NEW): end-to-end against the live dev server with
  minted sessions (upload → zip-list → zip-entry text/bin/download → raw lazy
  fallback → whole-zip download → 401/403/owner-via-message-ref →
  importZipToWorkspace stub → big.zip 5001-entry case). Self-cleans DB rows,
  upload dirs and users.

## Caps chosen
- Upload: archives 200MB, other files 100MB (enforced pre-read via file.size and
  post-write via stat). Route handlers have no framework body limit; formData() OK.
- zip-list: 2000 entries/page (totals always counted, truncated flag).
- zip-entry text: 1MB (truncated flag). raw preview=1 stays 400KB (UI copy match).
- zip-entry/raw binary stream: 256MB per entry guard. Tar entries buffered ≤128MB.
- import (workspace): unchanged 6000 entries / 1GB total / 32MB per entry.

## Verification output
`bun scripts/zip-verify.ts` → ALL CHECKS PASSED (29 checks): small.zip 28 entries
3.10MB, big.zip 5001 files / 114.62MB listed, page cap 2000 + truncated flag, lazy
entry read 1ms, 2.5MB entry capped at 1MB, traversal + missing-entry rejected,
tgz listing + extraction OK.
`bun --preload scripts/bun-preload.ts scripts/zip-route-smoke.ts` → ALL SMOKE
CHECKS PASSED (19 checks): lazy upload entryCount=28/5001, zip-list 28 + 5001(page
2000), 1MB-capped preview, binary PNG download (16B image/png), raw-route lazy
preview (30050B), whole-zip download byte-identical, 401 anon / 403 other user /
200 owner (message-reference path), import imported=28 streamed from disk.
`bunx tsc --noEmit` → 0 new errors in touched files (pre-existing script/example
errors untouched). ESLint clean on all changed files.

## Limitations / notes
- StoredFile has no user column (schema change out of scope) → ownership is
  best-effort: fileId must appear in the user's messages (attachments or tool-call
  JSON) or be <30min old (composer preview grace). Server-side agent flows keep
  working because getStoredFile/readStoredText hydrate lazily without agent.ts edits.
- tar.gz listing walks the (decompressed) stream once — O(archive) CPU, memory-safe;
  first zip-list for a 200MB tgz takes a few seconds (zip is ms-fast via CD).
- formData() buffers the multipart body in memory (~archive size) before the
  streaming disk write; within the 1.8GB dev heap budget for 200MB uploads.
- Next dev compiles lazily: the FIRST hit on a freshly recompiled route can
  transiently 500 and self-heals on retry (seen twice during smoke runs; prod
  builds compile up front). Smoke script retries once for determinism.
- Did not touch: agent.ts, models.ts, providers.ts, prisma schema, LandingView,
  ToolCallCard, use-agent-runtime.ts, plugins.ts.
