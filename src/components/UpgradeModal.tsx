import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Crown,
  Globe2,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  createFlutterwaveCheckout,
  fetchPricingCatalog,
} from '../lib/studyApi';
import type {
  BillingInterval,
  PriceQuote,
  PricingCatalogResponse,
  SubscriptionStatus,
} from '../types/study';

interface UpgradeModalProps {
  open: boolean;
  reason?: string;
  subscription: SubscriptionStatus | null;
  isAuthenticated?: boolean;
  emailVerified?: boolean;
  userName?: string;
  onRequireAuth?: () => void;
  onClose: () => void;
}

export function formatBillingDate(iso?: string | null): string {
  if (!iso) return 'next billing date';
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return 'next billing date';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatMoney(amount: number, currency: string, decimals = 2): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(amount);
  } catch {
    return `${amount.toFixed(decimals)} ${currency}`;
  }
}

function isTrustedCheckoutRedirect(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'flutterwave.com' || parsed.hostname.endsWith('.flutterwave.com'))
    );
  } catch {
    return false;
  }
}

export function UpgradeModal({
  open,
  reason,
  subscription,
  isAuthenticated = false,
  emailVerified = false,
  userName,
  onRequireAuth,
  onClose,
}: UpgradeModalProps) {
  const [selectedCurrency, setSelectedCurrency] = useState<string>('USD');
  const [selectedInterval, setSelectedInterval] = useState<BillingInterval>('yearly');
  const [catalog, setCatalog] = useState<PricingCatalogResponse | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function load() {
      setLoadingCatalog(true);
      setCatalogError('');
      try {
        const data = await fetchPricingCatalog(selectedCurrency);
        if (!cancelled) {
          setCatalog(data);
          if (data.selectedCurrency && data.selectedCurrency !== selectedCurrency) {
            setSelectedCurrency(data.selectedCurrency);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setCatalogError(
            err instanceof Error ? err.message : 'Could not load current pricing right now.'
          );
        }
      } finally {
        if (!cancelled) setLoadingCatalog(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, selectedCurrency]);

  if (!open) return null;

  const isPremium = subscription?.plan === 'premium';
  const freeEnded = Boolean(subscription && !isPremium && subscription.remaining <= 0);
  const activeQuote: PriceQuote | null = catalog
    ? selectedInterval === 'yearly'
      ? catalog.quotes.yearly
      : catalog.quotes.monthly
    : null;
  const flutterwaveReady = Boolean(catalog?.flutterwave.configured);
  const liveKeyBlocked = Boolean(catalog?.flutterwave.liveKeyBlocked);
  const canStartCheckout =
    flutterwaveReady &&
    !loadingCatalog &&
    !checkingOut &&
    Boolean(activeQuote) &&
    isAuthenticated &&
    emailVerified;

  const freeFeatures = [
    '5 lifetime AI requests shared across all tools',
    'No daily reset (does not reset on logout or login)',
    'Homework Helper (Step-by-step & Hint first)',
    'Study Notes Generator with Markdown export',
    'Quizzes up to 5 questions (Easy & Medium)',
    'Flashcard decks up to 8 cards',
    'Exam prep plans up to 6 tasks',
    'Private cloud saving (5-day retention)',
  ];

  const premiumFeatures = [
    '100 AI requests per billing month across all tools',
    'AI Homework Helper (including photo analysis & Concept check)',
    'Study Notes Generator with Markdown export',
    'Quiz Generator (Hard difficulty & up to 12 questions)',
    'Flashcards (up to 20 AI-generated cards per deck)',
    'Exam Preparation plans (up to 14 tailored tasks)',
    'Advanced learning tools & priority study workflows',
  ];

  async function handleCheckout() {
    setCheckoutError('');
    if (!isAuthenticated) {
      onClose();
      onRequireAuth?.();
      return;
    }
    if (!emailVerified) {
      setCheckoutError('Please verify your email address from the Dashboard before subscribing.');
      return;
    }
    if (!flutterwaveReady || !activeQuote) return;

    setCheckingOut(true);
    try {
      const res = await createFlutterwaveCheckout({
        interval: selectedInterval,
        currency: activeQuote.currency,
        name: userName,
      });
      if (!isTrustedCheckoutRedirect(res.checkoutUrl)) {
        throw new Error('Received an untrusted checkout link from the payment server.');
      }
      window.location.assign(res.checkoutUrl);
    } catch (err) {
      setCheckoutError(
        err instanceof Error ? err.message : 'Could not start Flutterwave test checkout.'
      );
      setCheckingOut(false);
    }
  }

  const fxUpdatedLabel = catalog?.fxUpdatedAt
    ? new Date(catalog.fxUpdatedAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upgrade-modal-title"
    >
      <div className="bg-white rounded-3xl border border-slate-200 max-w-4xl w-full max-h-[92vh] overflow-y-auto shadow-2xl">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-100 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-violet-600 text-white flex items-center justify-center shrink-0">
              <Crown className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="upgrade-modal-title" className="text-xl font-bold text-slate-900">
                  {freeEnded ? 'Your 5 Free AI Requests Have Ended' : 'Studygether AI Plans & Pricing'}
                </h2>
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                  Flutterwave Test Mode
                </span>
              </div>
              <p className="text-sm text-slate-600 mt-0.5">
                {reason ||
                  (freeEnded
                    ? 'Upgrade to Premium to restore AI access with 100 requests per billing month. Your saved study materials stay private and intact.'
                    : 'Base pricing is in USD. View equivalent prices in supported local currencies powered by Flutterwave.')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close plans dialog"
            className="min-w-[40px] min-h-[40px] rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* Current Status Strip */}
          {subscription && (
            <div
              className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                freeEnded
                  ? 'bg-violet-50 border-violet-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div>
                <p className="text-xs font-semibold text-slate-500">Current plan</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5">
                  {subscription.planLabel}
                  {subscription.billingInterval ? ` (${subscription.billingInterval === 'yearly' ? 'Yearly' : 'Monthly'})` : ''}{' '}
                  ·{' '}
                  {isPremium ? (
                    <>
                      <span className="font-mono tabular-nums">
                        {subscription.remaining} of {subscription.limit}
                      </span>{' '}
                      AI requests left this billing month
                    </>
                  ) : (
                    <>
                      <span className="font-mono tabular-nums">
                        {subscription.remaining} of {subscription.limit}
                      </span>{' '}
                      free AI {subscription.remaining === 1 ? 'request' : 'requests'} left (lifetime)
                    </>
                  )}
                </p>
              </div>
              <p className="text-xs font-medium text-indigo-700 tabular-nums">
                {isPremium && subscription.billingPeriodEnd
                  ? subscription.cancelAtPeriodEnd
                    ? `Access ends ${formatBillingDate(subscription.currentPeriodEnd)}`
                    : `Allowance resets ${formatBillingDate(subscription.billingPeriodEnd)}`
                  : freeEnded
                  ? 'Free allowance ended'
                  : 'One-time starter allowance'}
              </p>
            </div>
          )}

          {/* Currency Selector */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Globe2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-700">
                <p className="font-semibold text-slate-900">Display &amp; checkout currency</p>
                <p className="text-slate-500 mt-0.5">
                  {catalog?.fxAvailable
                    ? `Base currency: USD. Live exchange rates via ${catalog.fxSource || 'exchange-rate API'}${
                        fxUpdatedLabel ? ` · updated ${fxUpdatedLabel}` : ''
                      }.`
                    : catalog
                    ? 'Live exchange rates are temporarily unavailable. Showing base USD pricing only.'
                    : 'Base currency: USD. Loading supported Flutterwave currencies...'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {loadingCatalog && <Loader2 className="w-4 h-4 animate-spin text-blue-600" />}
              <label htmlFor="pricing-currency" className="sr-only">
                Select currency
              </label>
              <select
                id="pricing-currency"
                value={selectedCurrency}
                onChange={(e) => {
                  setCheckoutError('');
                  setSelectedCurrency(e.target.value);
                }}
                disabled={!catalog || loadingCatalog}
                className="min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 disabled:opacity-60"
              >
                {catalog?.currencies ? (
                  catalog.currencies.map((c) => (
                    <option key={c.code} value={c.code} disabled={!c.rateAvailable}>
                      {c.code} — {c.name}
                      {!c.rateAvailable ? ' (rate unavailable)' : ''}
                    </option>
                  ))
                ) : (
                  <option value="USD">USD — US Dollar</option>
                )}
              </select>
            </div>
          </div>

          {catalogError && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 flex items-start gap-2 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{catalogError}</span>
            </div>
          )}

          {/* 3-Column Pricing Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Free Card */}
            <div
              className={`rounded-2xl border p-5 flex flex-col justify-between space-y-4 ${
                !isPremium ? 'border-blue-300 bg-blue-50/25' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Free</h3>
                    <p className="text-xs text-slate-500">Starter access</p>
                  </div>
                  {!isPremium && (
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                        freeEnded ? 'text-slate-600 bg-slate-200' : 'text-blue-700 bg-blue-100'
                      }`}
                    >
                      {freeEnded ? 'Used' : 'Current'}
                    </span>
                  )}
                </div>
                <div>
                  <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                    $0 <span className="text-xs font-sans font-medium text-slate-500">USD</span>
                  </p>
                  <p className="text-xs text-slate-500 mt-1">5 lifetime AI requests · no daily reset</p>
                </div>
                <ul className="space-y-2 text-xs text-slate-700 pt-1">
                  {freeFeatures.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Premium Monthly */}
            <button
              type="button"
              onClick={() => {
                setSelectedInterval('monthly');
                setCheckoutError('');
              }}
              className={`text-left rounded-2xl border p-5 flex flex-col justify-between space-y-4 transition-all ${
                selectedInterval === 'monthly'
                  ? 'border-blue-600 ring-2 ring-blue-600/20 bg-blue-50/30'
                  : 'border-slate-200 bg-white hover:border-blue-300'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Premium Monthly</h3>
                    <p className="text-xs text-slate-500">Flexible billing</p>
                  </div>
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      selectedInterval === 'monthly'
                        ? 'border-blue-600 bg-blue-600'
                        : 'border-slate-300'
                    }`}
                  >
                    {selectedInterval === 'monthly' && (
                      <span className="w-1.5 h-1.5 rounded-full bg-white" />
                    )}
                  </span>
                </div>
                <div>
                  <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                    {catalog
                      ? formatMoney(
                          catalog.quotes.monthly.amount,
                          catalog.quotes.monthly.currency,
                          catalog.quotes.monthly.decimals
                        )
                      : '$4.99'}
                    <span className="text-xs font-sans font-medium text-slate-500"> / mo</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {catalog && catalog.quotes.monthly.currency !== 'USD'
                      ? `Base price: $4.99 USD/mo (${catalog.quotes.monthly.currency})`
                      : 'Base price: $4.99 USD per month'}
                  </p>
                  <p className="text-xs font-medium text-indigo-700 mt-1.5">
                    100 AI requests per billing month
                  </p>
                </div>
                <ul className="space-y-2 text-xs text-slate-800 pt-1">
                  {premiumFeatures.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </button>

            {/* Premium Yearly */}
            <button
              type="button"
              onClick={() => {
                setSelectedInterval('yearly');
                setCheckoutError('');
              }}
              className={`text-left rounded-2xl border p-5 flex flex-col justify-between space-y-4 transition-all ${
                selectedInterval === 'yearly'
                  ? 'border-violet-600 ring-2 ring-violet-600/20 bg-gradient-to-br from-blue-600/5 via-indigo-600/5 to-violet-600/10'
                  : 'border-indigo-200 bg-white hover:border-violet-400'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 inline-flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-violet-600" />
                      Premium Yearly
                    </h3>
                    <p className="text-xs text-slate-500">
                      Save {catalog?.yearlySavingsPercent ?? 33}% vs. monthly
                    </p>
                  </div>
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      selectedInterval === 'yearly'
                        ? 'border-violet-600 bg-violet-600'
                        : 'border-slate-300'
                    }`}
                  >
                    {selectedInterval === 'yearly' && (
                      <span className="w-1.5 h-1.5 rounded-full bg-white" />
                    )}
                  </span>
                </div>
                <div>
                  <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                    {catalog
                      ? formatMoney(
                          catalog.quotes.yearly.amount,
                          catalog.quotes.yearly.currency,
                          catalog.quotes.yearly.decimals
                        )
                      : '$39.99'}
                    <span className="text-xs font-sans font-medium text-slate-500"> / yr</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {catalog && catalog.quotes.yearly.currency !== 'USD'
                      ? `Base price: $39.99 USD/yr (${catalog.quotes.yearly.currency})`
                      : 'Base price: $39.99 USD per year (~$3.33/mo)'}
                  </p>
                  <p className="text-xs font-medium text-violet-700 mt-1.5">
                    100 AI requests per billing month all year
                  </p>
                </div>
                <ul className="space-y-2 text-xs text-slate-800 pt-1">
                  {premiumFeatures.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-violet-600 shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </button>
          </div>

          {/* Final Checkout Summary */}
          {activeQuote && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-indigo-900">
                  Final checkout currency &amp; amount ({selectedInterval === 'yearly' ? 'Yearly' : 'Monthly'})
                </p>
                <p className="text-xs text-indigo-800 tabular-nums">
                  {activeQuote.currency !== 'USD'
                    ? `Converted from $${activeQuote.baseAmountUsd.toFixed(2)} USD at 1 USD = ${activeQuote.exchangeRate.toFixed(4)} ${activeQuote.currency}`
                    : `Billed directly in base currency USD ($${activeQuote.baseAmountUsd.toFixed(2)})`}
                </p>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
                  {formatMoney(activeQuote.amount, activeQuote.currency, activeQuote.decimals)}{' '}
                  <span className="text-xs font-sans font-semibold text-slate-600">
                    {activeQuote.currency}
                  </span>
                </p>
                <p className="text-[11px] text-indigo-700">
                  Flutterwave Hosted Checkout (Test Mode)
                </p>
              </div>
            </div>
          )}

          {/* Flutterwave Configuration Notice */}
          {catalog && !flutterwaveReady && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex items-start gap-3">
              <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-950 space-y-1">
                <p className="font-semibold">
                  {liveKeyBlocked
                    ? 'Live Flutterwave key blocked for safety (test mode only).'
                    : 'Flutterwave test-mode checkout is not yet configured on the server.'}
                </p>
                <p className="text-amber-800">
                  Missing server environment configuration:{' '}
                  <span className="font-mono font-medium">
                    {catalog.flutterwave.missing.join(', ') || 'FLW_SECRET_KEY, FLW_SECRET_HASH'}
                  </span>
                  . Once added in Settings &gt; Secrets, checkout will redirect to Flutterwave&apos;s
                  hosted test payment page. No simulated payments are allowed.
                </p>
              </div>
            </div>
          )}

          {/* Payment Security Note */}
          {catalog && flutterwaveReady && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 flex items-start gap-2.5 text-xs text-emerald-950">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>
                You will be redirected to Flutterwave&apos;s hosted checkout (Test Mode). Premium is
                activated only after the server verifies the payment status, reference, currency,
                and exact amount with Flutterwave.
              </span>
            </div>
          )}

          {checkoutError && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 flex items-start gap-2 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{checkoutError}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors"
            >
              Close
            </button>

            {!isAuthenticated ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequireAuth?.();
                }}
                className="min-h-[44px] px-5 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 text-white text-sm font-semibold transition-all"
              >
                Sign in to subscribe
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleCheckout()}
                disabled={!canStartCheckout}
                className="min-h-[44px] px-5 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {checkingOut ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Opening Flutterwave...
                  </>
                ) : (
                  <>
                    <Crown className="w-4 h-4" />
                    {isPremium
                      ? `Renew / Switch to ${selectedInterval === 'yearly' ? 'Yearly' : 'Monthly'}`
                      : `Continue to Flutterwave Test Checkout`}
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
