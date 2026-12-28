"use client";

import { useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  BookOpen,
  Bot,
  Cpu,
  FileText,
  Globe,
  Lock,
  Megaphone,
  MousePointerClick,
  Package,
  Rocket,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
  Zap,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { EASE } from "@/lib/motion";
import { useUiStore } from "@/lib/store";
import { BUILTIN_MODELS } from "@/lib/models";

// Shared palette (matches the Settings design language)
const TEXT = "text-[var(--foreground)]";
const TEXT_SECONDARY = "text-[var(--muted-foreground)]";
const TEXT_MUTED = "text-[var(--faint)]";
const CARD = "border border-[var(--border)] bg-[var(--accent)]";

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
          <span className="mt-2 size-1 shrink-0 rounded-full bg-[var(--faint)]" aria-hidden />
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

/** Model rows generated from the single source of truth (never hardcoded). */
function ModelRows() {
  return (
    <div className="space-y-1.5">
      {BUILTIN_MODELS.map((m, i) => (
        <motion.div
          key={m.id}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.32, delay: 0.12 + Math.min(i * 0.04, 0.4), ease: EASE }}
          whileHover={{ x: 3 }}
          className={cn("rounded-lg px-3 py-2", CARD)}
        >
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className={cn("text-[13px] font-medium", TEXT)}>{m.label}</span>
            {m.badges.map((b) => (
              <span
                key={b}
                className="rounded-full bg-[var(--border)] px-1.5 py-px text-[10px] font-medium leading-4 text-[var(--muted-foreground)]"
              >
                {b}
              </span>
            ))}
          </div>
          <p className={cn("mt-0.5 text-[11px] leading-relaxed", TEXT_MUTED)}>{m.blurb}</p>
        </motion.div>
      ))}
    </div>
  );
}

const SECTIONS: DocSection[] = [
  {
    id: "about",
    label: "About",
    icon: Sparkles,
    body: (
      <div className="space-y-3">
        <H>What is K K Cloud?</H>
        <P>
          K K Cloud is an AI website builder — describe a website and it plans, codes, verifies and publishes it for you. It runs on <span className="font-semibold text-[var(--foreground)]">K K Cloud</span> —
          a JARVIS-class AI that does not just talk: it runs a real Linux VM, executes real code, browses the
          live internet, writes real files, builds real projects (websites, APKs, EXEs, JARs), publishes live
          sites and commands a fleet of sub-agents.
        </P>
        <P>
          K K Cloud is owned by <span className="font-semibold text-[var(--foreground)]">Chauhan Muzammil</span>, a high
          school student who built the platform end to end — the agent, the cloud gateway and the models.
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
              <Icon className="size-3.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden />
              <span className={cn("text-xs font-medium", TEXT)}>{t}</span>
            </motion.div>
          ))}
        </div>
        <Row k="Owner" v="Chauhan Muzammil (high school student)" />
        <Row k="Platform" v="K K Cloud — personal, non-public deployment" />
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
            "Sign in (email, Google or one-tap device sign-in) — your workspace, memory and conversations follow you across devices.",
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
    id: "models",
    label: "Models",
    icon: Bot,
    body: (
      <div className="space-y-3">
        <H>K K Cloud — the built-in engine</H>
        <P>
          Every model below runs on K K Cloud&apos;s managed gateway — free, no key needed, switchable
          mid-chat from the composer&apos;s model picker. Each ships its own tuned system prompt so
          personalities switch cleanly.
        </P>
        <ModelRows />
        <H>Good to know</H>
        <Bullets
          items={[
            "Only verified, keyless built-in models are listed in the picker — no unverified ids ship.",
            "Deep Think toggle — stream the model's reasoning live before the answer.",
            "Your own OpenAI-compatible endpoints still work: connect them under Settings → Your providers.",
            "Cold-start models (Inkling Mini and similar) can take 30-90s for the first token — the gateway raises patience automatically.",
          ]}
        />
      </div>
    ),
  },
  {
    id: "sandbox",
    label: "Sandbox",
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
        <Row k="Toolchain" v="gcc/g++, Zig, Go, Rust, JDK 17 + Android SDK, Node + TypeScript, Python 3, ffmpeg, gh CLI" />
        <H>Cloud VMs (Daytona)</H>
        <P>
          Serverless deployments get the same power through Daytona-compatible cloud VMs. The platform
          handles auto-recycling so sandboxes never rot, and a keep-alive heartbeat runs while the app is
          open so your VM never goes idle mid-task. If the cloud provider is ever unreachable, tools fall
          back to the built-in VM or cloud interpreter automatically — zero downtime.
        </P>
        <Code>{`# Optional: bring your own cloud sandbox key
Settings → Cloud sandbox → paste a Daytona API key (dtn_…) —
verified at save time, stored for this deployment only.`}</Code>
        <Bullets
          items={[
            "Files sync between your workspace and the sandbox automatically.",
            "Long jobs run detached (nohup) and are polled — installs never block the chat.",
            "Fallback chain: cloud VM → built-in VM → cloud interpreter.",
          ]}
        />
      </div>
    ),
  },
  {
    id: "plugins",
    label: "Plugins",
    icon: Package,
    body: (
      <div className="space-y-3">
        <H>The keyless toolbelt</H>
        <Bullets
          items={[
            "run_shell — real bash in the VM (root, up to 10 minutes, batched with &&).",
            "run_javascript / run_python — code with persistent workspace files.",
            "write_file / read_file / list_workspace_files — the workspace IS the deliverable.",
            "web_search / read_web_page — live internet with fresh results.",
            "generate_image / search_images — AI art or real photos.",
            "create_zip — package deliverables. publish_website — host a live site.",
            "spawn_agent — sub-agents for parallel research/build/test.",
            "update_plan / save_memory / recall_memories — plan tracking and durable memory.",
          ]}
        />
        <H>Connecting your own</H>
        <P>
          The toolbelt is keyless — everything above works out of the box on K K Cloud. To extend it:
        </P>
        <Bullets
          items={[
            "Settings → Plugins: enable community plugins (each declares its tools; no keys required).",
            "Settings → Local computer: run the K K Cloud Connector on your PC and the builder gains real control of your machine — with your permission, revocable per token.",
            "Settings → Your providers: connect any chat-completions-compatible API and its models appear in the picker.",
          ]}
        />
        <H>Publishing</H>
        <Bullets
          items={[
            "Dev servers on ports 3100-3199 preview live inside the interface (Ports panel).",
            "publish_website pushes the workspace site to a public URL like /s/my-site.",
            "ZIP export packages the whole project for download anytime.",
          ]}
        />
      </div>
    ),
  },
  {
    id: "instructions",
    label: "Custom instructions",
    icon: ScrollText,
    body: (
      <div className="space-y-3">
        <H>Standing orders for every chat</H>
        <Bullets
          items={[
            "Settings → Instructions: write persona, tone and rules once — the agent applies them to every conversation automatically (up to 8000 characters).",
            "Hit Save and the next message already follows them; a toast confirms the save.",
            "Projects can carry their own instructions (stack, style, rules) layered on top for chats in that project.",
            "Memory: the agent also saves durable facts about you automatically and recalls them everywhere.",
          ]}
        />
        <H>Writing good instructions</H>
        <P>
          Keep them behavioral, not aspirational: &ldquo;Reply concisely in English, always show the
          command you ran, never leave TODOs in shipped files&rdquo; beats &ldquo;be helpful&rdquo;. Persona
          rules (name, tone) and engineering rules (stack, checks) can live side by side.
        </P>
      </div>
    ),
  },
  {
    id: "google",
    label: "Google login",
    icon: Globe,
    body: (
      <div className="space-y-3">
        <H>Signing in with Google</H>
        <P>
          If this deployment has Google OAuth configured, the Continue with Google button on the sign-in
          screen takes you straight to Google&apos;s account chooser and back. If it is not configured yet,
          the button explains exactly what the owner needs to do:
        </P>
        <motion.ol
          className="list-decimal space-y-1.5 pl-5"
          initial="hidden"
          animate="show"
          variants={{ hidden: {}, show: { transition: { staggerChildren: 0.05, delayChildren: 0.1 } } }}
        >
          {[
            "Open console.cloud.google.com/apis/credentials",
            "Create credentials → OAuth client ID, type: Web application",
            "Add the authorized redirect URI: <your-origin>/api/auth/google/callback",
            "Copy the Client ID and Client secret",
            "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET as environment variables on the deployment, then redeploy",
          ].map((step, i) => (
            <motion.li
              key={i}
              className={cn("text-[13px] leading-relaxed", TEXT_SECONDARY)}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.3, delay: 0.12 + i * 0.05, ease: EASE }}
            >
              {step}
            </motion.li>
          ))}
        </motion.ol>
        <P>
          The exact redirect URI is deployment-specific — pressing Continue with Google on an unconfigured
          deployment shows it with a copy button.
        </P>
      </div>
    ),
  },
  {
    id: "admin",
    label: "Admin",
    icon: ShieldCheck,
    body: (
      <div className="space-y-3">
        <H>The super admin panel</H>
        <P>
          The account holding the ADMIN role gets a <span className="font-semibold text-[var(--foreground)]">Super Admin</span>{" "}
          item in the user menu — a command center for the whole deployment:
        </P>
        <Bullets
          items={[
            "Overview — live count-ups: users, admins, suspended accounts, conversations, messages, tokens and active users today.",
            "Users — search by name or email, warn (message delivered as a toast), suspend/unsuspend with a reason, and set any plan FREE / PRO / MAX.",
            "Announcements — compose title + body + level (info / warning / critical); they appear as an animated banner above every user's chat until deactivated.",
            "Security — a filterable feed of jailbreak attempts, rate limits, auth failures, abuse signals and admin actions, with excerpts and the acting user.",
          ]}
        />
        <Row k="Who can open it" v="Only accounts with role ADMIN — everyone else gets 403" />
        <Row k="Welcome announcement" v="The super-admin account and a first announcement are provisioned automatically" />
      </div>
    ),
  },
  {
    id: "security",
    label: "Security & privacy",
    icon: Lock,
    body: (
      <div className="space-y-3">
        <H>How this deployment protects itself</H>
        <Bullets
          items={[
            "Rate limits — per-user chat run limits return a friendly cooldown instead of an outage.",
            "Jailbreak telemetry — attempts to override the agent's persona are detected, logged and surfaced in the admin Security feed.",
            "Suspension — suspended accounts are locked out immediately and see the administrator's reason on a full-screen notice.",
            "Warnings — administrators can send a direct warning that appears as a toast and is recorded on the account.",
          ]}
        />
        <H>Your data</H>
        <P>
          Everything — conversations, files, memories, VM workspace — stays inside the owner&apos;s own
          K K Cloud infrastructure. There is no third-party analytics and no advertising. Device sessions
          are private to the browser that created them; email accounts are protected by a password and are
          never sold or shared.
        </P>
        <Row k="Session tokens" v="HttpOnly cookies with a localStorage mirror for preview iframes" />
        <Row k="IP addresses" v="Only ever stored as salted hashes (ipHash) in security telemetry" />
        <Row k="Ownership" v="K K Cloud is owned by Chauhan Muzammil" />
      </div>
    ),
  },
];

export function DocsDialog() {
  const open = useUiStore((s) => s.docsOpen);
  const setOpen = useUiStore((s) => s.setDocsOpen);
  const [active, setActive] = useState("about");
  // Reset to About each time the dialog opens — render-phase sync (no effect).
  const [wasOpen, setWasOpen] = useState(false);
  if (open && !wasOpen) {
    setWasOpen(true);
    setActive("about");
  } else if (!open && wasOpen) {
    setWasOpen(false);
  }
  const bodyRef = useRef<HTMLDivElement>(null);

  const current = useMemo(() => SECTIONS.find((s) => s.id === active) ?? SECTIONS[0], [active]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] gap-0 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-0 text-[var(--foreground)] sm:max-w-3xl">
        {open && (
          <div className="flex h-[min(78dvh,640px)] min-h-0 flex-col">
            {/* Header */}
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: EASE }}
              className="shrink-0 border-b border-[var(--border)] px-5 py-4"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex size-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--accent)] text-[var(--muted-foreground)]">
                  <BookOpen className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className={cn("text-sm font-semibold", TEXT)}>K K Cloud Documentation</h2>
                  <p className={cn("text-xs", TEXT_MUTED)}>
                    Everything the agent can do — and how to drive it.
                  </p>
                </div>
                <Megaphone className="hidden size-4 text-[var(--faint)] sm:block" aria-hidden />
              </div>
            </motion.div>

            {/* Body: nav + content — nav becomes a horizontal scroller on mobile */}
            <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
              <nav
                className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border)] p-2 oc-scroll sm:w-44 sm:flex-col sm:overflow-y-auto sm:border-b-0 sm:border-r sm:p-3"
                aria-label="Documentation sections"
              >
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
                        "flex w-auto shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-full",
                        isActive
                          ? "bg-[var(--border)] font-medium text-[var(--foreground)]"
                          : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                      )}
                      aria-current={isActive ? "page" : undefined}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden />
                      <span className="whitespace-nowrap">{s.label}</span>
                    </motion.button>
                  );
                })}
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.5, delay: 0.45 }}
                  className={cn(
                    "hidden shrink-0 items-center border-t border-[var(--border)] px-2.5 pt-3 text-[10px] leading-relaxed sm:flex sm:flex-col",
                    TEXT_MUTED,
                  )}
                >
                  <span className="flex items-center gap-1">
                    <FileText className="size-3" aria-hidden />
                    Docs v2 · K K Cloud
                  </span>
                </motion.div>
              </nav>

              <div ref={bodyRef} className="oc-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-4">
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
