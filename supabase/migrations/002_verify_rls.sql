-- Studygether AI — Optional Verification & RLS Sanity Check Script
-- Run manually in Supabase SQL Editor after 001_initial_schema.sql to confirm all tables have RLS enabled.

SELECT
  schemaname,
  tablename,
  rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'study_notes',
    'quizzes',
    'flashcard_decks',
    'exam_plans',
    'homework_sessions',
    'subscriptions',
    'payments'
  )
ORDER BY tablename;

-- List all active policies on Studygether AI tables
SELECT
  tablename,
  policyname,
  cmd,
  roles
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;
