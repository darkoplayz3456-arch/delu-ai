import { NextRequest } from 'next/server';
import { createReadStream } from 'fs';
import { stat } from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { WORKSPACE_ROOT } from '@/lib/sandbox';

export const runtime = 'nodejs';

const MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

function nodeStreamToWeb(file: string, start?: number, end?: number): ReadableStream<Uint8Array> {
  const stream = createReadStream(file, start !== undefined ? { start, end } : undefined);
  return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
}

/**
 * GET /api/sandbox/files/raw?path=videos/clip.mp4
 * Streams a workspace media file (video/audio/image) with proper content-type
 * and Range support so <video> seeking works.
 */
export async function GET(req: NextRequest) {
  const rel = (req.nextUrl.searchParams.get('path') ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!rel || rel.split('/').includes('..')) {
    return new Response(JSON.stringify({ error: 'Invalid path' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }
  const ext = rel.split('.').pop()?.toLowerCase() ?? '';
  const mime = MIME_BY_EXT[ext];
  if (!mime) {
    return new Response(JSON.stringify({ error: 'Not a previewable media type' }), { status: 415, headers: { 'content-type': 'application/json' } });
  }
  const abs = path.join(WORKSPACE_ROOT, rel);
  const rootAbs = WORKSPACE_ROOT + path.sep;
  if (!abs.startsWith(rootAbs)) {
    return new Response(JSON.stringify({ error: 'Invalid path' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  let size: number;
  try {
    size = (await stat(abs)).size;
  } catch {
    return new Response(JSON.stringify({ error: 'File not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  }

  const range = req.headers.get('range');
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m) {
      let start = m[1] ? Number(m[1]) : 0;
      let end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (!m[1] && m[2]) {
        start = Math.max(size - Number(m[2]), 0);
        end = size - 1;
      }
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) {
        return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      }
      return new Response(nodeStreamToWeb(abs, start, end), {
        status: 206,
        headers: {
          'content-type': mime,
          'content-length': String(end - start + 1),
          'content-range': `bytes ${start}-${end}/${size}`,
          'accept-ranges': 'bytes',
          'cache-control': 'no-store',
        },
      });
    }
  }

  return new Response(nodeStreamToWeb(abs), {
    status: 200,
    headers: {
      'content-type': mime,
      'content-length': String(size),
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    },
  });
}
