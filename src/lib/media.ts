import { getStoredFile, resolveUploadPath } from './files';
import { vmReadFile } from './vmfs';
import { watchVideo } from './sandbox';
import { providerChat } from './providers';
import { getSecret } from './secrets';
import { readFile } from 'fs/promises';

/** Vision model fallback chain — primary NVIDIA VL, then OpenRouter free VLs. */
const VISION_CHAIN: Array<{ provider: 'nvidia' | 'openrouter'; model: string; baseUrl: string; keyName: string }> = [
  { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', baseUrl: 'https://integrate.api.nvidia.com/v1', keyName: 'NVIDIA_API_KEY' },
  { provider: 'openrouter', model: 'nvidia/nemotron-3.5-super-vl:free', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'OPENROUTER_API_KEY' },
  { provider: 'openrouter', model: 'google/gemma-4-31b-it:free', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'OPENROUTER_API_KEY' },
];

/**
 * Unified media understanding — lets ANY model SEE images, videos and audio.
 * Uploaded attachments, workspace files and URLs all resolve here; images go
 * to the vision channel, videos to keyframe extraction + vision, audio to
 * speech-to-text. Used by the analyze_media agent tool so a user's upload is
 * never a black box the agent has to pretend it understood.
 */

export type MediaKind = 'image' | 'video' | 'audio';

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
  if (m.startsWith('image/') || IMAGE_EXT.test(name)) return 'image';
  if (m.startsWith('video/') || VIDEO_EXT.test(name)) return 'video';
  if (m.startsWith('audio/') || AUDIO_EXT.test(name)) return 'audio';
  if (m.includes('pdf')) return 'image'; // treat PDFs as page-renderable docs via image path where supported
  return 'image'; // fall through — vision analysis is the most useful default
}

/** One-shot vision analysis of an image buffer. */
export async function analyzeImageBytes(opts: {
  bytes: Buffer;
  mime: string;
  name: string;
  question?: string;
  systemHint?: string;
}): Promise<string> {
  const prompt =
    `You are the vision channel of an AI agent. The user uploaded this file ("${opts.name}"). ` +
    (opts.question
      ? `Answer the user's question about it: "${opts.question}".`
      : 'Describe what you see in concrete detail.') +
    `\n\nCover what matters: objects, people, text (transcribe visible text verbatim), UI elements, code or diagrams, colors, style, quality, and anything unusual. Be precise and grounded — if something is unreadable, say so honestly. Do not invent details.`;
  // Vision fallback chain: NVIDIA VL → OpenRouter free VLs. Each leg gets one
  // retry for transient "safety screening unavailable" style hiccups.
  const base64 = opts.bytes.toString('base64');
  const images = [{ mime: opts.mime || 'image/jpeg', base64 }];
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
  audio: { asr: { create(args: { file_base64: string }): Promise<{ text?: string }> } };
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
