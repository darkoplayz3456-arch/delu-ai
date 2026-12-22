/**
 * Serial deep probe v2: unseals env properly, streams, long timeouts.
 * Retests OpenRouter free pool + slow NIM reasoners. Saves /tmp/probe-v2.json
 */
import { readFileSync } from "fs";
import { createHash } from "crypto";

// --- unseal (mirror of src/lib/secrets.ts) ---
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
  } catch {
    return "";
  }
}

function getSecret(name: string): string {
  // 1) process env, 2) sealed vault file server/secrets.enc
  const raw = (process.env[name] ?? "").trim();
  if (raw) return raw.startsWith("enc:v1:") ? unseal(name, raw.slice("enc:v1:".length)) : raw;
  try {
    const blob = readFileSync("/home/z/my-project/server/secrets.enc", "utf8").trim();
    if (!blob.startsWith("PXV3:")) return "";
    const wrapped = Buffer.from(blob.slice(5), "base64");
    const wks = keystream("physix-vault-wrap-v3", wrapped.length);
    const json = Buffer.alloc(wrapped.length);
    for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ wks[i];
    const map = JSON.parse(json.toString("utf8")) as Record<string, string>;
    const sealed = map[name] ?? "";
    if (!sealed.startsWith("enc:v1:")) return "";
    return unseal(name, sealed.slice("enc:v1:".length));
  } catch {
    return "";
  }
}

const NVIDIA = getSecret("NVIDIA_API_KEY");
const OPENROUTER = getSecret("OPENROUTER_API_KEY");
console.log(`nvidia: ${NVIDIA.slice(0, 8)}…(${NVIDIA.length}) | openrouter: ${OPENROUTER.slice(0, 10)}…(${OPENROUTER.length})`);

interface Cand {
  provider: "nvidia" | "openrouter";
  apiModel: string;
}

const CANDIDATES: Cand[] = [
  { provider: "openrouter", apiModel: "prime-intellect/intellect-4:free" },
  { provider: "openrouter", apiModel: "scaledown/toolcall-fast:free" },
  { provider: "openrouter", apiModel: "recursive/flint-latest:free" },
  { provider: "openrouter", apiModel: "google/gemma-4-31b-it:free" },
  { provider: "openrouter", apiModel: "google/gemma-4-26b-a4b-it:free" },
  { provider: "openrouter", apiModel: "nvidia/nemotron-3.5-lightning:free" },
  { provider: "nvidia", apiModel: "moonshotai/kimi-k3.1-pro" },
  { provider: "nvidia", apiModel: "minimaxai/minimax-m3.1-flash" },
  { provider: "nvidia", apiModel: "stepfun-ai/step-5-preview" },
  { provider: "nvidia", apiModel: "nvidia/nemotron-3.5-bolt-e4b" },
];

const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_weather",
      description: "Get current weather for a city",
      parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
    },
  },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sseChat(c: Cand, body: Record<string, unknown>) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${c.provider === "nvidia" ? NVIDIA : OPENROUTER}`,
  };
  if (c.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://android-agent.vercel.app";
    headers["X-Title"] = "Android Agent";
  }
  const base = c.provider === "nvidia" ? "https://integrate.api.nvidia.com/v1" : "https://openrouter.ai/api/v1";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...body, stream: true }),
    signal: AbortSignal.timeout(150_000),
  });
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => "");
    return { ok: false as const, text: "", toolName: "", toolArgs: "", status: res.status, err: t.slice(0, 140) };
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  let toolName = "";
  let toolArgs = "";
  const toolAcc = new Map<number, { name: string; args: string }>();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const ev = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of ev.split("\n")) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const payload = t.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const j = JSON.parse(payload);
          const d = j.choices?.[0]?.delta;
          if (d?.content) text += d.content;
          if (d?.tool_calls) {
            for (const tc of d.tool_calls) {
              const ex = toolAcc.get(tc.index) ?? { name: "", args: "" };
              if (tc.function?.name) ex.name += tc.function.name;
              if (tc.function?.arguments) ex.args += tc.function.arguments;
              toolAcc.set(tc.index, ex);
            }
          }
        } catch {}
      }
    }
  }
  const first = [...toolAcc.values()][0];
  toolName = first?.name ?? "";
  toolArgs = first?.args ?? "";
  return { ok: true as const, text: text.trim().slice(0, 60), toolName, toolArgs, status: 200, err: "" };
}

async function probe(c: Cand): Promise<string> {
  let chat = "FAIL";
  for (let i = 0; i < 2; i++) {
    try {
      const r = await sseChat(c, { model: c.apiModel, messages: [{ role: "user", content: "Reply with exactly: OK" }], max_tokens: 2048 });
      if (r.ok) {
        chat = r.text ? `OK("${r.text.slice(0, 20)}")` : "EMPTY";
        break;
      }
      chat = `HTTP${r.status}:${r.err.slice(0, 90)}`;
      if (r.status === 429 || r.status >= 500) await sleep(12_000);
      else break;
    } catch (e) {
      chat = `ERR:${(e instanceof Error ? e.message : String(e)).slice(0, 60)}`;
      await sleep(5_000);
    }
  }
  await sleep(2_500);
  let tools = "FAIL";
  for (let i = 0; i < 2; i++) {
    try {
      const r = await sseChat(c, {
        model: c.apiModel,
        messages: [{ role: "user", content: "What is the weather in Tokyo? Use the tool." }],
        tools: TOOLS,
        tool_choice: "auto",
        max_tokens: 2048,
      });
      if (r.ok) {
        tools = r.toolName ? `OK:${r.toolName}(${r.toolArgs.slice(0, 40)})` : "NO_CALL";
        break;
      }
      tools = `HTTP${r.status}:${r.err.slice(0, 90)}`;
      if (r.status === 429 || r.status >= 500) await sleep(12_000);
      else break;
    } catch (e) {
      tools = `ERR:${(e instanceof Error ? e.message : String(e)).slice(0, 60)}`;
      await sleep(5_000);
    }
  }
  return `chat=${chat} | tools=${tools}`;
}

const results: Record<string, string> = {};
for (const c of CANDIDATES) {
  process.stdout.write(`probing ${c.apiModel} ... `);
  const r = await probe(c);
  results[c.apiModel] = r;
  console.log(r);
  await sleep(4_000);
}
await Bun.write("/tmp/probe-v2.json", JSON.stringify(results, null, 2));
console.log("saved /tmp/probe-v2.json");
