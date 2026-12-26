import crypto from 'crypto';
import type { BillingInterval } from './fxService.ts';

const FLW_API_BASE = 'https://api.flutterwave.com/v3';

export interface FlutterwaveConfig {
  secretKey: string;
  secretHash: string;
  monthlyPlanId: string;
  yearlyPlanId: string;
}

export interface FlutterwaveConfigStatus {
  configured: boolean;
  mode: 'test';
  liveKeyBlocked: boolean;
  missing: string[];
  hasRecurringPlans: {
    monthly: boolean;
    yearly: boolean;
  };
}

export function readFlutterwaveConfig(env: NodeJS.ProcessEnv = process.env): FlutterwaveConfig {
  return {
    secretKey: (env.FLW_SECRET_KEY || '').trim(),
    secretHash: (env.FLW_SECRET_HASH || '').trim(),
    monthlyPlanId: (env.FLW_MONTHLY_PLAN_ID || '').trim(),
    yearlyPlanId: (env.FLW_YEARLY_PLAN_ID || '').trim(),
  };
}

/**
 * Strictly enforces Flutterwave TEST MODE only.
 * Any live secret key (e.g., FLWSECK-... without _TEST-) is rejected outright.
 */
export function isTestSecretKey(key: string): boolean {
  return /^FLWSECK_TEST-[A-Za-z0-9\-_]+$/.test(key.trim());
}

export function getFlutterwaveConfigStatus(
  env: NodeJS.ProcessEnv = process.env
): FlutterwaveConfigStatus {
  const cfg = readFlutterwaveConfig(env);
  const missing: string[] = [];
  const hasSecret = Boolean(cfg.secretKey);
  const isTestKey = isTestSecretKey(cfg.secretKey);
  const liveKeyBlocked = hasSecret && !isTestKey;

  if (!hasSecret || liveKeyBlocked) {
    missing.push('FLW_SECRET_KEY (test mode: starts with FLWSECK_TEST-)');
  }
  if (!cfg.secretHash) {
    missing.push('FLW_SECRET_HASH');
  }

  return {
    configured: isTestKey && Boolean(cfg.secretHash),
    mode: 'test',
    liveKeyBlocked,
    missing,
    hasRecurringPlans: {
      monthly: /^\d+$/.test(cfg.monthlyPlanId),
      yearly: /^\d+$/.test(cfg.yearlyPlanId),
    },
  };
}

/**
 * Constant-time comparison of Flutterwave's `verif-hash` webhook header
 * against the server's FLW_SECRET_HASH.
 */
export function verifyWebhookSignature(
  signatureHeader: string | string[] | undefined,
  expectedSecretHash: string
): boolean {
  if (!expectedSecretHash || typeof expectedSecretHash !== 'string') {
    return false;
  }
  const raw = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  if (!raw || typeof raw !== 'string') {
    return false;
  }
  const a = Buffer.from(raw, 'utf8');
  const b = Buffer.from(expectedSecretHash, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function isTrustedFlutterwaveUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'flutterwave.com' || host.endsWith('.flutterwave.com');
  } catch {
    return false;
  }
}

export interface HostedCheckoutInput {
  txRef: string;
  amount: number;
  currency: string;
  redirectUrl: string;
  customerEmail: string;
  customerName: string;
  interval: BillingInterval;
  uid: string;
  baseAmountUsd: number;
  fetchImpl?: typeof fetch;
  config?: FlutterwaveConfig;
}

export interface HostedCheckoutOutput {
  checkoutUrl: string;
  paymentPlanId?: string;
}

export async function initializeHostedCheckout(
  input: HostedCheckoutInput
): Promise<HostedCheckoutOutput> {
  const cfg = input.config ?? readFlutterwaveConfig();
  if (!isTestSecretKey(cfg.secretKey)) {
    throw new Error('FLW_TEST_KEY_REQUIRED');
  }

  // Attach recurring payment plan ID when configured for USD (or matching plan currency).
  // Flutterwave requires the transaction currency/amount to match the pre-created plan.
  const planIdCandidate =
    input.interval === 'yearly' ? cfg.yearlyPlanId : cfg.monthlyPlanId;
  const attachPlanId =
    input.currency === 'USD' && /^\d+$/.test(planIdCandidate) ? planIdCandidate : undefined;

  const body: Record<string, unknown> = {
    tx_ref: input.txRef,
    amount: input.amount,
    currency: input.currency,
    redirect_url: input.redirectUrl,
    customer: {
      email: input.customerEmail,
      name: input.customerName || 'Studygether Student',
    },
    meta: {
      uid: input.uid,
      plan_interval: input.interval,
      base_currency: 'USD',
      base_amount_usd: input.baseAmountUsd,
      app: 'studygether-ai',
      mode: 'test',
    },
    customizations: {
      title: 'Studygether AI',
      description:
        input.interval === 'yearly'
          ? 'Premium Yearly Plan ($39.99 USD/year · 100 AI requests/month)'
          : 'Premium Monthly Plan ($4.99 USD/month · 100 AI requests/month)',
    },
  };

  if (attachPlanId) {
    body.payment_plan = Number(attachPlanId);
  }

  const fetchFn = input.fetchImpl ?? fetch;
  const res = await fetchFn(`${FLW_API_BASE}/payments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const payload = (await res.json().catch(() => null)) as {
    status?: string;
    message?: string;
    data?: { link?: string };
  } | null;

  if (!res.ok || !payload || payload.status !== 'success' || !payload.data?.link) {
    throw new Error(payload?.message || `FLW_CHECKOUT_FAILED_${res.status}`);
  }

  if (!isTrustedFlutterwaveUrl(payload.data.link)) {
    throw new Error('FLW_UNTRUSTED_CHECKOUT_URL');
  }

  return {
    checkoutUrl: payload.data.link,
    paymentPlanId: attachPlanId,
  };
}

export interface VerifiedFlutterwaveTransaction {
  id: string;
  txRef: string;
  flwRef: string;
  status: string;
  amount: number;
  currency: string;
  customerEmail: string;
  paymentPlan?: number | null;
  subscriptionId?: string;
  meta?: Record<string, unknown>;
}

export async function verifyTransactionWithFlutterwave(
  transactionId: string,
  options: { fetchImpl?: typeof fetch; config?: FlutterwaveConfig } = {}
): Promise<VerifiedFlutterwaveTransaction> {
  const cleanId = String(transactionId || '').trim();
  if (!/^\d{1,30}$/.test(cleanId)) {
    throw new Error('INVALID_TRANSACTION_ID');
  }

  const cfg = options.config ?? readFlutterwaveConfig();
  if (!isTestSecretKey(cfg.secretKey)) {
    throw new Error('FLW_TEST_KEY_REQUIRED');
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const res = await fetchFn(`${FLW_API_BASE}/transactions/${cleanId}/verify`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      Accept: 'application/json',
    },
  });

  const payload = (await res.json().catch(() => null)) as {
    status?: string;
    message?: string;
    data?: {
      id?: number | string;
      tx_ref?: string;
      flw_ref?: string;
      status?: string;
      amount?: number | string;
      currency?: string;
      payment_plan?: number | null;
      customer?: { email?: string };
      meta?: Record<string, unknown>;
    };
  } | null;

  if (!res.ok || !payload || payload.status !== 'success' || !payload.data) {
    throw new Error(payload?.message || `FLW_VERIFY_FAILED_${res.status}`);
  }

  const d = payload.data;
  return {
    id: String(d.id ?? cleanId),
    txRef: String(d.tx_ref || ''),
    flwRef: String(d.flw_ref || ''),
    status: String(d.status || '').toLowerCase(),
    amount: Number(d.amount),
    currency: String(d.currency || '').toUpperCase(),
    customerEmail: String(d.customer?.email || '').trim().toLowerCase(),
    paymentPlan: typeof d.payment_plan === 'number' ? d.payment_plan : null,
    meta: d.meta && typeof d.meta === 'object' ? d.meta : undefined,
  };
}

export async function cancelFlutterwaveSubscription(
  subscriptionId: string,
  options: { fetchImpl?: typeof fetch; config?: FlutterwaveConfig } = {}
): Promise<{ ok: boolean; status: string }> {
  const cleanId = String(subscriptionId || '').trim();
  if (!/^\d{1,30}$/.test(cleanId)) {
    throw new Error('INVALID_SUBSCRIPTION_ID');
  }

  const cfg = options.config ?? readFlutterwaveConfig();
  if (!isTestSecretKey(cfg.secretKey)) {
    throw new Error('FLW_TEST_KEY_REQUIRED');
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const res = await fetchFn(`${FLW_API_BASE}/subscriptions/${cleanId}/cancel`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      'Content-Type': 'application/json',
    },
  });

  const payload = (await res.json().catch(() => null)) as {
    status?: string;
    message?: string;
    data?: { status?: string };
  } | null;

  if (!res.ok || !payload || payload.status !== 'success') {
    throw new Error(payload?.message || `FLW_CANCEL_FAILED_${res.status}`);
  }

  return {
    ok: true,
    status: String(payload.data?.status || 'cancelled').toLowerCase(),
  };
}
