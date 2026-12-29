import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getStoredFile, storedFileVisibleToUser, archiveSourcePath } from '@/lib/files';
import {
  ARCHIVE_TEXT_PREVIEW_BYTES,
  archiveFormatForName,
  guessArchiveEntryMime,
  openArchiveEntryStream,
  readArchiveEntry,
} from '@/lib/zipfs';
import { Readable } from 'stream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function jsonErr(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * GET /api/files/<id>/zip-entry?entry=<path>[&download=1]
 *
 * Extracts exactly ONE entry out of a stored archive, on demand:
 *   - default: JSON text preview capped at 1MB (`truncated` flag; binary
 *     entries are reported with binary:true instead of shipping garbage)
 *   - ?download=1: lazy decompression stream with the guessed content-type
 *     (zip entries stream without buffering; tar entries buffer up to 128MB)
 *
 * Guard rails: session + ownership check, path-traversal-safe entry names,
 * per-entry size caps. Text detection mirrors FILES_RAW_MIME_BY_EXT.
 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser(req);
  if (!user) return jsonErr('Not signed in', 401);

  const { id } = await ctx.params;
  const entry = req.nextUrl.searchParams.get('entry');
  if (!entry) return jsonErr('Missing "entry" query parameter', 400);

  const file = await getStoredFile(id, { hydrateEntries: false });
  if (!file) return jsonErr('File not found', 404);
  if (file.kind !== 'zip') return jsonErr('Not an archive', 400);
  if (!(await storedFileVisibleToUser(id, user.id))) return jsonErr('Not allowed', 403);

  const source = await archiveSourcePath(file);
  if (!source) return jsonErr('Archive payload missing — re-upload the archive', 404);

  const format = archiveFormatForName(file.name, file.mime) ?? 'zip';

  // Binary download: lazy stream, hard entry-size guard inside.
  if (req.nextUrl.searchParams.get('download') === '1') {
    const opened = await openArchiveEntryStream(source, entry, { format });
    if (!opened.ok || !opened.stream) {
      return jsonErr(opened.error ?? 'Could not open archive entry', 404);
    }
    return new Response(Readable.toWeb(opened.stream) as unknown as ReadableStream, {
      headers: {
        'content-type': guessArchiveEntryMime(entry) || 'application/octet-stream',
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(entry.split('/').pop() ?? entry)}`,
        'cache-control': 'private, max-age=3600',
      },
    });
  }

  // Text/binary preview: capped at 1MB with an honest truncated flag.
  const read = await readArchiveEntry(source, entry, {
    maxBytes: ARCHIVE_TEXT_PREVIEW_BYTES,
    format,
  });
  if (!read.ok) return jsonErr(read.error ?? 'Could not read archive entry', 404);
  if (read.binary) {
    return NextResponse.json({
      ok: false,
      binary: true,
      size: read.size,
      meta: `Binary file (${(read.size / 1024).toFixed(1)}KB) — download it instead`,
      downloadUrl: `/api/files/${id}/zip-entry?entry=${encodeURIComponent(entry)}&download=1`,
    });
  }
  return NextResponse.json({
    ok: true,
    text: read.data?.toString('utf8') ?? '',
    truncated: read.truncated,
    size: read.size,
    shown: read.data?.byteLength ?? 0,
  });
}
