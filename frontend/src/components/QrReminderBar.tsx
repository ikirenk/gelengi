import React, { useEffect, useRef, useState } from 'react';
import { BellRing, Check, Clock, QrCode, X } from 'lucide-react';
import { apiFetch } from '../api';
import {
  getQrReminderPrefs,
  isQrCheckedInToday,
  markQrCheckedInToday,
} from '../storage';
import type { Course, Term, TopicListItem } from '../types';

interface Props {
  activeTerm: Term | null;
}

interface ActiveQrTopic {
  topic: TopicListItem;
  courseName: string;
}

function toMinutes(hhmm: string): number | null {
  const m = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function localDateIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const QR_NOTIFIED_STORAGE_KEY = 'gelengi_qr_notified_v1';

function loadTodayNotifiedMap(todayIso: string): Record<string, boolean> {
  try {
    const parsed = JSON.parse(localStorage.getItem(QR_NOTIFIED_STORAGE_KEY) || '{}') as Record<
      string,
      boolean
    >;
    const filtered: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && k.startsWith(`${todayIso}:`)) {
        filtered[k] = true;
      }
    }
    return filtered;
  } catch {
    return {};
  }
}

function saveTodayNotifiedMap(todayIso: string, map: Record<string, boolean>): void {
  const clean: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(map)) {
    if (v && k.startsWith(`${todayIso}:`)) {
      clean[k] = true;
    }
  }
  localStorage.setItem(QR_NOTIFIED_STORAGE_KEY, JSON.stringify(clean));
}

async function sendQrNotification(title: string, body: string, tag: string): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          tag,
          renotify: false,
        } as NotificationOptions);
        return;
      }
    }
    new Notification(title, {
      body,
      icon: '/icons/icon-192.png',
      tag,
    });
  } catch {
    // Tarayıcı bildirim kısıtlamalarını sessizce yoksay
  }
}

export const QrReminderBar: React.FC<Props> = ({ activeTerm }) => {
  const [topics, setTopics] = useState<TopicListItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [activeAlerts, setActiveAlerts] = useState<ActiveQrTopic[]>([]);
  const [snoozedUntil, setSnoozedUntil] = useState<Record<number, number>>({});
  const [testTopic, setTestTopic] = useState<ActiveQrTopic | null>(null);
  const notifiedRef = useRef<Record<string, boolean>>(loadTodayNotifiedMap(localDateIso()));

  const loadSyllabus = async () => {
    if (!activeTerm) {
      setTopics([]);
      setCourses([]);
      return;
    }
    const res = await apiFetch<{ courses: Course[]; topics: TopicListItem[] }>(
      `/api/curriculum/terms/${activeTerm.id}/syllabus`
    );
    setCourses(res.courses);
    setTopics(res.topics);
  };

  useEffect(() => {
    loadSyllabus().catch(() => undefined);
  }, [activeTerm?.id]);

  const evaluateAlerts = () => {
    const prefs = getQrReminderPrefs();
    if (!prefs.enabled) {
      setActiveAlerts([]);
      return;
    }

    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const todayIso = localDateIso();
    const jsDay = now.getDay();
    const isoDay = jsDay === 0 ? 7 : jsDay;

    const courseMap = new Map(courses.map((c) => [c.id, c.name]));
    const matches: ActiveQrTopic[] = [];

    for (const t of topics) {
      if (t.requires_qr === 0 || !t.start_time) continue;
      if (isQrCheckedInToday(t.id)) continue;
      const snoozeExp = snoozedUntil[t.id];
      if (snoozeExp && Date.now() < snoozeExp) continue;

      const dateMatches = t.lesson_date ? t.lesson_date === todayIso : t.day_of_week === isoDay;
      if (!dateMatches) continue;

      const startMin = toMinutes(t.start_time);
      if (startMin === null) continue;
      const endMin = toMinutes(t.end_time || '') ?? startMin + 50;

      if (nowMin >= startMin - prefs.leadMinutes && nowMin <= endMin) {
        const courseName = courseMap.get(t.course_id) || 'Ders';
        matches.push({ topic: t, courseName });

        const notifyKey = `${todayIso}:${t.id}`;
        if (!notifiedRef.current[notifyKey]) {
          notifiedRef.current[notifyKey] = true;
          saveTodayNotifiedMap(todayIso, notifiedRef.current);
          const timeRange = `${t.start_time}${t.end_time ? `–${t.end_time}` : ''}`;
          const dateNote = t.lesson_date ? `${t.lesson_date} · ` : '';
          sendQrNotification(
            'Gelengi — QR Yoklama Hatırlatması',
            `${courseName}: ${t.title} (${dateNote}${timeRange}) için yoklama QR'ını okutmayı unutma.`,
            notifyKey
          );
        }
      }
    }

    setActiveAlerts(matches);
  };

  useEffect(() => {
    evaluateAlerts();
    const timer = setInterval(evaluateAlerts, 15000);
    const onPrefsChanged = () => evaluateAlerts();
    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        evaluateAlerts();
      }
    };
    const onTest = () => {
      const sample = topics[0] || {
        id: -1,
        course_id: 0,
        week_number: 1,
        day_of_week: 1,
        schedule_order: 1,
        lecture_hours: 1,
        start_time: '09:00',
        end_time: '09:50',
        title: 'Örnek Ders Yoklaması',
        is_high_yield: 0,
        updated_at: '',
        progress_status: 'not_started' as const,
      };
      const cName = courses.find((c) => c.id === sample.course_id)?.name || 'Yoklama Testi';
      setTestTopic({ topic: sample, courseName: cName });
      sendQrNotification(
        'Gelengi — Test QR Hatırlatması',
        `${cName}: ${sample.title} (${sample.lesson_date || localDateIso()} · ${sample.start_time}) yoklama QR okutma zamanı.`,
        `test-${Date.now()}`
      );
    };

    window.addEventListener('gelengi:qr-prefs-changed', onPrefsChanged);
    window.addEventListener('gelengi:qr-test', onTest);
    window.addEventListener('gelengi:syllabus-updated', loadSyllabus);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('gelengi:qr-prefs-changed', onPrefsChanged);
      window.removeEventListener('gelengi:qr-test', onTest);
      window.removeEventListener('gelengi:syllabus-updated', loadSyllabus);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [topics, courses, snoozedUntil]);

  const list = testTopic ? [testTopic, ...activeAlerts] : activeAlerts;
  if (list.length === 0) return null;

  return (
    <div className="mb-4 space-y-2">
      {list.map(({ topic, courseName }) => (
        <div
          key={topic.id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-stone-900 shadow-sm dark:border-amber-800 dark:bg-amber-950/50 dark:text-stone-100"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-clinic-amber text-white">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
                <BellRing className="h-3.5 w-3.5" />
                Yoklama QR Hatırlatması — {courseName}
              </div>
              <div className="mt-0.5 text-stone-700 dark:text-stone-300">
                {topic.title}{' '}
                {topic.start_time && (
                  <span className="inline-flex items-center gap-1 font-semibold">
                    (<Clock className="inline h-3 w-3" />{' '}
                    {topic.lesson_date ? `${topic.lesson_date} · ` : ''}
                    {topic.start_time}
                    {topic.end_time ? `–${topic.end_time}` : ''})
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (topic.id === -1 || testTopic?.topic.id === topic.id) {
                  setTestTopic(null);
                }
                if (topic.id > 0) {
                  markQrCheckedInToday(topic.id);
                }
              }}
              className="inline-flex items-center gap-1 rounded-xl bg-clinic-teal px-3 py-1.5 font-semibold text-white hover:bg-emerald-800"
            >
              <Check className="h-3.5 w-3.5" />
              QR Okuttum
            </button>
            {topic.id > 0 && (
              <button
                type="button"
                onClick={() =>
                  setSnoozedUntil((prev) => ({ ...prev, [topic.id]: Date.now() + 5 * 60 * 1000 }))
                }
                className="rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-stone-900 dark:text-amber-200"
              >
                5 dk Ertele
              </button>
            )}
            {testTopic?.topic.id === topic.id && (
              <button
                type="button"
                onClick={() => setTestTopic(null)}
                aria-label="Testi kapat"
                className="rounded-lg p-1 text-stone-500 hover:bg-amber-100"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
};
