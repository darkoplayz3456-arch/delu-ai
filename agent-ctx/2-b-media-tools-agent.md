# Task 2-b — Media tools: generate_video + generate_speech, image/PDF/video analysis fixes, tool-call animations

Agent: 2-b (media-tools)
Date: 2026-12-21
Scope: agent toolbelt (media), media understanding robustness, ToolCallCard animations, system prompt wiring.

## Files changed

1. `src/lib/sandbox.ts` (3 additions, existing code untouched)
   - `watchVideo`: fail-fast ffmpeg availability check with a helpful error; NEW second frame-extraction strategy when direct `-ss` seeks yield 0 frames — one selective pass `ffmpeg -vf select=not(mod(n\,K)),scale=512:-2 -vsync vfr` (K = frames-to-skip) before failing; cleanup regex extended to the `fb-*.jpg` fallback frames.
   - NEW export `stitchKeyframeVideo({framesDir, outputPath, width?, height?, durationSec?})`: stitches `frame001.jpg…` into an MP4. Attempt 1 = xfade crossfade chain (per-frame hold solved so total ≈ requested duration, fade 0.8s, scale+crop to uniform size, libx264/yuv420p/faststart). Attempt 2 (fallback) = the classic plain sequence `ffmpeg -framerate N -i frame%03d.jpg -c:v libx264 -pix_fmt yuv420p out.mp4`. Both run through the SAME `execCapture` mechanism watchVideo/editVideo use (host ffmpeg, verified `/usr/bin/ffmpeg` v7.1.6 present). Returns probed duration/size.
   - NEW export `renderPdfPages(pdf, maxPages)`: writes the PDF to a temp dir, renders pages 1..N to PNG via poppler `pdftoppm -png -r 110`, extracts the text layer via `pdftotext` (best-effort), cleans up, returns `{ok, pages[{index, base64}], text?, pageCount?}` with clear errors when poppler is missing.
2. `src/lib/media.ts`
   - `VISION_CHAIN` extended to 5 legs: appended `openrouter qwen/qwen3-vl-30b-a3b-instruct` and `openrouter qwen/qwen3.7-flash` (baseUrl https://openrouter.ai/api/v1, keyName OPENROUTER_API_KEY) as requested.
   - NEW `inspectImageHeader(bytes)` — magic-byte parse of intrinsic w/h (PNG/JPEG SOF scan/GIF/WEBP VP8/VP8L).
   - NEW `isTrivialImage(bytes, mime, name)` — short-circuits zero-byte files, ≤2x2 placeholder/tracking pixels, and unrecognized <128B payloads with a clear human message instead of burning the vision chain.
   - NEW `normalizeImageForVision({bytes,mime,name})` — HEIC/HEIF/AVIF/TIFF/SVG converted to PNG via **sharp (already in package.json @0.34.5, no dep added)**; when conversion is impossible returns an honest "format not supported for vision, convert first" message (mentions preinstalled ImageMagick).
   - `analyzeImageBytes` now: trivial-image short-circuit → normalization → the 5-leg chain (per-leg 150s timeout + 1 retry, pre-existing, kept).
   - `MediaKind` gains `'pdf'`; `classifyKind` maps pdf mime/ext → `'pdf'` (was the broken `→'image'` that made vision models reject application/pdf).
   - NEW export `analyzePdf({bytes,name,mime,question,maxPages?})` — renders up to 3 (max 5) pages via `renderPdfPages`, runs vision per page image, appends the pdftotext layer; on render failure returns ok:false with convert-the-PDF guidance.
   - NEW export `synthesizeSpeech({text, voice?})` — server-side TTS via the bundled `z-ai-web-dev-sdk` `audio.tts.create({input, voice, response_format:'mp3'})` (SDK typings confirmed in `node_modules/z-ai-web-dev-sdk/dist/index.d.ts`; the call returns a raw fetch `Response` → arrayBuffer). 4000-char cap; structured errors. (Tool B was NOT skipped — the SDK HAS a TTS API.)
3. `src/lib/agent.ts`
   - TOOL_DEFS: NEW `generate_video` (prompt required; filename default 'ai-video'; duration 4-20 default 8; style optional) and `generate_speech` (text required; voice, filename optional) — inserted after `generate_image`.
   - Exec switch: NEW `case 'generate_video'` after `generate_image`: renders N=clamp(round(duration/2),3,8) keyframes via the EXISTING keyless Pollinations/FLUX endpoint (`https://image.pollinations.ai/prompt/...?width=1152&height=864&nologo=true&model=flux&seed=<baseSeed>+i*7` — fixed base seed with +7 increments for visual consistency), normalizes each frame to 1152x864 JPEG with sharp, saves to a temp dir under `os.tmpdir()`, stitches via `stitchKeyframeVideo`, then saves `videos/<name>-<hex>.mp4` with `wsWrite(userId, …, base64, {binary:true, mime:'video/mp4'})` (same pattern as generate_image/edit_video). On ffmpeg failure: ok:false + reason, and frames are individually saved to `images/<name>-<hex>-frame-NN.jpg` so the user still gets value. Failed frame renders are tolerated (uses the frames that succeeded).
   - NEW `case 'generate_speech'`: validates text, calls `synthesizeSpeech`, saves `audio/<name>-<hex>.mp3` via wsWrite binary, output tells the path + suggests pairing with `edit_video audio_path`.
   - `case 'analyze_media'`: NEW pdf branch → `analyzePdf` (before the image fallthrough).
   - System prompt: `generate_video` + `generate_speech` lines added to the GENERATION block (same tone as generate_image/search_images) and the TOOL SELECTION RULES line extended ("Need a short video? generate_video. Need a voiceover? generate_speech.").
   - Imports: `rm`/`os` added; `stitchKeyframeVideo` added to the sandbox import.
4. `src/components/agent/ToolCallCard.tsx` (polish, framer-motion only, no new deps)
   - Running state: NEW `RunningShimmer` — 2px indeterminate transform-only sweep on the card's bottom edge (via-primary gradient), disabled on touch devices (`useIsTouchLike`); pulsing dot already provided by `LiveDot` (kept).
   - Result reveal: `CollapsibleContent forceMount` + `AnimatePresence` motion wrapper animating `height: 0 → auto` + opacity on open AND exit (0.26s, `EASE`).
   - Status icons (running spinner / success Check / error X) now crossfade via `AnimatePresence mode="wait"` keyed by state (opacity+scale).
   - NEW exported `ToolCallStack` — stagger container (`staggerContainer`/`staggerItem` from `src/lib/motion.tsx`) to reveal bursts of cards one-by-one; cards keep `scaleIn` variants.
   - Hover lift now uses `usePressGestures()` (no JS gesture listeners / transforms on touch).
   - TOOL_META + argSummary entries added for the new tools (`generate_video` → Clapperboard, `generate_speech` → AudioLines) and media tools (`analyze_media` Eye, `watch_video`/`watch_youtube`/`edit_video` Film).
5. `scripts/media-verify.ts` (NEW) — stub-driven verification (see output below).
6. NOT touched (per constraints): models.ts, providers.ts, files.ts, api/[...seg]/route.ts, plugins.ts, LandingView.tsx, prisma schema, package.json, use-agent-runtime.ts (its mapping already handles generate_video/generate_speech — confirmed at its lines 73-74). No git commits.

## Exact tool names added

- `generate_video` — AI keyframe video → `videos/<name>.mp4`
- `generate_speech` — TTS voiceover → `audio/<name>.mp3`

## How generate_video stitches frames

1. N = clamp(round(duration/2), 3, 8) FLUX keyframes fetched from Pollinations with one fixed base seed + i*7 increments (frame-to-frame visual consistency), 1152x864, nologo, model=flux.
2. Frames normalized to exact 1152x864 JPEG via sharp (removes size-mismatch failures), written to `/tmp/kk-video-<hex>/frame001.jpg…`.
3. `stitchKeyframeVideo` runs ffmpeg through the sandbox's exec mechanism (same as watchVideo/editVideo): first an xfade crossfade chain (`-loop 1 -t hold` per input, `filter_complex` with `scale/crop/setsar/fps` normalization + chained `xfade=transition=fade:duration=0.8:offset=k*(hold-fade)`, hold solved so total ≈ requested duration), else the plain `-framerate N -i frame%03d.jpg -c:v libx264 -pix_fmt yuv420p` sequence.
4. MP4 → base64 → `wsWrite(... 'videos/<name>-<hex>.mp4', {binary:true, mime:'video/mp4'})`; temp dir removed; output message gives the path, size, duration and edit_video chaining hint. Stitch failure ⇒ clear ok:false reason + the frames saved to `images/…-frame-NN.jpg`.

## Image/video analysis fixes ("add image analyzer some problem coming video too")

- Vision chain 5 legs (added 2 OpenRouter qwen legs) — one provider 5xx/429 no longer kills analysis.
- Zero-byte / 1x1-pixel images short-circuit with a clear message instead of provider 400s.
- HEIC/HEIF/AVIF/TIFF/SVG → PNG via sharp (present), else explicit "convert first" message instead of a confusing provider error.
- PDFs: previously classifyKind mapped pdf→image and vision rejected `application/pdf`; now pdf is its own kind → pages rendered to PNG by sandbox pdftoppm (≤3 pages) + pdftotext layer → per-page vision; graceful guidance if poppler is unavailable.
- watchVideo: explicit ffmpeg-missing check with helpful message; 0-frame extraction now retries with a `-vf select` single-pass strategy before failing; fallback frames cleaned up.

## Animation changes (Part 2)

See file #4 above: shimmer progress bar + pulsing dot while running, height/opacity AnimatePresence reveal, icon crossfade, ToolCallStack stagger, touch-device gating, transform/opacity-first (only the requested height reveal animates layout, and only on open/close).

## Verification output (bun --preload scripts/bun-preload.ts scripts/media-verify.ts)

- classifyKind: doc.pdf→pdf, photo.jpg→image, clip.mp4→video, voice.mp3→audio
- isTrivialImage: zero bytes → "file is EMPTY…" message; 1x1 png → "1x1 placeholder/tracking pixel…" message
- inspectImageHeader(1x1 png) → {format:"png",width:1,height:1}
- normalizeImageForVision: heic-named payload → ok=true mime=image/png (sharp conversion); jpg → passthrough
- analyzePdf: garbage pdf → ok=false with clean guidance; mini valid pdf → ok=true pages=1 (pdftoppm render works)
- stitchKeyframeVideo: 3 frames → ok=true duration=4.0s size=7298B crossfaded=true (real ffmpeg xfade encode)
- synthesizeSpeech stubs: empty text / >4000 chars both fail cleanly with messages
- Tool defs: generate_video + generate_speech present, JSON-schema shape VALID (props/required checked)
- `bunx tsc --noEmit`: zero errors in agent.ts / media.ts / sandbox.ts / ToolCallCard.tsx / media-verify.ts (remaining project errors are the pre-existing baseline in zipfs.ts, examples/, mini-services/, probe scripts)
- `bunx eslint` on the five touched files: exit 0
- dev.log: no new compile errors (only the pre-existing vmshell.ts dynamic-require warning)
