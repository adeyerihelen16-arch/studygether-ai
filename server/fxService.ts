// Live exchange-rate service anchored to USD base pricing.
// Never invents exchange rates: if the upstream FX source is unreachable,
// returns fxAvailable: false and restricts checkout strictly to USD.

export const BASE_CURRENCY = 'USD' as const;
export const PREMIUM_MONTHLY_USD = 4.99;
export const PREMIUM_YEARLY_USD = 39.99;

export type BillingInterval = 'monthly' | 'yearly';

export interface SupportedCurrencyMeta {
  code: string;
  name: string;
  symbol: string;
  decimals: number;
  region: string;
}

// Currencies documented as supported charge currencies in Flutterwave v3.
export const FLUTTERWAVE_SUPPORTED_CURRENCIES: readonly SupportedCurrencyMeta[] = [
  { code: 'USD', name: 'US Dollar', symbol: '$', decimals: 2, region: 'Global (Base)' },
  { code: 'GBP', name: 'British Pound', symbol: '£', decimals: 2, region: 'United Kingdom' },
  { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2, region: 'Europe' },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', decimals: 2, region: 'Canada' },
  { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', decimals: 0, region: 'Nigeria' },
  { code: 'GHS', name: 'Ghanaian Cedi', symbol: 'GH₵', decimals: 2, region: 'Ghana' },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', decimals: 2, region: 'Kenya' },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R', decimals: 2, region: 'South Africa' },
  { code: 'EGP', name: 'Egyptian Pound', symbol: 'E£', decimals: 2, region: 'Egypt' },
  { code: 'RWF', name: 'Rwandan Franc', symbol: 'RF', decimals: 0, region: 'Rwanda' },
  { code: 'UGX', name: 'Ugandan Shilling', symbol: 'USh', decimals: 0, region: 'Uganda' },
  { code: 'TZS', name: 'Tanzanian Shilling', symbol: 'TSh', decimals: 0, region: 'Tanzania' },
  { code: 'XOF', name: 'West African CFA Franc', symbol: 'CFA', decimals: 0, region: 'West Africa' },
  { code: 'XAF', name: 'Central African CFA Franc', symbol: 'FCFA', decimals: 0, region: 'Central Africa' },
] as const;

const CURRENCY_MAP = new Map<string, SupportedCurrencyMeta>(
  FLUTTERWAVE_SUPPORTED_CURRENCIES.map((c) => [c.code, c])
);

const DEFAULT_FX_URL = 'https://open.er-api.com/v6/latest/USD';
const FX_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

interface CachedFxSnapshot {
  fetchedAtMs: number;
  updatedAtUtc: string;
  source: string;
  rates: Record<string, number>;
}

let cachedFx: CachedFxSnapshot | null = null;
let inflightFetch: Promise<CachedFxSnapshot | null> | null = null;

export function isSupportedCurrency(code: string): boolean {
  return CURRENCY_MAP.has(code.trim().toUpperCase());
}

export function getCurrencyMeta(code: string): SupportedCurrencyMeta {
  const upper = code.trim().toUpperCase();
  return CURRENCY_MAP.get(upper) || CURRENCY_MAP.get('USD')!;
}

export function getBaseUsdPrice(interval: BillingInterval): number {
  return interval === 'yearly' ? PREMIUM_YEARLY_USD : PREMIUM_MONTHLY_USD;
}

export function roundCurrencyAmount(amount: number, decimals: number): number {
  if (decimals <= 0) {
    return Math.ceil(amount);
  }
  const factor = Math.pow(10, decimals);
  return Math.round(amount * factor) / factor;
}

export function getAllowedRoundingTolerance(currency: string): number {
  const meta = getCurrencyMeta(currency);
  return meta.decimals === 0 ? 1 : 0.01;
}

function getAllowedFxUrl(): string {
  const raw = (process.env.EXCHANGE_RATE_SOURCE_URL || '').trim();
  if (!raw) return DEFAULT_FX_URL;
  try {
    const parsed = new URL(raw);
    const allowedHosts = new Set([
      'open.er-api.com',
      'v6.exchangerate-api.com',
      'api.exchangerate-api.com',
      'api.frankfurter.dev',
      'api.frankfurter.app',
    ]);
    if (parsed.protocol === 'https:' && allowedHosts.has(parsed.hostname)) {
      return parsed.toString();
    }
  } catch {
    // Fall through to default trusted FX endpoint
  }
  return DEFAULT_FX_URL;
}

export interface FxFetchOptions {
  fetchImpl?: typeof fetch;
  bypassCache?: boolean;
  nowMs?: number;
}

export async function fetchUsdExchangeRates(
  options: FxFetchOptions = {}
): Promise<CachedFxSnapshot | null> {
  const nowMs = options.nowMs ?? Date.now();
  if (!options.bypassCache && cachedFx && nowMs - cachedFx.fetchedAtMs < FX_CACHE_TTL_MS) {
    return cachedFx;
  }

  if (!options.bypassCache && inflightFetch) {
    return inflightFetch;
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const sourceUrl = getAllowedFxUrl();

  const run = async (): Promise<CachedFxSnapshot | null> => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      const res = await fetchFn(sourceUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (!res.ok) return cachedFx;

      const data = (await res.json()) as {
        result?: string;
        time_last_update_utc?: string;
        date?: string;
        rates?: Record<string, unknown>;
      };

      if (!data || typeof data.rates !== 'object' || data.rates === null) {
        return cachedFx;
      }

      const cleanRates: Record<string, number> = { USD: 1 };
      for (const meta of FLUTTERWAVE_SUPPORTED_CURRENCIES) {
        if (meta.code === 'USD') continue;
        const val = Number(data.rates[meta.code]);
        if (Number.isFinite(val) && val > 0) {
          cleanRates[meta.code] = val;
        }
      }

      const snapshot: CachedFxSnapshot = {
        fetchedAtMs: nowMs,
        updatedAtUtc:
          typeof data.time_last_update_utc === 'string'
            ? data.time_last_update_utc
            : typeof data.date === 'string'
            ? data.date
            : new Date(nowMs).toISOString(),
        source: new URL(sourceUrl).hostname,
        rates: cleanRates,
      };
      if (!options.fetchImpl) {
        cachedFx = snapshot;
      }
      return snapshot;
    } catch {
      return cachedFx;
    } finally {
      if (!options.bypassCache) {
        inflightFetch = null;
      }
    }
  };

  if (options.bypassCache) {
    return run();
  }
  inflightFetch = run();
  return inflightFetch;
}

export interface PriceQuote {
  interval: BillingInterval;
  baseCurrency: 'USD';
  baseAmountUsd: number;
  currency: string;
  amount: number;
  decimals: number;
  exchangeRate: number;
  fxApplied: boolean;
}

export async function computeAuthoritativePrice(
  interval: BillingInterval,
  requestedCurrency: string,
  options: FxFetchOptions = {}
): Promise<{
  quote: PriceQuote;
  fxAvailable: boolean;
  fxSource: string | null;
  fxUpdatedAt: string | null;
}> {
  const baseAmountUsd = getBaseUsdPrice(interval);
  const code = (requestedCurrency || 'USD').trim().toUpperCase();

  if (code === 'USD' || !isSupportedCurrency(code)) {
    return {
      quote: {
        interval,
        baseCurrency: 'USD',
        baseAmountUsd,
        currency: 'USD',
        amount: baseAmountUsd,
        decimals: 2,
        exchangeRate: 1,
        fxApplied: false,
      },
      fxAvailable: true,
      fxSource: null,
      fxUpdatedAt: null,
    };
  }

  const snapshot = await fetchUsdExchangeRates(options);
  const rate = snapshot?.rates[code];
  if (!snapshot || typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    // Strictly never invent an exchange rate: fall back transparently to base USD.
    return {
      quote: {
        interval,
        baseCurrency: 'USD',
        baseAmountUsd,
        currency: 'USD',
        amount: baseAmountUsd,
        decimals: 2,
        exchangeRate: 1,
        fxApplied: false,
      },
      fxAvailable: false,
      fxSource: null,
      fxUpdatedAt: null,
    };
  }

  const meta = getCurrencyMeta(code);
  const amount = roundCurrencyAmount(baseAmountUsd * rate, meta.decimals);
  return {
    quote: {
      interval,
      baseCurrency: 'USD',
      baseAmountUsd,
      currency: meta.code,
      amount,
      decimals: meta.decimals,
      exchangeRate: rate,
      fxApplied: true,
    },
    fxAvailable: true,
    fxSource: snapshot.source,
    fxUpdatedAt: snapshot.updatedAtUtc,
  };
}

export interface PricingCatalogResponse {
  provider: 'flutterwave';
  mode: 'test';
  baseCurrency: 'USD';
  monthlyUsd: number;
  yearlyUsd: number;
  yearlySavingsPercent: number;
  freeLifetimeLimit: number;
  premiumMonthlyLimit: number;
  selectedCurrency: string;
  fxAvailable: boolean;
  fxSource: string | null;
  fxUpdatedAt: string | null;
  currencies: Array<SupportedCurrencyMeta & { rateAvailable: boolean; exchangeRate: number | null }>;
  quotes: {
    monthly: PriceQuote;
    yearly: PriceQuote;
  };
}

export async function buildPricingCatalog(
  requestedCurrency: string,
  limits: { freeLifetimeLimit: number; premiumMonthlyLimit: number },
  options: FxFetchOptions = {}
): Promise<PricingCatalogResponse> {
  const snapshot = await fetchUsdExchangeRates(options);
  const upperReq = (requestedCurrency || 'USD').trim().toUpperCase();
  const validReq = isSupportedCurrency(upperReq) ? upperReq : 'USD';

  const canConvertReq =
    validReq === 'USD' || Boolean(snapshot && typeof snapshot.rates[validReq] === 'number');
  const selectedCurrency = canConvertReq ? validReq : 'USD';

  const monthlyRes = await computeAuthoritativePrice('monthly', selectedCurrency, options);
  const yearlyRes = await computeAuthoritativePrice('yearly', selectedCurrency, options);

  const yearlySavingsPercent = Math.round(
    (1 - PREMIUM_YEARLY_USD / (PREMIUM_MONTHLY_USD * 12)) * 100
  );

  const currencies = FLUTTERWAVE_SUPPORTED_CURRENCIES.map((meta) => {
    if (meta.code === 'USD') {
      return { ...meta, rateAvailable: true, exchangeRate: 1 };
    }
    const rate = snapshot?.rates[meta.code];
    const ok = typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
    return { ...meta, rateAvailable: ok, exchangeRate: ok ? rate : null };
  });

  return {
    provider: 'flutterwave',
    mode: 'test',
    baseCurrency: 'USD',
    monthlyUsd: PREMIUM_MONTHLY_USD,
    yearlyUsd: PREMIUM_YEARLY_USD,
    yearlySavingsPercent,
    freeLifetimeLimit: limits.freeLifetimeLimit,
    premiumMonthlyLimit: limits.premiumMonthlyLimit,
    selectedCurrency,
    fxAvailable: Boolean(snapshot),
    fxSource: snapshot?.source || null,
    fxUpdatedAt: snapshot?.updatedAtUtc || null,
    currencies,
    quotes: {
      monthly: monthlyRes.quote,
      yearly: yearlyRes.quote,
    },
  };
}
