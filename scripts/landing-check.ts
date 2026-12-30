#!/usr/bin/env bun
/**
 * landing-check — brand + motion hygiene gate for the landing surfaces.
 *
 * Greps the landing files for banned brand tokens (case-insensitive) and
 * emoji, and asserts landing components with `100vw` also carry an
 * overflow-x guard. Prints OK/FAIL per file; exits 1 on any FAIL.
 *
 * Banned: claude, chatgpt, glm, nvidia, nim, standalone "KK" (the brand is
 * always written "K K Cloud" — hyphenated code identifiers like kk-marquee
 * or kkc.site are code, not brand copy), and emoji anywhere.
 *
 * Run: bun scripts/landing-check.ts
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Run from the project root (bun scripts/landing-check.ts); avoid
// import.meta.dir — repo tsconfig has no Bun types.
const ROOT = process.cwd();

const FILES = [
  "src/components/agent/LandingView.tsx",
  "src/components/agent/HomeView.tsx",
  "src/components/agent/BootSplash.tsx",
  "src/lib/motion.tsx",
  "src/app/globals.css",
];

const BANNED: { name: string; re: RegExp }[] = [
  { name: "claude", re: /\bclaude\b/i },
  { name: "chatgpt", re: /\bchatgpt\b/i },
  { name: "glm", re: /\bglm\b/i },
  { name: "nvidia", re: /\bnvidia\b/i },
  { name: "nim", re: /\bnim\b/i },
  // Standalone "KK" only: not preceded/followed by word chars, hyphens,
  // slashes or underscores — so kk-marquee / kkc.site / kk-composer-fill
  // stay clean while a stray brand misspelling ("KK") still fails.
  { name: "kk", re: /(?<![a-z0-9_/-])kk(?![a-z0-9_-])/i },
  { name: "emoji", re: /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u },
];

let fail = false;

for (const rel of FILES) {
  const p = resolve(ROOT, rel);
  if (!existsSync(p)) {
    console.log(`FAIL ${rel} — file missing`);
    fail = true;
    continue;
  }
  const src = readFileSync(p, "utf8");
  const hits: string[] = [];

  for (const { name, re } of BANNED) {
    const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
    const m = src.match(new RegExp(re.source, flags));
    if (m) hits.push(`${name} x${m.length}`);
  }

  // Landing components must never rely on raw 100vw without an overflow guard.
  if (rel.endsWith(".tsx") && /100vw/.test(src) && !/overflow-x/.test(src)) {
    hits.push("100vw without overflow-x guard x1");
  }

  if (hits.length) {
    fail = true;
    console.log(`FAIL ${rel} — ${hits.join(", ")}`);
  } else {
    console.log(`OK   ${rel}`);
  }
}

console.log(fail ? "\nlanding-check: FAIL" : "\nlanding-check: OK");
process.exit(fail ? 1 : 0);
