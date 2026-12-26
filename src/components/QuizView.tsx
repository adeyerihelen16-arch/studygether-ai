import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Lock,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { requestQuizGeneration, StudyApiError } from '../lib/studyApi';
import {
  SUBJECTS,
  type DifficultyLevel,
  type Quiz,
  type QuizQuestion,
  type SubscriptionStatus,
} from '../types/study';
import { UsageBanner } from './UsageBanner';
import { RetentionMeta } from './RetentionBadge';

interface QuizViewProps {
  isAuthenticated: boolean;
  emailVerified: boolean;
  canSaveToCloud: boolean;
  subscription: SubscriptionStatus | null;
  loadingSubscription?: boolean;
  onUsageUpdate: (next?: SubscriptionStatus) => void;
  onOpenUpgrade: (reason?: string) => void;
  quizzes: Quiz[];
  serverNowMs?: number;
  initialQuiz?: Quiz | null;
  prefill?: { topic: string; subject: string; sourceText: string } | null;
  onClearInitial: () => void;
  onClearPrefill: () => void;
  onRequireAuth: () => void;
  onSaveQuiz: (quiz: {
    title: string;
    subject: string;
    difficulty: DifficultyLevel;
    questions: QuizQuestion[];
    initialScore?: number;
  }) => Promise<string>;
  onRecordAttempt: (quiz: Quiz, scorePct: number) => Promise<void>;
  onDeleteQuiz: (id: string) => Promise<void>;
}

const DIFFICULTIES: DifficultyLevel[] = ['Easy', 'Medium', 'Hard'];

export function QuizView({
  isAuthenticated,
  emailVerified,
  canSaveToCloud,
  subscription,
  loadingSubscription = false,
  onUsageUpdate,
  onOpenUpgrade,
  quizzes,
  serverNowMs,
  initialQuiz,
  prefill,
  onClearInitial,
  onClearPrefill,
  onRequireAuth,
  onSaveQuiz,
  onRecordAttempt,
  onDeleteQuiz,
}: QuizViewProps) {
  const isPremium = subscription?.plan === 'premium';
  const [topic, setTopic] = useState('');
  const [subject, setSubject] = useState<string>('Mathematics');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('Medium');
  const [count, setCount] = useState<number>(5);
  const [sourceText, setSourceText] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Active quiz session state
  const [activeQuiz, setActiveQuiz] = useState<{
    id?: string;
    title: string;
    subject: string;
    difficulty: DifficultyLevel;
    questions: QuizQuestion[];
    savedQuizRef?: Quiz;
  } | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [finished, setFinished] = useState(false);
  const [attemptRecorded, setAttemptRecorded] = useState(false);

  useEffect(() => {
    if (prefill) {
      setTopic(prefill.topic);
      setSubject(prefill.subject || 'General');
      setSourceText(prefill.sourceText.slice(0, 12000));
      onClearPrefill();
    }
  }, [prefill, onClearPrefill]);

  useEffect(() => {
    if (initialQuiz) {
      startQuiz({
        id: initialQuiz.id,
        title: initialQuiz.title,
        subject: initialQuiz.subject,
        difficulty: initialQuiz.difficulty,
        questions: initialQuiz.questions,
        savedQuizRef: initialQuiz,
      });
      onClearInitial();
    }
  }, [initialQuiz, onClearInitial]);

  function startQuiz(q: {
    id?: string;
    title: string;
    subject: string;
    difficulty: DifficultyLevel;
    questions: QuizQuestion[];
    savedQuizRef?: Quiz;
  }) {
    setActiveQuiz(q);
    setCurrentIdx(0);
    setSelectedOption(null);
    setAnswers({});
    setFinished(false);
    setAttemptRecorded(false);
    setError('');
  }

  async function handleGenerate(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!topic.trim() && !sourceText.trim()) {
      setError('Enter a quiz topic or paste notes first.');
      return;
    }
    if (difficulty === 'Hard' && !isPremium) {
      onOpenUpgrade('Hard difficulty quizzes are a Premium feature.');
      return;
    }
    if (count > 5 && !isPremium) {
      onOpenUpgrade('Quizzes with more than 5 questions require Premium.');
      return;
    }
    setLoading(true);
    try {
      const data = await requestQuizGeneration({
        topic: topic.trim(),
        subject,
        difficulty,
        count,
        sourceText: sourceText.trim() || undefined,
      });
      onUsageUpdate(data.usage);
      startQuiz({
        title: data.title,
        subject: data.subject,
        difficulty: data.difficulty,
        questions: data.questions,
      });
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
      setError(err instanceof Error ? err.message : 'Failed to generate quiz.');
    } finally {
      setLoading(false);
    }
  }

  function handleSelectOption(optIndex: number) {
    if (selectedOption !== null) return;
    setSelectedOption(optIndex);
    setAnswers((prev) => ({ ...prev, [currentIdx]: optIndex }));
  }

  async function handleNext() {
    if (!activeQuiz) return;
    if (currentIdx + 1 < activeQuiz.questions.length) {
      const next = currentIdx + 1;
      setCurrentIdx(next);
      setSelectedOption(answers[next] ?? null);
    } else {
      setFinished(true);
      const totalCorrect = activeQuiz.questions.reduce(
        (sum, q, i) => sum + (answers[i] === q.correctIndex ? 1 : 0),
        0
      );
      const pct = Math.round((totalCorrect / activeQuiz.questions.length) * 100);
      if (activeQuiz.savedQuizRef && isAuthenticated && canSaveToCloud && !attemptRecorded) {
        setAttemptRecorded(true);
        await onRecordAttempt(activeQuiz.savedQuizRef, pct).catch(() => {});
      }
    }
  }

  async function handleSaveActive() {
    if (!activeQuiz) return;
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!canSaveToCloud) {
      setError('Please verify your email address from the Dashboard to save quizzes.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const totalCorrect = activeQuiz.questions.reduce(
        (sum, q, i) => sum + (answers[i] === q.correctIndex ? 1 : 0),
        0
      );
      const pct = Math.round((totalCorrect / activeQuiz.questions.length) * 100);
      const id = await onSaveQuiz({
        title: activeQuiz.title,
        subject: activeQuiz.subject,
        difficulty: activeQuiz.difficulty,
        questions: activeQuiz.questions,
        initialScore: finished ? pct : undefined,
      });
      setActiveQuiz((prev) =>
        prev
          ? {
              ...prev,
              id,
              savedQuizRef: {
                id,
                ownerId: '',
                title: prev.title,
                subject: prev.subject,
                difficulty: prev.difficulty,
                questionsCount: prev.questions.length,
                questions: prev.questions,
                lastScore: finished ? pct : 0,
                bestScore: finished ? pct : 0,
                attempts: finished ? 1 : 0,
                completed: finished,
              },
            }
          : prev
      );
      setAttemptRecorded(finished);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save quiz.');
    } finally {
      setSaving(false);
    }
  }

  const currentQuestion = activeQuiz?.questions[currentIdx];
  const scoreCount = activeQuiz
    ? activeQuiz.questions.reduce((sum, q, i) => sum + (answers[i] === q.correctIndex ? 1 : 0), 0)
    : 0;
  const scorePct = activeQuiz ? Math.round((scoreCount / activeQuiz.questions.length) * 100) : 0;

  return (
    <div className="space-y-6 pb-10">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Quiz Generator</h1>
        <p className="text-sm text-slate-600 mt-1">
          Build custom practice quizzes with instant explanations and score tracking.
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
            <label htmlFor="quiz-topic" className="block text-xs font-medium text-slate-600 mb-1.5">
              Topic
            </label>
            <input
              id="quiz-topic"
              type="text"
              maxLength={200}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Newton's Laws of Motion"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="quiz-subject" className="block text-xs font-medium text-slate-600 mb-1.5">
                Subject
              </label>
              <select
                id="quiz-subject"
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
              <label htmlFor="quiz-count" className="block text-xs font-medium text-slate-600 mb-1.5">
                Questions
              </label>
              <select
                id="quiz-count"
                value={count}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (val > 5 && !isPremium) {
                    onOpenUpgrade('Quizzes with more than 5 questions require Premium.');
                    return;
                  }
                  setCount(val);
                }}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 outline-none focus:border-blue-500 tabular-nums"
              >
                <option value={5}>5 questions</option>
                <option value={8}>{isPremium ? '8 questions' : '8 questions (Premium)'}</option>
                <option value={10}>{isPremium ? '10 questions' : '10 questions (Premium)'}</option>
                <option value={12}>{isPremium ? '12 questions' : '12 questions (Premium)'}</option>
              </select>
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-600 mb-1.5">Difficulty</span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
              {DIFFICULTIES.map((d) => {
                const locked = d === 'Hard' && !isPremium;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      if (locked) {
                        onOpenUpgrade('Hard difficulty quizzes are a Premium feature.');
                        return;
                      }
                      setDifficulty(d);
                    }}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1 ${
                      difficulty === d ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {locked && <Lock className="w-3 h-3 text-violet-600" />}
                    {d}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="quiz-source" className="block text-xs font-medium text-slate-600 mb-1.5">
              Source notes (optional)
            </label>
            <textarea
              id="quiz-source"
              rows={3}
              maxLength={12000}
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              placeholder="Paste notes to quiz directly from your class material."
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
            className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Building quiz...
              </>
            ) : (
              'Generate quiz'
            )}
          </button>
        </form>

        <div className="lg:col-span-8 space-y-5">
          {activeQuiz && currentQuestion ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <p className="text-xs font-medium text-violet-700">
                    {activeQuiz.subject} · {activeQuiz.difficulty}
                  </p>
                  <h2 className="text-lg font-bold text-slate-900 mt-1">{activeQuiz.title}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveActive()}
                  disabled={saving || Boolean(activeQuiz.id)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {activeQuiz.id ? (
                    <>
                      <BookmarkCheck className="w-3.5 h-3.5" />
                      Saved
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      {saving ? 'Saving...' : 'Save quiz'}
                    </>
                  )}
                </button>
              </div>

              {activeQuiz.id && (
                <RetentionMeta
                  createdAt={activeQuiz.savedQuizRef?.createdAt}
                  expiresAt={activeQuiz.savedQuizRef?.expiresAt}
                  serverNowMs={serverNowMs}
                />
              )}

              {!finished ? (
                <>
                  <div>
                    <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                      <span className="tabular-nums">
                        Question {currentIdx + 1} of {activeQuiz.questions.length}
                      </span>
                      <span className="font-mono tabular-nums">
                        {Math.round(((currentIdx + (selectedOption !== null ? 1 : 0)) / activeQuiz.questions.length) * 100)}%
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-blue-600 to-violet-600 transition-all"
                        style={{
                          width: `${((currentIdx + (selectedOption !== null ? 1 : 0)) / activeQuiz.questions.length) * 100}%`,
                        }}
                      />
                    </div>
                  </div>

                  <p className="text-base sm:text-lg font-semibold text-slate-900 leading-snug">
                    {currentQuestion.question}
                  </p>

                  <div className="space-y-2.5">
                    {currentQuestion.options.map((opt, i) => {
                      const isPicked = selectedOption === i;
                      const isCorrect = i === currentQuestion.correctIndex;
                      const revealed = selectedOption !== null;
                      let classes =
                        'border-slate-200 bg-white hover:border-blue-300 hover:bg-slate-50 text-slate-800';
                      if (revealed) {
                        if (isCorrect) {
                          classes = 'border-emerald-500 bg-emerald-50 text-emerald-950';
                        } else if (isPicked && !isCorrect) {
                          classes = 'border-red-400 bg-red-50 text-red-950';
                        } else {
                          classes = 'border-slate-200 bg-slate-50 text-slate-500';
                        }
                      }
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => handleSelectOption(i)}
                          disabled={revealed}
                          className={`w-full min-h-[52px] text-left px-4 py-3 rounded-xl border transition-colors flex items-center justify-between gap-3 ${classes}`}
                        >
                          <span className="flex items-start gap-3 text-sm font-medium">
                            <span className="font-mono text-xs uppercase text-slate-500 mt-0.5 shrink-0">
                              {String.fromCharCode(65 + i)}.
                            </span>
                            <span>{opt}</span>
                          </span>
                          {revealed && isCorrect && (
                            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                          )}
                          {revealed && isPicked && !isCorrect && (
                            <XCircle className="w-5 h-5 text-red-500 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {selectedOption !== null && (
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                      <div>
                        <p
                          className={`text-xs font-semibold mb-1 ${
                            selectedOption === currentQuestion.correctIndex
                              ? 'text-emerald-700'
                              : 'text-red-700'
                          }`}
                        >
                          {selectedOption === currentQuestion.correctIndex
                            ? 'Correct'
                            : 'Not quite — here is why'}
                        </p>
                        <p className="text-sm text-slate-700 leading-relaxed">
                          {currentQuestion.explanation}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleNext()}
                        className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-1.5"
                      >
                        {currentIdx + 1 < activeQuiz.questions.length ? 'Next question' : 'See results'}
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-6">
                  <div className="text-center py-4">
                    <p className="text-xs font-medium text-indigo-600">Quiz complete</p>
                    <p className="font-mono tabular-nums text-5xl font-bold text-slate-900 mt-1">
                      {scorePct}%
                    </p>
                    <p className="text-sm text-slate-600 mt-2 tabular-nums">
                      You answered {scoreCount} out of {activeQuiz.questions.length} correctly.
                    </p>
                    <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => startQuiz(activeQuiz)}
                        className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2"
                      >
                        <RotateCcw className="w-4 h-4" />
                        Retake quiz
                      </button>
                      {!activeQuiz.id && (
                        <button
                          type="button"
                          onClick={() => void handleSaveActive()}
                          disabled={saving}
                          className="min-h-[44px] px-5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold"
                        >
                          {saving ? 'Saving...' : 'Save score to Dashboard'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="border-t border-slate-100 pt-4 space-y-3">
                    <h3 className="text-sm font-bold text-slate-900">Review answers</h3>
                    {activeQuiz.questions.map((q, i) => {
                      const ok = answers[i] === q.correctIndex;
                      return (
                        <div
                          key={i}
                          className="rounded-xl border border-slate-200 p-4 space-y-1.5"
                        >
                          <div className="flex items-start gap-2">
                            {ok ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            ) : (
                              <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                            )}
                            <p className="text-sm font-semibold text-slate-900">{q.question}</p>
                          </div>
                          <p className="text-xs text-slate-600 pl-6">
                            Correct answer: <strong className="text-slate-900">{q.options[q.correctIndex]}</strong>
                          </p>
                          <p className="text-xs text-slate-500 pl-6">{q.explanation}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
              <h2 className="text-base font-bold text-slate-900">Ready to test yourself?</h2>
              <p className="text-sm text-slate-500 mt-1.5 max-w-md mx-auto">
                Pick a topic and difficulty on the left to start an interactive multiple-choice quiz.
              </p>
            </div>
          )}

          {quizzes.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Saved quizzes</h3>
                <span className="text-xs text-slate-400 tabular-nums">{quizzes.length}</span>
              </div>
              <div className="divide-y divide-slate-100">
                {quizzes.map((q) => (
                  <div key={q.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        startQuiz({
                          id: q.id,
                          title: q.title,
                          subject: q.subject,
                          difficulty: q.difficulty,
                          questions: q.questions,
                          savedQuizRef: q,
                        })
                      }
                      className="text-left min-w-0 flex-1"
                    >
                      <p className="text-sm font-medium text-slate-900 truncate">{q.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {q.subject} · {q.difficulty} · {q.questionsCount} Qs
                        {q.completed ? ` · Best ${q.bestScore}%` : ''}
                      </p>
                      <RetentionMeta
                        createdAt={q.createdAt}
                        expiresAt={q.expiresAt}
                        serverNowMs={serverNowMs}
                        compact
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteQuiz(q.id)}
                      aria-label="Delete quiz"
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
