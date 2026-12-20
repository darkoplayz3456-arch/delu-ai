"use client";

import { useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  BookOpen,
  Bot,
  CloudCog,
  Cpu,
  FileText,
  Globe,
  ListTodo,
  MousePointerClick,
  Package,
  Rocket,
  Sparkles,
  Terminal,
  Users,
  Zap,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { EASE } from "@/lib/motion";
import { useUiStore } from "@/lib/store";

// Shared palette (matches the Settings design language)
const TEXT = "text-[#ececee]";
const TEXT_SECONDARY = "text-[#9d9da4]";
const TEXT_MUTED = "text-[#6e6e76]";
const CARD = "border border-[#26262a] bg-[#1a1a1d]";

interface DocSection {
  id: string;
  label: string;
  icon: typeof BookOpen;
  body: React.ReactNode;
}

function H({ children }: { children: React.ReactNode }) {
  return (
    <motion.h3
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: EASE }}
      className={cn("text-sm font-semibold tracking-tight", TEXT)}
    >
      {children}
    </motion.h3>
  );
}

function P({ children }: { children: React.ReactNode }) {
  return (
    <motion.p
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: 0.04, ease: EASE }}
      className={cn("text-[13px] leading-relaxed", TEXT_SECONDARY)}
    >
      {children}
    </motion.p>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, x: -12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.35, delay: 0.08, ease: EASE }}
      whileHover={{ x: 2 }}
      className={cn("flex items-start justify-between gap-3 rounded-lg px-3 py-2", CARD)}
    >
      <span className={cn("shrink-0 text-xs font-medium", TEXT)}>{k}</span>
      <span className={cn("text-right text-xs leading-relaxed", TEXT_MUTED)}>{v}</span>
    </motion.div>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((it, i) => (
        <motion.li
          key={it}
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.3, delay: 0.1 + Math.min(i * 0.03, 0.3), ease: EASE }}
          className={cn("flex items-start gap-2 text-[13px] leading-relaxed", TEXT_SECONDARY)}
        >
          <span className="mt-2 size-1 shrink-0 rounded-full bg-[#6e6e76]" aria-hidden />
          <span>{it}</span>
        </motion.li>
      ))}
    </ul>
  );
}

function Code({ children }: { children: string }) {
  return (
    <motion.pre
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: 0.12, ease: EASE }}
      className={cn("oc-scroll overflow-x-auto rounded-lg p-3 font-mono text-[12px] leading-relaxed", CARD, TEXT_SECONDARY)}
    >
      {children}
    </motion.pre>
  );
}

const SECTIONS: DocSection[] = [
  {
    id: "welcome",
    label: "Welcome",
    icon: Sparkles,
    body: (
      <div className="space-y-3">
        <H>What is PhysiX?</H>
        <P>
          PhysiX is a personal autonomous agent — a JARVIS-class AI that does not just talk: it runs a
          real Linux VM, executes real code, browses the live internet, writes real files, builds real
          projects (websites, APKs, EXEs, JARs), publishes live sites and commands a fleet of sub-agents.
        </P>
        <P>
          It feels like Tony Stark talking to Jarvis: calm, brilliant, always one step ahead — and it is
          yours. PhysiX is owned by <span className="font-semibold text-[#ececee]">Chauhan Muzammil</span>.
        </P>
        <div className="grid grid-cols-2 gap-2 pt-1">
          {[
            { icon: Terminal, t: "Full Linux VM" },
            { icon: Globe, t: "Live internet" },
            { icon: Package, t: "Real builds" },
            { icon: Users, t: "Sub-agents" },
            { icon: Rocket, t: "1-click hosting" },
            { icon: Zap, t: "Free models" },
          ].map(({ icon: Icon, t }, i) => (
            <motion.div
              key={t}
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.35, delay: 0.15 + i * 0.05, ease: EASE }}
              whileHover={{ y: -2 }}
              className={cn("flex items-center gap-2 rounded-lg px-3 py-2", CARD)}
            >
              <Icon className="size-3.5 shrink-0 text-[#9d9da4]" aria-hidden />
              <span className={cn("text-xs font-medium", TEXT)}>{t}</span>
            </motion.div>
          ))}
        </div>
      </div>
    ),
  },
  {
    id: "quickstart",
    label: "Quickstart",
    icon: MousePointerClick,
    body: (
      <div className="space-y-3">
        <H>Your first five minutes</H>
        <Bullets
          items={[
            "Sign in (email or one-tap device sign-in) — your workspace, memory and conversations follow you across devices.",
            "Type a goal, not a command: \"build me a dark portfolio site with smooth scroll animations\" — the agent plans, builds and verifies.",
            "Attach files (images, ZIPs, videos, documents) straight into the composer; the agent reads them with real tools.",
            "Watch the live activity feed — every command, file and search appears as a quiet status line you can expand.",
            "Projects (Settings → Projects) group conversations with their own standing instructions.",
          ]}
        />
        <H>Tips for great answers</H>
        <Bullets
          items={[
            "Say what \"done\" looks like: \"...and verify it by running the tests\".",
            "For builds, name the artifact: APK, EXE, JAR, ZIP, live site.",
            "The agent asks before destructive actions; it never refuses normal engineering work.",
          ]}
        />
      </div>
    ),
  },
  {
    id: "vm",
    label: "The VM",
    icon: Cpu,
    body: (
      <div className="space-y-3">
        <H>Your machine — a real Linux VM</H>
        <P>
          Every command runs inside a private hardware-isolated namespace as TRUE root (uid 0) on a full
          Debian 13 (trixie) system with live /proc and /sys. Install anything with apt, configure anything,
          build anything.
        </P>
        <Row k="RAM" v="16 GB profile · 8 vCPU" />
        <Row k="Disk" v="256 GB profile · 2 GB persistent workspace quota" />
        <Row k="Mode" v="Full Linux VM (this deployment) or cloud VM / cloud sandbox" />
        <H>Pre-installed professional toolchain</H>
        <Row k="Compilers" v="gcc / g++ / make / cmake / meson, Zig, Go, Rust, mingw-w64 (.exe cross-compile)" />
        <Row k="Java" v="JDK 17 (javac, jar) + Maven + Gradle + Android SDK 34 (APK builds)" />
        <Row k="Web" v="Node + npm + TypeScript, Python 3 + pip, PHP, Ruby, Lua" />
        <Row k="GitHub" v="gh CLI — auth, repos, PRs, releases" />
        <Row k="Reverse engineering" v="jadx, apktool, dex2jar, binwalk, radare2-style analysis, strings/nm/objdump" />
        <Row k="Media & data" v="ffmpeg, ImageMagick, jq/yq, sqlite3, ripgrep/fd/fzf, p7zip, aria2" />
        <Row k="Network" v="curl, wget, git, nmap, ssh client" />
        <H>What the agent can do with it</H>
        <Bullets
          items={[
            "apt-get install ANY Debian package (real dpkg, real root).",
            "git clone → build → run: full CI-style flows inside the chat.",
            "Cross-compile Windows .exe (mingw / bun --compile), build JARs, assemble debug APKs.",
            "Unpack and inspect APKs/EXEs/binaries for interoperability and security education.",
            "Start long jobs detached (nohup) and poll them — installs never block the chat.",
          ]}
        />
      </div>
    ),
  },
  {
    id: "tools",
    label: "Tools",
    icon: Terminal,
    body: (
      <div className="space-y-3">
        <H>Toolbelt reference</H>
        <Bullets
          items={[
            "run_shell — real bash in the VM (root, up to 10 minutes, batched with &&).",
            "run_javascript / run_python — code with persistent workspace files.",
            "install_packages — fast path for npm / pip libraries.",
            "write_file / read_file / list_workspace_files — the workspace IS the deliverable.",
            "web_search / read_web_page — live internet with fresh results.",
            "generate_image / search_images — AI art or real photos.",
            "watch_youtube / watch_video / edit_video — real eyes and a real ffmpeg studio.",
            "create_zip — package deliverables. publish_website — host a live site.",
            "spawn_agent — sub-agents for parallel research/build/test. vm_status — machine report.",
            "update_plan / save_memory / recall_memories — plan tracking and durable memory.",
          ]}
        />
        <H>How commands appear to you</H>
        <P>
          Every action renders as a single quiet line — a terminal logo, what ran and the outcome:
          <span className="mx-1 inline-flex items-center gap-1 rounded-md border border-[#26262a] bg-[#1a1a1d] px-1.5 py-0.5 font-mono text-[11px] text-[#9d9da4]">
            ran &lsquo;apt-get install gh&rsquo; · successfully
          </span>
          Click any line to peek at its raw output. Groups of more than four actions collapse into one
          expandable row so a busy run never floods your chat.
        </P>
      </div>
    ),
  },
  {
    id: "hosting",
    label: "Hosting",
    icon: Rocket,
    body: (
      <div className="space-y-3">
        <H>Preview and publish</H>
        <Bullets
          items={[
            "While the agent builds, it starts live dev servers on ports 3100-3199 — you click the app right inside the interface (Ports panel).",
            "publish_website — the agent publishes the workspace site to a public URL like /s/my-site that anyone can open.",
            "The Files panel manages hosting: publish, unpublish and copy the link.",
            "ZIP export — package the whole project and download it anytime.",
          ]}
        />
        <H>Good to know</H>
        <Bullets
          items={[
            "Hosting serves static HTML/CSS/JS assets — perfect for sites, demos, games.",
            "For apps that need a server, the agent starts one in the VM and shares the preview port.",
            "Sites stay up until you unpublish them; slugs are first-come first-served.",
          ]}
        />
      </div>
    ),
  },
  {
    id: "models",
    label: "Models",
    icon: Bot,
    body: (
      <div className="space-y-3">
        <H>Engines and models</H>
        <Bullets
          items={[
            "PhysiX Cloud — the built-in engine, free, no key needed.",
            "Bring your own provider (Settings → Model): OpenRouter, Groq, DeepSeek or any chat-completions endpoint.",
            "Every model ships its own tuned system prompt so personalities switch cleanly.",
            "Deep Think toggle — stream the model's reasoning live before the answer.",
            "Uncensored options exist for personal, fully unfiltered use — you control your keys, your models, your rules.",
          ]}
        />
        <H>Standing instructions</H>
        <Bullets
          items={[
            "Settings → Instructions: personal standing orders applied to every conversation.",
            "Projects can carry their own instructions (stack, style, rules).",
            "Memory: the agent saves durable facts about you automatically and recalls them everywhere.",
          ]}
        />
      </div>
    ),
  },
  {
    id: "agents",
    label: "Sub-agents",
    icon: Users,
    body: (
      <div className="space-y-3">
        <H>A fleet, not a single brain</H>
        <P>
          For big jobs the lead agent spawns sub-agents — Researcher, Builder, Tester, Reviewer, Packager —
          each with a self-contained brief. They run in parallel and report back; the lead integrates their
          results. This keeps context small, answers faster and burns fewer credits.
        </P>
        <Bullets
          items={[
            "Automatic: the lead decides when a task is big enough to parallelize.",
            "You see every spawn as a quiet status line in the activity feed.",
            "Sub-agents never talk to you directly — the lead speaks with one voice.",
          ]}
        />
      </div>
    ),
  },
  {
    id: "sandbox-cloud",
    label: "Cloud sandbox",
    icon: CloudCog,
    body: (
      <div className="space-y-3">
        <H>Optional: a real cloud VM (Daytona)</H>
        <P>
          Serverless deployments have no built-in VM. Connect a Daytona-compatible sandbox key
          (Settings → Cloud sandbox) and the agent gets a TRUE cloud Linux VM — real root, real apt,
          real Node/Python, persistent across commands. Without a key everything still works through the
          built-in VM or the cloud interpreter; the key simply upgrades the ceiling.
        </P>
        <Code>{`# Environment alternative
DAYTONA_API_KEY=dtn_...`}</Code>
        <Bullets
          items={[
            "The key is verified at save time and stored for this deployment only.",
            "Files sync between your workspace and the sandbox automatically.",
            "If Daytona is ever unreachable, tools fall back automatically — zero downtime.",
          ]}
        />
      </div>
    ),
  },
  {
    id: "faq",
    label: "FAQ",
    icon: FileText,
    body: (
      <div className="space-y-3">
        <H>Frequently asked</H>
        <Row k="A long install is running — is it stuck?" v="No. Heartbeats keep the chat alive and you will see a 'Still working' note after ~30s of silence. Big downloads run detached in the VM and are polled." />
        <Row k="The agent ran too many commands once" v="It now batches shell work (≤5 calls per task, 10 max) and chains steps with &&. The activity feed shows every line it ran." />
        <Row k="Where do my files live?" v="In your persistent VM workspace — mirrored to the Files panel, downloadable as ZIP and publishable as live sites." />
        <Row k="Is it really free?" v="PhysiX Cloud runs on free model providers; bring your own keys for premium engines. Hosting and the VM are part of the product." />
        <Row k="Who owns PhysiX?" v="PhysiX is owned by Chauhan Muzammil." />
      </div>
    ),
  },
];

export function DocsDialog() {
  const open = useUiStore((s) => s.docsOpen);
  const setOpen = useUiStore((s) => s.setDocsOpen);
  const [active, setActive] = useState("welcome");
  // Reset to Welcome each time the dialog opens — render-phase sync (no effect).
  const [wasOpen, setWasOpen] = useState(false);
  if (open && !wasOpen) {
    setWasOpen(true);
    setActive("welcome");
  } else if (!open && wasOpen) {
    setWasOpen(false);
  }
  const bodyRef = useRef<HTMLDivElement>(null);

  const current = useMemo(() => SECTIONS.find((s) => s.id === active) ?? SECTIONS[0], [active]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] gap-0 overflow-hidden rounded-2xl border border-[#26262a] bg-[#141416] p-0 text-[#ececee] sm:max-w-3xl">
        {open && (
          <div className="flex h-[min(78dvh,640px)] min-h-0 flex-col">
            {/* Header */}
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: EASE }}
              className="shrink-0 border-b border-[#26262a] px-5 py-4"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex size-8 items-center justify-center rounded-lg border border-[#26262a] bg-[#1a1a1d] text-[#9d9da4]">
                  <BookOpen className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className={cn("text-sm font-semibold", TEXT)}>PhysiX Documentation</h2>
                  <p className={cn("text-xs", TEXT_MUTED)}>
                    Everything the agent can do — and how to drive it.
                  </p>
                </div>
              </div>
            </motion.div>

            {/* Body: nav + content */}
            <div className="flex min-h-0 flex-1">
              <nav className="w-44 shrink-0 space-y-1 overflow-y-auto border-r border-[#26262a] p-3 oc-scroll" aria-label="Documentation sections">
                {SECTIONS.map((s, i) => {
                  const Icon = s.icon;
                  const isActive = s.id === active;
                  return (
                    <motion.button
                      key={s.id}
                      type="button"
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.3, delay: i * 0.03, ease: EASE }}
                      whileHover={{ x: 3 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setActive(s.id)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isActive
                          ? "bg-[#26262a] font-medium text-[#ececee]"
                          : "text-[#9d9da4] hover:bg-[#1a1a1d] hover:text-[#ececee]",
                      )}
                      aria-current={isActive ? "page" : undefined}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{s.label}</span>
                    </motion.button>
                  );
                })}
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.5, delay: 0.45 }}
                  className={cn("mt-3 border-t border-[#26262a] px-2.5 pt-3 text-[10px] leading-relaxed", TEXT_MUTED)}
                >
                  PhysiX — owned by Chauhan Muzammil
                </motion.div>
              </nav>

              <div ref={bodyRef} className="oc-scroll min-w-0 flex-1 overflow-y-auto px-5 py-4">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={current.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.22, ease: EASE }}
                    className="space-y-3"
                  >
                    {current.body}
                  </motion.div>
                </AnimatePresence>
                <div className="h-4" />
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default DocsDialog;
