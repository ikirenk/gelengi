import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  BrainCircuit,
  Calendar,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Edit3,
  Flame,
  Mic,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  canUserModerateTerm,
  getAnonOralSm2Map,
  getAnonSm2Map,
  getAnonTopicProgress,
} from '../storage';
import type { Deck, OralQuestion, Term, TopicListItem, User } from '../types';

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

interface PlanDay {
  dayIndex: number;
  dateStr: string;
  label: string;
  type: 'study' | 'review' | 'exam';
  topics: TopicListItem[];
  flashQuota: number;
  oralQuota: number;
}

function parseLocalDate(ymd: string): Date | null {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

function formatDateRangeTr(startYmd: string, endYmd: string): string {
  const s = parseLocalDate(startYmd);
  if (!s) return '';
  const sd = String(s.getDate()).padStart(2, '0');
  const sm = String(s.getMonth() + 1).padStart(2, '0');
  const sy = s.getFullYear();
  const e = endYmd ? parseLocalDate(endYmd) : null;
  if (!e || endYmd === startYmd) {
    return `${sd}.${sm}.${sy}`;
  }
  const ed = String(e.getDate()).padStart(2, '0');
  const em = String(e.getMonth() + 1).padStart(2, '0');
  const ey = e.getFullYear();
  if (sy === ey && sm === em) {
    return `${sd}–${ed}.${sm}.${sy}`;
  }
  return `${sd}.${sm}.${sy} – ${ed}.${em}.${ey}`;
}

function formatDayShortTr(d: Date, dayIndex: number): string {
  if (dayIndex === 0) return 'Bugün';
  if (dayIndex === 1) return 'Yarın';
  return d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', weekday: 'short' });
}

export const DashboardPage: React.FC<Props> = ({
  user,
  activeTerm,
  onNavigate,
  onOpenTopic,
  onChangeTerm,
}) => {
  const [decks, setDecks] = useState<Deck[]>([]);
  const [flashProgress, setFlashProgress] = useState({ total: 0, reviewed: 0 });
  const [oralProgress, setOralProgress] = useState({ total: 0, reviewed: 0 });
  const [topicProgress, setTopicProgress] = useState({ total: 0, completed: 0 });
  const [syllabusTopics, setSyllabusTopics] = useState<TopicListItem[]>([]);

  // Sınav Tarihi & Otomatik Çalışma Planı durumu
  const [officialExamStart, setOfficialExamStart] = useState('');
  const [officialExamEnd, setOfficialExamEnd] = useState('');
  const [customExamDates, setCustomExamDates] = useState<{ start: string; end: string } | null>(null);
  const [editingExam, setEditingExam] = useState(false);
  const [draftStart, setDraftStart] = useState('');
  const [draftEnd, setDraftEnd] = useState('');
  const [examMsg, setExamMsg] = useState('');
  const [reservePref, setReservePref] = useState<'auto' | 0 | 1 | 2>('auto');
  const [showFullPlan, setShowFullPlan] = useState(false);

  const customExamKey = activeTerm ? `gelengi_custom_exam_date_${activeTerm.id}` : '';
  const canEditOfficial = activeTerm ? canUserModerateTerm(user, activeTerm.id) : false;

  useEffect(() => {
    if (!activeTerm) return;
    let cancelled = false;

    setOfficialExamStart(activeTerm.exam_start_date || '');
    setOfficialExamEnd(activeTerm.exam_end_date || '');
    setEditingExam(false);
    setExamMsg('');

    try {
      const rawCustom = localStorage.getItem(`gelengi_custom_exam_date_${activeTerm.id}`);
      if (rawCustom) {
        const parsed = JSON.parse(rawCustom) as { start?: string; end?: string };
        setCustomExamDates(parsed.start ? { start: parsed.start, end: parsed.end || '' } : null);
      } else {
        setCustomExamDates(null);
      }
    } catch {
      setCustomExamDates(null);
    }

    apiFetch<{ decks: Deck[] }>(`/api/flashcards/decks?term_id=${activeTerm.id}`)
      .then((d) => {
        if (!cancelled) setDecks(d.decks);
      })
      .catch(() => undefined);

    apiFetch<{ total: number; young_count: number; mature_count: number }>(
      `/api/flashcards/stats?termId=${activeTerm.id}`
    )
      .then((stats) => {
        if (cancelled) return;
        const reviewed = user
          ? stats.young_count + stats.mature_count
          : Math.min(stats.total, Object.keys(getAnonSm2Map()).length);
        setFlashProgress({ total: stats.total, reviewed });
      })
      .catch(() => undefined);

    apiFetch<{ term: Term; topics: TopicListItem[] }>(`/api/curriculum/terms/${activeTerm.id}/syllabus`)
      .then((syl) => {
        if (cancelled) return;
        setSyllabusTopics(syl.topics);
        setOfficialExamStart(syl.term.exam_start_date || '');
        setOfficialExamEnd(syl.term.exam_end_date || '');
        const anonProg = getAnonTopicProgress();
        const completed = syl.topics.filter((t) =>
          user ? t.progress_status === 'completed' : anonProg[t.id] === 'completed'
        ).length;
        setTopicProgress({ total: syl.topics.length, completed });
      })
      .catch(() => undefined);

    if (activeTerm.kind === 'staj') {
      if (user) {
        apiFetch<{ total: number; young_count: number; mature_count: number }>(
          `/api/oral/stats?term_id=${activeTerm.id}`
        )
          .then((res) => {
            if (cancelled) return;
            setOralProgress({
              total: res.total,
              reviewed: res.young_count + res.mature_count,
            });
          })
          .catch(() => undefined);
      } else {
        apiFetch<{ questions: OralQuestion[] }>(`/api/oral/questions?term_id=${activeTerm.id}`)
          .then((res) => {
            if (cancelled) return;
            const anonOral = getAnonOralSm2Map();
            const reviewed = res.questions.filter((q) => Boolean(anonOral[q.id])).length;
            setOralProgress({ total: res.questions.length, reviewed });
          })
          .catch(() => undefined);
      }
    } else {
      setOralProgress({ total: 0, reviewed: 0 });
    }

    return () => {
      cancelled = true;
    };
  }, [user, activeTerm?.id, activeTerm?.kind]);

  const totalDue = decks.reduce((acc, d) => acc + (d.due_count || 0), 0);
  const totalUnverified = decks.reduce((acc, d) => acc + (d.unverified_count || 0), 0);

  const isStaj = activeTerm?.kind === 'staj';
  const topicPct =
    topicProgress.total > 0 ? Math.round((topicProgress.completed / topicProgress.total) * 100) : 0;
  const flashPct =
    flashProgress.total > 0 ? Math.round((flashProgress.reviewed / flashProgress.total) * 100) : 0;
  const oralPct =
    oralProgress.total > 0 ? Math.round((oralProgress.reviewed / oralProgress.total) * 100) : 0;

  const activePercentages: number[] = [];
  if (topicProgress.total > 0) activePercentages.push(topicPct);
  if (flashProgress.total > 0) activePercentages.push(flashPct);
  if (isStaj && oralProgress.total > 0) activePercentages.push(oralPct);
  const avgProgress =
    activePercentages.length > 0
      ? Math.round(activePercentages.reduce((sum, v) => sum + v, 0) / activePercentages.length)
      : 0;

  const effectiveExamStart = customExamDates?.start || officialExamStart;
  const effectiveExamEnd = customExamDates?.start ? customExamDates.end : officialExamEnd;

  const openExamEditor = () => {
    setDraftStart(effectiveExamStart || '');
    setDraftEnd(effectiveExamEnd || '');
    setExamMsg('');
    setEditingExam((v) => !v);
  };

  const saveExamDates = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTerm) return;
    setExamMsg('');
    const cleanEnd = draftEnd && draftStart && draftEnd >= draftStart ? draftEnd : '';

    if (canEditOfficial) {
      try {
        const res = await apiFetch<{ term: Term }>(`/api/curriculum/terms/${activeTerm.id}/exam-date`, {
          method: 'PATCH',
          body: JSON.stringify({ exam_start_date: draftStart, exam_end_date: cleanEnd }),
        });
        setOfficialExamStart(res.term.exam_start_date || '');
        setOfficialExamEnd(res.term.exam_end_date || '');
        if (customExamKey) localStorage.removeItem(customExamKey);
        setCustomExamDates(null);
        setEditingExam(false);
        setExamMsg('Sınav tarihi tüm dönem için güncellendi.');
      } catch (err) {
        setExamMsg(err instanceof Error ? err.message : 'Sınav tarihi kaydedilemedi.');
      }
      return;
    }

    if (customExamKey) {
      if (draftStart) {
        const nextCustom = { start: draftStart, end: cleanEnd };
        localStorage.setItem(customExamKey, JSON.stringify(nextCustom));
        setCustomExamDates(nextCustom);
      } else {
        localStorage.removeItem(customExamKey);
        setCustomExamDates(null);
      }
    }
    setEditingExam(false);
    setExamMsg('Kişisel sınav tarihin kaydedildi.');
  };

  const resetToOfficialDate = () => {
    if (customExamKey) localStorage.removeItem(customExamKey);
    setCustomExamDates(null);
    setEditingExam(false);
    setExamMsg('Dönemin ortak sınav tarihine dönüldü.');
  };

  // Kalan günlere otomatik çalışma planı oluştur
  const studyPlan = useMemo(() => {
    if (!effectiveExamStart) return null;
    const startObj = parseLocalDate(effectiveExamStart);
    if (!startObj) return null;
    const endObj = (effectiveExamEnd && parseLocalDate(effectiveExamEnd)) || startObj;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((startObj.getTime() - today.getTime()) / 86400000);
    const isExamOngoing = today >= startObj && today <= endObj;

    if (diffDays < 0 && !isExamOngoing) {
      return {
        status: 'past' as const,
        daysUntilExam: diffDays,
        studyDaysCount: 0,
        reserveDaysCount: 0,
        dailyTopicAvg: 0,
        dailyFlashQuota: 0,
        dailyOralQuota: 0,
        uncompletedCount: 0,
        days: [] as PlanDay[],
      };
    }

    const anonProg = getAnonTopicProgress();
    const uncompleted = syllabusTopics
      .filter((t) => (user ? t.progress_status !== 'completed' : anonProg[t.id] !== 'completed'))
      .sort(
        (a, b) =>
          a.week_number - b.week_number ||
          a.day_of_week - b.day_of_week ||
          a.schedule_order - b.schedule_order
      );

    const remainingFlash = Math.max(0, flashProgress.total - flashProgress.reviewed);
    const remainingOral = isStaj ? Math.max(0, oralProgress.total - oralProgress.reviewed) : 0;

    if (isExamOngoing || diffDays === 0) {
      const days: PlanDay[] = [
        {
          dayIndex: 0,
          dateStr: toYmd(today),
          label: 'Bugün — Sınav Günü',
          type: 'exam',
          topics: uncompleted.slice(0, 5),
          flashQuota: remainingFlash,
          oralQuota: remainingOral,
        },
      ];
      return {
        status: 'exam_today' as const,
        daysUntilExam: 0,
        studyDaysCount: 1,
        reserveDaysCount: 0,
        dailyTopicAvg: uncompleted.length,
        dailyFlashQuota: remainingFlash,
        dailyOralQuota: remainingOral,
        uncompletedCount: uncompleted.length,
        days,
      };
    }

    const wantedReserve = reservePref === 'auto' ? (diffDays >= 5 ? 2 : 0) : reservePref;
    const reserveDaysCount = Math.min(Math.max(0, diffDays - 1), wantedReserve);
    const studyDaysCount = Math.max(1, diffDays - reserveDaysCount);

    const dailyFlashQuota = remainingFlash > 0 ? Math.ceil(remainingFlash / studyDaysCount) : 0;
    const dailyOralQuota = remainingOral > 0 ? Math.ceil(remainingOral / studyDaysCount) : 0;

    // Bitmeyen konuları çalışma günlerine dengeli dağıt
    const buckets: TopicListItem[][] = Array.from({ length: studyDaysCount }, () => []);
    if (uncompleted.length > 0) {
      const base = Math.floor(uncompleted.length / studyDaysCount);
      const rem = uncompleted.length % studyDaysCount;
      let cursor = 0;
      for (let d = 0; d < studyDaysCount; d++) {
        const take = base + (d < rem ? 1 : 0);
        if (take > 0) {
          buckets[d] = uncompleted.slice(cursor, cursor + take);
          cursor += take;
        }
      }
    }

    const days: PlanDay[] = [];
    for (let i = 0; i < studyDaysCount; i++) {
      const dt = addDays(today, i);
      days.push({
        dayIndex: i,
        dateStr: toYmd(dt),
        label: formatDayShortTr(dt, i),
        type: 'study',
        topics: buckets[i],
        flashQuota: dailyFlashQuota,
        oralQuota: dailyOralQuota,
      });
    }

    for (let r = 0; r < reserveDaysCount; r++) {
      const idx = studyDaysCount + r;
      const dt = addDays(today, idx);
      days.push({
        dayIndex: idx,
        dateStr: toYmd(dt),
        label: `${formatDayShortTr(dt, idx)} · Genel Tekrar`,
        type: 'review',
        topics: [],
        flashQuota: Math.min(totalDue || dailyFlashQuota, remainingFlash || dailyFlashQuota),
        oralQuota: isStaj ? dailyOralQuota : 0,
      });
    }

    // Sınav günü(leri)
    const examLengthDays = Math.max(
      1,
      Math.round((endObj.getTime() - startObj.getTime()) / 86400000) + 1
    );
    for (let ex = 0; ex < Math.min(examLengthDays, 4); ex++) {
      const dt = addDays(startObj, ex);
      const dayIdx = diffDays + ex;
      days.push({
        dayIndex: dayIdx,
        dateStr: toYmd(dt),
        label: `${dt.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', weekday: 'short' })} · Sınav Günü`,
        type: 'exam',
        topics: [],
        flashQuota: 0,
        oralQuota: 0,
      });
    }

    return {
      status: 'upcoming' as const,
      daysUntilExam: diffDays,
      studyDaysCount,
      reserveDaysCount,
      dailyTopicAvg: Number((uncompleted.length / studyDaysCount).toFixed(1)),
      dailyFlashQuota,
      dailyOralQuota,
      uncompletedCount: uncompleted.length,
      days,
    };
  }, [
    effectiveExamStart,
    effectiveExamEnd,
    syllabusTopics,
    user,
    flashProgress,
    oralProgress,
    isStaj,
    reservePref,
    totalDue,
  ]);

  const todayPlan = studyPlan?.days[0] || null;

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
            {isStaj && (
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
          <div className="text-lg font-bold">{isStaj ? 'Staj Programı' : 'Ders Programı'}</div>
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

      {/* Sınav Tarihi ve Kalan Günlere Otomatik Çalışma Planı */}
      <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <Calendar className="h-5 w-5 text-clinic-amber" />
              Sınav Tarihi &amp; Otomatik Çalışma Planı
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-600 dark:text-stone-400">
              {effectiveExamStart ? (
                <>
                  <span className="font-semibold text-stone-900 dark:text-stone-100">
                    {formatDateRangeTr(effectiveExamStart, effectiveExamEnd)}
                  </span>
                  {studyPlan?.status === 'upcoming' && (
                    <span className="rounded-md bg-amber-100 px-2 py-0.5 font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                      {studyPlan.daysUntilExam === 1
                        ? 'Yarın Sınav!'
                        : `${studyPlan.daysUntilExam} gün kaldı`}
                    </span>
                  )}
                  {studyPlan?.status === 'exam_today' && (
                    <span className="rounded-md bg-rose-100 px-2 py-0.5 font-bold text-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                      Sınav Günü!
                    </span>
                  )}
                  {customExamDates?.start && (
                    <span className="rounded-md bg-sky-100 px-2 py-0.5 font-semibold text-sky-800 dark:bg-sky-950/60 dark:text-sky-200">
                      Kişisel Tarih
                    </span>
                  )}
                </>
              ) : (
                <span>Bu dönem/staj için henüz sınav tarihi eklenmemiş.</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {customExamDates?.start && (
              <button
                type="button"
                onClick={resetToOfficialDate}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Resmi Tarihe Dön
              </button>
            )}
            <button
              type="button"
              onClick={openExamEditor}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
            >
              <Edit3 className="h-3.5 w-3.5" />
              {effectiveExamStart ? 'Tarih Düzenle' : 'Sınav Tarihi Ekle'}
            </button>
          </div>
        </div>

        {examMsg && (
          <div className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-clinic-teal dark:bg-emerald-950/40">
            {examMsg}
          </div>
        )}

        {editingExam && (
          <form
            onSubmit={saveExamDates}
            className="grid grid-cols-1 gap-3 rounded-xl border border-stone-200 bg-stone-50 p-4 text-xs sm:grid-cols-3 dark:border-stone-700 dark:bg-stone-900/60"
          >
            <div>
              <label className="mb-1 block font-semibold text-stone-700 dark:text-stone-300">
                Başlangıç Tarihi
              </label>
              <input
                type="date"
                value={draftStart}
                onChange={(e) => setDraftStart(e.target.value)}
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 dark:border-stone-700 dark:bg-stone-950"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-stone-700 dark:text-stone-300">
                Bitiş Tarihi (İsteğe Bağlı)
              </label>
              <input
                type="date"
                min={draftStart || undefined}
                value={draftEnd}
                onChange={(e) => setDraftEnd(e.target.value)}
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 dark:border-stone-700 dark:bg-stone-950"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="rounded-lg bg-clinic-teal px-3.5 py-2 font-semibold text-white hover:bg-emerald-800"
              >
                {canEditOfficial ? 'Dönem Tarihi Kaydet' : 'Kişisel Tarih Kaydet'}
              </button>
              <button
                type="button"
                onClick={() => setEditingExam(false)}
                className="rounded-lg border border-stone-300 px-3 py-2 font-semibold dark:border-stone-700"
              >
                Vazgeç
              </button>
            </div>
          </form>
        )}

        {studyPlan && studyPlan.status === 'past' && (
          <p className="text-xs text-stone-500">
            Girilen sınav tarihi geçmiş görünüyor; yeni sınav dönemini planlamak için yukarıdan tarih güncelleyebilirsin.
          </p>
        )}

        {studyPlan && (studyPlan.status === 'upcoming' || studyPlan.status === 'exam_today') && (
          <div className="space-y-4">
            {/* Son Tekrar Rezervi ve Günlük Hedef Özet Şeridi */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-stone-600 dark:text-stone-400">
                Son Tekrar Günü Rezervi:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(['auto', 0, 1, 2] as const).map((opt) => (
                  <button
                    key={String(opt)}
                    type="button"
                    onClick={() => setReservePref(opt)}
                    className={`rounded-lg px-2.5 py-1 font-semibold ${
                      reservePref === opt
                        ? 'bg-clinic-teal text-white'
                        : 'border border-stone-200 text-stone-600 hover:bg-stone-50 dark:border-stone-700 dark:text-stone-300'
                    }`}
                  >
                    {opt === 'auto' ? 'Otomatik (2g)' : opt === 0 ? 'Yok (0g)' : `${opt} Gün Tekrar`}
                  </button>
                ))}
              </div>
            </div>

            <div className={`grid grid-cols-2 gap-2 text-xs ${isStaj ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
              <div className="rounded-xl bg-amber-50 px-3 py-2 dark:bg-amber-950/40">
                <div className="text-[11px] text-amber-700 dark:text-amber-300">Kalan Çalışma Günü</div>
                <div className="text-base font-extrabold text-amber-900 dark:text-amber-100">
                  {studyPlan.studyDaysCount} gün
                  {studyPlan.reserveDaysCount > 0 ? ` (+${studyPlan.reserveDaysCount} tekrar)` : ''}
                </div>
              </div>
              <div className="rounded-xl bg-sky-50 px-3 py-2 dark:bg-sky-950/40">
                <div className="text-[11px] text-sky-700 dark:text-sky-300">Günlük Konu Hedefi</div>
                <div className="text-base font-extrabold text-sky-900 dark:text-sky-100">
                  ~{studyPlan.dailyTopicAvg} konu ({studyPlan.uncompletedCount} kaldı)
                </div>
              </div>
              <div className="rounded-xl bg-emerald-50 px-3 py-2 dark:bg-emerald-950/40">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Günlük Flashcard</div>
                <div className="text-base font-extrabold text-emerald-900 dark:text-emerald-100">
                  {studyPlan.dailyFlashQuota} kart/gün
                </div>
              </div>
              {isStaj && (
                <div className="rounded-xl bg-stone-100 px-3 py-2 dark:bg-stone-800">
                  <div className="text-[11px] text-stone-600 dark:text-stone-400">Günlük Sözlü</div>
                  <div className="text-base font-extrabold text-stone-900 dark:text-stone-100">
                    {studyPlan.dailyOralQuota} soru/gün
                  </div>
                </div>
              )}
            </div>

            {/* Bugünün Otomatik Planı */}
            {todayPlan && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 text-xs dark:border-emerald-900 dark:bg-emerald-950/20">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-clinic-teal">
                    Bugünün Otomatik Planı ({todayPlan.dateStr})
                  </span>
                  <span className="text-[11px] font-semibold text-stone-600 dark:text-stone-300">
                    {todayPlan.flashQuota} flashcard
                    {isStaj ? ` · ${todayPlan.oralQuota} sözlü` : ''}
                  </span>
                </div>
                {todayPlan.topics.length === 0 ? (
                  <p className="text-stone-600 dark:text-stone-400">
                    {studyPlan.uncompletedCount === 0
                      ? 'Tüm konuları tamamladın! Bugün flashcard ve high-yield tekrarı yapabilirsin.'
                      : 'Bugün konu dağılımı boş; tekrar ve soru çözümüne odaklanabilirsin.'}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {todayPlan.topics.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onOpenTopic(t.id)}
                        className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-left font-semibold text-stone-800 hover:border-clinic-teal hover:text-clinic-teal dark:border-emerald-800 dark:bg-stone-900 dark:text-stone-100"
                      >
                        {t.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Tüm Günlük Plan Açılır Listesi */}
            {studyPlan.days.length > 1 && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowFullPlan((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-clinic-teal hover:underline"
                >
                  {showFullPlan ? (
                    <>
                      <ChevronUp className="h-4 w-4" />
                      Tüm Günlük Planı Gizle ({studyPlan.days.length} gün)
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-4 w-4" />
                      Tüm Günlük Planı Gör ({studyPlan.days.length} gün)
                    </>
                  )}
                </button>

                {showFullPlan && (
                  <div className="mt-3 max-h-96 space-y-2 overflow-y-auto pr-1 text-xs">
                    {studyPlan.days.map((day) => (
                      <div
                        key={day.dateStr}
                        className={`rounded-xl border p-3 ${
                          day.type === 'exam'
                            ? 'border-rose-200 bg-rose-50/60 dark:border-rose-900 dark:bg-rose-950/20'
                            : day.type === 'review'
                              ? 'border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20'
                              : 'border-stone-200 bg-stone-50/60 dark:border-stone-800 dark:bg-stone-900/40'
                        }`}
                      >
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-stone-900 dark:text-stone-100">
                            {day.label} <span className="font-normal text-stone-500">({day.dateStr})</span>
                          </span>
                          {day.type !== 'exam' && (
                            <span className="text-[11px] text-stone-500">
                              {day.flashQuota} flashcard{isStaj ? ` · ${day.oralQuota} sözlü` : ''}
                            </span>
                          )}
                        </div>
                        {day.type === 'study' && day.topics.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {day.topics.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => onOpenTopic(t.id)}
                                className="rounded-md border border-stone-200 bg-white px-2 py-0.5 font-medium text-stone-800 hover:border-clinic-teal hover:text-clinic-teal dark:border-stone-700 dark:bg-stone-950 dark:text-stone-200"
                              >
                                {t.title}
                              </button>
                            ))}
                          </div>
                        )}
                        {day.type === 'study' && day.topics.length === 0 && (
                          <span className="text-stone-500">Konu tekrarı &amp; soru çözümü</span>
                        )}
                        {day.type === 'review' && (
                          <span className="text-amber-800 dark:text-amber-300">
                            High-Yield &amp; Süper Özet Genel Tekrarı
                          </span>
                        )}
                        {day.type === 'exam' && (
                          <span className="font-semibold text-rose-700 dark:text-rose-300">
                            Sınav Günü — Başarılar!
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Ortalama Staj / Dönem İlerlemesi ve Bitirme Sayıları */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <BarChart3 className="h-5 w-5 text-clinic-teal" />
            {isStaj ? 'Ortalama Staj İlerlemesi' : 'Ortalama Dönem İlerlemesi'}
          </h2>
          <span className="text-lg font-extrabold text-clinic-teal">%{avgProgress}</span>
        </div>

        <div className="mb-4 h-3 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
          <div
            className="h-full rounded-full bg-clinic-teal transition-all"
            style={{ width: `${avgProgress}%` }}
          />
        </div>

        <div className={`grid grid-cols-1 gap-3 ${isStaj ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
          <button
            type="button"
            onClick={() => onNavigate('flashcards')}
            className="flex flex-col rounded-xl border border-stone-200 p-4 text-left transition hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-700 dark:hover:bg-stone-800/60"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-stone-500">
              <span>Flashcard İlerlemesi</span>
              <span className="font-bold text-clinic-amber">%{flashPct}</span>
            </div>
            <div className="mt-1 text-xl font-extrabold text-stone-900 dark:text-stone-100">
              {flashProgress.reviewed} / {flashProgress.total}
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
              <div
                className="h-full rounded-full bg-clinic-amber transition-all"
                style={{ width: `${flashPct}%` }}
              />
            </div>
          </button>

          {isStaj && (
            <button
              type="button"
              onClick={() => onNavigate('oral')}
              className="flex flex-col rounded-xl border border-stone-200 p-4 text-left transition hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-700 dark:hover:bg-stone-800/60"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-stone-500">
                <span>Sözlü Soruları</span>
                <span className="font-bold text-clinic-teal">%{oralPct}</span>
              </div>
              <div className="mt-1 text-xl font-extrabold text-stone-900 dark:text-stone-100">
                {oralProgress.reviewed} / {oralProgress.total}
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
                <div
                  className="h-full rounded-full bg-clinic-teal transition-all"
                  style={{ width: `${oralPct}%` }}
                />
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={() => onNavigate('syllabus')}
            className="flex flex-col rounded-xl border border-stone-200 p-4 text-left transition hover:border-clinic-teal hover:bg-stone-50 dark:border-stone-700 dark:hover:bg-stone-800/60"
          >
            <div className="flex items-center justify-between text-xs font-semibold text-stone-500">
              <span>Okunan Konular</span>
              <span className="font-bold text-sky-600">%{topicPct}</span>
            </div>
            <div className="mt-1 text-xl font-extrabold text-stone-900 dark:text-stone-100">
              {topicProgress.completed} / {topicProgress.total}
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
              <div
                className="h-full rounded-full bg-sky-600 transition-all"
                style={{ width: `${topicPct}%` }}
              />
            </div>
          </button>
        </div>
      </section>
    </div>
  );
};
