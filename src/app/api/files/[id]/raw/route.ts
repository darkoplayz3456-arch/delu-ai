import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { resolveUploadPath, getStoredFile } from '@/lib/files';
import { readFile } from 'fs/promises';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const entry = req.nextUrl.searchParams.get('entry') ?? undefined;

  const file = await getStoredFile(id);
  if (!file) {
    return new Response(JSON.stringify({ error: 'File not found' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }

  const abs = resolveUploadPath(file, entry || undefined);
  if (!abs) {
    return new Response(JSON.stringify({ error: 'Invalid file path' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  try {
    const buf = await readFile(abs);
    const mime = entry ? guessMime(entry) : file.mime;
    const download = req.nextUrl.searchParams.get('download') === '1';
    const headers: Record<string, string> = {
      'content-type': mime || 'application/octet-stream',
      'content-disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(entry ?? file.name)}`,
      'cache-control': 'private, max-age=3600',
    };
    return new Response(new Uint8Array(buf), { headers });
  } catch {
    return new Response(JSON.stringify({ error: 'File content not available' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
}

const MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', ts: 'text/typescript',
  tsx: 'text/typescript', jsx: 'text/javascript', py: 'text/x-python', rb: 'text/x-ruby',
  go: 'text/x-go', rs: 'text/x-rust', java: 'text/x-java', c: 'text/x-c', cpp: 'text/x-c++',
  html: 'text/html', htm: 'text/html', css: 'text/css', xml: 'application/xml',
  yml: 'text/yaml', yaml: 'text/yaml', toml: 'text/plain', sh: 'text/x-sh',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
};

function guessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

void db;
