import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getStoredFile, storedFileVisibleToUser, archiveSourcePath } from '@/lib/files';
import { listArchive, ARCHIVE_LIST_MAX_ENTRIES } from '@/lib/zipfs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GET /api/files/<id>/zip-list
 *
 * Lazy archive listing for the Files-tab zip browser. NEVER extracts — zips
 * read only the central directory (yauzl, no decompression) and tar/tar.gz
 * stream their headers. A 200MB archive with 5000 entries lists in
 * milliseconds and the response is capped at ARCHIVE_LIST_MAX_ENTRIES rows
 * (full totals are always counted, `truncated` flags the cap).
 *
 * Query: ?limit=<1..2000> (optional page size, default 2000)
 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }

  const { id } = await ctx.params;
  const file = await getStoredFile(id, { hydrateEntries: false });
  if (!file) {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
  if (file.kind !== 'zip') {
    return NextResponse.json(
      { error: 'Not an archive', supported: 'zip, tar.gz, tgz, tar' },
      { status: 400 },
    );
  }
  if (!(await storedFileVisibleToUser(id, user.id))) {
    return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
  }

  const source = await archiveSourcePath(file);
  if (!source) {
    return NextResponse.json(
      { error: 'Archive payload missing — re-upload the archive' },
      { status: 404 },
    );
  }

  const rawLimit = Number.parseInt(req.nextUrl.searchParams.get('limit') ?? '', 10);
  const maxEntries = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(rawLimit, ARCHIVE_LIST_MAX_ENTRIES)
    : ARCHIVE_LIST_MAX_ENTRIES;

  const listing = await listArchive(source, { maxEntries });
  if (!listing.ok) {
    return NextResponse.json(
      { error: listing.error ?? 'Invalid or corrupted archive' },
      { status: 422 },
    );
  }

  return NextResponse.json({
    ok: true,
    fileId: id,
    name: file.name,
    format: listing.format,
    archiveBytes: listing.archiveBytes,
    entryCount: listing.totalEntries,
    fileCount: listing.fileCount,
    dirCount: listing.dirCount,
    totalUncompressedBytes: listing.totalUncompressedBytes,
    totalCompressedBytes: listing.totalCompressedBytes,
    truncated: listing.truncated,
    maxEntries,
    entries: listing.entries,
  });
}
