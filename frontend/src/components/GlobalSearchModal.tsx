import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, BrainCircuit, MessageSquare, Mic, Search, X } from 'lucide-react';
import { apiFetch } from '../api';
import type { NavTab } from '../modules/DashboardPage';

interface Props {
  open: boolean;
  onClose: () => void;
  activeTermId: number | null;
  onOpenTopic: (topicId: number) => void;
  onNavigate: (tab: NavTab) => void;
}

interface SearchResults {
  topics: Array<{ id: number; title: string; course_name: string; term_name: string }>;
  flashcards: Array<{ id: number; front: string; back: string; topic_id: number | null; deck_name: string }>;
  oral_questions: Array<{ id: number; prompt: string; examiner_surname: string; course_name: string | null }>;
  extra_notes: Array<{ id: number; topic_id: number; content: string; topic_title: string; author_label: string }>;
}

export const GlobalSearchModal: React.FC<Props> = ({
  open,
  onClose,
  activeTermId,
  onOpenTopic,
  onNavigate,
}) => {
  const [query, setQuery] = useState('');
  const [onlyActiveTerm, setOnlyActiveTerm] = useState(true);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResults>({
    topics: [],
    flashcards: [],
    oral_questions: [],
    extra_notes: [],
  });

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults({ topics: [], flashcards: [], oral_questions: [], extra_notes: [] });
      return;
    }

    const timer = window.setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams({ q: trimmed });
      if (onlyActiveTerm && activeTermId) {
        params.set('termId', String(activeTermId));
      }
      apiFetch<SearchResults>(`/api/curriculum/search?${params.toString()}`)
        .then((res) => setResults(res))
        .catch(() => undefined)
        .finally(() => setLoading(false));
    }, 240);

    return () => window.clearTimeout(timer);
  }, [query, onlyActiveTerm, activeTermId, open]);

  if (!open) return null;

  const totalHits =
    results.topics.length +
    results.flashcards.length +
    results.oral_questions.length +
    results.extra_notes.length;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/55 p-3 pt-14 sm:p-6 sm:pt-16">
      <div className="w-full max-w-2xl rounded-2xl border border-stone-200 bg-white p-4 shadow-2xl dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="flex items-center gap-2 border-b border-stone-200 pb-3 dark:border-stone-800">
          <Search className="h-4 w-4 text-clinic-teal" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Konu, özet, flashcard, sözlü sorusu veya ek notlarda ara..."
            className="flex-1 bg-transparent text-sm focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={onlyActiveTerm}
              onChange={(e) => setOnlyActiveTerm(e.target.checked)}
              className="accent-clinic-teal"
            />
            <span>Yalnızca seçili dönem/stajda ara</span>
          </label>
          <span>Kısayol: Ctrl+K · Kapat: Esc</span>
        </div>

        <div className="mt-4 max-h-[62vh] space-y-4 overflow-y-auto pr-1 text-xs">
          {query.trim().length < 2 ? (
            <p className="py-6 text-center text-stone-500">Aramak için en az 2 karakter yazın.</p>
          ) : loading ? (
            <p className="py-6 text-center text-stone-500">Aranıyor...</p>
          ) : totalHits === 0 ? (
            <p className="py-6 text-center text-stone-500">Eşleşen sonuç bulunamadı.</p>
          ) : (
            <>
              {results.topics.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 font-bold text-clinic-teal">
                    <BookOpen className="h-3.5 w-3.5" />
                    Konular &amp; Özetler ({results.topics.length})
                  </div>
                  <div className="space-y-1">
                    {results.topics.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          onOpenTopic(t.id);
                          onClose();
                        }}
                        className="flex w-full items-center justify-between rounded-xl border border-stone-200 px-3 py-2 text-left hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-800/50"
                      >
                        <span className="font-semibold">{t.title}</span>
                        <span className="text-[11px] text-stone-500">{t.course_name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.flashcards.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 font-bold text-clinic-amber">
                    <BrainCircuit className="h-3.5 w-3.5" />
                    Flashcardlar ({results.flashcards.length})
                  </div>
                  <div className="space-y-1">
                    {results.flashcards.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          if (f.topic_id) onOpenTopic(f.topic_id);
                          else onNavigate('flashcards');
                          onClose();
                        }}
                        className="block w-full rounded-xl border border-stone-200 px-3 py-2 text-left hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-800/50"
                      >
                        <div className="font-semibold">{f.front}</div>
                        <div className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                          {f.back} · <span className="text-stone-400">{f.deck_name}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.oral_questions.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 font-bold text-sky-600">
                    <Mic className="h-3.5 w-3.5" />
                    Sözlü Soruları ({results.oral_questions.length})
                  </div>
                  <div className="space-y-1">
                    {results.oral_questions.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => {
                          onNavigate('oral');
                          onClose();
                        }}
                        className="block w-full rounded-xl border border-stone-200 px-3 py-2 text-left hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-800/50"
                      >
                        <div className="font-semibold">{o.prompt}</div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          {o.course_name || 'Sözlü'}
                          {o.examiner_surname ? ` · ${o.examiner_surname}` : ''}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.extra_notes.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 font-bold text-stone-600 dark:text-stone-300">
                    <MessageSquare className="h-3.5 w-3.5" />
                    Kullanıcı Notları ({results.extra_notes.length})
                  </div>
                  <div className="space-y-1">
                    {results.extra_notes.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          onOpenTopic(n.topic_id);
                          onClose();
                        }}
                        className="block w-full rounded-xl border border-stone-200 px-3 py-2 text-left hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-800/50"
                      >
                        <div className="line-clamp-2 font-medium">{n.content}</div>
                        <div className="mt-0.5 text-[11px] text-stone-500">
                          {n.topic_title} · {n.author_label}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
