import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  BookmarkCheck,
  BookOpen,
  BrainCircuit,
  Calendar,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Download,
  Edit3,
  FileJson,
  Flame,
  ListMusic,
  Mic,
  RotateCcw,
  Sparkles,
  Star,
  Trophy,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { BackupExportModal } from '../components/BackupExportModal';
import { MistakeNotebookModal } from '../components/MistakeNotebookModal';
import { MockExamModal } from '../components/MockExamModal';
import { StudyPlaylistsModal } from '../components/StudyPlaylistsModal';
import {
  canUserModerateTerm,
  getAnonActivityMap,
  getAnonBookmarks,
  getAnonMistakes,
  getAnonOralSm2Map,
  getAnonSm2Map,
  getAnonTopicProgress,
  getLastStudiedTopic,
  getOfflinePack,
  pullAllReadingProgressFromServer,
  saveOfflinePack,
  type LastStudiedTopic,
  type OfflinePack,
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

interface LeaderboardEntry {
  id: number;
  username: string;
  extra_notes_count: number;
  upvotes_received: number;
  shared_notes_count: number;
  approved_proposals_count: number;
  verified_cards_count: number;
  harvest_questions_count: number;
  total_score: number;
}

const DAILY_QUOTES = [
  'Bugün okuduğun tek bir sayfa yarın bir hastada hayat kurtarabilir.',
  'Az ama düzenli tekrar, son gece sabahlamaktan her zaman üstündür.',
  'Zor görünen konular ilk tekrarın ardından yerli yerine oturur.',
  'Kendinle yarış; dünkü halinden bir adım önde olman yeter.',
  'Bilgi paylaştıkça çoğalır; bir arkadaşının eksiğini kapatmak sana da kazandırır.',
  'Klinik akıl yürütme küçük ayrıntıları fark etmekle başlar.',
  'Bugün çözdüğün beş kart, sınav anında altın değerinde olabilir.',
  'Büyük hedefler küçük ama aksatılmayan günlük adımlarla aşılır.',
  'Hata yaptığın soru, sınavda doğru yapacağın sorudur.',
  'Bir konuyu başkasına anlatabilecek kadar sadeleştirdiğinde gerçekten öğrenmişsindir.',
  'İyi bir hekim önce meraklı bir öğrencidir.',
  'Zaman daraldığında panik yerine plan yapmak kazanır.',
  'Her yeni gün temiz bir başlangıç ve taze bir odak şansıdır.',
  'Öğrendiğin her semptomun arkasında gerçek bir insan hikayesi vardır.',
  'Dostlukla paylaşılan notlar uzun nöbetleri ve zor sınavları hafifletir.',
  'İstikrarlı bir tempo, kısa süreli sprintlerden çok daha uzağa taşır.',
];

function getDailyQuote(now = new Date()): string {
  if (now.getDay() === 1) {
    return 'Umudun tatlı mavisi heryerde.';
  }
  const startOfYear = new Date(now.getFullYear(), 0, 0);
  const dayOfYear = Math.floor((now.getTime() - startOfYear.getTime()) / 86400000);
  return DAILY_QUOTES[Math.abs(dayOfYear) % DAILY_QUOTES.length];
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
  const [leaders, setLeaders] = useState<LeaderboardEntry[]>([]);

  // 60 Günlük Çalışma Serisi & Isı Haritası
  const [activity, setActivity] = useState<{
    days: Array<{ date: string; total_actions: number; study_minutes: number }>;
    streak_days: number;
    total_reviews_60d: number;
    total_minutes_60d: number;
  }>({ days: [], streak_days: 0, total_reviews_60d: 0, total_minutes_60d: 0 });

  // Çevrimdışı Paket, Deneme Sınavı & Favorilerim
  const [offlinePackInfo, setOfflinePackInfo] = useState<{ count: number; generatedAt: string } | null>(null);
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [mockExamOpen, setMockExamOpen] = useState(false);
  const [favModalOpen, setFavModalOpen] = useState(false);
  const [mistakesOpen, setMistakesOpen] = useState(false);
  const [mistakeCount, setMistakeCount] = useState(0);
  const [playlistsOpen, setPlaylistsOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [lastStudied, setLastStudied] = useState<LastStudiedTopic | null>(() =>
    getLastStudiedTopic()
  );
  const [favorites, setFavorites] = useState<{
    topics: Array<{ id: number; title: string; course_name?: string }>;
    flashcards: Array<{ id: number; front: string; back: string; topic_id: number | null; deck_name?: string }>;
    oral: Array<{ id: number; prompt: string; course_name?: string | null }>;
  }>({ topics: [], flashcards: [], oral: [] });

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

    apiFetch<{ leaders: LeaderboardEntry[] }>('/api/notes/leaderboard')
      .then((d) => {
        if (!cancelled) setLeaders(d.leaders);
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

  const loadActivityData = () => {
    if (user) {
      apiFetch<{
        days: Array<{ date: string; total_actions: number; study_minutes: number }>;
        streak_days: number;
        total_reviews_60d: number;
        total_minutes_60d: number;
      }>('/api/notes/activity')
        .then((res) => setActivity(res))
        .catch(() => undefined);
      return;
    }
    const map = getAnonActivityMap();
    const now = new Date();
    const days: Array<{ date: string; total_actions: number; study_minutes: number }> = [];
    let totalRev = 0;
    let totalMins = 0;
    for (let offset = -59; offset <= 0; offset++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const key = `${y}-${m}-${day}`;
      const r = map[key];
      const acts = (r?.cards_reviewed || 0) + (r?.oral_reviewed || 0);
      const mins = r?.study_minutes || 0;
      totalRev += acts;
      totalMins += mins;
      days.push({ date: key, total_actions: acts, study_minutes: mins });
    }
    const isAct = (item: { total_actions: number; study_minutes: number }) =>
      item.total_actions > 0 || item.study_minutes > 0;
    let streak = 0;
    let idx = days.length - 1;
    if (!isAct(days[idx]) && idx > 0) idx -= 1;
    while (idx >= 0 && isAct(days[idx])) {
      streak += 1;
      idx -= 1;
    }
    setActivity({
      days,
      streak_days: streak,
      total_reviews_60d: totalRev,
      total_minutes_60d: totalMins,
    });
  };

  useEffect(() => {
    loadActivityData();
    const onChanged = () => loadActivityData();
    window.addEventListener('gelengi:activity-changed', onChanged);
    return () => window.removeEventListener('gelengi:activity-changed', onChanged);
  }, [user?.id]);

  useEffect(() => {
    const refreshLastStudied = () => setLastStudied(getLastStudiedTopic());
    refreshLastStudied();
    if (user?.id) {
      pullAllReadingProgressFromServer().catch(() => undefined);
    }
    const onFocus = () => {
      if (user?.id) {
        pullAllReadingProgressFromServer().catch(() => undefined);
      }
      refreshLastStudied();
    };
    window.addEventListener('gelengi:topic-updated', refreshLastStudied);
    window.addEventListener('gelengi:reading-progress-synced', refreshLastStudied);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('gelengi:topic-updated', refreshLastStudied);
      window.removeEventListener('gelengi:reading-progress-synced', refreshLastStudied);
      window.removeEventListener('focus', onFocus);
    };
  }, [activeTerm?.id, user?.id]);

  useEffect(() => {
    if (user) {
      apiFetch<{ unresolved_count: number }>('/api/notes/mistakes')
        .then((res) => setMistakeCount(res.unresolved_count || 0))
        .catch(() => undefined);
    } else {
      setMistakeCount(getAnonMistakes().filter((m) => m.resolved === 0).length);
    }
  }, [user?.id, mockExamOpen]);

  useEffect(() => {
    if (!activeTerm) {
      setOfflinePackInfo(null);
      return;
    }
    const cached = getOfflinePack(activeTerm.id);
    if (cached) {
      setOfflinePackInfo({ count: cached.topics.length, generatedAt: cached.generated_at });
    } else {
      setOfflinePackInfo(null);
    }
  }, [activeTerm?.id]);

  const downloadOfflinePack = async () => {
    if (!activeTerm) return;
    setOfflineBusy(true);
    try {
      const pack = await apiFetch<OfflinePack>(`/api/curriculum/terms/${activeTerm.id}/offline-pack`);
      saveOfflinePack(activeTerm.id, pack);
      setOfflinePackInfo({ count: pack.topics.length, generatedAt: pack.generated_at });
    } finally {
      setOfflineBusy(false);
    }
  };

  const openFavoritesModal = () => {
    setFavModalOpen(true);
    if (user) {
      apiFetch<{
        topics: Array<{ id: number; title: string; course_name?: string }>;
        flashcards: Array<{ id: number; front: string; back: string; topic_id: number | null; deck_name?: string }>;
        oral: Array<{ id: number; prompt: string; course_name?: string | null }>;
      }>('/api/notes/bookmarks')
        .then((res) =>
          setFavorites({
            topics: res.topics,
            flashcards: res.flashcards,
            oral: res.oral,
          })
        )
        .catch(() => undefined);
    } else {
      const bm = getAnonBookmarks();
      const matchedTopics = syllabusTopics.filter((t) => bm.topic.includes(t.id));
      setFavorites({
        topics: matchedTopics.map((t) => ({ id: t.id, title: t.title })),
        flashcards: bm.flashcard.map((id) => ({
          id,
          front: `Yıldızlı Flashcard #${id}`,
          back: 'İncelemek için Flashcard sekmesini açabilirsin.',
          topic_id: null,
        })),
        oral: bm.oral.map((id) => ({
          id,
          prompt: `Yıldızlı Sözlü Sorusu #${id}`,
        })),
      });
    }
  };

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
  const dailyQuote = useMemo(() => getDailyQuote(), []);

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
            <p className="mt-2 text-xs italic text-clinic-teal dark:text-emerald-300">
              &ldquo;{dailyQuote}&rdquo;
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {lastStudied && (
              <button
                type="button"
                onClick={() => onOpenTopic(lastStudied.topicId)}
                title={`${lastStudied.topicTitle} konusuna kaldığın yerden dön`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-clinic-teal transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
              >
                <BookmarkCheck className="h-4 w-4 shrink-0" />
                <span className="truncate max-w-[200px] sm:max-w-[260px]">
                  Kaldığın Yer: {lastStudied.topicTitle}
                </span>
                {(lastStudied.rsvpPct || lastStudied.scrollPct || lastStudied.ttsPct) && (
                  <span className="shrink-0 rounded-md bg-white/80 px-1.5 py-0.5 text-[11px] font-bold text-clinic-teal dark:bg-stone-900 dark:text-emerald-300">
                    %{lastStudied.rsvpPct || lastStudied.scrollPct || lastStudied.ttsPct}
                  </span>
                )}
              </button>
            )}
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
            <button
              type="button"
              onClick={openFavoritesModal}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
            >
              <Star className="h-3.5 w-3.5 text-amber-500" />
              Favorilerim
            </button>
            <button
              type="button"
              onClick={() => setMockExamOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
            >
              <Award className="h-3.5 w-3.5 text-clinic-amber" />
              Süreli Deneme
            </button>
            <button
              type="button"
              onClick={() => setMistakesOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
              Hata Defteri
              {mistakeCount > 0 && (
                <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {mistakeCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setPlaylistsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
            >
              <ListMusic className="h-3.5 w-3.5 text-clinic-teal" />
              Çalışma Listeleri
            </button>
            <button
              type="button"
              onClick={() => setBackupOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
            >
              <FileJson className="h-3.5 w-3.5 text-clinic-teal" />
              Yedekle / .MD
            </button>
            {activeTerm && (
              <button
                type="button"
                disabled={offlineBusy}
                onClick={downloadOfflinePack}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:border-clinic-teal disabled:opacity-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                title="Bu dönemin tüm konu ve sözlü özetlerini çevrimdışı okumak için cihaza indir"
              >
                <Download className="h-3.5 w-3.5 text-clinic-teal" />
                {offlineBusy
                  ? 'İndiriliyor...'
                  : offlinePackInfo
                    ? `Çevrimdışı Hazır (${offlinePackInfo.count} konu)`
                    : 'Çevrimdışı Paket'}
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

      {/* Çalışma Serisi ve 60 Günlük Isı Haritası */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <Flame className="h-5 w-5 text-clinic-amber" />
            Çalışma Serisi &amp; 60 Günlük Isı Haritası
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-lg bg-amber-100 px-2.5 py-1 font-extrabold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
              {activity.streak_days} gün seri
            </span>
            <span className="text-[11px] text-stone-500">
              60 günde <strong>{activity.total_reviews_60d}</strong> tekrar ·{' '}
              <strong>{activity.total_minutes_60d}</strong> dk odak
            </span>
          </div>
        </div>

        <div className="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1 sm:grid-cols-[repeat(20,minmax(0,1fr))] md:grid-cols-[repeat(30,minmax(0,1fr))]">
          {activity.days.map((d) => {
            const score = d.total_actions + (d.study_minutes > 0 ? Math.ceil(d.study_minutes / 10) : 0);
            const cellColor =
              score === 0
                ? 'bg-stone-100 dark:bg-stone-800'
                : score <= 4
                  ? 'bg-emerald-200 dark:bg-emerald-900'
                  : score <= 14
                    ? 'bg-emerald-400 dark:bg-emerald-700'
                    : 'bg-clinic-teal dark:bg-emerald-500';
            return (
              <div
                key={d.date}
                title={`${d.date}: ${d.total_actions} tekrar, ${d.study_minutes} dk`}
                className={`h-3.5 w-full rounded-xs ${cellColor}`}
              />
            );
          })}
        </div>
      </section>

      {/* Katkı Liderlik Tablosu */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <Trophy className="h-5 w-5 text-clinic-amber" />
            Katkı Liderlik Tablosu
          </h2>
          <span className="text-[11px] text-stone-500">
            Onaylı özet (+15), çizimli paylaşım (+10), ek not (+5), soru (+4), kart kontrol (+3)
          </span>
        </div>

        {leaders.length === 0 ? (
          <p className="text-xs text-stone-500">
            Henüz kayıtlı kullanıcı katkısı yok. Not paylaşarak veya soru ekleyerek ilk sıraya yerleşebilirsin!
          </p>
        ) : (
          <div className="space-y-2">
            {leaders.map((entry, idx) => {
              const rankBadge =
                idx === 0
                  ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200'
                  : idx === 1
                    ? 'bg-stone-200 text-stone-800 dark:bg-stone-700 dark:text-stone-100'
                    : idx === 2
                      ? 'bg-orange-100 text-orange-900 dark:bg-orange-950/60 dark:text-orange-200'
                      : 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300';
              return (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 px-3.5 py-2.5 text-xs dark:border-stone-800"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold ${rankBadge}`}
                    >
                      {idx + 1}
                    </span>
                    <span className="font-bold text-stone-900 dark:text-stone-100">
                      @{entry.username}
                    </span>
                    <span className="text-[11px] text-stone-500">
                      {[
                        entry.extra_notes_count > 0 && `${entry.extra_notes_count} ek not`,
                        entry.shared_notes_count > 0 && `${entry.shared_notes_count} çizimli not`,
                        entry.approved_proposals_count > 0 &&
                          `${entry.approved_proposals_count} onaylı öneri`,
                        entry.verified_cards_count > 0 && `${entry.verified_cards_count} kontrol`,
                        entry.harvest_questions_count > 0 && `${entry.harvest_questions_count} soru`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  <span className="rounded-lg bg-emerald-50 px-2.5 py-1 font-extrabold text-clinic-teal dark:bg-emerald-950/50 dark:text-emerald-300">
                    {entry.total_score} puan
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <MockExamModal
        open={mockExamOpen}
        onClose={() => setMockExamOpen(false)}
        user={user}
        activeTerm={activeTerm}
        onOpenTopic={onOpenTopic}
      />

      <MistakeNotebookModal
        open={mistakesOpen}
        onClose={() => setMistakesOpen(false)}
        user={user}
        onOpenTopic={onOpenTopic}
        onUnresolvedCountChanged={setMistakeCount}
      />

      <StudyPlaylistsModal
        open={playlistsOpen}
        onClose={() => setPlaylistsOpen(false)}
        user={user}
        onOpenTopic={onOpenTopic}
      />

      <BackupExportModal
        open={backupOpen}
        onClose={() => setBackupOpen(false)}
        user={user}
      />

      {favModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/55 p-4">
          <div className="my-4 w-full max-w-xl rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl dark:border-stone-700 dark:bg-clinic-darkSurface">
            <div className="mb-4 flex items-center justify-between border-b border-stone-200 pb-3 dark:border-stone-800">
              <h2 className="flex items-center gap-2 text-base font-bold">
                <Star className="h-4 w-4 text-amber-500" fill="currentColor" />
                Favorilerim (Yıldızlı Konular, Kartlar &amp; Sözlüler)
              </h2>
              <button
                type="button"
                onClick={() => setFavModalOpen(false)}
                className="rounded-lg p-1 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1 text-xs">
              {favorites.topics.length === 0 &&
              favorites.flashcards.length === 0 &&
              favorites.oral.length === 0 ? (
                <p className="py-6 text-center text-stone-500">
                  Henüz yıldızladığın bir konu, flashcard veya sözlü sorusu yok. İlgili kartların üzerindeki ⭐ ikonuna basarak ekleyebilirsin.
                </p>
              ) : (
                <>
                  {favorites.topics.length > 0 && (
                    <div>
                      <h3 className="mb-1.5 font-bold text-clinic-teal">Konular ({favorites.topics.length})</h3>
                      <div className="space-y-1.5">
                        {favorites.topics.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              onOpenTopic(t.id);
                              setFavModalOpen(false);
                            }}
                            className="flex w-full items-center justify-between rounded-xl border border-stone-200 px-3 py-2 text-left font-semibold hover:border-clinic-teal dark:border-stone-800"
                          >
                            <span>{t.title}</span>
                            {t.course_name && <span className="text-[11px] text-stone-500">{t.course_name}</span>}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {favorites.flashcards.length > 0 && (
                    <div>
                      <h3 className="mb-1.5 font-bold text-clinic-amber">
                        Flashcardlar ({favorites.flashcards.length})
                      </h3>
                      <div className="space-y-1.5">
                        {favorites.flashcards.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => {
                              if (f.topic_id) onOpenTopic(f.topic_id);
                              else onNavigate('flashcards');
                              setFavModalOpen(false);
                            }}
                            className="block w-full rounded-xl border border-stone-200 px-3 py-2 text-left hover:border-clinic-teal dark:border-stone-800"
                          >
                            <div className="font-semibold">{f.front}</div>
                            <div className="mt-0.5 text-emerald-700 dark:text-emerald-300">{f.back}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {favorites.oral.length > 0 && (
                    <div>
                      <h3 className="mb-1.5 font-bold text-sky-600">
                        Sözlü Soruları ({favorites.oral.length})
                      </h3>
                      <div className="space-y-1.5">
                        {favorites.oral.map((o) => (
                          <button
                            key={o.id}
                            type="button"
                            onClick={() => {
                              onNavigate('oral');
                              setFavModalOpen(false);
                            }}
                            className="block w-full rounded-xl border border-stone-200 px-3 py-2 text-left font-semibold hover:border-clinic-teal dark:border-stone-800"
                          >
                            {o.prompt}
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
      )}
    </div>
  );
};
