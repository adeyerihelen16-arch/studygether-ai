import { getAccessToken, getApiUrl } from './supabase';
import type {
  BillingInterval,
  DifficultyLevel,
  ExamTask,
  Flashcard,
  HomeworkMode,
  PaymentHistoryItem,
  PlanTier,
  PricingCatalogResponse,
  QuizQuestion,
  RetentionPurgeResult,
  RetentionStatusPayload,
  SubscriptionLifecycle,
  SubscriptionStatus,
} from '../types/study';

export class StudyApiError extends Error {
  status: number;
  code?: string;
  requiredPlan?: PlanTier;
  usage?: SubscriptionStatus;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; requiredPlan?: PlanTier; usage?: SubscriptionStatus }
  ) {
    super(message);
    this.name = 'StudyApiError';
    this.status = status;
    this.code = options?.code;
    this.requiredPlan = options?.requiredPlan;
    this.usage = options?.usage;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  if (!token) {
    throw new StudyApiError('Please sign in to use Studygether AI features.', 401, {
      code: 'AUTH_REQUIRED',
    });
  }
  return {
    Authorization: `Bearer ${token}`,
  };
}

async function requestJson<T>(
  path: string,
  options: { method: 'GET' | 'POST'; body?: unknown }
): Promise<T> {
  const authHeaders = await getAuthHeaders();
  const headers: Record<string, string> = {
    ...authHeaders,
    ...(options.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
  };

  const res = await fetch(getApiUrl(path), {
    method: options.method,
    headers,
    body: options.method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      data && typeof data.error === 'string'
        ? data.error
        : `Request failed with status ${res.status}`;
    throw new StudyApiError(message, res.status, {
      code: typeof data?.code === 'string' ? data.code : undefined,
      requiredPlan: data?.requiredPlan === 'premium' ? 'premium' : undefined,
      usage: data?.usage as SubscriptionStatus | undefined,
    });
  }
  return data as T;
}

export interface HomeworkAiResponse {
  summary: string;
  steps: string[];
  solution: string;
  finalAnswer: string;
  studyTip: string;
  mode: HomeworkMode;
  subject: string;
  level: string;
  usage?: SubscriptionStatus;
}

export interface NotesAiResponse {
  title: string;
  summary: string;
  keyPoints: string[];
  content: string;
  subject: string;
  level: string;
  usage?: SubscriptionStatus;
}

export interface QuizAiResponse {
  title: string;
  subject: string;
  difficulty: DifficultyLevel;
  questions: QuizQuestion[];
  usage?: SubscriptionStatus;
}

export interface FlashcardsAiResponse {
  title: string;
  subject: string;
  cards: Flashcard[];
  usage?: SubscriptionStatus;
}

export interface ExamPlanAiResponse {
  examTitle: string;
  subject: string;
  examDate: string;
  hoursPerDay: number;
  overview: string;
  strategyTips: string[];
  tasks: ExamTask[];
  usage?: SubscriptionStatus;
}

export interface AdminSubscriptionRow {
  uid: string;
  email: string;
  plan: PlanTier;
  allowanceType: 'lifetime' | 'monthly';
  allowlisted: boolean;
  billingInterval: BillingInterval | null;
  subscriptionStatus: SubscriptionLifecycle;
  currentPeriodEnd: string | null;
  lifetimeUsed: number;
  usedToday: number;
  used: number;
  limit: number;
  planUpdatedAt?: string;
}

export function fetchSubscriptionStatus(): Promise<SubscriptionStatus> {
  return requestJson<SubscriptionStatus>('/api/subscription/status', { method: 'GET' });
}

export async function fetchPricingCatalog(currency: string = 'USD'): Promise<PricingCatalogResponse> {
  const res = await fetch(getApiUrl(`/api/pricing?currency=${encodeURIComponent(currency)}`));
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw new StudyApiError(
      data?.error || 'Could not load pricing catalog right now.',
      res.status
    );
  }
  return data as PricingCatalogResponse;
}

export function createFlutterwaveCheckout(payload: {
  interval: BillingInterval;
  currency: string;
  name?: string;
}): Promise<{
  txRef: string;
  checkoutUrl: string;
  amount: number;
  currency: string;
  baseAmountUsd: number;
  baseCurrency: 'USD';
  interval: BillingInterval;
  mode: 'test';
  recurringPlanAttached: boolean;
}> {
  return requestJson('/api/billing/flutterwave/checkout', {
    method: 'POST',
    body: payload,
  });
}

export function verifyFlutterwavePayment(
  txRef: string,
  transactionId: string
): Promise<{
  ok: boolean;
  outcome: 'activated' | 'renewed' | 'duplicate';
  subscription?: SubscriptionStatus;
  payment?: PaymentHistoryItem;
}> {
  return requestJson(
    `/api/billing/flutterwave/verify?tx_ref=${encodeURIComponent(txRef)}&transaction_id=${encodeURIComponent(transactionId)}`,
    { method: 'GET' }
  );
}

export function cancelSubscription(): Promise<{
  ok: boolean;
  subscription?: SubscriptionStatus;
}> {
  return requestJson('/api/billing/flutterwave/cancel', {
    method: 'POST',
    body: {},
  });
}

export function fetchBillingHistory(): Promise<{ payments: PaymentHistoryItem[] }> {
  return requestJson('/api/billing/history', { method: 'GET' });
}

export function adminListSubscriptions(): Promise<{ users: AdminSubscriptionRow[] }> {
  return requestJson<{ users: AdminSubscriptionRow[] }>('/api/admin/subscriptions', {
    method: 'GET',
  });
}

export function adminSetUserPlan(
  uid: string,
  plan: PlanTier
): Promise<{ uid: string; plan: PlanTier; email: string }> {
  return requestJson<{ uid: string; plan: PlanTier; email: string }>('/api/admin/set-plan', {
    method: 'POST',
    body: { uid, plan },
  });
}

export function fetchRetentionStatus(): Promise<RetentionStatusPayload> {
  return requestJson<RetentionStatusPayload>('/api/retention/status', { method: 'GET' });
}

export function purgeExpiredContent(): Promise<RetentionPurgeResult> {
  return requestJson<RetentionPurgeResult>('/api/retention/purge-expired', {
    method: 'POST',
    body: {},
  });
}

export function requestHomeworkHelp(payload: {
  question: string;
  subject: string;
  level: string;
  mode: HomeworkMode;
  imageBase64?: string;
  imageMimeType?: string;
}): Promise<HomeworkAiResponse> {
  return requestJson<HomeworkAiResponse>('/api/ai/homework', { method: 'POST', body: payload });
}

export function requestStudyNotes(payload: {
  topic: string;
  subject: string;
  level: string;
  sourceText: string;
}): Promise<NotesAiResponse> {
  return requestJson<NotesAiResponse>('/api/ai/notes', { method: 'POST', body: payload });
}

export function requestQuizGeneration(payload: {
  topic: string;
  subject: string;
  difficulty: DifficultyLevel;
  count: number;
  sourceText?: string;
}): Promise<QuizAiResponse> {
  return requestJson<QuizAiResponse>('/api/ai/quiz', { method: 'POST', body: payload });
}

export function requestFlashcardsGeneration(payload: {
  topic: string;
  subject: string;
  count: number;
  sourceText?: string;
}): Promise<FlashcardsAiResponse> {
  return requestJson<FlashcardsAiResponse>('/api/ai/flashcards', { method: 'POST', body: payload });
}

export function requestExamPlan(payload: {
  examTitle: string;
  subject: string;
  examDate: string;
  hoursPerDay: number;
  focusAreas: string;
  level: string;
}): Promise<ExamPlanAiResponse> {
  return requestJson<ExamPlanAiResponse>('/api/ai/exam-plan', { method: 'POST', body: payload });
}
