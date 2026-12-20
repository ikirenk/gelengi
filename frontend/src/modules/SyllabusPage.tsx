import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Bell,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  Flame,
  Plus,
  QrCode,
  Search,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { CsvImportPanel } from '../components/CsvImportPanel';
import {
  canUserModerateTerm,
  getAnonTopicProgress,
  getLastStudiedTopic,
  getQrReminderPrefs,
  saveQrReminderPrefs,
  setAnonTopicProgress,
  type LastStudiedTopic,
} from '../storage';
import type { Course, Term, TopicListItem, TopicStatus, User } from '../types';

interface Props {
  user: User | null;
  activeTerm: Term | null;
  onOpenTopic: (topicId: number) => void;
}

const DAY_NAMES: Record<number, string> = {
  1: 'Pazartesi',
  2: 'Salı',
  3: 'Çarşamba',
  4: 'Perşembe',
  5: 'Cuma',
  6: 'Cumartesi',
  7: 'Pazar',
};

const STATUS_LABELS: Record<TopicStatus, string> = {
  not_started: 'Başlanmadı',
  studying: 'Çalışılıyor',
  needs_review: 'Tekrar Gerekli',
  completed: 'Notunu Okudum',
};

const STATUS_STYLE: Record<TopicStatus, string> = {
  not_started: 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300',
  studying: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  needs_review: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
};

export const SyllabusPage: React.FC<Props> = ({ user, activeTerm, onOpenTopic }) => {
  const [courses, setCourses] = useState<Course[]>([]);
  const [topics, setTopics] = useState<TopicListItem[]>([]);
  const [anonProgress, setAnonProgress] = useState<Record<number, TopicStatus>>(() => getAnonTopicProgress());
  const [lastStudied, setLastStudied] = useState<LastStudiedTopic | null>(() => getLastStudiedTopic());
  const [courseFilter, setCourseFilter] = useState<number | 'all'>('all');
  const [qrPrefs, setQrPrefs] = useState(() => getQrReminderPrefs());
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  );
  const [notifFeedback, setNotifFeedback] = useState('');

  // Moderatör / Admin Ders Programı Değişiklik Menüsü
  const [scheduleTopic, setScheduleTopic] = useState<TopicListItem | null>(null);
  const [schedTab, setSchedTab] = useState<'edit' | 'swap' | 'add'>('edit');
  const [schedModalOpen, setSchedModalOpen] = useState(false);
  const [schedTitle, setSchedTitle] = useState('');
  const [schedCourseId, setSchedCourseId] = useState<number | 'new'>('new');
  const [schedNewCourseName, setSchedNewCourseName] = useState('');
  const [schedWeek, setSchedWeek] = useState(1);
  const [schedDay, setSchedDay] = useState(1);
  const [schedDate, setSchedDate] = useState('');
  const [schedStart, setSchedStart] = useState('');
  const [schedEnd, setSchedEnd] = useState('');
  const [schedHours, setSchedHours] = useState(1);
  const [schedQr, setSchedQr] = useState(true);
  const [swapTargetId, setSwapTargetId] = useState<number | ''>('');
  const [schedBusy, setSchedBusy] = useState(false);
  const [schedMsg, setSchedMsg] = useState('');

  const loadSyllabus = async (q = searchQuery) => {
    if (!activeTerm) return;
    const qs = q.trim() ? `?search=${encodeURIComponent(q.trim())}` : '';
    const d = await apiFetch<{ courses: Course[]; topics: TopicListItem[] }>(
      `/api/curriculum/terms/${activeTerm.id}/syllabus${qs}`
    );
    setCourses(d.courses);
    setTopics(d.topics);
  };

  useEffect(() => {
    setCourseFilter('all');
  }, [activeTerm?.id]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadSyllabus(searchQuery).catch(() => undefined);
    }, 200);
    return () => clearTimeout(timer);
  }, [activeTerm?.id, user, searchQuery]);

  useEffect(() => {
    const onTopicUpdated = () => {
      setAnonProgress(getAnonTopicProgress());
      loadSyllabus(searchQuery).catch(() => undefined);
    };
    window.addEventListener('gelengi:topic-updated', onTopicUpdated);
    return () => window.removeEventListener('gelengi:topic-updated', onTopicUpdated);
  }, [activeTerm?.id, user, searchQuery]);

  useEffect(() => {
    const refreshLastStudied = () => setLastStudied(getLastStudiedTopic());
    refreshLastStudied();
    window.addEventListener('gelengi:reading-progress-synced', refreshLastStudied);
    window.addEventListener('gelengi:topic-updated', refreshLastStudied);
    return () => {
      window.removeEventListener('gelengi:reading-progress-synced', refreshLastStudied);
      window.removeEventListener('gelengi:topic-updated', refreshLastStudied);
    };
  }, [activeTerm?.id, user?.id]);

  const effectiveTopics = useMemo(() => {
    const statusRank: Record<TopicStatus, number> = {
      not_started: 0,
      studying: 1,
      needs_review: 2,
      completed: 3,
    };
    return topics
      .filter((t) => courseFilter === 'all' || t.course_id === courseFilter)
      .map((t) => {
        if (user) {
          return { ...t, effectiveStatus: t.progress_status };
        }
        const ids = t.sibling_topic_ids?.length ? t.sibling_topic_ids : [t.id];
        let best: TopicStatus = anonProgress[t.id] || 'not_started';
        for (const sid of ids) {
          const st = anonProgress[sid] || 'not_started';
          if (statusRank[st] > statusRank[best]) best = st;
        }
        return { ...t, effectiveStatus: best };
      });
  }, [topics, courseFilter, user, anonProgress]);

  const courseMap = useMemo(() => {
    const map = new Map<number, Course>();
    courses.forEach((c) => map.set(c.id, c));
    return map;
  }, [courses]);

  const weeks = useMemo(() => {
    const grouped = new Map<number, typeof effectiveTopics>();
    for (const t of effectiveTopics) {
      const list = grouped.get(t.week_number) || [];
      list.push(t);
      grouped.set(t.week_number, list);
    }
    return Array.from(grouped.entries()).sort((a, b) => a[0] - b[0]);
  }, [effectiveTopics]);

  const slotKeyOf = (t: {
    lesson_date?: string;
    week_number: number;
    day_of_week: number;
    start_time?: string;
  }) => {
    if (!t.start_time) return '';
    return `${t.lesson_date || `w${t.week_number}-d${t.day_of_week}`}|${t.start_time}`;
  };

  const slotCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of topics) {
      const key = slotKeyOf(t);
      if (!key) continue;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [topics]);

  const conflictingTopics = useMemo(() => {
    if (!schedModalOpen || !schedStart.trim()) return [];
    const targetSlot = `${schedDate || `w${schedWeek}-d${schedDay}`}|${schedStart.trim()}`;
    return topics.filter((t) => {
      if (schedTab === 'edit' && scheduleTopic && t.id === scheduleTopic.id) return false;
      return slotKeyOf(t) === targetSlot;
    });
  }, [schedModalOpen, schedTab, scheduleTopic, schedDate, schedWeek, schedDay, schedStart, topics]);

  const completedCount = effectiveTopics.filter((t) => t.effectiveStatus === 'completed').length;
  const pct = effectiveTopics.length > 0 ? Math.round((completedCount / effectiveTopics.length) * 100) : 0;
  const canImport = activeTerm ? canUserModerateTerm(user, activeTerm.id) : false;

  const openScheduleModal = (topic: TopicListItem | null, initialTab: 'edit' | 'swap' | 'add') => {
    setSchedMsg('');
    setScheduleTopic(topic);
    setSchedTab(initialTab);
    if (topic && initialTab === 'edit') {
      setSchedTitle(topic.title);
      setSchedCourseId(topic.course_id);
      setSchedNewCourseName('');
      setSchedWeek(topic.week_number);
      setSchedDay(topic.day_of_week);
      setSchedDate(topic.lesson_date || '');
      setSchedStart(topic.start_time || '');
      setSchedEnd(topic.end_time || '');
      setSchedHours(topic.lecture_hours || 1);
      setSchedQr(topic.requires_qr !== 0);
    } else if (topic) {
      setSchedTitle('');
      setSchedCourseId(courses[0]?.id ?? 'new');
      setSchedNewCourseName('');
      setSchedWeek(topic.week_number);
      setSchedDay(topic.day_of_week);
      setSchedDate(topic.lesson_date || '');
      setSchedStart(topic.start_time || '');
      setSchedEnd(topic.end_time || '');
      setSchedHours(topic.lecture_hours || 1);
      setSchedQr(true);
    } else {
      setSchedTitle('');
      setSchedCourseId(courses[0]?.id ?? 'new');
      setSchedNewCourseName('');
      setSchedWeek(1);
      setSchedDay(1);
      setSchedDate('');
      setSchedStart('09:00');
      setSchedEnd('09:50');
      setSchedHours(1);
      setSchedQr(true);
    }
    const firstOther = topic ? topics.find((x) => x.id !== topic.id) : undefined;
    setSwapTargetId(firstOther ? firstOther.id : '');
    setSchedModalOpen(true);
  };

  const handleDateChange = (val: string) => {
    setSchedDate(val);
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      const d = new Date(`${val}T12:00:00Z`);
      if (!Number.isNaN(d.getTime())) {
        const js = d.getUTCDay();
        setSchedDay(js === 0 ? 7 : js);
      }
    }
  };

  const submitScheduleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleTopic) return;
    setSchedBusy(true);
    setSchedMsg('');
    try {
      await apiFetch(`/api/curriculum/topics/${scheduleTopic.id}/schedule`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: schedTitle.trim(),
          course_id: typeof schedCourseId === 'number' ? schedCourseId : undefined,
          week_number: schedWeek,
          day_of_week: schedDay,
          lesson_date: schedDate.trim(),
          start_time: schedStart.trim(),
          end_time: schedEnd.trim(),
          lecture_hours: schedHours,
          requires_qr: schedQr,
        }),
      });
      await loadSyllabus();
      window.dispatchEvent(new Event('gelengi:syllabus-updated'));
      setSchedModalOpen(false);
    } catch (err) {
      setSchedMsg(err instanceof Error ? err.message : 'Güncellenemedi.');
    } finally {
      setSchedBusy(false);
    }
  };

  const submitScheduleSwap = async (targetId: number) => {
    if (!scheduleTopic || !targetId) return;
    setSchedBusy(true);
    setSchedMsg('');
    try {
      await apiFetch('/api/curriculum/topics/swap-schedule', {
        method: 'POST',
        body: JSON.stringify({ topic_a_id: scheduleTopic.id, topic_b_id: targetId }),
      });
      await loadSyllabus();
      window.dispatchEvent(new Event('gelengi:syllabus-updated'));
      setSchedModalOpen(false);
    } catch (err) {
      setSchedMsg(err instanceof Error ? err.message : 'Saatler takas edilemedi.');
    } finally {
      setSchedBusy(false);
    }
  };

  const submitAddLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTerm || schedTitle.trim().length < 2) return;
    setSchedBusy(true);
    setSchedMsg('');
    try {
      await apiFetch(`/api/curriculum/terms/${activeTerm.id}/topics`, {
        method: 'POST',
        body: JSON.stringify({
          course_id: typeof schedCourseId === 'number' ? schedCourseId : undefined,
          course_name: schedCourseId === 'new' ? schedNewCourseName.trim() || 'Genel' : undefined,
          title: schedTitle.trim(),
          week_number: schedWeek,
          day_of_week: schedDay,
          lesson_date: schedDate.trim(),
          start_time: schedStart.trim(),
          end_time: schedEnd.trim(),
          lecture_hours: schedHours,
          requires_qr: schedQr,
        }),
      });
      await loadSyllabus();
      window.dispatchEvent(new Event('gelengi:syllabus-updated'));
      setSchedModalOpen(false);
    } catch (err) {
      setSchedMsg(err instanceof Error ? err.message : 'Ders eklenemedi.');
    } finally {
      setSchedBusy(false);
    }
  };

  const updateStatus = async (topicId: number, status: TopicStatus) => {
    const target = topics.find((t) => t.id === topicId);
    const idsToSync = target?.sibling_topic_ids?.length ? target.sibling_topic_ids : [topicId];
    if (user) {
      await apiFetch(`/api/curriculum/topics/${topicId}/progress`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      setTopics((prev) =>
        prev.map((t) => (idsToSync.includes(t.id) ? { ...t, progress_status: status } : t))
      );
    } else {
      for (const id of idsToSync) {
        setAnonTopicProgress(id, status);
      }
      setAnonProgress(getAnonTopicProgress());
    }
  };

  const updateQrPrefs = (next: { enabled: boolean; leadMinutes: number }) => {
    saveQrReminderPrefs(next);
    setQrPrefs(next);
  };

  const requestBrowserNotif = async () => {
    setNotifFeedback('');
    if (typeof Notification === 'undefined') {
      const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
      setNotifPerm('unsupported');
      setNotifFeedback(
        isIos
          ? "iPhone'da sistem bildirimi için Safari Paylaş menüsünden 'Ana Ekrana Ekle' ile PWA yüklemelisin; uygulama içi QR banner yine çalışır."
          : 'Bu tarayıcı masaüstü bildirimi desteklemiyor; uygulama içi QR uyarısı aktif kalır.'
      );
      window.dispatchEvent(new Event('gelengi:qr-test'));
      return;
    }

    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission();
    }
    setNotifPerm(perm);

    if (perm === 'denied') {
      setNotifFeedback(
        'Tarayıcı bildirimi engelli. Site ayarlarından (kilit ikonu -> Bildirimler) izin verebilirsin; uygulama içi QR uyarısı üstte gösterildi.'
      );
    } else if (perm === 'granted') {
      setNotifFeedback('Bildirim izni açık ve test bildirimi gönderildi.');
    }
    window.dispatchEvent(new Event('gelengi:qr-test'));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">
            {activeTerm ? `${activeTerm.name} — Konu Takip Listesi` : 'Konu Takip Listesi'}
          </h1>
          <p className="text-xs text-stone-600 dark:text-stone-400">
            Okuduğun konuları &quot;Notunu Okudum&quot; olarak işaretleyip Flashcard ekranında yalnızca okuduklarını karışık çözebilirsin.
          </p>
        </div>

        {canImport && activeTerm && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openScheduleModal(null, 'add')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-clinic-teal bg-white px-3.5 py-2 text-xs font-semibold text-clinic-teal hover:bg-emerald-50 dark:bg-clinic-darkSurface dark:hover:bg-emerald-950/40"
            >
              <Plus className="h-4 w-4" />
              Yeni Ders Ekle
            </button>
            <button
              type="button"
              onClick={() => setShowCsvImport((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <FileSpreadsheet className="h-4 w-4" />
              CSV Ders Programı İçe Aktar
            </button>
          </div>
        )}
      </div>

      {showCsvImport && canImport && activeTerm && (
        <CsvImportPanel
          terms={[activeTerm]}
          defaultTermId={activeTerm.id}
          onImported={() => {
            loadSyllabus().catch(() => undefined);
            window.dispatchEvent(new Event('gelengi:syllabus-updated'));
          }}
        />
      )}

      {/* QR Yoklama Hatırlatma Ayarları */}
      <div className="space-y-2 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-bold text-clinic-amber">
              <QrCode className="h-4 w-4" />
              Yoklama QR Hatırlatıcısı
            </span>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={qrPrefs.enabled}
                onChange={(e) => updateQrPrefs({ ...qrPrefs, enabled: e.target.checked })}
                className="accent-clinic-teal"
              />
              <span>Aktif</span>
            </label>
            <select
              value={qrPrefs.leadMinutes}
              onChange={(e) => updateQrPrefs({ ...qrPrefs, leadMinutes: Number(e.target.value) })}
              className="rounded-lg border border-stone-300 bg-white px-2 py-1 dark:border-stone-700 dark:bg-stone-900"
            >
              <option value={0}>Ders saatinde uyar</option>
              <option value={5}>5 dk önce uyar</option>
              <option value={10}>10 dk önce uyar</option>
              <option value={15}>15 dk önce uyar</option>
            </select>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                notifPerm === 'granted'
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : notifPerm === 'denied'
                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                    : 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300'
              }`}
            >
              {notifPerm === 'granted'
                ? 'Bildirim: Açık ✓'
                : notifPerm === 'denied'
                  ? 'Bildirim: Engelli'
                  : notifPerm === 'unsupported'
                    ? 'Yalnız Uygulama İçi'
                    : 'İzin Bekleniyor'}
            </span>
          </div>

          <button
            type="button"
            onClick={requestBrowserNotif}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 px-3 py-1.5 font-semibold hover:bg-stone-50 dark:border-stone-700 dark:hover:bg-stone-800"
          >
            <Bell className="h-3.5 w-3.5 text-clinic-teal" />
            Bildirim İzni / Test Hatırlatması
          </button>
        </div>
        {notifFeedback && (
          <p className="text-[11px] font-medium text-clinic-teal dark:text-emerald-300">{notifFeedback}</p>
        )}
      </div>

      {/* Ders Filtreleri + Özet Arama + İlerleme Çubuğu */}
      <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-stone-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Konu başlığı veya özet içeriğinde ara (ör. Murphy, pankreatit, Whipple)..."
            className="w-full rounded-xl border border-stone-200 bg-stone-50 py-2 pl-9 pr-3 text-xs focus:border-clinic-teal focus:bg-white focus:outline-none dark:border-stone-700 dark:bg-stone-900"
          />
        </div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setCourseFilter('all')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                courseFilter === 'all'
                  ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900'
                  : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
              }`}
            >
              Tüm Dersler
            </button>
            {courses.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCourseFilter(c.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                  courseFilter === c.id
                    ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900'
                    : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                }`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.color }} />
                {c.name}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold">
            <CheckCircle2 className="h-4 w-4 text-clinic-teal" />
            <span>
              {completedCount} / {effectiveTopics.length} notu okundu (%{pct})
            </span>
          </div>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
          <div className="h-full rounded-full bg-clinic-teal transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {weeks.length === 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-xs text-stone-500 dark:border-stone-800 dark:bg-clinic-darkSurface">
          Bu dönem veya staj için henüz ders programı konusu eklenmemiş.
        </div>
      )}

      {/* Haftalara Göre Ders Programı */}
      <div className="space-y-4">
        {weeks.map(([weekNum, items]) => (
          <div
            key={weekNum}
            className="rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-clinic-darkSurface"
          >
            <div className="mb-3 flex items-center gap-2 text-sm font-bold text-stone-800 dark:text-stone-200">
              <Calendar className="h-4 w-4 text-clinic-amber" />
              <span>{weekNum}. Hafta Programı</span>
            </div>

            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              {items.map((t) => {
                const course = courseMap.get(t.course_id);
                const slotCount = slotCountMap.get(slotKeyOf(t)) || 0;
                const isLastStudied = Boolean(
                  lastStudied &&
                    (t.id === lastStudied.topicId ||
                      t.canonical_topic_id === lastStudied.topicId ||
                      t.sibling_topic_ids?.includes(lastStudied.topicId))
                );
                return (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenTopic(t.canonical_topic_id ?? t.id)}
                      className="group flex flex-1 flex-col text-left"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className="rounded-md px-2 py-0.5 font-semibold text-white"
                          style={{ backgroundColor: course?.color || '#0F6B5E' }}
                        >
                          {course?.name || 'Ders'}
                        </span>
                        <span className="text-stone-500">
                          {DAY_NAMES[t.day_of_week] || `${t.day_of_week}. Gün`}
                          {t.lesson_date ? ` (${t.lesson_date})` : ''}
                        </span>
                        {t.start_time && (
                          <span className="inline-flex items-center gap-1 rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                            <Clock className="h-3 w-3" />
                            {t.start_time}
                            {t.end_time ? `–${t.end_time}` : ''}
                          </span>
                        )}
                        {slotCount >= 2 && (
                          <span
                            title="Bu tarih ve saatte birden fazla ders bulunuyor"
                            className="inline-flex items-center gap-1 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
                          >
                            Aynı Saatte ({slotCount})
                          </span>
                        )}
                        {t.requires_qr === 1 && t.start_time && (
                          <span
                            title="QR Yoklama Hatırlatması Açık"
                            className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                          >
                            <QrCode className="h-3 w-3" /> QR
                          </span>
                        )}
                        <span className="text-stone-500">{t.lecture_hours} saat</span>
                        {t.is_high_yield === 1 && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            <Flame className="h-3 w-3" /> High-Yield
                          </span>
                        )}
                        {isLastStudied && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-1.5 py-0.5 font-semibold text-clinic-teal dark:bg-emerald-950/60 dark:text-emerald-300">
                            Son Ders
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-sm font-semibold group-hover:text-clinic-teal">
                        <span>{t.title}</span>
                        <ChevronRight className="h-4 w-4 opacity-50 transition group-hover:translate-x-0.5" />
                      </div>
                    </button>

                    <div className="flex items-center gap-2">
                      {canImport && (
                        <button
                          type="button"
                          onClick={() => openScheduleModal(t, 'edit')}
                          title="Ders tarih/saatini düzenle, başka dersle değiştir veya aynı saate 2. ders ekle"
                          className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:border-clinic-teal hover:text-clinic-teal dark:border-stone-700 dark:text-stone-300"
                        >
                          <CalendarClock className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Program</span>
                        </button>
                      )}
                      <select
                        value={t.effectiveStatus}
                        onChange={(e) => updateStatus(t.id, e.target.value as TopicStatus)}
                        className={`rounded-xl px-3 py-1.5 text-xs font-semibold focus:outline-none ${
                          STATUS_STYLE[t.effectiveStatus]
                        }`}
                      >
                        {Object.entries(STATUS_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {/* Moderatör / Admin: Ders Programı Değişiklik Menüsü */}
      {schedModalOpen && canImport && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/55 p-3 pt-10 sm:p-6">
          <div className="w-full max-w-xl rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl dark:border-stone-700 dark:bg-clinic-darkSurface">
            <div className="mb-3 flex items-center justify-between border-b border-stone-200 pb-3 dark:border-stone-800">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-5 w-5 text-clinic-teal" />
                <div>
                  <h2 className="text-base font-bold">Ders Programı Değişiklik Menüsü</h2>
                  {scheduleTopic && (
                    <p className="text-[11px] text-stone-500">Seçili ders: {scheduleTopic.title}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSchedModalOpen(false)}
                className="rounded-lg p-1 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {scheduleTopic && (
              <div className="mb-4 flex flex-wrap gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setSchedTab('edit');
                    setSchedTitle(scheduleTopic.title);
                    setSchedCourseId(scheduleTopic.course_id);
                    setSchedWeek(scheduleTopic.week_number);
                    setSchedDay(scheduleTopic.day_of_week);
                    setSchedDate(scheduleTopic.lesson_date || '');
                    setSchedStart(scheduleTopic.start_time || '');
                    setSchedEnd(scheduleTopic.end_time || '');
                    setSchedHours(scheduleTopic.lecture_hours || 1);
                    setSchedQr(scheduleTopic.requires_qr !== 0);
                  }}
                  className={`rounded-xl px-3 py-1.5 font-semibold ${
                    schedTab === 'edit'
                      ? 'bg-clinic-teal text-white'
                      : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                >
                  Tarih &amp; Saat Değiştir
                </button>
                <button
                  type="button"
                  onClick={() => setSchedTab('swap')}
                  className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 font-semibold ${
                    schedTab === 'swap'
                      ? 'bg-clinic-teal text-white'
                      : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  Başka Dersle Yer Değiştir
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSchedTab('add');
                    setSchedTitle('');
                    setSchedWeek(scheduleTopic.week_number);
                    setSchedDay(scheduleTopic.day_of_week);
                    setSchedDate(scheduleTopic.lesson_date || '');
                    setSchedStart(scheduleTopic.start_time || '');
                    setSchedEnd(scheduleTopic.end_time || '');
                  }}
                  className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 font-semibold ${
                    schedTab === 'add'
                      ? 'bg-clinic-teal text-white'
                      : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Aynı Saate 2. Ders Ekle
                </button>
              </div>
            )}

            {schedMsg && (
              <div className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-200">
                {schedMsg}
              </div>
            )}

            {(schedTab === 'edit' || schedTab === 'add') && (
              <form
                onSubmit={schedTab === 'edit' ? submitScheduleEdit : submitAddLesson}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="mb-1 block font-semibold">Konu Başlığı</label>
                  <input
                    type="text"
                    required
                    value={schedTitle}
                    onChange={(e) => setSchedTitle(e.target.value)}
                    placeholder="Ör. Akut Apandisit (veya telafi dersi konusu)"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-semibold">Branş / Ders</label>
                    <select
                      value={schedCourseId}
                      onChange={(e) =>
                        setSchedCourseId(e.target.value === 'new' ? 'new' : Number(e.target.value))
                      }
                      className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
                    >
                      {courses.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                      {schedTab === 'add' && <option value="new">+ Yeni Branş Adı Gir...</option>}
                    </select>
                  </div>
                  {schedTab === 'add' && schedCourseId === 'new' && (
                    <div>
                      <label className="mb-1 block font-semibold">Yeni Branş Adı</label>
                      <input
                        type="text"
                        required
                        value={schedNewCourseName}
                        onChange={(e) => setSchedNewCourseName(e.target.value)}
                        placeholder="Ör. Genel Cerrahi"
                        className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
                      />
                    </div>
                  )}
                  <div>
                    <label className="mb-1 block font-semibold">Hafta &amp; Süre (saat)</label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        min={1}
                        max={52}
                        value={schedWeek}
                        onChange={(e) => setSchedWeek(Math.max(1, Number(e.target.value)))}
                        title="Hafta"
                        className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                      />
                      <input
                        type="number"
                        min={1}
                        max={12}
                        value={schedHours}
                        onChange={(e) => setSchedHours(Math.max(1, Number(e.target.value)))}
                        title="Saat"
                        className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div>
                    <label className="mb-1 block font-semibold">Tarih</label>
                    <input
                      type="date"
                      value={schedDate}
                      onChange={(e) => handleDateChange(e.target.value)}
                      className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold">Gün</label>
                    <select
                      value={schedDay}
                      onChange={(e) => setSchedDay(Number(e.target.value))}
                      className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                    >
                      {Object.entries(DAY_NAMES).map(([k, name]) => (
                        <option key={k} value={Number(k)}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold">Başlangıç</label>
                    <input
                      type="time"
                      value={schedStart}
                      onChange={(e) => setSchedStart(e.target.value)}
                      className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold">Bitiş</label>
                    <input
                      type="time"
                      value={schedEnd}
                      onChange={(e) => setSchedEnd(e.target.value)}
                      className="w-full rounded-xl border border-stone-300 bg-white px-2.5 py-2 dark:border-stone-700 dark:bg-stone-900"
                    />
                  </div>
                </div>

                {conflictingTopics.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <p className="font-semibold">
                      Bu tarih/saatte zaten {conflictingTopics.length} ders var:{' '}
                      {conflictingTopics.map((c) => `"${c.title}"`).join(', ')}.
                    </p>
                    <p className="text-[11px]">
                      Eşzamanlı 2. ders olarak kaydedebilir veya aşağıdaki tek tıkla saatleri değiştirebilirsin:
                    </p>
                    {schedTab === 'edit' && scheduleTopic && (
                      <div className="flex flex-wrap gap-1.5">
                        {conflictingTopics.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            disabled={schedBusy}
                            onClick={() => submitScheduleSwap(c.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-clinic-amber px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                          >
                            <ArrowLeftRight className="h-3 w-3" />
                            &quot;{c.title}&quot; ile Saatleri Takas Et
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <label className="flex cursor-pointer items-center gap-2 text-stone-700 dark:text-stone-300">
                  <input
                    type="checkbox"
                    checked={schedQr}
                    onChange={(e) => setSchedQr(e.target.checked)}
                    className="accent-clinic-teal"
                  />
                  <span>QR Yoklama Hatırlatması Aktif</span>
                </label>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSchedModalOpen(false)}
                    className="rounded-xl border border-stone-300 px-4 py-2 font-semibold dark:border-stone-700"
                  >
                    İptal
                  </button>
                  <button
                    type="submit"
                    disabled={schedBusy}
                    className="rounded-xl bg-clinic-teal px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {schedBusy
                      ? 'Kaydediliyor...'
                      : schedTab === 'edit'
                        ? 'Değişikliği Kaydet'
                        : 'Programı Güncelle (Ders Ekle)'}
                  </button>
                </div>
              </form>
            )}

            {schedTab === 'swap' && scheduleTopic && (
              <div className="space-y-3 text-xs">
                <p className="text-stone-600 dark:text-stone-300">
                  <strong>{scheduleTopic.title}</strong> ({DAY_NAMES[scheduleTopic.day_of_week]}{' '}
                  {scheduleTopic.lesson_date || ''} {scheduleTopic.start_time || ''}) dersinin tarih ve saatini
                  aşağıdaki ders ile karşılıklı takas et:
                </p>
                <select
                  value={swapTargetId}
                  onChange={(e) => setSwapTargetId(Number(e.target.value))}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
                >
                  {topics
                    .filter((x) => x.id !== scheduleTopic.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.week_number}. Hf · {DAY_NAMES[x.day_of_week]}{' '}
                        {x.lesson_date ? `(${x.lesson_date}) ` : ''}
                        {x.start_time || ''} — {x.title}
                      </option>
                    ))}
                </select>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSchedModalOpen(false)}
                    className="rounded-xl border border-stone-300 px-4 py-2 font-semibold dark:border-stone-700"
                  >
                    İptal
                  </button>
                  <button
                    type="button"
                    disabled={schedBusy || !swapTargetId}
                    onClick={() => submitScheduleSwap(Number(swapTargetId))}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    {schedBusy ? 'Değiştiriliyor...' : 'Saatleri Takas Et'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
