/** Verifies the fresh-chat recap fires for a user WITH prior history. */
const BASE = process.env.E2E_BASE ?? "https://android-agent-ten.vercel.app";
let COOKIE = "";
async function req(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...(init.headers ?? {}), ...(COOKIE ? { cookie: COOKIE } : {}) } });
  const sc = res.headers.get("set-cookie");
  if (sc && !COOKIE) COOKIE = sc.split(";")[0];
  return res;
}
async function chat(conversationId: string, message: string): Promise<string> {
  const res = await req("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, message, settings: { model: "core/cloud-one", provider: "nvidia" } }),
  });
  return res.text();
}
async function newConv(title: string): Promise<string> {
  const res = await req("/api/conversations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) });
  const body = (await res.json()) as { conversation?: { id: string }; id?: string };
  return body.conversation?.id ?? body.id ?? "";
}
async function main() {
  const email = `cont2_${Date.now().toString(36)}@test.local`;
  const reg = await req("/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "E2eTest!2026x", name: "Cont2" }) });
  console.log("register:", reg.status);
  const c1 = await newConv("First chat about my pizza app");
  const t1 = await chat(c1, "Remember: I am building a pizza delivery app called SkyPizza. Reply with exactly one word: NOTED");
  console.log("chat1 done:", t1.includes("done"));
  // Second conversation — the recap should fire here.
  const c2 = await newConv("Second chat");
  const t2 = await chat(c2, "What app am I building? Reply in 5 words or less.");
  console.log("notice(fresh-chat recap) present:", t2.includes("Fresh chat"));
  // The agent should actually USE the recap: answer mentions pizza or SkyPizza.
  console.log("recap USED in answer (mentions pizza):", /pizza/i.test(t2));
}
main().catch((e) => { console.error(e); process.exit(1); });
