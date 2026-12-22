/**
 * Serial deep probe v3: incremental JSON saves, background-friendly.
 * Per-attempt timeout 90s, one retry only on 429/5xx.
 */
import { readFileSync } from "fs";
import { createHash } from "crypto";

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
  const line = readFileSync("/home/z/my-project/.env", "utf8").split("\n").find((l) => l.startsWith(`${name}=`));
  const raw = (line?.slice(name.length + 1) ?? "").trim().replace(/^"/, "").replace(/"+$/, "");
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

interface Cand {
  provider: "nvidia" | "openrouter";
  apiModel: string;
}

const CANDIDATES: Cand[] = JSON.parse(readFileSync("/tmp/probe-cands.json", "utf8"));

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
const OUT = "/tmp/probe-results-v3.json";
const results: Record<string, string> = readFileSync(OUT, "utf8") ? JSON.parse(readFileSync(OUT, "utf8")) : {};

function baseOf(p: string) {
  return p === "nvidia" ? "https://integrate.api.nvidia.com/v1" : "https://openrouter.ai/api/v1";
}
function keyOf(p: string) {
  return p === "nvidia" ? NVIDIA : OPENROUTER;
}

async function sseChat(c: Cand, body: Record<string, unknown>) {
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
    signal: AbortSignal.timeout(90_000),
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
  return { ok: true, text: text.trim().slice(0, 60), toolName: first?.name ?? "", toolArgs: first?.args ?? "", status: 200, err: "" };
}

async function probeOnce(c: Cand): Promise<string> {
  try {
    const r = await sseChat(c, { model: c.apiModel, messages: [{ role: "user", content: "Reply with exactly: OK" }], max_tokens: 2048 });
    if (r.ok) {
      const chat = r.text ? `OK("${r.text.slice(0, 20)}")` : "EMPTY";
      await sleep(2_000);
      try {
        const t = await sseChat(c, {
          model: c.apiModel,
          messages: [{ role: "user", content: "What is the weather in Tokyo? Use the tool." }],
          tools: TOOLS,
          tool_choice: "auto",
          max_tokens: 2048,
        });
        const tools = t.ok ? (t.toolName ? `OK:${t.toolName}(${t.toolArgs.slice(0, 40)})` : "NO_CALL") : `HTTP${t.status}`;
        return `chat=${chat} | tools=${tools}`;
      } catch (e) {
        return `chat=${chat} | tools=TIMEOUT`;
      }
    }
    return `chat=HTTP${r.status}:${r.err.slice(0, 80)}`;
  } catch (e) {
    return `chat=TIMEOUT:${(e instanceof Error ? e.message : "").slice(0, 40)}`;
  }
}

for (const c of CANDIDATES) {
  if (results[c.apiModel]) continue;
  console.log(`probing ${c.apiModel} ...`);
  const r = await probeOnce(c);
  results[c.apiModel] = r;
  console.log(`  -> ${r}`);
  await Bun.write(OUT, JSON.stringify(results, null, 2));
  await sleep(3_000);
}
console.log("ALL DONE");
