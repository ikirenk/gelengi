import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Flame,
  ListFilter,
  Play,
  Plus,
  Search,
  Shuffle,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { CardOriginBadge } from '../components/CardOriginBadge';
import { MockExamModal } from '../components/MockExamModal';
import {
  canUserVerifyTerm,
  getAnonBookmarks,
  getAnonSm2Map,
  getAnonTopicProgress,
  recordAnonActivity,
  recordAnonMistake,
  setAnonSm2State,
  toggleAnonBookmark,
} from '../storage';
import type { Deck, Flashcard, Term, User } from '../types';

interface Props {
  user: User | null;
  activeTerm: Term | null;
  onOpenTopic: (topicId: number) => void;
}

interface FlashcardStats {
  total: number;
  new_count: number;
  young_count: number;
  mature_count: number;
  due_today: number;
  due_reviews: number;
  due_tomorrow: number;
  due_7d: number;
  avg_ease: number;
  upcoming_7d: Array<{ day_offset: number; label: string; due_count: number }>;
}

function previewSm2Interval(qualityChoice: 1 | 2 | 3 | 4, ease = 2.5, interval = 0, reps = 0): number {
  const qMap: Record<number, number> = { 1: 1, 2: 3, 3: 4, 4: 5 };
  const q = qMap[qualityChoice] ?? 4;
  if (q < 3) return 1;
  if (reps === 0) return 1;
  if (reps === 1) return 6;
  return Math.max(1, Math.round(interval * ease));
}

const PAGE_SIZE = 5;
const STUDY_BATCH_SIZE = 5;

export const FlashcardsPage: React.FC<Props> = ({ user, activeTerm, onOpenTopic }) => {
  const [decks, setDecks] = useState<Deck[]>([]);
  const [selectedDeck, setSelectedDeck] = useState<Deck | null>(null);
  const [stats, setStats] = useState<FlashcardStats | null>(null);
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [listPage, setListPage] = useState(0);
  const [listTotal, setListTotal] = useState(0);
  const [listStatus, setListStatus] = useState<'all' | 'unverified' | 'verified' | 'disputed'>('all');
  const [listSearch, setListSearch] = useState('');
  const [listLoading, setListLoading] = useState(false);

  const [studyQueue, setStudyQueue] = useState<Flashcard[]>([]);
  const [studyBaseUrl, setStudyBaseUrl] = useState('');
  const [studyTitle, setStudyTitle] = useState('');
  const [solvedCount, setSolvedCount] = useState(0);
  const [studyTotal, setStudyTotal] = useState(0);
  const [hasMoreStudy, setHasMoreStudy] = useState(false);
  const [showAnswer, setShowAnswer] = useState(false);
  const [onlyStudied, setOnlyStudied] = useState(true);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const prefetchingRef = useRef(false);

  // QA / Mod kart kontrol & deste değiştirme
  const [verifyNote, setVerifyNote] = useState<Record<number, string>>({});
  const [moveTarget, setMoveTarget] = useState<Record<number, number>>({});
  const [feedback, setFeedback] = useState('');
  const [mockExamOpen, setMockExamOpen] = useState(false);
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<number>>(new Set());

  // Yeni kart ekleme
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');
  const [newExplanation, setNewExplanation] = useState('');
  const [newExamPeriod, setNewExamPeriod] = useState('');
  const [newSimilarTo, setNewSimilarTo] = useState('');
  const [showAddCard, setShowAddCard] = useState(false);

  // JSON / APKG içe aktarma
  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState('');
  const [apkgUploading, setApkgUploading] = useState(false);

  const loadStats = async (deckList: Deck[]) => {
    if (!activeTerm) return;
    if (user) {
      const res = await apiFetch<FlashcardStats>(`/api/flashcards/stats?termId=${activeTerm.id}`);
      setStats(res);
      return;
    }
    const total = deckList.reduce((acc, d) => acc + (d.total_cards || 0), 0);
    const anonMap = getAnonSm2Map();
    const entries = Object.values(anonMap);
    const now = new Date();
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    let young = 0;
    let mature = 0;
    let dueRev = 0;
    let dueTomorrow = 0;
    let due7 = 0;
    let easeSum = 0;
    const buckets = [0, 0, 0, 0, 0, 0, 0];

    for (const s of entries) {
      if (s.interval_days >= 21) mature += 1;
      else young += 1;
      easeSum += s.ease_factor || 2.5;
      const due = new Date(s.due_at);
      if (due <= now) dueRev += 1;
      const diffDays = Math.floor((due.getTime() - todayEnd.getTime()) / (24 * 60 * 60 * 1000)) + 1;
      const clamped = Math.max(0, diffDays);
      if (clamped === 1) dueTomorrow += 1;
      if (clamped <= 6) {
        due7 += 1;
        buckets[clamped] += 1;
      }
    }
    const reviewed = Math.min(total, entries.length);
    const newCount = Math.max(0, total - reviewed);
    setStats({
      total,
      new_count: newCount,
      young_count: young,
      mature_count: mature,
      due_today: newCount + dueRev,
      due_reviews: dueRev,
      due_tomorrow: dueTomorrow,
      due_7d: due7,
      avg_ease: reviewed > 0 ? Number((easeSum / reviewed).toFixed(2)) : 2.5,
      upcoming_7d: buckets.map((cnt, idx) => ({
        day_offset: idx,
        label: idx === 0 ? 'Bugün' : idx === 1 ? 'Yarın' : `+${idx}g`,
        due_count: cnt,
      })),
    });
  };

  const loadDecks = async () => {
    if (!activeTerm) return;
    const res = await apiFetch<{ decks: Deck[] }>(`/api/flashcards/decks?term_id=${activeTerm.id}`);
    setDecks(res.decks);
    setSelectedDeck((prev) =>
      prev && res.decks.some((d) => d.id === prev.id) ? prev : res.decks[0] || null
    );
    loadStats(res.decks).catch(() => undefined);
  };

  useEffect(() => {
    if (user) {
      apiFetch<{ ids: { flashcard: number[] } }>('/api/notes/bookmarks')
        .then((res) => setBookmarkedIds(new Set(res.ids.flashcard)))
        .catch(() => undefined);
    } else {
      setBookmarkedIds(new Set(getAnonBookmarks().flashcard));
    }
  }, [user?.id]);

  const toggleCardStar = async (cardId: number) => {
    if (user) {
      try {
        const res = await apiFetch<{ bookmarked: boolean }>('/api/notes/bookmarks/toggle', {
          method: 'POST',
          body: JSON.stringify({ item_type: 'flashcard', item_id: cardId }),
        });
        setBookmarkedIds((prev) => {
          const next = new Set(prev);
          if (res.bookmarked) next.add(cardId);
          else next.delete(cardId);
          return next;
        });
      } catch {
        // ignore
      }
      return;
    }
    const nowStarred = toggleAnonBookmark('flashcard', cardId);
    setBookmarkedIds((prev) => {
      const next = new Set(prev);
      if (nowStarred) next.add(cardId);
      else next.delete(cardId);
      return next;
    });
  };

  const loadDeckCards = async (
    deckId: number,
    page = listPage,
    status = listStatus,
    search = listSearch
  ) => {
    setListLoading(true);
    try {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      });
      if (status !== 'all') params.set('status', status);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiFetch<{ deck: Deck; cards: Flashcard[]; total: number }>(
        `/api/flashcards/decks/${deckId}/cards?${params.toString()}`
      );
      setCards(res.cards);
      setListTotal(res.total);
    } finally {
      setListLoading(false);
    }
  };

  useEffect(() => {
    setSelectedDeck(null);
    setCards([]);
    setListOpen(false);
    setListPage(0);
    setStudyQueue([]);
    setStudyBaseUrl('');
    loadDecks().catch(() => undefined);
  }, [user, activeTerm?.id]);

  useEffect(() => {
    setListOpen(false);
    setListPage(0);
    setListStatus('all');
    setListSearch('');
    setCards([]);
    setListTotal(0);
  }, [selectedDeck?.id]);

  useEffect(() => {
    if (selectedDeck && listOpen) {
      loadDeckCards(selectedDeck.id, listPage, listStatus, listSearch).catch(() => undefined);
    }
  }, [selectedDeck?.id, listOpen, listPage, listStatus, listSearch]);

  const beginStudySession = async (baseUrl: string, label: string, emptyMessage: string) => {
    setFeedback('');
    seenIdsRef.current = new Set();
    prefetchingRef.current = false;
    const res = await apiFetch<{
      cards: Flashcard[];
      total_matching: number;
      has_more: boolean;
    }>(`${baseUrl}&limit=${STUDY_BATCH_SIZE}`);

    if (res.cards.length === 0) {
      setFeedback(emptyMessage);
      return;
    }

    res.cards.forEach((c) => seenIdsRef.current.add(c.id));
    setStudyBaseUrl(baseUrl);
    setStudyTitle(label);
    setStudyQueue(res.cards);
    setSolvedCount(0);
    setStudyTotal(res.total_matching || res.cards.length);
    setHasMoreStudy(Boolean(res.has_more));
    setShowAnswer(false);
  };

  const prefetchNextBatch = async (baseUrl: string): Promise<Flashcard[]> => {
    if (prefetchingRef.current || !baseUrl) return [];
    prefetchingRef.current = true;
    try {
      const excludeParam = Array.from(seenIdsRef.current).join(',');
      const res = await apiFetch<{
        cards: Flashcard[];
        has_more: boolean;
      }>(`${baseUrl}&limit=${STUDY_BATCH_SIZE}&excludeIds=${excludeParam}`);
      const fresh = res.cards.filter((c) => !seenIdsRef.current.has(c.id));
      fresh.forEach((c) => seenIdsRef.current.add(c.id));
      setHasMoreStudy(Boolean(res.has_more) && fresh.length > 0);
      if (fresh.length > 0) {
        setStudyQueue((prev) => [...prev, ...fresh]);
      }
      return fresh;
    } finally {
      prefetchingRef.current = false;
    }
  };

  const buildStudiedFilterParam = (): string | null => {
    if (!onlyStudied) return '';
    if (user) return '&studiedOnly=true';

    const anonMap = getAnonTopicProgress();
    const completedIds = Object.entries(anonMap)
      .filter(([, status]) => status === 'completed')
      .map(([id]) => Number(id));
    if (completedIds.length === 0) {
      setFeedback(
        'Henüz "Notunu Okudum" (Tamamlandı) işaretlediğin bir konu yok. Ders Programından okuduğun konuları işaretle veya yukarıdaki filtreyi kapat.'
      );
      return null;
    }
    return `&topicIds=${completedIds.join(',')}`;
  };

  const startStudyDeck = async (deckId: number, label: string) => {
    const studiedParam = buildStudiedFilterParam();
    if (studiedParam === null) return;
    await beginStudySession(
      `/api/flashcards/study?deckId=${deckId}${studiedParam}`,
      onlyStudied ? `${label} (Okuduklarım)` : label,
      onlyStudied
        ? 'Bu destede tamamladığın konulara bağlı tekrar bekleyen kart yok.'
        : 'Bu destede şu an tekrar bekleyen kart yok.'
    );
  };

  const startStudyWholeTerm = async () => {
    if (!activeTerm) return;
    const studiedParam = buildStudiedFilterParam();
    if (studiedParam === null) return;
    await beginStudySession(
      `/api/flashcards/study?termId=${activeTerm.id}&shuffle=true&includeAll=true${studiedParam}`,
      onlyStudied
        ? `${activeTerm.name} — Karışık Anki (Okuduklarım)`
        : `${activeTerm.name} — Karışık Anki (Tüm Konular)`,
      onlyStudied
        ? 'Tamamladığın konulara bağlı flashcard bulunamadı. Ders Programından konu işaretle veya tüm konuları aç.'
        : 'Bu dönem/staj için henüz flashcard eklenmemiş.'
    );
  };

  const startStudyDifficult = async () => {
    if (!activeTerm) return;
    setFeedback('');
    if (user) {
      await beginStudySession(
        `/api/flashcards/study?termId=${activeTerm.id}&difficultOnly=true&shuffle=true`,
        `${activeTerm.name} — Zorlandıklarım`,
        'Zorlandığın (Tekrar / Zor veya düşük ease) kart bulunmuyor.'
      );
      return;
    }
    const anonMap = getAnonSm2Map();
    const diffSet = new Set(
      Object.entries(anonMap)
        .filter(([, s]) => s.ease_factor < 2.1 || s.interval_days <= 1)
        .map(([id]) => Number(id))
    );
    if (diffSet.size === 0) {
      setFeedback('Zorlandığın (Tekrar / Zor) işaretli kart henüz yok.');
      return;
    }
    const res = await apiFetch<{ cards: Flashcard[] }>(
      `/api/flashcards/study?termId=${activeTerm.id}&includeAll=true&shuffle=true&limit=120`
    );
    const filtered = res.cards.filter((c) => diffSet.has(c.id));
    if (filtered.length === 0) {
      setFeedback('Bu dönemde zorlandığın kart bulunamadı.');
      return;
    }
    seenIdsRef.current = new Set(filtered.map((c) => c.id));
    setStudyBaseUrl('');
    setStudyTitle(`${activeTerm.name} — Zorlandıklarım`);
    setStudyQueue(filtered);
    setSolvedCount(0);
    setStudyTotal(filtered.length);
    setHasMoreStudy(false);
    setShowAnswer(false);
  };

  const rateCard = async (card: Flashcard, quality: 1 | 2 | 3 | 4) => {
    const anonMap = getAnonSm2Map();
    const prev = anonMap[card.id];
    const res = await apiFetch<{
      review: { ease_factor: number; interval_days: number; repetitions: number; due_at: string };
    }>(`/api/flashcards/cards/${card.id}/review`, {
      method: 'POST',
      body: JSON.stringify({
        quality,
        prev_ease: prev?.ease_factor ?? card.ease_factor,
        prev_interval: prev?.interval_days ?? card.interval_days,
        prev_reps: prev?.repetitions ?? card.repetitions,
      }),
    });

    if (!user) {
      setAnonSm2State(card.id, res.review);
      recordAnonActivity('card', 1);
      if (quality === 1) {
        recordAnonMistake('flashcard', card.id, {
          prompt: card.front,
          answer: card.back,
          explanation: card.explanation,
          topic_id: card.topic_id,
          topic_title: card.topic_title,
        });
      }
    }

    loadStats(decks).catch(() => undefined);

    setShowAnswer(false);
    const remaining = studyQueue.slice(1);
    setSolvedCount((c) => c + 1);
    setStudyQueue(remaining);

    if (remaining.length === 0) {
      if (hasMoreStudy && studyBaseUrl) {
        const fetched = await prefetchNextBatch(studyBaseUrl);
        if (fetched.length > 0) return;
      }
      setStudyQueue([]);
      setStudyBaseUrl('');
      setFeedback('Çalışma turu tamamlandı.');
      if (selectedDeck && listOpen) loadDeckCards(selectedDeck.id);
      loadDecks();
      return;
    }

    if (remaining.length <= 3 && hasMoreStudy && studyBaseUrl) {
      prefetchNextBatch(studyBaseUrl).catch(() => undefined);
    }
  };

  const verifyCard = async (cardId: number, status: 'verified' | 'disputed' | 'unverified') => {
    setFeedback('');
    try {
      const res = await apiFetch<{ card: Flashcard }>(`/api/flashcards/cards/${cardId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({
          answer_status: status,
          verification_note: verifyNote[cardId] || '',
        }),
      });
      setCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, ...res.card } : c)));
      loadDecks();
      setFeedback('Kart durumu güncellendi.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Doğrulama başarısız.');
    }
  };

  const moveCard = async (cardId: number) => {
    const targetId = moveTarget[cardId];
    if (!targetId) return;
    setFeedback('');
    try {
      await apiFetch(`/api/flashcards/cards/${cardId}/move`, {
        method: 'PATCH',
        body: JSON.stringify({ target_deck_id: targetId }),
      });
      setFeedback('Kart seçilen desteye taşındı.');
      if (selectedDeck && listOpen) loadDeckCards(selectedDeck.id);
      loadDecks();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Taşıma başarısız.');
    }
  };

  const createCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDeck) return;
    await apiFetch('/api/flashcards/cards', {
      method: 'POST',
      body: JSON.stringify({
        deck_id: selectedDeck.id,
        front: newFront,
        back: newBack,
        explanation: newExplanation,
        exam_period: newExamPeriod,
        similar_to_period: newSimilarTo,
        source_type: 'cikmis',
      }),
    });
    setNewFront('');
    setNewBack('');
    setNewExplanation('');
    setNewExamPeriod('');
    setNewSimilarTo('');
    setShowAddCard(false);
    if (listOpen) loadDeckCards(selectedDeck.id);
    loadDecks();
  };

  const handleApkgUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedDeck) return;
    setApkgUploading(true);
    setFeedback('');
    try {
      const form = new FormData();
      form.append('deck_id', String(selectedDeck.id));
      form.append('file', file);
      const res = await apiFetch<{
        imported_cards: number;
        matched_topics: number;
        detected_periods: string[];
      }>('/api/flashcards/import-apkg', {
        method: 'POST',
        body: form,
      });
      const periodNote =
        res.detected_periods.length > 0 ? ` (${res.detected_periods.join(', ')})` : '';
      setFeedback(
        `${res.imported_cards} kart .apkg paketinden aktarıldı${periodNote}; ${res.matched_topics} kart konularla eşleşti.`
      );
      if (listOpen) loadDeckCards(selectedDeck.id);
      loadDecks();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : '.apkg içe aktarılamadı.');
    } finally {
      setApkgUploading(false);
    }
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDeck) return;
    try {
      const parsed = JSON.parse(importJson) as { cards?: unknown[] } | unknown[];
      const cardList = Array.isArray(parsed) ? parsed : parsed.cards;
      await apiFetch('/api/flashcards/import', {
        method: 'POST',
        body: JSON.stringify({ deck_id: selectedDeck.id, cards: cardList }),
      });
      setImportOpen(false);
      setImportJson('');
      if (listOpen) loadDeckCards(selectedDeck.id);
      loadDecks();
      setFeedback('Kartlar içe aktarıldı.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'JSON biçimi hatalı.');
    }
  };

  const canVerify = selectedDeck ? canUserVerifyTerm(user, selectedDeck.term_id) : false;

  useEffect(() => {
    if (studyQueue.length === 0) return;
    const current = studyQueue[0];
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!showAnswer) setShowAnswer(true);
      } else if (e.key === 'Escape') {
        setStudyQueue([]);
        setStudyBaseUrl('');
        loadDecks().catch(() => undefined);
      } else if (showAnswer && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        rateCard(current, Number(e.key) as 1 | 2 | 3 | 4).catch(() => undefined);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [studyQueue, showAnswer]);

  if (studyQueue.length > 0) {
    const current = studyQueue[0];
    const displayTotal = Math.max(studyTotal, solvedCount + studyQueue.length);
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-xs shadow-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
          <span className="font-semibold text-stone-700 dark:text-stone-200">
            {studyTitle} — Kart {solvedCount + 1} / {displayTotal}{' '}
            <span className="font-normal text-stone-500">({current.deck_name})</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setStudyQueue([]);
              setStudyBaseUrl('');
              loadDecks().catch(() => undefined);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
          >
            <X className="h-3.5 w-3.5" />
            Oturumu Bitir
          </button>
        </div>

        {stats && stats.total > 0 && (
          <div className="grid grid-cols-4 gap-2 text-center text-[11px]">
            <div className="rounded-xl bg-sky-50 px-2 py-1.5 dark:bg-sky-950/40">
              <div className="text-sky-700 dark:text-sky-300">Yeni</div>
              <div className="font-extrabold text-sky-900 dark:text-sky-100">{stats.new_count}</div>
            </div>
            <div className="rounded-xl bg-amber-50 px-2 py-1.5 dark:bg-amber-950/40">
              <div className="text-amber-700 dark:text-amber-300">Genç (&lt;21g)</div>
              <div className="font-extrabold text-amber-900 dark:text-amber-100">{stats.young_count}</div>
            </div>
            <div className="rounded-xl bg-emerald-50 px-2 py-1.5 dark:bg-emerald-950/40">
              <div className="text-emerald-700 dark:text-emerald-300">Olgun (≥21g)</div>
              <div className="font-extrabold text-emerald-900 dark:text-emerald-100">{stats.mature_count}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-2 py-1.5 dark:bg-stone-800">
              <div className="text-stone-600 dark:text-stone-400">Bugün Tekrar</div>
              <div className="font-extrabold text-stone-900 dark:text-stone-100">{stats.due_reviews}</div>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm dark:border-stone-800 dark:bg-clinic-darkSurface">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <CardOriginBadge card={current} />
              {(() => {
                const anonPrev = !user ? getAnonSm2Map()[current.id] : undefined;
                const reps = anonPrev?.repetitions ?? current.repetitions ?? 0;
                const ivl = anonPrev?.interval_days ?? current.interval_days ?? 0;
                const ease = anonPrev?.ease_factor ?? current.ease_factor ?? 2.5;
                const maturity = reps === 0 ? 'Yeni Kart' : ivl >= 21 ? `Olgun (${ivl}g)` : `Genç (${ivl}g)`;
                return (
                  <span className="inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-300">
                    <Clock className="h-3 w-3" />
                    {maturity} · {ease.toFixed(2)}x
                  </span>
                );
              })()}
              {current.topic_id && (
                <button
                  type="button"
                  onClick={() => onOpenTopic(current.topic_id!)}
                  title={current.topic_title || 'Konu özeti'}
                  className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 font-semibold text-clinic-teal hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-800 dark:text-emerald-400"
                >
                  <BookOpen className="h-3 w-3" />
                  {current.topic_title ? `${current.topic_title} · Konu Özetine Git` : 'Konu Özetine Git'}
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleCardStar(current.id)}
                title={bookmarkedIds.has(current.id) ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                className={`rounded-lg border p-1 transition ${
                  bookmarkedIds.has(current.id)
                    ? 'border-amber-300 bg-amber-50 text-amber-500 dark:border-amber-800 dark:bg-amber-950/40'
                    : 'border-stone-200 text-stone-400 hover:text-amber-500 dark:border-stone-700'
                }`}
              >
                <Star className="h-3.5 w-3.5" fill={bookmarkedIds.has(current.id) ? 'currentColor' : 'none'} />
              </button>
              <span
                className={`rounded-md px-2 py-0.5 font-semibold ${
                  current.answer_status === 'verified'
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : current.answer_status === 'disputed'
                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                {current.answer_status === 'verified'
                  ? 'Kontrol Edildi'
                  : current.answer_status === 'disputed'
                    ? 'Tartışmalı'
                    : 'Kontrol Bekliyor'}
              </span>
            </div>
          </div>

          <h2 className="text-lg font-bold leading-snug">{current.front}</h2>

          {!showAnswer ? (
            <button
              type="button"
              onClick={() => setShowAnswer(true)}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-clinic-teal py-3 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              <Eye className="h-4 w-4" />
              Cevabı Göster
            </button>
          ) : (
            <div className="mt-6 space-y-4 border-t border-stone-200 pt-4 dark:border-stone-700">
              <div>
                <div className="text-xs font-semibold uppercase text-stone-500">Cevap</div>
                <p className="mt-1 text-base font-bold text-clinic-teal dark:text-emerald-400">{current.back}</p>
              </div>
              {current.explanation && (
                <p className="rounded-xl bg-stone-50 p-3 text-xs text-stone-700 dark:bg-stone-900 dark:text-stone-300">
                  {current.explanation}
                </p>
              )}

              {(() => {
                const anonPrev = !user ? getAnonSm2Map()[current.id] : undefined;
                const e = anonPrev?.ease_factor ?? current.ease_factor ?? 2.5;
                const ivl = anonPrev?.interval_days ?? current.interval_days ?? 0;
                const reps = anonPrev?.repetitions ?? current.repetitions ?? 0;
                return (
                  <div className="grid grid-cols-4 gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => rateCard(current, 1)}
                      className="rounded-xl bg-rose-100 py-2.5 text-xs font-bold text-rose-800 hover:bg-rose-200 dark:bg-rose-950/70 dark:text-rose-200"
                    >
                      Tekrar (1g)
                    </button>
                    <button
                      type="button"
                      onClick={() => rateCard(current, 2)}
                      className="rounded-xl bg-amber-100 py-2.5 text-xs font-bold text-amber-800 hover:bg-amber-200 dark:bg-amber-950/70 dark:text-amber-200"
                    >
                      Zor ({previewSm2Interval(2, e, ivl, reps)}g)
                    </button>
                    <button
                      type="button"
                      onClick={() => rateCard(current, 3)}
                      className="rounded-xl bg-emerald-100 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-200"
                    >
                      İyi ({previewSm2Interval(3, e, ivl, reps)}g)
                    </button>
                    <button
                      type="button"
                      onClick={() => rateCard(current, 4)}
                      className="rounded-xl bg-sky-100 py-2.5 text-xs font-bold text-sky-800 hover:bg-sky-200 dark:bg-sky-950/70 dark:text-sky-200"
                    >
                      Kolay ({previewSm2Interval(4, e, ivl, reps)}g)
                    </button>
                  </div>
                );
              })()}
              <div className="text-center text-[11px] text-stone-400">
                Kısayol: Space Cevabı Göster · 1-4 Puanla · Esc Oturumu Bitir
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">
          {activeTerm ? `${activeTerm.name} — Flashcardlar` : 'Çıkmış Flashcardlar'}
        </h1>
        <p className="text-xs text-stone-600 dark:text-stone-400">
          Varsayılan olarak yalnız Ders Programında &quot;Notunu Okudum&quot; işaretlediğin konulardan kart gelir; istersen aşağıdaki seçeneği kapatıp tüm konuları çalışabilirsin.
        </p>
      </div>

      {/* Tamamlanan Konu Filtresi */}
      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div>
          <div className="font-bold text-stone-900 dark:text-stone-100">
            Yalnızca tamamladığım (Notunu Okudum) konuları sor
          </div>
          <div className="text-[11px] text-stone-500 dark:text-stone-400">
            {onlyStudied
              ? 'Açık: Sadece okuduğun konulara ait kartlar sorulur.'
              : 'Kapalı: Okumadığın konular dahil tüm kart havuzundan sorulur.'}
          </div>
        </div>
        <input
          type="checkbox"
          checked={onlyStudied}
          onChange={(e) => setOnlyStudied(e.target.checked)}
          className="h-4 w-4 accent-clinic-teal"
        />
      </label>

      {/* Çalışma Modları */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={startStudyWholeTerm}
          className="flex items-center gap-3 rounded-2xl bg-clinic-teal p-4 text-left text-white shadow-sm hover:bg-emerald-800"
        >
          <Shuffle className="h-5 w-5 shrink-0" />
          <div>
            <div className="text-xs font-bold">
              Bütün {activeTerm?.kind === 'staj' ? 'Stajı' : 'Dönemi'} Karışık Çalış (Anki)
            </div>
            <div className="text-[11px] text-emerald-100">
              {onlyStudied ? 'Tamamladığın konulardaki tüm kartları karıştırır' : 'Seçili alandaki tüm kartları karıştırır'}
            </div>
          </div>
        </button>

        <button
          type="button"
          disabled={!selectedDeck}
          onClick={() => selectedDeck && startStudyDeck(selectedDeck.id, selectedDeck.name)}
          className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white p-4 text-left hover:border-clinic-teal disabled:opacity-50 dark:border-stone-800 dark:bg-clinic-darkSurface"
        >
          <Play className="h-5 w-5 shrink-0 text-clinic-teal" />
          <div>
            <div className="text-xs font-bold">Seçili Desteyi Çalış (SM-2)</div>
            <div className="text-[11px] text-stone-500">
              {selectedDeck
                ? `${selectedDeck.name} (${selectedDeck.due_count} bekliyor${onlyStudied ? ' · okuduklarım' : ''})`
                : 'Deste seç'}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={startStudyDifficult}
          className="flex items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50/70 p-4 text-left hover:border-rose-400 dark:border-rose-900 dark:bg-rose-950/30"
        >
          <Flame className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
          <div>
            <div className="text-xs font-bold text-rose-900 dark:text-rose-200">Zorlandığım Kartlar</div>
            <div className="text-[11px] text-rose-700 dark:text-rose-300">
              Tekrar / Zor dediğin kartları çalıştırır
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMockExamOpen(true)}
          className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-left hover:border-amber-400 dark:border-amber-900 dark:bg-amber-950/30"
        >
          <Award className="h-5 w-5 shrink-0 text-clinic-amber" />
          <div>
            <div className="text-xs font-bold text-amber-900 dark:text-amber-200">Süreli Deneme Sınavı</div>
            <div className="text-[11px] text-amber-700 dark:text-amber-300">
              20–50 kartlık süreli test &amp; zayıf konu analizi
            </div>
          </div>
        </button>
      </div>

      <MockExamModal
        open={mockExamOpen}
        onClose={() => setMockExamOpen(false)}
        activeTerm={activeTerm}
        onOpenTopic={onOpenTopic}
      />

      {feedback && (
        <div className="rounded-xl bg-emerald-50 px-4 py-2 text-xs font-semibold text-clinic-teal dark:bg-emerald-950/50">
          {feedback}
        </div>
      )}

      {/* Spaced Repetition İstatistikleri ve Tekrar Takvimi */}
      {stats && stats.total > 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-stone-800 dark:text-stone-200">
              <BarChart3 className="h-4 w-4 text-clinic-teal" />
              Spaced Repetition İstatistikleri &amp; Scheduling
            </span>
            <span className="text-[11px] text-stone-500">
              Ort. Kolaylık: <strong>{stats.avg_ease.toFixed(2)}x</strong> · 7 gün içinde tekrar: <strong>{stats.due_7d}</strong>
            </span>
          </div>

          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-sky-50 px-3 py-2 dark:bg-sky-950/40">
              <div className="text-[11px] text-sky-700 dark:text-sky-300">Yeni Kart</div>
              <div className="text-base font-extrabold text-sky-900 dark:text-sky-100">{stats.new_count}</div>
            </div>
            <div className="rounded-xl bg-amber-50 px-3 py-2 dark:bg-amber-950/40">
              <div className="text-[11px] text-amber-700 dark:text-amber-300">Genç (&lt;21g)</div>
              <div className="text-base font-extrabold text-amber-900 dark:text-amber-100">{stats.young_count}</div>
            </div>
            <div className="rounded-xl bg-emerald-50 px-3 py-2 dark:bg-emerald-950/40">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Olgun (≥21g)</div>
              <div className="text-base font-extrabold text-emerald-900 dark:text-emerald-100">{stats.mature_count}</div>
            </div>
            <div className="rounded-xl bg-stone-100 px-3 py-2 dark:bg-stone-800">
              <div className="text-[11px] text-stone-600 dark:text-stone-400">Bugün Tekrar</div>
              <div className="text-base font-extrabold text-stone-900 dark:text-stone-100">{stats.due_reviews}</div>
            </div>
          </div>

          {/* 7 Günlük Scheduling Dağılımı */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold text-stone-500">
              Gelecek 7 Gün Planlanan Tekrarlar
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {(() => {
                const maxVal = Math.max(1, ...stats.upcoming_7d.map((d) => d.due_count));
                return stats.upcoming_7d.map((day) => {
                  const pct = Math.round((day.due_count / maxVal) * 100);
                  return (
                    <div key={day.day_offset} className="flex flex-col items-center gap-1">
                      <div className="flex h-10 w-full items-end rounded bg-stone-100 p-0.5 dark:bg-stone-800">
                        <div
                          className="w-full rounded-xs bg-clinic-teal transition-all"
                          style={{ height: day.due_count > 0 ? `${Math.max(12, pct)}%` : '0%' }}
                        />
                      </div>
                      <span className="text-[10px] font-bold">{day.due_count}</span>
                      <span className="text-[10px] text-stone-500">{day.label}</span>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Desteler */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {decks.map((d) => (
          <button
            key={d.id}
            type="button"
            onClick={() => setSelectedDeck(d)}
            className={`rounded-2xl border p-4 text-left transition ${
              selectedDeck?.id === d.id
                ? 'border-clinic-teal bg-emerald-50/50 dark:bg-emerald-950/20'
                : 'border-stone-200 bg-white hover:border-stone-300 dark:border-stone-800 dark:bg-clinic-darkSurface'
            }`}
          >
            <div className="text-xs font-medium text-stone-500">{d.term_name}</div>
            <div className="mt-0.5 text-sm font-bold">{d.name}</div>
            <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
              <span className="rounded bg-stone-100 px-2 py-0.5 dark:bg-stone-800">
                {d.total_cards} kart
              </span>
              <span className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                {d.verified_count} onaylı
              </span>
              <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                {d.unverified_count} bekliyor
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Seçili Deste Kartları (isteğe bağlı, sayfa başına 5 kart) */}
      {selectedDeck && (
        <div className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold">
              {selectedDeck.name} ({selectedDeck.total_cards} kart)
            </h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setListOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700 dark:hover:bg-stone-800"
              >
                <ListFilter className="h-3.5 w-3.5 text-clinic-teal" />
                {listOpen
                  ? 'Kart Listesini Gizle'
                  : `Kart Listesini Göster (${selectedDeck.total_cards})`}
              </button>
              {canVerify && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowAddCard((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-xl bg-clinic-teal px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Yeni Çıkmış Kartı
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700">
                    <Upload className="h-3.5 w-3.5 text-clinic-teal" />
                    <span>{apkgUploading ? 'Yükleniyor...' : 'Anki (.apkg) Yükle'}</span>
                    <input
                      type="file"
                      accept=".apkg"
                      disabled={apkgUploading}
                      onChange={handleApkgUpload}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold dark:border-stone-700"
                  >
                    JSON
                  </button>
                </>
              )}
            </div>
          </div>

          {showAddCard && canVerify && (
            <form
              onSubmit={createCard}
              className="mb-4 space-y-2 rounded-xl border border-stone-200 bg-stone-50 p-4 dark:border-stone-700 dark:bg-stone-900"
            >
              <input
                required
                value={newFront}
                onChange={(e) => setNewFront(e.target.value)}
                placeholder="Soru (ön yüz)"
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-800"
              />
              <input
                required
                value={newBack}
                onChange={(e) => setNewBack(e.target.value)}
                placeholder="Cevap (arka yüz)"
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-800"
              />
              <input
                value={newExplanation}
                onChange={(e) => setNewExplanation(e.target.value)}
                placeholder="Açıklama / kaynak notu (opsiyonel)"
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-800"
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  value={newExamPeriod}
                  onChange={(e) => setNewExamPeriod(e.target.value)}
                  placeholder="Çıkmış yılı (ör. 24-25)"
                  className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-800"
                />
                <input
                  value={newSimilarTo}
                  onChange={(e) => setNewSimilarTo(e.target.value)}
                  placeholder="Benzer olduğu yıl (ör. 23-24 — 23-24Ai için)"
                  className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-800"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg bg-clinic-teal px-4 py-1.5 text-xs font-semibold text-white"
              >
                Kaydet (Kontrol Bekliyor olarak eklenir)
              </button>
            </form>
          )}

          {!listOpen ? (
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Performans için tüm kartlar baştan yüklenmez. Kartları kontrol etmek veya düzenlemek için &quot;Kart Listesini Göster&quot;e dokun; her sayfada en fazla 5 kart açılır.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
                  <input
                    type="search"
                    value={listSearch}
                    onChange={(e) => {
                      setListSearch(e.target.value);
                      setListPage(0);
                    }}
                    placeholder="Soru veya cevapta ara..."
                    className="w-full rounded-xl border border-stone-300 bg-white py-1.5 pl-8 pr-3 dark:border-stone-700 dark:bg-stone-900"
                  />
                </div>
                <select
                  value={listStatus}
                  onChange={(e) => {
                    setListStatus(e.target.value as 'all' | 'unverified' | 'verified' | 'disputed');
                    setListPage(0);
                  }}
                  className="rounded-xl border border-stone-300 bg-white px-3 py-1.5 dark:border-stone-700 dark:bg-stone-900"
                >
                  <option value="all">Tüm Durumlar</option>
                  <option value="unverified">Kontrol Bekliyor</option>
                  <option value="verified">Kontrol Edildi</option>
                  <option value="disputed">Tartışmalı</option>
                </select>
              </div>

              {listLoading && cards.length === 0 && (
                <p className="text-xs text-stone-500">Kartlar yükleniyor...</p>
              )}

              {!listLoading && cards.length === 0 && (
                <p className="text-xs text-stone-500">Bu filtreye uyan kart yok.</p>
              )}

              {cards.map((c) => (
                <div key={c.id} className="rounded-xl border border-stone-200 p-4 dark:border-stone-700">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-stone-500">#{c.id}</span>
                      <CardOriginBadge card={c} />
                      {c.topic_id && (
                        <button
                          type="button"
                          onClick={() => onOpenTopic(c.topic_id!)}
                          className="inline-flex items-center gap-1 rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 font-semibold text-clinic-teal hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-800 dark:text-emerald-400"
                        >
                          <BookOpen className="h-3 w-3" />
                          {c.topic_title ? `${c.topic_title} · Özet` : 'Konu Özetine Git'}
                        </button>
                      )}
                      {c.is_high_yield === 1 && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          <Flame className="h-3 w-3" /> High-Yield
                        </span>
                      )}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                        c.answer_status === 'verified'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : c.answer_status === 'disputed'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {c.answer_status === 'verified'
                        ? `Kontrol Edildi (${c.verified_by_username || 'ekip'})`
                        : c.answer_status === 'disputed'
                          ? 'Tartışmalı'
                          : 'Kontrol Bekliyor'}
                    </span>
                  </div>

                  <p className="text-sm font-semibold">{c.front}</p>
                  <p className="mt-1 text-sm text-clinic-teal dark:text-emerald-400">Cevap: {c.back}</p>
                  {c.verification_note && (
                    <p className="mt-1 text-xs text-stone-500">Kontrol notu: {c.verification_note}</p>
                  )}

                  {canVerify && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3 text-xs dark:border-stone-800">
                      <input
                        type="text"
                        value={verifyNote[c.id] ?? c.verification_note ?? ''}
                        onChange={(e) => setVerifyNote((p) => ({ ...p, [c.id]: e.target.value }))}
                        placeholder="Kontrol notu..."
                        className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 dark:border-stone-700 dark:bg-stone-900"
                      />
                      <button
                        type="button"
                        onClick={() => verifyCard(c.id, 'verified')}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700"
                      >
                        Cevabı Kontrol Edildi İşaretle
                      </button>
                      <button
                        type="button"
                        onClick={() => verifyCard(c.id, 'disputed')}
                        className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700"
                      >
                        Tartışmalı
                      </button>

                      <div className="ml-auto flex items-center gap-1.5">
                        <select
                          value={moveTarget[c.id] || ''}
                          onChange={(e) => setMoveTarget((p) => ({ ...p, [c.id]: Number(e.target.value) }))}
                          className="rounded-lg border border-stone-300 bg-white px-2 py-1 dark:border-stone-700 dark:bg-stone-900"
                        >
                          <option value="">Başka desteye taşı...</option>
                          {decks
                            .filter((d) => d.id !== selectedDeck.id)
                            .map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => moveCard(c.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1 font-semibold hover:bg-stone-100 dark:border-stone-700"
                        >
                          <ArrowRightLeft className="h-3 w-3" />
                          Taşı
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {listTotal > PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
                  <span className="text-stone-500">
                    Sayfa {listPage + 1} / {Math.max(1, Math.ceil(listTotal / PAGE_SIZE))} (Toplam {listTotal} kart)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={listPage === 0 || listLoading}
                      onClick={() => setListPage((p) => Math.max(0, p - 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1 font-semibold disabled:opacity-40 dark:border-stone-700"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Önceki
                    </button>
                    <button
                      type="button"
                      disabled={(listPage + 1) * PAGE_SIZE >= listTotal || listLoading}
                      onClick={() => setListPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1 font-semibold disabled:opacity-40 dark:border-stone-700"
                    >
                      Sonraki
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Alt Dışa Aktarım Menüsü */}
      <details className="rounded-2xl border border-stone-200 bg-white p-4 text-xs dark:border-stone-800 dark:bg-clinic-darkSurface">
        <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-stone-700 dark:text-stone-300">
          <span className="inline-flex items-center gap-2">
            <Download className="h-4 w-4 text-clinic-teal" />
            Dışa Aktar (Anki / CSV / JSON / Markdown)
          </span>
          <span className="text-[11px] text-stone-500">
            {selectedDeck ? selectedDeck.name : 'Tüm kartlar'}
          </span>
        </summary>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3 dark:border-stone-800">
          <span className="mr-1 text-stone-500">İlerleme durumuyla birlikte indir:</span>
          <a
            href={`/api/flashcards/export?format=anki_tsv${selectedDeck ? `&deckId=${selectedDeck.id}` : ''}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 font-semibold hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
          >
            <Download className="h-3.5 w-3.5" />
            Anki (TSV)
          </a>
          <a
            href={`/api/flashcards/export?format=csv${selectedDeck ? `&deckId=${selectedDeck.id}` : ''}`}
            className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 font-semibold hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
          >
            CSV
          </a>
          <a
            href={`/api/flashcards/export?format=json${selectedDeck ? `&deckId=${selectedDeck.id}` : ''}`}
            className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 font-semibold hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
          >
            JSON
          </a>
          <a
            href={`/api/flashcards/export?format=md${selectedDeck ? `&deckId=${selectedDeck.id}` : ''}`}
            className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 font-semibold hover:border-clinic-teal dark:border-stone-700 dark:bg-stone-900"
          >
            Markdown (MD)
          </a>
        </div>
      </details>

      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleImport}
            className="w-full max-w-lg space-y-3 rounded-2xl border border-stone-200 bg-white p-6 dark:border-stone-700 dark:bg-clinic-darkSurface"
          >
            <h3 className="text-base font-bold">JSON Formatında Kart İçe Aktar</h3>
            <p className="text-xs text-stone-500">
              Örnek: {`[{"front":"Soru","back":"Cevap","explanation":"Not"}]`}
            </p>
            <textarea
              required
              rows={6}
              value={importJson}
              onChange={(e) => setImportJson(e.target.value)}
              className="w-full rounded-xl border border-stone-300 p-3 font-mono text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold dark:border-stone-700"
              >
                Kapat
              </button>
              <button
                type="submit"
                className="rounded-xl bg-clinic-teal px-4 py-2 text-xs font-semibold text-white"
              >
                İçe Aktar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
