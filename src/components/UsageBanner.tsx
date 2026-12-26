import { Crown, Lock, Sparkles } from 'lucide-react';
import type { SubscriptionStatus } from '../types/study';
import { formatBillingDate } from './UpgradeModal';

interface UsageBannerProps {
  isAuthenticated: boolean;
  emailVerified: boolean;
  subscription: SubscriptionStatus | null;
  loading?: boolean;
  onRequireAuth: () => void;
  onOpenUpgrade: (reason?: string) => void;
}

export function UsageBanner({
  isAuthenticated,
  emailVerified,
  subscription,
  loading = false,
  onRequireAuth,
  onOpenUpgrade,
}: UsageBannerProps) {
  if (!isAuthenticated) {
    return (
      <div className="rounded-2xl bg-blue-50 border border-blue-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <p className="text-xs text-blue-900">
          Sign in to receive <strong className="font-semibold">5 lifetime free AI requests</strong>{' '}
          shared across all study tools and save your library securely.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="min-h-[36px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
        >
          Sign in
        </button>
      </div>
    );
  }

  if (!emailVerified) {
    return (
      <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900">
        Verify your email address from the Dashboard to unlock your 5 lifetime free AI requests.
      </div>
    );
  }

  if (loading || !subscription) {
    return (
      <div className="rounded-2xl bg-slate-100 border border-slate-200 px-4 py-3 text-xs text-slate-500">
        Checking your AI request allowance...
      </div>
    );
  }

  const isPremium = subscription.plan === 'premium';
  const exhausted = subscription.remaining <= 0;

  if (exhausted) {
    return (
      <div
        className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          isPremium
            ? 'bg-amber-50 border-amber-200 text-amber-950'
            : 'bg-gradient-to-r from-indigo-50 to-violet-50 border-violet-200 text-slate-900'
        }`}
      >
        <div className="flex items-start gap-2.5">
          <Lock
            className={`w-4 h-4 shrink-0 mt-0.5 ${isPremium ? 'text-amber-700' : 'text-violet-700'}`}
          />
          <div className="text-xs space-y-0.5">
            <p className="font-bold">
              {isPremium
                ? `You've used all ${subscription.limit} Premium AI requests this billing month.`
                : 'Your 5 lifetime free AI requests have ended.'}
            </p>
            <p className={isPremium ? 'text-amber-800' : 'text-slate-600'}>
              {isPremium
                ? `Your monthly allowance resets on ${formatBillingDate(
                    subscription.billingPeriodEnd || subscription.resetAt
                  )}.`
                : 'Your one-time free allowance is complete (it does not reset). Upgrade to Premium for 100 AI requests per billing month.'}
            </p>
          </div>
        </div>
        {!isPremium && (
          <button
            type="button"
            onClick={() =>
              onOpenUpgrade(
                'You have used all 5 of your lifetime free AI requests. Upgrade to Premium for 100 AI requests per billing month.'
              )
            }
            className="min-h-[38px] px-4 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Crown className="w-3.5 h-3.5" />
            Upgrade to Premium
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-white border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex items-center gap-2 text-xs text-slate-700">
        {isPremium ? (
          <Sparkles className="w-4 h-4 text-violet-600 shrink-0" />
        ) : (
          <Crown className="w-4 h-4 text-blue-600 shrink-0" />
        )}
        <span>
          <strong className="font-semibold text-slate-900">{subscription.planLabel} Plan:</strong>{' '}
          <span className="font-mono tabular-nums font-semibold text-blue-700">
            {subscription.remaining} of {subscription.limit}
          </span>{' '}
          {isPremium ? (
            <>
              AI requests left this billing month
              {subscription.billingPeriodEnd && (
                <span className="text-slate-400">
                  {' '}
                  · resets {formatBillingDate(subscription.billingPeriodEnd)}
                </span>
              )}
            </>
          ) : (
            <>
              free AI {subscription.remaining === 1 ? 'request' : 'requests'} left
              <span className="text-slate-400"> · lifetime allowance</span>
            </>
          )}
        </span>
      </div>
      <button
        type="button"
        onClick={() => onOpenUpgrade()}
        className="text-xs font-semibold text-violet-700 hover:text-violet-800 hover:underline whitespace-nowrap"
      >
        {isPremium ? 'Plan details' : 'Upgrade to Premium'}
      </button>
    </div>
  );
}
