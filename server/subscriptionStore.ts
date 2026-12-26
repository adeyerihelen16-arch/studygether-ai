import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import {
  getAllowedRoundingTolerance,
  getBaseUsdPrice,
  type BillingInterval,
} from './fxService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type PlanTier = 'free' | 'premium';
export type AllowanceType = 'lifetime' | 'monthly';
export type SubscriptionLifecycle =
  | 'free'
  | 'active'
  | 'cancelled'
  | 'past_due'
  | 'expired'
  | 'manual';

export interface PlanFeatures {
  homeworkPhoto: boolean;
  conceptCheckMode: boolean;
  hardQuizzes: boolean;
  maxQuizQuestions: number;
  maxFlashcards: number;
  maxExamTasks: number;
}

export interface PlanConfig {
  tier: PlanTier;
  label: string;
  allowanceType: AllowanceType;
  limit: number;
  features: PlanFeatures;
}

export const FREE_LIFETIME_LIMIT = 5;
export const PREMIUM_MONTHLY_LIMIT = 100;

export const PLAN_CONFIGS: Record<PlanTier, PlanConfig> = {
  free: {
    tier: 'free',
    label: 'Free',
    allowanceType: 'lifetime',
    limit: FREE_LIFETIME_LIMIT,
    features: {
      homeworkPhoto: false,
      conceptCheckMode: false,
      hardQuizzes: false,
      maxQuizQuestions: 5,
      maxFlashcards: 8,
      maxExamTasks: 6,
    },
  },
  premium: {
    tier: 'premium',
    label: 'Premium',
    allowanceType: 'monthly',
    limit: PREMIUM_MONTHLY_LIMIT,
    features: {
      homeworkPhoto: true,
      conceptCheckMode: true,
      hardQuizzes: true,
      maxQuizQuestions: 12,
      maxFlashcards: 20,
      maxExamTasks: 14,
    },
  },
};

export interface SubscriptionStatusPayload {
  uid: string;
  email: string;
  plan: PlanTier;
  planLabel: string;
  allowanceType: AllowanceType;
  limit: number;
  used: number;
  remaining: number;
  lifetimeUsed: number;
  usedToday: number;
  calendarDay: string;
  resetAt: string | null;
  billingInterval: BillingInterval | null;
  subscriptionStatus: SubscriptionLifecycle;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  billingPeriodStart: string | null;
  billingPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  provider: 'flutterwave' | 'admin' | 'allowlist' | null;
  hasActiveProviderSubscription: boolean;
  isAdmin: boolean;
  features: PlanFeatures;
}

export interface PaymentRecord {
  txRef: string;
  uid: string;
  email: string;
  provider: 'flutterwave';
  mode: 'test';
  planInterval: BillingInterval;
  baseCurrency: 'USD';
  baseAmountUsd: number;
  expectedCurrency: string;
  expectedAmount: number;
  exchangeRate: number;
  paymentPlanId?: string;
  status: 'pending' | 'successful' | 'failed' | 'cancelled';
  transactionId?: string;
  flwRef?: string;
  paidAmount?: number;
  paidCurrency?: string;
  failureReason?: string;
  periodStart?: string;
  periodEnd?: string;
  isRenewal?: boolean;
  createdAt: string;
  updatedAt: string;
  verifiedAt?: string;
}

interface StoredUserRecord {
  email?: string;
  plan: PlanTier;
  planSource?: 'flutterwave' | 'admin' | null;
  planUpdatedAt?: string;
  planUpdatedBy?: string;
  lifetimeUsed: number;
  dailyUsage: Record<string, number>;
  // Billing-month usage buckets keyed by billingPeriodStart ISO (UTC)
  billingUsage: Record<string, number>;
  // Paid subscription lifecycle (authoritative on server)
  billingInterval?: BillingInterval | null;
  subscriptionStatus?: SubscriptionLifecycle;
  subscriptionAnchorAt?: string | null;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
  flutterwaveSubscriptionId?: string | null;
  flutterwavePaymentPlanId?: string | null;
  lastFailedAt?: string | null;
}

interface UsageStoreFile {
  version: 3;
  users: Record<string, StoredUserRecord>;
  payments: Record<string, PaymentRecord>;
  processedTransactions: Record<string, string>; // transactionId -> txRef
}

const DATA_DIR = path.resolve(__dirname, '..', '.data');
const DEFAULT_STORE_PATH = path.join(DATA_DIR, 'usage-store.json');

function loadFirebaseProjectId(): string {
  const configPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw) as { projectId?: string };
  if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
    throw new Error('Firebase projectId is missing in firebase-applet-config.json');
  }
  return parsed.projectId;
}

// IAM-free Firebase Admin initialization strictly for verifyIdToken(token)
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: loadFirebaseProjectId() });
const adminAuth = getAuth(adminApp);

export async function verifyBearerToken(authHeader: string | undefined): Promise<DecodedIdToken> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('AUTH_MISSING');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new Error('AUTH_MISSING');
  }
  return adminAuth.verifyIdToken(token);
}

function parseEmailSet(envVal: string | undefined): Set<string> {
  if (!envVal) return new Set();
  return new Set(
    envVal
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isAdminEmail(email: string | undefined): boolean {
  if (!email) return false;
  return parseEmailSet(process.env.ADMIN_EMAILS).has(email.trim().toLowerCase());
}

function isAllowlistedPremiumEmail(email: string | undefined): boolean {
  if (!email) return false;
  return parseEmailSet(process.env.PREMIUM_ALLOWLIST_EMAILS).has(email.trim().toLowerCase());
}

export function getTodayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Adds `monthsToAdd` calendar months in UTC while clamping the day-of-month
 * (e.g., Jan 31 + 1 month => Feb 28 / Feb 29).
 */
export function addMonthsUtc(baseDate: Date, monthsToAdd: number): Date {
  const targetYear = baseDate.getUTCFullYear();
  const targetMonthIndex = baseDate.getUTCMonth() + monthsToAdd;
  const normalizedYear = targetYear + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(normalizedYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(baseDate.getUTCDate(), daysInTargetMonth);
  return new Date(
    Date.UTC(
      normalizedYear,
      normalizedMonth,
      clampedDay,
      baseDate.getUTCHours(),
      baseDate.getUTCMinutes(),
      baseDate.getUTCSeconds(),
      baseDate.getUTCMilliseconds()
    )
  );
}

export function addPeriodUtc(baseDate: Date, interval: BillingInterval): Date {
  return interval === 'yearly' ? addMonthsUtc(baseDate, 12) : addMonthsUtc(baseDate, 1);
}

/**
 * Computes the active billing-month window `[start, end)` anchored to `anchorIso`.
 * For a yearly plan, this automatically rotates the 100-request window every month.
 */
export function computeBillingMonthWindow(
  anchorIso: string,
  nowMs: number
): { startIso: string; endIso: string; key: string } {
  const anchor = new Date(anchorIso);
  if (Number.isNaN(anchor.getTime())) {
    const fallbackStart = new Date(nowMs);
    const fallbackEnd = addMonthsUtc(fallbackStart, 1);
    const key = fallbackStart.toISOString().slice(0, 10);
    return { startIso: fallbackStart.toISOString(), endIso: fallbackEnd.toISOString(), key };
  }

  let offset = 0;
  let winStart = addMonthsUtc(anchor, offset);
  let winEnd = addMonthsUtc(anchor, offset + 1);

  if (nowMs < anchor.getTime()) {
    return {
      startIso: winStart.toISOString(),
      endIso: winEnd.toISOString(),
      key: winStart.toISOString(),
    };
  }

  // Advance month-by-month (bounded safely to 2400 months / 200 years)
  while (winEnd.getTime() <= nowMs && offset < 2400) {
    offset += 1;
    winStart = winEnd;
    winEnd = addMonthsUtc(anchor, offset + 1);
  }

  return {
    startIso: winStart.toISOString(),
    endIso: winEnd.toISOString(),
    key: winStart.toISOString(),
  };
}

function sumDailyUsage(dailyUsage: Record<string, number> | undefined): number {
  if (!dailyUsage || typeof dailyUsage !== 'object') return 0;
  let sum = 0;
  for (const val of Object.values(dailyUsage)) {
    if (Number.isFinite(val) && val > 0) {
      sum += Math.floor(val);
    }
  }
  return sum;
}

function pruneOldDailyUsage(dailyUsage: Record<string, number>, nowMs: number): Record<string, number> {
  const cutoff = new Date(nowMs - 40 * 86_400_000).toISOString().slice(0, 10);
  const pruned: Record<string, number> = {};
  for (const [day, count] of Object.entries(dailyUsage)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day >= cutoff && Number.isFinite(count) && count > 0) {
      pruned[day] = Math.floor(count);
    }
  }
  return pruned;
}

function pruneOldBillingUsage(
  billingUsage: Record<string, number>,
  nowMs: number
): Record<string, number> {
  const cutoffMs = nowMs - 400 * 86_400_000;
  const pruned: Record<string, number> = {};
  for (const [k, count] of Object.entries(billingUsage)) {
    const parsed = Date.parse(k);
    if (Number.isFinite(parsed) && parsed >= cutoffMs && Number.isFinite(count) && count > 0) {
      pruned[k] = Math.floor(count);
    }
  }
  return pruned;
}

const cachedStores = new Map<string, UsageStoreFile>();

function readStore(storePath: string = DEFAULT_STORE_PATH): UsageStoreFile {
  const cached = cachedStores.get(storePath);
  if (cached) return cached;
  try {
    if (fs.existsSync(storePath)) {
      const raw = fs.readFileSync(storePath, 'utf8');
      const parsed = JSON.parse(raw) as {
        version?: number;
        users?: Record<string, Partial<StoredUserRecord>>;
        payments?: Record<string, PaymentRecord>;
        processedTransactions?: Record<string, string>;
      };
      if (parsed && typeof parsed.users === 'object' && parsed.users !== null) {
        const users: Record<string, StoredUserRecord> = {};
        for (const [uid, rec] of Object.entries(parsed.users)) {
          const daily = rec.dailyUsage && typeof rec.dailyUsage === 'object' ? rec.dailyUsage : {};
          const billing =
            rec.billingUsage && typeof rec.billingUsage === 'object' ? rec.billingUsage : {};
          const migratedLifetime = Math.max(
            Number.isFinite(rec.lifetimeUsed) ? Math.floor(rec.lifetimeUsed as number) : 0,
            sumDailyUsage(daily)
          );
          const plan: PlanTier = rec.plan === 'premium' ? 'premium' : 'free';
          const inferredSource =
            rec.planSource !== undefined
              ? rec.planSource
              : plan === 'premium'
              ? 'admin'
              : null;
          users[uid] = {
            email: typeof rec.email === 'string' ? rec.email : undefined,
            plan,
            planSource: inferredSource,
            planUpdatedAt: rec.planUpdatedAt,
            planUpdatedBy: rec.planUpdatedBy,
            lifetimeUsed: migratedLifetime,
            dailyUsage: daily,
            billingUsage: billing,
            billingInterval:
              rec.billingInterval === 'monthly' || rec.billingInterval === 'yearly'
                ? rec.billingInterval
                : null,
            subscriptionStatus: rec.subscriptionStatus || (plan === 'premium' ? 'manual' : 'free'),
            subscriptionAnchorAt: rec.subscriptionAnchorAt ?? rec.planUpdatedAt ?? null,
            currentPeriodStart: rec.currentPeriodStart ?? null,
            currentPeriodEnd: rec.currentPeriodEnd ?? null,
            cancelAtPeriodEnd: Boolean(rec.cancelAtPeriodEnd),
            flutterwaveSubscriptionId: rec.flutterwaveSubscriptionId ?? null,
            flutterwavePaymentPlanId: rec.flutterwavePaymentPlanId ?? null,
            lastFailedAt: rec.lastFailedAt ?? null,
          };
        }
        const loaded: UsageStoreFile = {
          version: 3,
          users,
          payments:
            parsed.payments && typeof parsed.payments === 'object' ? parsed.payments : {},
          processedTransactions:
            parsed.processedTransactions && typeof parsed.processedTransactions === 'object'
              ? parsed.processedTransactions
              : {},
        };
        cachedStores.set(storePath, loaded);
        return loaded;
      }
    }
  } catch (err) {
    console.error('Could not read usage store, starting fresh:', err);
  }
  const fresh: UsageStoreFile = {
    version: 3,
    users: {},
    payments: {},
    processedTransactions: {},
  };
  cachedStores.set(storePath, fresh);
  return fresh;
}

function persistStore(store: UsageStoreFile, storePath: string = DEFAULT_STORE_PATH): void {
  const dir = path.dirname(storePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, storePath);
}

// Per-user async mutex prevents duplicate/concurrent sessions from racing past limits
const userLocks = new Map<string, Promise<unknown>>();
export async function withUserLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = userLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  userLocks.set(key, prev.then(() => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (userLocks.get(key) === next) {
      userLocks.delete(key);
    }
  }
}

function getOrCreateRecord(store: UsageStoreFile, uid: string, email?: string): StoredUserRecord {
  const existing = store.users[uid];
  const cleanEmail = email ? email.trim().toLowerCase().slice(0, 160) : undefined;
  if (existing) {
    if (cleanEmail && existing.email !== cleanEmail) {
      existing.email = cleanEmail;
    }
    if (!existing.dailyUsage || typeof existing.dailyUsage !== 'object') {
      existing.dailyUsage = {};
    }
    if (!existing.billingUsage || typeof existing.billingUsage !== 'object') {
      existing.billingUsage = {};
    }
    if (!Number.isFinite(existing.lifetimeUsed) || existing.lifetimeUsed < 0) {
      existing.lifetimeUsed = sumDailyUsage(existing.dailyUsage);
    }
    if (existing.plan !== 'free' && existing.plan !== 'premium') {
      existing.plan = 'free';
    }
    return existing;
  }
  const created: StoredUserRecord = {
    email: cleanEmail,
    plan: 'free',
    planSource: null,
    lifetimeUsed: 0,
    dailyUsage: {},
    billingUsage: {},
    billingInterval: null,
    subscriptionStatus: 'free',
    subscriptionAnchorAt: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    flutterwaveSubscriptionId: null,
    flutterwavePaymentPlanId: null,
    lastFailedAt: null,
  };
  store.users[uid] = created;
  return created;
}

/**
 * Automatically expires paid subscriptions whose currentPeriodEnd has elapsed.
 * Preserves lifetimeUsed so Free allowance never resets upon expiration.
 */
function expireSubscriptionIfElapsed(record: StoredUserRecord, nowMs: number): boolean {
  if (record.plan !== 'premium' || record.planSource !== 'flutterwave') {
    return false;
  }
  if (!record.currentPeriodEnd) {
    return false;
  }
  const endMs = Date.parse(record.currentPeriodEnd);
  if (Number.isFinite(endMs) && nowMs >= endMs) {
    record.plan = 'free';
    record.subscriptionStatus = 'expired';
    record.cancelAtPeriodEnd = false;
    record.flutterwaveSubscriptionId = null;
    record.planUpdatedAt = new Date(nowMs).toISOString();
    return true;
  }
  return false;
}

function resolveEffectivePlan(
  record: StoredUserRecord,
  email: string | undefined,
  nowMs: number
): { plan: PlanTier; provider: 'flutterwave' | 'admin' | 'allowlist' | null; lifecycle: SubscriptionLifecycle } {
  if (isAllowlistedPremiumEmail(email || record.email)) {
    return { plan: 'premium', provider: 'allowlist', lifecycle: 'manual' };
  }
  if (record.plan === 'premium' && record.planSource === 'flutterwave') {
    const endMs = record.currentPeriodEnd ? Date.parse(record.currentPeriodEnd) : NaN;
    if (Number.isFinite(endMs) && nowMs >= endMs) {
      return { plan: 'free', provider: null, lifecycle: 'expired' };
    }
    return {
      plan: 'premium',
      provider: 'flutterwave',
      lifecycle: record.subscriptionStatus === 'cancelled'
        ? 'cancelled'
        : record.subscriptionStatus === 'past_due'
        ? 'past_due'
        : 'active',
    };
  }
  if (record.plan === 'premium' && record.planSource === 'admin') {
    return { plan: 'premium', provider: 'admin', lifecycle: 'manual' };
  }
  return {
    plan: 'free',
    provider: null,
    lifecycle: record.subscriptionStatus === 'expired' ? 'expired' : 'free',
  };
}

function getBillingAnchorIso(record: StoredUserRecord, nowMs: number): string {
  return (
    record.subscriptionAnchorAt ||
    record.currentPeriodStart ||
    record.planUpdatedAt ||
    new Date(Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth(), 1)).toISOString()
  );
}

function buildStatus(
  uid: string,
  email: string,
  record: StoredUserRecord,
  nowMs: number
): SubscriptionStatusPayload {
  const today = getTodayUtc(new Date(nowMs));
  const resolved = resolveEffectivePlan(record, email, nowMs);
  const cfg = PLAN_CONFIGS[resolved.plan];
  const lifetimeUsed = Math.max(0, Math.floor(record.lifetimeUsed || 0));
  const usedToday = Math.max(0, Math.floor(record.dailyUsage[today] || 0));

  let used = lifetimeUsed;
  let billingPeriodStart: string | null = null;
  let billingPeriodEnd: string | null = null;
  let resetAt: string | null = null;

  if (resolved.plan === 'premium') {
    const anchorIso = getBillingAnchorIso(record, nowMs);
    const win = computeBillingMonthWindow(anchorIso, nowMs);
    billingPeriodStart = win.startIso;
    billingPeriodEnd = win.endIso;
    used = Math.max(0, Math.floor(record.billingUsage[win.key] || 0));
    resetAt = win.endIso;
  }

  const remaining = Math.max(0, cfg.limit - used);

  return {
    uid,
    email,
    plan: resolved.plan,
    planLabel: cfg.label,
    allowanceType: cfg.allowanceType,
    limit: cfg.limit,
    used,
    remaining,
    lifetimeUsed,
    usedToday,
    calendarDay: today,
    resetAt,
    billingInterval: resolved.plan === 'premium' ? record.billingInterval ?? null : null,
    subscriptionStatus: resolved.lifecycle,
    currentPeriodStart: record.currentPeriodStart ?? null,
    currentPeriodEnd: record.currentPeriodEnd ?? null,
    billingPeriodStart,
    billingPeriodEnd,
    cancelAtPeriodEnd: Boolean(record.cancelAtPeriodEnd && resolved.plan === 'premium'),
    provider: resolved.provider,
    hasActiveProviderSubscription: Boolean(
      resolved.plan === 'premium' &&
        resolved.provider === 'flutterwave' &&
        !record.cancelAtPeriodEnd
    ),
    isAdmin: isAdminEmail(email),
    features: cfg.features,
  };
}

export interface StoreOptions {
  storePath?: string;
  nowMs?: number;
}

export async function getSubscriptionStatus(
  uid: string,
  email: string,
  options: StoreOptions = {}
): Promise<SubscriptionStatusPayload> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowMs = options.nowMs ?? Date.now();
  return withUserLock(uid, async () => {
    const store = readStore(storePath);
    const existed = Boolean(store.users[uid]);
    const prevEmail = store.users[uid]?.email;
    const record = getOrCreateRecord(store, uid, email);
    const expired = expireSubscriptionIfElapsed(record, nowMs);
    if (!existed || expired || (email && prevEmail !== email.trim().toLowerCase())) {
      persistStore(store, storePath);
    }
    return buildStatus(uid, email, record, nowMs);
  });
}

export interface QuotaReservation {
  reservedDay: string;
  billingPeriodKey: string | null;
  chargedMonthly: boolean;
  chargedLifetime: boolean;
}

export async function checkAndReserveQuota(
  uid: string,
  email: string,
  options: StoreOptions = {}
): Promise<
  | { allowed: true; status: SubscriptionStatusPayload; reservation: QuotaReservation }
  | { allowed: false; status: SubscriptionStatusPayload }
> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowMs = options.nowMs ?? Date.now();
  return withUserLock(uid, async () => {
    const store = readStore(storePath);
    const record = getOrCreateRecord(store, uid, email);
    const expired = expireSubscriptionIfElapsed(record, nowMs);
    const status = buildStatus(uid, email, record, nowMs);

    if (status.remaining <= 0) {
      if (expired) persistStore(store, storePath);
      return { allowed: false, status };
    }

    const today = status.calendarDay;
    const prevDaily = Math.max(0, Math.floor(record.dailyUsage[today] || 0));
    record.lifetimeUsed = Math.max(0, Math.floor(record.lifetimeUsed || 0)) + 1;
    record.dailyUsage = pruneOldDailyUsage(
      { ...record.dailyUsage, [today]: prevDaily + 1 },
      nowMs
    );

    let billingPeriodKey: string | null = null;
    let chargedMonthly = false;
    if (status.plan === 'premium' && status.billingPeriodStart) {
      billingPeriodKey = status.billingPeriodStart;
      const prevMonthly = Math.max(0, Math.floor(record.billingUsage[billingPeriodKey] || 0));
      record.billingUsage = pruneOldBillingUsage(
        { ...record.billingUsage, [billingPeriodKey]: prevMonthly + 1 },
        nowMs
      );
      chargedMonthly = true;
    }

    persistStore(store, storePath);

    return {
      allowed: true,
      reservation: {
        reservedDay: today,
        billingPeriodKey,
        chargedMonthly,
        chargedLifetime: true,
      },
      status: buildStatus(uid, email, record, nowMs),
    };
  });
}

export async function refundQuota(
  uid: string,
  email: string,
  reservation: QuotaReservation,
  options: StoreOptions = {}
): Promise<SubscriptionStatusPayload> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowMs = options.nowMs ?? Date.now();
  return withUserLock(uid, async () => {
    const store = readStore(storePath);
    const record = getOrCreateRecord(store, uid, email);
    let changed = false;

    if (reservation.chargedLifetime && record.lifetimeUsed > 0) {
      record.lifetimeUsed = Math.max(0, Math.floor(record.lifetimeUsed) - 1);
      changed = true;
    }

    if (reservation.chargedMonthly && reservation.billingPeriodKey) {
      const currentMonthly = Math.max(
        0,
        Math.floor(record.billingUsage[reservation.billingPeriodKey] || 0)
      );
      if (currentMonthly > 0) {
        record.billingUsage[reservation.billingPeriodKey] = currentMonthly - 1;
        changed = true;
      }
    }

    const currentDaily = Math.max(0, Math.floor(record.dailyUsage[reservation.reservedDay] || 0));
    if (currentDaily > 0) {
      record.dailyUsage[reservation.reservedDay] = currentDaily - 1;
      changed = true;
    }

    if (changed) {
      persistStore(store, storePath);
    }

    return buildStatus(uid, email, record, nowMs);
  });
}

// --- Flutterwave Payment Intent, Verification, Renewal, Failure, Cancellation ---

export async function createPendingPayment(
  input: {
    txRef: string;
    uid: string;
    email: string;
    planInterval: BillingInterval;
    expectedCurrency: string;
    expectedAmount: number;
    exchangeRate: number;
    paymentPlanId?: string;
  },
  options: StoreOptions = {}
): Promise<PaymentRecord> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowIso = new Date(options.nowMs ?? Date.now()).toISOString();
  return withUserLock('billing-ledger', async () => {
    const store = readStore(storePath);
    getOrCreateRecord(store, input.uid, input.email);
    const record: PaymentRecord = {
      txRef: input.txRef,
      uid: input.uid,
      email: input.email.trim().toLowerCase(),
      provider: 'flutterwave',
      mode: 'test',
      planInterval: input.planInterval,
      baseCurrency: 'USD',
      baseAmountUsd: getBaseUsdPrice(input.planInterval),
      expectedCurrency: input.expectedCurrency.toUpperCase(),
      expectedAmount: input.expectedAmount,
      exchangeRate: input.exchangeRate,
      paymentPlanId: input.paymentPlanId,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.payments[record.txRef] = record;
    persistStore(store, storePath);
    return record;
  });
}

export async function getPaymentByRef(
  txRef: string,
  options: StoreOptions = {}
): Promise<PaymentRecord | null> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const store = readStore(storePath);
  return store.payments[txRef] || null;
}

export async function applyVerifiedPaymentSuccess(
  input: {
    transactionId: string;
    txRef: string;
    flwRef?: string;
    status: string;
    amount: number;
    currency: string;
    customerEmail?: string;
    paymentPlanId?: string | null;
    subscriptionId?: string | null;
    metaUid?: string;
    metaInterval?: BillingInterval;
  },
  options: StoreOptions = {}
): Promise<{
  outcome: 'activated' | 'renewed' | 'duplicate' | 'rejected';
  reason?: string;
  payment?: PaymentRecord;
  subscription?: SubscriptionStatusPayload;
}> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return withUserLock('billing-ledger', async () => {
    const store = readStore(storePath);
    const cleanTxId = String(input.transactionId || '').trim();
    if (!cleanTxId) {
      return { outcome: 'rejected', reason: 'Missing transaction ID.' };
    }

    // 1. Strict status check
    if (String(input.status || '').toLowerCase() !== 'successful') {
      return { outcome: 'rejected', reason: 'Transaction was not successful.' };
    }

    // 2. Idempotency guard: never process the same Flutterwave transaction ID twice
    if (store.processedTransactions[cleanTxId]) {
      const priorRef = store.processedTransactions[cleanTxId];
      const priorPayment = store.payments[priorRef];
      const sub = priorPayment
        ? buildStatus(
            priorPayment.uid,
            priorPayment.email,
            getOrCreateRecord(store, priorPayment.uid, priorPayment.email),
            nowMs
          )
        : undefined;
      return { outcome: 'duplicate', payment: priorPayment, subscription: sub };
    }

    let payment = store.payments[input.txRef];
    let isRenewal = false;

    // 3. Support legitimate recurring renewal webhooks where Flutterwave generates a new tx_ref
    if (!payment) {
      // Find matching existing Flutterwave subscriber strictly by email / paymentPlanId / metaUid
      let matchedUid: string | null = null;
      if (input.metaUid && store.users[input.metaUid]) {
        matchedUid = input.metaUid;
      } else if (input.customerEmail) {
        const cleanEmail = input.customerEmail.trim().toLowerCase();
        for (const [candidateUid, rec] of Object.entries(store.users)) {
          if (
            rec.email === cleanEmail &&
            rec.planSource === 'flutterwave' &&
            rec.billingInterval &&
            (!input.paymentPlanId || rec.flutterwavePaymentPlanId === String(input.paymentPlanId))
          ) {
            matchedUid = candidateUid;
            break;
          }
        }
      }

      if (!matchedUid) {
        return { outcome: 'rejected', reason: 'No matching pending checkout or subscription found.' };
      }

      const matchedUser = store.users[matchedUid];
      const renewalInterval: BillingInterval =
        input.metaInterval || matchedUser.billingInterval || 'monthly';
      const expectedUsd = getBaseUsdPrice(renewalInterval);

      // Renewals must be paid at least in expected USD when currency is USD;
      // otherwise match the prior paid currency & amount of that subscriber.
      const priorSuccessful = Object.values(store.payments)
        .filter((p) => p.uid === matchedUid && p.status === 'successful')
        .sort((a, b) => Date.parse(b.verifiedAt || b.updatedAt) - Date.parse(a.verifiedAt || a.updatedAt))[0];

      const expectedCurrency = priorSuccessful?.expectedCurrency || 'USD';
      const expectedAmount = priorSuccessful?.expectedAmount || expectedUsd;

      payment = {
        txRef: input.txRef || `renewal-${cleanTxId}`,
        uid: matchedUid,
        email: matchedUser.email || input.customerEmail || '',
        provider: 'flutterwave',
        mode: 'test',
        planInterval: renewalInterval,
        baseCurrency: 'USD',
        baseAmountUsd: expectedUsd,
        expectedCurrency,
        expectedAmount,
        exchangeRate: priorSuccessful?.exchangeRate || 1,
        paymentPlanId: input.paymentPlanId || matchedUser.flutterwavePaymentPlanId || undefined,
        status: 'pending',
        isRenewal: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      store.payments[payment.txRef] = payment;
      isRenewal = true;
    } else if (payment.status === 'successful') {
      const sub = buildStatus(
        payment.uid,
        payment.email,
        getOrCreateRecord(store, payment.uid, payment.email),
        nowMs
      );
      return { outcome: 'duplicate', payment, subscription: sub };
    }

    // 4. Verify currency and amount strictly against server-recorded expected charge
    const paidCurrency = String(input.currency || '').toUpperCase();
    const paidAmount = Number(input.amount);
    if (paidCurrency !== payment.expectedCurrency) {
      payment.status = 'failed';
      payment.failureReason = `Currency mismatch (expected ${payment.expectedCurrency}, got ${paidCurrency}).`;
      payment.transactionId = cleanTxId;
      payment.updatedAt = nowIso;
      persistStore(store, storePath);
      return { outcome: 'rejected', reason: payment.failureReason, payment };
    }

    const tolerance = getAllowedRoundingTolerance(payment.expectedCurrency);
    if (!Number.isFinite(paidAmount) || paidAmount + tolerance < payment.expectedAmount) {
      payment.status = 'failed';
      payment.failureReason = `Amount mismatch (expected ${payment.expectedAmount} ${payment.expectedCurrency}, got ${paidAmount} ${paidCurrency}).`;
      payment.transactionId = cleanTxId;
      payment.updatedAt = nowIso;
      persistStore(store, storePath);
      return { outcome: 'rejected', reason: payment.failureReason, payment };
    }

    // 5. Activate or extend paid subscription strictly inside this lock
    const userRecord = getOrCreateRecord(store, payment.uid, payment.email);
    const existingEndMs = userRecord.currentPeriodEnd ? Date.parse(userRecord.currentPeriodEnd) : NaN;
    const stillActive =
      userRecord.plan === 'premium' &&
      userRecord.planSource === 'flutterwave' &&
      Number.isFinite(existingEndMs) &&
      existingEndMs > nowMs;

    const periodStartDate = stillActive ? new Date(existingEndMs) : new Date(nowMs);
    const periodEndDate = addPeriodUtc(periodStartDate, payment.planInterval);

    userRecord.plan = 'premium';
    userRecord.planSource = 'flutterwave';
    userRecord.billingInterval = payment.planInterval;
    userRecord.subscriptionStatus = 'active';
    userRecord.cancelAtPeriodEnd = false;
    userRecord.lastFailedAt = null;
    if (!stillActive) {
      userRecord.subscriptionAnchorAt = nowIso;
      userRecord.currentPeriodStart = nowIso;
    } else if (!userRecord.subscriptionAnchorAt) {
      userRecord.subscriptionAnchorAt = userRecord.currentPeriodStart || nowIso;
    }
    userRecord.currentPeriodEnd = periodEndDate.toISOString();
    userRecord.planUpdatedAt = nowIso;
    userRecord.planUpdatedBy = 'flutterwave-verified';
    if (input.paymentPlanId) {
      userRecord.flutterwavePaymentPlanId = String(input.paymentPlanId);
    } else if (payment.paymentPlanId) {
      userRecord.flutterwavePaymentPlanId = payment.paymentPlanId;
    }
    if (input.subscriptionId) {
      userRecord.flutterwaveSubscriptionId = String(input.subscriptionId);
    }

    payment.status = 'successful';
    payment.transactionId = cleanTxId;
    payment.flwRef = input.flwRef;
    payment.paidAmount = paidAmount;
    payment.paidCurrency = paidCurrency;
    payment.periodStart = periodStartDate.toISOString();
    payment.periodEnd = periodEndDate.toISOString();
    payment.isRenewal = isRenewal || stillActive;
    payment.verifiedAt = nowIso;
    payment.updatedAt = nowIso;

    store.processedTransactions[cleanTxId] = payment.txRef;
    persistStore(store, storePath);

    return {
      outcome: payment.isRenewal ? 'renewed' : 'activated',
      payment,
      subscription: buildStatus(payment.uid, payment.email, userRecord, nowMs),
    };
  });
}

export async function applyPaymentFailure(
  input: {
    txRef?: string;
    transactionId?: string;
    customerEmail?: string;
    reason?: string;
  },
  options: StoreOptions = {}
): Promise<{ recorded: boolean }> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return withUserLock('billing-ledger', async () => {
    const store = readStore(storePath);
    let changed = false;

    if (input.txRef && store.payments[input.txRef]) {
      const payment = store.payments[input.txRef];
      if (payment.status !== 'successful') {
        payment.status = 'failed';
        payment.transactionId = input.transactionId || payment.transactionId;
        payment.failureReason = (input.reason || 'Payment failed or was declined.').slice(0, 240);
        payment.updatedAt = nowIso;
        changed = true;
      }
      const userRec = store.users[payment.uid];
      if (userRec) {
        userRec.lastFailedAt = nowIso;
        if (userRec.plan === 'premium' && userRec.planSource === 'flutterwave') {
          userRec.subscriptionStatus = 'past_due';
        }
        changed = true;
      }
    } else if (input.customerEmail) {
      const cleanEmail = input.customerEmail.trim().toLowerCase();
      for (const rec of Object.values(store.users)) {
        if (rec.email === cleanEmail && rec.planSource === 'flutterwave') {
          rec.lastFailedAt = nowIso;
          if (rec.plan === 'premium') {
            rec.subscriptionStatus = 'past_due';
          }
          changed = true;
        }
      }
    }

    if (changed) {
      persistStore(store, storePath);
    }
    return { recorded: changed };
  });
}

export async function applySubscriptionCancellation(
  uid: string,
  options: StoreOptions & { email?: string; flutterwaveSubscriptionId?: string } = {}
): Promise<{
  found: boolean;
  flutterwaveSubscriptionId: string | null;
  subscription: SubscriptionStatusPayload | null;
}> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return withUserLock('billing-ledger', async () => {
    const store = readStore(storePath);
    const record = store.users[uid];
    if (!record) {
      return { found: false, flutterwaveSubscriptionId: null, subscription: null };
    }
    const providerSubId = record.flutterwaveSubscriptionId || options.flutterwaveSubscriptionId || null;
    if (record.plan === 'premium' && record.planSource === 'flutterwave') {
      record.cancelAtPeriodEnd = true;
      record.subscriptionStatus = 'cancelled';
      record.planUpdatedAt = nowIso;
      expireSubscriptionIfElapsed(record, nowMs);
      persistStore(store, storePath);
    }
    return {
      found: true,
      flutterwaveSubscriptionId: providerSubId,
      subscription: buildStatus(uid, options.email || record.email || '', record, nowMs),
    };
  });
}

export async function findUidByEmailOrSubscriptionId(
  email?: string,
  subscriptionId?: string,
  options: StoreOptions = {}
): Promise<string | null> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const store = readStore(storePath);
  if (subscriptionId) {
    for (const [uid, rec] of Object.entries(store.users)) {
      if (rec.flutterwaveSubscriptionId === String(subscriptionId)) {
        return uid;
      }
    }
  }
  if (email) {
    const cleanEmail = email.trim().toLowerCase();
    for (const [uid, rec] of Object.entries(store.users)) {
      if (rec.email === cleanEmail) {
        return uid;
      }
    }
  }
  return null;
}

export async function getUserPaymentHistory(
  uid: string,
  options: StoreOptions = {}
): Promise<PaymentRecord[]> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const store = readStore(storePath);
  return Object.values(store.payments)
    .filter((p) => p.uid === uid)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 25);
}

export async function sweepExpiredSubscriptions(
  options: StoreOptions = {}
): Promise<{ expiredCount: number }> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowMs = options.nowMs ?? Date.now();
  return withUserLock('billing-ledger', async () => {
    const store = readStore(storePath);
    let expiredCount = 0;
    for (const rec of Object.values(store.users)) {
      if (expireSubscriptionIfElapsed(rec, nowMs)) {
        expiredCount += 1;
      }
    }
    if (expiredCount > 0) {
      persistStore(store, storePath);
    }
    return { expiredCount };
  });
}

export async function listTrackedSubscriptions(options: StoreOptions = {}): Promise<
  Array<{
    uid: string;
    email: string;
    plan: PlanTier;
    allowanceType: AllowanceType;
    allowlisted: boolean;
    billingInterval: BillingInterval | null;
    subscriptionStatus: SubscriptionLifecycle;
    currentPeriodEnd: string | null;
    lifetimeUsed: number;
    usedToday: number;
    used: number;
    limit: number;
    planUpdatedAt?: string;
  }>
> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowMs = options.nowMs ?? Date.now();
  const store = readStore(storePath);
  const today = getTodayUtc(new Date(nowMs));
  return Object.entries(store.users).map(([uid, record]) => {
    const status = buildStatus(uid, record.email || '', record, nowMs);
    return {
      uid,
      email: record.email || '',
      plan: status.plan,
      allowanceType: status.allowanceType,
      allowlisted: status.provider === 'allowlist',
      billingInterval: status.billingInterval,
      subscriptionStatus: status.subscriptionStatus,
      currentPeriodEnd: status.currentPeriodEnd,
      lifetimeUsed: status.lifetimeUsed,
      usedToday: Math.max(0, Math.floor(record.dailyUsage?.[today] || 0)),
      used: status.used,
      limit: status.limit,
      planUpdatedAt: record.planUpdatedAt,
    };
  });
}

export async function setUserPlanByAdmin(
  targetUid: string,
  plan: PlanTier,
  adminEmail: string,
  options: StoreOptions = {}
): Promise<{ uid: string; plan: PlanTier; email: string }> {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const nowMs = options.nowMs ?? Date.now();
  const cleanUid = targetUid.trim();
  if (!/^[a-zA-Z0-9_\-]{6,128}$/.test(cleanUid)) {
    throw new Error('INVALID_UID');
  }
  return withUserLock(cleanUid, async () => {
    const store = readStore(storePath);
    const record = getOrCreateRecord(store, cleanUid);
    const nowIso = new Date(nowMs).toISOString();
    record.plan = plan;
    record.planSource = plan === 'premium' ? 'admin' : null;
    record.subscriptionStatus = plan === 'premium' ? 'manual' : 'free';
    if (plan === 'premium' && !record.subscriptionAnchorAt) {
      record.subscriptionAnchorAt = nowIso;
    }
    if (plan === 'free') {
      record.billingInterval = null;
      record.currentPeriodStart = null;
      record.currentPeriodEnd = null;
      record.cancelAtPeriodEnd = false;
      record.flutterwaveSubscriptionId = null;
    }
    record.planUpdatedAt = nowIso;
    record.planUpdatedBy = adminEmail.trim().toLowerCase().slice(0, 160);
    persistStore(store, storePath);
    return {
      uid: cleanUid,
      plan: resolveEffectivePlan(record, record.email, nowMs).plan,
      email: record.email || '',
    };
  });
}
