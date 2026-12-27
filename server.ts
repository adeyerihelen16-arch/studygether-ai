import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  applyPaymentFailure,
  applySubscriptionCancellation,
  applyVerifiedPaymentSuccess,
  checkAndReserveQuota,
  createPendingPayment,
  findUidByEmailOrSubscriptionId,
  FREE_LIFETIME_LIMIT,
  getPaymentByRef,
  getSubscriptionStatus,
  getUserPaymentHistory,
  isAdminEmail,
  isBillingStorageError,
  listTrackedSubscriptions,
  PLAN_CONFIGS,
  PREMIUM_MONTHLY_LIMIT,
  refundQuota,
  setUserPlanByAdmin,
  sweepExpiredSubscriptions,
  verifyBearerToken,
  type PlanTier,
  type SubscriptionStatusPayload,
} from './server/subscriptionStore.ts';
import {
  buildPricingCatalog,
  computeAuthoritativePrice,
  PREMIUM_MONTHLY_USD,
  PREMIUM_YEARLY_USD,
  type BillingInterval,
} from './server/fxService.ts';
import {
  cancelFlutterwaveSubscription,
  getFlutterwaveConfigStatus,
  initializeHostedCheckout,
  readFlutterwaveConfig,
  verifyTransactionWithFlutterwave,
  verifyWebhookSignature,
} from './server/flutterwaveService.ts';
import {
  getRetentionServiceStatus,
  purgeExpiredUserDocuments,
  RETENTION_DAYS,
  RETENTION_MS,
  startRetentionScheduler,
} from './server/retentionService.ts';
import {
  getSupabaseConfigStatus,
  readSupabaseBackendConfig,
} from './server/supabaseAdmin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Shared Gemini client initialized strictly on the server
const apiKey = process.env.GEMINI_API_KEY;
const ai = apiKey
  ? new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

interface AuthenticatedRequest extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
  };
}

const app = express();
app.set('trust proxy', 1);

const DEFAULT_CLOUDFLARE_URL =
  'https://studygether-ai1.httpsgithubcomadeyerihelen16-archstudygether-ai.workers.dev';

function parseOriginCandidate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'MY_APP_URL') return '';
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^localhost(:|\/|$)|^127\.0\.0\.1(:|\/|$)/i.test(trimmed)
    ? `http://${trimmed}`
    : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return parsed.origin;
    }
  } catch {
    return '';
  }
  return '';
}

function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const rawList = [
    DEFAULT_CLOUDFLARE_URL,
    process.env.ALLOWED_ORIGINS || '',
    process.env.SITE_URL || '',
    process.env.VITE_SITE_URL || '',
    process.env.CLOUDFLARE_PAGES_URL || '',
    process.env.APP_URL || '',
  ];
  for (const item of rawList) {
    for (const part of item.split(',')) {
      const origin = parseOriginCandidate(part);
      if (origin) origins.add(origin);
    }
  }
  return origins;
}

const allowedOrigins = buildAllowedOrigins();
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') {
    return origin && allowedOrigins.has(origin) ? res.sendStatus(204) : res.sendStatus(403);
  }
  return next();
});

app.use(express.json({ limit: '6mb' }));

// Per-IP/account short-window burst guard (25 requests / minute)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimitAi(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const key = req.authUser?.uid || req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  if (entry.count >= 25) {
    return res.status(429).json({
      error: 'Too many study requests. Please wait a moment and try again.',
    });
  }
  entry.count += 1;
  return next();
}

// Verify Supabase Auth JWT access token server-side (zero client trust)
async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const decoded = await verifyBearerToken(req.headers.authorization);
    req.authUser = {
      uid: decoded.uid,
      email: (decoded.email || '').trim().toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
    };
    return next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'AUTH_MISSING') {
      return res.status(401).json({
        error: 'Please sign in to use Studygether AI features.',
        code: 'AUTH_REQUIRED',
      });
    }
    return res.status(401).json({
      error: 'Your sign-in session expired or is invalid. Please sign in again.',
      code: 'AUTH_INVALID',
    });
  }
}

function requireVerifiedEmail(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.authUser?.emailVerified) {
    return res.status(403).json({
      error: 'Please verify your email address before using AI study features.',
      code: 'EMAIL_NOT_VERIFIED',
    });
  }
  return next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.authUser?.emailVerified || !isAdminEmail(req.authUser?.email)) {
    return res.status(403).json({
      error: 'Administrator access is required for this action.',
      code: 'ADMIN_REQUIRED',
    });
  }
  return next();
}

function ensureAi(res: Response): GoogleGenAI | null {
  if (!ai) {
    res.status(503).json({
      error:
        'AI service is not configured yet. Add a GEMINI_API_KEY in Settings > Secrets to enable AI study features.',
    });
    return null;
  }
  return ai;
}

function cleanStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function extractAiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|API key not valid/i.test(msg)) {
    return {
      status: 401,
      message: 'Invalid Gemini API key. Please check your key in Settings > Secrets.',
    };
  }
  if (/PERMISSION_DENIED|403/i.test(msg)) {
    return {
      status: 403,
      message: 'Gemini API access denied. Please verify your API key permissions in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(msg)) {
    return {
      status: 429,
      message: 'AI usage limit reached right now. Please try again shortly.',
    };
  }
  return {
    status: 502,
    message: 'Could not generate a response from the AI service right now. Please try again.',
  };
}

function safeParseJson<T>(raw: string | undefined, fallbackError: string): T {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    throw new Error(fallbackError);
  }
  return JSON.parse(trimmed) as T;
}

function sendQuotaLimitReached(res: Response, status: SubscriptionStatusPayload) {
  const isFree = status.plan === 'free';
  return res.status(429).json({
    error: isFree
      ? `You have used all ${FREE_LIFETIME_LIMIT} of your free lifetime AI requests. Upgrade to Premium ($4.99/month or $39.99/year USD) to restore access with ${PREMIUM_MONTHLY_LIMIT} AI requests per billing month.`
      : `You have reached this billing month's Premium allowance of ${status.limit} AI requests. Your allowance resets automatically on ${
          status.billingPeriodEnd
            ? new Date(status.billingPeriodEnd).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })
            : 'your next billing date'
        }.`,
    code: isFree ? 'FREE_LIMIT_REACHED' : 'MONTHLY_LIMIT_REACHED',
    requiredPlan: isFree ? 'premium' : undefined,
    usage: status,
  });
}

function sendPremiumFeatureRequired(res: Response, featureMessage: string, status: SubscriptionStatusPayload) {
  return res.status(403).json({
    error: featureMessage,
    code: 'PREMIUM_FEATURE',
    requiredPlan: 'premium',
    usage: status,
  });
}

function sendBillingStorageUnavailable(res: Response) {
  return res.status(503).json({
    error:
      'Persistent billing storage is not configured yet. Add SUPABASE_SERVICE_ROLE_KEY on the backend server.',
    code: 'BILLING_STORAGE_NOT_CONFIGURED',
  });
}

function resolveRedirectOrigin(req: Request): string {
  const candidates = [
    process.env.SITE_URL,
    process.env.CLOUDFLARE_PAGES_URL,
    process.env.VITE_SITE_URL,
    process.env.APP_URL,
  ];
  for (const raw of candidates) {
    const origin = parseOriginCandidate(raw || '');
    if (origin) return origin;
  }
  const reqOrigin = req.headers.origin;
  if (typeof reqOrigin === 'string' && allowedOrigins.has(reqOrigin)) {
    return reqOrigin;
  }
  const host = (req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`)
    .split(',')[0]
    .trim();
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http')
    .split(',')[0]
    .trim();
  const safeProto = proto === 'https' ? 'https' : 'http';
  return `${safeProto}://${host}`;
}

// Public runtime configuration for frontend (strictly non-secret values only)
app.get('/api/config', (_req: Request, res: Response) => {
  const sb = readSupabaseBackendConfig();
  return res.json({
    supabaseUrl: sb.url,
    supabaseAnonKey: sb.anonKey,
    siteUrl: sb.siteUrl,
  });
});

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  const flw = getFlutterwaveConfigStatus();
  const supabase = getSupabaseConfigStatus();
  res.json({
    ok: true,
    aiConfigured: Boolean(ai),
    retentionDays: RETENTION_DAYS,
    retentionMs: RETENTION_MS,
    supabase,
    billing: {
      provider: 'flutterwave',
      mode: 'test',
      baseCurrency: 'USD',
      monthlyUsd: PREMIUM_MONTHLY_USD,
      yearlyUsd: PREMIUM_YEARLY_USD,
      freeLifetimeLimit: FREE_LIFETIME_LIMIT,
      premiumMonthlyLimit: PREMIUM_MONTHLY_LIMIT,
      flutterwaveConfigured: flw.configured,
      missingConfig: flw.missing,
      storageConfigured: supabase.hasServiceRole,
      storageMissing: supabase.hasServiceRole ? [] : ['SUPABASE_SERVICE_ROLE_KEY'],
    },
    plans: {
      free: {
        allowanceType: PLAN_CONFIGS.free.allowanceType,
        limit: PLAN_CONFIGS.free.limit,
        features: PLAN_CONFIGS.free.features,
      },
      premium: {
        allowanceType: PLAN_CONFIGS.premium.allowanceType,
        limit: PLAN_CONFIGS.premium.limit,
        features: PLAN_CONFIGS.premium.features,
      },
    },
  });
});

// Public worldwide pricing catalog with live USD exchange-rate quotes
app.get('/api/pricing', async (req: Request, res: Response) => {
  const requestedCurrency = cleanStr(req.query.currency, 8) || 'USD';
  try {
    const catalog = await buildPricingCatalog(requestedCurrency, {
      freeLifetimeLimit: FREE_LIFETIME_LIMIT,
      premiumMonthlyLimit: PREMIUM_MONTHLY_LIMIT,
    });
    const flwStatus = getFlutterwaveConfigStatus();
    return res.json({
      ...catalog,
      flutterwave: flwStatus,
    });
  } catch (err) {
    console.error('Pricing catalog error:', err);
    return res.status(500).json({ error: 'Could not load current pricing right now.' });
  }
});

// Initialize Flutterwave test-mode hosted checkout (server-authoritative amount & currency)
app.post(
  '/api/billing/flutterwave/checkout',
  requireAuth,
  requireVerifiedEmail,
  async (req: AuthenticatedRequest, res: Response) => {
    const flwStatus = getFlutterwaveConfigStatus();
    if (!flwStatus.configured) {
      return res.status(503).json({
        error: flwStatus.liveKeyBlocked
          ? 'Live Flutterwave keys are blocked. Studygether AI is configured for Flutterwave test mode only (key must start with FLWSECK_TEST-).'
          : `Flutterwave test checkout is not configured yet. Missing backend secrets: ${flwStatus.missing.join(', ')}.`,
        code: 'FLW_NOT_CONFIGURED',
        missing: flwStatus.missing,
      });
    }

    const intervalRaw = cleanStr(req.body?.interval, 16);
    if (intervalRaw !== 'monthly' && intervalRaw !== 'yearly') {
      return res.status(400).json({ error: 'Choose either monthly or yearly billing.' });
    }
    const interval: BillingInterval = intervalRaw;
    const requestedCurrency = cleanStr(req.body?.currency, 8).toUpperCase() || 'USD';

    try {
      const priceRes = await computeAuthoritativePrice(interval, requestedCurrency);
      const { quote } = priceRes;
      const uid = req.authUser!.uid;
      const email = req.authUser!.email;
      const customerName = cleanStr(req.body?.name, 80) || email.split('@')[0] || 'Student';

      const shortUid = uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'student';
      const txRef = `sg_${shortUid}_${interval}_${crypto.randomUUID()}`;
      const redirectOrigin = resolveRedirectOrigin(req);
      const redirectUrl = `${redirectOrigin}/?payment=flutterwave`;

      const checkout = await initializeHostedCheckout({
        txRef,
        amount: quote.amount,
        currency: quote.currency,
        redirectUrl,
        customerEmail: email,
        customerName,
        interval,
        uid,
        baseAmountUsd: quote.baseAmountUsd,
      });

      await createPendingPayment({
        txRef,
        uid,
        email,
        planInterval: interval,
        expectedCurrency: quote.currency,
        expectedAmount: quote.amount,
        exchangeRate: quote.exchangeRate,
        paymentPlanId: checkout.paymentPlanId,
      });

      return res.json({
        txRef,
        checkoutUrl: checkout.checkoutUrl,
        amount: quote.amount,
        currency: quote.currency,
        baseAmountUsd: quote.baseAmountUsd,
        baseCurrency: 'USD',
        interval,
        mode: 'test',
        recurringPlanAttached: Boolean(checkout.paymentPlanId),
      });
    } catch (err) {
      if (isBillingStorageError(err)) {
        return sendBillingStorageUnavailable(res);
      }
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'FLW_TEST_KEY_REQUIRED') {
        return res.status(503).json({
          error: 'Only Flutterwave test-mode keys (FLWSECK_TEST-...) are allowed.',
          code: 'FLW_NOT_CONFIGURED',
        });
      }
      console.error('Flutterwave checkout init error:', err);
      return res.status(502).json({
        error: 'Could not start Flutterwave test checkout right now. Please try again.',
      });
    }
  }
);

// Verify a returned Flutterwave checkout strictly server-to-server
app.get(
  '/api/billing/flutterwave/verify',
  requireAuth,
  requireVerifiedEmail,
  async (req: AuthenticatedRequest, res: Response) => {
    const flwStatus = getFlutterwaveConfigStatus();
    if (!flwStatus.configured) {
      return res.status(503).json({
        error: `Flutterwave test verification is not configured yet. Missing: ${flwStatus.missing.join(', ')}.`,
        code: 'FLW_NOT_CONFIGURED',
      });
    }

    const txRef = cleanStr(req.query.tx_ref, 128);
    const transactionId = cleanStr(req.query.transaction_id, 30);

    if (!txRef || !/^\d{1,30}$/.test(transactionId)) {
      return res.status(400).json({ error: 'Valid tx_ref and transaction_id are required.' });
    }

    let pending;
    try {
      pending = await getPaymentByRef(txRef);
    } catch (err) {
      if (isBillingStorageError(err)) {
        return sendBillingStorageUnavailable(res);
      }
      console.error('Flutterwave pending payment lookup error:', err);
      return res.status(500).json({ error: 'Could not look up payment reference right now.' });
    }
    if (!pending || pending.uid !== req.authUser!.uid) {
      return res.status(404).json({ error: 'Payment reference not found for your account.' });
    }

    try {
      const verified = await verifyTransactionWithFlutterwave(transactionId);
      if (verified.txRef !== txRef) {
        await applyPaymentFailure({
          txRef,
          transactionId,
          reason: 'Transaction reference mismatch during verification.',
        });
        return res.status(400).json({ error: 'Transaction reference did not match this checkout.' });
      }

      if (verified.status !== 'successful') {
        await applyPaymentFailure({
          txRef,
          transactionId: verified.id,
          reason: `Payment status returned: ${verified.status || 'incomplete'}.`,
        });
        return res.status(400).json({
          error: `Payment was not successful (status: ${verified.status || 'failed'}).`,
          code: 'PAYMENT_NOT_SUCCESSFUL',
        });
      }

      const result = await applyVerifiedPaymentSuccess({
        transactionId: verified.id,
        txRef: verified.txRef,
        flwRef: verified.flwRef,
        status: verified.status,
        amount: verified.amount,
        currency: verified.currency,
        customerEmail: verified.customerEmail,
        paymentPlanId: verified.paymentPlan ? String(verified.paymentPlan) : undefined,
        metaUid: typeof verified.meta?.uid === 'string' ? verified.meta.uid : undefined,
        metaInterval:
          verified.meta?.plan_interval === 'yearly' || verified.meta?.plan_interval === 'monthly'
            ? verified.meta.plan_interval
            : undefined,
      });

      if (result.outcome === 'rejected') {
        return res.status(400).json({
          error: result.reason || 'Payment could not be verified.',
          code: 'PAYMENT_VERIFICATION_REJECTED',
        });
      }

      return res.json({
        ok: true,
        outcome: result.outcome,
        subscription: result.subscription,
        payment: result.payment,
      });
    } catch (err) {
      if (isBillingStorageError(err)) {
        return sendBillingStorageUnavailable(res);
      }
      console.error('Flutterwave verify error:', err);
      return res.status(502).json({
        error: 'Could not verify payment with Flutterwave right now. Please try again.',
      });
    }
  }
);

// Cancel the authenticated student's active Premium subscription (access continues until period end)
app.post(
  '/api/billing/flutterwave/cancel',
  requireAuth,
  requireVerifiedEmail,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const cancelResult = await applySubscriptionCancellation(req.authUser!.uid, {
        email: req.authUser!.email,
      });
      if (!cancelResult.found) {
        return res.status(404).json({ error: 'No subscription found for your account.' });
      }

      const flwStatus = getFlutterwaveConfigStatus();
      if (cancelResult.flutterwaveSubscriptionId && flwStatus.configured) {
        await cancelFlutterwaveSubscription(cancelResult.flutterwaveSubscriptionId).catch((err) => {
          console.error('Flutterwave remote cancel warning:', err);
        });
      }

      return res.json({
        ok: true,
        subscription: cancelResult.subscription,
      });
    } catch (err) {
      if (isBillingStorageError(err)) {
        return sendBillingStorageUnavailable(res);
      }
      console.error('Cancel subscription error:', err);
      return res.status(500).json({ error: 'Could not cancel subscription right now.' });
    }
  }
);

// Authenticated student's own payment history
app.get('/api/billing/history', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const payments = await getUserPaymentHistory(req.authUser!.uid);
    return res.json({ payments });
  } catch (err) {
    if (isBillingStorageError(err)) {
      return sendBillingStorageUnavailable(res);
    }
    console.error('Billing history error:', err);
    return res.status(500).json({ error: 'Could not load payment history right now.' });
  }
});

// Flutterwave webhook handler with strict constant-time signature verification & re-verification
app.post('/api/webhooks/flutterwave', async (req: Request, res: Response) => {
  const flwCfg = readFlutterwaveConfig();
  if (!flwCfg.secretHash) {
    return res.status(503).json({ error: 'Webhook signature verification is not configured.' });
  }
  const signature = req.headers['verif-hash'];
  if (!verifyWebhookSignature(signature, flwCfg.secretHash)) {
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }

  const eventName = cleanStr(req.body?.event, 80).toLowerCase();
  const data = req.body?.data;
  if (!data || typeof data !== 'object') {
    return res.status(400).json({ error: 'Invalid webhook payload.' });
  }

  try {
    if (eventName === 'charge.completed') {
      const txId = cleanStr(String(data.id ?? ''), 30);
      const txRef = cleanStr(data.tx_ref, 128);
      const rawStatus = cleanStr(data.status, 30).toLowerCase();
      const customerEmail = cleanStr(data.customer?.email, 160).toLowerCase();

      if (rawStatus !== 'successful') {
        await applyPaymentFailure({
          txRef: txRef || undefined,
          transactionId: txId || undefined,
          customerEmail: customerEmail || undefined,
          reason: cleanStr(data.processor_response, 200) || `Webhook status: ${rawStatus || 'failed'}`,
        });
        return res.status(200).json({ ok: true, handled: 'payment_failed' });
      }

      if (!/^\d{1,30}$/.test(txId)) {
        return res.status(400).json({ error: 'Missing numeric transaction id.' });
      }

      const flwStatus = getFlutterwaveConfigStatus();
      if (!flwStatus.configured) {
        return res.status(503).json({ error: 'Flutterwave test key not configured.' });
      }

      // Always re-verify the transaction directly with Flutterwave before granting Premium
      const verified = await verifyTransactionWithFlutterwave(txId);
      const result = await applyVerifiedPaymentSuccess({
        transactionId: verified.id,
        txRef: verified.txRef,
        flwRef: verified.flwRef,
        status: verified.status,
        amount: verified.amount,
        currency: verified.currency,
        customerEmail: verified.customerEmail || customerEmail,
        paymentPlanId: verified.paymentPlan ? String(verified.paymentPlan) : undefined,
        subscriptionId:
          data.subscription_id !== undefined ? cleanStr(String(data.subscription_id), 30) : undefined,
        metaUid: typeof verified.meta?.uid === 'string' ? verified.meta.uid : undefined,
        metaInterval:
          verified.meta?.plan_interval === 'yearly' || verified.meta?.plan_interval === 'monthly'
            ? verified.meta.plan_interval
            : undefined,
      });

      return res.status(200).json({ ok: true, outcome: result.outcome });
    }

    if (eventName === 'subscription.cancelled') {
      const subId = cleanStr(String(data.id ?? data.subscription_id ?? ''), 30);
      const customerEmail = cleanStr(data.customer?.email, 160).toLowerCase();
      const matchedUid = await findUidByEmailOrSubscriptionId(customerEmail, subId);
      if (matchedUid) {
        await applySubscriptionCancellation(matchedUid, {
          email: customerEmail,
          flutterwaveSubscriptionId: subId || undefined,
        });
      }
      return res.status(200).json({ ok: true, handled: 'subscription_cancelled' });
    }

    return res.status(200).json({ ok: true, ignored: eventName || 'unknown' });
  } catch (err) {
    if (isBillingStorageError(err)) {
      return sendBillingStorageUnavailable(res);
    }
    console.error('Flutterwave webhook error:', err);
    return res.status(500).json({ error: 'Could not process webhook event.' });
  }
});

// 5-day saved study content retention policy & status (per authenticated user)
app.get('/api/retention/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const status = await getRetentionServiceStatus(req.authUser!.uid);
    return res.json(status);
  } catch (err) {
    console.error('Retention status error:', err);
    return res.status(500).json({ error: 'Could not load retention policy status right now.' });
  }
});

// Backend-enforced purge of expired study material documents for the signed-in student only
app.post(
  '/api/retention/purge-expired',
  requireAuth,
  requireVerifiedEmail,
  async (req: AuthenticatedRequest, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const rawToken = match?.[1]?.trim() || '';
    if (!rawToken) {
      return res.status(401).json({
        error: 'Please sign in to verify your saved content.',
        code: 'AUTH_REQUIRED',
      });
    }
    try {
      const result = await purgeExpiredUserDocuments(req.authUser!.uid, rawToken);
      return res.json(result);
    } catch (err) {
      console.error('Retention purge error:', err);
      return res.status(500).json({ error: 'Could not run retention cleanup right now.' });
    }
  }
);

// Authenticated subscription & daily quota status
app.get('/api/subscription/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const status = await getSubscriptionStatus(req.authUser!.uid, req.authUser!.email);
    return res.json(status);
  } catch (err) {
    if (isBillingStorageError(err)) {
      return sendBillingStorageUnavailable(res);
    }
    console.error('Subscription status error:', err);
    return res.status(500).json({ error: 'Could not load subscription status right now.' });
  }
});

// Admin-only plan management endpoints (payment processing not added yet)
app.get(
  '/api/admin/subscriptions',
  requireAuth,
  requireAdmin,
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const users = await listTrackedSubscriptions();
      return res.json({ users });
    } catch (err) {
      if (isBillingStorageError(err)) {
        return sendBillingStorageUnavailable(res);
      }
      console.error('Admin list subscriptions error:', err);
      return res.status(500).json({ error: 'Could not load subscriptions.' });
    }
  }
);

app.post(
  '/api/admin/set-plan',
  requireAuth,
  requireAdmin,
  async (req: AuthenticatedRequest, res: Response) => {
    const targetUid = cleanStr(req.body?.uid, 128);
    const planRaw = cleanStr(req.body?.plan, 20);
    if (!targetUid || (planRaw !== 'free' && planRaw !== 'premium')) {
      return res.status(400).json({ error: 'Provide a valid student uid and plan (free or premium).' });
    }
    try {
      const updated = await setUserPlanByAdmin(
        targetUid,
        planRaw as PlanTier,
        req.authUser!.email
      );
      return res.json(updated);
    } catch (err) {
      if (isBillingStorageError(err)) {
        return sendBillingStorageUnavailable(res);
      }
      if (err instanceof Error && err.message === 'INVALID_UID') {
        return res.status(400).json({ error: 'Invalid student account ID format.' });
      }
      console.error('Admin set plan error:', err);
      return res.status(500).json({ error: 'Could not update student plan.' });
    }
  }
);

// 1. AI Homework Helper (supports optional uploaded photo on Premium)
app.post(
  '/api/ai/homework',
  requireAuth,
  requireVerifiedEmail,
  rateLimitAi,
  async (req: AuthenticatedRequest, res: Response) => {
    const client = ensureAi(res);
    if (!client) return;

    const question = cleanStr(req.body?.question, 2500);
    const subject = cleanStr(req.body?.subject, 60) || 'General';
    const level = cleanStr(req.body?.level, 40) || 'High School';
    const modeRaw = cleanStr(req.body?.mode, 30);
    const mode =
      modeRaw === 'Hint first' || modeRaw === 'Concept check' ? modeRaw : 'Step-by-step';
    const imageBase64 = cleanStr(req.body?.imageBase64, 5_000_000);
    const imageMimeType = cleanStr(req.body?.imageMimeType, 60);

    if (!question && !imageBase64) {
      return res.status(400).json({ error: 'Please enter a homework question or attach an image.' });
    }

    const { uid, email } = req.authUser!;
    const currentStatus = await getSubscriptionStatus(uid, email);

    const allowedMimes = ['image/png', 'image/jpeg', 'image/webp', 'image/heic'];
    const hasImage = Boolean(imageBase64 && allowedMimes.includes(imageMimeType));

    if (hasImage && !currentStatus.features.homeworkPhoto) {
      return sendPremiumFeatureRequired(
        res,
        'Photo homework analysis is a Premium feature. Remove the attached image to use your Free question, or upgrade to Premium.',
        currentStatus
      );
    }

    if (mode === 'Concept check' && !currentStatus.features.conceptCheckMode) {
      return sendPremiumFeatureRequired(
        res,
        'Concept check deep-dive mode is a Premium feature. Switch to Step-by-step or Hint first, or upgrade to Premium.',
        currentStatus
      );
    }

    const reservation = await checkAndReserveQuota(uid, email);
    if (!reservation.allowed) {
      return sendQuotaLimitReached(res, reservation.status);
    }

    const modeGuidance =
      mode === 'Hint first'
        ? 'Do NOT give away the full final numeric answer immediately in the summary. Lead with clear hints that help the student think it through, then explain the method calmly and place a gentle check question in finalAnswer.'
        : mode === 'Concept check'
        ? 'Focus deeply on the underlying concept, why the formula or rule works, and common mistakes students make.'
        : 'Break down the solution clearly step-by-step so a student can follow every line and learn how to solve similar problems independently.';

    const promptText = `Subject: ${subject}\nLevel: ${level}\nMode: ${mode}\nQuestion:\n${
      question || 'Please examine the attached homework problem image and guide the student through solving it.'
    }`;

    const inputPayload = hasImage
      ? [
          { type: 'image' as const, mime_type: imageMimeType, data: imageBase64 },
          { type: 'text' as const, text: promptText },
        ]
      : promptText;

    try {
      const interaction = await client.interactions.create({
        model: 'gemini-helium',
        system_instruction: `You are Studygether AI, a supportive, rigorous academic tutor helping students worldwide. ${modeGuidance} Write cleanly in Markdown inside the solution field. Keep tone encouraging, clear, and concise. Never fabricate facts.`,
        input: inputPayload,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: 'Short 1-2 sentence overview of the problem approach.' },
              steps: {
                type: 'array',
                items: { type: 'string' },
                description: '3 to 8 concise ordered steps explaining how to solve it.',
              },
              solution: {
                type: 'string',
                description: 'Detailed well-formatted Markdown explanation with clear formatting, formulas, and reasoning.',
              },
              finalAnswer: {
                type: 'string',
                description: 'Concise final answer (or guiding question if Hint first mode).',
              },
              studyTip: {
                type: 'string',
                description: 'One memorable study tip or common pitfall to avoid.',
              },
            },
            required: ['summary', 'steps', 'solution', 'finalAnswer', 'studyTip'],
          },
        },
      });

      const parsed = safeParseJson<{
        summary: string;
        steps: string[];
        solution: string;
        finalAnswer: string;
        studyTip: string;
      }>(interaction.output_text, 'Empty AI homework response');

      return res.json({
        summary: cleanStr(parsed.summary, 1200),
        steps: Array.isArray(parsed.steps)
          ? parsed.steps.slice(0, 15).map((s) => cleanStr(s, 600)).filter(Boolean)
          : [],
        solution: cleanStr(parsed.solution, 12000),
        finalAnswer: cleanStr(parsed.finalAnswer, 1000),
        studyTip: cleanStr(parsed.studyTip, 600),
        mode,
        subject,
        level,
        usage: reservation.status,
      });
    } catch (err) {
      await refundQuota(uid, email, reservation.reservation);
      console.error('Homework AI error:', err);
      const { status, message } = extractAiError(err);
      return res.status(status).json({ error: message });
    }
  }
);

// 2. Study Notes Generator
app.post(
  '/api/ai/notes',
  requireAuth,
  requireVerifiedEmail,
  rateLimitAi,
  async (req: AuthenticatedRequest, res: Response) => {
    const client = ensureAi(res);
    if (!client) return;

    const topic = cleanStr(req.body?.topic, 200);
    const subject = cleanStr(req.body?.subject, 60) || 'General';
    const level = cleanStr(req.body?.level, 40) || 'University';
    const sourceText = cleanStr(req.body?.sourceText, 12000);

    if (!topic && !sourceText) {
      return res.status(400).json({ error: 'Enter a topic or paste your study material to generate notes.' });
    }

    const { uid, email } = req.authUser!;
    const reservation = await checkAndReserveQuota(uid, email);
    if (!reservation.allowed) {
      return sendQuotaLimitReached(res, reservation.status);
    }

    try {
      const interaction = await client.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are Studygether AI, an expert academic note-taker. Transform topics or raw lecture material into crystal-clear, exam-ready structured study notes in Markdown. Use headings, bullet lists, comparisons, and concrete examples. Keep prose scannable and accurate.',
        input: `Subject: ${subject}\nLevel: ${level}\nTopic: ${topic || 'Synthesize the source text'}\n${
          sourceText ? `\nSource Material:\n${sourceText}` : ''
        }`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              summary: { type: 'string', description: 'Crisp 2-3 sentence executive summary.' },
              keyPoints: {
                type: 'array',
                items: { type: 'string' },
                description: '5 to 8 concise high-yield bullet takeaways.',
              },
              content: {
                type: 'string',
                description: 'Complete structured study notes formatted in clean Markdown with headings, examples, and a Key Terms section.',
              },
            },
            required: ['title', 'summary', 'keyPoints', 'content'],
          },
        },
      });

      const parsed = safeParseJson<{
        title: string;
        summary: string;
        keyPoints: string[];
        content: string;
      }>(interaction.output_text, 'Empty AI notes response');

      return res.json({
        title: cleanStr(parsed.title, 140) || topic || 'Study Notes',
        summary: cleanStr(parsed.summary, 1200),
        keyPoints: Array.isArray(parsed.keyPoints)
          ? parsed.keyPoints.slice(0, 12).map((p) => cleanStr(p, 350)).filter(Boolean)
          : [],
        content: cleanStr(parsed.content, 16000),
        subject,
        level,
        usage: reservation.status,
      });
    } catch (err) {
      await refundQuota(uid, email, reservation.reservation);
      console.error('Notes AI error:', err);
      const { status, message } = extractAiError(err);
      return res.status(status).json({ error: message });
    }
  }
);

// 3. Quiz Generator
app.post(
  '/api/ai/quiz',
  requireAuth,
  requireVerifiedEmail,
  rateLimitAi,
  async (req: AuthenticatedRequest, res: Response) => {
    const client = ensureAi(res);
    if (!client) return;

    const topic = cleanStr(req.body?.topic, 200);
    const subject = cleanStr(req.body?.subject, 60) || 'General';
    const diffRaw = cleanStr(req.body?.difficulty, 20);
    const difficulty = diffRaw === 'Easy' || diffRaw === 'Hard' ? diffRaw : 'Medium';
    const countRaw = Number(req.body?.count);
    const requestedCount = Number.isFinite(countRaw) ? Math.min(12, Math.max(3, Math.round(countRaw))) : 5;
    const sourceText = cleanStr(req.body?.sourceText, 12000);

    if (!topic && !sourceText) {
      return res.status(400).json({ error: 'Enter a topic or paste notes to generate a quiz.' });
    }

    const { uid, email } = req.authUser!;
    const currentStatus = await getSubscriptionStatus(uid, email);

    if (difficulty === 'Hard' && !currentStatus.features.hardQuizzes) {
      return sendPremiumFeatureRequired(
        res,
        'Hard difficulty quizzes are a Premium feature. Choose Easy or Medium on the Free plan, or upgrade to Premium.',
        currentStatus
      );
    }

    if (requestedCount > currentStatus.features.maxQuizQuestions) {
      return sendPremiumFeatureRequired(
        res,
        `Quizzes with more than ${currentStatus.features.maxQuizQuestions} questions require Premium. Select 5 questions on Free, or upgrade for up to 12.`,
        currentStatus
      );
    }

    const reservation = await checkAndReserveQuota(uid, email);
    if (!reservation.allowed) {
      return sendQuotaLimitReached(res, reservation.status);
    }

    try {
      const interaction = await client.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are Studygether AI, an assessment designer. Create accurate, unambiguous multiple-choice questions with exactly 4 distinct options per question and a clear explanation for why the correct answer is right. Avoid trick wording.',
        input: `Create a ${requestedCount}-question ${difficulty} quiz.\nSubject: ${subject}\nTopic: ${
          topic || 'Based on provided notes'
        }\n${sourceText ? `\nSource Notes:\n${sourceText}` : ''}`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    question: { type: 'string' },
                    options: {
                      type: 'array',
                      items: { type: 'string' },
                      description: 'Exactly 4 concise answer choices.',
                    },
                    correctIndex: {
                      type: 'integer',
                      description: 'Zero-based index (0, 1, 2, or 3) of the correct option.',
                    },
                    explanation: { type: 'string' },
                  },
                  required: ['question', 'options', 'correctIndex', 'explanation'],
                },
              },
            },
            required: ['title', 'questions'],
          },
        },
      });

      const parsed = safeParseJson<{
        title: string;
        questions: {
          question: string;
          options: string[];
          correctIndex: number;
          explanation: string;
        }[];
      }>(interaction.output_text, 'Empty AI quiz response');

      const questions = (Array.isArray(parsed.questions) ? parsed.questions : [])
        .slice(0, currentStatus.features.maxQuizQuestions)
        .map((q) => {
          const opts = Array.isArray(q.options)
            ? q.options.slice(0, 4).map((o) => cleanStr(o, 250))
            : [];
          while (opts.length < 4) opts.push('None of the above');
          const idx =
            typeof q.correctIndex === 'number' && q.correctIndex >= 0 && q.correctIndex < opts.length
              ? Math.round(q.correctIndex)
              : 0;
          return {
            question: cleanStr(q.question, 600),
            options: opts,
            correctIndex: idx,
            explanation: cleanStr(q.explanation, 600),
          };
        })
        .filter((q) => q.question.length > 0);

      if (questions.length === 0) {
        await refundQuota(uid, email, reservation.reservation);
        return res.status(502).json({ error: 'The AI returned no valid questions. Please try again.' });
      }

      return res.json({
        title: cleanStr(parsed.title, 140) || `${topic || subject} Quiz`,
        subject,
        difficulty,
        questions,
        usage: reservation.status,
      });
    } catch (err) {
      await refundQuota(uid, email, reservation.reservation);
      console.error('Quiz AI error:', err);
      const { status, message } = extractAiError(err);
      return res.status(status).json({ error: message });
    }
  }
);

// 4. Flashcards Generator
app.post(
  '/api/ai/flashcards',
  requireAuth,
  requireVerifiedEmail,
  rateLimitAi,
  async (req: AuthenticatedRequest, res: Response) => {
    const client = ensureAi(res);
    if (!client) return;

    const topic = cleanStr(req.body?.topic, 200);
    const subject = cleanStr(req.body?.subject, 60) || 'General';
    const countRaw = Number(req.body?.count);
    const requestedCount = Number.isFinite(countRaw) ? Math.min(20, Math.max(4, Math.round(countRaw))) : 8;
    const sourceText = cleanStr(req.body?.sourceText, 12000);

    if (!topic && !sourceText) {
      return res.status(400).json({ error: 'Enter a topic or paste notes to generate flashcards.' });
    }

    const { uid, email } = req.authUser!;
    const currentStatus = await getSubscriptionStatus(uid, email);

    if (requestedCount > currentStatus.features.maxFlashcards) {
      return sendPremiumFeatureRequired(
        res,
        `Decks larger than ${currentStatus.features.maxFlashcards} cards require Premium. Choose up to 8 cards on Free, or upgrade for up to 20.`,
        currentStatus
      );
    }

    const reservation = await checkAndReserveQuota(uid, email);
    if (!reservation.allowed) {
      return sendQuotaLimitReached(res, reservation.status);
    }

    try {
      const interaction = await client.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are Studygether AI, a spaced-repetition learning coach. Generate crisp, high-retention flashcards with a clear question or term on the front, a concise accurate answer on the back, and a short optional hint.',
        input: `Create ${requestedCount} study flashcards.\nSubject: ${subject}\nTopic: ${
          topic || 'Based on provided material'
        }\n${sourceText ? `\nSource Notes:\n${sourceText}` : ''}`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              cards: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    front: { type: 'string', description: 'Term, concept, or question.' },
                    back: { type: 'string', description: 'Clear, concise answer or definition.' },
                    hint: { type: 'string', description: 'Short memory cue.' },
                  },
                  required: ['front', 'back', 'hint'],
                },
              },
            },
            required: ['title', 'cards'],
          },
        },
      });

      const parsed = safeParseJson<{
        title: string;
        cards: { front: string; back: string; hint: string }[];
      }>(interaction.output_text, 'Empty AI flashcards response');

      const cards = (Array.isArray(parsed.cards) ? parsed.cards : [])
        .slice(0, currentStatus.features.maxFlashcards)
        .map((c, idx) => ({
          id: `card-${Date.now()}-${idx}`,
          front: cleanStr(c.front, 320),
          back: cleanStr(c.back, 600),
          hint: cleanStr(c.hint, 200),
          mastered: false,
        }))
        .filter((c) => c.front && c.back);

      if (cards.length === 0) {
        await refundQuota(uid, email, reservation.reservation);
        return res.status(502).json({ error: 'The AI returned no flashcards. Please try again.' });
      }

      return res.json({
        title: cleanStr(parsed.title, 140) || `${topic || subject} Flashcards`,
        subject,
        cards,
        usage: reservation.status,
      });
    } catch (err) {
      await refundQuota(uid, email, reservation.reservation);
      console.error('Flashcards AI error:', err);
      const { status, message } = extractAiError(err);
      return res.status(status).json({ error: message });
    }
  }
);

// 5. Exam Preparation Planner
app.post(
  '/api/ai/exam-plan',
  requireAuth,
  requireVerifiedEmail,
  rateLimitAi,
  async (req: AuthenticatedRequest, res: Response) => {
    const client = ensureAi(res);
    if (!client) return;

    const examTitle = cleanStr(req.body?.examTitle, 140);
    const subject = cleanStr(req.body?.subject, 60) || 'General';
    const examDate = cleanStr(req.body?.examDate, 10);
    const hoursRaw = Number(req.body?.hoursPerDay);
    const hoursPerDay = Number.isFinite(hoursRaw) ? Math.min(16, Math.max(0.5, hoursRaw)) : 2;
    const focusAreas = cleanStr(req.body?.focusAreas, 800);
    const level = cleanStr(req.body?.level, 40) || 'University';

    if (!examTitle || !/^\d{4}-\d{2}-\d{2}$/.test(examDate)) {
      return res.status(400).json({ error: 'Please provide an exam title and a valid exam date.' });
    }

    const { uid, email } = req.authUser!;
    const reservation = await checkAndReserveQuota(uid, email);
    if (!reservation.allowed) {
      return sendQuotaLimitReached(res, reservation.status);
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const daysLeft = Math.max(
      1,
      Math.ceil(
        (new Date(`${examDate}T00:00:00Z`).getTime() - new Date(`${todayStr}T00:00:00Z`).getTime()) /
          86_400_000
      )
    );
    const maxTasks = reservation.status.features.maxExamTasks;
    const targetTasks = Math.min(maxTasks, Math.max(4, Math.min(daysLeft * 2, maxTasks)));

    try {
      const interaction = await client.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are Studygether AI, an academic strategist. Build a realistic, balanced exam study plan tailored to the exact number of days remaining and daily study hours. Mix active recall, practice problems, review, and rest/mock exam tasks.',
        input: `Exam: ${examTitle}\nSubject: ${subject}\nLevel: ${level}\nToday: ${todayStr}\nExam Date: ${examDate} (${daysLeft} days left)\nDaily Study Hours: ${hoursPerDay}\nWeak / Focus Areas: ${
          focusAreas || 'Core syllabus topics'
        }\nCreate roughly ${targetTasks} actionable study tasks.`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              overview: { type: 'string', description: 'Concise 2-3 sentence game plan.' },
              strategyTips: {
                type: 'array',
                items: { type: 'string' },
                description: '3 to 5 practical exam-prep strategies.',
              },
              tasks: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    dayLabel: { type: 'string', description: 'e.g. Day 1, Day 2-3, Final Day' },
                    title: { type: 'string', description: 'Specific study task title.' },
                    focus: { type: 'string', description: 'Short explanation of what to cover.' },
                    durationMinutes: { type: 'integer' },
                    type: { type: 'string', description: 'One of: Learn, Practice, Recall, Mock Exam' },
                  },
                  required: ['dayLabel', 'title', 'focus', 'durationMinutes', 'type'],
                },
              },
            },
            required: ['overview', 'strategyTips', 'tasks'],
          },
        },
      });

      const parsed = safeParseJson<{
        overview: string;
        strategyTips: string[];
        tasks: {
          dayLabel: string;
          title: string;
          focus: string;
          durationMinutes: number;
          type: string;
        }[];
      }>(interaction.output_text, 'Empty AI exam plan response');

      const tasks = (Array.isArray(parsed.tasks) ? parsed.tasks : [])
        .slice(0, maxTasks)
        .map((t, idx) => ({
          id: `task-${Date.now()}-${idx}`,
          dayLabel: cleanStr(t.dayLabel, 40) || `Step ${idx + 1}`,
          title: cleanStr(t.title, 160),
          focus: cleanStr(t.focus, 320),
          durationMinutes:
            typeof t.durationMinutes === 'number'
              ? Math.min(480, Math.max(15, Math.round(t.durationMinutes)))
              : 45,
          type: ['Learn', 'Practice', 'Recall', 'Mock Exam'].includes(t.type) ? t.type : 'Practice',
          done: false,
        }))
        .filter((t) => t.title.length > 0);

      return res.json({
        examTitle,
        subject,
        examDate,
        hoursPerDay,
        overview: cleanStr(parsed.overview, 1500),
        strategyTips: Array.isArray(parsed.strategyTips)
          ? parsed.strategyTips.slice(0, 8).map((s) => cleanStr(s, 300)).filter(Boolean)
          : [],
        tasks,
        usage: reservation.status,
      });
    } catch (err) {
      await refundQuota(uid, email, reservation.reservation);
      console.error('Exam plan AI error:', err);
      const { status, message } = extractAiError(err);
      return res.status(status).json({ error: message });
    }
  }
);

// Mount Vite dev server in development, static dist in production
async function start() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  startRetentionScheduler();
  void sweepExpiredSubscriptions().catch((err) => {
    if (isBillingStorageError(err)) {
      console.warn('Subscription expiration sweep paused: SUPABASE_SERVICE_ROLE_KEY is not configured.');
      return;
    }
    console.error('Initial subscription expiration sweep failed:', err);
  });
  const expiryTimer = setInterval(() => {
    void sweepExpiredSubscriptions().catch((err) => {
      if (isBillingStorageError(err)) {
        return;
      }
      console.error('Scheduled subscription expiration sweep failed:', err);
    });
  }, 15 * 60 * 1000);
  if (typeof expiryTimer.unref === 'function') {
    expiryTimer.unref();
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Studygether AI server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
