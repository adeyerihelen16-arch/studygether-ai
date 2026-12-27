import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface PublicRuntimeConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  siteUrl: string;
  apiBaseUrl: string;
}

function normalizeUrl(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed === 'MY_APP_URL') return '';
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^localhost(:|\/|$)|^127\.0\.0\.1(:|\/|$)/i.test(trimmed)
    ? `http://${trimmed}`
    : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().replace(/\/+$/, '');
    }
  } catch {
    return '';
  }
  return '';
}

function normalizeSupabaseUrl(raw: string | undefined): string {
  const normalized = normalizeUrl(raw);
  if (!normalized) return '';
  return normalized
    .replace(/\/(rest|auth|storage|realtime|functions)\/v\d+\/?$/i, '')
    .replace(/\/+$/, '');
}

function readBuildTimeConfig(): PublicRuntimeConfig {
  const url =
    (typeof __SG_SUPABASE_URL__ === 'string' ? __SG_SUPABASE_URL__ : '') ||
    (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
    '';
  const anonKey =
    (typeof __SG_SUPABASE_ANON_KEY__ === 'string' ? __SG_SUPABASE_ANON_KEY__ : '') ||
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
    '';
  const siteUrl =
    (typeof __SG_SITE_URL__ === 'string' ? __SG_SITE_URL__ : '') ||
    (import.meta.env.VITE_SITE_URL as string | undefined) ||
    '';
  const apiBaseUrl =
    (typeof __SG_API_BASE_URL__ === 'string' ? __SG_API_BASE_URL__ : '') ||
    (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
    '';

  return {
    supabaseUrl: normalizeSupabaseUrl(url),
    supabaseAnonKey: (anonKey || '').trim(),
    siteUrl: normalizeUrl(siteUrl),
    apiBaseUrl: normalizeUrl(apiBaseUrl),
  };
}

let activeConfig: PublicRuntimeConfig = readBuildTimeConfig();
let clientInstance: SupabaseClient | null = null;
let runtimeConfigPromise: Promise<PublicRuntimeConfig> | null = null;

function createSupabaseClient(cfg: PublicRuntimeConfig): SupabaseClient | null {
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
    return null;
  }
  return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
  });
}

clientInstance = createSupabaseClient(activeConfig);

/**
 * Resolves the API URL, supporting both same-origin hosting and
 * Cloudflare Pages frontend talking to a separate backend server.
 */
export function getApiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return activeConfig.apiBaseUrl ? `${activeConfig.apiBaseUrl}${cleanPath}` : cleanPath;
}

/**
 * Loads public runtime Supabase settings from `/api/config` if build-time
 * variables were not baked into the static bundle (e.g. Docker / Node server runtime).
 * Only ever reads the public SUPABASE_URL, SUPABASE_ANON_KEY, and site URL.
 */
export async function ensureSupabaseConfig(): Promise<PublicRuntimeConfig> {
  if (activeConfig.supabaseUrl && activeConfig.supabaseAnonKey && clientInstance) {
    return activeConfig;
  }
  if (runtimeConfigPromise) {
    return runtimeConfigPromise;
  }
  runtimeConfigPromise = (async () => {
    try {
      const res = await fetch(getApiUrl('/api/config'), { method: 'GET' });
      if (res.ok) {
        const data = (await res.json()) as Partial<PublicRuntimeConfig>;
        const next: PublicRuntimeConfig = {
          supabaseUrl: normalizeSupabaseUrl(data.supabaseUrl) || activeConfig.supabaseUrl,
          supabaseAnonKey:
            typeof data.supabaseAnonKey === 'string' && data.supabaseAnonKey.trim()
              ? data.supabaseAnonKey.trim()
              : activeConfig.supabaseAnonKey,
          siteUrl: normalizeUrl(data.siteUrl) || activeConfig.siteUrl,
          apiBaseUrl: activeConfig.apiBaseUrl,
        };
        activeConfig = next;
        if (next.supabaseUrl && next.supabaseAnonKey && !clientInstance) {
          clientInstance = createSupabaseClient(next);
        }
      }
    } catch {
      // Static-only hosting or offline: keep build-time config
    } finally {
      runtimeConfigPromise = null;
    }
    return activeConfig;
  })();
  return runtimeConfigPromise;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(clientInstance && activeConfig.supabaseUrl && activeConfig.supabaseAnonKey);
}

export function getSupabaseClient(): SupabaseClient {
  if (!clientInstance) {
    throw new Error(
      'Supabase is not configured yet. Set SUPABASE_URL and SUPABASE_ANON_KEY in your environment variables.'
    );
  }
  return clientInstance;
}

export async function getAccessToken(): Promise<string | null> {
  if (!clientInstance) return null;
  const { data } = await clientInstance.auth.getSession();
  return data.session?.access_token || null;
}

/**
 * Computes the redirect URL for Supabase email verification, OAuth, and password reset.
 * Uses the configured Cloudflare Pages SITE_URL when available, else the current origin.
 */
export function getAuthRedirectUrl(pathWithQuery = ''): string {
  const base =
    activeConfig.siteUrl ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  if (!base) return pathWithQuery;
  if (!pathWithQuery) return base;
  const clean = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  return `${base}${clean}`;
}

export function getPublicSiteUrl(): string {
  return (
    activeConfig.siteUrl ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  );
}

export function isOfflineDbError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  return /failed to fetch|networkerror|network request failed|offline|timeout|connection refused/i.test(
    raw
  );
}

export function getFriendlyDbError(
  err: unknown,
  fallback = 'Could not sync with the database. Please try again.'
): string {
  const code = (err as { code?: string })?.code || '';
  const raw = err instanceof Error ? err.message : String((err as { message?: string })?.message || err || '');

  if (code === '42501' || /row-level security|permission denied|not authorized/i.test(raw)) {
    return 'Permission denied while accessing your account data. Make sure you are signed in with a verified email and try again.';
  }
  if (code === '42P01' || /relation .* does not exist|schema cache/i.test(raw)) {
    return 'Database tables are not set up yet. Run supabase/migrations/001_initial_schema.sql in your Supabase SQL Editor.';
  }
  if (code === 'PGRST301' || /jwt expired|invalid jwt|unauthenticated/i.test(raw)) {
    return 'Your sign-in session expired. Please sign in again.';
  }
  if (/supabase is not configured/i.test(raw)) {
    return 'Supabase is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY to connect your database.';
  }
  if (isOfflineDbError(err)) {
    return 'Cannot reach Supabase right now. Check your internet connection and tap Retry.';
  }
  return raw && raw.length < 200 ? raw : fallback;
}
