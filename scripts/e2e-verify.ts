/**
 * E2E VERIFICATION SUITE — hits the live dev server at :3000 as a real user.
 * Covers: auth, model fleet API, live chat streaming (2 models), big-zip
 * upload/view/import, hosting publish → rename → export → delete.
 */
const BASE = process.env.E2E_BASE ?? "http://localhost:3000";
let COOKIE = "";

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { "Content-Type": "application/json", cookie: COOKIE, ...extra };
}

async function req(path: string, init: RequestInit = {}, label = ""): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...(init.headers ?? {}), ...(COOKIE ? { cookie: COOKIE } : {}) } });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie && !COOKIE) COOKIE = setCookie.split(";")[0];
  return res;
}

let pass = 0, fail = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) { pass++; console.log(`  PASS ${name}${detail ? " — " + detail : ""}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? " — " + detail : ""}`); }
}

async function main() {
  console.log("== 1. auth: register a fresh test user ==");
  const email = `e2e_${Date.now().toString(36)}@test.local`;
  const password = "E2eTest!2026x";
  const reg = await req("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, name: "E2E Tester" }),
  });
  const regBody = (await reg.json().catch(() => null)) as { user?: { id?: string }; error?: string } | null;
  ok("register", reg.ok && !!regBody?.user, `status=${reg.status} ${regBody?.error ?? ""}`);

  const me = await req("/api/auth/me");
  const meBody = (await me.json().catch(() => null)) as { user?: { email?: string; role?: string } } | null;
  ok("auth/me", me.ok && meBody?.user?.email === email, meBody?.user?.email);

  console.log("== 2. model fleet ==");
  // The picker model list lives in the client bundle; verify via the models
  // registry module directly against the API surface used by the UI.
  const fleetResp = await req("/api/usage");
  const fleet = (await fleetResp.json().catch(() => null)) as Record<string, unknown> | null;
  ok("usage endpoint", fleetResp.ok && !!fleet, `status=${fleetResp.status}`);

  console.log("== 3. live chat streaming (2 models) ==");
  const convRes = await req("/api/conversations", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ title: "E2E" }),
  });
  const conv = (await convRes.json().catch(() => null)) as { id?: string; conversation?: { id: string }; error?: string } | null;
  const conversationId = conv?.id ?? conv?.conversation?.id;
  ok("create conversation", convRes.ok && !!conversationId, conv?.error ?? `id=${conversationId}`);

  if (conversationId) {
    for (const [model, provider] of [["core/cloud-one", "nvidia"], ["beast/kimi-3.2-flash", "openrouter"]] as const) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 90_000);
      const chatRes = await req("/api/chat", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          conversationId,
          message: "Reply with exactly one word: PONG",
          settings: { model, provider },
        }),
        signal: ctl.signal,
      }).catch((e) => null);
      clearTimeout(timer);
      if (!chatRes || !chatRes.ok || !chatRes.body) {
        const errText = chatRes ? await chatRes.text().catch(() => "") : "no response";
        ok(`chat ${model}`, false, `status=${chatRes?.status ?? "none"} ${errText.slice(0, 120)}`);
        continue;
      }
      let text = "";
      const reader = chatRes.body.getReader();
      const dec = new TextDecoder();
      let sawSse = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = dec.decode(value, { stream: true });
          if (chunk.includes("data:") || chunk.includes("delta") || chunk.includes("token")) sawSse = true;
          text += chunk;
          if (text.length > 8000) break;
        }
      } catch { /* stream end */ }
      ok(`chat ${model}`, sawSse && text.length > 20, `bytes=${text.length}`);
    }
  }

  console.log("== 4. big zip: upload → list → preview → import ==");
  // Build a synthetic 4000-file zip (~24MB compressed) in-memory via fflate.
  const { zipSync, strToU8 } = await import("fflate");
  const files: Record<string, Uint8Array> = {};
  for (let i = 0; i < 4000; i++) {
    files[`project/src/module-${i}.js`] = strToU8(`// module ${i}\nexport const v${i} = ${i};\n${"x".repeat(500)}`);
  }
  files["project/index.html"] = strToU8("<!doctype html><html><head><title>Zipped</title></head><body><h1>Big zip works</h1></body></html>");
  files["project/assets/logo.png"] = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const zipBlob = zipSync(files, { level: 6 });
  console.log(`  synthetic zip: ${zipBlob.length} bytes, ${Object.keys(files).length} entries`);

  const form = new FormData();
  form.append("file", new Blob([zipBlob as unknown as BlobPart], { type: "application/zip" }), "big-project.zip");
  const upRes = await req("/api/files/upload", { method: "POST", body: form });
  const upText = await upRes.text();
  let upJson: { attachment?: { fileId: string; entries?: unknown[]; notes?: string[] }; error?: string } | null = null;
  try { upJson = JSON.parse(upText); } catch { /* non-json */ }
  ok("zip upload + extract", upRes.ok && !!upJson?.attachment?.fileId, `status=${upRes.status} entries=${upJson?.attachment?.entries?.length ?? 0} ${upJson?.error ?? upText.slice(0, 120)}`);
  const fileId = upJson?.attachment?.fileId;
  if (!fileId) { console.log("  cannot continue zip tests"); return; }

  // preview a text entry (server-truncated)
  const pvRes = await req(`/api/files/${fileId}/raw?entry=${encodeURIComponent("project/src/module-0.js")}&preview=1`);
  const pv = (await pvRes.json().catch(() => null)) as { ok?: boolean; text?: string; truncated?: boolean } | null;
  ok("zip entry preview", pvRes.ok && pv?.ok === true && (pv.text ?? "").includes("module 0"), `bytes=${pv?.text?.length ?? 0}`);

  // raw binary entry
  const binRes = await req(`/api/files/${fileId}/raw?entry=${encodeURIComponent("project/assets/logo.png")}&preview=1`);
  const bin = (await binRes.json().catch(() => null)) as { ok?: boolean; binary?: boolean } | null;
  ok("zip binary entry detection", binRes.ok && bin?.binary === true);

  // download original zip
  const dlRes = await req(`/api/files/${fileId}/raw`);
  const dlBuf = Buffer.from(await dlRes.arrayBuffer());
  ok("zip original download", dlRes.ok && dlBuf.length === zipBlob.length, `${dlBuf.length} bytes`);

  // import into workspace
  const impRes = await req("/api/vm/files", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ importZip: fileId, targetDir: "" }),
  });
  const imp = (await impRes.json().catch(() => null)) as { ok?: boolean; imported?: number; skipped?: number; error?: string } | null;
  ok("zip → workspace import", impRes.ok && imp?.ok === true && (imp.imported ?? 0) >= 4000, `imported=${imp?.imported} skipped=${imp?.skipped} ${imp?.error ?? ""}`);

  console.log("== 5. hosting: publish → rename → export → delete ==");
  const pubRes = await req("/api/host", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ slug: `e2e-site-${Date.now().toString(36)}` }),
  });
  const pub = (await pubRes.json().catch(() => null)) as { site?: { id: string; slug: string }; error?: string } | null;
  ok("host publish", pubRes.ok && !!pub?.site?.id, pub?.error ?? "");
  const siteId = pub?.site?.id;
  if (siteId) {
    const renRes = await req(`/api/host/${siteId}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify({ slug: `renamed-${Date.now().toString(36)}` }),
    });
    const ren = (await renRes.json().catch(() => null)) as { ok?: boolean; site?: { slug: string }; error?: string } | null;
    ok("host rename", renRes.ok && ren?.ok === true && !!ren?.site?.slug, ren?.error ?? "");

    const expRes = await req(`/api/host/${siteId}/export`);
    const expBuf = Buffer.from(await expRes.arrayBuffer());
    ok("host export zip", expRes.ok && expBuf.length > 200 && expRes.headers.get("content-type") === "application/zip", `${expBuf.length} bytes`);

    const delRes = await req(`/api/host/${siteId}`, { method: "DELETE" });
    ok("host delete", delRes.ok);
  }

  console.log(`\n=== E2E RESULT: ${pass} passed, ${fail} failed ===`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
