import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  HelpCircle,
  Home,
  ListChecks,
  Loader2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthModal } from './components/AuthModal';
import { LandingView } from './components/LandingView';
import { DashboardView } from './components/DashboardView';
import { HomeworkView } from './components/HomeworkView';
import { NotesView } from './components/NotesView';
import { QuizView } from './components/QuizView';
import { FlashcardsView } from './components/FlashcardsView';
import { ExamView } from './components/ExamView';
import { ProfileView } from './components/ProfileView';
import { UpgradeModal } from './components/UpgradeModal';
import {
  fetchSubscriptionStatus,
  purgeExpiredContent,
  verifyFlutterwavePayment,
} from './lib/studyApi';
import {
  deleteDeck,
  deleteExamPlan,
  deleteHomeworkSession,
  deleteNote,
  deleteQuiz,
  fetchDecks,
  fetchExamPlans,
  fetchHomeworkSessions,
  fetchNotes,
  fetchQuizzes,
  recordQuizAttempt,
  saveDeck,
  saveExamPlan,
  saveHomeworkSession,
  saveNote,
  saveQuiz,
  updateDeckCards,
  updateExamTasks,
  updateUserProfile,
} from './lib/studyStore';
import { getFriendlyDbError } from './lib/supabase';
import {
  getRetentionInfo,
  type AppView,
  type DifficultyLevel,
  type ExamPlan,
  type ExamTask,
  type Flashcard,
  type FlashcardDeck,
  type HomeworkMode,
  type HomeworkSession,
  type Quiz,
  type QuizQuestion,
  type SchoolLevel,
  type StudyNote,
  type SubscriptionStatus,
} from './types/study';

function StudygetherApp() {
  const {
    user,
    profile,
    authReady,
    emailVerified,
    profileError,
    resetPassword,
    resendVerificationEmail,
    refreshUserVerification,
    refreshProfile,
    isPasswordRecovery,
    clearPasswordRecovery,
    logout,
    setProfileLocal,
  } = useAuth();

  const [view, setView] = useState<AppView>('dashboard');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'recovery'>('login');

  // Subscription & monthly AI allowance state (authoritative from server)
  const [subscription, setSubscription] = useState<SubscriptionStatus | null>(null);
  const [loadingSubscription, setLoadingSubscription] = useState(false);
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState<string | undefined>(undefined);
  const [paymentNotice, setPaymentNotice] = useState<{
    kind: 'info' | 'success' | 'error';
    message: string;
  } | null>(null);

  // Student cloud data
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState('');
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [examPlans, setExamPlans] = useState<ExamPlan[]>([]);
  const [homework, setHomework] = useState<HomeworkSession[]>([]);
  const [serverClockOffset, setServerClockOffset] = useState(0);
  const [retentionNotice, setRetentionNotice] = useState('');

  // Active item handoff from Dashboard / Notes
  const [selectedNote, setSelectedNote] = useState<StudyNote | null>(null);
  const [selectedQuiz, setSelectedQuiz] = useState<Quiz | null>(null);
  const [selectedDeck, setSelectedDeck] = useState<FlashcardDeck | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<ExamPlan | null>(null);
  const [selectedHomework, setSelectedHomework] = useState<HomeworkSession | null>(null);
  const [quizPrefill, setQuizPrefill] = useState<{
    topic: string;
    subject: string;
    sourceText: string;
  } | null>(null);
  const [deckPrefill, setDeckPrefill] = useState<{
    topic: string;
    subject: string;
    sourceText: string;
  } | null>(null);

  const canSaveToCloud = Boolean(user && emailVerified);

  const getServerNowMs = useCallback(() => Date.now() + serverClockOffset, [serverClockOffset]);

  const loadAllData = useCallback(async (uid: string) => {
    setLoadingData(true);
    setDataError('');
    let effectiveNowMs = Date.now();
    try {
      // Trigger backend-enforced 5-day retention purge before loading saved materials
      try {
        const purgeRes = await purgeExpiredContent();
        if (typeof purgeRes.serverNow === 'number' && Number.isFinite(purgeRes.serverNow)) {
          effectiveNowMs = purgeRes.serverNow;
          setServerClockOffset(purgeRes.serverNow - Date.now());
        }
        if (purgeRes.deletedCount > 0) {
          setRetentionNotice(
            `${purgeRes.deletedCount} expired study ${
              purgeRes.deletedCount === 1 ? 'item was' : 'items were'
            } automatically deleted after 5 days.`
          );
        } else {
          setRetentionNotice('');
        }
      } catch {
        // Non-fatal: still load non-expired records and filter against known clock
      }

      const filterActive = <T extends { createdAt?: any; expiresAt?: any }>(items: T[]): T[] =>
        items.filter((item) => !getRetentionInfo(item.createdAt, item.expiresAt, effectiveNowMs).isExpired);

      const results = await Promise.allSettled([
        fetchNotes(uid),
        fetchQuizzes(uid),
        fetchDecks(uid),
        fetchExamPlans(uid),
        fetchHomeworkSessions(uid),
      ]);

      const [notesRes, quizzesRes, decksRes, plansRes, hwRes] = results;
      const failed: string[] = [];
      let firstError: unknown = null;

      if (notesRes.status === 'fulfilled') setNotes(filterActive(notesRes.value));
      else {
        failed.push('notes');
        firstError = firstError ?? notesRes.reason;
      }

      if (quizzesRes.status === 'fulfilled') setQuizzes(filterActive(quizzesRes.value));
      else {
        failed.push('quizzes');
        firstError = firstError ?? quizzesRes.reason;
      }

      if (decksRes.status === 'fulfilled') setDecks(filterActive(decksRes.value));
      else {
        failed.push('flashcards');
        firstError = firstError ?? decksRes.reason;
      }

      if (plansRes.status === 'fulfilled') setExamPlans(filterActive(plansRes.value));
      else {
        failed.push('exam plans');
        firstError = firstError ?? plansRes.reason;
      }

      if (hwRes.status === 'fulfilled') setHomework(filterActive(hwRes.value));
      else {
        failed.push('homework');
        firstError = firstError ?? hwRes.reason;
      }

      if (failed.length > 0) {
        setDataError(
          `Could not load ${failed.join(', ')}. ${getFriendlyDbError(firstError)}`
        );
      }
    } catch (err) {
      setDataError(getFriendlyDbError(err));
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady) return;
    // Clear any previously opened items whenever the authenticated student changes
    setSelectedNote(null);
    setSelectedQuiz(null);
    setSelectedDeck(null);
    setSelectedPlan(null);
    setSelectedHomework(null);
    setQuizPrefill(null);
    setDeckPrefill(null);
    setDataError('');

    if (user && emailVerified) {
      void loadAllData(user.id);
    } else {
      setNotes([]);
      setQuizzes([]);
      setDecks([]);
      setExamPlans([]);
      setHomework([]);
      setRetentionNotice('');
    }
  }, [authReady, user?.id, emailVerified, loadAllData]);

  useEffect(() => {
    if (isPasswordRecovery) {
      setAuthModalMode('recovery');
      setAuthModalOpen(true);
    }
  }, [isPasswordRecovery]);

  useEffect(() => {
    if (!authReady || !user || !emailVerified || !dataError) return;
    const handleOnline = () => {
      void loadAllData(user.id);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [authReady, user, emailVerified, dataError, loadAllData]);

  const refreshSubscription = useCallback(async () => {
    if (!user) {
      setSubscription(null);
      return;
    }
    setLoadingSubscription(true);
    try {
      const status = await fetchSubscriptionStatus();
      setSubscription(status);
    } catch {
      // Keep prior state quietly; tool actions re-verify on the backend
    } finally {
      setLoadingSubscription(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authReady) return;
    if (user) {
      void refreshSubscription();
    } else {
      setSubscription(null);
    }
  }, [authReady, user?.id, emailVerified, refreshSubscription]);

  // Verify Flutterwave redirect callbacks strictly against the server (never trust URL params alone)
  useEffect(() => {
    if (!authReady || !user || !emailVerified) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') !== 'flutterwave') return;

    const txRef = params.get('tx_ref') || '';
    const transactionId = params.get('transaction_id') || '';
    const redirectStatus = (params.get('status') || '').toLowerCase();

    // Clean callback params from the address bar immediately so reloads do not re-trigger checks
    window.history.replaceState({}, document.title, window.location.pathname);

    if (redirectStatus === 'cancelled' || redirectStatus === 'canceled') {
      setPaymentNotice({
        kind: 'info',
        message: 'Flutterwave checkout was cancelled. No charge was activated on your account.',
      });
      return;
    }

    if (!txRef || !transactionId) {
      setPaymentNotice({
        kind: 'error',
        message: 'Payment return was missing reference details. If you completed payment, check your billing history in Account.',
      });
      return;
    }

    let cancelled = false;
    setPaymentNotice({
      kind: 'info',
      message: 'Verifying your Flutterwave payment with the server...',
    });

    verifyFlutterwavePayment(txRef, transactionId)
      .then((res) => {
        if (cancelled) return;
        if (res.subscription) {
          setSubscription(res.subscription);
        } else {
          void refreshSubscription();
        }
        setPaymentNotice({
          kind: 'success',
          message:
            res.outcome === 'renewed'
              ? 'Payment verified! Your Studygether AI Premium subscription has been renewed.'
              : res.outcome === 'duplicate'
              ? 'This payment was already verified and applied to your account.'
              : 'Payment verified! Your Studygether AI Premium subscription is now active.',
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setPaymentNotice({
          kind: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Could not verify payment right now. Premium will only activate after verified payment.',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user?.id, emailVerified, refreshSubscription]);

  function openUpgrade(reason?: string) {
    setUpgradeReason(reason);
    setUpgradeModalOpen(true);
  }

  function handleUsageUpdate(next?: SubscriptionStatus) {
    if (next) {
      setSubscription(next);
    }
  }

  const combinedSyncError = dataError || profileError;
  const retrySyncAll = useCallback(() => {
    if (!user || !emailVerified) return;
    void refreshProfile();
    void refreshSubscription();
    void loadAllData(user.id);
  }, [user, emailVerified, refreshProfile, refreshSubscription, loadAllData]);

  function openAuth(mode: 'login' | 'register' | 'recovery' = 'login') {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }

  function navigateTo(next: AppView) {
    setView(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Cloud mutations with fresh state sync
  async function handleSaveNote(payload: {
    title: string;
    subject: string;
    level: string;
    summary: string;
    content: string;
    keyPoints: string[];
  }): Promise<void> {
    if (!user) throw new Error('Please sign in to save notes.');
    try {
      const saved = await saveNote(user.id, payload, getServerNowMs());
      setNotes((prev) => [saved, ...prev.filter((n) => n.id !== saved.id)]);
      // Re-fetch from Supabase to confirm server persistence
      const fresh = await fetchNotes(user.id);
      setNotes(
        fresh.filter((item) => !getRetentionInfo(item.createdAt, item.expiresAt, getServerNowMs()).isExpired)
      );
      setDataError('');
    } catch (err) {
      throw new Error(getFriendlyDbError(err, 'Could not save note to the cloud.'));
    }
  }

  async function handleDeleteNote(id: string) {
    if (!user) return;
    try {
      await deleteNote(user.id, id);
      setNotes((prev) => prev.filter((n) => n.id !== id));
    } catch (err) {
      setDataError(getFriendlyDbError(err, 'Could not delete note.'));
    }
  }

  async function handleSaveQuiz(payload: {
    title: string;
    subject: string;
    difficulty: DifficultyLevel;
    questions: QuizQuestion[];
    initialScore?: number;
  }): Promise<string> {
    if (!user) throw new Error('Please sign in to save quizzes.');
    try {
      const id = await saveQuiz(user.id, payload, getServerNowMs());
      setQuizzes(await fetchQuizzes(user.id));
      return id;
    } catch (err) {
      throw new Error(getFriendlyDbError(err, 'Could not save quiz.'));
    }
  }

  async function handleRecordAttempt(quiz: Quiz, scorePct: number) {
    if (!user) return;
    try {
      await recordQuizAttempt(user.id, quiz, scorePct);
      setQuizzes(await fetchQuizzes(user.id));
    } catch (err) {
      setDataError(getFriendlyDbError(err, 'Could not save quiz score.'));
    }
  }

  async function handleDeleteQuiz(id: string) {
    if (!user) return;
    try {
      await deleteQuiz(user.id, id);
      setQuizzes((prev) => prev.filter((q) => q.id !== id));
    } catch (err) {
      setDataError(getFriendlyDbError(err, 'Could not delete quiz.'));
    }
  }

  async function handleSaveDeck(payload: {
    title: string;
    subject: string;
    cards: Flashcard[];
  }): Promise<string> {
    if (!user) throw new Error('Please sign in to save flashcards.');
    try {
      const id = await saveDeck(user.id, payload, getServerNowMs());
      setDecks(await fetchDecks(user.id));
      return id;
    } catch (err) {
      throw new Error(getFriendlyDbError(err, 'Could not save flashcard deck.'));
    }
  }

  async function handleUpdateDeckCards(deckId: string, cards: Flashcard[]) {
    if (!user) return;
    try {
      await updateDeckCards(user.id, deckId, cards);
      setDecks((prev) =>
        prev.map((d) =>
          d.id === deckId
            ? {
                ...d,
                cards,
                cardsCount: cards.length,
                masteredCount: cards.filter((c) => c.mastered).length,
              }
            : d
        )
      );
    } catch (err) {
      setDataError(getFriendlyDbError(err, 'Could not update flashcard progress.'));
    }
  }

  async function handleDeleteDeck(id: string) {
    if (!user) return;
    try {
      await deleteDeck(user.id, id);
      setDecks((prev) => prev.filter((d) => d.id !== id));
    } catch (err) {
      setDataError(getFriendlyDbError(err, 'Could not delete deck.'));
    }
  }

  async function handleSavePlan(payload: {
    examTitle: string;
    subject: string;
    examDate: string;
    hoursPerDay: number;
    overview: string;
    strategyTips: string[];
    tasks: ExamTask[];
  }): Promise<string> {
    if (!user) throw new Error('Please sign in to save exam plans.');
    try {
      const id = await saveExamPlan(user.id, payload, getServerNowMs());
      setExamPlans(await fetchExamPlans(user.id));
      return id;
    } catch (err) {
      throw new Error(getFriendlyDbError(err, 'Could not save exam plan.'));
    }
  }

  async function handleUpdateTasks(planId: string, tasks: ExamTask[]) {
    if (!user) return;
    try {
      await updateExamTasks(user.id, planId, tasks);
      setExamPlans((prev) =>
        prev.map((p) =>
          p.id === planId
            ? {
                ...p,
                tasks,
                completedTasks: tasks.filter((t) => t.done).length,
                totalTasks: tasks.length,
              }
            : p
        )
      );
    } catch (err) {
      setDataError(getFriendlyDbError(err, 'Could not update exam task.'));
    }
  }

  async function handleDeletePlan(id: string) {
    if (!user) return;
    try {
      await deleteExamPlan(user.id, id);
      setExamPlans((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setDataError(getFriendlyDbError(err, 'Could not delete exam plan.'));
    }
  }

  async function handleSaveHomework(payload: {
    question: string;
    subject: string;
    level: string;
    mode: HomeworkMode;
    summary: string;
    solution: string;
    steps: string[];
    finalAnswer: string;
    studyTip: string;
  }) {
    if (!user) throw new Error('Please sign in to save homework help.');
    try {
      await saveHomeworkSession(user.id, payload, getServerNowMs());
      setHomework(await fetchHomeworkSessions(user.id));
    } catch (err) {
      throw new Error(getFriendlyDbError(err, 'Could not save homework session.'));
    }
  }

  async function handleDeleteHomework(id: string) {
    if (!user) return;
    try {
      await deleteHomeworkSession(user.id, id);
      setHomework((prev) => prev.filter((h) => h.id !== id));
    } catch (err) {
      setDataError(getFriendlyDbError(err, 'Could not delete homework session.'));
    }
  }

  async function handleSaveProfile(updates: {
    displayName: string;
    schoolLevel: SchoolLevel;
    goal: string;
  }) {
    if (!user) throw new Error('Please sign in to update your profile.');
    try {
      await updateUserProfile(user.id, updates);
      setProfileLocal({
        ownerId: user.id,
        email: user.email || '',
        ...updates,
      });
    } catch (err) {
      throw new Error(getFriendlyDbError(err, 'Could not save profile changes.'));
    }
  }

  const isPracticeView = view === 'quiz' || view === 'flashcards';

  const navItems: { label: string; view: AppView; active: boolean }[] = [
    { label: 'Dashboard', view: 'dashboard', active: view === 'dashboard' },
    { label: 'Homework', view: 'homework', active: view === 'homework' },
    { label: 'Notes', view: 'notes', active: view === 'notes' },
    { label: 'Practice', view: 'quiz', active: isPracticeView },
    { label: 'Exams', view: 'exam', active: view === 'exam' },
  ];

  const mobileTabs: { label: string; view: AppView; icon: typeof Home; active: boolean }[] = [
    { label: 'Home', view: 'dashboard', icon: Home, active: view === 'dashboard' },
    { label: 'Homework', view: 'homework', icon: HelpCircle, active: view === 'homework' },
    { label: 'Notes', view: 'notes', icon: BookOpen, active: view === 'notes' },
    { label: 'Practice', view: 'quiz', icon: ListChecks, active: isPracticeView },
    { label: 'Exams', view: 'exam', icon: CalendarCheck, active: view === 'exam' },
  ];

  const userDisplayName =
    (typeof user?.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()) ||
    (typeof user?.user_metadata?.name === 'string' && user.user_metadata.name.trim()) ||
    '';

  const hasPasswordProvider = Boolean(
    user?.app_metadata?.providers?.includes('email') ||
      user?.identities?.some((i) => i.provider === 'email')
  );

  const initials = (profile?.displayName || userDisplayName || user?.email || 'S')
    .slice(0, 1)
    .toUpperCase();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar Contract: Brand wordmark — 5 nav links — 1 primary action */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => navigateTo('dashboard')}
            className="font-display text-lg font-extrabold tracking-tight bg-gradient-to-r from-blue-600 to-violet-600 bg-clip-text text-transparent whitespace-nowrap shrink-0"
          >
            Studygether AI
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            {navItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => navigateTo(item.view)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  item.active
                    ? 'border-blue-600 text-slate-900 font-semibold'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => navigateTo('profile')}
                aria-label="Open student profile"
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-slate-900 text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-blue-600 to-violet-600 text-white flex items-center justify-center text-[11px] font-bold">
                  {initials}
                </span>
                <span className="hidden sm:inline max-w-[120px] truncate">
                  {profile?.displayName || 'Account'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuth('login')}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:pb-10">
        {paymentNotice && (
          <div
            role="status"
            className={`mb-5 rounded-2xl border p-4 flex items-start justify-between gap-3 text-sm ${
              paymentNotice.kind === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : paymentNotice.kind === 'error'
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-blue-50 border-blue-200 text-blue-950'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {paymentNotice.kind === 'success' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : paymentNotice.kind === 'error' ? (
                <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              ) : (
                <Loader2 className="w-5 h-5 text-blue-600 shrink-0 mt-0.5 animate-spin" />
              )}
              <span>{paymentNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setPaymentNotice(null)}
              aria-label="Dismiss payment notification"
              className="p-1 rounded-lg hover:bg-black/5 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {!authReady ? (
          <div className="py-24 text-center text-sm text-slate-500">Loading Studygether AI...</div>
        ) : (
          <>
            {isPracticeView && (
              <div className="mb-5 inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
                <button
                  type="button"
                  onClick={() => navigateTo('quiz')}
                  className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    view === 'quiz' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Quiz Generator
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('flashcards')}
                  className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    view === 'flashcards'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Flashcards
                </button>
              </div>
            )}

            {view === 'dashboard' &&
              (user ? (
                <DashboardView
                  key={user.id}
                  profile={profile}
                  emailVerified={emailVerified}
                  subscription={subscription}
                  loadingSubscription={loadingSubscription}
                  onOpenUpgrade={openUpgrade}
                  onResendVerification={resendVerificationEmail}
                  onRefreshVerification={refreshUserVerification}
                  notes={notes}
                  quizzes={quizzes}
                  decks={decks}
                  examPlans={examPlans}
                  homework={homework}
                  loadingData={loadingData}
                  dataError={combinedSyncError}
                  retentionNotice={retentionNotice}
                  serverNowMs={getServerNowMs()}
                  onRetryLoad={retrySyncAll}
                  onNavigate={navigateTo}
                  onOpenNote={(n) => {
                    setSelectedNote(n);
                    navigateTo('notes');
                  }}
                  onOpenQuiz={(q) => {
                    setSelectedQuiz(q);
                    navigateTo('quiz');
                  }}
                  onOpenDeck={(d) => {
                    setSelectedDeck(d);
                    navigateTo('flashcards');
                  }}
                  onOpenExam={(p) => {
                    setSelectedPlan(p);
                    navigateTo('exam');
                  }}
                  onOpenHomework={(s) => {
                    setSelectedHomework(s);
                    navigateTo('homework');
                  }}
                />
              ) : (
                <LandingView onOpenAuth={openAuth} onExploreView={navigateTo} />
              ))}

            {view === 'homework' && (
              <HomeworkView
                key={`homework-${user?.id || 'guest'}`}
                isAuthenticated={Boolean(user)}
                emailVerified={emailVerified}
                canSaveToCloud={canSaveToCloud}
                subscription={subscription}
                loadingSubscription={loadingSubscription}
                onUsageUpdate={handleUsageUpdate}
                onOpenUpgrade={openUpgrade}
                sessions={homework}
                serverNowMs={getServerNowMs()}
                initialSession={selectedHomework}
                onClearInitial={() => setSelectedHomework(null)}
                onRequireAuth={() => openAuth('register')}
                onSaveSession={handleSaveHomework}
                onDeleteSession={handleDeleteHomework}
              />
            )}

            {view === 'notes' && (
              <NotesView
                key={`notes-${user?.id || 'guest'}`}
                isAuthenticated={Boolean(user)}
                emailVerified={emailVerified}
                canSaveToCloud={canSaveToCloud}
                subscription={subscription}
                loadingSubscription={loadingSubscription}
                onUsageUpdate={handleUsageUpdate}
                onOpenUpgrade={openUpgrade}
                notes={notes}
                serverNowMs={getServerNowMs()}
                loadingData={loadingData}
                dataError={combinedSyncError}
                onRetryLoad={user && emailVerified ? retrySyncAll : undefined}
                initialNote={selectedNote}
                onClearInitial={() => setSelectedNote(null)}
                onRequireAuth={() => openAuth('register')}
                onSaveNote={handleSaveNote}
                onDeleteNote={handleDeleteNote}
                onSendToQuiz={(topic, subject, sourceText) => {
                  setQuizPrefill({ topic, subject, sourceText });
                  navigateTo('quiz');
                }}
                onSendToFlashcards={(topic, subject, sourceText) => {
                  setDeckPrefill({ topic, subject, sourceText });
                  navigateTo('flashcards');
                }}
              />
            )}

            {view === 'quiz' && (
              <QuizView
                key={`quiz-${user?.id || 'guest'}`}
                isAuthenticated={Boolean(user)}
                emailVerified={emailVerified}
                canSaveToCloud={canSaveToCloud}
                subscription={subscription}
                loadingSubscription={loadingSubscription}
                onUsageUpdate={handleUsageUpdate}
                onOpenUpgrade={openUpgrade}
                quizzes={quizzes}
                serverNowMs={getServerNowMs()}
                initialQuiz={selectedQuiz}
                prefill={quizPrefill}
                onClearInitial={() => setSelectedQuiz(null)}
                onClearPrefill={() => setQuizPrefill(null)}
                onRequireAuth={() => openAuth('register')}
                onSaveQuiz={handleSaveQuiz}
                onRecordAttempt={handleRecordAttempt}
                onDeleteQuiz={handleDeleteQuiz}
              />
            )}

            {view === 'flashcards' && (
              <FlashcardsView
                key={`flashcards-${user?.id || 'guest'}`}
                isAuthenticated={Boolean(user)}
                emailVerified={emailVerified}
                canSaveToCloud={canSaveToCloud}
                subscription={subscription}
                loadingSubscription={loadingSubscription}
                onUsageUpdate={handleUsageUpdate}
                onOpenUpgrade={openUpgrade}
                decks={decks}
                serverNowMs={getServerNowMs()}
                initialDeck={selectedDeck}
                prefill={deckPrefill}
                onClearInitial={() => setSelectedDeck(null)}
                onClearPrefill={() => setDeckPrefill(null)}
                onRequireAuth={() => openAuth('register')}
                onSaveDeck={handleSaveDeck}
                onUpdateDeckCards={handleUpdateDeckCards}
                onDeleteDeck={handleDeleteDeck}
              />
            )}

            {view === 'exam' && (
              <ExamView
                key={`exam-${user?.id || 'guest'}`}
                isAuthenticated={Boolean(user)}
                emailVerified={emailVerified}
                canSaveToCloud={canSaveToCloud}
                subscription={subscription}
                loadingSubscription={loadingSubscription}
                onUsageUpdate={handleUsageUpdate}
                onOpenUpgrade={openUpgrade}
                plans={examPlans}
                serverNowMs={getServerNowMs()}
                initialPlan={selectedPlan}
                onClearInitial={() => setSelectedPlan(null)}
                onRequireAuth={() => openAuth('register')}
                onSavePlan={handleSavePlan}
                onUpdateTasks={handleUpdateTasks}
                onDeletePlan={handleDeletePlan}
              />
            )}

            {view === 'profile' &&
              (user ? (
                <ProfileView
                  profile={profile}
                  email={user.email || ''}
                  emailVerified={emailVerified}
                  subscription={subscription}
                  onOpenUpgrade={openUpgrade}
                  onRefreshSubscription={refreshSubscription}
                  hasPasswordProvider={hasPasswordProvider}
                  onSaveProfile={handleSaveProfile}
                  onResetPassword={resetPassword}
                  onResendVerification={resendVerificationEmail}
                  onRefreshVerification={refreshUserVerification}
                  onLogout={async () => {
                    await logout();
                    navigateTo('dashboard');
                  }}
                />
              ) : (
                <div className="max-w-md mx-auto bg-white rounded-2xl border border-slate-200 p-8 text-center">
                  <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-4">
                    <UserIcon className="w-6 h-6" />
                  </div>
                  <h2 className="text-lg font-bold text-slate-900">Sign in to manage your account</h2>
                  <p className="text-sm text-slate-500 mt-1.5">
                    Create a free account to save notes, quizzes, flashcards, and exam plans.
                  </p>
                  <button
                    type="button"
                    onClick={() => openAuth('login')}
                    className="mt-5 min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
                  >
                    Sign in
                  </button>
                </div>
              ))}
          </>
        )}
      </main>

      {/* Desktop Footer */}
      <footer className="hidden md:block border-t border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between text-xs text-slate-500">
          <span>Studygether AI</span>
          <span>Built for focused learning worldwide</span>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation (60px height + safe area) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-5 h-[60px]">
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.label}
                type="button"
                onClick={() => navigateTo(tab.view)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors ${
                  tab.active ? 'text-blue-600' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={tab.active ? 2.4 : 1.9} />
                <span className="text-[11px] font-medium leading-none">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        open={authModalOpen}
        initialMode={authModalMode}
        onClose={() => {
          setAuthModalOpen(false);
          if (isPasswordRecovery) clearPasswordRecovery();
        }}
      />

      <UpgradeModal
        open={upgradeModalOpen}
        reason={upgradeReason}
        subscription={subscription}
        isAuthenticated={Boolean(user)}
        emailVerified={emailVerified}
        userName={profile?.displayName || userDisplayName || undefined}
        onRequireAuth={() => openAuth('login')}
        onClose={() => setUpgradeModalOpen(false)}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <StudygetherApp />
      </AuthProvider>
    </ErrorBoundary>
  );
}
