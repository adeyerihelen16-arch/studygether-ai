export type SchoolLevel = 'High School' | 'University' | 'Graduate' | 'Self-Learner';
export type DifficultyLevel = 'Easy' | 'Medium' | 'Hard';
export type HomeworkMode = 'Step-by-step' | 'Hint first' | 'Concept check';
export type PlanTier = 'free' | 'premium';
export type AllowanceType = 'lifetime' | 'monthly';
export type BillingInterval = 'monthly' | 'yearly';
export type SubscriptionLifecycle =
  | 'free'
  | 'active'
  | 'cancelled'
  | 'past_due'
  | 'expired'
  | 'manual';

export type TimestampValue =
  | string
  | Date
  | { seconds: number; nanoseconds?: number }
  | { toMillis: () => number }
  | { toDate: () => Date }
  | null
  | undefined;

export interface PlanFeatures {
  homeworkPhoto: boolean;
  conceptCheckMode: boolean;
  hardQuizzes: boolean;
  maxQuizQuestions: number;
  maxFlashcards: number;
  maxExamTasks: number;
}

export interface SubscriptionStatus {
  uid: string;
  email: string;
  plan: PlanTier;
  planLabel: string;
  allowanceType: AllowanceType;
  limit: number;
  used: number;
  remaining: number;
  lifetimeUsed: number;
  usedToday: number;
  calendarDay: string;
  resetAt: string | null;
  billingInterval: BillingInterval | null;
  subscriptionStatus: SubscriptionLifecycle;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  billingPeriodStart: string | null;
  billingPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  provider: 'flutterwave' | 'admin' | 'allowlist' | null;
  hasActiveProviderSubscription: boolean;
  isAdmin: boolean;
  features: PlanFeatures;
}

export interface CurrencyMeta {
  code: string;
  name: string;
  symbol: string;
  decimals: number;
  region: string;
  rateAvailable: boolean;
  exchangeRate: number | null;
}

export interface PriceQuote {
  interval: BillingInterval;
  baseCurrency: 'USD';
  baseAmountUsd: number;
  currency: string;
  amount: number;
  decimals: number;
  exchangeRate: number;
  fxApplied: boolean;
}

export interface PricingCatalogResponse {
  provider: 'flutterwave';
  mode: 'test';
  baseCurrency: 'USD';
  monthlyUsd: number;
  yearlyUsd: number;
  yearlySavingsPercent: number;
  freeLifetimeLimit: number;
  premiumMonthlyLimit: number;
  selectedCurrency: string;
  fxAvailable: boolean;
  fxSource: string | null;
  fxUpdatedAt: string | null;
  currencies: CurrencyMeta[];
  quotes: {
    monthly: PriceQuote;
    yearly: PriceQuote;
  };
  flutterwave: {
    configured: boolean;
    mode: 'test';
    liveKeyBlocked: boolean;
    missing: string[];
    hasRecurringPlans: {
      monthly: boolean;
      yearly: boolean;
    };
  };
}

export interface PaymentHistoryItem {
  txRef: string;
  planInterval: BillingInterval;
  baseCurrency: 'USD';
  baseAmountUsd: number;
  expectedCurrency: string;
  expectedAmount: number;
  paidCurrency?: string;
  paidAmount?: number;
  status: 'pending' | 'successful' | 'failed' | 'cancelled';
  transactionId?: string;
  failureReason?: string;
  periodStart?: string;
  periodEnd?: string;
  isRenewal?: boolean;
  createdAt: string;
  verifiedAt?: string;
}

export type AppView =
  | 'dashboard'
  | 'homework'
  | 'notes'
  | 'quiz'
  | 'flashcards'
  | 'exam'
  | 'profile';

export const SUBJECTS = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'Computer Science',
  'History',
  'Literature',
  'Economics',
  'Psychology',
  'Languages',
  'General',
] as const;

export const SCHOOL_LEVELS: SchoolLevel[] = [
  'High School',
  'University',
  'Graduate',
  'Self-Learner',
];

// Validation boundaries synced with supabase/migrations/001_initial_schema.sql
export const LIMITS = {
  displayNameMax: 80,
  goalMax: 200,
  titleMax: 140,
  subjectMax: 60,
  levelMax: 40,
  summaryMax: 1200,
  noteContentMax: 16000,
  keyPointsMax: 12,
  quizQuestionsMax: 20,
  flashcardsMax: 40,
  examOverviewMax: 1500,
  examTipsMax: 8,
  examTasksMax: 40,
  questionMax: 2500,
  solutionMax: 12000,
  stepsMax: 15,
  finalAnswerMax: 1000,
  studyTipMax: 600,
};

export interface UserProfile {
  ownerId: string;
  displayName: string;
  email: string;
  schoolLevel: SchoolLevel;
  goal: string;
  role?: 'student' | 'admin';
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export const RETENTION_DAYS = 5;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface RetentionPurgeResult {
  deletedCount: number;
  deletedByCollection: {
    notes: number;
    quizzes: number;
    decks: number;
    examPlans: number;
    homework: number;
  };
  retainedCount: number;
  skippedInvalidPath: number;
  errors: string[];
  retentionDays: number;
  retentionMs: number;
  serverNow: number;
}

export interface RetentionStatusPayload {
  retentionDays: number;
  retentionMs: number;
  collections: string[];
  serverNow: number;
  schedulerActive: boolean;
  schedulerIntervalMinutes: number;
  lastScheduledRunAt: string | null;
  totalPurged: number;
  yourTrackedActiveCount: number;
}

export interface StudyNote {
  id: string;
  ownerId: string;
  title: string;
  subject: string;
  level: string;
  summary: string;
  content: string;
  keyPoints: string[];
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
  expiresAt?: TimestampValue;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface Quiz {
  id: string;
  ownerId: string;
  title: string;
  subject: string;
  difficulty: DifficultyLevel;
  questionsCount: number;
  questions: QuizQuestion[];
  lastScore: number;
  bestScore: number;
  attempts: number;
  completed: boolean;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
  expiresAt?: TimestampValue;
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  hint: string;
  mastered: boolean;
}

export interface FlashcardDeck {
  id: string;
  ownerId: string;
  title: string;
  subject: string;
  cardsCount: number;
  masteredCount: number;
  cards: Flashcard[];
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
  expiresAt?: TimestampValue;
}

export interface ExamTask {
  id: string;
  dayLabel: string;
  title: string;
  focus: string;
  durationMinutes: number;
  type: 'Learn' | 'Practice' | 'Recall' | 'Mock Exam' | string;
  done: boolean;
}

export interface ExamPlan {
  id: string;
  ownerId: string;
  examTitle: string;
  subject: string;
  examDate: string;
  hoursPerDay: number;
  overview: string;
  strategyTips: string[];
  tasks: ExamTask[];
  completedTasks: number;
  totalTasks: number;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
  expiresAt?: TimestampValue;
}

export interface HomeworkSession {
  id: string;
  ownerId: string;
  question: string;
  subject: string;
  level: string;
  mode: HomeworkMode;
  summary: string;
  solution: string;
  steps: string[];
  finalAnswer: string;
  studyTip: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
  expiresAt?: TimestampValue;
}

export function timestampToMillis(value: TimestampValue): number | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof (value as { toMillis?: () => number }).toMillis === 'function') {
    const ms = (value as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
    const ms = (value as { toDate: () => Date }).toDate().getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof (value as { seconds?: number }).seconds === 'number') {
    const ms = (value as { seconds: number }).seconds * 1000;
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  return null;
}

export function formatShortDate(value: TimestampValue): string {
  const ms = timestampToMillis(value);
  if (ms === null) return 'Just now';
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatRetentionDate(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return '—';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export interface RetentionInfo {
  createdMs: number | null;
  expiresMs: number | null;
  createdLabel: string;
  expiresLabel: string;
  daysRemaining: number;
  isExpiringSoon: boolean;
  isExpired: boolean;
  badgeText: string;
}

export function getRetentionInfo(
  createdAt: TimestampValue,
  expiresAt: TimestampValue,
  serverNowMs?: number
): RetentionInfo {
  const now =
    typeof serverNowMs === 'number' && Number.isFinite(serverNowMs) ? serverNowMs : Date.now();
  const createdMs = timestampToMillis(createdAt);
  const explicitExpiresMs = timestampToMillis(expiresAt);
  const effectiveExpiresMs =
    explicitExpiresMs ?? (createdMs !== null ? createdMs + RETENTION_MS : null);

  if (effectiveExpiresMs === null) {
    return {
      createdMs,
      expiresMs: now + RETENTION_MS,
      createdLabel: formatRetentionDate(createdMs ?? now),
      expiresLabel: formatRetentionDate(now + RETENTION_MS),
      daysRemaining: RETENTION_DAYS,
      isExpiringSoon: false,
      isExpired: false,
      badgeText: `${RETENTION_DAYS} days left`,
    };
  }

  const remainingMs = Math.max(0, effectiveExpiresMs - now);
  const isExpired = now >= effectiveExpiresMs;
  const daysRemaining = isExpired ? 0 : Math.ceil(remainingMs / 86_400_000);
  const isExpiringSoon = !isExpired && daysRemaining <= 1;

  let badgeText: string;
  if (isExpired) {
    badgeText = 'Expired';
  } else if (remainingMs < 3_600_000) {
    badgeText = 'Expires soon';
  } else if (daysRemaining === 1) {
    const hoursLeft = Math.max(1, Math.ceil(remainingMs / 3_600_000));
    badgeText = hoursLeft >= 24 ? '1 day left' : `${hoursLeft}h left`;
  } else {
    badgeText = `${daysRemaining} days left`;
  }

  return {
    createdMs: createdMs ?? effectiveExpiresMs - RETENTION_MS,
    expiresMs: effectiveExpiresMs,
    createdLabel: formatRetentionDate(createdMs ?? effectiveExpiresMs - RETENTION_MS),
    expiresLabel: formatRetentionDate(effectiveExpiresMs),
    daysRemaining,
    isExpiringSoon,
    isExpired,
    badgeText,
  };
}

export function daysUntil(dateStr: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return 0;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const targetUtc = new Date(`${dateStr}T00:00:00Z`).getTime();
  return Math.max(0, Math.ceil((targetUtc - todayUtc) / 86_400_000));
}

export function sanitizeId(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
