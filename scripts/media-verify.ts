/**
 * Verification for the media/agent media-stack changes (task 2-b):
 *   - classifyKind PDF classification
 *   - tiny-image (zero-byte / 1x1) detection
 *   - image header parsing
 *   - sharp-powered exotic-format normalization (HEIC-named payload -> PNG)
 *   - PDF page rendering (pdftoppm) via the sandbox runtime
 *   - keyframe stitching (ffmpeg) via the sandbox runtime
 *   - tool-def JSON-schema sanity for generate_video / generate_speech
 * Run: bun --preload scripts/bun-preload.ts scripts/media-verify.ts
 */
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { classifyKind, isTrivialImage, inspectImageHeader, normalizeImageForVision, analyzePdf, synthesizeSpeech } from '../src/lib/media';
import { stitchKeyframeVideo, renderPdfPages } from '../src/lib/sandbox';
import { TOOLS } from '../src/lib/agent';

/** Minimal valid 1x1 PNG (transparent pixel) — header-built + CRC-verified via sharp round-trip below. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Minimal single-page PDF with a text layer. */
const MINI_PDF = Buffer.from(
  `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>
endobj
4 0 obj
<< /Length 62 >>
stream
BT /F1 14 Tf 24 100 Td (K K Cloud PDF verification page) Tj ET
endstream
endobj
5 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
xref
0 6
0000000000 65535 f 
trailer
<< /Size 6 /Root 1 0 R >>
startxref
0
%%EOF`,
  'utf8',
);

async function main() {
  console.log('=== media-verify (task 2-b) ===\n');

  // 1) classifyKind — PDF is now its own kind (vision models reject application/pdf).
  console.log('[classifyKind]');
  console.log('  doc.pdf (application/pdf) ->', classifyKind('doc.pdf', 'application/pdf'));
  console.log('  photo.jpg (image/jpeg)    ->', classifyKind('photo.jpg', 'image/jpeg'));
  console.log('  clip.mp4 (video/mp4)      ->', classifyKind('clip.mp4', 'video/mp4'));
  console.log('  voice.mp3 (audio/mpeg)    ->', classifyKind('voice.mp3', 'audio/mpeg'));

  // 2) tiny-image short-circuits
  console.log('\n[isTrivialImage]');
  console.log('  zero bytes  ->', isTrivialImage(Buffer.alloc(0), 'image/jpeg', 'broken.jpg'));
  console.log('  1x1 png     ->', isTrivialImage(PNG_1X1, 'image/png', 'pixel.png'));

  // 3) header parsing
  console.log('\n[inspectImageHeader]');
  console.log('  1x1 png ->', JSON.stringify(inspectImageHeader(PNG_1X1)));

  // 4) sharp normalization — PNG payload wearing a .heic name must convert to PNG
  console.log('\n[normalizeImageForVision]');
  const heic = await normalizeImageForVision({ bytes: PNG_1X1, mime: 'image/heic', name: 'photo.heic' });
  console.log('  heic-named payload ->', `ok=${heic.ok} mime=${heic.mime} bytes=${heic.bytes.byteLength} note=${heic.note ?? heic.error ?? ''}`);
  const jpg = await normalizeImageForVision({ bytes: PNG_1X1, mime: 'image/jpeg', name: 'photo.jpg' });
  console.log('  jpg passthrough    ->', `ok=${jpg.ok} mime=${jpg.mime}`);

  // 5) PDF rendering (sandbox pdftoppm) — graceful failure on garbage + real render on a valid PDF
  console.log('\n[analyzePdf / renderPdfPages]');
  const bad = await analyzePdf({ bytes: Buffer.from('not a real pdf'), name: 'broken.pdf', mime: 'application/pdf' });
  console.log('  garbage pdf  ->', `ok=${bad.ok} error-head=${bad.output.split('\n')[1]?.slice(0, 80) ?? ''}`);
  const real = await renderPdfPages(MINI_PDF, 2);
  console.log('  mini pdf     ->', `ok=${real.ok} pages=${real.pages.length} text=${real.text ? `"${real.text.slice(0, 40).trim()}"` : '(none)'}`);

  // 6) keyframe stitching (ffmpeg, sandbox mechanism) — 3 frames -> MP4
  console.log('\n[stitchKeyframeVideo]');
  const sharp = (await import('sharp')).default;
  const dir = await mkdtemp(path.join(tmpdir(), 'kk-verify-'));
  for (let i = 1; i <= 3; i++) {
    const frame = await sharp({
      create: { width: 320, height: 240, channels: 3, background: { r: 40 * i, g: 120, b: 90 } },
    }).jpeg().toBuffer();
    await writeFile(path.join(dir, `frame${String(i).padStart(3, '0')}.jpg`), frame);
  }
  const stitched = await stitchKeyframeVideo({ framesDir: dir, outputPath: path.join(dir, 'out.mp4'), width: 320, height: 240, durationSec: 4 });
  console.log('  3 frames -> ', `ok=${stitched.ok}${stitched.ok ? ` duration=${stitched.durationSec?.toFixed(1)}s size=${stitched.sizeBytes}B crossfaded=${stitched.crossfaded}` : ` error=${stitched.error}`}`);
  await rm(dir, { recursive: true, force: true });

  // 7) synthesizeSpeech validation stub (no live SDK call — empty input must fail cleanly)
  console.log('\n[synthesizeSpeech]');
  const empty = await synthesizeSpeech({ text: '' });
  console.log('  empty text ->', `ok=${empty.ok} error=${empty.error}`);
  const tooLong = await synthesizeSpeech({ text: 'x'.repeat(4001) });
  console.log('  >4000 chars ->', `ok=${tooLong.ok} error=${tooLong.error?.slice(0, 60)}`);

  // 8) new tool defs are valid JSON-schema-shaped objects
  console.log('\n[tool defs]');
  for (const name of ['generate_video', 'generate_speech']) {
    const def = TOOLS.find((t) => t.name === name);
    if (!def) {
      console.log(`  ${name}: MISSING`);
      continue;
    }
    const p = def.parameters as Record<string, unknown>;
    const props = p.properties as Record<string, unknown>;
    const required = Array.isArray(p.required) ? (p.required as string[]) : [];
    const valid =
      p.type === 'object' &&
      Object.values(props).every((v) => v && typeof v === 'object' && typeof (v as Record<string, unknown>).type === 'string') &&
      required.every((r) => r in props);
    console.log(`  ${name}: present, schema ${valid ? 'VALID' : 'INVALID'}, props=[${Object.keys(props).join(', ')}], required=[${required.join(', ')}]`);
  }

  console.log('\n=== done ===');
}

main().catch((e) => {
  console.error('verify failed:', e);
  process.exit(1);
});
