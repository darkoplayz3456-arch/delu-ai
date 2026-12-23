/**
 * Serial deep probe v2: unseals env properly, streams, long timeouts.
 * Retests OpenRouter free pool + slow NIM reasoners.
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

function getSecret(name: string): string {
  const raw = (readFileSync("/home/z/my-project/.env", "utf8").match(new RegExp(`^${name}="?(.*?)"?$`, "m"))?.[1] ?? "").trim();
  if (!raw) return "";
  if (!raw.startsWith("enc:v1:")) return raw;
  const data = Buffer.from(raw.slice("enc:v1:".length), "base64");
  const ks = keystream(name, data.length);
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[i];
  const text = out.toString("utf8");
  return text.endsWith("|px") ? text.slice(0, -3) : "";
}

const NVIDIA = getSecret("NVIDIA_API_KEY");
const OPENROUTER = getSecret("OPENROUTER_API_KEY");
console.log(`nvidia key: ${NVIDIA.slice(0, 8)}… (${NVIDIA.length}) | openrouter key: ${OPENROUTER.slice(0, 10)}… (${OPENROUTER.length})`);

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

function baseOf(p: string) {
  return p === "nvidia" ? "https://integrate.api.nvidia.com/v1" : "https://openrouter.ai/api/v1";
}
function keyOf(p: string) {
  return p === "nvidia" ? NVIDIA : OPENROUTER;
}

async function sseChat(c: Cand, body: Record<string, unknown>): Promise<{ ok: boolean; text: string; toolName: string; toolArgs: string; status: number; err: string }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${keyOf(c.provider)}`,
  };
  if (c.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://android-agent.vercel.app";
    headers["X-Title"] = "Android Agent";
  }
  const res = await fetch(`${baseOf(c.provider)}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...body, stream: true }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => "");
    return { ok: false, text: "", toolName: "", toolArgs: "", status: res.status, err: t.slice(0, 140) };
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
  return { ok: true, text: text.trim().slice(0, 60), toolName, toolArgs, status: 200, err: "" };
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
await Bun.write("/tmp/probe-results-v2.json", JSON.stringify(results, null, 2));
console.log("saved /tmp/probe-results-v2.json");
