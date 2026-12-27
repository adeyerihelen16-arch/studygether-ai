import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getServiceRoleSupabaseClient,
  verifySupabaseBearerToken,
  type VerifiedSupabaseUser,
} from './supabaseAdmin.ts';
import {
  getAllowedRoundingTolerance,
  getBaseUsdPrice,
  type BillingInterval,
} from './fxService.ts';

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
  planSource?: 'flutterwave' | 'admin' | 'allowlist' | null;
  planUpdatedAt?: string | null;
  planUpdatedBy?: string | null;
  lifetimeUsed: number;
  dailyUsage: Record<string, number>;
  billingUsage: Record<string, number>;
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

export interface StoreOptions {
  nowMs?: number;
  supabaseClient?: SupabaseClient;
}

const SUBSCRIPTION_COLUMNS =
  'user_id, email, plan, plan_source, plan_updated_at, plan_updated_by, lifetime_used, daily_usage, billing_usage, billing_interval, subscription_status, subscription_anchor_at, current_period_start, current_period_end, cancel_at_period_end, flutterwave_subscription_id, flutterwave_payment_plan_id, last_failed_at, created_at, updated_at';

const PAYMENT_COLUMNS =
  'tx_ref, user_id, email, provider, mode, plan_interval, base_currency, base_amount_usd, expected_currency, expected_amount, exchange_rate, payment_plan_id, status, transaction_id, flw_ref, paid_amount, paid_currency, failure_reason, period_start, period_end, is_renewal, created_at, updated_at, verified_at';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function verifyBearerToken(
  authHeader: string | undefined
): Promise<VerifiedSupabaseUser> {
  return verifySupabaseBearerToken(authHeader);
}

/**
 * Returns the authoritative server-only Supabase service-role client (or an
 * injected test client). Fails closed when SUPABASE_SERVICE_ROLE_KEY is unset
 * so billing state never falls back to ephemeral local disk files.
 */
function requireBillingClient(options?: StoreOptions): SupabaseClient {
  if (options?.supabaseClient) {
    return options.supabaseClient;
  }
  const client = getServiceRoleSupabaseClient();
  if (!client) {
    throw new Error('BILLING_STORAGE_NOT_CONFIGURED');
  }
  return client;
}

function isBillingStorageError(err: unknown): boolean {
  return err instanceof Error && err.message === 'BILLING_STORAGE_NOT_CONFIGURED';
}

export { isBillingStorageError };

function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  const message = String((err as { message?: string }).message || '');
  return code === '23505' || /duplicate key value violates unique constraint/i.test(message);
}

function parseUsageMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) {
      result[k] = Math.floor(n);
    }
  }
  return result;
}

function mapSubscriptionRow(row: Record<string, any>): StoredUserRecord {
  const daily = parseUsageMap(row.daily_usage);
  const billing = parseUsageMap(row.billing_usage);
  const plan: PlanTier = row.plan === 'premium' ? 'premium' : 'free';
  const rawSource = row.plan_source;
  const planSource: 'flutterwave' | 'admin' | 'allowlist' | null =
    rawSource === 'flutterwave' || rawSource === 'admin' || rawSource === 'allowlist'
      ? rawSource
      : plan === 'premium'
      ? 'admin'
      : null;
  const rawStatus = row.subscription_status;
  const subscriptionStatus: SubscriptionLifecycle =
    rawStatus === 'free' ||
    rawStatus === 'active' ||
    rawStatus === 'cancelled' ||
    rawStatus === 'past_due' ||
    rawStatus === 'expired' ||
    rawStatus === 'manual'
      ? rawStatus
      : plan === 'premium'
      ? 'manual'
      : 'free';

  const lifetimeRaw = Number(row.lifetime_used);
  return {
    email: typeof row.email === 'string' ? row.email : '',
    plan,
    planSource,
    planUpdatedAt: typeof row.plan_updated_at === 'string' ? row.plan_updated_at : null,
    planUpdatedBy: typeof row.plan_updated_by === 'string' ? row.plan_updated_by : null,
    lifetimeUsed: Number.isFinite(lifetimeRaw) && lifetimeRaw >= 0 ? Math.floor(lifetimeRaw) : 0,
    dailyUsage: daily,
    billingUsage: billing,
    billingInterval:
      row.billing_interval === 'monthly' || row.billing_interval === 'yearly'
        ? row.billing_interval
        : null,
    subscriptionStatus,
    subscriptionAnchorAt:
      typeof row.subscription_anchor_at === 'string' ? row.subscription_anchor_at : null,
    currentPeriodStart:
      typeof row.current_period_start === 'string' ? row.current_period_start : null,
    currentPeriodEnd:
      typeof row.current_period_end === 'string' ? row.current_period_end : null,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    flutterwaveSubscriptionId:
      typeof row.flutterwave_subscription_id === 'string'
        ? row.flutterwave_subscription_id
        : null,
    flutterwavePaymentPlanId:
      typeof row.flutterwave_payment_plan_id === 'string'
        ? row.flutterwave_payment_plan_id
        : null,
    lastFailedAt: typeof row.last_failed_at === 'string' ? row.last_failed_at : null,
  };
}

function toSubscriptionDbPayload(uid: string, rec: StoredUserRecord): Record<string, unknown> {
  return {
    user_id: uid,
    email: (rec.email || '').trim().toLowerCase().slice(0, 160),
    plan: rec.plan,
    plan_source: rec.planSource ?? null,
    plan_updated_at: rec.planUpdatedAt ?? null,
    plan_updated_by: rec.planUpdatedBy ?? null,
    lifetime_used: Math.max(0, Math.floor(rec.lifetimeUsed || 0)),
    daily_usage: rec.dailyUsage || {},
    billing_usage: rec.billingUsage || {},
    billing_interval: rec.billingInterval ?? null,
    subscription_status: rec.subscriptionStatus || 'free',
    subscription_anchor_at: rec.subscriptionAnchorAt ?? null,
    current_period_start: rec.currentPeriodStart ?? null,
    current_period_end: rec.currentPeriodEnd ?? null,
    cancel_at_period_end: Boolean(rec.cancelAtPeriodEnd),
    flutterwave_subscription_id: rec.flutterwaveSubscriptionId ?? null,
    flutterwave_payment_plan_id: rec.flutterwavePaymentPlanId ?? null,
    last_failed_at: rec.lastFailedAt ?? null,
  };
}

function mapPaymentRow(row: Record<string, any>): PaymentRecord {
  const interval: BillingInterval = row.plan_interval === 'yearly' ? 'yearly' : 'monthly';
  const rawStatus = row.status;
  const status: PaymentRecord['status'] =
    rawStatus === 'successful' ||
    rawStatus === 'failed' ||
    rawStatus === 'cancelled' ||
    rawStatus === 'pending'
      ? rawStatus
      : 'pending';

  return {
    txRef: String(row.tx_ref),
    uid: String(row.user_id),
    email: String(row.email || ''),
    provider: 'flutterwave',
    mode: 'test',
    planInterval: interval,
    baseCurrency: 'USD',
    baseAmountUsd: Number(row.base_amount_usd ?? getBaseUsdPrice(interval)),
    expectedCurrency: String(row.expected_currency || 'USD').toUpperCase(),
    expectedAmount: Number(row.expected_amount ?? 0),
    exchangeRate: Number(row.exchange_rate ?? 1),
    paymentPlanId: row.payment_plan_id ? String(row.payment_plan_id) : undefined,
    status,
    transactionId: row.transaction_id ? String(row.transaction_id) : undefined,
    flwRef: row.flw_ref ? String(row.flw_ref) : undefined,
    paidAmount:
      row.paid_amount !== null && row.paid_amount !== undefined
        ? Number(row.paid_amount)
        : undefined,
    paidCurrency: row.paid_currency ? String(row.paid_currency).toUpperCase() : undefined,
    failureReason: row.failure_reason ? String(row.failure_reason) : undefined,
    periodStart: row.period_start ? String(row.period_start) : undefined,
    periodEnd: row.period_end ? String(row.period_end) : undefined,
    isRenewal: Boolean(row.is_renewal),
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
    verifiedAt: row.verified_at ? String(row.verified_at) : undefined,
  };
}

function toPaymentDbPayload(payment: PaymentRecord): Record<string, unknown> {
  return {
    tx_ref: payment.txRef,
    user_id: payment.uid,
    email: (payment.email || '').trim().toLowerCase().slice(0, 160),
    provider: 'flutterwave',
    mode: 'test',
    plan_interval: payment.planInterval,
    base_currency: 'USD',
    base_amount_usd: payment.baseAmountUsd,
    expected_currency: payment.expectedCurrency.toUpperCase(),
    expected_amount: payment.expectedAmount,
    exchange_rate: payment.exchangeRate,
    payment_plan_id: payment.paymentPlanId ?? null,
    status: payment.status,
    transaction_id: payment.transactionId ?? null,
    flw_ref: payment.flwRef ?? null,
    paid_amount: payment.paidAmount ?? null,
    paid_currency: payment.paidCurrency ?? null,
    failure_reason: payment.failureReason ?? null,
    period_start: payment.periodStart ?? null,
    period_end: payment.periodEnd ?? null,
    is_renewal: Boolean(payment.isRenewal),
    verified_at: payment.verifiedAt ?? null,
  };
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

// Per-user/ledger async mutex reduces race conditions on concurrent requests in this process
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

function createDefaultRecord(email?: string): StoredUserRecord {
  const cleanEmail = email ? email.trim().toLowerCase().slice(0, 160) : '';
  return {
    email: cleanEmail,
    plan: 'free',
    planSource: null,
    planUpdatedAt: null,
    planUpdatedBy: null,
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
}

async function fetchSubscriptionRow(
  client: SupabaseClient,
  uid: string
): Promise<StoredUserRecord | null> {
  const { data, error } = await client
    .from('subscriptions')
    .select(SUBSCRIPTION_COLUMNS)
    .eq('user_id', uid)
    .maybeSingle();

  if (error) {
    throw error;
  }
  return data ? mapSubscriptionRow(data) : null;
}

async function getOrCreateDbRecord(
  client: SupabaseClient,
  uid: string,
  email?: string
): Promise<{ record: StoredUserRecord; created: boolean; emailChanged: boolean }> {
  const cleanEmail = email ? email.trim().toLowerCase().slice(0, 160) : '';
  const existing = await fetchSubscriptionRow(client, uid);
  if (existing) {
    const emailChanged = Boolean(cleanEmail && existing.email !== cleanEmail);
    if (emailChanged) {
      existing.email = cleanEmail;
    }
    return { record: existing, created: false, emailChanged };
  }

  const fresh = createDefaultRecord(cleanEmail);
  const { error: insErr } = await client
    .from('subscriptions')
    .upsert(toSubscriptionDbPayload(uid, fresh), {
      onConflict: 'user_id',
      ignoreDuplicates: true,
    });

  if (insErr && !isUniqueViolation(insErr)) {
    throw insErr;
  }

  const loaded = await fetchSubscriptionRow(client, uid);
  if (loaded) {
    const emailChanged = Boolean(cleanEmail && loaded.email !== cleanEmail);
    if (emailChanged) {
      loaded.email = cleanEmail;
    }
    return { record: loaded, created: false, emailChanged };
  }
  return { record: fresh, created: true, emailChanged: false };
}

async function saveDbRecord(
  client: SupabaseClient,
  uid: string,
  record: StoredUserRecord
): Promise<void> {
  const { error } = await client
    .from('subscriptions')
    .upsert(toSubscriptionDbPayload(uid, record), { onConflict: 'user_id' });
  if (error) {
    throw error;
  }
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
      lifecycle:
        record.subscriptionStatus === 'cancelled'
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

export async function getSubscriptionStatus(
  uid: string,
  email: string,
  options: StoreOptions = {}
): Promise<SubscriptionStatusPayload> {
  const client = requireBillingClient(options);
  const nowMs = options.nowMs ?? Date.now();
  return withUserLock(uid, async () => {
    const { record, emailChanged } = await getOrCreateDbRecord(client, uid, email);
    const expired = expireSubscriptionIfElapsed(record, nowMs);
    if (expired || emailChanged) {
      await saveDbRecord(client, uid, record);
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
  const client = requireBillingClient(options);
  const nowMs = options.nowMs ?? Date.now();
  return withUserLock(uid, async () => {
    const { record } = await getOrCreateDbRecord(client, uid, email);
    const expired = expireSubscriptionIfElapsed(record, nowMs);
    const status = buildStatus(uid, email, record, nowMs);

    if (status.remaining <= 0) {
      if (expired) {
        await saveDbRecord(client, uid, record);
      }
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

    await saveDbRecord(client, uid, record);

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
  const client = requireBillingClient(options);
  const nowMs = options.nowMs ?? Date.now();
  return withUserLock(uid, async () => {
    const { record } = await getOrCreateDbRecord(client, uid, email);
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
      await saveDbRecord(client, uid, record);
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
  const client = requireBillingClient(options);
  const nowIso = new Date(options.nowMs ?? Date.now()).toISOString();
  return withUserLock('billing-ledger', async () => {
    await getOrCreateDbRecord(client, input.uid, input.email);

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

    const { data, error } = await client
      .from('payments')
      .insert(toPaymentDbPayload(record))
      .select(PAYMENT_COLUMNS)
      .single();

    if (error) {
      throw error;
    }
    return data ? mapPaymentRow(data) : record;
  });
}

export async function getPaymentByRef(
  txRef: string,
  options: StoreOptions = {}
): Promise<PaymentRecord | null> {
  const client = requireBillingClient(options);
  const { data, error } = await client
    .from('payments')
    .select(PAYMENT_COLUMNS)
    .eq('tx_ref', txRef)
    .maybeSingle();

  if (error) {
    throw error;
  }
  return data ? mapPaymentRow(data) : null;
}

async function getPaymentByTransactionId(
  client: SupabaseClient,
  transactionId: string
): Promise<PaymentRecord | null> {
  const { data, error } = await client
    .from('payments')
    .select(PAYMENT_COLUMNS)
    .eq('transaction_id', transactionId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  return data ? mapPaymentRow(data) : null;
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
  const client = requireBillingClient(options);
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return withUserLock('billing-ledger', async () => {
    const cleanTxId = String(input.transactionId || '').trim();
    if (!cleanTxId) {
      return { outcome: 'rejected', reason: 'Missing transaction ID.' };
    }

    // 1. Strict status check
    if (String(input.status || '').toLowerCase() !== 'successful') {
      return { outcome: 'rejected', reason: 'Transaction was not successful.' };
    }

    // 2. Database-level idempotency check (matches UNIQUE constraint on payments.transaction_id)
    const priorByTxId = await getPaymentByTransactionId(client, cleanTxId);
    if (priorByTxId && priorByTxId.status === 'successful') {
      const { record: priorUser } = await getOrCreateDbRecord(client, priorByTxId.uid, priorByTxId.email);
      return {
        outcome: 'duplicate',
        payment: priorByTxId,
        subscription: buildStatus(priorByTxId.uid, priorByTxId.email, priorUser, nowMs),
      };
    }

    let payment = input.txRef ? await getPaymentByRef(input.txRef, { supabaseClient: client }) : null;
    let isRenewal = false;
    let isNewRenewalRow = false;
    let matchedUserRecord: StoredUserRecord | null = null;
    let matchedUid: string | null = null;

    // 3. Support legitimate recurring renewal webhooks where Flutterwave generates a new tx_ref
    if (!payment) {
      if (input.metaUid && UUID_PATTERN.test(input.metaUid)) {
        const candidate = await fetchSubscriptionRow(client, input.metaUid);
        if (candidate) {
          matchedUid = input.metaUid;
          matchedUserRecord = candidate;
        }
      }

      if (!matchedUid && input.customerEmail) {
        const cleanEmail = input.customerEmail.trim().toLowerCase();
        let query = client
          .from('subscriptions')
          .select(SUBSCRIPTION_COLUMNS)
          .eq('email', cleanEmail)
          .eq('plan_source', 'flutterwave')
          .not('billing_interval', 'is', null);

        if (input.paymentPlanId) {
          query = query.eq('flutterwave_payment_plan_id', String(input.paymentPlanId));
        }

        const { data: candidates, error: candErr } = await query.limit(1);
        if (candErr) throw candErr;
        if (Array.isArray(candidates) && candidates.length > 0) {
          const row = candidates[0] as Record<string, any>;
          matchedUid = String(row.user_id);
          matchedUserRecord = mapSubscriptionRow(row);
        }
      }

      if (!matchedUid || !matchedUserRecord) {
        return { outcome: 'rejected', reason: 'No matching pending checkout or subscription found.' };
      }

      const renewalInterval: BillingInterval =
        input.metaInterval || matchedUserRecord.billingInterval || 'monthly';
      const expectedUsd = getBaseUsdPrice(renewalInterval);

      const { data: priorRows, error: priorErr } = await client
        .from('payments')
        .select(PAYMENT_COLUMNS)
        .eq('user_id', matchedUid)
        .eq('status', 'successful')
        .order('verified_at', { ascending: false })
        .limit(1);
      if (priorErr) throw priorErr;

      const priorSuccessful =
        Array.isArray(priorRows) && priorRows.length > 0
          ? mapPaymentRow(priorRows[0] as Record<string, any>)
          : null;

      payment = {
        txRef: input.txRef || `renewal-${cleanTxId}`,
        uid: matchedUid,
        email: matchedUserRecord.email || input.customerEmail || '',
        provider: 'flutterwave',
        mode: 'test',
        planInterval: renewalInterval,
        baseCurrency: 'USD',
        baseAmountUsd: expectedUsd,
        expectedCurrency: priorSuccessful?.expectedCurrency || 'USD',
        expectedAmount: priorSuccessful?.expectedAmount || expectedUsd,
        exchangeRate: priorSuccessful?.exchangeRate || 1,
        paymentPlanId:
          input.paymentPlanId || matchedUserRecord.flutterwavePaymentPlanId || undefined,
        status: 'pending',
        isRenewal: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      isRenewal = true;
      isNewRenewalRow = true;
    } else if (payment.status === 'successful') {
      const { record: existingUser } = await getOrCreateDbRecord(client, payment.uid, payment.email);
      return {
        outcome: 'duplicate',
        payment,
        subscription: buildStatus(payment.uid, payment.email, existingUser, nowMs),
      };
    }

    // 4. Verify currency and amount strictly against server-recorded expected charge
    const paidCurrency = String(input.currency || '').toUpperCase();
    const paidAmount = Number(input.amount);

    if (paidCurrency !== payment.expectedCurrency) {
      payment.status = 'failed';
      payment.failureReason = `Currency mismatch (expected ${payment.expectedCurrency}, got ${paidCurrency}).`;
      payment.transactionId = cleanTxId;
      payment.updatedAt = nowIso;
      if (isNewRenewalRow) {
        await client.from('payments').insert(toPaymentDbPayload(payment));
      } else {
        await client
          .from('payments')
          .update({
            status: 'failed',
            failure_reason: payment.failureReason,
            transaction_id: cleanTxId,
          })
          .eq('tx_ref', payment.txRef)
          .neq('status', 'successful');
      }
      return { outcome: 'rejected', reason: payment.failureReason, payment };
    }

    const tolerance = getAllowedRoundingTolerance(payment.expectedCurrency);
    if (!Number.isFinite(paidAmount) || paidAmount + tolerance < payment.expectedAmount) {
      payment.status = 'failed';
      payment.failureReason = `Amount mismatch (expected ${payment.expectedAmount} ${payment.expectedCurrency}, got ${paidAmount} ${paidCurrency}).`;
      payment.transactionId = cleanTxId;
      payment.updatedAt = nowIso;
      if (isNewRenewalRow) {
        await client.from('payments').insert(toPaymentDbPayload(payment));
      } else {
        await client
          .from('payments')
          .update({
            status: 'failed',
            failure_reason: payment.failureReason,
            transaction_id: cleanTxId,
          })
          .eq('tx_ref', payment.txRef)
          .neq('status', 'successful');
      }
      return { outcome: 'rejected', reason: payment.failureReason, payment };
    }

    // 5. Load authoritative subscription state and compute extended period
    const { record: userRecord } = matchedUserRecord && matchedUid === payment.uid
      ? { record: matchedUserRecord }
      : await getOrCreateDbRecord(client, payment.uid, payment.email);

    const previousSnapshot = structuredClone(userRecord);
    const existingEndMs = userRecord.currentPeriodEnd ? Date.parse(userRecord.currentPeriodEnd) : NaN;
    const stillActive =
      userRecord.plan === 'premium' &&
      userRecord.planSource === 'flutterwave' &&
      Number.isFinite(existingEndMs) &&
      existingEndMs > nowMs;

    const periodStartDate = stillActive ? new Date(existingEndMs) : new Date(nowMs);
    const periodEndDate = addPeriodUtc(periodStartDate, payment.planInterval);
    const priorPaymentStatus = payment.status;
    const priorPaymentTxId = payment.transactionId ?? null;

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

    // 6. Claim the payment row FIRST so PostgreSQL UNIQUE(transaction_id) blocks concurrent doubles
    if (isNewRenewalRow) {
      const { error: claimErr } = await client
        .from('payments')
        .insert(toPaymentDbPayload(payment))
        .select(PAYMENT_COLUMNS)
        .single();

      if (claimErr) {
        if (isUniqueViolation(claimErr)) {
          return {
            outcome: 'duplicate',
            payment: (await getPaymentByTransactionId(client, cleanTxId)) ?? payment,
            subscription: buildStatus(payment.uid, payment.email, previousSnapshot, nowMs),
          };
        }
        throw claimErr;
      }
    } else {
      const { data: claimedRows, error: claimErr } = await client
        .from('payments')
        .update({
          status: 'successful',
          transaction_id: cleanTxId,
          flw_ref: payment.flwRef ?? null,
          paid_amount: paidAmount,
          paid_currency: paidCurrency,
          period_start: payment.periodStart,
          period_end: payment.periodEnd,
          is_renewal: payment.isRenewal,
          verified_at: nowIso,
          failure_reason: null,
        })
        .eq('tx_ref', payment.txRef)
        .neq('status', 'successful')
        .select(PAYMENT_COLUMNS);

      if (claimErr) {
        if (isUniqueViolation(claimErr)) {
          return {
            outcome: 'duplicate',
            payment: (await getPaymentByTransactionId(client, cleanTxId)) ?? payment,
            subscription: buildStatus(payment.uid, payment.email, previousSnapshot, nowMs),
          };
        }
        throw claimErr;
      }
      if (!Array.isArray(claimedRows) || claimedRows.length === 0) {
        const latest = await getPaymentByRef(payment.txRef, { supabaseClient: client });
        return {
          outcome: 'duplicate',
          payment: latest ?? payment,
          subscription: buildStatus(payment.uid, payment.email, previousSnapshot, nowMs),
        };
      }
      payment = mapPaymentRow(claimedRows[0] as Record<string, any>);
    }

    // 7. Activate or extend paid subscription; revert payment claim if DB update fails so caller retries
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

    try {
      await saveDbRecord(client, payment.uid, userRecord);
    } catch (subErr) {
      // Best-effort rollback of the claimed receipt so retry can cleanly activate Premium
      if (isNewRenewalRow) {
        await client.from('payments').delete().eq('tx_ref', payment.txRef);
      } else {
        await client
          .from('payments')
          .update({
            status: priorPaymentStatus,
            transaction_id: priorPaymentTxId,
            verified_at: null,
          })
          .eq('tx_ref', payment.txRef);
      }
      throw subErr;
    }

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
  const client = requireBillingClient(options);
  const nowIso = new Date(options.nowMs ?? Date.now()).toISOString();

  return withUserLock('billing-ledger', async () => {
    let changed = false;

    if (input.txRef) {
      const payment = await getPaymentByRef(input.txRef, { supabaseClient: client });
      if (payment) {
        if (payment.status !== 'successful') {
          const { error: payErr } = await client
            .from('payments')
            .update({
              status: 'failed',
              transaction_id: input.transactionId || payment.transactionId || null,
              failure_reason: (input.reason || 'Payment failed or was declined.').slice(0, 240),
            })
            .eq('tx_ref', payment.txRef)
            .neq('status', 'successful');
          if (payErr && !isUniqueViolation(payErr)) throw payErr;
          changed = true;
        }

        const userRec = await fetchSubscriptionRow(client, payment.uid);
        if (userRec) {
          userRec.lastFailedAt = nowIso;
          if (userRec.plan === 'premium' && userRec.planSource === 'flutterwave') {
            userRec.subscriptionStatus = 'past_due';
          }
          await saveDbRecord(client, payment.uid, userRec);
          changed = true;
        }
        return { recorded: changed };
      }
    }

    if (input.customerEmail) {
      const cleanEmail = input.customerEmail.trim().toLowerCase();
      const { data: rows, error } = await client
        .from('subscriptions')
        .select(SUBSCRIPTION_COLUMNS)
        .eq('email', cleanEmail)
        .eq('plan_source', 'flutterwave');
      if (error) throw error;

      for (const raw of rows || []) {
        const uid = String((raw as Record<string, any>).user_id);
        const rec = mapSubscriptionRow(raw as Record<string, any>);
        rec.lastFailedAt = nowIso;
        if (rec.plan === 'premium') {
          rec.subscriptionStatus = 'past_due';
        }
        await saveDbRecord(client, uid, rec);
        changed = true;
      }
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
  const client = requireBillingClient(options);
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return withUserLock('billing-ledger', async () => {
    const record = await fetchSubscriptionRow(client, uid);
    if (!record) {
      return { found: false, flutterwaveSubscriptionId: null, subscription: null };
    }
    const providerSubId =
      record.flutterwaveSubscriptionId || options.flutterwaveSubscriptionId || null;

    if (record.plan === 'premium' && record.planSource === 'flutterwave') {
      record.cancelAtPeriodEnd = true;
      record.subscriptionStatus = 'cancelled';
      record.planUpdatedAt = nowIso;
      expireSubscriptionIfElapsed(record, nowMs);
      await saveDbRecord(client, uid, record);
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
  const client = requireBillingClient(options);
  if (subscriptionId) {
    const { data, error } = await client
      .from('subscriptions')
      .select('user_id')
      .eq('flutterwave_subscription_id', String(subscriptionId))
      .limit(1);
    if (error) throw error;
    if (Array.isArray(data) && data.length > 0) {
      return String((data[0] as { user_id: string }).user_id);
    }
  }
  if (email) {
    const cleanEmail = email.trim().toLowerCase();
    const { data, error } = await client
      .from('subscriptions')
      .select('user_id')
      .eq('email', cleanEmail)
      .limit(1);
    if (error) throw error;
    if (Array.isArray(data) && data.length > 0) {
      return String((data[0] as { user_id: string }).user_id);
    }
  }
  return null;
}

export async function getUserPaymentHistory(
  uid: string,
  options: StoreOptions = {}
): Promise<PaymentRecord[]> {
  const client = requireBillingClient(options);
  const { data, error } = await client
    .from('payments')
    .select(PAYMENT_COLUMNS)
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
    .limit(25);

  if (error) {
    throw error;
  }
  return (data || []).map((row) => mapPaymentRow(row as Record<string, any>));
}

export async function sweepExpiredSubscriptions(
  options: StoreOptions = {}
): Promise<{ expiredCount: number }> {
  const client = requireBillingClient(options);
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return withUserLock('billing-ledger', async () => {
    const { data, error } = await client
      .from('subscriptions')
      .select(SUBSCRIPTION_COLUMNS)
      .eq('plan', 'premium')
      .eq('plan_source', 'flutterwave')
      .lte('current_period_end', nowIso);

    if (error) throw error;
    let expiredCount = 0;

    for (const raw of data || []) {
      const uid = String((raw as Record<string, any>).user_id);
      const rec = mapSubscriptionRow(raw as Record<string, any>);
      if (expireSubscriptionIfElapsed(rec, nowMs)) {
        await saveDbRecord(client, uid, rec);
        expiredCount += 1;
      }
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
    planUpdatedAt?: string | null;
  }>
> {
  const client = requireBillingClient(options);
  const nowMs = options.nowMs ?? Date.now();
  const today = getTodayUtc(new Date(nowMs));

  const { data, error } = await client
    .from('subscriptions')
    .select(SUBSCRIPTION_COLUMNS)
    .order('updated_at', { ascending: false })
    .limit(500);

  if (error) throw error;

  return (data || []).map((raw) => {
    const uid = String((raw as Record<string, any>).user_id);
    const record = mapSubscriptionRow(raw as Record<string, any>);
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
  const cleanUid = targetUid.trim();
  if (!UUID_PATTERN.test(cleanUid)) {
    throw new Error('INVALID_UID');
  }
  const client = requireBillingClient(options);
  const nowMs = options.nowMs ?? Date.now();

  return withUserLock(cleanUid, async () => {
    const { record } = await getOrCreateDbRecord(client, cleanUid);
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
    await saveDbRecord(client, cleanUid, record);
    return {
      uid: cleanUid,
      plan: resolveEffectivePlan(record, record.email, nowMs).plan,
      email: record.email || '',
    };
  });
}
