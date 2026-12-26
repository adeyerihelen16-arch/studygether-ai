import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkPlus,
  Download,
  Layers,
  ListChecks,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { requestStudyNotes, StudyApiError } from '../lib/studyApi';
import {
  SCHOOL_LEVELS,
  SUBJECTS,
  type StudyNote,
  type SubscriptionStatus,
} from '../types/study';
import { MarkdownContent } from './MarkdownContent';
import { UsageBanner } from './UsageBanner';
import { RetentionMeta } from './RetentionBadge';

interface NotesViewProps {
  isAuthenticated: boolean;
  emailVerified: boolean;
  canSaveToCloud: boolean;
  subscription: SubscriptionStatus | null;
  loadingSubscription?: boolean;
  onUsageUpdate: (next?: SubscriptionStatus) => void;
  onOpenUpgrade: (reason?: string) => void;
  notes: StudyNote[];
  serverNowMs?: number;
  loadingData?: boolean;
  dataError?: string;
  onRetryLoad?: () => void;
  initialNote?: StudyNote | null;
  onClearInitial: () => void;
  onRequireAuth: () => void;
  onSaveNote: (note: {
    title: string;
    subject: string;
    level: string;
    summary: string;
    content: string;
    keyPoints: string[];
  }) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
  onSendToQuiz: (topic: string, subject: string, sourceText: string) => void;
  onSendToFlashcards: (topic: string, subject: string, sourceText: string) => void;
}

export function NotesView({
  isAuthenticated,
  emailVerified,
  canSaveToCloud,
  subscription,
  loadingSubscription = false,
  onUsageUpdate,
  onOpenUpgrade,
  notes,
  serverNowMs,
  loadingData = false,
  dataError = '',
  onRetryLoad,
  initialNote,
  onClearInitial,
  onRequireAuth,
  onSaveNote,
  onDeleteNote,
  onSendToQuiz,
  onSendToFlashcards,
}: NotesViewProps) {
  const [topic, setTopic] = useState('');
  const [subject, setSubject] = useState<string>('Biology');
  const [level, setLevel] = useState<string>('University');
  const [sourceText, setSourceText] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [activeNote, setActiveNote] = useState<{
    title: string;
    subject: string;
    level: string;
    summary: string;
    content: string;
    keyPoints: string[];
    createdAt?: StudyNote['createdAt'];
    expiresAt?: StudyNote['expiresAt'];
    isSaved?: boolean;
  } | null>(null);

  useEffect(() => {
    if (initialNote) {
      setActiveNote({ ...initialNote, isSaved: true });
      setSavedNotice(false);
      onClearInitial();
    }
  }, [initialNote, onClearInitial]);

  async function handleGenerate(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSavedNotice(false);
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!topic.trim() && !sourceText.trim()) {
      setError('Enter a topic or paste your lecture draft to generate notes.');
      return;
    }
    setLoading(true);
    try {
      const data = await requestStudyNotes({
        topic: topic.trim(),
        subject,
        level,
        sourceText: sourceText.trim(),
      });
      onUsageUpdate(data.usage);
      setActiveNote({ ...data, isSaved: false });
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
      setError(err instanceof Error ? err.message : 'Failed to generate study notes.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    if (!activeNote) return;
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!canSaveToCloud) {
      setError('Please verify your email address from the Dashboard to save notes.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSaveNote({
        title: activeNote.title,
        subject: activeNote.subject,
        level: activeNote.level,
        summary: activeNote.summary,
        content: activeNote.content,
        keyPoints: activeNote.keyPoints,
      });
      setActiveNote((prev) => (prev ? { ...prev, isSaved: true } : prev));
      setSavedNotice(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save study note.');
    } finally {
      setSaving(false);
    }
  }

  function handleDownload() {
    if (!activeNote) return;
    const body = `# ${activeNote.title}\n\n${activeNote.summary}\n\n## Key Points\n${activeNote.keyPoints
      .map((p) => `- ${p}`)
      .join('\n')}\n\n${activeNote.content}\n`;
    const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeNote.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'study-notes'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6 pb-10">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Study Notes Generator</h1>
        <p className="text-sm text-slate-600 mt-1">
          Create clean, exam-ready notes from any topic or pasted lecture text.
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
          className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
        >
          <div>
            <label htmlFor="notes-topic" className="block text-xs font-medium text-slate-600 mb-1.5">
              Topic or chapter title
            </label>
            <input
              id="notes-topic"
              type="text"
              maxLength={200}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Cellular Respiration and ATP Synthesis"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="notes-subject" className="block text-xs font-medium text-slate-600 mb-1.5">
                Subject
              </label>
              <select
                id="notes-subject"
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
              <label htmlFor="notes-level" className="block text-xs font-medium text-slate-600 mb-1.5">
                Level
              </label>
              <select
                id="notes-level"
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

          <div>
            <label htmlFor="notes-source" className="block text-xs font-medium text-slate-600 mb-1.5">
              Paste raw notes or textbook excerpt (optional)
            </label>
            <textarea
              id="notes-source"
              rows={6}
              maxLength={12000}
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              placeholder="Paste rough lecture notes here and Studygether AI will organize and clarify them."
              className="w-full p-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none focus:border-blue-500 resize-y"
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
            className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating structured notes...
              </>
            ) : (
              'Generate study notes'
            )}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-5">
          {activeNote ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <p className="text-xs font-medium text-indigo-600">
                    {activeNote.subject} · {activeNote.level}
                  </p>
                  <h2 className="text-xl font-bold text-slate-900 mt-1">{activeNote.title}</h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={saving || activeNote.isSaved}
                    className="min-h-[40px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {activeNote.isSaved ? (
                      <>
                        <BookmarkCheck className="w-3.5 h-3.5" />
                        Saved
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        {saving ? 'Saving...' : 'Save note'}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {activeNote.isSaved && (
                <RetentionMeta
                  createdAt={activeNote.createdAt}
                  expiresAt={activeNote.expiresAt}
                  serverNowMs={serverNowMs}
                />
              )}

              {savedNotice && (
                <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  Saved to your study library for 5 days.
                </p>
              )}

              <p className="text-sm text-slate-700 leading-relaxed">{activeNote.summary}</p>

              {activeNote.keyPoints.length > 0 && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <h3 className="text-xs font-semibold text-slate-600 mb-2">Key takeaways</h3>
                  <ul className="space-y-1.5 list-disc pl-5 text-sm text-slate-800">
                    {activeNote.keyPoints.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100">
                <MarkdownContent content={activeNote.content} />
              </div>

              <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    onSendToQuiz(activeNote.title, activeNote.subject, activeNote.content)
                  }
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-800 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <ListChecks className="w-4 h-4" />
                  Make quiz from these notes
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSendToFlashcards(activeNote.title, activeNote.subject, activeNote.content)
                  }
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Layers className="w-4 h-4" />
                  Create flashcards
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
              <h2 className="text-base font-bold text-slate-900">Your structured notes appear here</h2>
              <p className="text-sm text-slate-500 mt-1.5 max-w-md mx-auto">
                Once generated, you can save notes, export them as Markdown, or turn them straight into quizzes and flashcards.
              </p>
            </div>
          )}

          {isAuthenticated && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900">Saved notes library</h3>
                  <span className="text-xs text-slate-400 tabular-nums">
                    {loadingData ? '—' : notes.length}
                  </span>
                </div>
                {onRetryLoad && (
                  <button
                    type="button"
                    onClick={onRetryLoad}
                    disabled={loadingData}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                )}
              </div>

              {dataError && (
                <div className="m-4 p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{dataError}</span>
                </div>
              )}

              {loadingData ? (
                <div className="px-5 py-8 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  Loading your saved notes...
                </div>
              ) : !canSaveToCloud ? (
                <p className="px-5 py-6 text-xs text-amber-800 bg-amber-50/70">
                  Verify your email address to save and sync your study notes across logins for 5 days.
                </p>
              ) : notes.length === 0 ? (
                <p className="px-5 py-6 text-sm text-slate-500 text-center">
                  No saved notes yet. Generate a note and click Save note to retain it in your account for 5 days.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {notes.map((n) => (
                    <div key={n.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setActiveNote({ ...n, isSaved: true })}
                        className="text-left min-w-0 flex-1"
                      >
                        <p className="text-sm font-medium text-slate-900 truncate">{n.title}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {n.subject} · {n.level}
                        </p>
                        <RetentionMeta
                          createdAt={n.createdAt}
                          expiresAt={n.expiresAt}
                          serverNowMs={serverNowMs}
                          compact
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteNote(n.id)}
                        aria-label="Delete saved note"
                        className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
