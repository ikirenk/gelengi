import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { getAnonMistakes, removeAnonMistake, updateAnonMistake } from '../storage';
import type { MistakeItem, User } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  user: User | null;
  onOpenTopic: (topicId: number) => void;
  onUnresolvedCountChanged?: (count: number) => void;
}

export const MistakeNotebookModal: React.FC<Props> = ({
  open,
  onClose,
  user,
  onOpenTopic,
  onUnresolvedCountChanged,
}) => {
  const [items, setItems] = useState<MistakeItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterType, setFilterType] = useState<'all' | 'flashcard' | 'oral'>('all');
  const [includeResolved, setIncludeResolved] = useState(false);
  const [expandedId, setExpandedId] = useState<string | number | null>(null);
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const loadMistakes = async () => {
    setLoading(true);
    try {
      if (user) {
        const res = await apiFetch<{ mistakes: MistakeItem[]; unresolved_count: number }>(
          `/api/notes/mistakes?includeResolved=${includeResolved ? '1' : '0'}`
        );
        setItems(res.mistakes);
        const notesMap: Record<string, string> = {};
        for (const m of res.mistakes) {
          notesMap[`${m.id}`] = m.reason_note || '';
        }
        setDraftNotes(notesMap);
        onUnresolvedCountChanged?.(res.unresolved_count);
      } else {
        const allAnon = getAnonMistakes();
        const unresolved = allAnon.filter((m) => m.resolved === 0).length;
        onUnresolvedCountChanged?.(unresolved);
        const visible: MistakeItem[] = allAnon
          .filter((m) => (includeResolved ? true : m.resolved === 0))
          .map((m) => ({ ...m, id: m.key }));
        setItems(visible);
        const notesMap: Record<string, string> = {};
        for (const m of visible) {
          notesMap[`${m.id}`] = m.reason_note || '';
        }
        setDraftNotes(notesMap);
      }
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    loadMistakes().catch(() => undefined);
  }, [open, includeResolved, user?.id]);

  if (!open) return null;

  const visibleItems = items.filter((m) =>
    filterType === 'all' ? true : m.item_type === filterType
  );

  const saveReasonNote = async (item: MistakeItem) => {
    const key = `${item.id}`;
    const noteText = draftNotes[key] ?? '';
    setSavingKey(key);
    try {
      if (user) {
        await apiFetch(`/api/notes/mistakes/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ reason_note: noteText }),
        });
      } else {
        updateAnonMistake(String(item.id), { reason_note: noteText });
      }
      setItems((prev) =>
        prev.map((x) => (`${x.id}` === key ? { ...x, reason_note: noteText } : x))
      );
    } finally {
      setSavingKey(null);
    }
  };

  const toggleResolved = async (item: MistakeItem) => {
    const nextResolved = !item.resolved;
    if (user) {
      await apiFetch(`/api/notes/mistakes/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ resolved: nextResolved }),
      });
    } else {
      updateAnonMistake(String(item.id), { resolved: nextResolved });
    }
    await loadMistakes();
  };

  const deleteItem = async (item: MistakeItem) => {
    if (user) {
      await apiFetch(`/api/notes/mistakes/${item.id}`, { method: 'DELETE' });
    } else {
      removeAnonMistake(String(item.id));
    }
    await loadMistakes();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/55 p-3 pt-10 sm:p-6">
      <div className="w-full max-w-3xl rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3 dark:border-stone-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-rose-600" />
            <div>
              <h2 className="text-base font-bold">Hata Defteri</h2>
              <p className="text-[11px] text-stone-500">
                Tekrar işaretlediğin veya denemede yanlış yaptığın sorular otomatik burada toplanır.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700"
          >
            <X className="h-4 w-4" />
            Kapat
          </button>
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            {(
              [
                ['all', 'Tümü'],
                ['flashcard', 'Çıkmış Kartlar'],
                ['oral', 'Sözlü'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilterType(k)}
                className={`rounded-xl px-3 py-1.5 font-semibold ${
                  filterType === k
                    ? 'bg-clinic-teal text-white'
                    : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-stone-600 dark:text-stone-300">
            <input
              type="checkbox"
              checked={includeResolved}
              onChange={(e) => setIncludeResolved(e.target.checked)}
              className="accent-clinic-teal"
            />
            Öğrenilenleri de göster
          </label>
        </div>

        {loading ? (
          <p className="py-10 text-center text-xs text-stone-500">Hata defteri yükleniyor...</p>
        ) : visibleItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-300 p-8 text-center text-xs text-stone-500 dark:border-stone-700">
            Şu an bekleyen hata kaydı yok. Flashcard, sözlü veya deneme sınavında zorlandığın sorular buraya düşecektir.
          </div>
        ) : (
          <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1">
            {visibleItems.map((m) => {
              const key = `${m.id}`;
              const isOpen = expandedId === m.id;
              return (
                <div
                  key={key}
                  className={`rounded-xl border p-3.5 text-xs ${
                    m.resolved
                      ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/50 dark:bg-emerald-950/20'
                      : 'border-stone-200 bg-stone-50/60 dark:border-stone-700 dark:bg-stone-900/50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                          m.item_type === 'oral'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                        }`}
                      >
                        {m.item_type === 'oral' ? 'Sözlü' : 'Flashcard'}
                      </span>
                      <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                        {m.wrong_count}× yanlış/tekrar
                      </span>
                      {(m.course_name || m.deck_name) && (
                        <span className="text-[11px] text-stone-500">
                          {m.course_name || m.deck_name}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {m.topic_id && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenTopic(m.topic_id!);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
                        >
                          <BookOpen className="h-3 w-3 text-clinic-teal" />
                          Konuya Git
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleResolved(m)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold ${
                          m.resolved
                            ? 'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                            : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200'
                        }`}
                      >
                        {m.resolved ? (
                          <>
                            <RotateCcw className="h-3 w-3" /> Tekrara Al
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="h-3 w-3" /> Öğrendim
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteItem(m)}
                        title="Hata defterinden sil"
                        className="rounded-lg border border-rose-200 p-1 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="mt-2 whitespace-pre-wrap text-sm font-semibold text-stone-900 dark:text-stone-100">
                    {m.prompt}
                  </p>

                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : m.id)}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-clinic-teal hover:underline"
                  >
                    {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    {isOpen ? 'Cevabı Gizle' : 'Doğru Cevabı Gör'}
                  </button>

                  {isOpen && (
                    <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
                      <p className="font-semibold text-clinic-teal">{m.answer}</p>
                      {m.explanation && (
                        <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">
                          {m.explanation}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="mt-2.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={draftNotes[key] ?? ''}
                      onChange={(e) =>
                        setDraftNotes((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      placeholder="Neden yanıldım / ayırt edici ipucu..."
                      className="flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-950"
                    />
                    <button
                      type="button"
                      disabled={savingKey === key}
                      onClick={() => saveReasonNote(m)}
                      className="inline-flex items-center gap-1 rounded-lg bg-clinic-teal px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      <Save className="h-3 w-3" />
                      Kaydet
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
