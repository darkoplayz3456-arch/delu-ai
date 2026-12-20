/** Quick DB diagnostics: table sizes + row counts (run: bun scripts/db-probe.ts) */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

async function main() {
  const rows = (await db.$queryRawUnsafe(
    `SELECT c.relname AS table, pg_total_relation_size(c.oid) AS bytes
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'delu' AND c.relkind = 'r'
     ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 14`,
  )) as Array<{ table: string; bytes: bigint }>;
  const total = (await db.$queryRawUnsafe(
    `SELECT pg_database_size(current_database()) AS bytes`,
  )) as Array<{ bytes: bigint }>;
  console.log("database total:", (Number(total[0]?.bytes ?? 0) / 1e6).toFixed(1), "MB");
  for (const r of rows) {
    console.log(`  ${r.table.padEnd(20)} ${(Number(r.bytes) / 1e6).toFixed(1)} MB`);
  }
}

main()
  .catch((e) => {
    console.error("probe failed:", e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
