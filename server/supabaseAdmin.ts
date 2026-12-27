import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseBackendConfig {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
  siteUrl: string;
}

export interface SupabaseConfigStatus {
  configured: boolean;
  hasServiceRole: boolean;
  missing: string[];
}

export interface VerifiedSupabaseUser {
  uid: string;
  email: string;
  email_verified: boolean;
}

function normalizeHttpUrl(raw: string | undefined): string {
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

function normalizeSupabaseProjectUrl(raw: string | undefined): string {
  const normalized = normalizeHttpUrl(raw);
  if (!normalized) return '';
  return normalized
    .replace(/\/(rest|auth|storage|realtime|functions)\/v\d+\/?$/i, '')
    .replace(/\/+$/, '');
}

export function readSupabaseBackendConfig(
  env: NodeJS.ProcessEnv = process.env
): SupabaseBackendConfig {
  const url = normalizeSupabaseProjectUrl(env.SUPABASE_URL || env.VITE_SUPABASE_URL);
  const anonKey = (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const siteUrl = normalizeHttpUrl(env.SITE_URL || env.CLOUDFLARE_PAGES_URL || env.VITE_SITE_URL || env.APP_URL);
  return { url, anonKey, serviceRoleKey, siteUrl };
}

export function getSupabaseConfigStatus(
  env: NodeJS.ProcessEnv = process.env
): SupabaseConfigStatus {
  const cfg = readSupabaseBackendConfig(env);
  const missing: string[] = [];
  if (!cfg.url) missing.push('SUPABASE_URL');
  if (!cfg.anonKey) missing.push('SUPABASE_ANON_KEY');
  return {
    configured: Boolean(cfg.url && cfg.anonKey),
    hasServiceRole: Boolean(cfg.url && cfg.serviceRoleKey),
    missing,
  };
}

let cachedAuthClient: { key: string; client: SupabaseClient } | null = null;
let cachedServiceClient: { key: string; client: SupabaseClient } | null = null;

function getAuthVerificationClient(): SupabaseClient {
  const cfg = readSupabaseBackendConfig();
  const apiKey = cfg.serviceRoleKey || cfg.anonKey;
  if (!cfg.url || !apiKey) {
    throw new Error('SUPABASE_NOT_CONFIGURED');
  }
  const cacheKey = `${cfg.url}|${apiKey.slice(0, 12)}`;
  if (!cachedAuthClient || cachedAuthClient.key !== cacheKey) {
    cachedAuthClient = {
      key: cacheKey,
      client: createClient(cfg.url, apiKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      }),
    };
  }
  return cachedAuthClient.client;
}

/**
 * Returns a server-only Supabase client with elevated service role access.
 * STRICTLY for backend scheduled retention cleanup, webhook ledger writes, and admin tasks.
 * Never expose this client or its key to the frontend.
 */
export function getServiceRoleSupabaseClient(): SupabaseClient | null {
  const cfg = readSupabaseBackendConfig();
  if (!cfg.url || !cfg.serviceRoleKey) {
    return null;
  }
  const cacheKey = `${cfg.url}|${cfg.serviceRoleKey.slice(0, 12)}`;
  if (!cachedServiceClient || cachedServiceClient.key !== cacheKey) {
    cachedServiceClient = {
      key: cacheKey,
      client: createClient(cfg.url, cfg.serviceRoleKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      }),
    };
  }
  return cachedServiceClient.client;
}

/**
 * Creates a Supabase client scoped strictly to a verified user's JWT so
 * PostgreSQL Row Level Security (RLS) is enforced on every query.
 */
export function createUserScopedSupabaseClient(accessToken: string): SupabaseClient {
  const cfg = readSupabaseBackendConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('SUPABASE_NOT_CONFIGURED');
  }
  return createClient(cfg.url, cfg.anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

/**
 * Verifies a Supabase Auth Bearer JWT directly against Supabase Auth server.
 * Zero client trust: rejects missing, malformed, expired, or forged tokens.
 */
export async function verifySupabaseBearerToken(
  authHeader: string | undefined,
  options?: { supabaseClient?: SupabaseClient }
): Promise<VerifiedSupabaseUser> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('AUTH_MISSING');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new Error('AUTH_MISSING');
  }

  const client = options?.supabaseClient ?? getAuthVerificationClient();
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user?.id) {
    throw new Error('AUTH_INVALID');
  }

  const u = data.user;
  return {
    uid: u.id,
    email: (u.email || '').trim().toLowerCase(),
    email_verified: Boolean(u.email_confirmed_at || u.confirmed_at),
  };
}
