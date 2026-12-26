import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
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

function toMillisSafe(val: any): number {
  if (!val) return 0;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (val instanceof Date) return val.getTime();
  if (typeof val.seconds === 'number') return val.seconds * 1000;
  if (typeof val === 'number') return val;
  return 0;
}

function sortByUpdatedDesc<T extends { updatedAt?: any; createdAt?: any }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const tA = toMillisSafe(a.updatedAt) || toMillisSafe(a.createdAt);
    const tB = toMillisSafe(b.updatedAt) || toMillisSafe(b.createdAt);
    return tB - tA;
  });
}

async function ensureFreshToken(): Promise<void> {
  if (auth.currentUser) {
    await auth.currentUser.getIdToken().catch(() => {});
  }
}

function buildExpiresAtTimestamp(serverNowMs?: number): Timestamp {
  const baseMs =
    typeof serverNowMs === 'number' && Number.isFinite(serverNowMs) && serverNowMs > 0
      ? serverNowMs
      : Date.now();
  return Timestamp.fromMillis(baseMs + RETENTION_MS);
}

// --- Profile ---
export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    await ensureFreshToken();
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function ensureUserProfile(
  uid: string,
  displayName: string,
  email: string
): Promise<UserProfile> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  await ensureFreshToken();

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (existingSnap.exists()) {
    return existingSnap.data() as UserProfile;
  }

  const tokenEmail = auth.currentUser?.email || email || '';
  const profile: UserProfile = {
    ownerId: uid,
    displayName: clampStr(displayName || 'Student', LIMITS.displayNameMax) || 'Student',
    email: clampStr(tokenEmail, 160),
    schoolLevel: 'University',
    goal: 'Build consistent study habits and ace upcoming exams.',
  };

  try {
    await setDoc(ref, {
      ...profile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return profile;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: { displayName: string; schoolLevel: SchoolLevel; goal: string }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await ensureFreshToken();
    await updateDoc(doc(db, 'users', uid), {
      displayName: clampStr(updates.displayName, LIMITS.displayNameMax) || 'Student',
      schoolLevel: updates.schoolLevel,
      goal: clampStr(updates.goal, LIMITS.goalMax),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Study Notes ---
export async function fetchNotes(uid: string): Promise<StudyNote[]> {
  const path = `users/${uid}/notes`;
  try {
    await ensureFreshToken();
    const q = query(
      collection(db, 'users', uid, 'notes'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyNote, 'id'>) }))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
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
  const noteId = sanitizeId();
  const path = `users/${uid}/notes/${noteId}`;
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
  const expiresAt = buildExpiresAtTimestamp(serverNowMs);

  try {
    await ensureFreshToken();
    await setDoc(doc(db, 'users', uid, 'notes', noteId), {
      ownerId: uid,
      title: cleanTitle,
      subject: cleanSubject,
      level: cleanLevel,
      summary: cleanSummary,
      content: cleanContent,
      keyPoints: cleanKeyPoints,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      expiresAt,
    });
    const savedSnap = await getDoc(doc(db, 'users', uid, 'notes', noteId));
    if (savedSnap.exists()) {
      return { id: savedSnap.id, ...(savedSnap.data() as Omit<StudyNote, 'id'>) };
    }
    return {
      id: noteId,
      ownerId: uid,
      title: cleanTitle,
      subject: cleanSubject,
      level: cleanLevel,
      summary: cleanSummary,
      content: cleanContent,
      keyPoints: cleanKeyPoints,
      createdAt: new Date(),
      updatedAt: new Date(),
      expiresAt,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteNote(uid: string, noteId: string): Promise<void> {
  const path = `users/${uid}/notes/${noteId}`;
  try {
    await ensureFreshToken();
    await deleteDoc(doc(db, 'users', uid, 'notes', noteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Quizzes ---
export async function fetchQuizzes(uid: string): Promise<Quiz[]> {
  const path = `users/${uid}/quizzes`;
  try {
    await ensureFreshToken();
    const q = query(
      collection(db, 'users', uid, 'quizzes'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Quiz, 'id'>) }))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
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
  const quizId = sanitizeId();
  const path = `users/${uid}/quizzes/${quizId}`;
  const safeQuestions = quiz.questions.slice(0, LIMITS.quizQuestionsMax);
  const hasScore = typeof quiz.initialScore === 'number';
  const score = hasScore ? Math.min(100, Math.max(0, Math.round(quiz.initialScore!))) : 0;
  try {
    await ensureFreshToken();
    await setDoc(doc(db, 'users', uid, 'quizzes', quizId), {
      ownerId: uid,
      title: clampStr(quiz.title, LIMITS.titleMax) || 'Practice Quiz',
      subject: clampStr(quiz.subject, LIMITS.subjectMax) || 'General',
      difficulty: quiz.difficulty,
      questionsCount: safeQuestions.length,
      questions: safeQuestions,
      lastScore: score,
      bestScore: score,
      attempts: hasScore ? 1 : 0,
      completed: hasScore,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      expiresAt: buildExpiresAtTimestamp(serverNowMs),
    });
    return quizId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function recordQuizAttempt(
  uid: string,
  quiz: Quiz,
  scorePct: number
): Promise<void> {
  const path = `users/${uid}/quizzes/${quiz.id}`;
  const cleanScore = Math.min(100, Math.max(0, Math.round(scorePct)));
  try {
    await ensureFreshToken();
    await updateDoc(doc(db, 'users', uid, 'quizzes', quiz.id), {
      lastScore: cleanScore,
      bestScore: Math.max(quiz.bestScore || 0, cleanScore),
      attempts: Math.min(10000, (quiz.attempts || 0) + 1),
      completed: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteQuiz(uid: string, quizId: string): Promise<void> {
  const path = `users/${uid}/quizzes/${quizId}`;
  try {
    await ensureFreshToken();
    await deleteDoc(doc(db, 'users', uid, 'quizzes', quizId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Flashcard Decks ---
export async function fetchDecks(uid: string): Promise<FlashcardDeck[]> {
  const path = `users/${uid}/decks`;
  try {
    await ensureFreshToken();
    const q = query(
      collection(db, 'users', uid, 'decks'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FlashcardDeck, 'id'>) }))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveDeck(
  uid: string,
  deck: { title: string; subject: string; cards: Flashcard[] },
  serverNowMs?: number
): Promise<string> {
  const deckId = sanitizeId();
  const path = `users/${uid}/decks/${deckId}`;
  const safeCards = deck.cards.slice(0, LIMITS.flashcardsMax);
  const masteredCount = safeCards.filter((c) => c.mastered).length;
  try {
    await ensureFreshToken();
    await setDoc(doc(db, 'users', uid, 'decks', deckId), {
      ownerId: uid,
      title: clampStr(deck.title, LIMITS.titleMax) || 'Flashcard Deck',
      subject: clampStr(deck.subject, LIMITS.subjectMax) || 'General',
      cardsCount: safeCards.length,
      masteredCount,
      cards: safeCards,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      expiresAt: buildExpiresAtTimestamp(serverNowMs),
    });
    return deckId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateDeckCards(
  uid: string,
  deckId: string,
  cards: Flashcard[]
): Promise<void> {
  const path = `users/${uid}/decks/${deckId}`;
  const safeCards = cards.slice(0, LIMITS.flashcardsMax);
  const masteredCount = safeCards.filter((c) => c.mastered).length;
  try {
    await ensureFreshToken();
    await updateDoc(doc(db, 'users', uid, 'decks', deckId), {
      cards: safeCards,
      cardsCount: safeCards.length,
      masteredCount,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteDeck(uid: string, deckId: string): Promise<void> {
  const path = `users/${uid}/decks/${deckId}`;
  try {
    await ensureFreshToken();
    await deleteDoc(doc(db, 'users', uid, 'decks', deckId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Exam Plans ---
export async function fetchExamPlans(uid: string): Promise<ExamPlan[]> {
  const path = `users/${uid}/examPlans`;
  try {
    await ensureFreshToken();
    const q = query(
      collection(db, 'users', uid, 'examPlans'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExamPlan, 'id'>) }))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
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
  const planId = sanitizeId();
  const path = `users/${uid}/examPlans/${planId}`;
  const safeTasks = plan.tasks.slice(0, LIMITS.examTasksMax);
  const completedTasks = safeTasks.filter((t) => t.done).length;
  try {
    await ensureFreshToken();
    await setDoc(doc(db, 'users', uid, 'examPlans', planId), {
      ownerId: uid,
      examTitle: clampStr(plan.examTitle, LIMITS.titleMax) || 'Exam Plan',
      subject: clampStr(plan.subject, LIMITS.subjectMax) || 'General',
      examDate: plan.examDate,
      hoursPerDay: Math.min(16, Math.max(0.5, Number(plan.hoursPerDay) || 2)),
      overview: clampStr(plan.overview, LIMITS.examOverviewMax),
      strategyTips: plan.strategyTips.slice(0, LIMITS.examTipsMax).map((s) => clampStr(s, 300)),
      tasks: safeTasks,
      completedTasks,
      totalTasks: safeTasks.length,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      expiresAt: buildExpiresAtTimestamp(serverNowMs),
    });
    return planId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateExamTasks(
  uid: string,
  planId: string,
  tasks: ExamTask[]
): Promise<void> {
  const path = `users/${uid}/examPlans/${planId}`;
  const safeTasks = tasks.slice(0, LIMITS.examTasksMax);
  const completedTasks = safeTasks.filter((t) => t.done).length;
  try {
    await ensureFreshToken();
    await updateDoc(doc(db, 'users', uid, 'examPlans', planId), {
      tasks: safeTasks,
      completedTasks,
      totalTasks: safeTasks.length,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteExamPlan(uid: string, planId: string): Promise<void> {
  const path = `users/${uid}/examPlans/${planId}`;
  try {
    await ensureFreshToken();
    await deleteDoc(doc(db, 'users', uid, 'examPlans', planId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Homework Sessions ---
export async function fetchHomeworkSessions(uid: string): Promise<HomeworkSession[]> {
  const path = `users/${uid}/homework`;
  try {
    await ensureFreshToken();
    const q = query(
      collection(db, 'users', uid, 'homework'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<HomeworkSession, 'id'>) }))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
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
  const sessionId = sanitizeId();
  const path = `users/${uid}/homework/${sessionId}`;
  const cleanSummary = clampStr(session.summary, LIMITS.summaryMax);
  const cleanQuestion = clampStr(session.question, LIMITS.questionMax) || 'Image homework question';
  const cleanSolution =
    clampStr(session.solution, LIMITS.solutionMax) || cleanSummary || cleanQuestion;
  try {
    await ensureFreshToken();
    await setDoc(doc(db, 'users', uid, 'homework', sessionId), {
      ownerId: uid,
      question: cleanQuestion,
      subject: clampStr(session.subject, LIMITS.subjectMax) || 'General',
      level: clampStr(session.level, LIMITS.levelMax) || 'High School',
      mode: session.mode,
      summary: cleanSummary,
      solution: cleanSolution,
      steps: session.steps.slice(0, LIMITS.stepsMax).map((s) => clampStr(s, 600)).filter(Boolean),
      finalAnswer: clampStr(session.finalAnswer, LIMITS.finalAnswerMax),
      studyTip: clampStr(session.studyTip, LIMITS.studyTipMax),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      expiresAt: buildExpiresAtTimestamp(serverNowMs),
    });
    return sessionId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteHomeworkSession(uid: string, sessionId: string): Promise<void> {
  const path = `users/${uid}/homework/${sessionId}`;
  try {
    await ensureFreshToken();
    await deleteDoc(doc(db, 'users', uid, 'homework', sessionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
