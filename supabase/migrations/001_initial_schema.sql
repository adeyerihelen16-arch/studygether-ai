-- Studygether AI — Supabase PostgreSQL Schema, RLS Policies & 5-Day Retention
-- Run this migration in your Supabase Dashboard > SQL Editor (or via Supabase CLI).

-- Enable pgcrypto for gen_random_uuid() if not already enabled
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Shared helper triggers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Prevent non-service-role clients from escalating their own profile role
CREATE OR REPLACE FUNCTION public.protect_profile_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.role := 'student';
    ELSIF TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role THEN
      NEW.role := OLD.role;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. User Profiles (1:1 with auth.users)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT 'Student' CHECK (char_length(display_name) BETWEEN 1 AND 80),
  email text NOT NULL DEFAULT '' CHECK (char_length(email) <= 160),
  school_level text NOT NULL DEFAULT 'University' CHECK (school_level IN ('High School', 'University', 'Graduate', 'Self-Learner')),
  goal text NOT NULL DEFAULT 'Build consistent study habits and ace upcoming exams.' CHECK (char_length(goal) <= 200),
  role text NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_profiles_protect_role ON public.profiles;
CREATE TRIGGER trg_profiles_protect_role
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role();

-- Auto-create profile row & free subscription row on Supabase Auth signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text;
  v_email text;
BEGIN
  v_email := COALESCE(lower(trim(NEW.email)), '');
  v_name := left(
    COALESCE(
      NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''),
      NULLIF(split_part(v_email, '@', 1), ''),
      'Student'
    ),
    80
  );

  INSERT INTO public.profiles (id, display_name, email)
  VALUES (NEW.id, v_name, v_email)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.subscriptions (user_id, email)
  VALUES (NEW.id, v_email)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Saved Study Materials (5-day automatic retention)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.study_notes (
  id text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 140),
  subject text NOT NULL DEFAULT 'General' CHECK (char_length(subject) <= 60),
  level text NOT NULL DEFAULT 'University' CHECK (char_length(level) <= 40),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 1200),
  content text NOT NULL DEFAULT '' CHECK (char_length(content) <= 16000),
  key_points jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 days')
);

CREATE INDEX IF NOT EXISTS idx_study_notes_owner_updated ON public.study_notes (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_notes_expires_at ON public.study_notes (expires_at);

DROP TRIGGER IF EXISTS trg_study_notes_updated_at ON public.study_notes;
CREATE TRIGGER trg_study_notes_updated_at
  BEFORE UPDATE ON public.study_notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.quizzes (
  id text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 140),
  subject text NOT NULL DEFAULT 'General' CHECK (char_length(subject) <= 60),
  difficulty text NOT NULL DEFAULT 'Medium' CHECK (difficulty IN ('Easy', 'Medium', 'Hard')),
  questions_count integer NOT NULL DEFAULT 0 CHECK (questions_count >= 0 AND questions_count <= 20),
  questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_score integer NOT NULL DEFAULT 0 CHECK (last_score >= 0 AND last_score <= 100),
  best_score integer NOT NULL DEFAULT 0 CHECK (best_score >= 0 AND best_score <= 100),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 10000),
  completed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 days')
);

CREATE INDEX IF NOT EXISTS idx_quizzes_owner_updated ON public.quizzes (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_quizzes_expires_at ON public.quizzes (expires_at);

DROP TRIGGER IF EXISTS trg_quizzes_updated_at ON public.quizzes;
CREATE TRIGGER trg_quizzes_updated_at
  BEFORE UPDATE ON public.quizzes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.flashcard_decks (
  id text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 140),
  subject text NOT NULL DEFAULT 'General' CHECK (char_length(subject) <= 60),
  cards_count integer NOT NULL DEFAULT 0 CHECK (cards_count >= 0 AND cards_count <= 40),
  mastered_count integer NOT NULL DEFAULT 0 CHECK (mastered_count >= 0 AND mastered_count <= 40),
  cards jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 days')
);

CREATE INDEX IF NOT EXISTS idx_flashcard_decks_owner_updated ON public.flashcard_decks (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_flashcard_decks_expires_at ON public.flashcard_decks (expires_at);

DROP TRIGGER IF EXISTS trg_flashcard_decks_updated_at ON public.flashcard_decks;
CREATE TRIGGER trg_flashcard_decks_updated_at
  BEFORE UPDATE ON public.flashcard_decks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.exam_plans (
  id text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  exam_title text NOT NULL CHECK (char_length(exam_title) BETWEEN 1 AND 140),
  subject text NOT NULL DEFAULT 'General' CHECK (char_length(subject) <= 60),
  exam_date text NOT NULL CHECK (exam_date ~ '^\d{4}-\d{2}-\d{2}$'),
  hours_per_day numeric(4,2) NOT NULL DEFAULT 2 CHECK (hours_per_day >= 0.5 AND hours_per_day <= 16),
  overview text NOT NULL DEFAULT '' CHECK (char_length(overview) <= 1500),
  strategy_tips jsonb NOT NULL DEFAULT '[]'::jsonb,
  tasks jsonb NOT NULL DEFAULT '[]'::jsonb,
  completed_tasks integer NOT NULL DEFAULT 0 CHECK (completed_tasks >= 0 AND completed_tasks <= 40),
  total_tasks integer NOT NULL DEFAULT 0 CHECK (total_tasks >= 0 AND total_tasks <= 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 days')
);

CREATE INDEX IF NOT EXISTS idx_exam_plans_owner_updated ON public.exam_plans (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_exam_plans_expires_at ON public.exam_plans (expires_at);

DROP TRIGGER IF EXISTS trg_exam_plans_updated_at ON public.exam_plans;
CREATE TRIGGER trg_exam_plans_updated_at
  BEFORE UPDATE ON public.exam_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.homework_sessions (
  id text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 2500),
  subject text NOT NULL DEFAULT 'General' CHECK (char_length(subject) <= 60),
  level text NOT NULL DEFAULT 'High School' CHECK (char_length(level) <= 40),
  mode text NOT NULL DEFAULT 'Step-by-step' CHECK (mode IN ('Step-by-step', 'Hint first', 'Concept check')),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 1200),
  solution text NOT NULL DEFAULT '' CHECK (char_length(solution) <= 12000),
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  final_answer text NOT NULL DEFAULT '' CHECK (char_length(final_answer) <= 1000),
  study_tip text NOT NULL DEFAULT '' CHECK (char_length(study_tip) <= 600),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 days')
);

CREATE INDEX IF NOT EXISTS idx_homework_sessions_owner_updated ON public.homework_sessions (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_homework_sessions_expires_at ON public.homework_sessions (expires_at);

DROP TRIGGER IF EXISTS trg_homework_sessions_updated_at ON public.homework_sessions;
CREATE TRIGGER trg_homework_sessions_updated_at
  BEFORE UPDATE ON public.homework_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Subscriptions & AI Usage Tracking (Server-write only; never expires with 5-day retention)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subscriptions (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL DEFAULT '',
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'premium')),
  plan_source text CHECK (plan_source IS NULL OR plan_source IN ('flutterwave', 'admin', 'allowlist')),
  plan_updated_at timestamptz,
  plan_updated_by text,
  lifetime_used integer NOT NULL DEFAULT 0 CHECK (lifetime_used >= 0),
  daily_usage jsonb NOT NULL DEFAULT '{}'::jsonb,
  billing_usage jsonb NOT NULL DEFAULT '{}'::jsonb,
  billing_interval text CHECK (billing_interval IS NULL OR billing_interval IN ('monthly', 'yearly')),
  subscription_status text NOT NULL DEFAULT 'free' CHECK (subscription_status IN ('free', 'active', 'cancelled', 'past_due', 'expired', 'manual')),
  subscription_anchor_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  flutterwave_subscription_id text,
  flutterwave_payment_plan_id text,
  last_failed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_email ON public.subscriptions (email);
CREATE INDEX IF NOT EXISTS idx_subscriptions_flw_sub_id ON public.subscriptions (flutterwave_subscription_id);

DROP TRIGGER IF EXISTS trg_subscriptions_updated_at ON public.subscriptions;
CREATE TRIGGER trg_subscriptions_updated_at
  BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Attach auth.users trigger now that public.subscriptions exists
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- -----------------------------------------------------------------------------
-- 5. Flutterwave Payment Ledger (Server-write only; idempotent by transaction_id)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  tx_ref text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL DEFAULT '',
  provider text NOT NULL DEFAULT 'flutterwave' CHECK (provider = 'flutterwave'),
  mode text NOT NULL DEFAULT 'test' CHECK (mode IN ('test', 'live')),
  plan_interval text NOT NULL CHECK (plan_interval IN ('monthly', 'yearly')),
  base_currency text NOT NULL DEFAULT 'USD' CHECK (base_currency = 'USD'),
  base_amount_usd numeric(10,2) NOT NULL CHECK (base_amount_usd > 0),
  expected_currency text NOT NULL,
  expected_amount numeric(14,2) NOT NULL CHECK (expected_amount > 0),
  exchange_rate numeric(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
  payment_plan_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'successful', 'failed', 'cancelled')),
  transaction_id text UNIQUE,
  flw_ref text,
  paid_amount numeric(14,2),
  paid_currency text,
  failure_reason text,
  period_start timestamptz,
  period_end timestamptz,
  is_renewal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_payments_user_created ON public.payments (user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_payments_updated_at ON public.payments;
CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Row Level Security (RLS) Policies — Strict Per-Student Isolation
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.homework_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

-- Profiles: users can view/create/update only their own profile
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- Study Notes: strict owner isolation + hide expired records from SELECT
DROP POLICY IF EXISTS "study_notes_select_own" ON public.study_notes;
CREATE POLICY "study_notes_select_own" ON public.study_notes
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id AND expires_at > now());

DROP POLICY IF EXISTS "study_notes_insert_own" ON public.study_notes;
CREATE POLICY "study_notes_insert_own" ON public.study_notes
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "study_notes_update_own" ON public.study_notes;
CREATE POLICY "study_notes_update_own" ON public.study_notes
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "study_notes_delete_own" ON public.study_notes;
CREATE POLICY "study_notes_delete_own" ON public.study_notes
  FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- Quizzes
DROP POLICY IF EXISTS "quizzes_select_own" ON public.quizzes;
CREATE POLICY "quizzes_select_own" ON public.quizzes
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id AND expires_at > now());

DROP POLICY IF EXISTS "quizzes_insert_own" ON public.quizzes;
CREATE POLICY "quizzes_insert_own" ON public.quizzes
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "quizzes_update_own" ON public.quizzes;
CREATE POLICY "quizzes_update_own" ON public.quizzes
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "quizzes_delete_own" ON public.quizzes;
CREATE POLICY "quizzes_delete_own" ON public.quizzes
  FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- Flashcard Decks
DROP POLICY IF EXISTS "flashcard_decks_select_own" ON public.flashcard_decks;
CREATE POLICY "flashcard_decks_select_own" ON public.flashcard_decks
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id AND expires_at > now());

DROP POLICY IF EXISTS "flashcard_decks_insert_own" ON public.flashcard_decks;
CREATE POLICY "flashcard_decks_insert_own" ON public.flashcard_decks
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "flashcard_decks_update_own" ON public.flashcard_decks;
CREATE POLICY "flashcard_decks_update_own" ON public.flashcard_decks
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "flashcard_decks_delete_own" ON public.flashcard_decks;
CREATE POLICY "flashcard_decks_delete_own" ON public.flashcard_decks
  FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- Exam Plans
DROP POLICY IF EXISTS "exam_plans_select_own" ON public.exam_plans;
CREATE POLICY "exam_plans_select_own" ON public.exam_plans
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id AND expires_at > now());

DROP POLICY IF EXISTS "exam_plans_insert_own" ON public.exam_plans;
CREATE POLICY "exam_plans_insert_own" ON public.exam_plans
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "exam_plans_update_own" ON public.exam_plans;
CREATE POLICY "exam_plans_update_own" ON public.exam_plans
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "exam_plans_delete_own" ON public.exam_plans;
CREATE POLICY "exam_plans_delete_own" ON public.exam_plans
  FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- Homework Sessions
DROP POLICY IF EXISTS "homework_sessions_select_own" ON public.homework_sessions;
CREATE POLICY "homework_sessions_select_own" ON public.homework_sessions
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id AND expires_at > now());

DROP POLICY IF EXISTS "homework_sessions_insert_own" ON public.homework_sessions;
CREATE POLICY "homework_sessions_insert_own" ON public.homework_sessions
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "homework_sessions_update_own" ON public.homework_sessions;
CREATE POLICY "homework_sessions_update_own" ON public.homework_sessions
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "homework_sessions_delete_own" ON public.homework_sessions;
CREATE POLICY "homework_sessions_delete_own" ON public.homework_sessions
  FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- Subscriptions & Payments: READ-ONLY for the owning student (ALL writes require backend service role)
DROP POLICY IF EXISTS "subscriptions_select_own" ON public.subscriptions;
CREATE POLICY "subscriptions_select_own" ON public.subscriptions
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "payments_select_own" ON public.payments;
CREATE POLICY "payments_select_own" ON public.payments
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 7. Automatic 5-Day Content Retention Purge Function (safe to schedule with pg_cron)
--    Never deletes auth.users, profiles, subscriptions, or payments.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_expired_study_content()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_notes integer := 0;
  v_quizzes integer := 0;
  v_decks integer := 0;
  v_plans integer := 0;
  v_homework integer := 0;
BEGIN
  DELETE FROM public.study_notes WHERE expires_at <= now();
  GET DIAGNOSTICS v_notes = ROW_COUNT;

  DELETE FROM public.quizzes WHERE expires_at <= now();
  GET DIAGNOSTICS v_quizzes = ROW_COUNT;

  DELETE FROM public.flashcard_decks WHERE expires_at <= now();
  GET DIAGNOSTICS v_decks = ROW_COUNT;

  DELETE FROM public.exam_plans WHERE expires_at <= now();
  GET DIAGNOSTICS v_plans = ROW_COUNT;

  DELETE FROM public.homework_sessions WHERE expires_at <= now();
  GET DIAGNOSTICS v_homework = ROW_COUNT;

  RETURN jsonb_build_object(
    'notes', v_notes,
    'quizzes', v_quizzes,
    'decks', v_decks,
    'examPlans', v_plans,
    'homework', v_homework,
    'total', v_notes + v_quizzes + v_decks + v_plans + v_homework,
    'ranAt', now()
  );
END;
$$;

-- Restrict direct RPC execution of global purge strictly to service_role
REVOKE EXECUTE ON FUNCTION public.purge_expired_study_content() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_study_content() TO service_role;

-- Optional: Run automatically every 15 minutes inside Supabase using pg_cron
-- (Enable pg_cron under Database > Extensions first, then uncomment:)
-- SELECT cron.schedule(
--   'studygether-purge-expired-5d',
--   '*/15 * * * *',
--   $$SELECT public.purge_expired_study_content();$$
-- );
