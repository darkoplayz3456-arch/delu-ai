/** Debug streamExtractZip on a synthetic zip — why 0 entries? */
import { zipSync, strToU8 } from "fflate";
import { plugin } from "bun";

plugin({
  name: "stub-server-only",
  setup(build) {
    build.module("server-only", () => ({ exports: { default: undefined }, loader: "object" }));
  },
});

const { streamExtractZip } = await import("../src/lib/files");

const files: Record<string, Uint8Array> = {};
for (let i = 0; i < 50; i++) {
  files[`project/src/module-${i}.js`] = strToU8(`// module ${i}\nexport const v${i} = ${i};\n`);
}
files["project/index.html"] = strToU8("<!doctype html><html><body>hi</body></html>");
const zip = zipSync(files, { level: 6 });
console.log("zip bytes:", zip.length, "entries:", Object.keys(files).length);

try {
  const res = await streamExtractZip(Buffer.from(zip), "/tmp/zip-debug-1");
  console.log("entries:", res.entries.length, "bytesOut:", res.bytesOut, "seen:", res.entriesSeen, "skipped:", res.skippedEntries, "notes:", res.notes.slice(0, 3));
} catch (e) {
  console.log("EXTRACT ERROR:", e instanceof Error ? e.message : e);
}
