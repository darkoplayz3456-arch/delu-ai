/** Number of live hosted sites allowed per account by plan (usage-based system, no credits). */
export const HOSTING_QUOTA: Record<string, number> = { FREE: 3, PRO: 10, MAX: 25 };

export function hostingQuotaFor(plan: string | undefined | null): number {
  return HOSTING_QUOTA[(plan ?? 'FREE').toUpperCase()] ?? HOSTING_QUOTA.FREE;
}

/** Max agent tool-loop turns per single message, by plan. */
export function maxTurnsFor(plan: string | undefined | null): number {
  const p = (plan ?? 'FREE').toUpperCase();
  if (p === 'MAX') return 80;
  if (p === 'PRO') return 60;
  return 40;
}

/** Max files per ZIP export. */
export const ZIP_MAX_FILES = 300;

// ---------------- plans (usage-based pricing; mock checkout) ----------------

export type PlanId = 'FREE' | 'PRO' | 'MAX';

export interface PlanDef {
  id: PlanId;
  name: string;
  tagline: string;
  price: string;
  cadence: string;
  badge?: string;
  accent: string; // texture accent class
  /** Card header artwork (AI-generated, lives in /images/plans). */
  image: string;
  perks: string[];
  limits: { turns: number; sites: number };
}

export const PLANS: PlanDef[] = [
  {
    id: 'FREE',
    name: 'Free',
    tagline: 'Full agent, metered',
    price: '$0',
    cadence: 'forever',
    accent: 'from-zinc-700/40 via-zinc-800/20 to-transparent',
    image: '/images/plans/free.jpg',
    perks: [
      'Unlimited messages — usage tracked, never gated',
      '40 agent turns per run',
      'FREE BEASTS: Nemotron 3 Ultra 550B (1M context) + Physix Beast 1M, Agent-X, Flint and Volt from the Beast Network',
      'PhysiX Cloud fleet: Qwen 4, Nemotron 120B Super, Nemotron 30B Lightning, Unbound X1 and more',
      'Sandbox: JS + Python + npm/pip + shell',
      'Live web research + YouTube learning',
      '3 live hosted sites',
    ],
    limits: { turns: 40, sites: 3 },
  },
  {
    id: 'PRO',
    name: 'Pro',
    tagline: 'Beast mode for daily builders',
    price: '$9.99',
    cadence: 'per month',
    badge: 'Most popular',
    accent: 'from-primary/30 via-primary/10 to-transparent',
    image: '/images/plans/pro.jpg',
    perks: [
      'Everything in Free',
      'BEAST NETWORK: Physix Beast 550B (flagship MoE, 1M context, verified tools)',
      'Physix Flash 1M — entire-codebase context at a near-free price',
      'Physix Coder 1M — whole-repo coding specialist',
      '60 agent turns per run — longer autonomous missions',
      'Multi-agent swarm (up to 4 sub-agents)',
      '10 live hosted sites · priority sandbox queue',
    ],
    limits: { turns: 60, sites: 10 },
  },
  {
    id: 'MAX',
    name: 'Max',
    tagline: 'Jarvis-grade power',
    price: '$29.99',
    cadence: 'per month',
    badge: 'Full power',
    accent: 'from-emerald-500/25 via-emerald-500/10 to-transparent',
    image: '/images/plans/max.jpg',
    perks: [
      'Everything in Pro',
      'ALL Beast Network models: Physix Leviathan (120B reasoning monster) + Physix Omni 1M',
      '80 agent turns per run',
      'Multi-agent swarm (up to 8 sub-agents)',
      '25 live hosted sites',
      'Early access to new agent skills · Founder badge',
    ],
    limits: { turns: 80, sites: 25 },
  },
];

export function planDef(id: string | undefined | null): PlanDef {
  return PLANS.find((p) => p.id === (id ?? 'FREE').toUpperCase()) ?? PLANS[0];
}

// ---------------- PAISA PHEK TAMASHA DEKH (launch festival) ----------------
/**
 * The launch festival: discounted first-month pricing on paid plans plus a
 * coupon code the administrator can honor. Pure display data — the real
 * discount is applied admin-side when a plan is granted.
 */
export const LAUNCH_EVENT = {
  id: 'paisa-phek-tamasha-dekh',
  name: 'PAISA PHEK TAMASHA DEKH',
  tagline: 'Throw paisa, watch the tamasha — launch festival pricing on every paid plan.',
  /** ISO date the festival display expires (countdown target). */
  endsAt: '2027-01-31T23:59:59Z',
  coupon: 'PAISA50',
  /** Percent off the first month, per plan. */
  off: { PRO: 50, MAX: 40 } as Record<'PRO' | 'MAX', number>,
  currency: '$',
} as const;

/** Discounted first-month price string for a plan ("" when no discount). */
export function eventPrice(planId: 'PRO' | 'MAX'): { old: string; now: string; off: number } | null {
  const def = PLANS.find((p) => p.id === planId);
  const off = LAUNCH_EVENT.off[planId];
  if (!def || !off) return null;
  const base = Number.parseFloat(def.price.replace('$', '')) || 0;
  const now = Math.max(0.99, base * (1 - off / 100));
  return { old: def.price, now: `$${now % 1 === 0 ? now.toFixed(0) : now.toFixed(2)}`, off };
}

// ---------------- Physix Code (the Claude-Code-beater add-on) ----------------
/**
 * Physix Code — the pro-developer superpower layer. Everything Claude Code
 * does and the things it cannot: MCP servers, the user's own machine, whole
 * -repo 1M-context coding, one-click hosting, a real Linux VM and a plugin
 * swarm of 100+ integrations.
 */
export const PHYSIX_CODE = {
  id: 'physix-code',
  name: 'Physix Code',
  tagline: 'The agentic coding superpower — Claude Code, but unbound.',
  price: '$4.99',
  cadence: 'per month add-on',
  highlight: 'Included free with Max',
  perks: [
    'MCP CONNECT — plug in any MCP server (files, git, databases, browsers, anything with a URL) and drive its tools live in chat',
    'LOCAL COMPUTER CONTROL — real shell, files, apps and processes on your own Windows/macOS/Linux machine via the Connector',
    'WHOLE-REPO CODING — 1M-token models read entire codebases, plan refactors, write and TEST code',
    'HOST THINGS — one-click publish to a live URL + managed dev servers inside the VM',
    'PLUGIN SWARM — 100+ integrations (GitHub, Gmail, Slack, Stripe…) driven by the agent',
    'SUB-AGENT SWARM — parallel worker agents on heavy missions',
  ],
} as const;
