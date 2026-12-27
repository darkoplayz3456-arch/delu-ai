/**
 * Neon protocol bridge — local dev only.
 *
 * This sandbox cannot reach IPv6 (ENETUNREACH) and Neon endpoints publish AAAA
 * records, so the Prisma engine fails with P1001 (it resolves IPv6 first).
 *
 * Design: the client side is PLAIN Postgres protocol (any TLS attempt is
 * answered 'N' so clients fall back to plaintext), the upstream side is a
 * real TLS session to Neon with the proper SNI pinned to a working IPv4.
 * SCRAM-SHA-256 auth runs end-to-end through the bridge (no channel-binding
 * mismatch, since the client channel is plaintext).
 */
import net from "net";
import tls from "tls";

const LISTEN_PORT = 5432;
const UPSTREAM_HOST = process.env.NEON_HOST || "ep-solitary-firefly-bcemhlni-pooler.c-16.us-east-1.aws.neon.tech";
const UPSTREAM_PORT = 5432;
const UPSTREAM_IP = process.env.NEON_IP || "44.218.206.133";

const SSL_REQUEST = Buffer.from([0x00, 0x00, 0x00, 0x08, 0x04, 0xd2, 0x16, 0x2f]);
const SSL_REFUSED = Buffer.from([0x4e]); // 'N'

const DEBUG = process.env.DEBUG_NP === "1";

/**
 * Rewrites an upstream message before forwarding to the plaintext client.
 * AuthenticationSASL (msg 'R', code 10): drop "SCRAM-SHA-256-PLUS" from the
 * mechanism list — channel binding (tls-server-end-point) is impossible for
 * clients connecting in plaintext, and some clients (Prisma's Rust engine,
 * Bun SQL) fail the whole connection when offered PLUS first.
 */
function rewriteSasl(msg: Buffer): Buffer {
  if (msg[0] !== 0x52 /* R */ || msg.length < 12 || msg.readInt32BE(5) !== 10) return msg;
  const body = msg.subarray(9);
  const mechs: Buffer[] = [];
  let off = 0;
  for (;;) {
    const nul = body.indexOf(0, off);
    if (nul < 0) break;
    mechs.push(body.subarray(off, nul));
    off = nul + 1;
    if (off >= body.length) break;
  }
  const kept = mechs.filter((m) => m.toString("utf8") !== "SCRAM-SHA-256-PLUS" && m.length > 0);
  if (kept.length === mechs.length || kept.length === 0) return msg;
  const rebuilt = Buffer.concat([
    Buffer.from([0x52]),
    (() => {
      const mechBytes = kept.map((m) => Buffer.concat([m, Buffer.from([0])]));
      const bodyLen = 4 + mechBytes.reduce((a, b) => a + b.length, 0);
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeUInt32BE(4 + bodyLen, 0);
      return Buffer.concat([lenBuf, Buffer.from([0, 0, 0, 10]), ...mechBytes]);
    })(),
  ]);
  return rebuilt;
}

const server = net.createServer((client) => {
  let upstream: tls.TLSSocket | null = null;
  let pending: Buffer[] = [];
  let upstreamReady = false;
  let closed = false;

  const kill = (why?: string) => {
    if (why) console.error(`[neon-proxy] conn killed: ${why}`);
    closed = true;
    try { client.destroy(); } catch { /* gone */ }
    try { upstream?.destroy(); } catch { /* gone */ }
  };

  const flush = (d: Buffer) => {
    if (closed) return;
    if (upstreamReady && upstream) upstream.write(d);
    else pending.push(d);
  };

  const connectUpstream = (startupPacket: Buffer) => {
    const plain = net.connect({ host: UPSTREAM_IP, port: UPSTREAM_PORT });
    plain.setTimeout(15_000, () => kill("upstream connect timeout"));
    plain.once("connect", () => plain.write(SSL_REQUEST));
    plain.once("data", function handler(d: Buffer) {
      if (d[0] !== 0x53) {
        kill("upstream refused TLS");
        return;
      }
      plain.removeListener("data", handler);
      plain.setTimeout(0);
      upstream = tls.connect(
        { socket: plain, servername: UPSTREAM_HOST, rejectUnauthorized: true },
        () => {
          console.log("[neon-proxy] upstream TLS established — forwarding");
          upstreamReady = true;
          upstream!.write(startupPacket);
          for (const b of pending) upstream!.write(b);
          pending = [];
          // Message-level forwarder: rewrite AuthenticationSASL so plaintext
          // clients never see SCRAM-SHA-256-PLUS (channel binding requires a
          // TLS session on the CLIENT side, which this bridge does not have).
          let ub = Buffer.alloc(0);
          upstream!.on("data", (d: Buffer) => {
            ub = ub.length ? Buffer.concat([ub, d]) : d;
            for (;;) {
              if (ub.length < 5) return;
              const mlen = ub.readUInt32BE(1);
              if (ub.length < 1 + mlen) return;
              const msg = ub.subarray(0, 1 + mlen);
              ub = ub.subarray(1 + mlen);
              const out = rewriteSasl(msg);
              if (DEBUG) {
                const tag = String.fromCharCode(out[0]);
                if (tag === "E") console.log("[neon-proxy] ERROR BODY:", JSON.stringify(out.subarray(5).toString("utf8").slice(0, 140)));
                else if (tag === "R") console.log("[neon-proxy] R body hex:", out.subarray(5, Math.min(out.length, 80)).toString("hex"));
                console.log("[neon-proxy] up->cli", tag, mlen, out === msg ? "" : "(rewritten)");
              }
              if (!client.destroyed) client.write(out);
            }
          });
        },
      );
      upstream.on("error", (e) => kill(`upstreamTls: ${e.message}`));
    });
    plain.on("error", (e) => kill(`upstream: ${e.code ?? e.message}`));
  };

  // ---- client side: gather the startup packet, refuse TLS upgrades ----
  let buf = Buffer.alloc(0);
  client.on("data", (d: Buffer) => {
    if (closed) return;
    // TLS upgrade attempt (SSLRequest): refuse so the client falls back to
    // plaintext, then it sends the StartupMessage here.
    if (buf.length === 0 && d.length === 8 && d.equals(SSL_REQUEST)) {
      client.write(SSL_REFUSED);
      return;
    }
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    if (!upstreamReady) {
      // StartupMessage / CancelRequest: 4-byte BE length + payload
      if (buf.length >= 4) {
        const len = buf.readUInt32BE(0);
        if (len < 8 || len > 32_768) { kill("bad startup length"); return; }
        if (buf.length >= len) {
          const packet = buf.subarray(0, len);
          buf = buf.subarray(len);
          connectUpstream(Buffer.from(packet));
        }
      }
      return;
    }
    // already forwarding: pass through
    if (upstream && upstreamReady) upstream.write(d);
  });
  client.on("error", (e) => kill(`client: ${e.code ?? e.message}`));
  client.on("close", () => kill());
});

server.listen(LISTEN_PORT, "127.0.0.1", () => {
  console.log(`[neon-proxy] 127.0.0.1:${LISTEN_PORT} -> ${UPSTREAM_HOST}:${UPSTREAM_PORT} (via ${UPSTREAM_IP}, TLS upstream)`);
});
