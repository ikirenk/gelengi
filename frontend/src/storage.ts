import { apiFetch, getStoredToken } from './api';
import type { TopicDetail, TopicStatus, User } from './types';

const ANON_PROGRESS_KEY = 'gelengi_anon_topic_progress';
const ANON_SM2_KEY = 'gelengi_anon_sm2';
const ANON_ORAL_SM2_KEY = 'gelengi_anon_oral_sm2';
const ANON_VOTER_KEY = 'gelengi_anon_voter_id';
const ANON_TERM_KEY = 'gelengi_anon_selected_term';

export function getAnonSelectedTermId(): number | null {
  const raw = localStorage.getItem(ANON_TERM_KEY);
  const num = raw ? Number(raw) : NaN;
  return Number.isInteger(num) && num > 0 ? num : null;
}

export function setAnonSelectedTermId(termId: number): void {
  localStorage.setItem(ANON_TERM_KEY, String(termId));
}

export function getAnonTopicProgress(): Record<number, TopicStatus> {
  try {
    return JSON.parse(localStorage.getItem(ANON_PROGRESS_KEY) || '{}') as Record<number, TopicStatus>;
  } catch {
    return {};
  }
}

export function setAnonTopicProgress(topicId: number, status: TopicStatus): void {
  const current = getAnonTopicProgress();
  current[topicId] = status;
  localStorage.setItem(ANON_PROGRESS_KEY, JSON.stringify(current));
}

export interface Sm2State {
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  due_at: string;
}

export function getAnonSm2Map(): Record<number, Sm2State> {
  try {
    return JSON.parse(localStorage.getItem(ANON_SM2_KEY) || '{}') as Record<number, Sm2State>;
  } catch {
    return {};
  }
}

export function setAnonSm2State(cardId: number, state: Sm2State): void {
  const map = getAnonSm2Map();
  map[cardId] = state;
  localStorage.setItem(ANON_SM2_KEY, JSON.stringify(map));
}

export function getAnonOralSm2Map(): Record<number, Sm2State> {
  try {
    return JSON.parse(localStorage.getItem(ANON_ORAL_SM2_KEY) || '{}') as Record<number, Sm2State>;
  } catch {
    return {};
  }
}

export function setAnonOralSm2State(questionId: number, state: Sm2State): void {
  const map = getAnonOralSm2Map();
  map[questionId] = state;
  localStorage.setItem(ANON_ORAL_SM2_KEY, JSON.stringify(map));
}

export function getAnonVoterKey(): string {
  let key = localStorage.getItem(ANON_VOTER_KEY);
  if (!key) {
    key = `anon-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(ANON_VOTER_KEY, key);
  }
  return key;
}

export function canUserModerateTerm(user: User | null, termId: number | null): boolean {
  if (!user) return false;
  if (user.isAdmin) return true;
  return user.roles.some((r) => r.role === 'moderator' && (r.term_id === null || r.term_id === termId));
}

export function canUserVerifyTerm(user: User | null, termId: number | null): boolean {
  if (!user) return false;
  if (user.isAdmin) return true;
  return user.roles.some(
    (r) => (r.role === 'moderator' || r.role === 'qa_checker') && (r.term_id === null || r.term_id === termId)
  );
}

export interface QrReminderPrefs {
  enabled: boolean;
  leadMinutes: number;
}

const QR_PREFS_KEY = 'gelengi_qr_prefs';
const QR_CHECKINS_KEY = 'gelengi_qr_checkins';

export function getQrReminderPrefs(): QrReminderPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(QR_PREFS_KEY) || '{}') as Partial<QrReminderPrefs>;
    return {
      enabled: raw.enabled !== false,
      leadMinutes: typeof raw.leadMinutes === 'number' ? raw.leadMinutes : 5,
    };
  } catch {
    return { enabled: true, leadMinutes: 5 };
  }
}

export function saveQrReminderPrefs(prefs: QrReminderPrefs): void {
  localStorage.setItem(QR_PREFS_KEY, JSON.stringify(prefs));
  window.dispatchEvent(new Event('gelengi:qr-prefs-changed'));
}

function todayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isQrCheckedInToday(topicId: number): boolean {
  try {
    const map = JSON.parse(localStorage.getItem(QR_CHECKINS_KEY) || '{}') as Record<string, number[]>;
    const list = map[todayDateKey()] || [];
    return list.includes(topicId);
  } catch {
    return false;
  }
}

export function markQrCheckedInToday(topicId: number): void {
  try {
    const map = JSON.parse(localStorage.getItem(QR_CHECKINS_KEY) || '{}') as Record<string, number[]>;
    const today = todayDateKey();
    const list = map[today] || [];
    if (!list.includes(topicId)) {
      map[today] = [...list, topicId];
    }
    // Yalnız bugünü tutarak şişmeyi önle
    localStorage.setItem(QR_CHECKINS_KEY, JSON.stringify({ [today]: map[today] }));
    window.dispatchEvent(new Event('gelengi:qr-prefs-changed'));
  } catch {
    // ignore storage errors
  }
}

export interface AnonBookmarks {
  topic: number[];
  flashcard: number[];
  oral: number[];
}

const ANON_BOOKMARKS_KEY = 'gelengi_anon_bookmarks';

export function getAnonBookmarks(): AnonBookmarks {
  try {
    const raw = JSON.parse(localStorage.getItem(ANON_BOOKMARKS_KEY) || '{}') as Partial<AnonBookmarks>;
    return {
      topic: Array.isArray(raw.topic) ? raw.topic : [],
      flashcard: Array.isArray(raw.flashcard) ? raw.flashcard : [],
      oral: Array.isArray(raw.oral) ? raw.oral : [],
    };
  } catch {
    return { topic: [], flashcard: [], oral: [] };
  }
}

export function toggleAnonBookmark(type: 'topic' | 'flashcard' | 'oral', id: number): boolean {
  const curr = getAnonBookmarks();
  const list = curr[type];
  const exists = list.includes(id);
  curr[type] = exists ? list.filter((x) => x !== id) : [id, ...list];
  localStorage.setItem(ANON_BOOKMARKS_KEY, JSON.stringify(curr));
  return !exists;
}

export interface AnonActivityEntry {
  cards_reviewed: number;
  oral_reviewed: number;
  study_minutes: number;
}

const ANON_ACTIVITY_KEY = 'gelengi_anon_activity';

export function getAnonActivityMap(): Record<string, AnonActivityEntry> {
  try {
    return JSON.parse(localStorage.getItem(ANON_ACTIVITY_KEY) || '{}') as Record<
      string,
      AnonActivityEntry
    >;
  } catch {
    return {};
  }
}

export function recordAnonActivity(kind: 'card' | 'oral' | 'minutes', amount = 1): void {
  try {
    const map = getAnonActivityMap();
    const key = todayDateKey();
    const curr = map[key] || { cards_reviewed: 0, oral_reviewed: 0, study_minutes: 0 };
    if (kind === 'card') curr.cards_reviewed += amount;
    else if (kind === 'oral') curr.oral_reviewed += amount;
    else curr.study_minutes += amount;
    map[key] = curr;
    localStorage.setItem(ANON_ACTIVITY_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event('gelengi:activity-changed'));
  } catch {
    // ignore storage errors
  }
}

export interface OfflinePack {
  term: { id: number; name: string; kind: 'donem' | 'staj' };
  courses: Array<{ id: number; name: string }>;
  topics: TopicDetail[];
  generated_at: string;
}

const OFFLINE_PACK_PREFIX = 'gelengi_offline_pack_';

export function saveOfflinePack(termId: number, pack: OfflinePack): void {
  localStorage.setItem(`${OFFLINE_PACK_PREFIX}${termId}`, JSON.stringify(pack));
}

export function getOfflinePack(termId: number): OfflinePack | null {
  try {
    const raw = localStorage.getItem(`${OFFLINE_PACK_PREFIX}${termId}`);
    return raw ? (JSON.parse(raw) as OfflinePack) : null;
  } catch {
    return null;
  }
}

export function getOfflineTopic(topicId: number): TopicDetail | null {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(OFFLINE_PACK_PREFIX)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const pack = JSON.parse(raw) as OfflinePack;
      const hit = pack.topics?.find((t) => t.id === topicId);
      if (hit) return hit;
    }
  } catch {
    return null;
  }
  return null;
}

export interface AnonMistakeEntry {
  key: string;
  item_type: 'flashcard' | 'oral';
  item_id: number;
  wrong_count: number;
  reason_note: string;
  resolved: number;
  last_wrong_at: string;
  prompt: string;
  answer: string;
  explanation?: string;
  topic_id?: number | null;
  topic_title?: string | null;
}

const ANON_MISTAKES_KEY = 'gelengi_anon_mistakes';

export function getAnonMistakes(): AnonMistakeEntry[] {
  try {
    const raw = localStorage.getItem(ANON_MISTAKES_KEY);
    const list = raw ? (JSON.parse(raw) as AnonMistakeEntry[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function recordAnonMistake(
  item_type: 'flashcard' | 'oral',
  item_id: number,
  preview?: {
    prompt: string;
    answer: string;
    explanation?: string;
    topic_id?: number | null;
    topic_title?: string | null;
  }
): void {
  try {
    const key = `${item_type}:${item_id}`;
    const list = getAnonMistakes();
    const idx = list.findIndex((m) => m.key === key);
    const now = new Date().toISOString();
    if (idx >= 0) {
      list[idx] = {
        ...list[idx],
        wrong_count: list[idx].wrong_count + 1,
        resolved: 0,
        last_wrong_at: now,
        ...(preview || {}),
      };
    } else {
      list.unshift({
        key,
        item_type,
        item_id,
        wrong_count: 1,
        reason_note: '',
        resolved: 0,
        last_wrong_at: now,
        prompt: preview?.prompt || `#${item_id}`,
        answer: preview?.answer || '',
        explanation: preview?.explanation,
        topic_id: preview?.topic_id,
        topic_title: preview?.topic_title,
      });
    }
    localStorage.setItem(ANON_MISTAKES_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function updateAnonMistake(
  key: string,
  patch: { reason_note?: string; resolved?: boolean }
): AnonMistakeEntry[] {
  const list = getAnonMistakes().map((m) =>
    m.key === key
      ? {
          ...m,
          reason_note: patch.reason_note !== undefined ? patch.reason_note : m.reason_note,
          resolved: patch.resolved !== undefined ? (patch.resolved ? 1 : 0) : m.resolved,
        }
      : m
  );
  localStorage.setItem(ANON_MISTAKES_KEY, JSON.stringify(list));
  return list;
}

export function removeAnonMistake(key: string): AnonMistakeEntry[] {
  const list = getAnonMistakes().filter((m) => m.key !== key);
  localStorage.setItem(ANON_MISTAKES_KEY, JSON.stringify(list));
  return list;
}

export type NoteReadingTab = 'ozet' | 'super' | 'sozlu';

export interface TopicScrollEntry {
  scrollY: number;
  ratio: number;
  updatedAt: number;
}

export interface TopicRsvpEntry {
  wordIndex: number;
  totalWords: number;
  updatedAt: number;
}

export interface TopicTtsEntry {
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

export interface TopicReadingProgress {
  termId?: number;
  topicTitle?: string;
  courseName?: string;
  lastOpenedAt?: number;
  serverUpdatedAt?: number;
  lastTab?: NoteReadingTab;
  scrollByTab?: Partial<Record<NoteReadingTab, TopicScrollEntry>>;
  rsvpByTab?: Partial<Record<NoteReadingTab, TopicRsvpEntry>>;
  ttsByTab?: Partial<Record<NoteReadingTab, TopicTtsEntry>>;
}

export interface LastStudiedTopic {
  topicId: number;
  termId?: number;
  topicTitle: string;
  courseName?: string;
  lastTab: NoteReadingTab;
  scrollPct: number | null;
  rsvpPct: number | null;
  ttsPct?: number | null;
  ttsPositionSec?: number | null;
  updatedAt: number;
}

export interface RsvpPrefs {
  wpm: number;
  chunkSize: 1 | 2;
  orpHighlight: boolean;
}

const READING_PROGRESS_KEY = 'gelengi_reading_progress_v1';
const READING_PROGRESS_OWNER_KEY = 'gelengi_reading_progress_owner_v1';
const RSVP_PREFS_KEY = 'gelengi_rsvp_prefs_v1';
const MAX_STORED_READING_TOPICS = 200;
let readingSyncUserId: number | null = null;
let lastPullAllAtMs = 0;
let pullAllInFlight: Promise<void> | null = null;

function canSyncReadingProgress(): boolean {
  return Boolean(getStoredToken()) || readingSyncUserId !== null;
}

export function clearReadingProgressCache(): void {
  for (const timer of pushTimers.values()) {
    window.clearTimeout(timer);
  }
  pushTimers.clear();
  lastPullAllAtMs = 0;
  try {
    localStorage.removeItem(READING_PROGRESS_KEY);
    localStorage.removeItem(READING_PROGRESS_OWNER_KEY);
  } catch {
    // ignore storage errors
  }
}

export function setReadingSyncUserId(userId: number | null): void {
  if (userId !== null) {
    try {
      const prevOwnerRaw = localStorage.getItem(READING_PROGRESS_OWNER_KEY);
      const prevOwner = prevOwnerRaw ? Number(prevOwnerRaw) : null;
      if (prevOwner !== null && Number.isInteger(prevOwner) && prevOwner > 0 && prevOwner !== userId) {
        clearReadingProgressCache();
      }
      localStorage.setItem(READING_PROGRESS_OWNER_KEY, String(userId));
    } catch {
      // ignore storage errors
    }
  }
  readingSyncUserId = userId;
}

function loadReadingProgressMap(): Record<string, TopicReadingProgress> {
  try {
    const raw = JSON.parse(localStorage.getItem(READING_PROGRESS_KEY) || '{}') as Record<
      string,
      TopicReadingProgress
    >;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function getLatestEntryTimestamp(entry: TopicReadingProgress): number {
  let latest = Math.max(entry.lastOpenedAt || 0, entry.serverUpdatedAt || 0);
  for (const v of Object.values(entry.scrollByTab || {})) {
    if (v && v.updatedAt > latest) latest = v.updatedAt;
  }
  for (const v of Object.values(entry.rsvpByTab || {})) {
    if (v && v.updatedAt > latest) latest = v.updatedAt;
  }
  for (const v of Object.values(entry.ttsByTab || {})) {
    if (v && v.updatedAt > latest) latest = v.updatedAt;
  }
  return latest;
}

const NOTE_TABS: readonly NoteReadingTab[] = ['ozet', 'super', 'sozlu'];
const pushTimers = new Map<number, number>();

function mergeTabMap<T extends { updatedAt: number }>(
  a?: Partial<Record<NoteReadingTab, T>>,
  b?: Partial<Record<NoteReadingTab, T>>
): Partial<Record<NoteReadingTab, T>> | undefined {
  const out: Partial<Record<NoteReadingTab, T>> = {};
  let hasAny = false;
  for (const t of NOTE_TABS) {
    const va = a?.[t];
    const vb = b?.[t];
    if (va && vb) {
      out[t] = vb.updatedAt >= va.updatedAt ? vb : va;
      hasAny = true;
    } else if (va || vb) {
      out[t] = (va || vb)!;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

function mergeReadingEntry(
  local: TopicReadingProgress,
  remote: TopicReadingProgress
): TopicReadingProgress {
  const localTs = getLatestEntryTimestamp(local);
  const remoteTs = getLatestEntryTimestamp(remote);
  const lastTab =
    remoteTs >= localTs
      ? remote.lastTab ?? local.lastTab
      : local.lastTab ?? remote.lastTab;
  const lastOpenedAt = Math.max(local.lastOpenedAt || 0, remote.lastOpenedAt || 0);
  const serverUpdatedAt = Math.max(local.serverUpdatedAt || 0, remote.serverUpdatedAt || 0);
  const termId = remote.termId ?? local.termId;

  return {
    ...(termId !== undefined ? { termId } : {}),
    topicTitle: remote.topicTitle || local.topicTitle,
    courseName: remote.courseName ?? local.courseName,
    ...(lastTab ? { lastTab } : {}),
    ...(lastOpenedAt > 0 ? { lastOpenedAt } : {}),
    ...(serverUpdatedAt > 0 ? { serverUpdatedAt } : {}),
    ...(mergeTabMap(local.scrollByTab, remote.scrollByTab)
      ? { scrollByTab: mergeTabMap(local.scrollByTab, remote.scrollByTab) }
      : {}),
    ...(mergeTabMap(local.rsvpByTab, remote.rsvpByTab)
      ? { rsvpByTab: mergeTabMap(local.rsvpByTab, remote.rsvpByTab) }
      : {}),
    ...(mergeTabMap(local.ttsByTab, remote.ttsByTab)
      ? { ttsByTab: mergeTabMap(local.ttsByTab, remote.ttsByTab) }
      : {}),
  };
}

function dispatchReadingSynced(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gelengi:reading-progress-synced'));
  }
}

async function pushTopicReadingProgressNow(topicId: number): Promise<void> {
  if (!canSyncReadingProgress()) return;
  const token = getStoredToken();
  const entry = getTopicReadingProgress(topicId);
  if (!getLatestEntryTimestamp(entry)) return;

  const payload = {
    ...(entry.lastTab ? { lastTab: entry.lastTab } : {}),
    ...(entry.lastOpenedAt ? { lastOpenedAt: entry.lastOpenedAt } : {}),
    ...(entry.scrollByTab ? { scrollByTab: entry.scrollByTab } : {}),
    ...(entry.rsvpByTab ? { rsvpByTab: entry.rsvpByTab } : {}),
    ...(entry.ttsByTab ? { ttsByTab: entry.ttsByTab } : {}),
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(`/api/notes/topics/${topicId}/reading-progress`, {
      method: 'PUT',
      headers,
      credentials: 'include',
      keepalive: true,
      body: JSON.stringify(payload),
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      progress?: TopicReadingProgress;
      updated_at_ms?: number;
    };
    if (data.progress || data.updated_at_ms) {
      const map = loadReadingProgressMap();
      const key = String(topicId);
      const remoteMerged: TopicReadingProgress = {
        ...(data.progress || {}),
        ...(data.updated_at_ms ? { serverUpdatedAt: data.updated_at_ms } : {}),
      };
      map[key] = mergeReadingEntry(map[key] || {}, remoteMerged);
      persistReadingProgressMap(map);
      dispatchReadingSynced();
    }
  } catch {
    // Ağ çevrimdışıysa yerel kopya korunur
  }
}

export function scheduleReadingProgressPush(topicId: number, immediate = false): void {
  if (!canSyncReadingProgress() || !Number.isInteger(topicId) || topicId <= 0) return;
  const prevTimer = pushTimers.get(topicId);
  if (prevTimer !== undefined) {
    window.clearTimeout(prevTimer);
    pushTimers.delete(topicId);
  }
  if (immediate) {
    void pushTopicReadingProgressNow(topicId);
    return;
  }
  const timer = window.setTimeout(() => {
    pushTimers.delete(topicId);
    void pushTopicReadingProgressNow(topicId);
  }, 1500);
  pushTimers.set(topicId, timer);
}

export function flushPendingReadingProgressPushes(): void {
  if (!canSyncReadingProgress() || pushTimers.size === 0) return;
  const topicIds = Array.from(pushTimers.keys());
  for (const timer of pushTimers.values()) {
    window.clearTimeout(timer);
  }
  pushTimers.clear();
  for (const topicId of topicIds) {
    void pushTopicReadingProgressNow(topicId);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    flushPendingReadingProgressPushes();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPendingReadingProgressPushes();
    }
  });
}

export interface RemoteReadingProgressItem {
  topic_id: number;
  term_id?: number;
  topic_title?: string;
  course_name?: string;
  last_tab?: NoteReadingTab;
  progress: TopicReadingProgress;
  updated_at_ms: number;
}

export function mergeRemoteReadingProgress(items: RemoteReadingProgressItem[]): void {
  if (!Array.isArray(items) || items.length === 0) return;
  const map = loadReadingProgressMap();
  for (const item of items) {
    if (!item || !Number.isInteger(item.topic_id) || item.topic_id <= 0) continue;
    const key = String(item.topic_id);
    const remoteEntry: TopicReadingProgress = {
      ...(item.progress || {}),
      ...(item.term_id !== undefined ? { termId: item.term_id } : {}),
      ...(item.updated_at_ms ? { serverUpdatedAt: item.updated_at_ms } : {}),
      topicTitle: item.topic_title || item.progress?.topicTitle,
      courseName: item.course_name ?? item.progress?.courseName,
      lastTab: item.progress?.lastTab || item.last_tab,
    };
    map[key] = mergeReadingEntry(map[key] || {}, remoteEntry);
  }
  persistReadingProgressMap(map);
  dispatchReadingSynced();
}

export async function pullAllReadingProgressFromServer(force = false): Promise<void> {
  if (!canSyncReadingProgress()) return;
  const now = Date.now();
  if (!force && pullAllInFlight) return pullAllInFlight;
  if (!force && now - lastPullAllAtMs < 3000) return;

  const task = (async () => {
    try {
      const res = await apiFetch<{ items: RemoteReadingProgressItem[] }>('/api/notes/reading-progress');
      lastPullAllAtMs = Date.now();
      if (Array.isArray(res.items)) {
        mergeRemoteReadingProgress(res.items);
      }
    } catch {
      // Çevrimdışı veya yetkisiz durumda sessizce geç
    } finally {
      pullAllInFlight = null;
    }
  })();

  pullAllInFlight = task;
  return task;
}

export async function pullTopicReadingProgressFromServer(
  topicId: number
): Promise<TopicReadingProgress | null> {
  if (!canSyncReadingProgress() || !Number.isInteger(topicId) || topicId <= 0) return null;
  try {
    const res = await apiFetch<{ progress: TopicReadingProgress | null; updated_at_ms: number }>(
      `/api/notes/topics/${topicId}/reading-progress`
    );
    const map = loadReadingProgressMap();
    const key = String(topicId);
    const localEntry = map[key] || {};
    const localTs = getLatestEntryTimestamp(localEntry);

    if (res.progress) {
      const remoteWithServerTs: TopicReadingProgress = {
        ...res.progress,
        ...(res.updated_at_ms ? { serverUpdatedAt: res.updated_at_ms } : {}),
      };
      const merged = mergeReadingEntry(localEntry, remoteWithServerTs);
      map[key] = merged;
      persistReadingProgressMap(map);
      dispatchReadingSynced();
      if (localTs > (res.updated_at_ms || 0)) {
        scheduleReadingProgressPush(topicId, false);
      }
      return merged;
    }

    if (localTs > 0) {
      scheduleReadingProgressPush(topicId, false);
    }
    return localTs > 0 ? localEntry : null;
  } catch {
    return null;
  }
}

function persistReadingProgressMap(map: Record<string, TopicReadingProgress>): void {
  try {
    const keys = Object.keys(map);
    if (keys.length > MAX_STORED_READING_TOPICS) {
      const sorted = keys
        .sort((a, b) => getLatestEntryTimestamp(map[b]) - getLatestEntryTimestamp(map[a]))
        .slice(0, MAX_STORED_READING_TOPICS);
      const pruned: Record<string, TopicReadingProgress> = {};
      for (const k of sorted) {
        pruned[k] = map[k];
      }
      localStorage.setItem(READING_PROGRESS_KEY, JSON.stringify(pruned));
      return;
    }
    localStorage.setItem(READING_PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function getTopicReadingProgress(topicId: number): TopicReadingProgress {
  const map = loadReadingProgressMap();
  return map[String(topicId)] || {};
}

export function recordTopicOpened(
  topicId: number,
  meta: { topicTitle: string; courseName?: string; termId?: number }
): void {
  const map = loadReadingProgressMap();
  const key = String(topicId);
  const current = map[key] || {};
  map[key] = {
    ...current,
    ...(meta.termId !== undefined ? { termId: meta.termId } : {}),
    topicTitle: meta.topicTitle || current.topicTitle,
    courseName: meta.courseName ?? current.courseName,
    lastOpenedAt: Date.now(),
  };
  persistReadingProgressMap(map);
  dispatchReadingSynced();
  scheduleReadingProgressPush(topicId, true);
}

export function saveTopicScrollProgress(
  topicId: number,
  tab: NoteReadingTab,
  scrollY: number,
  ratio: number,
  meta?: { topicTitle?: string; courseName?: string }
): void {
  const map = loadReadingProgressMap();
  const key = String(topicId);
  const current = map[key] || {};
  const clampedScroll = Math.max(0, Math.round(scrollY));
  const clampedRatio = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  map[key] = {
    ...current,
    topicTitle: meta?.topicTitle || current.topicTitle,
    courseName: meta?.courseName ?? current.courseName,
    lastTab: tab,
    scrollByTab: {
      ...(current.scrollByTab || {}),
      [tab]: {
        scrollY: clampedScroll,
        ratio: clampedRatio,
        updatedAt: Date.now(),
      },
    },
  };
  persistReadingProgressMap(map);
  scheduleReadingProgressPush(topicId);
}

export function clearTopicScrollProgress(topicId: number, tab: NoteReadingTab): void {
  const map = loadReadingProgressMap();
  const key = String(topicId);
  const current = map[key];
  if (!current?.scrollByTab?.[tab]) return;
  map[key] = {
    ...current,
    lastTab: tab,
    scrollByTab: {
      ...(current.scrollByTab || {}),
      [tab]: {
        scrollY: 0,
        ratio: 0,
        updatedAt: Date.now(),
      },
    },
  };
  persistReadingProgressMap(map);
  scheduleReadingProgressPush(topicId, true);
}

export function saveTopicRsvpProgress(
  topicId: number,
  tab: NoteReadingTab,
  wordIndex: number,
  totalWords: number,
  meta?: { topicTitle?: string; courseName?: string }
): void {
  const map = loadReadingProgressMap();
  const key = String(topicId);
  const current = map[key] || {};
  const safeTotal = Math.max(1, Math.round(totalWords));
  const safeIdx = Math.max(0, Math.min(safeTotal - 1, Math.round(wordIndex)));
  map[key] = {
    ...current,
    topicTitle: meta?.topicTitle || current.topicTitle,
    courseName: meta?.courseName ?? current.courseName,
    lastTab: tab,
    rsvpByTab: {
      ...(current.rsvpByTab || {}),
      [tab]: {
        wordIndex: safeIdx,
        totalWords: safeTotal,
        updatedAt: Date.now(),
      },
    },
  };
  persistReadingProgressMap(map);
  scheduleReadingProgressPush(topicId);
}

export function saveTopicTtsProgress(
  topicId: number,
  tab: NoteReadingTab,
  positionSec: number,
  durationSec: number,
  meta?: { topicTitle?: string; courseName?: string },
  immediate = false
): void {
  const map = loadReadingProgressMap();
  const key = String(topicId);
  const current = map[key] || {};
  const safePos = Math.max(0, Number.isFinite(positionSec) ? Number(positionSec.toFixed(2)) : 0);
  const safeDur = Math.max(0, Number.isFinite(durationSec) ? Number(durationSec.toFixed(2)) : 0);
  map[key] = {
    ...current,
    topicTitle: meta?.topicTitle || current.topicTitle,
    courseName: meta?.courseName ?? current.courseName,
    lastTab: tab,
    ttsByTab: {
      ...(current.ttsByTab || {}),
      [tab]: {
        positionSec: safePos,
        durationSec: safeDur,
        updatedAt: Date.now(),
      },
    },
  };
  persistReadingProgressMap(map);
  scheduleReadingProgressPush(topicId, immediate);
}

export function getLastStudiedTopic(): LastStudiedTopic | null {
  const map = loadReadingProgressMap();
  let bestId: number | null = null;
  let bestEntry: TopicReadingProgress | null = null;
  let bestTs = 0;

  for (const [key, entry] of Object.entries(map)) {
    const id = Number(key);
    if (!Number.isInteger(id) || id <= 0 || !entry) continue;
    const ts = getLatestEntryTimestamp(entry);
    if (ts > bestTs) {
      bestTs = ts;
      bestId = id;
      bestEntry = entry;
    }
  }

  if (bestId === null || !bestEntry || bestTs <= 0) return null;

  const lastTab: NoteReadingTab = bestEntry.lastTab || 'ozet';
  const scrollEntry = bestEntry.scrollByTab?.[lastTab];
  const scrollPct =
    scrollEntry && (scrollEntry.scrollY >= 180 || scrollEntry.ratio >= 0.03)
      ? Math.max(1, Math.min(99, Math.round(scrollEntry.ratio * 100)))
      : null;

  const rsvpEntry = bestEntry.rsvpByTab?.[lastTab];
  const rsvpPct =
    rsvpEntry && rsvpEntry.totalWords > 1 && rsvpEntry.wordIndex > 0
      ? Math.max(1, Math.min(100, Math.round((rsvpEntry.wordIndex / (rsvpEntry.totalWords - 1)) * 100)))
      : null;

  const ttsEntry = bestEntry.ttsByTab?.[lastTab];
  const ttsPositionSec =
    ttsEntry && ttsEntry.positionSec >= 2 ? Math.round(ttsEntry.positionSec) : null;
  const ttsPct =
    ttsEntry && ttsEntry.positionSec >= 2 && ttsEntry.durationSec > 0
      ? Math.max(1, Math.min(100, Math.round((ttsEntry.positionSec / ttsEntry.durationSec) * 100)))
      : null;

  return {
    topicId: bestId,
    ...(bestEntry.termId !== undefined ? { termId: bestEntry.termId } : {}),
    topicTitle: bestEntry.topicTitle || `Konu #${bestId}`,
    courseName: bestEntry.courseName,
    lastTab,
    scrollPct,
    rsvpPct,
    ttsPct,
    ttsPositionSec,
    updatedAt: bestTs,
  };
}

export function getRsvpPrefs(): RsvpPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(RSVP_PREFS_KEY) || '{}') as Partial<RsvpPrefs>;
    const wpm = typeof raw.wpm === 'number' ? Math.max(120, Math.min(750, raw.wpm)) : 300;
    const chunkSize: 1 | 2 = raw.chunkSize === 2 ? 2 : 1;
    const orpHighlight = raw.orpHighlight !== false;
    return { wpm, chunkSize, orpHighlight };
  } catch {
    return { wpm: 300, chunkSize: 1, orpHighlight: true };
  }
}

export function saveRsvpPrefs(prefs: RsvpPrefs): void {
  try {
    localStorage.setItem(
      RSVP_PREFS_KEY,
      JSON.stringify({
        wpm: Math.max(120, Math.min(750, Math.round(prefs.wpm))),
        chunkSize: prefs.chunkSize === 2 ? 2 : 1,
        orpHighlight: Boolean(prefs.orpHighlight),
      })
    );
  } catch {
    // ignore storage quota errors
  }
}
