import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, EyeOff, Flame, RotateCcw, Search, Zap } from 'lucide-react';
import { apiFetch } from '../api';
import { ClozeProvider, MarkdownBlock } from '../components/MarkdownBlock';
import type { Flashcard, Term } from '../types';

interface HighYieldTopic {
  id: number;
  title: string;
  super_summary: string;
  oral_super_summary: string;
  high_yield_traps: string;
  course_name: string;
  course_color: string;
  term_name: string;
  term_kind?: 'donem' | 'staj';
}

interface Props {
  activeTerm: Term | null;
  onOpenTopic: (topicId: number) => void;
}

export const HighYieldPage: React.FC<Props> = ({ activeTerm, onOpenTopic }) => {
  const [topics, setTopics] = useState<HighYieldTopic[]>([]);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [clozeMode, setClozeMode] = useState(false);
  const [clozeRevealSignal, setClozeRevealSignal] = useState(0);
  const [clozeHideSignal, setClozeHideSignal] = useState(0);

  useEffect(() => {
    if (!activeTerm) return;
    setExpandedIds(new Set());
    apiFetch<{ topics: HighYieldTopic[]; flashcards: Flashcard[] }>(
      `/api/highyield?termId=${activeTerm.id}`
    )
      .then((d) => {
        setTopics(d.topics);
        setFlashcards(d.flashcards);
      })
      .catch(() => undefined);
  }, [activeTerm?.id]);

  const toggleTopic = (topicId: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(topicId)) {
        next.delete(topicId);
      } else {
        next.add(topicId);
      }
      return next;
    });
  };

  const q = searchQuery.trim().toLowerCase();
  const visibleTopics = useMemo(() => {
    if (!q) return topics;
    return topics.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.course_name.toLowerCase().includes(q) ||
        t.super_summary.toLowerCase().includes(q) ||
        t.oral_super_summary.toLowerCase().includes(q) ||
        t.high_yield_traps.toLowerCase().includes(q)
    );
  }, [topics, q]);

  const visibleFlashcards = useMemo(() => {
    if (!q) return flashcards;
    return flashcards.filter(
      (c) =>
        c.front.toLowerCase().includes(q) ||
        c.back.toLowerCase().includes(q) ||
        (c.deck_name || '').toLowerCase().includes(q)
    );
  }, [flashcards, q]);

  const allExpanded = visibleTopics.length > 0 && visibleTopics.every((t) => expandedIds.has(t.id));
  const toggleAll = () => {
    if (allExpanded) {
      setExpandedIds(new Set());
    } else {
      setExpandedIds(new Set(visibleTopics.map((t) => t.id)));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <Flame className="h-5 w-5 text-clinic-amber" />
            {activeTerm ? `${activeTerm.name} — High-Yield` : 'Sınav Öncesi High-Yield Modu'}
          </h1>
          <p className="text-xs text-stone-600 dark:text-stone-400">
            Özetini görmek istediğin konunun üzerine tıkla; yalnızca açtığın konular genişler.
          </p>
        </div>

        {topics.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setClozeMode((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                clozeMode
                  ? 'border-amber-400 bg-amber-100 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200'
                  : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200'
              }`}
            >
              <EyeOff className="h-3.5 w-3.5" />
              {clozeMode ? 'Aktif Hatırlama Açık' : 'Aktif Hatırlama (Gizle)'}
            </button>
            {clozeMode && (
              <>
                <button
                  type="button"
                  onClick={() => setClozeRevealSignal((s) => s + 1)}
                  className="rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-clinic-teal dark:border-stone-700 dark:bg-stone-900"
                >
                  Hepsini Aç
                </button>
                <button
                  type="button"
                  onClick={() => setClozeHideSignal((s) => s + 1)}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Gizle
                </button>
              </>
            )}
            <button
              type="button"
              onClick={toggleAll}
              className="rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:hover:bg-stone-800"
            >
              {allExpanded ? 'Tümünü Kapat' : 'Tümünü Aç'}
            </button>
          </div>
        )}
      </div>

      {topics.length > 0 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-stone-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="High-Yield özet ve tuzaklarda ara..."
            className="w-full rounded-xl border border-stone-200 bg-white py-2 pl-9 pr-3 text-xs focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-clinic-darkSurface"
          />
        </div>
      )}

      {visibleTopics.length === 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white p-5 text-xs text-stone-500 dark:border-stone-800 dark:bg-clinic-darkSurface">
          {q ? 'Aramayla eşleşen High-Yield konu bulunamadı.' : 'Bu dönem veya staj için henüz High-Yield işaretli konu yok.'}
        </div>
      )}

      <ClozeProvider active={clozeMode} revealSignal={clozeRevealSignal} hideSignal={clozeHideSignal}>
      <div className="space-y-2">
        {visibleTopics.map((t) => {
          const isOpen = expandedIds.has(t.id);
          return (
            <div
              key={t.id}
              className="overflow-hidden rounded-2xl border border-stone-200 bg-white dark:border-stone-800 dark:bg-clinic-darkSurface"
            >
              <button
                type="button"
                onClick={() => toggleTopic(t.id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-stone-50 dark:hover:bg-stone-900/50"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold text-white"
                    style={{ backgroundColor: t.course_color }}
                  >
                    {t.course_name}
                  </span>
                  <span className="truncate text-sm font-bold text-stone-900 dark:text-stone-100">
                    {t.title}
                  </span>
                  {t.super_summary && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      Süper Özet
                    </span>
                  )}
                  {activeTerm?.kind === 'staj' && t.oral_super_summary && (
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      Sözlü
                    </span>
                  )}
                  {t.high_yield_traps && (
                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                      Tuzak
                    </span>
                  )}
                </div>

                {isOpen ? (
                  <ChevronDown className="h-4 w-4 shrink-0 text-stone-500" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-stone-400" />
                )}
              </button>

              {isOpen && (
                <div className="space-y-3 border-t border-stone-100 px-4 py-4 dark:border-stone-800">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onOpenTopic(t.id)}
                      className="rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700 dark:hover:bg-stone-800"
                    >
                      Tam Konuya Git
                    </button>
                  </div>

                  {!t.super_summary && !(activeTerm?.kind === 'staj' && t.oral_super_summary) && !t.high_yield_traps && (
                    <p className="text-xs text-stone-500">
                      Bu konu için henüz özet eklenmemiş; tam konu sayfasından inceleyebilirsin.
                    </p>
                  )}

                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {t.super_summary && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 dark:border-amber-900 dark:bg-amber-950/20">
                        <div className="mb-1 flex items-center gap-1 text-xs font-bold text-amber-800 dark:text-amber-300">
                          <Zap className="h-3.5 w-3.5" /> Süper Özet
                        </div>
                        <MarkdownBlock content={t.super_summary} />
                      </div>
                    )}

                    {(activeTerm?.kind === 'staj' && t.oral_super_summary) || t.high_yield_traps ? (
                      <div className="space-y-3">
                        {activeTerm?.kind === 'staj' && t.oral_super_summary && (
                          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 dark:border-emerald-900 dark:bg-emerald-950/20">
                            <div className="mb-1 text-xs font-bold text-clinic-teal">Sözlü Süper Özet</div>
                            <MarkdownBlock content={t.oral_super_summary} />
                          </div>
                        )}
                        {t.high_yield_traps && (
                          <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3.5 dark:border-rose-900 dark:bg-rose-950/20">
                            <div className="mb-1 flex items-center gap-1 text-xs font-bold text-rose-800 dark:text-rose-300">
                              <AlertTriangle className="h-3.5 w-3.5" /> Sınav Tuzakları
                            </div>
                            <MarkdownBlock content={t.high_yield_traps} />
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      </ClozeProvider>

      {visibleFlashcards.length > 0 && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
          <h2 className="mb-3 text-base font-bold">High-Yield Çıkmış Özeti ({visibleFlashcards.length} kart)</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {visibleFlashcards.map((c) => (
              <div key={c.id} className="rounded-xl border border-stone-200 p-3.5 text-xs dark:border-stone-700">
                <div className="mb-1 font-semibold text-stone-500">{c.deck_name}</div>
                <p className="font-semibold text-stone-900 dark:text-stone-100">{c.front}</p>
                <p className="mt-1.5 font-bold text-clinic-teal dark:text-emerald-400">{c.back}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
