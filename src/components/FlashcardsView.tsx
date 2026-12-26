import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
  RotateCw,
  Shuffle,
  Trash2,
} from 'lucide-react';
import { requestFlashcardsGeneration, StudyApiError } from '../lib/studyApi';
import {
  SUBJECTS,
  type Flashcard,
  type FlashcardDeck,
  type SubscriptionStatus,
} from '../types/study';
import { UsageBanner } from './UsageBanner';
import { RetentionMeta } from './RetentionBadge';

interface FlashcardsViewProps {
  isAuthenticated: boolean;
  emailVerified: boolean;
  canSaveToCloud: boolean;
  subscription: SubscriptionStatus | null;
  loadingSubscription?: boolean;
  onUsageUpdate: (next?: SubscriptionStatus) => void;
  onOpenUpgrade: (reason?: string) => void;
  decks: FlashcardDeck[];
  serverNowMs?: number;
  initialDeck?: FlashcardDeck | null;
  prefill?: { topic: string; subject: string; sourceText: string } | null;
  onClearInitial: () => void;
  onClearPrefill: () => void;
  onRequireAuth: () => void;
  onSaveDeck: (deck: { title: string; subject: string; cards: Flashcard[] }) => Promise<string>;
  onUpdateDeckCards: (deckId: string, cards: Flashcard[]) => Promise<void>;
  onDeleteDeck: (id: string) => Promise<void>;
}

export function FlashcardsView({
  isAuthenticated,
  emailVerified,
  canSaveToCloud,
  subscription,
  loadingSubscription = false,
  onUsageUpdate,
  onOpenUpgrade,
  decks,
  serverNowMs,
  initialDeck,
  prefill,
  onClearInitial,
  onClearPrefill,
  onRequireAuth,
  onSaveDeck,
  onUpdateDeckCards,
  onDeleteDeck,
}: FlashcardsViewProps) {
  const isPremium = subscription?.plan === 'premium';
  const [topic, setTopic] = useState('');
  const [subject, setSubject] = useState<string>('Languages');
  const [count, setCount] = useState<number>(8);
  const [sourceText, setSourceText] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [activeDeck, setActiveDeck] = useState<{
    id?: string;
    title: string;
    subject: string;
    cards: Flashcard[];
    createdAt?: FlashcardDeck['createdAt'];
    expiresAt?: FlashcardDeck['expiresAt'];
  } | null>(null);
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);

  // Manual add card form
  const [showAddCard, setShowAddCard] = useState(false);
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');

  useEffect(() => {
    if (prefill) {
      setTopic(prefill.topic);
      setSubject(prefill.subject || 'General');
      setSourceText(prefill.sourceText.slice(0, 12000));
      onClearPrefill();
    }
  }, [prefill, onClearPrefill]);

  useEffect(() => {
    if (initialDeck) {
      setActiveDeck({
        id: initialDeck.id,
        title: initialDeck.title,
        subject: initialDeck.subject,
        cards: initialDeck.cards,
        createdAt: initialDeck.createdAt,
        expiresAt: initialDeck.expiresAt,
      });
      setIdx(0);
      setFlipped(false);
      setShowHint(false);
      onClearInitial();
    }
  }, [initialDeck, onClearInitial]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!activeDeck || ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) {
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === 'ArrowRight') {
        setFlipped(false);
        setShowHint(false);
        setIdx((i) => Math.min(activeDeck.cards.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setFlipped(false);
        setShowHint(false);
        setIdx((i) => Math.max(0, i - 1));
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeDeck]);

  async function handleGenerate(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!topic.trim() && !sourceText.trim()) {
      setError('Enter a topic or paste study notes to create flashcards.');
      return;
    }
    if (count > 8 && !isPremium) {
      onOpenUpgrade('Decks larger than 8 cards require Premium.');
      return;
    }
    setLoading(true);
    try {
      const data = await requestFlashcardsGeneration({
        topic: topic.trim(),
        subject,
        count,
        sourceText: sourceText.trim() || undefined,
      });
      onUsageUpdate(data.usage);
      setActiveDeck({
        title: data.title,
        subject: data.subject,
        cards: data.cards,
      });
      setIdx(0);
      setFlipped(false);
      setShowHint(false);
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
      setError(err instanceof Error ? err.message : 'Failed to generate flashcards.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveDeck() {
    if (!activeDeck) return;
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!canSaveToCloud) {
      setError('Please verify your email address from the Dashboard to save decks.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const id = await onSaveDeck({
        title: activeDeck.title,
        subject: activeDeck.subject,
        cards: activeDeck.cards,
      });
      setActiveDeck((prev) => (prev ? { ...prev, id } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save deck.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleMastered(mastered: boolean) {
    if (!activeDeck) return;
    const updated = activeDeck.cards.map((c, i) => (i === idx ? { ...c, mastered } : c));
    setActiveDeck({ ...activeDeck, cards: updated });
    if (activeDeck.id && isAuthenticated && canSaveToCloud) {
      await onUpdateDeckCards(activeDeck.id, updated).catch(() => {});
    }
    if (idx + 1 < updated.length) {
      setFlipped(false);
      setShowHint(false);
      setTimeout(() => setIdx(idx + 1), 160);
    }
  }

  function handleShuffle() {
    if (!activeDeck) return;
    const shuffled = [...activeDeck.cards];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    setActiveDeck({ ...activeDeck, cards: shuffled });
    setIdx(0);
    setFlipped(false);
    setShowHint(false);
  }

  async function handleAddCard(e: FormEvent) {
    e.preventDefault();
    if (!newFront.trim() || !newBack.trim()) return;
    const card: Flashcard = {
      id: `card-${Date.now()}`,
      front: newFront.trim().slice(0, 320),
      back: newBack.trim().slice(0, 600),
      hint: '',
      mastered: false,
    };
    const nextDeck = activeDeck
      ? { ...activeDeck, cards: [...activeDeck.cards, card].slice(0, 40) }
      : { title: `${subject} Study Deck`, subject, cards: [card] };
    setActiveDeck(nextDeck);
    setNewFront('');
    setNewBack('');
    setShowAddCard(false);
    setIdx(nextDeck.cards.length - 1);
    setFlipped(false);
    if (nextDeck.id && isAuthenticated && canSaveToCloud) {
      await onUpdateDeckCards(nextDeck.id, nextDeck.cards).catch(() => {});
    }
  }

  const card = activeDeck?.cards[idx];
  const masteredCount = activeDeck ? activeDeck.cards.filter((c) => c.mastered).length : 0;
  const pct =
    activeDeck && activeDeck.cards.length > 0
      ? Math.round((masteredCount / activeDeck.cards.length) * 100)
      : 0;

  return (
    <div className="space-y-6 pb-10">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Flashcards</h1>
        <p className="text-sm text-slate-600 mt-1">
          Generate flip decks or add your own cards, and track what you have mastered.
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
            <label htmlFor="fc-topic" className="block text-xs font-medium text-slate-600 mb-1.5">
              Deck topic
            </label>
            <input
              id="fc-topic"
              type="text"
              maxLength={200}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Organic Chemistry Functional Groups"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fc-subject" className="block text-xs font-medium text-slate-600 mb-1.5">
                Subject
              </label>
              <select
                id="fc-subject"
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
              <label htmlFor="fc-count" className="block text-xs font-medium text-slate-600 mb-1.5">
                Cards
              </label>
              <select
                id="fc-count"
                value={count}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (val > 8 && !isPremium) {
                    onOpenUpgrade('Decks larger than 8 AI-generated cards require Premium.');
                    return;
                  }
                  setCount(val);
                }}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 outline-none focus:border-blue-500 tabular-nums"
              >
                <option value={6}>6 cards</option>
                <option value={8}>8 cards</option>
                <option value={12}>{isPremium ? '12 cards' : '12 cards (Premium)'}</option>
                <option value={16}>{isPremium ? '16 cards' : '16 cards (Premium)'}</option>
                <option value={20}>{isPremium ? '20 cards' : '20 cards (Premium)'}</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="fc-source" className="block text-xs font-medium text-slate-600 mb-1.5">
              Source notes (optional)
            </label>
            <textarea
              id="fc-source"
              rows={3}
              maxLength={12000}
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              placeholder="Paste notes to extract key terms automatically."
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
            className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating cards...
              </>
            ) : (
              'Generate flashcards'
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowAddCard((s) => !s)}
            className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Add a custom card
          </button>

          {showAddCard && (
            <div className="pt-2 border-t border-slate-100 space-y-2.5">
              <input
                type="text"
                placeholder="Front (term or question)"
                value={newFront}
                onChange={(e) => setNewFront(e.target.value)}
                maxLength={320}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm outline-none focus:border-blue-500"
              />
              <textarea
                rows={2}
                placeholder="Back (definition or answer)"
                value={newBack}
                onChange={(e) => setNewBack(e.target.value)}
                maxLength={600}
                className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 text-sm outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={(e) => void handleAddCard(e)}
                className="w-full min-h-[40px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
              >
                Add card to deck
              </button>
            </div>
          )}
        </form>

        <div className="lg:col-span-8 space-y-5">
          {activeDeck && card ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-blue-600">
                    {activeDeck.subject} · {masteredCount}/{activeDeck.cards.length} mastered
                  </p>
                  <h2 className="text-lg font-bold text-slate-900 mt-0.5">{activeDeck.title}</h2>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleShuffle}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    Shuffle
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveDeck()}
                    disabled={saving || Boolean(activeDeck.id)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {activeDeck.id ? (
                      <>
                        <BookmarkCheck className="w-3.5 h-3.5" />
                        Saved
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        {saving ? 'Saving...' : 'Save deck'}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {activeDeck.id && (
                <RetentionMeta
                  createdAt={activeDeck.createdAt}
                  expiresAt={activeDeck.expiresAt}
                  serverNowMs={serverNowMs}
                />
              )}

              {/* Mastery bar */}
              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-600 to-violet-600 transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>

              {/* 3D Flip Card */}
              <div className="flashcard-perspective">
                <button
                  type="button"
                  onClick={() => setFlipped((f) => !f)}
                  aria-label="Flip flashcard"
                  className="w-full h-64 sm:h-72 text-left relative block focus:outline-none"
                >
                  <div className={`flashcard-inner w-full h-full relative ${flipped ? 'is-flipped' : ''}`}>
                    {/* Front */}
                    <div className="flashcard-face absolute inset-0 rounded-2xl border border-slate-200 bg-gradient-to-br from-white to-blue-50/60 p-6 sm:p-8 flex flex-col justify-between">
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>Question / Term</span>
                        <span className="font-mono tabular-nums">
                          {idx + 1} / {activeDeck.cards.length}
                        </span>
                      </div>
                      <p className="text-xl sm:text-2xl font-bold text-slate-900 text-center leading-snug">
                        {card.front}
                      </p>
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>Tap card to flip</span>
                        <span>{card.mastered ? 'Mastered' : 'Learning'}</span>
                      </div>
                    </div>

                    {/* Back */}
                    <div className="flashcard-face flashcard-back absolute inset-0 rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-600 to-violet-700 text-white p-6 sm:p-8 flex flex-col justify-between">
                      <div className="flex items-center justify-between text-xs text-indigo-100">
                        <span>Answer</span>
                        <span className="font-mono tabular-nums">
                          {idx + 1} / {activeDeck.cards.length}
                        </span>
                      </div>
                      <p className="text-lg sm:text-xl font-medium text-center leading-relaxed">
                        {card.back}
                      </p>
                      <div className="text-xs text-indigo-100 text-center">Tap card to flip back</div>
                    </div>
                  </div>
                </button>
              </div>

              {card.hint && !flipped && (
                <div className="text-center">
                  {showHint ? (
                    <p className="text-xs text-indigo-700 bg-indigo-50 border border-indigo-100 rounded-xl px-4 py-2 inline-block">
                      Hint: {card.hint}
                    </p>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowHint(true)}
                      className="text-xs font-semibold text-indigo-600 hover:underline"
                    >
                      Show hint
                    </button>
                  )}
                </div>
              )}

              {/* Controls */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
                <div className="flex items-center justify-between sm:justify-start gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFlipped(false);
                      setShowHint(false);
                      setIdx((i) => Math.max(0, i - 1));
                    }}
                    disabled={idx === 0}
                    aria-label="Previous card"
                    className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlipped((f) => !f)}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    Flip
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFlipped(false);
                      setShowHint(false);
                      setIdx((i) => Math.min(activeDeck.cards.length - 1, i + 1));
                    }}
                    disabled={idx === activeDeck.cards.length - 1}
                    aria-label="Next card"
                    className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void toggleMastered(false)}
                    className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                  >
                    Still learning
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleMastered(true)}
                    className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <Check className="w-4 h-4" />
                    Mastered
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
              <h2 className="text-base font-bold text-slate-900">No active flashcard deck</h2>
              <p className="text-sm text-slate-500 mt-1.5 max-w-md mx-auto">
                Generate a deck from any subject on the left, or add your own custom cards to start reviewing.
              </p>
            </div>
          )}

          {decks.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Saved decks</h3>
                <span className="text-xs text-slate-400 tabular-nums">{decks.length}</span>
              </div>
              <div className="divide-y divide-slate-100">
                {decks.map((d) => (
                  <div key={d.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveDeck({
                          id: d.id,
                          title: d.title,
                          subject: d.subject,
                          cards: d.cards,
                          createdAt: d.createdAt,
                          expiresAt: d.expiresAt,
                        });
                        setIdx(0);
                        setFlipped(false);
                        setShowHint(false);
                      }}
                      className="text-left min-w-0 flex-1"
                    >
                      <p className="text-sm font-medium text-slate-900 truncate">{d.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {d.subject} · {d.masteredCount}/{d.cardsCount} mastered
                      </p>
                      <RetentionMeta
                        createdAt={d.createdAt}
                        expiresAt={d.expiresAt}
                        serverNowMs={serverNowMs}
                        compact
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteDeck(d.id)}
                      aria-label="Delete deck"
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
