import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, Clock, Play, RotateCcw, X, XCircle } from 'lucide-react';
import { apiFetch } from '../api';
import { recordAnonMistake } from '../storage';
import type { Flashcard, Term, User } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  user?: User | null;
  activeTerm: Term | null;
  onOpenTopic: (topicId: number) => void;
}

interface AnswerRecord {
  card: Flashcard;
  correct: boolean;
}

export const MockExamModal: React.FC<Props> = ({ open, onClose, user, activeTerm, onOpenTopic }) => {
  const [questionCount, setQuestionCount] = useState(20);
  const [minutesLimit, setMinutesLimit] = useState(20);
  const [highYieldOnly, setHighYieldOnly] = useState(false);

  const [phase, setPhase] = useState<'setup' | 'running' | 'result'>('setup');
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(20 * 60);
  const [answers, setAnswers] = useState<AnswerRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open) {
      setPhase('setup');
      setNotice('');
    }
  }, [open]);

  useEffect(() => {
    if (phase !== 'running') return;
    if (secondsLeft <= 0) {
      setPhase('result');
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsLeft((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase, secondsLeft]);

  if (!open) return null;

  const startExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTerm) return;
    setLoading(true);
    setNotice('');
    try {
      const params = new URLSearchParams({
        termId: String(activeTerm.id),
        includeAll: 'true',
        shuffle: 'true',
        limit: String(questionCount),
      });
      if (highYieldOnly) params.set('highYield', 'true');

      const res = await apiFetch<{ cards: Flashcard[] }>(`/api/flashcards/study?${params.toString()}`);
      if (res.cards.length === 0) {
        setNotice('Bu dönemde deneme sınavı başlatacak kart bulunamadı.');
        setLoading(false);
        return;
      }
      setCards(res.cards);
      setIdx(0);
      setRevealed(false);
      setAnswers([]);
      setSecondsLeft(minutesLimit * 60);
      setPhase('running');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Deneme sınavı yüklenemedi.');
    } finally {
      setLoading(false);
    }
  };

  const recordAnswer = (correct: boolean) => {
    const current = cards[idx];
    if (!current) return;
    if (!correct) {
      if (user) {
        apiFetch('/api/notes/mistakes', {
          method: 'POST',
          body: JSON.stringify({ item_type: 'flashcard', item_id: current.id }),
        }).catch(() => undefined);
      } else {
        recordAnonMistake('flashcard', current.id, {
          prompt: current.front,
          answer: current.back,
          explanation: current.explanation,
          topic_id: current.topic_id,
          topic_title: current.topic_title,
        });
      }
    }
    const nextAnswers = [...answers, { card: current, correct }];
    setAnswers(nextAnswers);
    setRevealed(false);
    if (idx + 1 < cards.length) {
      setIdx((i) => i + 1);
    } else {
      setPhase('result');
    }
  };

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  const correctCount = answers.filter((a) => a.correct).length;
  const totalAnswered = answers.length;
  const scorePct = totalAnswered > 0 ? Math.round((correctCount / totalAnswered) * 100) : 0;

  // Konu bazlı başarı dağılımı (en zayıf konular üstte)
  const topicBreakdown = (() => {
    const map = new Map<
      string,
      { label: string; topicId: number | null; total: number; correct: number }
    >();
    for (const a of answers) {
      const label = a.card.topic_title || a.card.deck_name || 'Genel';
      const key = `${a.card.topic_id || 'none'}:${label}`;
      const curr = map.get(key) || { label, topicId: a.card.topic_id, total: 0, correct: 0 };
      curr.total += 1;
      if (a.correct) curr.correct += 1;
      map.set(key, curr);
    }
    return Array.from(map.values())
      .map((item) => ({
        ...item,
        pct: Math.round((item.correct / Math.max(1, item.total)) * 100),
      }))
      .sort((a, b) => a.pct - b.pct || b.total - a.total);
  })();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-3 sm:p-5">
      <div className="my-4 w-full max-w-2xl rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="mb-4 flex items-center justify-between border-b border-stone-200 pb-3 dark:border-stone-800">
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-clinic-amber" />
            <h2 className="text-base font-bold">
              Süreli Deneme Sınavı {activeTerm ? `— ${activeTerm.name}` : ''}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {phase === 'setup' && (
          <form onSubmit={startExam} className="space-y-4 text-xs">
            <p className="text-stone-600 dark:text-stone-400">
              Aktif dönemin flashcardlarından süreli karma test başlat; bitişte zayıf olduğun konuları net yüzdeyle gör.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold">Soru Sayısı</label>
                <select
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={10}>10 Soru</option>
                  <option value={20}>20 Soru</option>
                  <option value={30}>30 Soru</option>
                  <option value={50}>50 Soru</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold">Süre (Dakika)</label>
                <select
                  value={minutesLimit}
                  onChange={(e) => setMinutesLimit(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value={15}>15 Dakika</option>
                  <option value={20}>20 Dakika</option>
                  <option value={30}>30 Dakika</option>
                  <option value={45}>45 Dakika</option>
                  <option value={60}>60 Dakika</option>
                </select>
              </div>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={highYieldOnly}
                onChange={(e) => setHighYieldOnly(e.target.checked)}
                className="accent-clinic-teal"
              />
              <span>Yalnızca High-Yield (Yüksek Getirili) Kartlar</span>
            </label>

            {notice && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {notice}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-stone-300 px-4 py-2 font-semibold dark:border-stone-700"
              >
                Kapat
              </button>
              <button
                type="submit"
                disabled={loading || !activeTerm}
                className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-4 py-2 font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {loading ? 'Hazırlanıyor...' : 'Denemeyi Başlat'}
              </button>
            </div>
          </form>
        )}

        {phase === 'running' && cards[idx] && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-clinic-teal">
                Soru {idx + 1} / {cards.length}
                {cards[idx].topic_title ? ` — ${cards[idx].topic_title}` : ''}
              </span>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2.5 py-1 font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                  <Clock className="h-3.5 w-3.5" />
                  {mm}:{ss}
                </span>
                <button
                  type="button"
                  onClick={() => setPhase('result')}
                  className="rounded-lg border border-rose-300 px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300"
                >
                  Bitir
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-5 dark:border-stone-700 dark:bg-stone-900/50">
              <h3 className="text-base font-bold leading-relaxed">{cards[idx].front}</h3>

              {!revealed ? (
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="mt-5 w-full rounded-xl bg-clinic-teal py-2.5 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  Cevabı Göster
                </button>
              ) : (
                <div className="mt-4 space-y-3 border-t border-stone-200 pt-4 dark:border-stone-700">
                  <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                    {cards[idx].back}
                  </p>
                  {cards[idx].explanation && (
                    <p className="text-xs text-stone-600 dark:text-stone-400">
                      {cards[idx].explanation}
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => recordAnswer(false)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-100 py-2.5 text-xs font-bold text-rose-800 hover:bg-rose-200 dark:bg-rose-950/70 dark:text-rose-200"
                    >
                      <XCircle className="h-4 w-4" />
                      Bilemedim
                    </button>
                    <button
                      type="button"
                      onClick={() => recordAnswer(true)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-100 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-200"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Bildim
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {phase === 'result' && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
              <div className="text-sm font-extrabold text-clinic-teal">
                Deneme Tamamlandı — Başarı: %{scorePct}
              </div>
              <p className="mt-1 text-stone-700 dark:text-stone-300">
                Çözülen {totalAnswered} sorudan <strong>{correctCount}</strong> doğru,{' '}
                <strong>{totalAnswered - correctCount}</strong> yanlış.
              </p>
            </div>

            {topicBreakdown.length > 0 && (
              <div>
                <h3 className="mb-2 font-bold text-stone-800 dark:text-stone-200">
                  Konu Bazlı Başarı (Zayıftan Güçlüye)
                </h3>
                <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                  {topicBreakdown.map((item) => (
                    <div
                      key={`${item.topicId}:${item.label}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 px-3 py-2 dark:border-stone-800"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-md px-2 py-0.5 font-extrabold ${
                            item.pct < 50
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
                              : item.pct < 80
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                                : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                          }`}
                        >
                          %{item.pct}
                        </span>
                        <span className="font-semibold">{item.label}</span>
                        <span className="text-stone-500">
                          ({item.correct}/{item.total})
                        </span>
                      </div>
                      {item.topicId && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenTopic(item.topicId!);
                            onClose();
                          }}
                          className="font-semibold text-clinic-teal hover:underline"
                        >
                          Konuya Git
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPhase('setup')}
                className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3.5 py-2 font-semibold dark:border-stone-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Yeni Deneme
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-clinic-teal px-4 py-2 font-semibold text-white"
              >
                Kapat
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
