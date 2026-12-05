import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  Flame,
  QrCode,
  Search,
} from 'lucide-react';
import { apiFetch } from '../api';
import { CsvImportPanel } from '../components/CsvImportPanel';
import {
  canUserModerateTerm,
  getAnonTopicProgress,
  getQrReminderPrefs,
  saveQrReminderPrefs,
  setAnonTopicProgress,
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
  const [courseFilter, setCourseFilter] = useState<number | 'all'>('all');
  const [qrPrefs, setQrPrefs] = useState(() => getQrReminderPrefs());
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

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

  const effectiveTopics = useMemo(() => {
    return topics
      .filter((t) => courseFilter === 'all' || t.course_id === courseFilter)
      .map((t) => ({
        ...t,
        effectiveStatus: user ? t.progress_status : anonProgress[t.id] || 'not_started',
      }));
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

  const completedCount = effectiveTopics.filter((t) => t.effectiveStatus === 'completed').length;
  const pct = effectiveTopics.length > 0 ? Math.round((completedCount / effectiveTopics.length) * 100) : 0;
  const canImport = activeTerm ? canUserModerateTerm(user, activeTerm.id) : false;

  const updateStatus = async (topicId: number, status: TopicStatus) => {
    if (user) {
      await apiFetch(`/api/curriculum/topics/${topicId}/progress`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      setTopics((prev) => prev.map((t) => (t.id === topicId ? { ...t, progress_status: status } : t)));
    } else {
      setAnonTopicProgress(topicId, status);
      setAnonProgress(getAnonTopicProgress());
    }
  };

  const updateQrPrefs = (next: { enabled: boolean; leadMinutes: number }) => {
    saveQrReminderPrefs(next);
    setQrPrefs(next);
  };

  const requestBrowserNotif = async () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      await Notification.requestPermission();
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
          <button
            type="button"
            onClick={() => setShowCsvImport((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <FileSpreadsheet className="h-4 w-4" />
            CSV Ders Programı İçe Aktar
          </button>
        )}
      </div>

      {showCsvImport && canImport && activeTerm && (
        <CsvImportPanel
          terms={[activeTerm]}
          defaultTermId={activeTerm.id}
          onImported={() => {
            loadSyllabus().catch(() => undefined);
          }}
        />
      )}

      {/* QR Yoklama Hatırlatma Ayarları */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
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
                return (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenTopic(t.id)}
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
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-sm font-semibold group-hover:text-clinic-teal">
                        <span>{t.title}</span>
                        <ChevronRight className="h-4 w-4 opacity-50 transition group-hover:translate-x-0.5" />
                      </div>
                    </button>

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
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
