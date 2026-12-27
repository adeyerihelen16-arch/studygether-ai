import { getSupabaseClient } from './supabase';
import {
  LIMITS,
  RETENTION_MS,
  sanitizeId,
  type DifficultyLevel,
  type ExamPlan,
  type ExamTask,
  type Flashcard,
  type FlashcardDeck,
  type HomeworkMode,
  type HomeworkSession,
  type Quiz,
  type QuizQuestion,
  type SchoolLevel,
  type StudyNote,
  type UserProfile,
} from '../types/study';

function clampStr(v: string, max: number): string {
  return (v || '').trim().slice(0, max);
}

function buildExpiresAtIso(serverNowMs?: number): string {
  const baseMs =
    typeof serverNowMs === 'number' && Number.isFinite(serverNowMs) && serverNowMs > 0
      ? serverNowMs
      : Date.now();
  return new Date(baseMs + RETENTION_MS).toISOString();
}

function mapProfileRow(row: any): UserProfile {
  return {
    ownerId: String(row.id),
    displayName: String(row.display_name || 'Student'),
    email: String(row.email || ''),
    schoolLevel: (row.school_level || 'University') as SchoolLevel,
    goal: String(row.goal || ''),
    role: row.role === 'admin' ? 'admin' : 'student',
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function mapNoteRow(row: any): StudyNote {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    title: String(row.title || 'Untitled Note'),
    subject: String(row.subject || 'General'),
    level: String(row.level || 'University'),
    summary: String(row.summary || ''),
    content: String(row.content || ''),
    keyPoints: Array.isArray(row.key_points) ? row.key_points.map(String) : [],
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    expiresAt: row.expires_at || null,
  };
}

function mapQuizRow(row: any): Quiz {
  const questions = Array.isArray(row.questions) ? (row.questions as QuizQuestion[]) : [];
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    title: String(row.title || 'Practice Quiz'),
    subject: String(row.subject || 'General'),
    difficulty: (row.difficulty || 'Medium') as DifficultyLevel,
    questionsCount: Number(row.questions_count ?? questions.length) || 0,
    questions,
    lastScore: Number(row.last_score || 0),
    bestScore: Number(row.best_score || 0),
    attempts: Number(row.attempts || 0),
    completed: Boolean(row.completed),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    expiresAt: row.expires_at || null,
  };
}

function mapDeckRow(row: any): FlashcardDeck {
  const cards = Array.isArray(row.cards) ? (row.cards as Flashcard[]) : [];
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    title: String(row.title || 'Flashcard Deck'),
    subject: String(row.subject || 'General'),
    cardsCount: Number(row.cards_count ?? cards.length) || 0,
    masteredCount: Number(row.mastered_count ?? cards.filter((c) => c.mastered).length) || 0,
    cards,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    expiresAt: row.expires_at || null,
  };
}

function mapExamPlanRow(row: any): ExamPlan {
  const tasks = Array.isArray(row.tasks) ? (row.tasks as ExamTask[]) : [];
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    examTitle: String(row.exam_title || 'Exam Plan'),
    subject: String(row.subject || 'General'),
    examDate: String(row.exam_date || ''),
    hoursPerDay: Number(row.hours_per_day || 2),
    overview: String(row.overview || ''),
    strategyTips: Array.isArray(row.strategy_tips) ? row.strategy_tips.map(String) : [],
    tasks,
    completedTasks: Number(row.completed_tasks ?? tasks.filter((t) => t.done).length) || 0,
    totalTasks: Number(row.total_tasks ?? tasks.length) || 0,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    expiresAt: row.expires_at || null,
  };
}

function mapHomeworkRow(row: any): HomeworkSession {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    question: String(row.question || ''),
    subject: String(row.subject || 'General'),
    level: String(row.level || 'High School'),
    mode: (row.mode || 'Step-by-step') as HomeworkMode,
    summary: String(row.summary || ''),
    solution: String(row.solution || ''),
    steps: Array.isArray(row.steps) ? row.steps.map(String) : [],
    finalAnswer: String(row.final_answer || ''),
    studyTip: String(row.study_tip || ''),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    expiresAt: row.expires_at || null,
  };
}

// --- Profile ---
export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, email, school_level, goal, role, created_at, updated_at')
    .eq('id', uid)
    .maybeSingle();

  if (error) throw error;
  return data ? mapProfileRow(data) : null;
}

export async function ensureUserProfile(
  uid: string,
  displayName: string,
  email: string
): Promise<UserProfile> {
  const existing = await getUserProfile(uid);
  if (existing) {
    return existing;
  }

  const supabase = getSupabaseClient();
  const cleanName = clampStr(displayName || 'Student', LIMITS.displayNameMax) || 'Student';
  const cleanEmail = clampStr(email || '', 160).toLowerCase();

  const { data, error } = await supabase
    .from('profiles')
    .upsert(
      {
        id: uid,
        display_name: cleanName,
        email: cleanEmail,
        school_level: 'University',
        goal: 'Build consistent study habits and ace upcoming exams.',
      },
      { onConflict: 'id' }
    )
    .select('id, display_name, email, school_level, goal, role, created_at, updated_at')
    .single();

  if (error) throw error;
  return mapProfileRow(data);
}

export async function updateUserProfile(
  uid: string,
  updates: { displayName: string; schoolLevel: SchoolLevel; goal: string }
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('profiles')
    .update({
      display_name: clampStr(updates.displayName, LIMITS.displayNameMax) || 'Student',
      school_level: updates.schoolLevel,
      goal: clampStr(updates.goal, LIMITS.goalMax),
    })
    .eq('id', uid);

  if (error) throw error;
}

// --- Study Notes ---
export async function fetchNotes(uid: string): Promise<StudyNote[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('study_notes')
    .select('id, owner_id, title, subject, level, summary, content, key_points, created_at, updated_at, expires_at')
    .eq('owner_id', uid)
    .order('updated_at', { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data || []).map(mapNoteRow);
}

export async function saveNote(
  uid: string,
  note: {
    title: string;
    subject: string;
    level: string;
    summary: string;
    content: string;
    keyPoints: string[];
  },
  serverNowMs?: number
): Promise<StudyNote> {
  const supabase = getSupabaseClient();
  const noteId = sanitizeId();
  const cleanTitle = clampStr(note.title, LIMITS.titleMax) || 'Untitled Note';
  const cleanSubject = clampStr(note.subject, LIMITS.subjectMax) || 'General';
  const cleanLevel = clampStr(note.level, LIMITS.levelMax) || 'University';
  const cleanSummary = clampStr(note.summary, LIMITS.summaryMax);
  const cleanContent =
    clampStr(note.content, LIMITS.noteContentMax) || cleanSummary || cleanTitle;
  const cleanKeyPoints = note.keyPoints
    .slice(0, LIMITS.keyPointsMax)
    .map((k) => clampStr(k, 350))
    .filter(Boolean);
  const expiresAtIso = buildExpiresAtIso(serverNowMs);

  const { data, error } = await supabase
    .from('study_notes')
    .insert({
      id: noteId,
      owner_id: uid,
      title: cleanTitle,
      subject: cleanSubject,
      level: cleanLevel,
      summary: cleanSummary,
      content: cleanContent,
      key_points: cleanKeyPoints,
      expires_at: expiresAtIso,
    })
    .select('id, owner_id, title, subject, level, summary, content, key_points, created_at, updated_at, expires_at')
    .single();

  if (error) throw error;
  return mapNoteRow(data);
}

export async function deleteNote(uid: string, noteId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('study_notes')
    .delete()
    .eq('id', noteId)
    .eq('owner_id', uid);

  if (error) throw error;
}

// --- Quizzes ---
export async function fetchQuizzes(uid: string): Promise<Quiz[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('quizzes')
    .select('id, owner_id, title, subject, difficulty, questions_count, questions, last_score, best_score, attempts, completed, created_at, updated_at, expires_at')
    .eq('owner_id', uid)
    .order('updated_at', { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data || []).map(mapQuizRow);
}

export async function saveQuiz(
  uid: string,
  quiz: {
    title: string;
    subject: string;
    difficulty: DifficultyLevel;
    questions: QuizQuestion[];
    initialScore?: number;
  },
  serverNowMs?: number
): Promise<string> {
  const supabase = getSupabaseClient();
  const quizId = sanitizeId();
  const safeQuestions = quiz.questions.slice(0, LIMITS.quizQuestionsMax);
  const hasScore = typeof quiz.initialScore === 'number';
  const score = hasScore ? Math.min(100, Math.max(0, Math.round(quiz.initialScore!))) : 0;

  const { error } = await supabase.from('quizzes').insert({
    id: quizId,
    owner_id: uid,
    title: clampStr(quiz.title, LIMITS.titleMax) || 'Practice Quiz',
    subject: clampStr(quiz.subject, LIMITS.subjectMax) || 'General',
    difficulty: quiz.difficulty,
    questions_count: safeQuestions.length,
    questions: safeQuestions,
    last_score: score,
    best_score: score,
    attempts: hasScore ? 1 : 0,
    completed: hasScore,
    expires_at: buildExpiresAtIso(serverNowMs),
  });

  if (error) throw error;
  return quizId;
}

export async function recordQuizAttempt(
  uid: string,
  quiz: Quiz,
  scorePct: number
): Promise<void> {
  const supabase = getSupabaseClient();
  const cleanScore = Math.min(100, Math.max(0, Math.round(scorePct)));
  const { error } = await supabase
    .from('quizzes')
    .update({
      last_score: cleanScore,
      best_score: Math.max(quiz.bestScore || 0, cleanScore),
      attempts: Math.min(10000, (quiz.attempts || 0) + 1),
      completed: true,
    })
    .eq('id', quiz.id)
    .eq('owner_id', uid);

  if (error) throw error;
}

export async function deleteQuiz(uid: string, quizId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('quizzes')
    .delete()
    .eq('id', quizId)
    .eq('owner_id', uid);

  if (error) throw error;
}

// --- Flashcard Decks ---
export async function fetchDecks(uid: string): Promise<FlashcardDeck[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('flashcard_decks')
    .select('id, owner_id, title, subject, cards_count, mastered_count, cards, created_at, updated_at, expires_at')
    .eq('owner_id', uid)
    .order('updated_at', { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data || []).map(mapDeckRow);
}

export async function saveDeck(
  uid: string,
  deck: { title: string; subject: string; cards: Flashcard[] },
  serverNowMs?: number
): Promise<string> {
  const supabase = getSupabaseClient();
  const deckId = sanitizeId();
  const safeCards = deck.cards.slice(0, LIMITS.flashcardsMax);
  const masteredCount = safeCards.filter((c) => c.mastered).length;

  const { error } = await supabase.from('flashcard_decks').insert({
    id: deckId,
    owner_id: uid,
    title: clampStr(deck.title, LIMITS.titleMax) || 'Flashcard Deck',
    subject: clampStr(deck.subject, LIMITS.subjectMax) || 'General',
    cards_count: safeCards.length,
    mastered_count: masteredCount,
    cards: safeCards,
    expires_at: buildExpiresAtIso(serverNowMs),
  });

  if (error) throw error;
  return deckId;
}

export async function updateDeckCards(
  uid: string,
  deckId: string,
  cards: Flashcard[]
): Promise<void> {
  const supabase = getSupabaseClient();
  const safeCards = cards.slice(0, LIMITS.flashcardsMax);
  const masteredCount = safeCards.filter((c) => c.mastered).length;
  const { error } = await supabase
    .from('flashcard_decks')
    .update({
      cards: safeCards,
      cards_count: safeCards.length,
      mastered_count: masteredCount,
    })
    .eq('id', deckId)
    .eq('owner_id', uid);

  if (error) throw error;
}

export async function deleteDeck(uid: string, deckId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('flashcard_decks')
    .delete()
    .eq('id', deckId)
    .eq('owner_id', uid);

  if (error) throw error;
}

// --- Exam Plans ---
export async function fetchExamPlans(uid: string): Promise<ExamPlan[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('exam_plans')
    .select('id, owner_id, exam_title, subject, exam_date, hours_per_day, overview, strategy_tips, tasks, completed_tasks, total_tasks, created_at, updated_at, expires_at')
    .eq('owner_id', uid)
    .order('updated_at', { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data || []).map(mapExamPlanRow);
}

export async function saveExamPlan(
  uid: string,
  plan: {
    examTitle: string;
    subject: string;
    examDate: string;
    hoursPerDay: number;
    overview: string;
    strategyTips: string[];
    tasks: ExamTask[];
  },
  serverNowMs?: number
): Promise<string> {
  const supabase = getSupabaseClient();
  const planId = sanitizeId();
  const safeTasks = plan.tasks.slice(0, LIMITS.examTasksMax);
  const completedTasks = safeTasks.filter((t) => t.done).length;

  const { error } = await supabase.from('exam_plans').insert({
    id: planId,
    owner_id: uid,
    exam_title: clampStr(plan.examTitle, LIMITS.titleMax) || 'Exam Plan',
    subject: clampStr(plan.subject, LIMITS.subjectMax) || 'General',
    exam_date: plan.examDate,
    hours_per_day: Math.min(16, Math.max(0.5, Number(plan.hoursPerDay) || 2)),
    overview: clampStr(plan.overview, LIMITS.examOverviewMax),
    strategy_tips: plan.strategyTips.slice(0, LIMITS.examTipsMax).map((s) => clampStr(s, 300)),
    tasks: safeTasks,
    completed_tasks: completedTasks,
    total_tasks: safeTasks.length,
    expires_at: buildExpiresAtIso(serverNowMs),
  });

  if (error) throw error;
  return planId;
}

export async function updateExamTasks(
  uid: string,
  planId: string,
  tasks: ExamTask[]
): Promise<void> {
  const supabase = getSupabaseClient();
  const safeTasks = tasks.slice(0, LIMITS.examTasksMax);
  const completedTasks = safeTasks.filter((t) => t.done).length;
  const { error } = await supabase
    .from('exam_plans')
    .update({
      tasks: safeTasks,
      completed_tasks: completedTasks,
      total_tasks: safeTasks.length,
    })
    .eq('id', planId)
    .eq('owner_id', uid);

  if (error) throw error;
}

export async function deleteExamPlan(uid: string, planId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('exam_plans')
    .delete()
    .eq('id', planId)
    .eq('owner_id', uid);

  if (error) throw error;
}

// --- Homework Sessions ---
export async function fetchHomeworkSessions(uid: string): Promise<HomeworkSession[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('homework_sessions')
    .select('id, owner_id, question, subject, level, mode, summary, solution, steps, final_answer, study_tip, created_at, updated_at, expires_at')
    .eq('owner_id', uid)
    .order('updated_at', { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data || []).map(mapHomeworkRow);
}

export async function saveHomeworkSession(
  uid: string,
  session: {
    question: string;
    subject: string;
    level: string;
    mode: HomeworkMode;
    summary: string;
    solution: string;
    steps: string[];
    finalAnswer: string;
    studyTip: string;
  },
  serverNowMs?: number
): Promise<string> {
  const supabase = getSupabaseClient();
  const sessionId = sanitizeId();
  const cleanSummary = clampStr(session.summary, LIMITS.summaryMax);
  const cleanQuestion = clampStr(session.question, LIMITS.questionMax) || 'Image homework question';
  const cleanSolution =
    clampStr(session.solution, LIMITS.solutionMax) || cleanSummary || cleanQuestion;

  const { error } = await supabase.from('homework_sessions').insert({
    id: sessionId,
    owner_id: uid,
    question: cleanQuestion,
    subject: clampStr(session.subject, LIMITS.subjectMax) || 'General',
    level: clampStr(session.level, LIMITS.levelMax) || 'High School',
    mode: session.mode,
    summary: cleanSummary,
    solution: cleanSolution,
    steps: session.steps.slice(0, LIMITS.stepsMax).map((s) => clampStr(s, 600)).filter(Boolean),
    final_answer: clampStr(session.finalAnswer, LIMITS.finalAnswerMax),
    study_tip: clampStr(session.studyTip, LIMITS.studyTipMax),
    expires_at: buildExpiresAtIso(serverNowMs),
  });

  if (error) throw error;
  return sessionId;
}

export async function deleteHomeworkSession(uid: string, sessionId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('homework_sessions')
    .delete()
    .eq('id', sessionId)
    .eq('owner_id', uid);

  if (error) throw error;
}
