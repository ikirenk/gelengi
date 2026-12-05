import React, { useEffect, useState } from 'react';
import { BookOpen, BrainCircuit, Flame, Mic, Sparkles, ClipboardList } from 'lucide-react';
import { apiFetch } from '../api';
import type { Deck, Term, User } from '../types';

export type NavTab =
  | 'dashboard'
  | 'syllabus'
  | 'flashcards'
  | 'oral'
  | 'highyield'
  | 'harvest'
  | 'features'
  | 'moderation'
  | 'admin';

interface Props {
  user: User | null;
  activeTerm: Term | null;
  onNavigate: (tab: NavTab) => void;
  onOpenTopic: (topicId: number) => void;
  onChangeTerm: () => void;
}

export const DashboardPage: React.FC<Props> = ({
  user,
  activeTerm,
  onNavigate,
  onOpenTopic,
  onChangeTerm,
}) => {
  const [decks, setDecks] = useState<Deck[]>([]);
  const [highYieldTopics, setHighYieldTopics] = useState<
    Array<{ id: number; title: string; course_name: string; term_name: string }>
  >([]);

  useEffect(() => {
    if (!activeTerm) return;
    apiFetch<{ decks: Deck[] }>(`/api/flashcards/decks?term_id=${activeTerm.id}`)
      .then((d) => setDecks(d.decks))
      .catch(() => undefined);
    apiFetch<{ topics: Array<{ id: number; title: string; course_name: string; term_name: string }> }>(
      `/api/highyield?termId=${activeTerm.id}`
    )
      .then((d) => setHighYieldTopics(d.topics.slice(0, 4)))
      .catch(() => undefined);
  }, [user, activeTerm?.id]);

  const totalDue = decks.reduce((acc, d) => acc + (d.due_count || 0), 0);
  const totalUnverified = decks.reduce((acc, d) => acc + (d.unverified_count || 0), 0);

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-stone-900 dark:text-white">
                {user ? `Hoş geldin, ${user.username}` : 'Gelengi Çalışma Masası'}
              </h1>
              {activeTerm && (
                <button
                  type="button"
                  onClick={onChangeTerm}
                  className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-clinic-teal hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  {activeTerm.name}
                </button>
              )}
            </div>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
              {user
                ? 'İlerlemen hesabınla eşitleniyor. Yalnızca seçtiğin dönem/stajın içeriklerini görüyorsun.'
                : 'Anonim moddasın. İlerlemen bu cihazda tutulur; üstteki menüden dönem/staj seçebilir veya hesap açabilirsin.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigate('highyield')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-amber px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
            >
              <Flame className="h-4 w-4" />
              Sınav Öncesi High-Yield
            </button>
            {activeTerm?.kind === 'staj' && (
              <button
                type="button"
                onClick={() => onNavigate('oral')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
              >
                <Mic className="h-4 w-4" />
                Sözlü Simülatörü
              </button>
            )}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('syllabus')}
          className="rounded-2xl border border-stone-200 bg-white p-4 text-left transition hover:border-clinic-teal dark:border-stone-800 dark:bg-clinic-darkSurface"
        >
          <BookOpen className="mb-2 h-5 w-5 text-clinic-teal" />
          <div className="text-lg font-bold">{activeTerm?.kind === 'staj' ? 'Staj Programı' : 'Ders Programı'}</div>
          <div className="text-xs text-stone-600 dark:text-stone-400">Konuları oku ve işaretle</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('flashcards')}
          className="rounded-2xl border border-stone-200 bg-white p-4 text-left transition hover:border-clinic-teal dark:border-stone-800 dark:bg-clinic-darkSurface"
        >
          <BrainCircuit className="mb-2 h-5 w-5 text-clinic-amber" />
          <div className="text-2xl font-bold">{totalDue}</div>
          <div className="text-xs text-stone-600 dark:text-stone-400">Tekrar Bekleyen Flashcard</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('flashcards')}
          className="rounded-2xl border border-stone-200 bg-white p-4 text-left transition hover:border-clinic-teal dark:border-stone-800 dark:bg-clinic-darkSurface"
        >
          <Sparkles className="mb-2 h-5 w-5 text-amber-600" />
          <div className="text-2xl font-bold">{totalUnverified}</div>
          <div className="text-xs text-stone-600 dark:text-stone-400">Kontrol Bekleyen Çıkmış</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('harvest')}
          className="rounded-2xl border border-stone-200 bg-white p-4 text-left transition hover:border-clinic-teal dark:border-stone-800 dark:bg-clinic-darkSurface"
        >
          <ClipboardList className="mb-2 h-5 w-5 text-sky-600" />
          <div className="text-2xl font-bold">Soru Havuzu</div>
          <div className="text-xs text-stone-600 dark:text-stone-400">Sınav sonrası hızlı soru bırak</div>
        </button>
      </div>

      <section className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold">High-Yield Konular</h2>
          <button
            type="button"
            onClick={() => onNavigate('syllabus')}
            className="text-xs font-semibold text-clinic-teal hover:underline"
          >
            Ders Programına Git
          </button>
        </div>
        {highYieldTopics.length === 0 ? (
          <p className="text-xs text-stone-500">Bu dönem/staj için henüz high-yield konu işaretlenmemiş.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {highYieldTopics.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onOpenTopic(t.id)}
                className="flex flex-col rounded-xl border border-stone-200 p-3.5 text-left transition hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-700 dark:hover:bg-stone-800/60"
              >
                <span className="text-xs font-medium text-clinic-teal">{t.course_name}</span>
                <span className="mt-0.5 text-sm font-semibold">{t.title}</span>
                <span className="mt-1 text-xs text-stone-500">{t.term_name}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
