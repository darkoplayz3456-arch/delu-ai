/**
 * Local Postgres wire-protocol server powered by PGlite (WASM Postgres).
 *
 * The Neon account backing this deployment is over its free quota (Neon
 * throttles queries until the monthly reset), so local development and the
 * sandbox preview run against an in-process Postgres that speaks the real
 * wire protocol on 127.0.0.1:5432 — the app and Prisma behave unchanged.
 *
 * Data dir: ./data (persisted next to this service).
 */
import { PGlite } from "@electric-sql/pglite";
import { createServer } from "pglite-server";
import path from "path";

const DATA_DIR = process.env.PGLITE_DATA_DIR || path.join(import.meta.dir, "data");

const db = new PGlite(DATA_DIR);

const server = createServer(db, { host: "127.0.0.1", port: 5432, logLevel: "error" });

server.listen(5432, "127.0.0.1", () => {
  console.log(`[pglite-vm] wire protocol on 127.0.0.1:5432 (data: ${DATA_DIR})`);
});
