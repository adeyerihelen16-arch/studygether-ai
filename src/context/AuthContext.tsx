import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  ensureSupabaseConfig,
  getAuthRedirectUrl,
  getFriendlyDbError,
  getSupabaseClient,
  isOfflineDbError,
  isSupabaseConfigured,
} from '../lib/supabase';
import { ensureUserProfile } from '../lib/studyStore';
import type { UserProfile } from '../types/study';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  supabaseConfigured: boolean;
  emailVerified: boolean;
  isPasswordRecovery: boolean;
  profileError: string;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (
    name: string,
    email: string,
    password: string
  ) => Promise<{ needsEmailVerification: boolean }>;
  resetPassword: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  clearPasswordRecovery: () => void;
  resendVerificationEmail: () => Promise<void>;
  refreshUserVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  setProfileLocal: (profile: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isUserEmailVerified(u: User | null): boolean {
  if (!u) return false;
  return Boolean(u.email_confirmed_at || u.confirmed_at);
}

function getUserDisplayName(u: User): string {
  const meta = u.user_metadata as Record<string, unknown> | undefined;
  const fromMeta =
    (typeof meta?.full_name === 'string' && meta.full_name.trim()) ||
    (typeof meta?.name === 'string' && meta.name.trim()) ||
    '';
  return fromMeta || u.email?.split('@')[0] || 'Student';
}

function formatSupabaseAuthError(err: unknown): string {
  const msg =
    err instanceof Error
      ? err.message
      : String((err as { message?: string })?.message || err || '');
  const lower = msg.toLowerCase();

  if (lower.includes('invalid login credentials')) {
    return 'Incorrect email or password. Please double-check and try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please verify your email address using the link sent to your inbox before signing in.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'An account with this email already exists. Try signing in or resetting your password.';
  }
  if (lower.includes('password should be at least') || lower.includes('weak password')) {
    return 'Please choose a stronger password with at least 8 characters.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many attempts. Please wait a moment before trying again.';
  }
  if (lower.includes('provider is not enabled')) {
    return 'This sign-in method is not enabled in your Supabase Auth settings yet.';
  }
  if (lower.includes('supabase is not configured')) {
    return 'Supabase is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY to enable authentication.';
  }
  if (isOfflineDbError(err)) {
    return 'Network error. Please check your internet connection and try again.';
  }
  return msg || 'Authentication failed. Please try again.';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileError, setProfileError] = useState('');
  const [authReady, setAuthReady] = useState(false);
  const [supabaseConfigured, setSupabaseConfigured] = useState(isSupabaseConfigured());
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);

  const loadProfileForUser = useCallback(async (sbUser: User, attempt = 0) => {
    const verified = isUserEmailVerified(sbUser);
    setEmailVerified(verified);

    if (!verified) {
      setProfileError('');
      setProfile({
        ownerId: sbUser.id,
        displayName: getUserDisplayName(sbUser),
        email: sbUser.email || '',
        schoolLevel: 'University',
        goal: 'Verify your email to enable private cloud sync across devices.',
      });
      return;
    }

    try {
      const p = await ensureUserProfile(
        sbUser.id,
        getUserDisplayName(sbUser),
        sbUser.email || ''
      );
      setProfile(p);
      setProfileError('');
    } catch (e) {
      if (attempt < 1 && isOfflineDbError(e)) {
        await new Promise((r) => setTimeout(r, 2000));
        return loadProfileForUser(sbUser, attempt + 1);
      }
      setProfileError(
        getFriendlyDbError(e, 'Could not connect to load your profile. Tap Retry.')
      );
      console.error('Could not load Supabase profile:', e);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    async function init() {
      await ensureSupabaseConfig();
      if (!active) return;

      const configured = isSupabaseConfigured();
      setSupabaseConfigured(configured);
      if (!configured) {
        setAuthReady(true);
        return;
      }

      const supabase = getSupabaseClient();

      // Detect recovery flow from redirect URL if present
      if (typeof window !== 'undefined') {
        const search = new URLSearchParams(window.location.search);
        const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        if (search.get('auth') === 'reset-password' || hash.get('type') === 'recovery') {
          setIsPasswordRecovery(true);
        }
      }

      const { data: sessionData } = await supabase.auth.getSession();
      if (!active) return;
      const initialUser = sessionData.session?.user ?? null;
      setUser(initialUser);
      if (initialUser) {
        setEmailVerified(isUserEmailVerified(initialUser));
        setAuthReady(true);
        void loadProfileForUser(initialUser);
      } else {
        setEmailVerified(false);
        setProfile(null);
        setAuthReady(true);
      }

      const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
        if (!active) return;
        if (event === 'PASSWORD_RECOVERY') {
          setIsPasswordRecovery(true);
        }
        const nextUser = session?.user ?? null;
        setUser(nextUser);
        setProfileError('');
        if (nextUser) {
          setEmailVerified(isUserEmailVerified(nextUser));
          void loadProfileForUser(nextUser);
        } else {
          setEmailVerified(false);
          setProfile(null);
        }
      });

      unsubscribe = () => listener.subscription.unsubscribe();
    }

    void init();
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [loadProfileForUser]);

  useEffect(() => {
    const handleOnline = () => {
      if (user && (!profile || profileError)) {
        void loadProfileForUser(user);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [user, profile, profileError, loadProfileForUser]);

  const signInWithGoogle = useCallback(async () => {
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: getAuthRedirectUrl('/'),
          queryParams: {
            prompt: 'select_account',
          },
        },
      });
      if (error) throw error;
    } catch (err) {
      throw new Error(formatSupabaseAuthError(err));
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
    } catch (err) {
      throw new Error(formatSupabaseAuthError(err));
    }
  }, []);

  const registerWithEmail = useCallback(
    async (
      name: string,
      email: string,
      password: string
    ): Promise<{ needsEmailVerification: boolean }> => {
      const cleanName = name.trim().slice(0, 80);
      if (!cleanName) {
        throw new Error('Please enter your full name.');
      }
      if (password.length < 8) {
        throw new Error('Please choose a password with at least 8 characters.');
      }
      try {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: cleanName },
            emailRedirectTo: getAuthRedirectUrl('/'),
          },
        });
        if (error) throw error;

        const signedUpUser = data.user;
        const verified = isUserEmailVerified(signedUpUser);
        if (signedUpUser && verified) {
          setUser(signedUpUser);
          setEmailVerified(true);
          void loadProfileForUser(signedUpUser);
        }
        return { needsEmailVerification: !verified };
      } catch (err) {
        throw new Error(formatSupabaseAuthError(err));
      }
    },
    [loadProfileForUser]
  );

  const resetPassword = useCallback(async (email: string) => {
    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Please enter a valid email address.');
    }
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: getAuthRedirectUrl('/?auth=reset-password'),
      });
      if (error) {
        // Do not reveal whether an email exists in the system
        if (/not found/i.test(error.message)) return;
        throw error;
      }
    } catch (err) {
      throw new Error(formatSupabaseAuthError(err));
    }
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    if (newPassword.length < 8) {
      throw new Error('Please choose a password with at least 8 characters.');
    }
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setIsPasswordRecovery(false);
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.delete('auth');
        window.history.replaceState({}, document.title, url.pathname + url.search);
      }
    } catch (err) {
      throw new Error(formatSupabaseAuthError(err));
    }
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('auth');
      window.history.replaceState({}, document.title, url.pathname + url.search);
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!user?.email) return;
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: user.email,
        options: {
          emailRedirectTo: getAuthRedirectUrl('/'),
        },
      });
      if (error) throw error;
    } catch (err) {
      throw new Error(formatSupabaseAuthError(err));
    }
  }, [user?.email]);

  const refreshUserVerification = useCallback(async () => {
    if (!isSupabaseConfigured()) return false;
    const supabase = getSupabaseClient();
    await supabase.auth.refreshSession().catch(() => {});
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return false;
    setUser(data.user);
    const verified = isUserEmailVerified(data.user);
    setEmailVerified(verified);
    if (verified) {
      await loadProfileForUser(data.user);
    }
    return verified;
  }, [loadProfileForUser]);

  const logout = useCallback(async () => {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseClient();
      await supabase.auth.signOut().catch(() => {});
    }
    setUser(null);
    setEmailVerified(false);
    setProfile(null);
    setProfileError('');
    setIsPasswordRecovery(false);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (user) {
      setProfileError('');
      await loadProfileForUser(user);
    }
  }, [user, loadProfileForUser]);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        supabaseConfigured,
        emailVerified,
        isPasswordRecovery,
        profileError,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        resetPassword,
        updatePassword,
        clearPasswordRecovery,
        resendVerificationEmail,
        refreshUserVerification,
        logout,
        refreshProfile,
        setProfileLocal: setProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
