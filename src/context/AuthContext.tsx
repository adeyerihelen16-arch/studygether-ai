import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, getFriendlyFirestoreError, googleProvider, isOfflineFirestoreError } from '../lib/firebase';
import { ensureUserProfile } from '../lib/studyStore';
import type { UserProfile } from '../types/study';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  emailVerified: boolean;
  profileError: string;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (name: string, email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshUserVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  setProfileLocal: (profile: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function formatAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing.';
    case 'auth/cancelled-popup-request':
      return 'Sign-in request was cancelled.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Please allow pop-ups and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled for this Firebase project. Use Google Sign-In now, or enable Email/Password under Firebase Console > Authentication > Sign-in method.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in or resetting your password.';
    case 'auth/weak-password':
      return 'Please choose a stronger password with at least 8 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Please double-check and try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment before trying again.';
    case 'auth/network-request-failed':
      return 'Network error. Please check your internet connection and try again.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed. Please try again.';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileError, setProfileError] = useState('');
  const [authReady, setAuthReady] = useState(false);

  const loadProfileForUser = useCallback(async (firebaseUser: User, attempt = 0) => {
    setEmailVerified(Boolean(firebaseUser.emailVerified));
    if (!firebaseUser.emailVerified) {
      setProfileError('');
      setProfile({
        ownerId: firebaseUser.uid,
        displayName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Student',
        email: firebaseUser.email || '',
        schoolLevel: 'University',
        goal: 'Verify your email to enable private cloud sync across devices.',
      });
      return;
    }
    try {
      const p = await ensureUserProfile(
        firebaseUser.uid,
        firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Student',
        firebaseUser.email || ''
      );
      if (auth.currentUser?.uid === firebaseUser.uid) {
        setProfile(p);
        setProfileError('');
      }
    } catch (e) {
      if (attempt < 1 && isOfflineFirestoreError(e) && auth.currentUser?.uid === firebaseUser.uid) {
        await new Promise((r) => setTimeout(r, 2500));
        if (auth.currentUser?.uid === firebaseUser.uid) {
          return loadProfileForUser(firebaseUser, attempt + 1);
        }
      }
      if (auth.currentUser?.uid === firebaseUser.uid) {
        setProfileError(
          getFriendlyFirestoreError(e, 'Could not connect to load your profile. Tap Retry.')
        );
      }
      console.error('Could not load profile:', e);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setProfileError('');
      if (firebaseUser) {
        setEmailVerified(Boolean(firebaseUser.emailVerified));
        // Unblock initial render immediately; profile loads in parallel
        setAuthReady(true);
        void loadProfileForUser(firebaseUser);
      } else {
        setEmailVerified(false);
        setProfile(null);
        setAuthReady(true);
      }
    });
    return unsub;
  }, [loadProfileForUser]);

  useEffect(() => {
    const handleOnline = () => {
      if (auth.currentUser && (!profile || profileError)) {
        void loadProfileForUser(auth.currentUser);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [profile, profileError, loadProfileForUser]);

  const signInWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      throw new Error(formatAuthError(err));
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      throw new Error(formatAuthError(err));
    }
  }, []);

  const registerWithEmail = useCallback(async (name: string, email: string, password: string) => {
    const cleanName = name.trim().slice(0, 80);
    if (!cleanName) {
      throw new Error('Please enter your full name.');
    }
    if (password.length < 8) {
      throw new Error('Please choose a password with at least 8 characters.');
    }
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: cleanName });
      await sendEmailVerification(cred.user).catch(() => {});
      setUser(auth.currentUser);
      setEmailVerified(Boolean(auth.currentUser?.emailVerified));
      setProfile({
        ownerId: cred.user.uid,
        displayName: cleanName,
        email: cred.user.email || email.trim(),
        schoolLevel: 'University',
        goal: 'Verify your email to enable private cloud sync across devices.',
      });
    } catch (err) {
      throw new Error(formatAuthError(err));
    }
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Please enter a valid email address.');
    }
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      // Avoid disclosing whether an email exists in the system
      if (code === 'auth/user-not-found') {
        return;
      }
      throw new Error(formatAuthError(err));
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err) {
      throw new Error(formatAuthError(err));
    }
  }, []);

  const refreshUserVerification = useCallback(async () => {
    if (!auth.currentUser) return false;
    await reload(auth.currentUser);
    const refreshed = auth.currentUser;
    if (refreshed) {
      await refreshed.getIdToken(true);
      // Keep real Firebase User instance so prototype methods remain intact
      setUser(refreshed);
      const verified = Boolean(refreshed.emailVerified);
      setEmailVerified(verified);
      if (verified) {
        await loadProfileForUser(refreshed);
      }
      return verified;
    }
    return false;
  }, [loadProfileForUser]);

  const logout = useCallback(async () => {
    await signOut(auth);
    setUser(null);
    setEmailVerified(false);
    setProfile(null);
    setProfileError('');
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      setProfileError('');
      await loadProfileForUser(auth.currentUser);
    }
  }, [loadProfileForUser]);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        emailVerified,
        profileError,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        resetPassword,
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
