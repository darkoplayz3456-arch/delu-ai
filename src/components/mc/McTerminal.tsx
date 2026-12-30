"use client";

/**
 * McTerminal — a real root web terminal into an MC server's Daytona sandbox.
 * A line-based shell over POST /api/mc/admin/manage (op: server.exec): the
 * xterm input line is executed as root in the sandbox and the stdout/stderr
 * is echoed back. Supports Ctrl+C (cancel line), Ctrl+L (clear) and history.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import "@xterm/xterm/css/xterm.css";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { authHeaders } from "@/lib/auth-token";

const PROMPT = "\x1b[38;5;245mroot@mc\x1b[0m:\x1b[38;5;39m~\x1b[0m$ ";

type Disposable = { dispose(): void } | (() => void);
function disposeOf(d: Disposable | undefined): void {
  if (!d) return;
  if (typeof d === "function") d();
  else d.dispose();
}

export function McTerminal({ serverId, serverName }: { serverId: string | null; serverName: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const bufferRef = useRef("");
  const histRef = useRef<string[]>([]);
  const histIdxRef = useRef(-1);
  const busyRef = useRef(false);
  const serverRef = useRef<string | null>(serverId);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    serverRef.current = serverId;
  }, [serverId]);

  const writePrompt = useCallback(() => {
    termRef.current?.write(`\r\n${PROMPT}`);
  }, []);

  useEffect(() => {
    if (!hostRef.current || termRef.current) return;
    const term = new XTerm({
      cursorBlink: true,
      fontSize: 12.5,
      fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, monospace",
      theme: {
        background: "#0b0b0c",
        foreground: "#d4d4d8",
        cursor: "#e4e4e7",
        selectionBackground: "#3f3f46",
      },
      scrollback: 4000,
      convertEol: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    try {
      fit.fit();
    } catch {
      /* container not laid out yet */
    }
    termRef.current = term;
    fitRef.current = fit;
    term.writeln("\x1b[38;5;245mK K Cloud MC node terminal — full root shell in the Daytona sandbox\x1b[0m");
    term.writeln(`\x1b[38;5;245mtarget: ${serverName || "(select a server)"}\x1b[0m`);
    term.write(PROMPT);
    setReady(true);

    const offData = term.onData((data) => {
      const term2 = termRef.current;
      if (!term2) return;
      if (data === "\r") {
        const line = bufferRef.current.trim();
        bufferRef.current = "";
        histIdxRef.current = -1;
        if (!line) {
          term2.write(`\r\n${PROMPT}`);
          return;
        }
        histRef.current = [line, ...histRef.current].slice(0, 100);
        void runLine(line);
        return;
      }
      if (data === "\u0003") {
        // Ctrl+C — abandon the current line
        bufferRef.current = "";
        term2.write("^C");
        writePrompt();
        return;
      }
      if (data === "\u000c") {
        // Ctrl+L — clear
        term2.clear();
        term2.write(PROMPT);
        return;
      }
      if (data === "\u007f") {
        // backspace
        if (bufferRef.current.length > 0) {
          bufferRef.current = bufferRef.current.slice(0, -1);
          term2.write("\b \b");
        }
        return;
      }
      if (data === "\x1b[A" || data === "\x1b[B") {
        // history up/down
        if (histRef.current.length === 0) return;
        if (data === "\x1b[A") histIdxRef.current = Math.min(histIdxRef.current + 1, histRef.current.length - 1);
        else histIdxRef.current = Math.max(histIdxRef.current - 1, -1);
        const item = histIdxRef.current >= 0 ? histRef.current[histIdxRef.current] : "";
        // clear current input visually
        for (let i = 0; i < bufferRef.current.length; i++) term2.write("\b \b");
        bufferRef.current = item;
        term2.write(item);
        return;
      }
      if (data >= " " && data <= "~") {
        bufferRef.current += data;
        term2.write(data);
      }
    });

    const onResize = () => {
      try {
        fitRef.current?.fit();
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      disposeOf(offData);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready) return;
    const t = termRef.current;
    if (!t) return;
    t.writeln(`\x1b[38;5;245m── target switched: ${serverName || "(none)"} ──\x1b[0m`);
    t.write(PROMPT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId, ready]);

  const runLine = async (line: string) => {
    const term = termRef.current;
    const sid = serverRef.current;
    if (!term) return;
    if (!sid) {
      term.writeln("\x1b[38;5;203mSelect a server in the dropdown above first.\x1b[0m");
      writePrompt();
      return;
    }
    busyRef.current = true;
    try {
      const r = await fetch("/api/mc/admin/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        credentials: "include",
        body: JSON.stringify({ op: "server.exec", serverId: sid, command: line }),
      });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; output?: string; error?: string } | null;
      if (!j) {
        term.writeln(`\x1b[38;5;203mrequest failed (HTTP ${r.status})\x1b[0m`);
      } else if (j.output && j.output.trim()) {
        for (const l of j.output.replace(/\r/g, "").split("\n").slice(0, 400)) term.writeln(l);
        if (!j.ok) term.writeln(`\x1b[38;5;203mexit != 0\x1b[0m`);
      } else {
        term.writeln(j.ok ? "\x1b[38;5;245m(no output)\x1b[0m" : `\x1b[38;5;203m${j.error ?? "exec failed"}\x1b[0m`);
      }
    } catch (e) {
      term.writeln(`\x1b[38;5;203merror: ${e instanceof Error ? e.message : String(e)}\x1b[0m`);
    } finally {
      busyRef.current = false;
      writePrompt();
    }
  };

  return (
    <div className="relative">
      <div ref={hostRef} className="h-[420px] w-full overflow-hidden rounded-2xl border border-border bg-[#0b0b0c] p-2" />
      {!serverId && (
        <div className="pointer-events-none absolute inset-x-0 top-2 text-center font-mono text-[11px] text-zinc-500">
          pick a server above to open its root shell
        </div>
      )}
    </div>
  );
}
