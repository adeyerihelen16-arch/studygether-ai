import { ArrowRight, BookOpen, CalendarCheck, HelpCircle, Layers, ListChecks } from 'lucide-react';
import type { AppView } from '../types/study';

interface LandingViewProps {
  onOpenAuth: (mode: 'login' | 'register') => void;
  onExploreView: (view: AppView) => void;
}

const HERO_IMG = '/src/assets/images/studygether_hero_1798233009075.jpg';
const NOTES_IMG = '/src/assets/images/studygether_notes_1798233012204.jpg';
const EXAM_IMG = '/src/assets/images/studygether_exam_1798233010644.jpg';

export function LandingView({ onOpenAuth, onExploreView }: LandingViewProps) {
  const tools = [
    {
      view: 'homework' as AppView,
      icon: HelpCircle,
      title: 'AI Homework Helper',
      description: 'Type a question or upload a photo for step-by-step explanations, hints, or concept checks.',
      accent: 'text-blue-600 bg-blue-50',
    },
    {
      view: 'notes' as AppView,
      icon: BookOpen,
      title: 'Study Notes Generator',
      description: 'Turn any topic or raw lecture draft into clean, structured notes ready to review.',
      accent: 'text-indigo-600 bg-indigo-50',
    },
    {
      view: 'quiz' as AppView,
      icon: ListChecks,
      title: 'Quiz Generator',
      description: 'Test your understanding with multiple-choice questions, instant feedback, and score tracking.',
      accent: 'text-violet-600 bg-violet-50',
    },
    {
      view: 'flashcards' as AppView,
      icon: Layers,
      title: 'Flashcards',
      description: 'Build flip decks automatically or by hand and mark cards as mastered as you study.',
      accent: 'text-blue-700 bg-blue-50',
    },
    {
      view: 'exam' as AppView,
      icon: CalendarCheck,
      title: 'Exam Preparation',
      description: 'Set your exam date and daily hours to get a realistic, checkable day-by-day plan.',
      accent: 'text-purple-700 bg-purple-50',
    },
  ];

  return (
    <div className="space-y-12 pb-12">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch pt-2">
        <div className="lg:col-span-6 flex flex-col justify-center">
          <p className="text-xs font-medium text-indigo-600 tracking-wide mb-3">
            Built for students worldwide · Free to start
          </p>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.1] [text-wrap:balance]">
            Study smarter, understand deeper, prepare with calm.
          </h1>
          <p className="mt-4 text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
            Studygether AI brings homework help, structured notes, practice quizzes, flashcards, and
            exam schedules into one clean mobile-first workspace.
          </p>
          <div className="mt-7 flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all whitespace-nowrap"
            >
              <span>Create free account</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onExploreView('homework')}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors whitespace-nowrap"
            >
              Try Homework Helper
            </button>
          </div>
          <p className="mt-4 text-xs text-slate-500">
            Already have an account?{' '}
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="text-blue-600 font-semibold hover:underline"
            >
              Sign in here
            </button>
          </p>
        </div>

        <div className="lg:col-span-6">
          <div className="relative h-64 sm:h-80 lg:h-full min-h-[280px] rounded-2xl overflow-hidden bg-gradient-to-br from-blue-100 via-indigo-50 to-purple-100 border border-slate-200">
            <img
              src={HERO_IMG}
              alt="Clean modern study desk with tablet, smartphone, and notebook by a sunlit window"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* Study Tools Grid */}
      <section>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-6">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">Everything you need for class</h2>
            <p className="text-sm text-slate-600 mt-1">
              Open any tool immediately. Sign in whenever you want to save your work to your dashboard.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {tools.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.view}
                type="button"
                onClick={() => onExploreView(tool.view)}
                className="text-left bg-white rounded-2xl border border-slate-200 p-5 hover:border-blue-300 transition-colors flex flex-col justify-between group"
              >
                <div>
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-4 ${tool.accent}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900 group-hover:text-blue-700 transition-colors">
                    {tool.title}
                  </h3>
                  <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">{tool.description}</p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600">
                  Open tool
                  <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Workflow Highlight */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col">
          <div className="h-48 bg-gradient-to-br from-blue-50 to-indigo-100 overflow-hidden">
            <img
              src={NOTES_IMG}
              alt="Minimalist open notebook with cobalt blue and soft violet study dividers"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="p-6 flex-1 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-indigo-600 mb-1.5">Connected workflow</p>
              <h3 className="text-lg font-bold text-slate-900">From lecture notes to active recall</h3>
              <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                Generate structured notes once, then spin up a practice quiz or flashcard deck from the
                exact same material with a single tap.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onExploreView('notes')}
              className="mt-4 self-start text-sm font-semibold text-blue-600 hover:underline inline-flex items-center gap-1.5"
            >
              Start with Notes
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col">
          <div className="h-48 bg-gradient-to-br from-indigo-50 to-purple-100 overflow-hidden">
            <img
              src={EXAM_IMG}
              alt="Stacked study flashcards beside a desk clock and blue ceramic mug"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="p-6 flex-1 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-violet-600 mb-1.5">Exam readiness</p>
              <h3 className="text-lg font-bold text-slate-900">Realistic day-by-day schedules</h3>
              <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                Enter your exam date and daily study budget to build a focused checklist balancing new
                concepts, practice problems, and mock exams.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onExploreView('exam')}
              className="mt-4 self-start text-sm font-semibold text-violet-700 hover:underline inline-flex items-center gap-1.5"
            >
              Plan an exam
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
