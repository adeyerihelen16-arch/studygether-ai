import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  Circle,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import { requestExamPlan, StudyApiError } from '../lib/studyApi';
import {
  daysUntil,
  SCHOOL_LEVELS,
  SUBJECTS,
  type ExamPlan,
  type ExamTask,
  type SubscriptionStatus,
} from '../types/study';
import { UsageBanner } from './UsageBanner';
import { RetentionMeta } from './RetentionBadge';

interface ExamViewProps {
  isAuthenticated: boolean;
  emailVerified: boolean;
  canSaveToCloud: boolean;
  subscription: SubscriptionStatus | null;
  loadingSubscription?: boolean;
  onUsageUpdate: (next?: SubscriptionStatus) => void;
  onOpenUpgrade: (reason?: string) => void;
  plans: ExamPlan[];
  serverNowMs?: number;
  initialPlan?: ExamPlan | null;
  onClearInitial: () => void;
  onRequireAuth: () => void;
  onSavePlan: (plan: {
    examTitle: string;
    subject: string;
    examDate: string;
    hoursPerDay: number;
    overview: string;
    strategyTips: string[];
    tasks: ExamTask[];
  }) => Promise<string>;
  onUpdateTasks: (planId: string, tasks: ExamTask[]) => Promise<void>;
  onDeletePlan: (id: string) => Promise<void>;
}

function defaultExamDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 14);
  return d.toISOString().slice(0, 10);
}

export function ExamView({
  isAuthenticated,
  emailVerified,
  canSaveToCloud,
  subscription,
  loadingSubscription = false,
  onUsageUpdate,
  onOpenUpgrade,
  plans,
  serverNowMs,
  initialPlan,
  onClearInitial,
  onRequireAuth,
  onSavePlan,
  onUpdateTasks,
  onDeletePlan,
}: ExamViewProps) {
  const [examTitle, setExamTitle] = useState('');
  const [subject, setSubject] = useState<string>('Physics');
  const [examDate, setExamDate] = useState(defaultExamDate);
  const [hoursPerDay, setHoursPerDay] = useState(2);
  const [level, setLevel] = useState('University');
  const [focusAreas, setFocusAreas] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'todo' | 'done'>('all');
  const [customTask, setCustomTask] = useState('');

  const [activePlan, setActivePlan] = useState<{
    id?: string;
    examTitle: string;
    subject: string;
    examDate: string;
    hoursPerDay: number;
    overview: string;
    strategyTips: string[];
    tasks: ExamTask[];
    createdAt?: ExamPlan['createdAt'];
    expiresAt?: ExamPlan['expiresAt'];
  } | null>(null);

  useEffect(() => {
    if (initialPlan) {
      setActivePlan({
        id: initialPlan.id,
        examTitle: initialPlan.examTitle,
        subject: initialPlan.subject,
        examDate: initialPlan.examDate,
        hoursPerDay: initialPlan.hoursPerDay,
        overview: initialPlan.overview,
        strategyTips: initialPlan.strategyTips,
        tasks: initialPlan.tasks,
        createdAt: initialPlan.createdAt,
        expiresAt: initialPlan.expiresAt,
      });
      setFilter('all');
      onClearInitial();
    }
  }, [initialPlan, onClearInitial]);

  async function handleGenerate(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!examTitle.trim() || !examDate) {
      setError('Please enter an exam name and target date.');
      return;
    }
    setLoading(true);
    try {
      const data = await requestExamPlan({
        examTitle: examTitle.trim(),
        subject,
        examDate,
        hoursPerDay,
        focusAreas: focusAreas.trim(),
        level,
      });
      onUsageUpdate(data.usage);
      setActivePlan({ ...data });
      setFilter('all');
    } catch (err) {
      if (err instanceof StudyApiError) {
        onUsageUpdate(err.usage);
        if (err.code === 'AUTH_REQUIRED') {
          onRequireAuth();
          return;
        }
        if (
          err.code === 'FREE_LIMIT_REACHED' ||
          err.code === 'MONTHLY_LIMIT_REACHED' ||
          err.code === 'PREMIUM_FEATURE'
        ) {
          setError(err.message);
          onOpenUpgrade(err.message);
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Failed to build exam plan.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    if (!activePlan) return;
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!canSaveToCloud) {
      setError('Please verify your email address from the Dashboard to save exam plans.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const id = await onSavePlan({
        examTitle: activePlan.examTitle,
        subject: activePlan.subject,
        examDate: activePlan.examDate,
        hoursPerDay: activePlan.hoursPerDay,
        overview: activePlan.overview,
        strategyTips: activePlan.strategyTips,
        tasks: activePlan.tasks,
      });
      setActivePlan((prev) => (prev ? { ...prev, id } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save exam plan.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleTask(taskId: string) {
    if (!activePlan) return;
    const updated = activePlan.tasks.map((t) => (t.id === taskId ? { ...t, done: !t.done } : t));
    setActivePlan({ ...activePlan, tasks: updated });
    if (activePlan.id && isAuthenticated && canSaveToCloud) {
      await onUpdateTasks(activePlan.id, updated).catch(() => {});
    }
  }

  async function handleAddCustomTask(e: FormEvent) {
    e.preventDefault();
    if (!activePlan || !customTask.trim()) return;
    const newTask: ExamTask = {
      id: `task-${Date.now()}`,
      dayLabel: 'Extra',
      title: customTask.trim().slice(0, 160),
      focus: 'Personal review task',
      durationMinutes: 45,
      type: 'Practice',
      done: false,
    };
    const updated = [...activePlan.tasks, newTask].slice(0, 40);
    setActivePlan({ ...activePlan, tasks: updated });
    setCustomTask('');
    if (activePlan.id && isAuthenticated && canSaveToCloud) {
      await onUpdateTasks(activePlan.id, updated).catch(() => {});
    }
  }

  const completed = activePlan ? activePlan.tasks.filter((t) => t.done).length : 0;
  const total = activePlan ? activePlan.tasks.length : 0;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  const filteredTasks = activePlan
    ? activePlan.tasks.filter((t) =>
        filter === 'all' ? true : filter === 'done' ? t.done : !t.done
      )
    : [];

  return (
    <div className="space-y-6 pb-10">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Exam Preparation</h1>
        <p className="text-sm text-slate-600 mt-1">
          Create a focused day-by-day checklist tailored to your exam date and daily study time.
          {subscription?.plan !== 'premium' ? ' Free plans include up to 6 tasks; Premium unlocks up to 14.' : ''}
        </p>
      </div>

      <UsageBanner
        isAuthenticated={isAuthenticated}
        emailVerified={emailVerified}
        subscription={subscription}
        loading={loadingSubscription}
        onRequireAuth={onRequireAuth}
        onOpenUpgrade={onOpenUpgrade}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleGenerate}
          className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
        >
          <div>
            <label htmlFor="exam-title" className="block text-xs font-medium text-slate-600 mb-1.5">
              Exam name
            </label>
            <input
              id="exam-title"
              type="text"
              maxLength={140}
              value={examTitle}
              onChange={(e) => setExamTitle(e.target.value)}
              placeholder="e.g. Calculus II Midterm"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="exam-subject" className="block text-xs font-medium text-slate-600 mb-1.5">
                Subject
              </label>
              <select
                id="exam-subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 outline-none focus:border-blue-500"
              >
                {SUBJECTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="exam-level" className="block text-xs font-medium text-slate-600 mb-1.5">
                Level
              </label>
              <select
                id="exam-level"
                value={level}
                onChange={(e) => setLevel(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 outline-none focus:border-blue-500"
              >
                {SCHOOL_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="exam-date" className="block text-xs font-medium text-slate-600 mb-1.5">
                Exam date
              </label>
              <input
                id="exam-date"
                type="date"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label htmlFor="exam-hours" className="block text-xs font-medium text-slate-600 mb-1.5">
                Hours / day
              </label>
              <input
                id="exam-hours"
                type="number"
                min={0.5}
                max={12}
                step={0.5}
                value={hoursPerDay}
                onChange={(e) => setHoursPerDay(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 outline-none focus:border-blue-500 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label htmlFor="exam-focus" className="block text-xs font-medium text-slate-600 mb-1.5">
              Weak or high-priority topics
            </label>
            <textarea
              id="exam-focus"
              rows={3}
              maxLength={800}
              value={focusAreas}
              onChange={(e) => setFocusAreas(e.target.value)}
              placeholder="e.g. Integration by parts, Taylor series, word problems"
              className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none focus:border-blue-500 resize-y"
            />
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Building study plan...
              </>
            ) : (
              'Create exam plan'
            )}
          </button>
        </form>

        <div className="lg:col-span-8 space-y-5">
          {activePlan ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <p className="text-xs font-medium text-indigo-600 tabular-nums">
                    {activePlan.subject} · {activePlan.examDate} · {daysUntil(activePlan.examDate)} days left
                  </p>
                  <h2 className="text-xl font-bold text-slate-900 mt-1">{activePlan.examTitle}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving || Boolean(activePlan.id)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {activePlan.id ? (
                    <>
                      <BookmarkCheck className="w-3.5 h-3.5" />
                      Saved
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      {saving ? 'Saving...' : 'Save plan'}
                    </>
                  )}
                </button>
              </div>

              {activePlan.id && (
                <RetentionMeta
                  createdAt={activePlan.createdAt}
                  expiresAt={activePlan.expiresAt}
                  serverNowMs={serverNowMs}
                />
              )}

              <p className="text-sm text-slate-700 leading-relaxed">{activePlan.overview}</p>

              {/* Progress */}
              <div>
                <div className="flex items-center justify-between text-xs text-slate-600 mb-1.5">
                  <span className="tabular-nums">
                    {completed} of {total} tasks completed
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-blue-700">{pct}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-blue-600 to-violet-600 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              {activePlan.strategyTips.length > 0 && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <h3 className="text-xs font-semibold text-slate-600 mb-2">Study strategies</h3>
                  <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
                    {activePlan.strategyTips.map((tip, i) => (
                      <li key={i}>{tip}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Filter + Add Task */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                  {(['all', 'todo', 'done'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFilter(tab)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                        filter === tab ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      {tab === 'all' ? 'All' : tab === 'todo' ? 'To do' : 'Done'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {filteredTasks.length === 0 ? (
                  <p className="p-5 text-sm text-slate-500 text-center">No tasks in this view.</p>
                ) : (
                  filteredTasks.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => void toggleTask(task.id)}
                      className="w-full text-left px-4 py-3.5 hover:bg-slate-50 transition-colors flex items-start gap-3"
                    >
                      {task.done ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <Circle className="w-5 h-5 text-slate-300 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-semibold ${
                            task.done ? 'line-through text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {task.title}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">{task.focus}</p>
                        <p className="text-xs text-indigo-600 mt-1 tabular-nums">
                          {task.dayLabel} · {task.type} · {task.durationMinutes} min
                        </p>
                      </div>
                    </button>
                  ))
                )}
              </div>

              <form onSubmit={(e) => void handleAddCustomTask(e)} className="flex gap-2">
                <input
                  type="text"
                  value={customTask}
                  onChange={(e) => setCustomTask(e.target.value)}
                  maxLength={160}
                  placeholder="Add a custom study task..."
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Add
                </button>
              </form>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
              <h2 className="text-base font-bold text-slate-900">Plan your next exam calmly</h2>
              <p className="text-sm text-slate-500 mt-1.5 max-w-md mx-auto">
                Enter your exam title, date, and daily study budget on the left to generate a structured checklist.
              </p>
            </div>
          )}

          {plans.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Saved exam plans</h3>
                <span className="text-xs text-slate-400 tabular-nums">{plans.length}</span>
              </div>
              <div className="divide-y divide-slate-100">
                {plans.map((p) => (
                  <div key={p.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setActivePlan({
                          id: p.id,
                          examTitle: p.examTitle,
                          subject: p.subject,
                          examDate: p.examDate,
                          hoursPerDay: p.hoursPerDay,
                          overview: p.overview,
                          strategyTips: p.strategyTips,
                          tasks: p.tasks,
                          createdAt: p.createdAt,
                          expiresAt: p.expiresAt,
                        });
                        setFilter('all');
                      }}
                      className="text-left min-w-0 flex-1"
                    >
                      <p className="text-sm font-medium text-slate-900 truncate">{p.examTitle}</p>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {p.subject} · {daysUntil(p.examDate)} days left · {p.completedTasks}/{p.totalTasks} done
                      </p>
                      <RetentionMeta
                        createdAt={p.createdAt}
                        expiresAt={p.expiresAt}
                        serverNowMs={serverNowMs}
                        compact
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeletePlan(p.id)}
                      aria-label="Delete exam plan"
                      className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
