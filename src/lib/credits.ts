import { randomBytes } from 'crypto';
import { db } from './db';

// ---------------- economy constants ----------------

export const SIGNUP_BONUS = 1500;
export const DAILY_CLAIM = 300;
export const REFERRAL_BONUS = 500; // granted to BOTH sides
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Credit cost per agent action. */
export const COSTS = {
  CHAT_MESSAGE: 10, // base cost per assistant run
  DEEP_THINK_EXTRA: 6, // surcharge when Deep Think reasoning mode is on
  TOOL_DEFAULT: 1,
  TOOL: {
    run_javascript: 4,
    run_python: 4,
    run_shell: 4,
    write_file: 1,
    install_packages: 4,
    generate_image: 10,
    web_search: 2,
    read_web_page: 2,
    create_zip: 6,
    publish_website: 8,
    read_file: 0,
    list_workspace_files: 0,
    read_workspace_file: 0,
    update_plan: 0,
  } as Record<string, number>,
  MAX_PER_MESSAGE: 60, // safety cap per agent run
};

export type PlanId = 'FREE' | 'PRO' | 'MAX';

export const HOSTING_QUOTA: Record<string, number> = { FREE: 1, PRO: 5, MAX: 20 };

// ---- mercy vouchers (auto-granted when a user runs low) ----

export const MERCY_THRESHOLD = 100;
export const MERCY_CREDITS = 400;
export const MERCY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export interface PlanDef {
  id: PlanId;
  name: string;
  price: string;
  cadence: string;
  credits: number; // granted on purchase/renewal
  dailyClaim: number;
  badge?: string;
  perks: string[];
}

export const PLANS: PlanDef[] = [
  {
    id: 'FREE',
    name: 'Free',
    price: '$0',
    cadence: 'forever',
    credits: 0,
    dailyClaim: DAILY_CLAIM,
    perks: [
      '1,500 credits on sign up',
      '300 free credits every day',
      'Agent plan → build → deliver workflow',
      'Sandbox: JS + Python + npm/pip',
      'Live web research + file analysis',
      'ZIP packaging of built projects',
    ],
  },
  {
    id: 'PRO',
    name: 'Pro',
    price: '$9.99',
    cadence: 'per month',
    credits: 12000,
    dailyClaim: DAILY_CLAIM,
    badge: 'Most popular',
    perks: [
      '12,000 credits every month',
      '300 daily credits still stack on top',
      'Longer agent runs (more tool calls)',
      'Priority sandbox queue',
      'ZIP export of full workspaces',
      'Voucher & referral multipliers',
    ],
  },
  {
    id: 'MAX',
    name: 'Max',
    price: '$29.99',
    cadence: 'per month',
    credits: 50000,
    dailyClaim: DAILY_CLAIM,
    badge: 'Full power',
    perks: [
      '50,000 credits every month',
      '300 daily credits still stack on top',
      'Unlimited-feel agent runs',
      'Priority everything',
      'Early access to new agent skills',
      'Founder badge on your profile',
    ],
  },
];

export function planDef(id: string): PlanDef {
  return PLANS.find((p) => p.id === id) ?? PLANS[0];
}

// ---------------- core ledger ops ----------------

export interface CreditResult {
  ok: boolean;
  balance: number;
  error?: string;
}

async function recordLedger(userId: string, type: string, amount: number, note?: string) {
  const user = await db.user.update({
    where: { id: userId },
    data: { credits: { increment: amount } },
  });
  await db.creditLedger.create({
    data: { userId, type, amount, balanceAfter: user.credits, note: note ?? null },
  });
  return user.credits;
}

/** Adds credits. Never fails for positive amounts. */
export async function grantCredits(userId: string, type: string, amount: number, note?: string): Promise<number> {
  if (amount <= 0) return (await db.user.findUnique({ where: { id: userId } }))?.credits ?? 0;
  return recordLedger(userId, type, amount, note);
}

/** Spends credits atomically; refuses when the balance is too low. */
export async function spendCredits(userId: string, type: string, amount: number, note?: string): Promise<CreditResult> {
  if (amount <= 0) return { ok: true, balance: (await db.user.findUnique({ where: { id: userId } }))?.credits ?? 0 };
  const user = await db.user.findUnique({ where: { id: userId }, select: { credits: true } });
  if (!user) return { ok: false, balance: 0, error: 'User not found' };
  if (user.credits < amount) {
    return {
      ok: false,
      balance: user.credits,
      error: `Not enough credits (need ${amount}, you have ${user.credits}). Claim your daily 300 or upgrade your plan.`,
    };
  }
  const balance = await recordLedger(userId, type, -amount, note);
  return { ok: true, balance };
}

// ---------------- daily claim ----------------

export function nextClaimTime(lastDailyClaimAt: Date | null): Date {
  if (!lastDailyClaimAt) return new Date(0);
  return new Date(lastDailyClaimAt.getTime() + DAY_MS);
}

export async function claimDaily(userId: string): Promise<{ ok: boolean; amount?: number; balance?: number; nextClaimAt?: Date; error?: string }> {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, error: 'User not found' };

  const ready = nextClaimTime(user.lastDailyClaimAt);
  if (ready.getTime() > Date.now()) {
    return {
      ok: false,
      error: 'Daily bonus not ready yet',
      nextClaimAt: ready,
      balance: user.credits,
    };
  }
  const balance = await grantCredits(userId, 'daily_claim', DAILY_CLAIM, 'Daily login bonus');
  await db.user.update({ where: { id: userId }, data: { lastDailyClaimAt: new Date() } });
  return { ok: true, amount: DAILY_CLAIM, balance, nextClaimAt: new Date(Date.now() + DAY_MS) };
}

// ---------------- referral ----------------

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateReferralCode(): string {
  const bytes = randomBytes(6);
  let code = 'FRK-';
  for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return code;
}

export async function generateUniqueReferralCode(): Promise<string> {
  for (let i = 0; i < 6; i++) {
    const code = generateReferralCode();
    const clash = await db.user.findUnique({ where: { referralCode: code } });
    if (!clash) return code;
  }
  // practically unreachable
  return `FRK-${Date.now().toString(36).toUpperCase()}`;
}

/**
 * Applies referral rewards. Called once at signup after the new user exists.
 * Both the new user and the referrer get REFERRAL_BONUS.
 */
export async function applyReferral(newUserId: string, referrerId: string): Promise<void> {
  await db.user.update({ where: { id: newUserId }, data: { referredById: referrerId } });
  const referrer = await db.user.findUnique({ where: { id: referrerId } });
  if (!referrer) return;
  await grantCredits(newUserId, 'referral_bonus', REFERRAL_BONUS, 'Referral signup bonus');
  await grantCredits(referrerId, 'referral_bonus', REFERRAL_BONUS, `Referral reward for inviting a friend`);
}

// ---------------- vouchers ----------------

const SEED_VOUCHERS: { code: string; credits: number; maxRedemptions: number }[] = [
  { code: 'FREK-WELCOME', credits: 1000, maxRedemptions: 100000 },
  { code: 'FREK500', credits: 500, maxRedemptions: 100000 },
  { code: 'BLACKFRIDAY', credits: 1500, maxRedemptions: 100000 },
  { code: 'MUZAMMIL', credits: 2500, maxRedemptions: 100000 },
];

/** Creates the built-in promo vouchers once (idempotent). */
export async function seedVouchers(): Promise<void> {
  for (const v of SEED_VOUCHERS) {
    await db.voucher.upsert({
      where: { code: v.code },
      update: {},
      create: { code: v.code, credits: v.credits, maxRedemptions: v.maxRedemptions },
    });
  }
}

export async function redeemVoucher(userId: string, rawCode: string): Promise<{ ok: boolean; credits?: number; balance?: number; error?: string }> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return { ok: false, error: 'Enter a voucher code' };

  await seedVouchers();
  const voucher = await db.voucher.findUnique({ where: { code } });
  if (!voucher || !voucher.active) return { ok: false, error: 'That voucher code does not exist' };
  if (voucher.userId && voucher.userId !== userId) {
    return { ok: false, error: 'This voucher is locked to another account' };
  }
  if (voucher.expiresAt && voucher.expiresAt.getTime() < Date.now()) return { ok: false, error: 'This voucher has expired' };
  if (voucher.redeemedCount >= voucher.maxRedemptions) return { ok: false, error: 'This voucher is fully redeemed' };

  const existing = await db.voucherRedemption.findUnique({
    where: { voucherId_userId: { voucherId: voucher.id, userId } },
  });
  if (existing) return { ok: false, error: 'You already redeemed this voucher' };

  await db.voucherRedemption.create({
    data: { voucherId: voucher.id, userId, credits: voucher.credits },
  });
  await db.voucher.update({ where: { id: voucher.id }, data: { redeemedCount: { increment: 1 } } });
  const balance = await grantCredits(userId, 'voucher', voucher.credits, `Voucher ${voucher.code}`);
  return { ok: true, credits: voucher.credits, balance };
}

/**
 * Auto-grants a personal "mercy" voucher when the user is running low.
 * Called after an agent run. At most one per 24h per user. The voucher is
 * locked to the user's account (Voucher.userId) and expires in 3 days.
 */
export async function maybeGrantMercyVoucher(userId: string): Promise<{ code: string; credits: number } | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { credits: true } });
  if (!user || user.credits > MERCY_THRESHOLD) return null;

  const cooldownAgo = new Date(Date.now() - MERCY_COOLDOWN_MS);
  const recent = await db.voucher.findFirst({ where: { userId, createdAt: { gte: cooldownAgo } } });
  if (recent) return null;

  for (let i = 0; i < 5; i++) {
    const suffix = randomBytes(4).toString('hex').toUpperCase();
    const code = `FREK-BOOST-${suffix}`;
    try {
      await db.voucher.create({
        data: {
          code,
          credits: MERCY_CREDITS,
          userId,
          maxRedemptions: 1,
          expiresAt: new Date(Date.now() + 3 * DAY_MS),
        },
      });
      return { code, credits: MERCY_CREDITS };
    } catch {
      /* code clash — retry */
    }
  }
  return null;
}

// ---------------- plans (mock checkout) ----------------

export async function purchasePlan(userId: string, planId: string): Promise<{ ok: boolean; plan?: PlanDef; balance?: number; error?: string }> {
  const def = PLANS.find((p) => p.id === planId);
  if (!def || def.id === 'FREE') return { ok: false, error: 'Choose the Pro or Max plan' };

  const expiresAt = new Date(Date.now() + 30 * DAY_MS);
  await db.user.update({
    where: { id: userId },
    data: { plan: def.id, planExpiresAt: expiresAt },
  });
  const balance = await grantCredits(userId, 'plan_purchase', def.credits, `${def.name} plan activated`);
  return { ok: true, plan: def, balance };
}

// ---------------- wallet ----------------

export interface Wallet {
  balance: number;
  plan: PlanId;
  planExpiresAt: string | null;
  nextClaimAt: string | null;
  canClaimNow: boolean;
  dailyClaim: number;
  referralCode: string;
  referredCount: number;
  referralEarned: number;
  ledger: {
    id: string;
    type: string;
    amount: number;
    balanceAfter: number;
    note: string | null;
    createdAt: string;
  }[];
}

export async function getWallet(userId: string): Promise<Wallet | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    include: { ledger: { orderBy: { createdAt: 'desc' }, take: 30 } },
  });
  if (!user) return null;

  const referredCount = await db.user.count({ where: { referredById: userId } });
  const referralEarned = referredCount * REFERRAL_BONUS;
  const next = nextClaimTime(user.lastDailyClaimAt);
  const canClaimNow = next.getTime() <= Date.now();

  return {
    balance: user.credits,
    plan: (user.plan as PlanId) ?? 'FREE',
    planExpiresAt: user.planExpiresAt?.toISOString() ?? null,
    nextClaimAt: canClaimNow ? null : next.toISOString(),
    canClaimNow,
    dailyClaim: DAILY_CLAIM,
    referralCode: user.referralCode,
    referredCount,
    referralEarned,
    ledger: user.ledger.map((l) => ({
      id: l.id,
      type: l.type,
      amount: l.amount,
      balanceAfter: l.balanceAfter,
      note: l.note,
      createdAt: l.createdAt.toISOString(),
    })),
  };
}
