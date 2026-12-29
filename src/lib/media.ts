import { getStoredFile, resolveUploadPath } from './files';
import { vmReadFile } from './vmfs';
import { watchVideo, renderPdfPages } from './sandbox';
import { providerChat } from './providers';
import { getSecret } from './secrets';
import { readFile } from 'fs/promises';

/** Vision model fallback chain — primary NVIDIA VL, then OpenRouter free VLs.
 *  Four legs deep so a single provider hiccup (safety-screening 5xx, rate
 *  limit, regional outage) never leaves the user's upload unexplained. */
const VISION_CHAIN: Array<{ provider: 'nvidia' | 'openrouter'; model: string; baseUrl: string; keyName: string }> = [
  { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', baseUrl: 'https://integrate.api.nvidia.com/v1', keyName: 'NVIDIA_API_KEY' },
  { provider: 'openrouter', model: 'nvidia/nemotron-3.5-super-vl:free', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'OPENROUTER_API_KEY' },
  { provider: 'openrouter', model: 'google/gemma-4-31b-it:free', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'OPENROUTER_API_KEY' },
  { provider: 'openrouter', model: 'qwen/qwen3-vl-30b-a3b-instruct', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'OPENROUTER_API_KEY' },
  { provider: 'openrouter', model: 'qwen/qwen3.7-flash', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'OPENROUTER_API_KEY' },
];

/**
 * Unified media understanding — lets ANY model SEE images, videos and audio.
 * Uploaded attachments, workspace files and URLs all resolve here; images go
 * to the vision channel, videos to keyframe extraction + vision, audio to
 * speech-to-text. Used by the analyze_media agent tool so a user's upload is
 * never a black box the agent has to pretend it understood.
 */

export type MediaKind = 'image' | 'video' | 'audio' | 'pdf';

export interface MediaAnalysis {
  kind: MediaKind;
  name: string;
  mime: string;
  sizeBytes: number;
  title: string;
  output: string;
}

const VISION_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const VISION_BASE_URL = 'https://integrate.api.nvidia.com/v1';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|tiff?|svg|ico|heic)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|mkv|avi|m4v|ogv|3gp|flv|wmv)$/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a|flac|aac|opus|wma|webma)$/i;

export interface ResolvedMedia {
  ok: true;
  kind: MediaKind;
  name: string;
  mime: string;
  bytes: Buffer;
  fileId?: string;
  workspacePath?: string;
}

export async function resolveMedia(opts: {
  fileId?: string;
  path?: string;
  url?: string;
  userId?: string;
}): Promise<ResolvedMedia | { ok: false; error: string }> {
  const { fileId, path, url, userId } = opts;

  if (fileId) {
    const stored = await getStoredFile(fileId);
    if (!stored) return { ok: false, error: `No uploaded file with id ${fileId}` };
    const abs = resolveUploadPath(stored);
    if (!abs) return { ok: false, error: `Could not resolve the uploaded file "${stored.name}"` };
    try {
      const bytes = await readFile(abs);
      return {
        ok: true,
        kind: classifyKind(stored.name, stored.mime),
        name: stored.name,
        mime: stored.mime || 'application/octet-stream',
        bytes,
        fileId,
      };
    } catch (e) {
      return { ok: false, error: `Upload file unreadable: ${(e as Error).message.slice(0, 120)}` };
    }
  }

  if (path) {
    if (!userId) return { ok: false, error: 'Workspace paths require a signed-in user' };
    const row = await vmReadFile(userId, path);
    if (!row.ok || row.content === undefined) return { ok: false, error: row.error ?? 'Workspace file not found' };
    const bytes = row.binary ? Buffer.from(row.content, 'base64') : Buffer.from(row.content, 'utf8');
    return {
      ok: true,
      kind: classifyKind(path, row.mime ?? ''),
      name: path.split('/').pop() || path,
      mime: row.mime ?? 'application/octet-stream',
      bytes,
      workspacePath: path,
    };
  }

  if (url) {
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(90_000), redirect: 'follow' });
    } catch (e) {
      return { ok: false, error: `Could not download media: ${(e as Error).message.slice(0, 120)}` };
    }
    if (!res.ok) return { ok: false, error: `Media URL returned HTTP ${res.status}` };
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength > 80 * 1024 * 1024) return { ok: false, error: 'Media exceeds the 80MB download cap' };
    const bytes = Buffer.from(arrayBuf);
    const mime = res.headers.get('content-type') ?? '';
    const nameFromUrl = decodeURIComponent((url.split('?')[0].split('/').pop() || 'media')).slice(0, 120);
    return { ok: true, kind: classifyKind(nameFromUrl, mime), name: nameFromUrl, mime: mime || 'application/octet-stream', bytes };
  }

  return { ok: false, error: 'Provide one of: file_id (upload attachment), path (workspace file), or url' };
}

export function classifyKind(name: string, mime: string): MediaKind {
  const m = (mime || '').toLowerCase();
  const n = (name || '').toLowerCase();
  if (m.includes('pdf') || n.endsWith('.pdf')) return 'pdf'; // vision models reject application/pdf — analyzePdf renders pages first
  if (m.startsWith('image/') || IMAGE_EXT.test(name)) return 'image';
  if (m.startsWith('video/') || VIDEO_EXT.test(name)) return 'video';
  if (m.startsWith('audio/') || AUDIO_EXT.test(name)) return 'audio';
  return 'image'; // fall through — vision analysis is the most useful default
}

/** Reads intrinsic width/height straight from image magic bytes (PNG/JPEG/GIF/WEBP). */
export function inspectImageHeader(bytes: Buffer): { format?: string; width?: number; height?: number } {
  try {
    if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return { format: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    }
    if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      return { format: 'gif', width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
    }
    if (bytes.length >= 30 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) {
      // RIFF....WEBP — VP8/VP8L/VP8X chunks carry the size at varying offsets
      const fourcc = bytes.toString('ascii', 12, 16);
      if (fourcc === 'VP8 ' && bytes.length >= 30) return { format: 'webp', width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
      if (fourcc === 'VP8L' && bytes.length >= 25) {
        const b = bytes.readUInt32LE(21);
        return { format: 'webp', width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
      return { format: 'webp' };
    }
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      // JPEG: scan segment markers for SOF0-SOF15 (except DHT/DAC/JPG)
      let off = 2;
      while (off + 9 < bytes.length) {
        if (bytes[off] !== 0xff) break;
        const marker = bytes[off + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
        const len = bytes.readUInt16BE(off + 2);
        if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { format: 'jpeg', height: bytes.readUInt16BE(off + 5), width: bytes.readUInt16BE(off + 7) };
        }
        off += 2 + len;
      }
      return { format: 'jpeg' };
    }
  } catch { /* corrupt header — treat as opaque */ }
  return {};
}

/**
 * True when the bytes cannot possibly carry useful visual content (0-byte
 * downloads, 1x1 tracking pixels, 2x2 spacers). Detecting this EARLY avoids
 * burning the whole vision chain on a guaranteed-to-fail request.
 */
export function isTrivialImage(bytes: Buffer, mime: string, name: string): string | null {
  if (!bytes.byteLength) return `the file is EMPTY (0 bytes) — the download or upload failed; ask the user to re-send it`;
  const head = inspectImageHeader(bytes);
  if (head.width !== undefined && head.height !== undefined && head.width <= 2 && head.height <= 2) {
    return `the image is a ${head.width}x${head.height} placeholder/tracking pixel (${name}) — there is nothing to see; ask for the real image`;
  }
  if (!head.format && mime !== 'image/svg+xml' && bytes.byteLength < 128) {
    return `the file is only ${bytes.byteLength} bytes and not a recognizable image format — likely a failed download or a truncated upload`;
  }
  return null;
}

const EXOTIC_IMAGE_RE = /(heic|heif|avif|tiff?|svg)/i;
const VISION_FRIENDLY_RE = /(jpeg|jpg|png|webp|gif)/i;

/**
 * Converts formats vision models choke on (HEIC/HEIF/AVIF/TIFF/SVG) to PNG via
 * sharp when sharp is available; returns a clear "convert it first" message
 * when neither sharp nor the format can help, instead of surfacing a confusing
 * provider 400 later.
 */
export async function normalizeImageForVision(opts: {
  bytes: Buffer;
  mime: string;
  name: string;
}): Promise<{ ok: boolean; bytes: Buffer; mime: string; note?: string; error?: string }> {
  const mime = (opts.mime || '').toLowerCase();
  const ext = (opts.name.split('.').pop() ?? '').toLowerCase();
  const exotic = EXOTIC_IMAGE_RE.test(mime) || EXOTIC_IMAGE_RE.test(ext);
  if (!exotic) {
    if (VISION_FRIENDLY_RE.test(mime) || VISION_FRIENDLY_RE.test(ext) || opts.bytes[0] === 0xff || opts.bytes[0] === 0x89) {
      return { ok: true, bytes: opts.bytes, mime: mime.startsWith('image/') ? mime : 'image/jpeg' };
    }
    // Unknown container but plausible image payload — let the vision chain try as-is.
    return { ok: true, bytes: opts.bytes, mime: mime.startsWith('image/') ? mime : 'image/jpeg' };
  }
  try {
    const sharp = (await import('sharp')).default;
    const png = await sharp(opts.bytes, { animated: false }).rotate().png({ quality: 90 }).toBuffer();
    if (png.byteLength > 0) {
      return { ok: true, bytes: png, mime: 'image/png', note: `${(ext || mime || 'exotic format').toUpperCase()} converted to PNG for vision` };
    }
  } catch {
    // fall through to the explicit unsupported message below
  }
  return {
    ok: false,
    bytes: opts.bytes,
    mime: opts.mime,
    error: `format ${ext ? `.${ext}` : mime || 'unknown'} is not supported for vision analysis${ext === 'svg' ? ' (SVG is vector markup — screenshot or rasterize it first)' : ''} — ask the user to convert it to PNG/JPG first (e.g. run_shell "convert input.heic output.jpg" — ImageMagick is preinstalled)`,
  };
}

/** One-shot vision analysis of an image buffer. */
export async function analyzeImageBytes(opts: {
  bytes: Buffer;
  mime: string;
  name: string;
  question?: string;
  systemHint?: string;
}): Promise<string> {
  // Short-circuit the hopeless cases BEFORE spending the vision chain:
  // zero-byte downloads and 1x1 tracking pixels fail on every provider.
  const trivial = isTrivialImage(opts.bytes, opts.mime, opts.name);
  if (trivial) return `(vision skipped: ${trivial})`;

  // HEIC/AVIF/TIFF/SVG → PNG via sharp (when present), with an honest
  // unsupported-format message instead of an opaque provider error.
  const norm = await normalizeImageForVision({ bytes: opts.bytes, mime: opts.mime, name: opts.name });
  if (!norm.ok) return `(vision unavailable: ${norm.error})`;

  const prompt =
    `You are the vision channel of an AI agent. The user uploaded this file ("${opts.name}"). ` +
    (opts.question
      ? `Answer the user's question about it: "${opts.question}".`
      : 'Describe what you see in concrete detail.') +
    `\n\nCover what matters: objects, people, text (transcribe visible text verbatim), UI elements, code or diagrams, colors, style, quality, and anything unusual. Be precise and grounded — if something is unreadable, say so honestly. Do not invent details.`;
  // Vision fallback chain: NVIDIA VL → OpenRouter free VLs (now 5 legs incl.
  // qwen3-vl / qwen3.7-flash). Each leg gets one retry for transient
  // "safety screening unavailable" style hiccups, and a hard per-leg timeout.
  const base64 = norm.bytes.toString('base64');
  const images = [{ mime: norm.mime || 'image/jpeg', base64 }];
  let lastErr = '';
  for (const leg of VISION_CHAIN) {
    const apiKey = getSecret(leg.keyName);
    if (!apiKey) continue;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 2500));
        const turn = await providerChat(
          { provider: leg.provider, apiKey, baseUrl: leg.baseUrl, model: leg.model },
          opts.systemHint ?? 'You are a precise, honest image analyst. Ground every claim in what is actually visible.',
          [{ role: 'user', text: prompt, images }],
          [],
          { onDelta: () => {}, signal: AbortSignal.timeout(150_000) },
        );
        return turn.text || '(vision returned no text)';
      } catch (e) {
        lastErr = `${leg.model}: ${(e as Error).message.slice(0, 120)}`;
      }
    }
  }
  return `(vision analysis failed: ${lastErr})`;
}

/** PDF "vision": render pages to PNGs (sandbox pdftoppm), then analyze each
 *  page image + the extracted text layer. Vision models reject
 *  application/pdf directly — this is the only path that actually SEES a PDF. */
export async function analyzePdf(opts: {
  bytes: Buffer;
  name: string;
  mime: string;
  question?: string;
  maxPages?: number;
}): Promise<{ ok: boolean; output: string }> {
  const maxPages = Math.min(Math.max(opts.maxPages ?? 3, 1), 5);
  const sizeKb = Math.max(1, Math.round(opts.bytes.byteLength / 1024));
  const render = await renderPdfPages(opts.bytes, maxPages);
  const head = `# PDF analysis: ${opts.name}\nType: ${opts.mime || 'application/pdf'} · ${sizeKb} KB\n`;
  if (!render.ok) {
    return {
      ok: false,
      output: `${head}\n${render.error ?? 'PDF rendering failed'}\n\n` +
        `Alternatives: ask the user to convert the PDF to images or paste its text; ` +
        `or (in the VM) run_shell "pdftotext file.pdf -" to read the text layer directly.`,
    };
  }
  const parts: string[] = [head + `Pages analyzed: ${render.pageCount}${render.pageCount === maxPages ? ` (first ${maxPages} pages)` : ''}\n`];
  for (const page of render.pages) {
    const pageBuf = Buffer.from(page.base64, 'base64');
    const q = opts.question ? `${opts.question} (this is page ${page.index} of the PDF)` : undefined;
    const analysis = await analyzeImageBytes({ bytes: pageBuf, mime: 'image/png', name: `${opts.name} page ${page.index}`, question: q });
    parts.push(`## Page ${page.index}\n${analysis}\n`);
  }
  if (render.text) {
    parts.push(`## Extracted text (pdftotext, first pages)\n${render.text.slice(0, 6000)}${render.text.length > 6000 ? '\n... [text truncated]' : ''}`);
  }
  if (opts.question) {
    parts.push(`\nRegarding the question "${opts.question}": base your answer on the page analyses${render.text ? ' and the extracted text' : ''} above.`);
  }
  return { ok: true, output: truncateLocal(parts.join('\n')) };
}

function truncateLocal(s: string, max = 13_500): string {
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n... [output truncated, ${s.length - max} more chars]`;
}

/** Transcribe audio via the sandbox STT provider; graceful metadata fallback. */
export async function transcribeAudioBytes(opts: {
  bytes: Buffer;
  mime: string;
  name: string;
}): Promise<{ text?: string; note?: string }> {
  try {
    const mod = await import('z-ai-web-dev-sdk');
    const ZAI = (mod as unknown as { default: { create(): Promise<ZaiClient> } }).default;
    const zai = await ZAI.create();
    const res = await zai.audio.asr.create({ file_base64: opts.bytes.toString('base64') });
    if (res?.text) return { text: res.text };
    return { note: 'Speech-to-text returned no transcript' };
  } catch (e) {
    return { note: `Speech-to-text unavailable (${(e as Error).message.slice(0, 120)}) — report the audio metadata instead` };
  }
}

interface ZaiClient {
  audio: {
    asr: { create(args: { file_base64: string }): Promise<{ text?: string }> };
    tts: { create(args: { input: string; voice?: string; response_format?: string; model?: string }): Promise<Response> };
  };
}

/**
 * Text-to-speech via the bundled z-ai-web-dev-sdk (audio.tts.create — the
 * server-side twin of the client's speechSynthesis helper). Returns MP3 bytes;
 * the caller saves them into the user's workspace (audio/…).
 */
export async function synthesizeSpeech(opts: {
  text: string;
  voice?: string;
}): Promise<{ ok: boolean; audio?: Buffer; mime?: string; error?: string }> {
  const text = (opts.text ?? '').trim();
  if (!text) return { ok: false, error: 'Nothing to speak — the text was empty' };
  if (text.length > 4000) return { ok: false, error: `Text too long for one speech render (${text.length} chars, max 4000) — split it into parts` };
  try {
    const mod = await import('z-ai-web-dev-sdk');
    const ZAI = (mod as unknown as { default: { create(): Promise<ZaiClient> } }).default;
    const zai = await ZAI.create();
    const res: Response = await zai.audio.tts.create({
      input: text,
      ...(opts.voice ? { voice: opts.voice } : {}),
      response_format: 'mp3',
    });
    if (!res || typeof (res as Response).arrayBuffer !== 'function') {
      return { ok: false, error: 'TTS service returned an unexpected response shape' };
    }
    if (!(res as Response).ok) {
      const errText = await (res as Response).text().catch(() => '');
      return { ok: false, error: `TTS service error (HTTP ${(res as Response).status})${errText ? `: ${errText.slice(0, 160)}` : ''}` };
    }
    const buf = Buffer.from(await (res as Response).arrayBuffer());
    if (!buf.byteLength) return { ok: false, error: 'TTS returned empty audio — try a shorter text or a different voice' };
    return { ok: true, audio: buf, mime: 'audio/mpeg' };
  } catch (e) {
    return { ok: false, error: `Speech synthesis unavailable (${(e as Error).message.slice(0, 160)})` };
  }
}

/** Video analysis: keyframes + vision (shared with watch_video). */
export async function analyzeVideo(opts: {
  fileId?: string;
  workspacePath?: string;
  workspaceUserId?: string;
  url?: string;
  question?: string;
  maxFrames?: number;
}): Promise<{ ok: boolean; output: string }> {
  const result = await watchVideo({
    url: opts.url,
    fileId: opts.fileId,
    workspacePath: opts.workspacePath,
    workspaceUserId: opts.workspaceUserId,
    maxFrames: opts.maxFrames,
  });
  if (!result.frames.length) {
    return { ok: false, output: `Could not read the video: ${result.error ?? 'no frames extracted'}` };
  }
  const stamps = result.frames.map((f) => f.timestampSec).join(', ');
  const prompt =
    `You are the vision channel of an AI agent watching a video on behalf of its user. ` +
    `The images below are evenly-spaced keyframes from ONE video` +
    `${result.durationSec ? ` (${Math.round(result.durationSec)}s long` : ''}${result.width ? `, ${result.width}x${result.height}` : result.durationSec ? ')' : ''}` +
    `. Frame timestamps in order: ${stamps}s.` +
    (opts.question ? `\n\nAnswer this specific question about the video: "${opts.question}"` : '') +
    `\n\nAnalyze what you SEE: subject, segment-by-segment timeline, visual style, on-screen text (transcribe verbatim), notable objects/people/actions. Ground everything in the actual frames; be honest about unclear ones.`;
  const apiKey = getSecret('NVIDIA_API_KEY');
  let analysis = '';
  if (apiKey) {
    try {
      const turn = await providerChat(
        { provider: 'nvidia', apiKey, baseUrl: VISION_BASE_URL, model: VISION_MODEL },
        'You are a precise video-frame analyst. Ground every observation in the frames.',
        [{ role: 'user', text: prompt, images: result.frames.map((f) => ({ mime: 'image/jpeg', base64: f.base64 })) }],
        [],
        { onDelta: () => {}, signal: AbortSignal.timeout(180_000) },
      );
      analysis = turn.text;
    } catch (e) {
      analysis = `(vision pass failed: ${(e as Error).message.slice(0, 120)} — frame metadata below still stands)`;
    }
  } else {
    analysis = '(vision unavailable — metadata only)';
  }
  const mins = result.durationSec ? Math.floor(result.durationSec / 60) : 0;
  const secs = result.durationSec ? Math.round(result.durationSec % 60) : 0;
  const header =
    `# Video analysis${result.title ? `: ${result.title}` : ''}\n` +
    `Source: ${result.source}${result.durationSec ? ` · ${mins}m ${secs}s` : ''}${result.width ? ` · ${result.width}x${result.height}` : ''} · ${result.frames.length} keyframes (${stamps}s)\n\n`;
  return { ok: true, output: header + (analysis || '(no analysis produced)') + (result.transcript ? `\n\n## Transcript\n${result.transcript.slice(0, 6000)}` : '') };
}
