import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, Check, Clock, QrCode, X } from 'lucide-react';
import { apiFetch } from '../api';
import {
  getQrReminderPrefs,
  isQrCheckedInToday,
  markQrCheckedInToday,
} from '../storage';
import type { Course, Term, TopicListItem, User } from '../types';

interface Props {
  activeTerm: Term | null;
  user?: User | null;
}

interface ActiveQrTopic {
  topic: TopicListItem;
  courseName: string;
}

function toMinutes(hhmm: string): number | null {
  const m = hhmm.trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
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

function playGentleChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [659.25, 880];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = ctx.currentTime + i * 0.14;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.08, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });
    setTimeout(() => ctx.close().catch(() => undefined), 700);
  } catch {
    // Ses bağlamı kullanıcı etkileşimi olmadan engellenirse sessiz geç
  }
}

async function sendQrNotification(
  title: string,
  body: string,
  tag: string
): Promise<'sent' | 'denied' | 'unsupported' | 'error'> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'granted') return 'denied';
  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready.catch(() => undefined),
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1500)),
      ]);
      const resolvedReg = reg || (await navigator.serviceWorker.getRegistration().catch(() => undefined));
      if (resolvedReg && 'showNotification' in resolvedReg) {
        await resolvedReg.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag,
          renotify: true,
          vibrate: [180, 80, 180],
        } as NotificationOptions);
        return 'sent';
      }
    }
    new Notification(title, {
      body,
      icon: '/icons/icon-192.png',
      tag,
    });
    return 'sent';
  } catch {
    return 'error';
  }
}

export const QrReminderBar: React.FC<Props> = ({ activeTerm, user }) => {
  const [topics, setTopics] = useState<TopicListItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [activeAlerts, setActiveAlerts] = useState<ActiveQrTopic[]>([]);
  const [snoozedUntil, setSnoozedUntil] = useState<Record<number, number>>({});
  const [testTopic, setTestTopic] = useState<ActiveQrTopic | null>(null);
  const lastDateRef = useRef<string>(localDateIso());
  const notifiedRef = useRef<Record<string, boolean>>(loadTodayNotifiedMap(lastDateRef.current));

  const loadSyllabus = useCallback(async () => {
    if (!activeTerm) {
      setTopics([]);
      setCourses([]);
      return;
    }
    try {
      const res = await apiFetch<{ courses: Course[]; topics: TopicListItem[] }>(
        `/api/curriculum/terms/${activeTerm.id}/syllabus`
      );
      setCourses(res.courses);
      setTopics(res.topics);
    } catch {
      // Test modu oturumu henüz açılmadıysa sessiz geç
    }
  }, [activeTerm?.id, user?.id]);

  useEffect(() => {
    loadSyllabus().catch(() => undefined);
  }, [loadSyllabus]);

  const evaluateAlerts = useCallback(() => {
    const prefs = getQrReminderPrefs();
    if (!prefs.enabled) {
      setActiveAlerts([]);
      return;
    }

    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const todayIso = localDateIso();
    if (lastDateRef.current !== todayIso) {
      lastDateRef.current = todayIso;
      notifiedRef.current = loadTodayNotifiedMap(todayIso);
    }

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
          playGentleChime();
          sendQrNotification(
            'Gelengi — QR Yoklama Hatırlatması',
            `${courseName}: ${t.title} (${dateNote}${timeRange}) için yoklama QR'ını okutmayı unutma.`,
            notifyKey
          );
        }
      }
    }

    setActiveAlerts(matches);
  }, [topics, courses, snoozedUntil]);

  useEffect(() => {
    evaluateAlerts();

    // Gün içindeki yaklaşan QR dersleri için tam dakika başı zamanlayıcılar kur
    const prefs = getQrReminderPrefs();
    const timers: number[] = [];
    if (prefs.enabled) {
      const now = new Date();
      const todayIso = localDateIso();
      const jsDay = now.getDay();
      const isoDay = jsDay === 0 ? 7 : jsDay;
      const dayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const nowMs = now.getTime();

      for (const t of topics) {
        if (t.requires_qr === 0 || !t.start_time || isQrCheckedInToday(t.id)) continue;
        const dateMatches = t.lesson_date ? t.lesson_date === todayIso : t.day_of_week === isoDay;
        if (!dateMatches) continue;
        const startMin = toMinutes(t.start_time);
        if (startMin === null) continue;
        const triggerMs = dayMidnight + (startMin - prefs.leadMinutes) * 60000 + 200;
        const delay = triggerMs - nowMs;
        if (delay > 500 && delay <= 12 * 3600 * 1000) {
          timers.push(window.setTimeout(evaluateAlerts, delay));
        }
        const snoozeExp = snoozedUntil[t.id];
        if (snoozeExp && snoozeExp > nowMs && snoozeExp - nowMs <= 3600 * 1000) {
          timers.push(window.setTimeout(evaluateAlerts, snoozeExp - nowMs + 250));
        }
      }
    }

    const intervalId = window.setInterval(evaluateAlerts, 15000);
    const onPrefsChanged = () => evaluateAlerts();
    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        evaluateAlerts();
      }
    };
    const onSyllabusUpdated = () => {
      loadSyllabus().catch(() => undefined);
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
      playGentleChime();
      sendQrNotification(
        'Gelengi — Test QR Hatırlatması',
        `${cName}: ${sample.title} (${sample.lesson_date || localDateIso()} · ${sample.start_time}) yoklama QR okutma zamanı.`,
        `test-${Date.now()}`
      ).then((status) => {
        window.dispatchEvent(new CustomEvent('gelengi:qr-test-result', { detail: { status } }));
      });
    };

    window.addEventListener('gelengi:qr-prefs-changed', onPrefsChanged);
    window.addEventListener('gelengi:qr-test', onTest);
    window.addEventListener('gelengi:syllabus-updated', onSyllabusUpdated);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.clearInterval(intervalId);
      window.removeEventListener('gelengi:qr-prefs-changed', onPrefsChanged);
      window.removeEventListener('gelengi:qr-test', onTest);
      window.removeEventListener('gelengi:syllabus-updated', onSyllabusUpdated);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [topics, courses, snoozedUntil, evaluateAlerts, loadSyllabus]);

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
                onClick={() => {
                  const todayIso = localDateIso();
                  const notifyKey = `${todayIso}:${topic.id}`;
                  delete notifiedRef.current[notifyKey];
                  saveTodayNotifiedMap(todayIso, notifiedRef.current);
                  setSnoozedUntil((prev) => ({ ...prev, [topic.id]: Date.now() + 5 * 60 * 1000 }));
                }}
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
