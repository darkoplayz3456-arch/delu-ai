import { zipSync, strToU8 } from "fflate";
import { plugin } from "bun";
plugin({ name: "stub-server-only", setup(build) { build.module("server-only", () => ({ exports: { default: undefined }, loader: "object" })); } });
const { streamExtractZip } = await import("/home/z/my-project/src/lib/files");

const files: Record<string, Uint8Array> = {};
for (let i = 0; i < 4000; i++) {
  files[`project/src/module-${i}.js`] = strToU8(`// module ${i}\nexport const v${i} = ${i};\n${"x".repeat(500)}`);
}
files["project/index.html"] = strToU8("<!doctype html><html><head><title>Zipped</title></head><body><h1>Big zip works</h1></body></html>");
files["project/assets/logo.png"] = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const zip = zipSync(files, { level: 6 });
console.log("zip bytes:", zip.length, "entries:", Object.keys(files).length);
try {
  const res = await streamExtractZip(Buffer.from(zip), "/tmp/zip-debug-2");
  console.log("entries:", res.entries.length, "seen:", res.entriesSeen, "skipped:", res.skippedEntries, "notes:", res.notes.slice(0, 2));
} catch (e) {
  console.log("EXTRACT ERROR:", e instanceof Error ? e.message : e);
}
