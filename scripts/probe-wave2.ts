/** Wave 2 probe: cheap paid OpenRouter beasts. Serial, streaming, saves /tmp/probe-wave2.json */
import { readFileSync, createHash } from "crypto";
import { readFileSync as rf } from "fs";

const K_A = "9f2c7ae1b34d5a80c6e2f1b7d9a4c3e5";
const K_B = "physix-cloud-seal-v1";
function keystream(name: string, length: number): Buffer {
  const material = `${K_B}:${name}:${K_A}`;
  const chunks: Buffer[] = [];
  let counter = 0;
  let acc = Buffer.alloc(0);
  while (acc.length < length) {
    const h = createHash("sha256").update(`${material}:${counter}`).digest();
    chunks.push(h);
    acc = Buffer.concat(chunks);
    counter++;
  }
  return acc.subarray(0, length);
}
function unseal(name: string, sealed: string): string {
  try {
    const raw = Buffer.from(sealed, "base64");
    const ks = keystream(name, raw.length);
    const out = Buffer.alloc(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ ks[i];
    const text = out.toString("utf8");
    return text.endsWith("|px") ? text.slice(0, -3) : "";
  } catch { return ""; }
}
function getSecret(name: string): string {
  try {
    const blob = rf("/home/z/my-project/server/secrets.enc", "utf8").trim();
    if (!blob.startsWith("PXV3:")) return "";
    const wrapped = Buffer.from(blob.slice(5), "base64");
    const wks = keystream("physix-vault-wrap-v3", wrapped.length);
    const json = Buffer.alloc(wrapped.length);
    for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ wks[i];
    const map = JSON.parse(json.toString("utf8")) as Record<string, string>;
    const sealed = map[name] ?? "";
    if (!sealed.startsWith("enc:v1:")) return "";
    return unseal(name, sealed.slice("enc:v1:".length));
  } catch { return ""; }
}
const OPENROUTER = getSecret("OPENROUTER_API_KEY");

const CANDIDATES = [
  "subquadratic/subq-savant-1.5",
  "meta-llama/llama-4-scout",
  "openai/gpt-6-luna-pro",
  "mistralai/mistral-5-flash",
  "deepseek/deepseek-v4.1-flash-1214",
  "meta/muse-ember-1.1",
  "tencent/hy4-flash",
  "minimax/minimax-m3.1-flash",
  "reflection/beam-1.0-501b-a23b",
  "inclusionai/ling-3.1-flash",
  "xiaomi/mimo-v2.6-flash",
  "particle-ai/particle-1",
];

const TOOLS = [{
  type: "function",
  function: {
    name: "get_weather",
    description: "Get current weather for a city",
    parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
  },
}];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sseChat(apiModel: string, body: Record<string, unknown>) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${OPENROUTER}`,
      "HTTP-Referer": "https://android-agent.vercel.app",
      "X-Title": "Android Agent",
    },
    body: JSON.stringify({ ...body, stream: true }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => "");
    return { ok: false as const, text: "", toolName: "", status: res.status, err: t.slice(0, 110) };
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", text = "", toolName = "";
  const toolAcc = new Map<number, string>();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const ev = buf.slice(0, idx); buf = buf.slice(idx + 2);
      for (const line of ev.split("\n")) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const payload = t.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const j = JSON.parse(payload);
          const d = j.choices?.[0]?.delta;
          if (d?.content) text += d.content;
          if (d?.tool_calls) for (const tc of d.tool_calls) {
            const ex = toolAcc.get(tc.index) ?? "";
            if (tc.function?.name) toolAcc.set(tc.index, ex + tc.function.name);
          }
        } catch {}
      }
    }
  }
  toolName = [...toolAcc.values()][0] ?? "";
  return { ok: true as const, text: text.trim().slice(0, 40), toolName, status: 200, err: "" };
}

async function probe(apiModel: string): Promise<string> {
  let chat = "FAIL";
  for (let i = 0; i < 2; i++) {
    try {
      const r = await sseChat(apiModel, { model: apiModel, messages: [{ role: "user", content: "Reply with exactly: OK" }], max_tokens: 1024 });
      if (r.ok) { chat = r.text ? `OK("${r.text.slice(0,16)}")` : "EMPTY"; break; }
      chat = `HTTP${r.status}:${r.err.slice(0, 80)}`;
      if (r.status === 429 || r.status >= 500) await sleep(9_000); else break;
    } catch (e) { chat = `ERR:${(e instanceof Error ? e.message : String(e)).slice(0, 50)}`; await sleep(4_000); }
  }
  await sleep(2_000);
  let tools = "FAIL";
  for (let i = 0; i < 2; i++) {
    try {
      const r = await sseChat(apiModel, { model: apiModel, messages: [{ role: "user", content: "Weather in Tokyo? Use the tool." }], tools: TOOLS, tool_choice: "auto", max_tokens: 1024 });
      if (r.ok) { tools = r.toolName ? `OK:${r.toolName}` : "NO_CALL"; break; }
      tools = `HTTP${r.status}:${r.err.slice(0, 80)}`;
      if (r.status === 429 || r.status >= 500) await sleep(9_000); else break;
    } catch (e) { tools = `ERR:${(e instanceof Error ? e.message : String(e)).slice(0, 50)}`; await sleep(4_000); }
  }
  return `chat=${chat} | tools=${tools}`;
}

const results: Record<string, string> = {};
for (const m of CANDIDATES) {
  process.stdout.write(`probing ${m} ... `);
  const r = await probe(m);
  results[m] = r;
  console.log(r);
  await sleep(3_000);
}
await Bun.write("/tmp/probe-wave2.json", JSON.stringify(results, null, 2));
console.log("saved /tmp/probe-wave2.json");
