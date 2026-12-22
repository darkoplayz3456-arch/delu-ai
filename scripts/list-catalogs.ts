/** List model catalogs from NVIDIA NIM, OpenRouter, Groq. */
import { readFileSync } from "fs";

function envKey(name: string): string {
  const raw = (readFileSync("/home/z/my-project/.env", "utf8").match(new RegExp(`^${name}="?(.*?)"?$`, "m"))?.[1] ?? "").trim();
  return raw;
}

const NVIDIA = envKey("NVIDIA_API_KEY");
const OPENROUTER = envKey("OPENROUTER_API_KEY");
const GROQ = envKey("GROQ_API_KEY");

async function jget(url: string, key: string, label: string): Promise<any> {
  const res = await fetch(url, { headers: { authorization: `Bearer ${key}` } });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    console.log(`[${label}] HTTP ${res.status} non-JSON: ${text.slice(0, 200)}`);
    return null;
  }
}

const which = process.argv[2] ?? "all";

if (which === "nvidia" || which === "all") {
  const data = await jget("https://integrate.api.nvidia.com/v1/models", NVIDIA, "nvidia");
  if (data?.data) {
    const ids: string[] = data.data.map((m: any) => m.id).sort();
    console.log(`=== NVIDIA NIM (${ids.length}) ===`);
    for (const id of ids) console.log(id);
  }
}

if (which === "groq" || which === "all") {
  const data = await jget("https://api.groq.com/openai/v1/models", GROQ, "groq");
  if (data?.data) {
    const ids: string[] = data.data.map((m: any) => m.id).sort();
    console.log(`=== GROQ (${ids.length}) ===`);
    for (const id of ids) console.log(id);
  }
}

if (which === "openrouter" || which === "all") {
  const res = await fetch("https://openrouter.ai/api/v1/models");
  const data = await res.json();
  const models: any[] = data?.data ?? [];
  console.log(`=== OPENROUTER (${models.length}) — FREE ===`);
  for (const m of models.filter((m) => String(m.id).endsWith(":free"))) {
    const ctx = m.context_length ?? 0;
    console.log(`${m.id} | ctx=${ctx} | ${String(m.name).slice(0, 48)}`);
  }
}
