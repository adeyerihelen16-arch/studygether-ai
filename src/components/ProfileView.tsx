import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Crown,
  KeyRound,
  Loader2,
  LogOut,
  MailCheck,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  adminListSubscriptions,
  adminSetUserPlan,
  cancelSubscription,
  fetchBillingHistory,
  type AdminSubscriptionRow,
} from '../lib/studyApi';
import {
  SCHOOL_LEVELS,
  type PaymentHistoryItem,
  type PlanTier,
  type SchoolLevel,
  type SubscriptionStatus,
  type UserProfile,
} from '../types/study';
import { formatBillingDate, formatMoney } from './UpgradeModal';

interface ProfileViewProps {
  profile: UserProfile | null;
  email: string;
  emailVerified: boolean;
  subscription: SubscriptionStatus | null;
  onOpenUpgrade: (reason?: string) => void;
  onRefreshSubscription: () => Promise<void>;
  hasPasswordProvider: boolean;
  onSaveProfile: (updates: {
    displayName: string;
    schoolLevel: SchoolLevel;
    goal: string;
  }) => Promise<void>;
  onResetPassword: (email: string) => Promise<void>;
  onResendVerification: () => Promise<void>;
  onRefreshVerification: () => Promise<boolean>;
  onLogout: () => Promise<void>;
}

export function ProfileView({
  profile,
  email,
  emailVerified,
  subscription,
  onOpenUpgrade,
  onRefreshSubscription,
  hasPasswordProvider,
  onSaveProfile,
  onResetPassword,
  onResendVerification,
  onRefreshVerification,
  onLogout,
}: ProfileViewProps) {
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [schoolLevel, setSchoolLevel] = useState<SchoolLevel>(profile?.schoolLevel || 'University');
  const [goal, setGoal] = useState(profile?.goal || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState('');

  // Billing history & cancellation state
  const [payments, setPayments] = useState<PaymentHistoryItem[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelNotice, setCancelNotice] = useState('');
  const [cancelError, setCancelError] = useState('');

  // Admin plan management state (shown only when backend confirms isAdmin)
  const [adminUsers, setAdminUsers] = useState<AdminSubscriptionRow[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [adminBusyUid, setAdminBusyUid] = useState('');

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName || '');
      setSchoolLevel(profile.schoolLevel || 'University');
      setGoal(profile.goal || '');
    }
  }, [profile]);

  async function loadAdminUsers() {
    setAdminLoading(true);
    setAdminError('');
    try {
      const res = await adminListSubscriptions();
      setAdminUsers(res.users);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Could not load student accounts.');
    } finally {
      setAdminLoading(false);
    }
  }

  async function loadBillingHistory() {
    if (!emailVerified) return;
    setPaymentsLoading(true);
    setPaymentsError('');
    try {
      const res = await fetchBillingHistory();
      setPayments(res.payments || []);
    } catch (err) {
      setPaymentsError(err instanceof Error ? err.message : 'Could not load payment history.');
    } finally {
      setPaymentsLoading(false);
    }
  }

  useEffect(() => {
    if (emailVerified) {
      void loadBillingHistory();
    }
  }, [emailVerified, subscription?.plan, subscription?.subscriptionStatus]);

  useEffect(() => {
    if (subscription?.isAdmin) {
      void loadAdminUsers();
    }
  }, [subscription?.isAdmin]);

  async function handleCancelSubscription() {
    setCancelling(true);
    setCancelError('');
    setCancelNotice('');
    try {
      await cancelSubscription();
      setConfirmCancel(false);
      setCancelNotice(
        'Your subscription has been cancelled. You will keep Premium access until the end of your paid billing period.'
      );
      await onRefreshSubscription();
      await loadBillingHistory();
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'Could not cancel subscription.');
    } finally {
      setCancelling(false);
    }
  }

  async function handleAdminTogglePlan(targetUid: string, nextPlan: PlanTier) {
    setAdminBusyUid(targetUid);
    setAdminError('');
    try {
      await adminSetUserPlan(targetUid, nextPlan);
      await loadAdminUsers();
      await onRefreshSubscription();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Could not update student plan.');
    } finally {
      setAdminBusyUid('');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSaved(false);
    if (!emailVerified) {
      setError('Verify your email first to save profile changes to the cloud.');
      return;
    }
    setSaving(true);
    try {
      await onSaveProfile({ displayName, schoolLevel, goal });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePasswordReset() {
    setResetError('');
    setResetSent(false);
    setResetting(true);
    try {
      await onResetPassword(email);
      setResetSent(true);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Could not send reset email.');
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="max-w-xl mx-auto space-y-6 pb-10">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Account & preferences</h1>
        <p className="text-sm text-slate-600 mt-1">
          Manage your private student profile, security, and learning goal.
        </p>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 truncate">{profile?.displayName || 'Student'}</p>
            <p className="text-xs text-slate-500 truncate">{email}</p>
          </div>
          <span
            className={`text-xs font-semibold whitespace-nowrap ${
              emailVerified ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {emailVerified ? 'Verified' : 'Unverified'}
          </span>
        </div>

        {!emailVerified && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-900">
              <MailCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Please verify your email address so your study records sync securely across devices.</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void onResendVerification()}
                className="min-h-[40px] px-3.5 rounded-xl bg-white border border-amber-200 text-amber-900 text-xs font-semibold"
              >
                Resend email
              </button>
              <button
                type="button"
                onClick={() => void onRefreshVerification()}
                className="min-h-[40px] px-3.5 rounded-xl bg-amber-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                I have verified
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="prof-name" className="block text-xs font-medium text-slate-600 mb-1.5">
              Display name
            </label>
            <input
              id="prof-name"
              type="text"
              maxLength={80}
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label htmlFor="prof-level" className="block text-xs font-medium text-slate-600 mb-1.5">
              Academic level
            </label>
            <select
              id="prof-level"
              value={schoolLevel}
              onChange={(e) => setSchoolLevel(e.target.value as SchoolLevel)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 outline-none focus:border-blue-500"
            >
              {SCHOOL_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="prof-goal" className="block text-xs font-medium text-slate-600 mb-1.5">
              Current study goal
            </label>
            <textarea
              id="prof-goal"
              rows={3}
              maxLength={200}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="What are you working toward this term?"
              className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none focus:border-blue-500 resize-y"
            />
          </div>

          {error && <p className="text-xs text-red-600">{error}</p>}
          {saved && (
            <p className="text-xs text-emerald-700 font-medium inline-flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5" />
              Profile saved
            </p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        </form>
      </div>

      {/* Plan & Monthly Allowance */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                subscription?.plan === 'premium'
                  ? 'bg-violet-50 text-violet-700'
                  : 'bg-blue-50 text-blue-600'
              }`}
            >
              {subscription?.plan === 'premium' ? (
                <Sparkles className="w-4 h-4" />
              ) : (
                <Crown className="w-4 h-4" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {subscription
                  ? `${subscription.planLabel} Plan${
                      subscription.billingInterval
                        ? ` · ${subscription.billingInterval === 'yearly' ? 'Yearly' : 'Monthly'}`
                        : ''
                    }`
                  : 'Subscription plan'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {subscription ? (
                  subscription.plan === 'premium' ? (
                    `${subscription.remaining} of ${subscription.limit} AI requests remaining this billing month · resets ${formatBillingDate(
                      subscription.billingPeriodEnd || subscription.resetAt
                    )}`
                  ) : subscription.remaining > 0 ? (
                    `${subscription.remaining} of ${subscription.limit} free AI ${
                      subscription.remaining === 1 ? 'request' : 'requests'
                    } remaining (lifetime allowance)`
                  ) : (
                    `Free allowance ended (${subscription.used}/${subscription.limit} used). Upgrade to Premium for 100 requests per billing month.`
                  )
                ) : (
                  'Sign in with a verified email to track your AI request allowance.'
                )}
              </p>
              {subscription?.plan === 'premium' && subscription.currentPeriodEnd && (
                <p className="text-[11px] text-slate-500 mt-1">
                  {subscription.cancelAtPeriodEnd
                    ? `Cancelled — Premium access continues until ${formatBillingDate(
                        subscription.currentPeriodEnd
                      )}.`
                    : `Current paid period ends ${formatBillingDate(
                        subscription.currentPeriodEnd
                      )}.`}
                </p>
              )}
              {subscription?.subscriptionStatus === 'past_due' && (
                <p className="text-[11px] text-amber-700 font-medium mt-1">
                  Your last renewal payment failed. Please renew to avoid losing Premium access.
                </p>
              )}
              {subscription?.subscriptionStatus === 'expired' && subscription.plan === 'free' && (
                <p className="text-[11px] text-slate-600 mt-1">
                  Your previous Premium subscription has expired. Renew anytime to restore Premium access.
                </p>
              )}
            </div>
          </div>
          {subscription && (
            <span
              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0 ${
                subscription.plan === 'premium'
                  ? subscription.cancelAtPeriodEnd
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-violet-100 text-violet-700'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {subscription.plan === 'premium'
                ? subscription.cancelAtPeriodEnd
                  ? 'Cancelling'
                  : 'Active'
                : 'Free'}
            </span>
          )}
        </div>

        {cancelNotice && (
          <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            {cancelNotice}
          </p>
        )}
        {cancelError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{cancelError}</span>
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenUpgrade()}
            className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 text-white text-xs font-semibold transition-all"
          >
            {subscription?.plan === 'premium' ? 'Manage / Switch plan' : 'View pricing & upgrade'}
          </button>

          {subscription?.hasActiveProviderSubscription &&
            !subscription.cancelAtPeriodEnd &&
            !confirmCancel && (
              <button
                type="button"
                onClick={() => setConfirmCancel(true)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 hover:border-red-200 hover:bg-red-50 text-slate-700 hover:text-red-700 text-xs font-semibold transition-colors"
              >
                Cancel subscription
              </button>
            )}
        </div>

        {confirmCancel && (
          <div className="rounded-xl bg-red-50 border border-red-200 p-4 space-y-3">
            <p className="text-xs text-red-900">
              Are you sure you want to cancel your Flutterwave Premium subscription? You will keep
              Premium access until{' '}
              <strong>{formatBillingDate(subscription?.currentPeriodEnd)}</strong>, after which your
              account will return to Free without resetting your lifetime free usage.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void handleCancelSubscription()}
                className="min-h-[38px] px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {cancelling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Confirm cancellation
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setConfirmCancel(false)}
                className="min-h-[38px] px-3.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold"
              >
                Keep Premium
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Billing & Payment History */}
      {emailVerified && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-blue-600" />
              <h2 className="text-sm font-bold text-slate-900">Billing &amp; payment history</h2>
            </div>
            <button
              type="button"
              onClick={() => void loadBillingHistory()}
              disabled={paymentsLoading}
              className="min-h-[34px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${paymentsLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          {paymentsError && <p className="text-xs text-red-600">{paymentsError}</p>}
          {paymentsLoading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Loading payment records...
            </div>
          ) : payments.length === 0 ? (
            <p className="text-xs text-slate-500">
              No Flutterwave payments recorded for your account yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {payments.map((p) => {
                const badgeClass =
                  p.status === 'successful'
                    ? 'bg-emerald-100 text-emerald-800'
                    : p.status === 'pending'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-red-100 text-red-800';
                return (
                  <div
                    key={p.txRef}
                    className="px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900">
                        Premium {p.planInterval === 'yearly' ? 'Yearly' : 'Monthly'}
                        {p.isRenewal ? ' (Renewal)' : ''} ·{' '}
                        <span className="font-mono tabular-nums">
                          {formatMoney(p.paidAmount ?? p.expectedAmount, p.paidCurrency ?? p.expectedCurrency)}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums truncate">
                        Base ${p.baseAmountUsd.toFixed(2)} USD ·{' '}
                        {new Date(p.createdAt).toLocaleDateString()} · Ref: {p.txRef}
                      </p>
                      {p.failureReason && (
                        <p className="text-[11px] text-red-600 mt-0.5">{p.failureReason}</p>
                      )}
                    </div>
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full capitalize self-start sm:self-center shrink-0 ${badgeClass}`}
                    >
                      {p.status}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Admin Plan Manager (only visible to server-verified admins) */}
      {subscription?.isAdmin && (
        <div className="bg-white rounded-2xl border border-indigo-200 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-600" />
              <h2 className="text-sm font-bold text-slate-900">Admin plan manager</h2>
            </div>
            <button
              type="button"
              onClick={() => void loadAdminUsers()}
              disabled={adminLoading}
              className="min-h-[34px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${adminLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          {adminError && <p className="text-xs text-red-600">{adminError}</p>}
          {adminLoading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Loading tracked accounts...
            </div>
          ) : adminUsers.length === 0 ? (
            <p className="text-xs text-slate-500">No student accounts recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {adminUsers.map((row) => (
                <div
                  key={row.uid}
                  className="px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {row.email || row.uid}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {row.plan === 'premium'
                        ? `Premium${row.billingInterval ? ` (${row.billingInterval})` : ''} · ${row.used}/${row.limit} this month (${row.lifetimeUsed} total)`
                        : `Free · ${row.lifetimeUsed}/${row.limit} lifetime used`}
                      {row.allowlisted ? ' · allowlisted' : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={row.allowlisted || adminBusyUid === row.uid}
                    onClick={() =>
                      void handleAdminTogglePlan(
                        row.uid,
                        row.plan === 'premium' ? 'free' : 'premium'
                      )
                    }
                    className="min-h-[34px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {adminBusyUid === row.uid
                      ? 'Saving...'
                      : row.allowlisted
                      ? 'Env managed'
                      : row.plan === 'premium'
                      ? 'Set Free'
                      : 'Grant Premium'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Password Security Section */}
      {hasPasswordProvider && email && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Password & security</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Receive a secure link at {email} to update your password.
              </p>
            </div>
          </div>

          {resetError && <p className="text-xs text-red-600">{resetError}</p>}
          {resetSent && (
            <p className="text-xs text-emerald-700 font-medium">
              Password reset link sent to your email inbox.
            </p>
          )}

          <button
            type="button"
            onClick={() => void handlePasswordReset()}
            disabled={resetting}
            className="min-h-[42px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors disabled:opacity-60"
          >
            {resetting ? 'Sending...' : 'Send password reset link'}
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => void onLogout()}
        className="w-full min-h-[48px] rounded-2xl bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-700 text-slate-700 text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
      >
        <LogOut className="w-4 h-4" />
        Sign out
      </button>
    </div>
  );
}
