import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarCheck,
  Clock,
  Crown,
  HelpCircle,
  Layers,
  ListChecks,
  MailCheck,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import {
  daysUntil,
  RETENTION_DAYS,
  timestampToMillis,
  type AppView,
  type ExamPlan,
  type FlashcardDeck,
  type HomeworkSession,
  type Quiz,
  type StudyNote,
  type SubscriptionStatus,
  type TimestampValue,
  type UserProfile,
} from '../types/study';
import { formatBillingDate } from './UpgradeModal';
import { RetentionMeta } from './RetentionBadge';

interface DashboardViewProps {
  profile: UserProfile | null;
  emailVerified: boolean;
  subscription?: SubscriptionStatus | null;
  loadingSubscription?: boolean;
  onOpenUpgrade: (reason?: string) => void;
  onResendVerification: () => Promise<void>;
  onRefreshVerification: () => Promise<boolean>;
  notes: StudyNote[];
  quizzes: Quiz[];
  decks: FlashcardDeck[];
  examPlans: ExamPlan[];
  homework: HomeworkSession[];
  loadingData: boolean;
  dataError?: string;
  retentionNotice?: string;
  serverNowMs?: number;
  onRetryLoad?: () => void;
  onNavigate: (view: AppView) => void;
  onOpenNote: (note: StudyNote) => void;
  onOpenQuiz: (quiz: Quiz) => void;
  onOpenDeck: (deck: FlashcardDeck) => void;
  onOpenExam: (plan: ExamPlan) => void;
  onOpenHomework: (session: HomeworkSession) => void;
}

export function DashboardView({
  profile,
  emailVerified,
  subscription,
  loadingSubscription = false,
  onOpenUpgrade,
  onResendVerification,
  onRefreshVerification,
  notes,
  quizzes,
  decks,
  examPlans,
  homework,
  loadingData,
  dataError,
  retentionNotice,
  serverNowMs,
  onRetryLoad,
  onNavigate,
  onOpenNote,
  onOpenQuiz,
  onOpenDeck,
  onOpenExam,
  onOpenHomework,
}: DashboardViewProps) {
  const firstName = (profile?.displayName || 'Student').split(' ')[0];
  const completedQuizzes = quizzes.filter((q) => q.completed);
  const avgQuizScore =
    completedQuizzes.length > 0
      ? Math.round(
          completedQuizzes.reduce((sum, q) => sum + (q.bestScore || 0), 0) / completedQuizzes.length
        )
      : null;
  const masteredCards = decks.reduce((sum, d) => sum + (d.masteredCount || 0), 0);
  const totalCards = decks.reduce((sum, d) => sum + (d.cardsCount || 0), 0);

  const upcomingPlan = [...examPlans].sort((a, b) => a.examDate.localeCompare(b.examDate))[0] || null;
  const upcomingDays = upcomingPlan ? daysUntil(upcomingPlan.examDate) : 0;
  const upcomingPct =
    upcomingPlan && upcomingPlan.totalTasks > 0
      ? Math.round((upcomingPlan.completedTasks / upcomingPlan.totalTasks) * 100)
      : 0;

  type RecentItem = {
    id: string;
    kind: 'Note' | 'Quiz' | 'Flashcards' | 'Exam Plan' | 'Homework';
    title: string;
    subtitle: string;
    createdAt?: TimestampValue;
    expiresAt?: TimestampValue;
    sortMs: number;
    onOpen: () => void;
  };

  const recentItems: RecentItem[] = [
    ...notes.map((n) => ({
      id: `note-${n.id}`,
      kind: 'Note' as const,
      title: n.title,
      subtitle: `${n.subject} · ${n.keyPoints.length} key points`,
      createdAt: n.createdAt,
      expiresAt: n.expiresAt,
      sortMs: timestampToMillis(n.updatedAt) ?? timestampToMillis(n.createdAt) ?? 0,
      onOpen: () => onOpenNote(n),
    })),
    ...quizzes.map((q) => ({
      id: `quiz-${q.id}`,
      kind: 'Quiz' as const,
      title: q.title,
      subtitle: q.completed
        ? `${q.subject} · Best ${q.bestScore}%`
        : `${q.subject} · ${q.questionsCount} questions`,
      createdAt: q.createdAt,
      expiresAt: q.expiresAt,
      sortMs: timestampToMillis(q.updatedAt) ?? timestampToMillis(q.createdAt) ?? 0,
      onOpen: () => onOpenQuiz(q),
    })),
    ...decks.map((d) => ({
      id: `deck-${d.id}`,
      kind: 'Flashcards' as const,
      title: d.title,
      subtitle: `${d.subject} · ${d.masteredCount}/${d.cardsCount} mastered`,
      createdAt: d.createdAt,
      expiresAt: d.expiresAt,
      sortMs: timestampToMillis(d.updatedAt) ?? timestampToMillis(d.createdAt) ?? 0,
      onOpen: () => onOpenDeck(d),
    })),
    ...examPlans.map((p) => ({
      id: `plan-${p.id}`,
      kind: 'Exam Plan' as const,
      title: p.examTitle,
      subtitle: `${p.subject} · ${p.completedTasks}/${p.totalTasks} tasks done`,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt,
      sortMs: timestampToMillis(p.updatedAt) ?? timestampToMillis(p.createdAt) ?? 0,
      onOpen: () => onOpenExam(p),
    })),
    ...homework.map((h) => ({
      id: `hw-${h.id}`,
      kind: 'Homework' as const,
      title: h.question.length > 70 ? `${h.question.slice(0, 70)}...` : h.question,
      subtitle: `${h.subject} · ${h.mode}`,
      createdAt: h.createdAt,
      expiresAt: h.expiresAt,
      sortMs: timestampToMillis(h.updatedAt) ?? timestampToMillis(h.createdAt) ?? 0,
      onOpen: () => onOpenHomework(h),
    })),
  ]
    .sort((a, b) => b.sortMs - a.sortMs)
    .slice(0, 8);

  const quickActions = [
    {
      view: 'homework' as AppView,
      label: 'Homework Helper',
      hint: 'Solve or get hints',
      icon: HelpCircle,
      style: 'bg-blue-50 text-blue-600',
    },
    {
      view: 'notes' as AppView,
      label: 'Study Notes',
      hint: 'Summarize any topic',
      icon: BookOpen,
      style: 'bg-indigo-50 text-indigo-600',
    },
    {
      view: 'quiz' as AppView,
      label: 'Quiz Generator',
      hint: 'Test yourself now',
      icon: ListChecks,
      style: 'bg-violet-50 text-violet-600',
    },
    {
      view: 'flashcards' as AppView,
      label: 'Flashcards',
      hint: 'Flip & master terms',
      icon: Layers,
      style: 'bg-blue-50 text-blue-700',
    },
  ];

  return (
    <div className="space-y-8 pb-8">
      {!emailVerified && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <MailCheck className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-blue-950">Verify your email to save to the cloud</p>
              <p className="text-xs text-blue-800 mt-0.5">
                Check your inbox for a verification link, then tap refresh to unlock syncing across devices.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void onResendVerification()}
              className="min-h-[40px] px-3.5 rounded-xl bg-white border border-blue-200 text-blue-700 text-xs font-semibold hover:bg-blue-100/50 transition-colors whitespace-nowrap"
            >
              Resend link
            </button>
            <button
              type="button"
              onClick={() => void onRefreshVerification()}
              className="min-h-[40px] px-3.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>
      )}

      {dataError && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-red-800">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <span>{dataError}</span>
          </div>
          {onRetryLoad && (
            <button
              type="button"
              onClick={onRetryLoad}
              className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Retry sync
            </button>
          )}
        </div>
      )}

      {retentionNotice && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-2.5 text-sm text-amber-900">
          <Clock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <span>{retentionNotice}</span>
        </div>
      )}

      {/* Greeting + Upcoming Exam Banner */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-center">
          <p className="text-xs font-medium text-indigo-600 mb-1.5">
            {profile?.schoolLevel || 'Student'} workspace
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
            Welcome back, {firstName}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 mt-2 max-w-xl">
            {profile?.goal || 'Pick a study tool below to continue building momentum today.'}
          </p>
        </div>

        <div className="lg:col-span-5">
          {upcomingPlan ? (
            <button
              type="button"
              onClick={() => onOpenExam(upcomingPlan)}
              className="w-full h-full text-left rounded-2xl bg-gradient-to-br from-blue-600 via-indigo-600 to-violet-700 text-white p-5 sm:p-6 flex flex-col justify-between transition-opacity hover:opacity-95"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-blue-100 font-medium">Next exam</p>
                  <h2 className="text-lg font-bold mt-1">{upcomingPlan.examTitle}</h2>
                  <p className="text-xs text-blue-100 mt-0.5">
                    {upcomingPlan.subject} · {upcomingPlan.examDate}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono tabular-nums text-2xl font-bold leading-none">
                    {upcomingDays}
                  </div>
                  <div className="text-[11px] text-blue-100 mt-1">
                    {upcomingDays === 1 ? 'day left' : 'days left'}
                  </div>
                </div>
              </div>

              <div className="mt-5">
                <div className="flex items-center justify-between text-xs text-blue-100 mb-1.5">
                  <span>Preparation progress</span>
                  <span className="font-mono tabular-nums font-semibold text-white">{upcomingPct}%</span>
                </div>
                <div className="h-2 rounded-full bg-white/20 overflow-hidden">
                  <div
                    className="h-full bg-white rounded-full transition-all"
                    style={{ width: `${upcomingPct}%` }}
                  />
                </div>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('exam')}
              className="w-full h-full text-left rounded-2xl bg-white border border-slate-200 hover:border-blue-300 p-5 sm:p-6 flex flex-col justify-between transition-colors"
            >
              <div>
                <div className="w-10 h-10 rounded-xl bg-purple-50 text-violet-700 flex items-center justify-center mb-3">
                  <CalendarCheck className="w-5 h-5" />
                </div>
                <h2 className="text-base font-bold text-slate-900">Have an upcoming exam?</h2>
                <p className="text-sm text-slate-600 mt-1">
                  Create a realistic study schedule with countdown tracking and daily tasks.
                </p>
              </div>
              <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-blue-600">
                Build exam plan
                <ArrowRight className="w-4 h-4" />
              </span>
            </button>
          )}
        </div>
      </section>

      {/* Plan & Daily AI Allowance */}
      {emailVerified && (
        <section className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                subscription?.plan === 'premium'
                  ? 'bg-violet-50 text-violet-700'
                  : 'bg-blue-50 text-blue-600'
              }`}
            >
              {subscription?.plan === 'premium' ? (
                <Sparkles className="w-5 h-5" />
              ) : (
                <Crown className="w-5 h-5" />
              )}
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">
                {subscription
                  ? `${subscription.planLabel} Plan${
                      subscription.billingInterval
                        ? ` · ${subscription.billingInterval === 'yearly' ? 'Yearly' : 'Monthly'}`
                        : ''
                    }`
                  : 'AI request allowance'}
              </p>
              <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                {loadingSubscription || !subscription ? (
                  'Checking your AI request allowance...'
                ) : subscription.remaining > 0 ? (
                  subscription.plan === 'premium' ? (
                    <>
                      <strong className="font-semibold text-blue-700">
                        {subscription.remaining} of {subscription.limit}
                      </strong>{' '}
                      AI requests remaining this billing month ·{' '}
                      {subscription.cancelAtPeriodEnd && subscription.currentPeriodEnd
                        ? `cancelled (access until ${formatBillingDate(subscription.currentPeriodEnd)})`
                        : `resets ${formatBillingDate(subscription.billingPeriodEnd || subscription.resetAt)}`}
                    </>
                  ) : (
                    <>
                      <strong className="font-semibold text-blue-700">
                        {subscription.remaining} of {subscription.limit}
                      </strong>{' '}
                      free AI {subscription.remaining === 1 ? 'request' : 'requests'} remaining (lifetime allowance)
                    </>
                  )
                ) : subscription.plan === 'premium' ? (
                  <>
                    Monthly limit reached ({subscription.used}/{subscription.limit}) · resets{' '}
                    {formatBillingDate(subscription.billingPeriodEnd || subscription.resetAt)}
                  </>
                ) : (
                  <>
                    Your 5 lifetime free AI requests have ended ({subscription.used}/{subscription.limit} used). Upgrade to Premium for 100 requests per billing month.
                  </>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenUpgrade()}
            className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              subscription?.plan === 'premium'
                ? 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                : 'bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 text-white'
            }`}
          >
            {subscription?.plan === 'premium' ? 'View plan' : 'Upgrade to Premium'}
          </button>
        </section>
      )}

      {/* 4-column Tabular KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Study notes</p>
          <p className="font-mono tabular-nums text-2xl sm:text-3xl font-bold text-slate-900 mt-1">
            {loadingData ? '—' : notes.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">Saved to library</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Quizzes completed</p>
          <p className="font-mono tabular-nums text-2xl sm:text-3xl font-bold text-slate-900 mt-1">
            {loadingData ? '—' : completedQuizzes.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">{quizzes.length} total saved</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Average best score</p>
          <p className="font-mono tabular-nums text-2xl sm:text-3xl font-bold text-blue-600 mt-1">
            {loadingData ? '—' : avgQuizScore === null ? '—' : `${avgQuizScore}%`}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {completedQuizzes.length > 0 ? 'Across completed quizzes' : 'Complete a quiz to track'}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Cards mastered</p>
          <p className="font-mono tabular-nums text-2xl sm:text-3xl font-bold text-violet-700 mt-1">
            {loadingData ? '—' : masteredCards}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {totalCards > 0 ? `of ${totalCards} flashcards` : 'No decks yet'}
          </p>
        </div>
      </section>

      {/* Quick Actions */}
      <section>
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="text-lg font-bold text-slate-900">Start studying</h2>
          <button
            type="button"
            onClick={() => onNavigate('exam')}
            className="text-xs font-semibold text-blue-600 hover:underline whitespace-nowrap"
          >
            Exam planner
          </button>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {quickActions.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.view}
                type="button"
                onClick={() => onNavigate(action.view)}
                className="text-left bg-white rounded-2xl border border-slate-200 hover:border-blue-300 p-4 sm:p-5 transition-colors flex flex-col gap-3 min-h-[112px]"
              >
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${action.style}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-900">{action.label}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{action.hint}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Activity */}
      <section>
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="text-lg font-bold text-slate-900">Recent study items</h2>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-500 tabular-nums">
              {recentItems.length} {recentItems.length === 1 ? 'item' : 'items'}
            </span>
            {onRetryLoad && (
              <button
                type="button"
                onClick={onRetryLoad}
                disabled={loadingData}
                aria-label="Refresh study records"
                className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>
        </div>

        <div className="mb-3.5 rounded-xl bg-slate-100/80 border border-slate-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-slate-600">
          <Clock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <span>
            Saved study notes, quizzes, flashcards, exam plans, and homework are automatically kept for{' '}
            <strong className="font-semibold text-slate-800">{RETENTION_DAYS} days</strong> from creation, then deleted automatically. Your account, login details, subscription, and AI question allowance are never deleted.
          </span>
        </div>

        {loadingData ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            Loading your study workspace...
          </div>
        ) : recentItems.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
            <h3 className="text-base font-bold text-slate-900">Your study history starts here</h3>
            <p className="text-sm text-slate-500 mt-1 max-w-sm mx-auto">
              Ask the Homework Helper a question or generate your first set of notes to see them saved here.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('notes')}
              className="mt-4 min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors"
            >
              Generate first study note
            </button>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {recentItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onOpen}
                className="w-full text-left px-4 sm:px-5 py-4 hover:bg-slate-50 transition-colors flex items-center justify-between gap-4 min-h-[64px]"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900 truncate">{item.title}</p>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {item.kind} · {item.subtitle}
                  </p>
                  <RetentionMeta
                    createdAt={item.createdAt}
                    expiresAt={item.expiresAt}
                    serverNowMs={serverNowMs}
                    compact
                  />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
