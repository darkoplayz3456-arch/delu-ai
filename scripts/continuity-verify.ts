/**
 * Continuity smoke: recycle-notice round-trip + recap builder against the
 * live SQLite DB. Run: bun scripts/continuity-verify.ts
 */
import { recordRecycleForUser, consumeRecycleNotice, buildWorkspaceRecap, loadContinuityContext } from "../src/lib/continuity";
import { db } from "../src/lib/db";

async function main() {
  const user = await db.user.findFirst({ select: { id: true, email: true } });
  if (!user) throw new Error("no user in db");
  console.log(`user: ${user.email}`);

  // 1) notice round-trip
  await recordRecycleForUser(user.id, "smoke-test recycle");
  const notice = await consumeRecycleNotice(user.id);
  console.log(`notice round-trip: ${notice ? `at=${notice.at} detail=${notice.detail}` : "MISSING"}`);
  const gone = await consumeRecycleNotice(user.id);
  console.log(`notice consumed-once: ${gone === null ? "ok" : "STILL PRESENT"}`);

  // 2) recap builder
  const recap = await buildWorkspaceRecap(user.id);
  console.log(`recap: ${recap ? `${recap.length} chars` : "null (no conversations yet)"}`);
  if (recap) console.log("--- recap preview ---\n" + recap.slice(0, 900) + "\n--- end ---");

  // 3) combined load
  const ctx = await loadContinuityContext({ userId: user.id, hasHistory: false });
  console.log(`loadContinuityContext: recycled=${ctx.recycled ? "yes" : "no"} recap=${ctx.recap ? `${ctx.recap.length}c` : "null"}`);

  const counts = await Promise.all([
    db.conversation.count(),
    db.message.count(),
    db.vmFile.count(),
  ]);
  console.log(`db: conversations=${counts[0]} messages=${counts[1]} vmFiles=${counts[2]}`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
