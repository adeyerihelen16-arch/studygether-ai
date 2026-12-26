import fs from 'fs';
import path from 'path';

export const RETENTION_DAYS = 5;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const SCHEDULER_INTERVAL_MS = 15 * 60 * 1000;

// Strictly limited to AI-generated / saved study material collections.
// Never includes user profiles ('users/{uid}'), Auth accounts, or subscription/usage records.
export const RETENTION_COLLECTIONS = [
  'notes',
  'quizzes',
  'decks',
  'examPlans',
  'homework',
] as const;

export type RetentionCollection = (typeof RETENTION_COLLECTIONS)[number];

interface FirebaseConfigFile {
  projectId?: string;
  firestoreDatabaseId?: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig: FirebaseConfigFile = fs.existsSync(configPath)
  ? (JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseConfigFile)
  : {};

const PROJECT_ID = firebaseConfig.projectId || process.env.FIREBASE_PROJECT_ID || '';
const DATABASE_ID =
  firebaseConfig.firestoreDatabaseId || process.env.FIRESTORE_DATABASE_ID || '(default)';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DEFAULT_STATE_FILE = path.join(DATA_DIR, 'retention-status.json');

const UID_PATTERN = /^[a-zA-Z0-9_\-]{1,128}$/;

interface TrackedRetentionEntry {
  key: string; // `${uid}/${collection}/${docId}`
  uid: string;
  collection: RetentionCollection;
  expiresAtMs: number;
  source: 'expiresAt' | 'legacyCreatedAt';
}

interface RetentionStateFile {
  version: 1;
  lastScheduledRunAt: string | null;
  totalPurged: number;
  expiredAwaitingTokenCleanup: number;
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

interface FirestoreRestDoc {
  name?: string;
  fields?: Record<string, { timestampValue?: string } | undefined>;
}

interface FirestoreRestListResponse {
  documents?: FirestoreRestDoc[];
  nextPageToken?: string;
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
    version: 1,
    lastScheduledRunAt: null,
    totalPurged: 0,
    expiredAwaitingTokenCleanup: 0,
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
      version: 1,
      lastScheduledRunAt: typeof raw.lastScheduledRunAt === 'string' ? raw.lastScheduledRunAt : null,
      totalPurged: typeof raw.totalPurged === 'number' && Number.isFinite(raw.totalPurged) ? raw.totalPurged : 0,
      expiredAwaitingTokenCleanup:
        typeof raw.expiredAwaitingTokenCleanup === 'number' &&
        Number.isFinite(raw.expiredAwaitingTokenCleanup)
          ? raw.expiredAwaitingTokenCleanup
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

function parseTimestampMs(raw?: string): number | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Pure deterministic retention check based strictly on server time.
 * - Uses explicit `expiresAtMs` when available.
 * - Falls back to `createdAtMs + 5 days` for legacy records created before `expiresAt` existed.
 * - Marks expired at exactly 5 days (`serverNowMs >= effectiveExpiresAtMs`).
 */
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
  fetchImpl?: typeof fetch;
  stateFile?: string;
  projectId?: string;
  databaseId?: string;
}

/**
 * Purges expired saved study material documents for the verified authenticated student.
 * Strictly scopes all reads and deletes to `/users/{uid}/{studyCollection}/*` using the
 * caller's verified Firebase ID token, and refuses any document path outside that scope.
 */
export async function purgeExpiredUserDocuments(
  uid: string,
  idToken: string,
  options: PurgeOptions = {}
): Promise<PurgeResult> {
  if (!UID_PATTERN.test(uid)) {
    throw new Error('INVALID_UID');
  }
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('AUTH_MISSING');
  }

  const nowMs = options.nowMs ?? Date.now();
  const fetchFn = options.fetchImpl ?? fetch;
  const stateFile = options.stateFile ?? DEFAULT_STATE_FILE;
  const projectId = options.projectId ?? PROJECT_ID;
  const databaseId = options.databaseId ?? DATABASE_ID;

  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_NOT_CONFIGURED');
  }

  const deletedByCollection = emptyDeletedCounts();
  let deletedCount = 0;
  let retainedCount = 0;
  let skippedInvalidPath = 0;
  const errors: string[] = [];
  const freshTrackedForUser: Record<string, TrackedRetentionEntry> = {};

  const docRootPrefix = `projects/${projectId}/databases/${databaseId}/documents`;
  const apiBase = 'https://firestore.googleapis.com/v1';

  for (const col of RETENTION_COLLECTIONS) {
    const allowedPrefix = `${docRootPrefix}/users/${uid}/${col}/`;
    let pageToken: string | undefined;
    let pages = 0;

    while (pages < 20) {
      pages += 1;
      const listUrl = new URL(`${apiBase}/${docRootPrefix}/users/${uid}/${col}`);
      listUrl.searchParams.set('pageSize', '100');
      if (pageToken) {
        listUrl.searchParams.set('pageToken', pageToken);
      }

      const listRes = await fetchFn(listUrl.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      if (listRes.status === 404) {
        break;
      }
      if (!listRes.ok) {
        errors.push(`list_${col}_${listRes.status}`);
        break;
      }

      const payload = (await listRes.json().catch(() => ({}))) as FirestoreRestListResponse;
      const docs = Array.isArray(payload.documents) ? payload.documents : [];

      for (const docItem of docs) {
        const docName = typeof docItem.name === 'string' ? docItem.name : '';
        // Cross-student & collection boundary guard: never delete anything outside users/{uid}/{col}/
        if (!docName.startsWith(allowedPrefix)) {
          skippedInvalidPath += 1;
          continue;
        }
        const docId = docName.slice(allowedPrefix.length);
        if (!docId || docId.includes('/')) {
          skippedInvalidPath += 1;
          continue;
        }

        const createdAtMs = parseTimestampMs(docItem.fields?.createdAt?.timestampValue);
        const expiresAtMs = parseTimestampMs(docItem.fields?.expiresAt?.timestampValue);
        const evaluation = evaluateItemExpiration(createdAtMs, expiresAtMs, nowMs);

        if (!evaluation.hasValidTimestamp || evaluation.effectiveExpiresAtMs === null) {
          retainedCount += 1;
          continue;
        }

        const entryKey = `${uid}/${col}/${docId}`;

        if (evaluation.isExpired) {
          const delRes = await fetchFn(`${apiBase}/${docName}`, {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${idToken}`,
            },
          });
          if (delRes.ok || delRes.status === 404) {
            deletedCount += 1;
            deletedByCollection[col] += 1;
          } else {
            errors.push(`delete_${col}_${delRes.status}`);
          }
        } else {
          retainedCount += 1;
          freshTrackedForUser[entryKey] = {
            key: entryKey,
            uid,
            collection: col,
            expiresAtMs: evaluation.effectiveExpiresAtMs,
            source: evaluation.source === 'expiresAt' ? 'expiresAt' : 'legacyCreatedAt',
          };
        }
      }

      pageToken = typeof payload.nextPageToken === 'string' && payload.nextPageToken
        ? payload.nextPageToken
        : undefined;
      if (!pageToken) break;
    }
  }

  // Persist retention metadata atomically (never touches usage-store.json or user accounts)
  await withStateLock(async () => {
    const state = readState(stateFile);
    const nextTracked: Record<string, TrackedRetentionEntry> = {};
    for (const [k, v] of Object.entries(state.trackedItems)) {
      if (v.uid !== uid) {
        nextTracked[k] = v;
      }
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
 * Scheduled server-side sweep over tracked retention metadata.
 * Flags and clears expired entries from the backend retention index on a fixed interval.
 * Physical Firestore deletion happens both via the server-verified purge route (using the
 * owner's token) and Firestore server-clock rules / native TTL on `expiresAt`.
 */
export async function runScheduledRetentionSweep(
  options: { nowMs?: number; stateFile?: string } = {}
): Promise<{ removedExpiredEntries: number; activeTrackedEntries: number; ranAt: string }> {
  const nowMs = options.nowMs ?? Date.now();
  const stateFile = options.stateFile ?? DEFAULT_STATE_FILE;
  const ranAt = new Date(nowMs).toISOString();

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
    state.expiredAwaitingTokenCleanup += removedExpiredEntries;
    writeStateAtomic(stateFile, state);

    return {
      removedExpiredEntries,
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
