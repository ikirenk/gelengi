import React, { useEffect, useState } from 'react';
import { Layers, Plus, Sparkles } from 'lucide-react';
import { apiFetch } from '../api';
import { ContentDisclaimerBox } from '../components/LegalNoticeModal';
import { canUserVerifyTerm } from '../storage';
import type { CollectedQuestion, ExamSession, Term, User } from '../types';

interface Props {
  user: User | null;
  activeTerm: Term | null;
}

export const HarvestPage: React.FC<Props> = ({ user, activeTerm }) => {
  const [sessions, setSessions] = useState<ExamSession[]>([]);
  const [selectedSession, setSelectedSession] = useState<ExamSession | null>(null);
  const [clusters, setClusters] = useState<Array<{ cluster_id: number; questions: CollectedQuestion[] }>>([]);

  // Yeni oturum
  const [showNewSession, setShowNewSession] = useState(false);
  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionDate, setSessionDate] = useState(new Date().toISOString().slice(0, 10));

  // Yeni soru ekle
  const [stem, setStem] = useState('');
  const [optionsText, setOptionsText] = useState('');
  const [answerHint, setAnswerHint] = useState('');
  const [harvestDisclaimer, setHarvestDisclaimer] = useState(false);
  const [notice, setNotice] = useState('');

  const loadSessions = async () => {
    if (!activeTerm) return;
    const res = await apiFetch<{ sessions: ExamSession[] }>(
      `/api/harvest/sessions?term_id=${activeTerm.id}`
    );
    setSessions(res.sessions);
    setSelectedSession((prev) =>
      prev && res.sessions.some((s) => s.id === prev.id) ? prev : res.sessions[0] || null
    );
  };

  const loadQuestions = async (sessionId: number) => {
    const res = await apiFetch<{
      clusters: Array<{ cluster_id: number; questions: CollectedQuestion[] }>;
    }>(`/api/harvest/sessions/${sessionId}/questions`);
    setClusters(res.clusters);
  };

  useEffect(() => {
    setSelectedSession(null);
    setClusters([]);
    loadSessions().catch(() => undefined);
  }, [activeTerm?.id]);

  useEffect(() => {
    if (selectedSession) {
      loadQuestions(selectedSession.id).catch(() => undefined);
    }
  }, [selectedSession?.id]);

  const createSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTerm) return;
    const res = await apiFetch<{ session: ExamSession }>('/api/harvest/sessions', {
      method: 'POST',
      body: JSON.stringify({
        term_id: activeTerm.id,
        title: sessionTitle,
        exam_date: sessionDate,
      }),
    });
    setSessionTitle('');
    setShowNewSession(false);
    await loadSessions();
    setSelectedSession(res.session);
  };

  const addQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSession || !harvestDisclaimer) return;
    setNotice('');
    const options = optionsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    await apiFetch(`/api/harvest/sessions/${selectedSession.id}/questions`, {
      method: 'POST',
      body: JSON.stringify({ stem, options, answer_hint: answerHint }),
    });
    setStem('');
    setOptionsText('');
    setAnswerHint('');
    setHarvestDisclaimer(false);
    setNotice('Soru havuza eklendi ve benzerlik grubuna yerleştirildi.');
    loadQuestions(selectedSession.id);
    loadSessions();
  };

  const promoteQuestion = async (qId: number) => {
    setNotice('');
    try {
      await apiFetch(`/api/harvest/questions/${qId}/promote`, {
        method: 'POST',
        body: JSON.stringify({ is_high_yield: true }),
      });
      setNotice('Soru "Kontrol Bekliyor" durumunda çıkmış flashcarda dönüştürüldü.');
      if (selectedSession) loadQuestions(selectedSession.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Dönüştürme başarısız.');
    }
  };

  const canPromote = selectedSession ? canUserVerifyTerm(user, selectedSession.term_id) : false;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">
            {activeTerm ? `${activeTerm.name} — Sınav Sonrası Soru Toplama` : 'Sınav Sonrası Soru Toplama'}
          </h1>
          <p className="text-xs text-stone-600 dark:text-stone-400">
            Sınavdan çıkar çıkmaz hatırlanan soruları bırakın; sistem benzer soruları gruplar, kontrol ekibi tek tıkla flashcarda çevirir.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewSession((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Plus className="h-4 w-4" />
          Yeni Sınav Oturumu Aç
        </button>
      </div>

      {showNewSession && activeTerm && (
        <form
          onSubmit={createSession}
          className="grid grid-cols-1 gap-3 rounded-2xl border border-stone-200 bg-white p-4 sm:grid-cols-3 dark:border-stone-800 dark:bg-clinic-darkSurface"
        >
          <input
            required
            value={sessionTitle}
            onChange={(e) => setSessionTitle(e.target.value)}
            placeholder="Sınav adı (ör. Staj Sonu Sınavı)"
            className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs sm:col-span-2 dark:border-stone-700 dark:bg-stone-900"
          />
          <div className="flex gap-2">
            <input
              type="date"
              value={sessionDate}
              onChange={(e) => setSessionDate(e.target.value)}
              className="flex-1 rounded-xl border border-stone-300 bg-white px-2 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <button type="submit" className="rounded-xl bg-clinic-teal px-4 py-2 text-xs font-semibold text-white">
              Aç
            </button>
          </div>
        </form>
      )}

      {/* Oturum Sekmeleri */}
      <div className="flex flex-wrap gap-2">
        {sessions.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSelectedSession(s)}
            className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
              selectedSession?.id === s.id
                ? 'bg-clinic-teal text-white'
                : 'border border-stone-200 bg-white dark:border-stone-700 dark:bg-clinic-darkSurface'
            }`}
          >
            {s.title} ({s.question_count})
          </button>
        ))}
        {sessions.length === 0 && (
          <p className="text-xs text-stone-500">Bu dönem/staj için henüz soru toplama oturumu açılmamış.</p>
        )}
      </div>

      {notice && (
        <div className="rounded-xl bg-emerald-50 px-4 py-2 text-xs font-semibold text-clinic-teal dark:bg-emerald-950/50">
          {notice}
        </div>
      )}

      {selectedSession && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form
            onSubmit={addQuestion}
            className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-1 dark:border-stone-800 dark:bg-clinic-darkSurface"
          >
            <h2 className="text-sm font-bold">Hatırladığın Soruyu Bırak</h2>
            <textarea
              required
              rows={4}
              value={stem}
              onChange={(e) => setStem(e.target.value)}
              placeholder="Soru kökü veya hatırlanan vaka özeti..."
              className="w-full rounded-xl border border-stone-300 p-2.5 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <textarea
              rows={3}
              value={optionsText}
              onChange={(e) => setOptionsText(e.target.value)}
              placeholder="Hatırlanan şıklar (her satıra bir şık, opsiyonel)"
              className="w-full rounded-xl border border-stone-300 p-2.5 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <input
              value={answerHint}
              onChange={(e) => setAnswerHint(e.target.value)}
              placeholder="Tahmini cevap / ipucu"
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <ContentDisclaimerBox checked={harvestDisclaimer} onChange={setHarvestDisclaimer} />
            <button
              type="submit"
              className="w-full rounded-xl bg-clinic-amber py-2 text-xs font-bold text-white hover:bg-amber-700"
            >
              Havuza Ekle
            </button>
          </form>

          <div className="space-y-3 lg:col-span-2">
            {clusters.map((cl) => (
              <div
                key={cl.cluster_id}
                className="rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-clinic-darkSurface"
              >
                <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-clinic-teal">
                  <Layers className="h-4 w-4" />
                  Benzerlik Grubu #{cl.cluster_id} ({cl.questions.length} kayıt)
                </div>

                <div className="space-y-2.5">
                  {cl.questions.map((q) => (
                    <div key={q.id} className="rounded-xl border border-stone-100 bg-stone-50 p-3 text-xs dark:border-stone-800 dark:bg-stone-900">
                      <div className="mb-1 flex items-center justify-between text-[11px] text-stone-500">
                        <span>Gönderen: {q.contributor_label}</span>
                        <span className="font-semibold">
                          {q.status === 'promoted' ? 'Flashcarda Dönüştürüldü' : 'Ham Kayıt'}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100">{q.stem}</p>
                      {q.options.length > 0 && (
                        <ul className="mt-1.5 list-inside list-disc text-stone-600 dark:text-stone-400">
                          {q.options.map((opt, idx) => (
                            <li key={idx}>{opt}</li>
                          ))}
                        </ul>
                      )}
                      {q.answer_hint && (
                        <p className="mt-1.5 font-semibold text-clinic-teal">İpucu: {q.answer_hint}</p>
                      )}
                      {canPromote && q.status !== 'promoted' && (
                        <button
                          type="button"
                          onClick={() => promoteQuestion(q.id)}
                          className="mt-2 inline-flex items-center gap-1 rounded-lg bg-clinic-teal px-3 py-1 font-semibold text-white hover:bg-emerald-800"
                        >
                          <Sparkles className="h-3 w-3" />
                          Çıkmış Flashcarda Dönüştür
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
