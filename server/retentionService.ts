import fs from 'fs';
import path from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createUserScopedSupabaseClient,
  getServiceRoleSupabaseClient,
  getSupabaseConfigStatus,
} from './supabaseAdmin.ts';

export const RETENTION_DAYS = 5;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const SCHEDULER_INTERVAL_MS = 15 * 60 * 1000;

// Strictly limited to AI-generated / saved study material tables.
// Never includes auth.users, profiles, subscriptions, or payments.
export const RETENTION_TABLES = [
  { key: 'notes', table: 'study_notes' },
  { key: 'quizzes', table: 'quizzes' },
  { key: 'decks', table: 'flashcard_decks' },
  { key: 'examPlans', table: 'exam_plans' },
  { key: 'homework', table: 'homework_sessions' },
] as const;

export const RETENTION_COLLECTIONS = [
  'notes',
  'quizzes',
  'decks',
  'examPlans',
  'homework',
] as const;

export type RetentionCollection = (typeof RETENTION_COLLECTIONS)[number];

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DEFAULT_STATE_FILE = path.join(DATA_DIR, 'retention-status.json');
const UUID_OR_UID_PATTERN = /^[a-zA-Z0-9_\-]{6,128}$/;

interface TrackedRetentionEntry {
  key: string;
  uid: string;
  collection: RetentionCollection;
  expiresAtMs: number;
  source: 'expiresAt' | 'legacyCreatedAt';
}

interface RetentionStateFile {
  version: 2;
  lastScheduledRunAt: string | null;
  totalPurged: number;
  trackedItems: Record<string, TrackedRetentionEntry>;
}

export interface ExpirationEvaluation {
  hasValidTimestamp: boolean;
  effectiveExpiresAtMs: number | null;
  source: 'expiresAt' | 'legacyCreatedAt' | 'none';
  isExpired: boolean;
  remainingMs: number;
  daysRemaining: number;
}

export interface PurgeResult {
  deletedCount: number;
  deletedByCollection: Record<RetentionCollection, number>;
  retainedCount: number;
  skippedInvalidPath: number;
  errors: string[];
  retentionDays: number;
  retentionMs: number;
  serverNow: number;
}

export interface RetentionStatusResponse {
  retentionDays: number;
  retentionMs: number;
  collections: readonly RetentionCollection[];
  serverNow: number;
  schedulerActive: boolean;
  schedulerIntervalMinutes: number;
  lastScheduledRunAt: string | null;
  totalPurged: number;
  yourTrackedActiveCount: number;
}

function emptyDeletedCounts(): Record<RetentionCollection, number> {
  return {
    notes: 0,
    quizzes: 0,
    decks: 0,
    examPlans: 0,
    homework: 0,
  };
}

function defaultState(): RetentionStateFile {
  return {
    version: 2,
    lastScheduledRunAt: null,
    totalPurged: 0,
    trackedItems: {},
  };
}

function ensurePrivateDir(filePath: string) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function readState(stateFile: string): RetentionStateFile {
  if (!fs.existsSync(stateFile)) return defaultState();
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as Partial<RetentionStateFile>;
    return {
      version: 2,
      lastScheduledRunAt: typeof raw.lastScheduledRunAt === 'string' ? raw.lastScheduledRunAt : null,
      totalPurged:
        typeof raw.totalPurged === 'number' && Number.isFinite(raw.totalPurged)
          ? raw.totalPurged
          : 0,
      trackedItems:
        raw.trackedItems && typeof raw.trackedItems === 'object' ? raw.trackedItems : {},
    };
  } catch {
    return defaultState();
  }
}

function writeStateAtomic(stateFile: string, state: RetentionStateFile) {
  ensurePrivateDir(stateFile);
  const tmpPath = `${stateFile}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, stateFile);
}

let stateLock: Promise<unknown> = Promise.resolve();
function withStateLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = stateLock.then(fn, fn);
  stateLock = next.catch(() => {});
  return next;
}

function parseTimestampMs(raw?: string | null): number | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function evaluateItemExpiration(
  createdAtMs: number | null | undefined,
  expiresAtMs: number | null | undefined,
  serverNowMs: number
): ExpirationEvaluation {
  let effectiveExpiresAtMs: number | null = null;
  let source: 'expiresAt' | 'legacyCreatedAt' | 'none' = 'none';

  if (typeof expiresAtMs === 'number' && Number.isFinite(expiresAtMs) && expiresAtMs > 0) {
    effectiveExpiresAtMs = expiresAtMs;
    source = 'expiresAt';
  } else if (typeof createdAtMs === 'number' && Number.isFinite(createdAtMs) && createdAtMs > 0) {
    effectiveExpiresAtMs = createdAtMs + RETENTION_MS;
    source = 'legacyCreatedAt';
  }

  if (effectiveExpiresAtMs === null) {
    return {
      hasValidTimestamp: false,
      effectiveExpiresAtMs: null,
      source: 'none',
      isExpired: false,
      remainingMs: RETENTION_MS,
      daysRemaining: RETENTION_DAYS,
    };
  }

  const remainingMs = Math.max(0, effectiveExpiresAtMs - serverNowMs);
  const isExpired = serverNowMs >= effectiveExpiresAtMs;
  const daysRemaining = isExpired ? 0 : Math.ceil(remainingMs / 86_400_000);

  return {
    hasValidTimestamp: true,
    effectiveExpiresAtMs,
    source,
    isExpired,
    remainingMs,
    daysRemaining,
  };
}

export interface PurgeOptions {
  nowMs?: number;
  stateFile?: string;
  supabaseClient?: SupabaseClient;
}

/**
 * Purges expired saved study material rows strictly for the verified authenticated student
 * in Supabase PostgreSQL using caller-scoped JWT (enforcing RLS) + explicit owner_id filter.
 */
export async function purgeExpiredUserDocuments(
  uid: string,
  accessToken: string,
  options: PurgeOptions = {}
): Promise<PurgeResult> {
  if (!UUID_OR_UID_PATTERN.test(uid)) {
    throw new Error('INVALID_UID');
  }
  if (!accessToken || typeof accessToken !== 'string') {
    throw new Error('AUTH_MISSING');
  }

  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const stateFile = options.stateFile ?? DEFAULT_STATE_FILE;

  const deletedByCollection = emptyDeletedCounts();
  let deletedCount = 0;
  let retainedCount = 0;
  const skippedInvalidPath = 0;
  const errors: string[] = [];
  const freshTrackedForUser: Record<string, TrackedRetentionEntry> = {};

  let client: SupabaseClient | null = options.supabaseClient ?? null;
  if (!client) {
    const status = getSupabaseConfigStatus();
    if (!status.configured) {
      return {
        deletedCount: 0,
        deletedByCollection,
        retainedCount: 0,
        skippedInvalidPath: 0,
        errors: [],
        retentionDays: RETENTION_DAYS,
        retentionMs: RETENTION_MS,
        serverNow: nowMs,
      };
    }
    client = getServiceRoleSupabaseClient() ?? createUserScopedSupabaseClient(accessToken);
  }

  for (const { key, table } of RETENTION_TABLES) {
    // Delete expired rows belonging strictly to this user
    const { data: deletedRows, error: delErr } = await client
      .from(table)
      .delete()
      .eq('owner_id', uid)
      .lte('expires_at', nowIso)
      .select('id');

    if (delErr) {
      errors.push(`delete_${key}_${delErr.code || 'err'}`);
    } else if (Array.isArray(deletedRows)) {
      deletedByCollection[key] += deletedRows.length;
      deletedCount += deletedRows.length;
    }

    // Track remaining active items for this user
    const { data: activeRows, error: selErr } = await client
      .from(table)
      .select('id, created_at, expires_at')
      .eq('owner_id', uid)
      .gt('expires_at', nowIso)
      .limit(200);

    if (selErr) {
      errors.push(`list_${key}_${selErr.code || 'err'}`);
    } else if (Array.isArray(activeRows)) {
      for (const row of activeRows) {
        const expMs = parseTimestampMs(row.expires_at);
        const crtMs = parseTimestampMs(row.created_at);
        const evalRes = evaluateItemExpiration(crtMs, expMs, nowMs);
        if (evalRes.hasValidTimestamp && evalRes.effectiveExpiresAtMs) {
          const entryKey = `${uid}/${key}/${String(row.id)}`;
          freshTrackedForUser[entryKey] = {
            key: entryKey,
            uid,
            collection: key,
            expiresAtMs: evalRes.effectiveExpiresAtMs,
            source: evalRes.source === 'expiresAt' ? 'expiresAt' : 'legacyCreatedAt',
          };
          retainedCount += 1;
        }
      }
    }
  }

  await withStateLock(async () => {
    const state = readState(stateFile);
    const nextTracked: Record<string, TrackedRetentionEntry> = {};
    for (const [k, v] of Object.entries(state.trackedItems)) {
      if (v.uid !== uid) nextTracked[k] = v;
    }
    for (const [k, v] of Object.entries(freshTrackedForUser)) {
      nextTracked[k] = v;
    }
    state.trackedItems = nextTracked;
    state.totalPurged += deletedCount;
    writeStateAtomic(stateFile, state);
  });

  return {
    deletedCount,
    deletedByCollection,
    retainedCount,
    skippedInvalidPath,
    errors,
    retentionDays: RETENTION_DAYS,
    retentionMs: RETENTION_MS,
    serverNow: nowMs,
  };
}

/**
 * Scheduled backend sweep.
 * When SUPABASE_SERVICE_ROLE_KEY is configured, calls PostgreSQL RPC `purge_expired_study_content()`
 * to physically delete expired study rows across all students (never touching profiles/accounts/billing).
 */
export async function runScheduledRetentionSweep(
  options: { nowMs?: number; stateFile?: string; serviceClient?: SupabaseClient | null } = {}
): Promise<{ removedExpiredEntries: number; activeTrackedEntries: number; ranAt: string }> {
  const nowMs = options.nowMs ?? Date.now();
  const stateFile = options.stateFile ?? DEFAULT_STATE_FILE;
  const ranAt = new Date(nowMs).toISOString();

  let dbPurged = 0;
  const serviceClient =
    options.serviceClient !== undefined ? options.serviceClient : getServiceRoleSupabaseClient();
  if (serviceClient) {
    try {
      const { data, error } = await serviceClient.rpc('purge_expired_study_content');
      if (!error && data && typeof (data as { total?: number }).total === 'number') {
        dbPurged = (data as { total: number }).total;
      }
    } catch (err) {
      console.error('Supabase scheduled purge_expired_study_content error:', err);
    }
  }

  return withStateLock(async () => {
    const state = readState(stateFile);
    let removedExpiredEntries = 0;
    const active: Record<string, TrackedRetentionEntry> = {};

    for (const [k, entry] of Object.entries(state.trackedItems)) {
      if (typeof entry.expiresAtMs === 'number' && nowMs >= entry.expiresAtMs) {
        removedExpiredEntries += 1;
      } else {
        active[k] = entry;
      }
    }

    state.trackedItems = active;
    state.lastScheduledRunAt = ranAt;
    state.totalPurged += dbPurged;
    writeStateAtomic(stateFile, state);

    return {
      removedExpiredEntries: Math.max(removedExpiredEntries, dbPurged),
      activeTrackedEntries: Object.keys(active).length,
      ranAt,
    };
  });
}

let schedulerTimer: NodeJS.Timeout | null = null;

export function startRetentionScheduler(): void {
  if (schedulerTimer) return;
  void runScheduledRetentionSweep().catch((err) => {
    console.error('Initial retention sweep failed:', err);
  });
  schedulerTimer = setInterval(() => {
    void runScheduledRetentionSweep().catch((err) => {
      console.error('Scheduled retention sweep failed:', err);
    });
  }, SCHEDULER_INTERVAL_MS);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

export async function getRetentionServiceStatus(
  uid: string,
  options: { stateFile?: string; nowMs?: number } = {}
): Promise<RetentionStatusResponse> {
  const stateFile = options.stateFile ?? DEFAULT_STATE_FILE;
  const nowMs = options.nowMs ?? Date.now();
  const state = readState(stateFile);

  let yourTrackedActiveCount = 0;
  for (const entry of Object.values(state.trackedItems)) {
    if (entry.uid === uid && entry.expiresAtMs > nowMs) {
      yourTrackedActiveCount += 1;
    }
  }

  return {
    retentionDays: RETENTION_DAYS,
    retentionMs: RETENTION_MS,
    collections: RETENTION_COLLECTIONS,
    serverNow: nowMs,
    schedulerActive: Boolean(schedulerTimer),
    schedulerIntervalMinutes: Math.round(SCHEDULER_INTERVAL_MS / 60_000),
    lastScheduledRunAt: state.lastScheduledRunAt,
    totalPurged: state.totalPurged,
    yourTrackedActiveCount,
  };
}
