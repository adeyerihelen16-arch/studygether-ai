import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Copy,
  ImagePlus,
  Loader2,
  Lock,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { requestHomeworkHelp, StudyApiError } from '../lib/studyApi';
import {
  SCHOOL_LEVELS,
  SUBJECTS,
  type HomeworkMode,
  type HomeworkSession,
  type SubscriptionStatus,
} from '../types/study';
import { MarkdownContent } from './MarkdownContent';
import { UsageBanner } from './UsageBanner';
import { RetentionMeta } from './RetentionBadge';

interface HomeworkViewProps {
  isAuthenticated: boolean;
  emailVerified: boolean;
  canSaveToCloud: boolean;
  subscription: SubscriptionStatus | null;
  loadingSubscription?: boolean;
  onUsageUpdate: (next?: SubscriptionStatus) => void;
  onOpenUpgrade: (reason?: string) => void;
  sessions: HomeworkSession[];
  serverNowMs?: number;
  initialSession?: HomeworkSession | null;
  onClearInitial: () => void;
  onRequireAuth: () => void;
  onSaveSession: (session: {
    question: string;
    subject: string;
    level: string;
    mode: HomeworkMode;
    summary: string;
    solution: string;
    steps: string[];
    finalAnswer: string;
    studyTip: string;
  }) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
}

const MODES: HomeworkMode[] = ['Step-by-step', 'Hint first', 'Concept check'];

export function HomeworkView({
  isAuthenticated,
  emailVerified,
  canSaveToCloud,
  subscription,
  loadingSubscription = false,
  onUsageUpdate,
  onOpenUpgrade,
  sessions,
  serverNowMs,
  initialSession,
  onClearInitial,
  onRequireAuth,
  onSaveSession,
  onDeleteSession,
}: HomeworkViewProps) {
  const isPremium = subscription?.plan === 'premium';
  const [question, setQuestion] = useState('');
  const [subject, setSubject] = useState<string>('Mathematics');
  const [level, setLevel] = useState<string>('High School');
  const [mode, setMode] = useState<HomeworkMode>('Step-by-step');
  const [imageBase64, setImageBase64] = useState<string>('');
  const [imageMimeType, setImageMimeType] = useState<string>('');
  const [imagePreview, setImagePreview] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    question: string;
    subject: string;
    level: string;
    mode: HomeworkMode;
    summary: string;
    solution: string;
    steps: string[];
    finalAnswer: string;
    studyTip: string;
    createdAt?: HomeworkSession['createdAt'];
    expiresAt?: HomeworkSession['expiresAt'];
    isSaved?: boolean;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialSession) {
      setResult({ ...initialSession, isSaved: true });
      setQuestion(initialSession.question);
      setSubject(initialSession.subject);
      setLevel(initialSession.level);
      setMode(initialSession.mode);
      setSavedNotice(false);
      onClearInitial();
    }
  }, [initialSession, onClearInitial]);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3.5 * 1024 * 1024) {
      setError('Please choose an image smaller than 3.5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const parts = dataUrl.split(',');
      if (parts.length === 2) {
        setImagePreview(dataUrl);
        setImageBase64(parts[1]);
        setImageMimeType(file.type || 'image/jpeg');
        setError('');
      }
    };
    reader.readAsDataURL(file);
  }

  function clearImage() {
    setImagePreview('');
    setImageBase64('');
    setImageMimeType('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSavedNotice(false);
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!question.trim() && !imageBase64) {
      setError('Enter a homework problem or attach a photo of it.');
      return;
    }
    if (imageBase64 && !isPremium) {
      onOpenUpgrade('Photo homework analysis is a Premium feature.');
      return;
    }
    if (mode === 'Concept check' && !isPremium) {
      onOpenUpgrade('Concept check deep-dive mode is a Premium feature.');
      return;
    }
    setLoading(true);
    try {
      const data = await requestHomeworkHelp({
        question: question.trim(),
        subject,
        level,
        mode,
        imageBase64: imageBase64 || undefined,
        imageMimeType: imageMimeType || undefined,
      });
      onUsageUpdate(data.usage);
      setResult({
        question: question.trim() || 'Attached homework image problem',
        subject: data.subject,
        level: data.level,
        mode: data.mode,
        summary: data.summary,
        solution: data.solution,
        steps: data.steps,
        finalAnswer: data.finalAnswer,
        studyTip: data.studyTip,
        isSaved: false,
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
      setError(err instanceof Error ? err.message : 'Could not get help right now.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    if (!result) return;
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!canSaveToCloud) {
      setError('Please verify your email address from the Dashboard to save items to your account.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSaveSession({
        question: result.question,
        subject: result.subject,
        level: result.level,
        mode: result.mode,
        summary: result.summary,
        solution: result.solution,
        steps: result.steps,
        finalAnswer: result.finalAnswer,
        studyTip: result.studyTip,
      });
      setResult((prev) => (prev ? { ...prev, isSaved: true } : prev));
      setSavedNotice(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save session.');
    } finally {
      setSaving(false);
    }
  }

  async function handleCopy() {
    if (!result) return;
    const text = `${result.summary}\n\n${result.solution}\n\nFinal answer: ${result.finalAnswer}`;
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="space-y-6 pb-10">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">AI Homework Helper</h1>
        <p className="text-sm text-slate-600 mt-1">
          Paste a problem or upload a photo for clear guidance tailored to your level.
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
        {/* Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="hw-subject" className="block text-xs font-medium text-slate-600 mb-1.5">
                Subject
              </label>
              <select
                id="hw-subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
              >
                {SUBJECTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="hw-level" className="block text-xs font-medium text-slate-600 mb-1.5">
                Level
              </label>
              <select
                id="hw-level"
                value={level}
                onChange={(e) => setLevel(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
              >
                {SCHOOL_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-600 mb-1.5">Help mode</span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
              {MODES.map((m) => {
                const locked = m === 'Concept check' && !isPremium;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      if (locked) {
                        onOpenUpgrade('Concept check deep-dive tutoring mode is a Premium feature.');
                        return;
                      }
                      setMode(m);
                    }}
                    className={`min-h-[40px] px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                      mode === m ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {locked && <Lock className="w-3 h-3 text-violet-600" />}
                    {m}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="hw-question" className="block text-xs font-medium text-slate-600 mb-1.5">
              Your question
            </label>
            <textarea
              id="hw-question"
              rows={5}
              maxLength={2500}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g. Solve 2x^2 - 7x + 3 = 0 and explain how to check the roots."
              className="w-full p-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none focus:border-blue-500 resize-y"
            />
          </div>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
              id="hw-photo-input"
            />
            {imagePreview ? (
              <div className="relative rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
                <img
                  src={imagePreview}
                  alt="Attached homework problem"
                  className="w-full max-h-44 object-contain"
                />
                <button
                  type="button"
                  onClick={clearImage}
                  aria-label="Remove attached image"
                  className="absolute top-2 right-2 w-9 h-9 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-slate-900"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (!isPremium) {
                    onOpenUpgrade('Photo homework analysis is a Premium feature.');
                    return;
                  }
                  fileInputRef.current?.click();
                }}
                className="w-full min-h-[44px] px-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-blue-50/50 hover:border-blue-300 text-slate-700 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {isPremium ? (
                  <ImagePlus className="w-4 h-4 text-blue-600" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-violet-600" />
                )}
                {isPremium
                  ? 'Attach photo of problem (optional)'
                  : 'Attach photo of problem (Premium)'}
              </button>
            )}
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
            className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Working on explanation...
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                Get homework help
              </>
            )}
          </button>
        </form>

        {/* Result Panel */}
        <div className="lg:col-span-7 space-y-5">
          {result ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <p className="text-xs font-medium text-indigo-600">
                    {result.subject} · {result.level} · {result.mode}
                  </p>
                  <h2 className="text-lg font-bold text-slate-900 mt-1">Explanation</h2>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={saving || result.isSaved}
                    className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {result.isSaved ? (
                      <>
                        <BookmarkCheck className="w-3.5 h-3.5" />
                        Saved
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        {saving ? 'Saving...' : 'Save'}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {result.isSaved && (
                <RetentionMeta
                  createdAt={result.createdAt}
                  expiresAt={result.expiresAt}
                  serverNowMs={serverNowMs}
                />
              )}

              {savedNotice && (
                <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  Saved to your Dashboard history for 5 days.
                </p>
              )}

              <div>
                <h3 className="text-xs font-semibold text-slate-500 mb-1">Overview</h3>
                <p className="text-sm text-slate-800 leading-relaxed">{result.summary}</p>
              </div>

              {result.steps.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-2">Key steps</h3>
                  <ol className="space-y-2">
                    {result.steps.map((step, i) => (
                      <li key={i} className="flex items-start gap-3 text-sm text-slate-800">
                        <span className="font-mono tabular-nums text-xs font-semibold text-blue-700 bg-blue-50 w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5">
                          {i + 1}
                        </span>
                        <span className="leading-relaxed">{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100">
                <h3 className="text-xs font-semibold text-slate-500 mb-2">Full walkthrough</h3>
                <MarkdownContent content={result.solution} />
              </div>

              <div className="rounded-xl bg-blue-50 border border-blue-200 p-4">
                <p className="text-xs font-semibold text-blue-800 mb-1">
                  {result.mode === 'Hint first' ? 'Check your thinking' : 'Final answer'}
                </p>
                <p className="text-sm font-semibold text-slate-900">{result.finalAnswer}</p>
              </div>

              {result.studyTip && (
                <div className="rounded-xl bg-violet-50 border border-violet-200 p-4">
                  <p className="text-xs font-semibold text-violet-800 mb-1">Study tip</p>
                  <p className="text-sm text-slate-800">{result.studyTip}</p>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
              <h2 className="text-base font-bold text-slate-900">Ready when you are</h2>
              <p className="text-sm text-slate-500 mt-1.5 max-w-md mx-auto">
                Enter any math, science, essay, or coding question on the left to get a structured explanation with clear steps.
              </p>
            </div>
          )}

          {/* Saved History */}
          {sessions.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Saved questions</h3>
                <span className="text-xs text-slate-400 tabular-nums">{sessions.length}</span>
              </div>
              <div className="divide-y divide-slate-100">
                {sessions.map((s) => (
                  <div key={s.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setResult({ ...s, isSaved: true })}
                      className="text-left min-w-0 flex-1"
                    >
                      <p className="text-sm font-medium text-slate-900 truncate">{s.question}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {s.subject} · {s.mode}
                      </p>
                      <RetentionMeta
                        createdAt={s.createdAt}
                        expiresAt={s.expiresAt}
                        serverNowMs={serverNowMs}
                        compact
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteSession(s.id)}
                      aria-label="Delete saved homework"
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
