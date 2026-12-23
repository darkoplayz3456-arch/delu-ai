/**
 * Probe for the media understanding stack: stages a synthetic PNG into a test
 * user's workspace, then runs resolveMedia + analyzeImageBytes end-to-end.
 * Run: bun --preload scripts/bun-preload.ts scripts/probe-media.ts
 */
import { PrismaClient } from '@prisma/client';
import { vmWriteFile } from '../src/lib/vmfs';
import { resolveMedia, analyzeImageBytes, classifyKind } from '../src/lib/media';

const db = new PrismaClient();

/** Minimal valid 8x8 red PNG (constructed bytes, base64). */
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAJUlEQVR4nGP8z8DwnwEKmBhQ' +
  'gcEMTKBYkGJBigUpFqRYkGJBigUpFgAARRg/dCU+DwAAAABJRU5ErkJggg==';

async function main() {
  const email = `mediaprobe-${Date.now()}@probe.local`;
  const user = await db.user.create({ data: { email, name: 'Media Probe', passwordHash: 'x' } });
  const w = await vmWriteFile(user.id, 'images/test-red.png', PNG_B64, { binary: true, mime: 'image/png' });
  console.log('workspace write:', w.ok, w.error ?? '');

  const resolved = await resolveMedia({ path: 'images/test-red.png', userId: user.id });
  console.log('resolved:', resolved.ok, resolved.ok ? `kind=${resolved.kind} name=${resolved.name} mime=${resolved.mime} bytes=${resolved.bytes.byteLength}` : resolved.error);
  console.log('classifyKind check:', classifyKind('clip.mp4', 'video/mp4'), classifyKind('song.mp3', 'audio/mpeg'), classifyKind('pic.jpg', 'image/jpeg'));

  if (resolved.ok) {
    const analysis = await analyzeImageBytes({
      bytes: resolved.bytes,
      mime: resolved.mime,
      name: resolved.name,
      question: 'What color is this image and what shape is it?',
    });
    console.log('vision analysis (first 300 chars):');
    console.log(analysis.slice(0, 300));
  }

  await db.user.delete({ where: { id: user.id } }).catch(() => {});
  console.log('cleanup done');
  await db.$disconnect();
}

main();
