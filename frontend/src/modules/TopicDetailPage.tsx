import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookmarkCheck,
  CheckCircle2,
  Columns2,
  Edit3,
  Eye,
  EyeOff,
  FileAudio,
  Flame,
  ListPlus,
  MessageSquarePlus,
  Pin,
  RotateCcw,
  Share2,
  Sparkles,
  Star,
  ThumbsUp,
  Upload,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../api';
import { CardOriginBadge } from '../components/CardOriginBadge';
import { ContentDisclaimerBox } from '../components/LegalNoticeModal';
import { ClozeProvider, MarkdownBlock } from '../components/MarkdownBlock';
import { PersonalScratchpad } from '../components/PersonalScratchpad';
import { RsvpReaderModal } from '../components/RsvpReaderModal';
import { TopicTtsPlayer, type TtsSyncBlock } from '../components/TopicTtsPlayer';
import {
  canUserModerateTerm,
  clearTopicScrollProgress,
  flushPendingReadingProgressPushes,
  getAnonBookmarks,
  getAnonTopicProgress,
  getOfflineTopic,
  getTopicReadingProgress,
  pullTopicReadingProgressFromServer,
  recordAnonActivity,
  recordAnonMistake,
  recordTopicOpened,
  saveTopicScrollProgress,
  setAnonOralSm2State,
  setAnonSm2State,
  setAnonTopicProgress,
  toggleAnonBookmark,
  type NoteReadingTab,
} from '../storage';
import type {
  AudioRecording,
  ExtraNote,
  Flashcard,
  OralQuestion,
  SharedTopicNote,
  StudyPlaylist,
  TopicDetail,
  TopicStatus,
  User,
} from '../types';

interface Props {
  topicId: number;
  user: User | null;
  backLabel?: string;
  audioUploadHidden?: boolean;
  onBack: () => void;
}

type TopicTab = 'ozet' | 'super' | 'sozlu' | 'ek' | 'ses' | 'kartlar';

function isNoteReadingTab(t: TopicTab): t is NoteReadingTab {
  return t === 'ozet' || t === 'super' || t === 'sozlu';
}

const NOTE_TAB_LABELS: Record<NoteReadingTab, string> = {
  ozet: 'Detaylı Özet',
  super: 'Normal / Hızlı Özet',
  sozlu: 'Sözlü Özet / High-Yield',
};

const CATEGORY_LABELS: Record<ExtraNote['category'], string> = {
  hoca_ipucu: 'Hoca İpucu',
  kaynak: 'Kaynak',
  kodlama: 'Kodlama / Hafıza',
  ek_not: 'Ek Not',
};

const SyncedTtsBlocksView: React.FC<{
  blocks: TtsSyncBlock[];
  activeBlockIndex: number;
  isPlaying: boolean;
  onSelectBlock: (block: TtsSyncBlock) => void;
}> = ({ blocks, activeBlockIndex, isPlaying, onSelectBlock }) => {
  const blockRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const lastScrolledIndexRef = useRef<number>(-1);

  useEffect(() => {
    if (!isPlaying || activeBlockIndex < 0) {
      if (!isPlaying) lastScrolledIndexRef.current = -1;
      return;
    }
    if (lastScrolledIndexRef.current === activeBlockIndex) return;
    lastScrolledIndexRef.current = activeBlockIndex;
    const el = blockRefs.current.get(activeBlockIndex);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeBlockIndex, isPlaying]);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50/70 px-3 py-1.5 text-[11px] text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
        <span>
          Sadece Oku modunda sesle senkron blok görünümü açık — herhangi bir bloğa dokunarak sese o noktadan devam edebilirsin.
        </span>
      </div>
      {blocks.map((block) => {
        const isActive = block.index === activeBlockIndex;
        return (
          <div
            key={block.index}
            ref={(el) => {
              if (el) blockRefs.current.set(block.index, el);
              else blockRefs.current.delete(block.index);
            }}
            role="button"
            tabIndex={0}
            onClick={() => onSelectBlock(block)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectBlock(block);
              }
            }}
            title="Bu bölümden dinlemek için tıkla"
            className={`group relative cursor-pointer rounded-xl border p-3 transition ${
              isActive
                ? 'border-clinic-teal bg-emerald-50/80 shadow-sm ring-1 ring-clinic-teal/30 dark:border-emerald-500 dark:bg-emerald-950/40'
                : 'border-stone-200/80 bg-white/60 hover:border-clinic-teal/50 hover:bg-stone-50/80 dark:border-stone-800 dark:bg-stone-900/30 dark:hover:border-emerald-800'
            }`}
          >
            <div className="mb-1 flex items-center justify-between text-[10px] font-semibold">
              <span className={isActive ? 'text-clinic-teal dark:text-emerald-300' : 'text-stone-400'}>
                {isActive ? (isPlaying ? '● Okunuyor' : '● Seçili blok') : `Blok ${block.index + 1}`}
              </span>
              <span className="font-mono text-stone-400 opacity-0 transition group-hover:opacity-100">
                {Math.floor(block.startSec / 60)}:
                {String(Math.floor(block.startSec % 60)).padStart(2, '0')} → Dinle
              </span>
            </div>
            <MarkdownBlock content={block.markdown} />
          </div>
        );
      })}
    </div>
  );
};

export const TopicDetailPage: React.FC<Props> = ({
  topicId,
  user,
  backLabel = 'Ders Programına Dön',
  audioUploadHidden = false,
  onBack,
}) => {
  const [topic, setTopic] = useState<TopicDetail | null>(null);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [extraNotes, setExtraNotes] = useState<ExtraNote[]>([]);
  const [sharedNotes, setSharedNotes] = useState<SharedTopicNote[]>([]);
  const [viewingShared, setViewingShared] = useState<SharedTopicNote | null>(null);
  const [viewerTab, setViewerTab] = useState<'ozet' | 'super' | 'sozlu'>('ozet');
  const [recordings, setRecordings] = useState<AudioRecording[]>([]);
  const [tab, setTab] = useState<TopicTab>('ozet');
  const [readStatus, setReadStatus] = useState<TopicStatus>('not_started');
  const [isStarred, setIsStarred] = useState(false);
  const [fromOffline, setFromOffline] = useState(false);

  // Özellik 10: Tüm notlar için Aktif Hatırlama (Cloze Maskeleme)
  const [clozeMode, setClozeMode] = useState(false);
  const [clozeRevealSignal, setClozeRevealSignal] = useState(0);
  const [clozeHideSignal, setClozeHideSignal] = useState(0);

  // RSVP Hızlı Okuma ve Okurken Kaldığın Yeri Hatırlama
  const [rsvpOpen, setRsvpOpen] = useState(false);
  const [rsvpSavedPct, setRsvpSavedPct] = useState<number | null>(null);
  const [resumedBanner, setResumedBanner] = useState<{ pct: number; tab: NoteReadingTab } | null>(null);
  const restoredTopicRef = useRef<number | null>(null);
  const restoringScrollRef = useRef(false);
  const manualTabSelectedRef = useRef(false);
  const [progressSyncSeq, setProgressSyncSeq] = useState(0);

  // Özellik 8: Çift Ekran / Bölünmüş Çalışma (Not + Kart/Sözlü yan yana)
  const [splitMode, setSplitMode] = useState(false);
  const [splitSideTab, setSplitSideTab] = useState<'kartlar' | 'sozlu'>('kartlar');
  const [oralQuestions, setOralQuestions] = useState<OralQuestion[]>([]);
  const [splitCardIdx, setSplitCardIdx] = useState(0);
  const [splitCardRevealed, setSplitCardRevealed] = useState(false);
  const [splitOralIdx, setSplitOralIdx] = useState(0);
  const [splitOralRevealed, setSplitOralRevealed] = useState(false);
  const [splitReviewMsg, setSplitReviewMsg] = useState('');

  // Özellik 6: Hızlı Çalışma Listesine Ekleme
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [playlists, setPlaylists] = useState<StudyPlaylist[]>([]);
  const [playlistMsg, setPlaylistMsg] = useState('');

  // Ek bilgi formu
  const [noteCategory, setNoteCategory] = useState<ExtraNote['category']>('hoca_ipucu');
  const [noteContent, setNoteContent] = useState('');
  const [noteDisclaimer, setNoteDisclaimer] = useState(false);
  const [noteMsg, setNoteMsg] = useState('');

  // Nota ekleme/düzenleme talebi modalı
  const [proposalOpen, setProposalOpen] = useState(false);
  const [proposalTarget, setProposalTarget] = useState<
    'topic_summary' | 'topic_super_summary' | 'oral_summary' | 'oral_super_summary'
  >('topic_summary');
  const [proposalContent, setProposalContent] = useState('');
  const [proposalReason, setProposalReason] = useState('');
  const [proposalDisclaimer, setProposalDisclaimer] = useState(false);
  const [proposalNotice, setProposalNotice] = useState('');
  const [audioDisclaimer, setAudioDisclaimer] = useState(false);

  // Ses yükleme
  const [audioTitle, setAudioTitle] = useState('');
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [transcribingId, setTranscribingId] = useState<number | null>(null);

  // TTS blok senkronizasyonu (Sadece Oku modunda)
  const [isNoteReadMode, setIsNoteReadMode] = useState(false);
  const [ttsSyncEnabled, setTtsSyncEnabled] = useState(true);
  const [ttsBlocks, setTtsBlocks] = useState<TtsSyncBlock[]>([]);
  const [ttsPlayback, setTtsPlayback] = useState<{
    isPlaying: boolean;
    currentTime: number;
    activeBlockIndex: number;
  }>({ isPlaying: false, currentTime: 0, activeBlockIndex: -1 });
  const [ttsSeekRequest, setTtsSeekRequest] = useState<{ time: number; seq: number } | null>(null);

  const effectiveTopicId = topic?.id ?? topicId;

  const loadSharedNotes = async (targetId = effectiveTopicId) => {
    const sRes = await apiFetch<{ notes: SharedTopicNote[] }>(`/api/notes/topics/${targetId}/shared-notes`);
    setSharedNotes(sRes.notes);
  };

  const loadAll = async () => {
    setFromOffline(false);
    try {
      const tRes = await apiFetch<{ topic: TopicDetail; flashcards: Flashcard[] }>(
        `/api/curriculum/topics/${topicId}`
      );
      const canonicalId = tRes.topic.id;
      const [eRes, sRes, aRes] = await Promise.all([
        apiFetch<{ notes: ExtraNote[] }>(`/api/notes/topics/${canonicalId}/extra`),
        apiFetch<{ notes: SharedTopicNote[] }>(`/api/notes/topics/${canonicalId}/shared-notes`),
        audioUploadHidden
          ? Promise.resolve({ recordings: [] as AudioRecording[] })
          : apiFetch<{ recordings: AudioRecording[] }>(`/api/audio/topics/${canonicalId}/audio`),
      ]);
      setTopic(tRes.topic);
      setFlashcards(tRes.flashcards);
      setExtraNotes(eRes.notes);
      setSharedNotes(sRes.notes);
      setRecordings(aRes.recordings);
      if (tRes.topic.term_kind === 'staj') {
        apiFetch<{ questions: OralQuestion[] }>(
          `/api/oral/study?topic_id=${canonicalId}&includeAll=true`
        )
          .then((oRes) => setOralQuestions(oRes.questions || []))
          .catch(() => setOralQuestions([]));
      } else {
        setOralQuestions([]);
      }
      if (user) {
        setReadStatus(tRes.topic.progress_status);
        apiFetch<{ ids: { topic: number[] } }>('/api/notes/bookmarks')
          .then((res) => setIsStarred(res.ids.topic.includes(canonicalId)))
          .catch(() => undefined);
        pullTopicReadingProgressFromServer(canonicalId)
          .then((synced) => {
            if (!synced) return;
            if (!manualTabSelectedRef.current && synced.lastTab) {
              if (synced.lastTab === 'sozlu' && tRes.topic.term_kind !== 'staj') {
                setTab('ozet');
              } else {
                setTab(synced.lastTab);
              }
            }
            setProgressSyncSeq((s) => s + 1);
          })
          .catch(() => undefined);
      } else {
        const anonMap = getAnonTopicProgress();
        const idsToCheck = tRes.topic.sibling_topic_ids?.length
          ? tRes.topic.sibling_topic_ids
          : [canonicalId];
        const statusRank: Record<TopicStatus, number> = {
          not_started: 0,
          studying: 1,
          needs_review: 2,
          completed: 3,
        };
        let bestStatus: TopicStatus = anonMap[canonicalId] || 'not_started';
        for (const sid of idsToCheck) {
          const st = anonMap[sid] || 'not_started';
          if (statusRank[st] > statusRank[bestStatus]) bestStatus = st;
        }
        setReadStatus(bestStatus);
        setIsStarred(getAnonBookmarks().topic.includes(canonicalId));
      }
    } catch {
      const offlineHit = getOfflineTopic(topicId);
      if (offlineHit) {
        setTopic(offlineHit);
        setFromOffline(true);
        setReadStatus(getAnonTopicProgress()[offlineHit.id] || 'not_started');
        setIsStarred(getAnonBookmarks().topic.includes(offlineHit.id));
      }
    }
  };

  useEffect(() => {
    restoredTopicRef.current = null;
    restoringScrollRef.current = false;
    manualTabSelectedRef.current = false;
    setResumedBanner(null);
    setRsvpSavedPct(null);
    loadAll().catch(() => undefined);
  }, [topicId, user]);

  // Konu yüklendiğinde son aktif sekmeyi geri yükle ve son çalışılan konu olarak kaydet
  useEffect(() => {
    if (!topic) return;
    if (restoredTopicRef.current === topic.id) return;
    restoredTopicRef.current = topic.id;
    const saved = getTopicReadingProgress(topic.id);
    recordTopicOpened(topic.id, {
      topicTitle: topic.title,
      courseName: topic.course_name,
      termId: topic.term_id,
    });
    if (saved.lastTab) {
      if (saved.lastTab === 'sozlu' && topic.term_kind !== 'staj') {
        setTab('ozet');
      } else {
        setTab(saved.lastTab);
      }
    }
  }, [topic]);

  // Aktif not sekmesi için kayıtlı RSVP yüzdesini ve normal kaydırma konumunu geri yükle
  useEffect(() => {
    if (!topic || !isNoteReadingTab(tab)) {
      setRsvpSavedPct(null);
      setResumedBanner(null);
      restoringScrollRef.current = false;
      return;
    }

    const saved = getTopicReadingProgress(topic.id);
    const rsvpEntry = saved.rsvpByTab?.[tab];
    if (rsvpEntry && rsvpEntry.totalWords > 1 && rsvpEntry.wordIndex > 0) {
      setRsvpSavedPct(Math.round((rsvpEntry.wordIndex / (rsvpEntry.totalWords - 1)) * 100));
    } else {
      setRsvpSavedPct(null);
    }

    const scrollEntry = saved.scrollByTab?.[tab];
    if (!scrollEntry || (scrollEntry.scrollY < 180 && scrollEntry.ratio < 0.03)) {
      setResumedBanner(null);
      restoringScrollRef.current = false;
      return;
    }

    const pct = Math.max(1, Math.min(99, Math.round(scrollEntry.ratio * 100)));
    setResumedBanner({ pct, tab });
    restoringScrollRef.current = true;

    let cancelled = false;
    let rafId: number | null = null;
    let timer1: number | null = null;
    let timer2: number | null = null;
    let unlockTimer: number | null = null;

    const finishRestore = () => {
      restoringScrollRef.current = false;
    };

    const cancelRestore = () => {
      cancelled = true;
      finishRestore();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (timer1 !== null) window.clearTimeout(timer1);
      if (timer2 !== null) window.clearTimeout(timer2);
      if (unlockTimer !== null) window.clearTimeout(unlockTimer);
    };

    const applyScroll = () => {
      if (cancelled) return;
      const scrollable = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const targetY =
        scrollEntry.ratio > 0 && scrollable > 0
          ? Math.round(scrollEntry.ratio * scrollable)
          : scrollEntry.scrollY;
      window.scrollTo({ top: targetY, behavior: 'auto' });
    };

    window.addEventListener('wheel', cancelRestore, { passive: true, once: true });
    window.addEventListener('touchstart', cancelRestore, { passive: true, once: true });
    window.addEventListener('pointerdown', cancelRestore, { passive: true, once: true });

    applyScroll();
    rafId = window.requestAnimationFrame(() => {
      applyScroll();
      timer1 = window.setTimeout(applyScroll, 80);
      timer2 = window.setTimeout(() => {
        applyScroll();
        finishRestore();
      }, 200);
    });
    unlockTimer = window.setTimeout(finishRestore, 260);

    return () => {
      cancelRestore();
      window.removeEventListener('wheel', cancelRestore);
      window.removeEventListener('touchstart', cancelRestore);
      window.removeEventListener('pointerdown', cancelRestore);
    };
  }, [topic?.id, tab, progressSyncSeq]);

  useEffect(() => {
    if (audioUploadHidden && tab === 'ses') {
      setTab('ozet');
    }
  }, [audioUploadHidden, tab]);

  // Okurken kalınan kaydırma konumunu periyodik ve çıkışta kaydet
  useEffect(() => {
    if (!topic || !isNoteReadingTab(tab) || rsvpOpen) return;
    const activeTopicId = topic.id;
    const activeTab = tab;
    let didUserScroll = false;
    let throttleTimer: number | null = null;

    const computeRatio = (y: number) => {
      const scrollable = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      return Math.max(0, Math.min(1, y / scrollable));
    };

    const persistCurrent = () => {
      if (restoringScrollRef.current || !didUserScroll) return;
      const y = window.scrollY;
      saveTopicScrollProgress(activeTopicId, activeTab, y, computeRatio(y), {
        topicTitle: topic.title,
        courseName: topic.course_name,
      });
    };

    const onScroll = () => {
      if (restoringScrollRef.current) return;
      didUserScroll = true;
      if (throttleTimer !== null) return;
      throttleTimer = window.setTimeout(() => {
        throttleTimer = null;
        persistCurrent();
      }, 350);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (throttleTimer !== null) {
        window.clearTimeout(throttleTimer);
        throttleTimer = null;
      }
      persistCurrent();
      if (didUserScroll) {
        flushPendingReadingProgressPushes();
      }
    };
  }, [topic?.id, tab, rsvpOpen]);

  const rsvpMarkdown = useMemo(() => {
    if (!topic) return '';
    if (tab === 'ozet') return topic.summary || '';
    if (tab === 'super') {
      return [
        topic.super_summary || '',
        topic.high_yield_traps ? `## Sınav Tuzakları\n${topic.high_yield_traps}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    if (tab === 'sozlu') {
      return [
        topic.oral_summary || '',
        topic.oral_super_summary ? `## Sözlü Hızlı Özet\n${topic.oral_super_summary}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    return '';
  }, [topic, tab]);

  const toggleTopicStar = async () => {
    const targetId = topic?.id ?? topicId;
    if (user) {
      try {
        const res = await apiFetch<{ bookmarked: boolean }>('/api/notes/bookmarks/toggle', {
          method: 'POST',
          body: JSON.stringify({ item_type: 'topic', item_id: targetId }),
        });
        setIsStarred(res.bookmarked);
      } catch {
        // ignore
      }
      return;
    }
    setIsStarred(toggleAnonBookmark('topic', targetId));
  };

  const openPlaylistPicker = async () => {
    if (!user) return;
    setPlaylistMsg('');
    const next = !playlistOpen;
    setPlaylistOpen(next);
    if (next) {
      try {
        const res = await apiFetch<{ playlists: StudyPlaylist[] }>('/api/notes/playlists');
        setPlaylists(res.playlists);
      } catch {
        setPlaylists([]);
      }
    }
  };

  const addTopicToPlaylist = async (playlistId: number) => {
    const targetId = topic?.id ?? topicId;
    try {
      await apiFetch(`/api/notes/playlists/${playlistId}/items`, {
        method: 'POST',
        body: JSON.stringify({ item_type: 'topic', item_id: targetId }),
      });
      setPlaylistMsg('Listeye eklendi ✓');
      setTimeout(() => {
        setPlaylistOpen(false);
        setPlaylistMsg('');
      }, 900);
    } catch (err) {
      setPlaylistMsg(err instanceof Error ? err.message : 'Eklenemedi.');
    }
  };

  const rateSplitFlashcard = async (card: Flashcard, quality: 1 | 2 | 3 | 4) => {
    setSplitReviewMsg('');
    try {
      const res = await apiFetch<{
        review: { ease_factor: number; interval_days: number; repetitions: number; due_at: string };
      }>(`/api/flashcards/cards/${card.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ quality }),
      });
      if (!user) {
        setAnonSm2State(card.id, res.review);
        recordAnonActivity('card', 1);
        if (quality === 1) {
          recordAnonMistake('flashcard', card.id, {
            prompt: card.front,
            answer: card.back,
            explanation: card.explanation,
            topic_id: topicId,
            topic_title: topic?.title,
          });
        }
      }
      setSplitCardRevealed(false);
      setSplitCardIdx((i) => (flashcards.length > 0 ? (i + 1) % flashcards.length : 0));
      setSplitReviewMsg(
        quality === 1 ? 'Hata defterine & kısa tekrara alındı' : `Sonraki tekrar: ${res.review.interval_days} gün`
      );
    } catch {
      // ignore
    }
  };

  const rateSplitOral = async (q: OralQuestion, quality: 1 | 2 | 3 | 4) => {
    setSplitReviewMsg('');
    try {
      const res = await apiFetch<{
        review: { ease_factor: number; interval_days: number; repetitions: number; due_at: string };
      }>(`/api/oral/questions/${q.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ quality }),
      });
      if (!user) {
        setAnonOralSm2State(q.id, res.review);
        recordAnonActivity('oral', 1);
        if (quality === 1) {
          recordAnonMistake('oral', q.id, {
            prompt: q.prompt,
            answer: q.model_answer,
            explanation: q.follow_up,
            topic_id: topicId,
            topic_title: topic?.title,
          });
        }
      }
      setSplitOralRevealed(false);
      setSplitOralIdx((i) => (oralQuestions.length > 0 ? (i + 1) % oralQuestions.length : 0));
      setSplitReviewMsg(
        quality === 1 ? 'Hata defterine & kısa tekrara alındı' : `Sonraki tekrar: ${res.review.interval_days} gün`
      );
    } catch {
      // ignore
    }
  };

  if (!topic) {
    return <div className="py-12 text-center text-sm text-stone-500">Konu yükleniyor...</div>;
  }

  const isMod = canUserModerateTerm(user, topic.term_id);
  const isStaj = topic.term_kind === 'staj';
  const isRead = readStatus === 'completed';

  const toggleRead = async () => {
    const next: TopicStatus = isRead ? 'studying' : 'completed';
    if (user) {
      await apiFetch(`/api/curriculum/topics/${topic.id}/progress`, {
        method: 'PUT',
        body: JSON.stringify({ status: next }),
      });
    } else {
      const idsToSync = topic.sibling_topic_ids?.length ? topic.sibling_topic_ids : [topic.id];
      for (const sid of idsToSync) {
        setAnonTopicProgress(sid, next);
      }
    }
    setReadStatus(next);
  };

  const openProposalModal = (
    target: 'topic_summary' | 'topic_super_summary' | 'oral_summary' | 'oral_super_summary',
    initialText?: string
  ) => {
    setProposalTarget(target);
    if (initialText !== undefined) {
      setProposalContent(initialText);
    } else if (target === 'topic_summary') {
      setProposalContent(topic.summary);
    } else if (target === 'topic_super_summary') {
      setProposalContent(topic.super_summary);
    } else if (target === 'oral_summary') {
      setProposalContent(topic.oral_summary);
    } else {
      setProposalContent(topic.oral_super_summary);
    }
    setProposalReason('');
    setProposalDisclaimer(false);
    setProposalNotice('');
    setProposalOpen(true);
  };

  const submitProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proposalDisclaimer) return;
    setProposalNotice('');
    try {
      await apiFetch('/api/proposals', {
        method: 'POST',
        body: JSON.stringify({
          target_type: proposalTarget,
          target_id: topic.id,
          term_id: topic.term_id,
          payload: { content: proposalContent },
          reason: proposalReason,
        }),
      });
      setProposalNotice('Talebin moderatör onayına iletildi.');
      setTimeout(() => setProposalOpen(false), 900);
    } catch (err) {
      setProposalNotice(err instanceof Error ? err.message : 'Gönderilemedi.');
    }
  };

  const addExtraNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteDisclaimer) return;
    setNoteMsg('');
    try {
      const res = await apiFetch<{ note: ExtraNote }>(`/api/notes/topics/${topic.id}/extra`, {
        method: 'POST',
        body: JSON.stringify({ category: noteCategory, content: noteContent }),
      });
      setExtraNotes((prev) => [res.note, ...prev]);
      setNoteContent('');
      setNoteDisclaimer(false);
      setNoteMsg('Ek bilgi eklendi.');
    } catch (err) {
      setNoteMsg(err instanceof Error ? err.message : 'Eklenemedi.');
    }
  };

  const upvoteNote = async (id: number) => {
    const res = await apiFetch<{ note: { id: number; upvotes: number } }>(`/api/notes/extra/${id}/upvote`, {
      method: 'POST',
    });
    setExtraNotes((prev) => prev.map((n) => (n.id === id ? { ...n, upvotes: res.note.upvotes } : n)));
  };

  const togglePin = async (id: number) => {
    const res = await apiFetch<{ id: number; is_pinned: number }>(`/api/notes/extra/${id}/pin`, {
      method: 'PATCH',
    });
    setExtraNotes((prev) => prev.map((n) => (n.id === id ? { ...n, is_pinned: res.is_pinned } : n)));
  };

  const uploadAudio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!audioFile || !audioDisclaimer) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', audioFile);
      if (audioTitle.trim()) form.append('title', audioTitle.trim());
      const res = await apiFetch<{ recording: AudioRecording }>(`/api/audio/topics/${topic.id}/audio`, {
        method: 'POST',
        body: form,
      });
      setRecordings((prev) => [res.recording, ...prev]);
      setAudioTitle('');
      setAudioFile(null);
      setAudioDisclaimer(false);
    } finally {
      setUploading(false);
    }
  };

  const runTranscribe = async (id: number) => {
    setTranscribingId(id);
    try {
      const res = await apiFetch<{ recording: AudioRecording }>(`/api/audio/audio/${id}/transcribe`, {
        method: 'POST',
      });
      setRecordings((prev) => prev.map((r) => (r.id === id ? res.recording : r)));
    } finally {
      setTranscribingId(null);
    }
  };

  const tabs: Array<{ id: TopicTab; label: string }> = [
    { id: 'ozet', label: 'Detaylı Özet' },
    { id: 'super', label: 'Normal / Hızlı Özet' },
    ...(isStaj ? [{ id: 'sozlu' as TopicTab, label: 'Sözlü Özet / High-Yield' }] : []),
    { id: 'ek', label: `Kullanıcı Notları (${extraNotes.length + sharedNotes.length})` },
    ...(!audioUploadHidden ? [{ id: 'ses' as TopicTab, label: `Ses Kayıtları (${recordings.length})` }] : []),
    { id: 'kartlar', label: `Flashcardlar (${flashcards.length})` },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700 dark:bg-clinic-darkSurface"
        >
          <ArrowLeft className="h-4 w-4" />
          {backLabel}
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {fromOffline && (
            <span className="inline-flex items-center gap-1 rounded-xl bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
              <WifiOff className="h-3.5 w-3.5" />
              Çevrimdışı Paketten Gösteriliyor
            </span>
          )}
          <button
            type="button"
            onClick={toggleTopicStar}
            title={isStarred ? 'Favorilerden çıkar' : 'Favorilere ekle'}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              isStarred
                ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                : 'border-stone-300 bg-white text-stone-700 hover:border-amber-400 dark:border-stone-700 dark:bg-clinic-darkSurface dark:text-stone-200'
            }`}
          >
            <Star className="h-4 w-4 text-amber-500" fill={isStarred ? 'currentColor' : 'none'} />
            {isStarred ? 'Favoride' : 'Favorile'}
          </button>
          {user && (
            <div className="relative">
              <button
                type="button"
                onClick={openPlaylistPicker}
                title="Özel çalışma listene ekle"
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:border-clinic-teal dark:border-stone-700 dark:bg-clinic-darkSurface dark:text-stone-200"
              >
                <ListPlus className="h-4 w-4 text-clinic-teal" />
                Listeye Ekle
              </button>
              {playlistOpen && (
                <div className="absolute right-0 z-30 mt-1.5 w-60 rounded-xl border border-stone-200 bg-white p-2.5 text-xs shadow-xl dark:border-stone-700 dark:bg-stone-900">
                  <div className="mb-1.5 flex items-center justify-between font-bold text-stone-700 dark:text-stone-200">
                    <span>Listeye Ekle</span>
                    <button type="button" onClick={() => setPlaylistOpen(false)}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {playlists.length === 0 ? (
                    <p className="py-1 text-[11px] text-stone-500">
                      Henüz liste yok. Ana sayfadaki Çalışma Listeleri bölümünden oluşturabilirsin.
                    </p>
                  ) : (
                    <div className="max-h-44 space-y-1 overflow-y-auto">
                      {playlists.map((pl) => (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => addTopicToPlaylist(pl.id)}
                          className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-stone-100 dark:hover:bg-stone-800"
                        >
                          <span className="truncate font-semibold">{pl.title}</span>
                          <span className="text-[10px] text-stone-400">{pl.item_count ?? 0}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {playlistMsg && (
                    <p className="mt-1.5 text-[11px] font-semibold text-clinic-teal">{playlistMsg}</p>
                  )}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => setSplitMode((v) => !v)}
            title="Sol tarafta notu, sağ tarafta çıkmış kart ve sözlü sorularını yan yana aç"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              splitMode
                ? 'border-clinic-teal bg-emerald-50 text-clinic-teal dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'border-stone-300 bg-white text-stone-700 hover:border-clinic-teal dark:border-stone-700 dark:bg-clinic-darkSurface dark:text-stone-200'
            }`}
          >
            <Columns2 className="h-4 w-4" />
            Bölünmüş Ekran
          </button>
          <button
            type="button"
            onClick={toggleRead}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              isRead
                ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200'
                : 'border border-stone-300 bg-white text-stone-700 hover:border-clinic-teal dark:border-stone-700 dark:bg-clinic-darkSurface dark:text-stone-200'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" />
            {isRead ? 'Notunu Okudum ✓' : 'Notunu Okudum İşaretle'}
          </button>

          <button
            type="button"
            onClick={() => openProposalModal('topic_summary')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <Edit3 className="h-4 w-4" />
            Nota Ekleme / Düzenleme Öner
          </button>
        </div>
      </div>

      <ClozeProvider active={clozeMode} revealSignal={clozeRevealSignal} hideSignal={clozeHideSignal}>
        <div
          className={
            splitMode ? 'grid grid-cols-1 items-start gap-4 lg:grid-cols-2' : 'space-y-4'
          }
        >
          <div className="min-w-0 rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className="rounded-md px-2 py-0.5 font-semibold text-white"
                  style={{ backgroundColor: topic.course_color }}
                >
                  {topic.course_name}
                </span>
                <span className="text-stone-500">{topic.term_name}</span>
                {topic.is_high_yield === 1 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    <Flame className="h-3 w-3" /> High-Yield
                  </span>
                )}
                {topic.sibling_topic_ids && topic.sibling_topic_ids.length > 1 && (
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-clinic-teal dark:bg-emerald-950/60 dark:text-emerald-300">
                    {topic.sibling_topic_ids.length} Derslik Ortak Not
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {isNoteReadingTab(tab) && rsvpMarkdown.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRsvpOpen(true)}
                    title="Notu RSVP (kelime kelime odaklı hızlı okuma) ile oku"
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-clinic-teal transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    RSVP Oku{rsvpSavedPct !== null && rsvpSavedPct > 0 ? ` (%${rsvpSavedPct})` : ''}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setClozeMode((v) => !v)}
                  title="Tüm notlardaki kalın / anahtar kavramları gizle, dokunarak kendini test et"
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    clozeMode
                      ? 'border-amber-400 bg-amber-100 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200'
                      : 'border-stone-200 text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800'
                  }`}
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  {clozeMode ? 'Aktif Hatırlama Açık' : 'Aktif Hatırlama (Gizle)'}
                </button>
                {clozeMode && (
                  <>
                    <button
                      type="button"
                      onClick={() => setClozeRevealSignal((s) => s + 1)}
                      className="rounded-lg border border-stone-200 px-2 py-1 text-[11px] font-semibold text-clinic-teal hover:bg-stone-50 dark:border-stone-700"
                    >
                      Hepsini Aç
                    </button>
                    <button
                      type="button"
                      onClick={() => setClozeHideSignal((s) => s + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 text-[11px] font-semibold text-stone-600 hover:bg-stone-50 dark:border-stone-700 dark:text-stone-300"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Gizle
                    </button>
                  </>
                )}
              </div>
            </div>
            <h1 className="mt-2 text-xl font-bold">{topic.title}</h1>

            <div className="mt-4 flex flex-wrap gap-1.5 border-b border-stone-200 pb-3 dark:border-stone-800">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    manualTabSelectedRef.current = true;
                    setTab(t.id);
                  }}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                    tab === t.id
                      ? 'bg-clinic-teal text-white'
                      : 'bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {isNoteReadingTab(tab) && (
              <TopicTtsPlayer
                topicId={topic.id}
                section={tab}
                topicTitle={topic.title}
                hasContent={rsvpMarkdown.trim().length > 0}
                readMode={isNoteReadMode}
                syncEnabled={ttsSyncEnabled}
                onToggleSync={() => setTtsSyncEnabled((v) => !v)}
                onBlocksChange={setTtsBlocks}
                onPlaybackChange={setTtsPlayback}
                seekRequest={ttsSeekRequest}
              />
            )}

            {resumedBanner && resumedBanner.tab === tab && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <BookmarkCheck className="h-4 w-4 text-clinic-teal dark:text-emerald-400" />
                  Kaldığın yerden devam ediliyor (%{resumedBanner.pct})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    clearTopicScrollProgress(topic.id, resumedBanner.tab);
                    setResumedBanner(null);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-clinic-teal hover:bg-emerald-50 dark:border-emerald-800 dark:bg-stone-900 dark:text-emerald-300"
                >
                  Başa Dön
                </button>
              </div>
            )}

            <div className="pt-4">
              {tab === 'ozet' && (
                <PersonalScratchpad
                  topicId={topic.id}
                  tabKey="ozet"
                  topicTitle={topic.title}
                  user={user}
                  clozeActive={clozeMode}
                  onReadModeChange={setIsNoteReadMode}
                  onSharedChanged={() => loadSharedNotes().catch(() => undefined)}
                >
                  {isNoteReadMode && ttsSyncEnabled && ttsBlocks.length > 0 ? (
                    <SyncedTtsBlocksView
                      blocks={ttsBlocks}
                      activeBlockIndex={ttsPlayback.activeBlockIndex}
                      isPlaying={ttsPlayback.isPlaying}
                      onSelectBlock={(b) => setTtsSeekRequest({ time: b.startSec, seq: Date.now() })}
                    />
                  ) : (
                    <MarkdownBlock content={topic.summary} />
                  )}
                </PersonalScratchpad>
              )}

              {tab === 'super' && (
                <PersonalScratchpad
                  topicId={topic.id}
                  tabKey="super"
                  topicTitle={topic.title}
                  user={user}
                  clozeActive={clozeMode}
                  onReadModeChange={setIsNoteReadMode}
                  onSharedChanged={() => loadSharedNotes().catch(() => undefined)}
                >
                  {isNoteReadMode && ttsSyncEnabled && ttsBlocks.length > 0 ? (
                    <SyncedTtsBlocksView
                      blocks={ttsBlocks}
                      activeBlockIndex={ttsPlayback.activeBlockIndex}
                      isPlaying={ttsPlayback.isPlaying}
                      onSelectBlock={(b) => setTtsSeekRequest({ time: b.startSec, seq: Date.now() })}
                    />
                  ) : (
                    <div className="space-y-4">
                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/30">
                        <MarkdownBlock content={topic.super_summary} />
                      </div>
                      {topic.high_yield_traps && (
                        <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 dark:border-rose-900 dark:bg-rose-950/30">
                          <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-rose-800 dark:text-rose-300">
                            Sınav Tuzakları
                          </h3>
                          <MarkdownBlock content={topic.high_yield_traps} />
                        </div>
                      )}
                    </div>
                  )}
                </PersonalScratchpad>
              )}

              {tab === 'sozlu' && isStaj && (
                <PersonalScratchpad
                  topicId={topic.id}
                  tabKey="sozlu"
                  topicTitle={topic.title}
                  user={user}
                  clozeActive={clozeMode}
                  onReadModeChange={setIsNoteReadMode}
                  onSharedChanged={() => loadSharedNotes().catch(() => undefined)}
                >
                  {isNoteReadMode && ttsSyncEnabled && ttsBlocks.length > 0 ? (
                    <SyncedTtsBlocksView
                      blocks={ttsBlocks}
                      activeBlockIndex={ttsPlayback.activeBlockIndex}
                      isPlaying={ttsPlayback.isPlaying}
                      onSelectBlock={(b) => setTtsSeekRequest({ time: b.startSec, seq: Date.now() })}
                    />
                  ) : (
                    <div className="space-y-4">
                      <div className="rounded-xl border border-stone-200 p-4 dark:border-stone-700">
                        <div className="mb-2 flex items-center justify-between">
                          <h3 className="text-sm font-bold text-clinic-teal">Sözlü Özeti</h3>
                          <button
                            type="button"
                            onClick={() => openProposalModal('oral_summary')}
                            className="text-xs font-semibold text-clinic-teal hover:underline"
                          >
                            Düzenleme Öner
                          </button>
                        </div>
                        <MarkdownBlock content={topic.oral_summary || 'Henüz sözlü özeti eklenmemiş.'} />
                      </div>
                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/30">
                        <div className="mb-2 flex items-center justify-between">
                          <h3 className="text-sm font-bold text-amber-800 dark:text-amber-300">Sözlü Süper Özeti</h3>
                          <button
                            type="button"
                            onClick={() => openProposalModal('oral_super_summary')}
                            className="text-xs font-semibold text-amber-800 hover:underline dark:text-amber-300"
                          >
                            Düzenleme Öner
                          </button>
                        </div>
                        <MarkdownBlock content={topic.oral_super_summary || 'Henüz sözlü süper özeti eklenmemiş.'} />
                      </div>
                    </div>
                  )}
                </PersonalScratchpad>
              )}

          {tab === 'ek' && (
            <div className="space-y-5">
              {/* Sınıfın Paylaştığı Çizimli Notlar */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/20">
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-clinic-teal">
                  <Share2 className="h-4 w-4" />
                  Sınıfın Paylaştığı Çizimli Notlar ({sharedNotes.length})
                </h3>
                {sharedNotes.length === 0 ? (
                  <p className="text-xs text-stone-500">
                    Henüz çizimli konu notunu paylaşan arkadaşın olmamış. Özet ekranındaki{' '}
                    <strong>Sınıfla Paylaş</strong> düğmesiyle kendi çizimlerini paylaşabilirsin.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {sharedNotes.map((sn) => (
                      <div
                        key={sn.user_id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-3 text-xs dark:border-stone-700 dark:bg-stone-900"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-clinic-teal px-1.5 py-0.5 text-[11px] font-bold text-white">
                              @{sn.username}
                            </span>
                            {sn.shared_at && (
                              <span className="text-[11px] text-stone-400">
                                {new Date(sn.shared_at).toLocaleDateString('tr-TR')}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 truncate font-semibold text-stone-800 dark:text-stone-200">
                            {sn.share_title || 'Çizimli Konu Özeti'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setViewerTab('ozet');
                            setViewingShared(sn);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-clinic-teal px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Çizimleriyle İncele
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form
                onSubmit={addExtraNote}
                className="rounded-xl border border-stone-200 bg-stone-50 p-4 dark:border-stone-700 dark:bg-stone-900/50"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold">
                    <MessageSquarePlus className="h-4 w-4 text-clinic-teal" />
                    Dersle İlgili Ek Bilgi Bırak
                  </span>
                  <select
                    value={noteCategory}
                    onChange={(e) => setNoteCategory(e.target.value as ExtraNote['category'])}
                    className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs dark:border-stone-700 dark:bg-stone-800"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  required
                  rows={3}
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Derste hocanın vurguladığı ayrıntıyı, akılda kalıcı kodlamayı veya faydalı kaynağı paylaş..."
                  className="w-full rounded-xl border border-stone-300 bg-white p-2.5 text-sm focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
                />
                <div className="mt-2">
                  <ContentDisclaimerBox checked={noteDisclaimer} onChange={setNoteDisclaimer} />
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-xs text-stone-500">{noteMsg}</span>
                  <button
                    type="submit"
                    className="rounded-xl bg-clinic-teal px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                  >
                    Bilgi Ekle
                  </button>
                </div>
              </form>

              <div className="space-y-2.5">
                {extraNotes.map((n) => (
                  <div
                    key={n.id}
                    className={`rounded-xl border p-3.5 ${
                      n.is_pinned
                        ? 'border-amber-300 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/20'
                        : 'border-stone-200 dark:border-stone-700'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-stone-200 px-2 py-0.5 font-semibold text-stone-800 dark:bg-stone-800 dark:text-stone-200">
                          {CATEGORY_LABELS[n.category]}
                        </span>
                        <span className="text-stone-500">{n.author_label}</span>
                        {n.is_pinned === 1 && (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
                            <Pin className="h-3 w-3" /> Sabit
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => upvoteNote(n.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 hover:bg-stone-100 dark:border-stone-700 dark:hover:bg-stone-800"
                        >
                          <ThumbsUp className="h-3.5 w-3.5 text-clinic-teal" />
                          <span>{n.upvotes}</span>
                        </button>
                        {isMod && (
                          <button
                            type="button"
                            onClick={() => togglePin(n.id)}
                            className="rounded-lg border border-stone-200 px-2 py-1 hover:bg-stone-100 dark:border-stone-700"
                          >
                            {n.is_pinned ? 'Çöz' : 'Sabitle'}
                          </button>
                        )}
                      </div>
                    </div>
                    <MarkdownBlock content={n.content} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {!audioUploadHidden && tab === 'ses' && (
            <div className="space-y-4">
              <form
                onSubmit={uploadAudio}
                className="rounded-xl border border-stone-200 bg-stone-50 p-4 dark:border-stone-700 dark:bg-stone-900/50"
              >
                <div className="mb-2 flex items-center gap-2 text-xs font-bold">
                  <Upload className="h-4 w-4 text-clinic-teal" />
                  Ders Ses Kaydı Yükle (MP3, M4A, WAV, WebM)
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={audioTitle}
                    onChange={(e) => setAudioTitle(e.target.value)}
                    placeholder="Kayıt başlığı (ör. 1. Ders Anlatımı)"
                    className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
                  />
                  <input
                    type="file"
                    accept="audio/*"
                    required
                    onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                    className="text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-clinic-teal file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                  />
                </div>
                <div className="mt-3">
                  <ContentDisclaimerBox
                    checked={audioDisclaimer}
                    onChange={setAudioDisclaimer}
                    label="Bu ses kaydının öğretim üyesinin bilgisi ve açık izniyle alındığını, telif/KVKK ihlali oluşturmadığını ve tüm hukuki sorumluluğun bana ait olduğunu kabul ediyorum."
                  />
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={uploading || !audioFile}
                    className="rounded-xl bg-clinic-teal px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {uploading ? 'Yükleniyor...' : 'Kaydı Yükle'}
                  </button>
                </div>
              </form>

              {recordings.length === 0 && (
                <p className="text-xs text-stone-500">Bu konu için henüz ses kaydı yüklenmemiş.</p>
              )}

              {recordings.map((rec) => (
                <div key={rec.id} className="space-y-2 rounded-xl border border-stone-200 p-4 dark:border-stone-700">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileAudio className="h-4 w-4 text-clinic-amber" />
                      <span className="text-sm font-semibold">{rec.title}</span>
                      <span className="text-xs text-stone-500">({rec.uploader_label})</span>
                    </div>
                    <button
                      type="button"
                      disabled={transcribingId === rec.id}
                      onClick={() => runTranscribe(rec.id)}
                      className="inline-flex items-center gap-1 rounded-xl bg-clinic-amber px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {transcribingId === rec.id ? 'İşleniyor...' : 'Oto-Transkript & Özet Çıkar'}
                    </button>
                  </div>

                  <audio controls className="w-full" src={`/api/audio/audio/${rec.id}/stream`} />

                  {rec.transcript && (
                    <div className="rounded-lg bg-stone-50 p-3 text-xs dark:bg-stone-900">
                      <div className="mb-1 font-bold text-stone-600 dark:text-stone-400">Transkript</div>
                      <pre className="whitespace-pre-wrap font-sans">{rec.transcript}</pre>
                    </div>
                  )}

                  {rec.auto_summary && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-xs font-bold text-clinic-teal">Otomatik Özet Taslağı</span>
                        <button
                          type="button"
                          onClick={() =>
                            openProposalModal('topic_summary', `${topic.summary}\n\n${rec.auto_summary}`)
                          }
                          className="text-xs font-semibold text-clinic-teal hover:underline"
                        >
                          Bu Taslağı Özet Önerisi Olarak Gönder
                        </button>
                      </div>
                      <MarkdownBlock content={rec.auto_summary} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === 'kartlar' && (
            <div className="space-y-3">
              {flashcards.length === 0 && (
                <p className="text-xs text-stone-500">Bu konuya bağlı flashcard bulunmuyor.</p>
              )}
              {flashcards.map((c) => (
                <div key={c.id} className="rounded-xl border border-stone-200 p-3.5 dark:border-stone-700">
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <CardOriginBadge card={c} />
                    <span
                      className={`rounded-md px-2 py-0.5 font-semibold ${
                        c.answer_status === 'verified'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : c.answer_status === 'disputed'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {c.answer_status === 'verified'
                        ? 'Kontrol Edildi'
                        : c.answer_status === 'disputed'
                          ? 'Tartışmalı'
                          : 'Kontrol Bekliyor'}
                    </span>
                  </div>
                  <p className="text-sm font-semibold">{c.front}</p>
                  <p className="mt-1 text-sm text-emerald-800 dark:text-emerald-300">Cevap: {c.back}</p>
                  {c.explanation && <p className="mt-1 text-xs text-stone-500">{c.explanation}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Özellik 8: Çift Ekran Sağ Paneli (Flashcard & Sözlü Yan Çalışma) */}
      {splitMode && (
        <aside className="sticky top-16 rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm dark:border-emerald-900/60 dark:bg-clinic-darkSurface">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2.5 dark:border-stone-800">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSplitSideTab('kartlar')}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  splitSideTab === 'kartlar'
                    ? 'bg-clinic-teal text-white'
                    : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                }`}
              >
                Çıkmış Kartlar ({flashcards.length})
              </button>
              {isStaj && (
                <button
                  type="button"
                  onClick={() => setSplitSideTab('sozlu')}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    splitSideTab === 'sozlu'
                      ? 'bg-clinic-teal text-white'
                      : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                >
                  Sözlü ({oralQuestions.length})
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSplitMode(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 text-[11px] font-semibold text-stone-600 hover:bg-stone-50 dark:border-stone-700 dark:text-stone-300"
            >
              <X className="h-3.5 w-3.5" />
              Kapat
            </button>
          </div>

          {splitReviewMsg && (
            <div className="mb-2.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-clinic-teal dark:bg-emerald-950/40 dark:text-emerald-300">
              {splitReviewMsg}
            </div>
          )}

          {splitSideTab === 'kartlar' && (
            flashcards.length === 0 ? (
              <p className="py-8 text-center text-xs text-stone-500">
                Bu konuya bağlı çıkmış flashcard bulunmuyor.
              </p>
            ) : (
              (() => {
                const c = flashcards[splitCardIdx % flashcards.length];
                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-[11px] text-stone-500">
                      <CardOriginBadge card={c} />
                      <span>
                        Kart {(splitCardIdx % flashcards.length) + 1} / {flashcards.length}
                      </span>
                    </div>
                    <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-4 dark:border-stone-700 dark:bg-stone-900/50">
                      <p className="whitespace-pre-wrap text-sm font-semibold">{c.front}</p>
                    </div>
                    {!splitCardRevealed ? (
                      <button
                        type="button"
                        onClick={() => setSplitCardRevealed(true)}
                        className="w-full rounded-xl bg-clinic-teal py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        Cevabı Göster
                      </button>
                    ) : (
                      <div className="space-y-3">
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm dark:border-emerald-900 dark:bg-emerald-950/30">
                          <div className="font-bold text-clinic-teal">{c.back}</div>
                          {c.explanation && (
                            <p className="mt-1.5 text-xs text-stone-600 dark:text-stone-300">
                              {c.explanation}
                            </p>
                          )}
                        </div>
                        <div className="grid grid-cols-4 gap-1.5 text-xs font-semibold">
                          <button
                            type="button"
                            onClick={() => rateSplitFlashcard(c, 1)}
                            className="rounded-lg bg-rose-100 py-2 text-rose-800 hover:bg-rose-200 dark:bg-rose-950/60 dark:text-rose-200"
                          >
                            1 · Tekrar
                          </button>
                          <button
                            type="button"
                            onClick={() => rateSplitFlashcard(c, 2)}
                            className="rounded-lg bg-amber-100 py-2 text-amber-800 hover:bg-amber-200 dark:bg-amber-950/60 dark:text-amber-200"
                          >
                            2 · Zor
                          </button>
                          <button
                            type="button"
                            onClick={() => rateSplitFlashcard(c, 3)}
                            className="rounded-lg bg-emerald-100 py-2 text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200"
                          >
                            3 · İyi
                          </button>
                          <button
                            type="button"
                            onClick={() => rateSplitFlashcard(c, 4)}
                            className="rounded-lg bg-sky-100 py-2 text-sky-800 hover:bg-sky-200 dark:bg-sky-950/60 dark:text-sky-200"
                          >
                            4 · Kolay
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="flex justify-between pt-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setSplitCardRevealed(false);
                          setSplitCardIdx((i) => (i - 1 + flashcards.length) % flashcards.length);
                        }}
                        className="rounded-lg border border-stone-200 px-2.5 py-1 hover:bg-stone-50 dark:border-stone-700"
                      >
                        ← Önceki
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSplitCardRevealed(false);
                          setSplitCardIdx((i) => (i + 1) % flashcards.length);
                        }}
                        className="rounded-lg border border-stone-200 px-2.5 py-1 hover:bg-stone-50 dark:border-stone-700"
                      >
                        Sonraki →
                      </button>
                    </div>
                  </div>
                );
              })()
            )
          )}

          {splitSideTab === 'sozlu' && isStaj && (
            oralQuestions.length === 0 ? (
              <p className="py-8 text-center text-xs text-stone-500">
                Bu konuya bağlı sözlü sorusu bulunmuyor.
              </p>
            ) : (
              (() => {
                const q = oralQuestions[splitOralIdx % oralQuestions.length];
                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-[11px] text-stone-500">
                      <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        Sözlü · {q.difficulty}
                      </span>
                      <span>
                        Soru {(splitOralIdx % oralQuestions.length) + 1} / {oralQuestions.length}
                      </span>
                    </div>
                    <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-4 dark:border-stone-700 dark:bg-stone-900/50">
                      <p className="whitespace-pre-wrap text-sm font-semibold">{q.prompt}</p>
                      {q.follow_up && (
                        <p className="mt-1.5 text-xs text-stone-500">Ek soru: {q.follow_up}</p>
                      )}
                    </div>
                    {!splitOralRevealed ? (
                      <button
                        type="button"
                        onClick={() => setSplitOralRevealed(true)}
                        className="w-full rounded-xl bg-clinic-teal py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        Model Cevabı Göster
                      </button>
                    ) : (
                      <div className="space-y-3">
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs dark:border-emerald-900 dark:bg-emerald-950/30">
                          {q.expected_points?.length > 0 && (
                            <ul className="mb-2 list-disc space-y-0.5 pl-4 font-semibold text-clinic-teal">
                              {q.expected_points.map((ep, idx) => (
                                <li key={idx}>{ep}</li>
                              ))}
                            </ul>
                          )}
                          <p className="whitespace-pre-wrap text-stone-800 dark:text-stone-200">
                            {q.model_answer}
                          </p>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5 text-xs font-semibold">
                          <button
                            type="button"
                            onClick={() => rateSplitOral(q, 1)}
                            className="rounded-lg bg-rose-100 py-2 text-rose-800 hover:bg-rose-200 dark:bg-rose-950/60 dark:text-rose-200"
                          >
                            1 · Tekrar
                          </button>
                          <button
                            type="button"
                            onClick={() => rateSplitOral(q, 2)}
                            className="rounded-lg bg-amber-100 py-2 text-amber-800 hover:bg-amber-200 dark:bg-amber-950/60 dark:text-amber-200"
                          >
                            2 · Zor
                          </button>
                          <button
                            type="button"
                            onClick={() => rateSplitOral(q, 3)}
                            className="rounded-lg bg-emerald-100 py-2 text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200"
                          >
                            3 · İyi
                          </button>
                          <button
                            type="button"
                            onClick={() => rateSplitOral(q, 4)}
                            className="rounded-lg bg-sky-100 py-2 text-sky-800 hover:bg-sky-200 dark:bg-sky-950/60 dark:text-sky-200"
                          >
                            4 · Kolay
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="flex justify-between pt-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setSplitOralRevealed(false);
                          setSplitOralIdx((i) => (i - 1 + oralQuestions.length) % oralQuestions.length);
                        }}
                        className="rounded-lg border border-stone-200 px-2.5 py-1 hover:bg-stone-50 dark:border-stone-700"
                      >
                        ← Önceki
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSplitOralRevealed(false);
                          setSplitOralIdx((i) => (i + 1) % oralQuestions.length);
                        }}
                        className="rounded-lg border border-stone-200 px-2.5 py-1 hover:bg-stone-50 dark:border-stone-700"
                      >
                        Sonraki →
                      </button>
                    </div>
                  </div>
                );
              })()
            )
          )}
        </aside>
      )}
    </div>
      </ClozeProvider>

      {proposalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={submitProposal}
            className="w-full max-w-2xl space-y-3 rounded-2xl border border-stone-200 bg-white p-6 shadow-xl dark:border-stone-700 dark:bg-clinic-darkSurface"
          >
            <h2 className="text-base font-bold">Nota Ekleme / Düzenleme Talebi Gönder</h2>
            <p className="text-xs text-stone-500">
              Tüm kullanıcılar ekleme önerebilir; dönem moderatörü onayladığında not güncellenir.
            </p>
            <select
              value={proposalTarget}
              onChange={(e) => {
                const v = e.target.value as typeof proposalTarget;
                setProposalTarget(v);
              }}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            >
              <option value="topic_summary">Detaylı Konu Özeti</option>
              <option value="topic_super_summary">Normal / Hızlı Özet</option>
              {isStaj && <option value="oral_summary">Sözlü Normal Özeti</option>}
              {isStaj && <option value="oral_super_summary">Sözlü High-Yield Özeti</option>}
            </select>
            <textarea
              required
              rows={8}
              value={proposalContent}
              onChange={(e) => setProposalContent(e.target.value)}
              className="w-full rounded-xl border border-stone-300 bg-white p-3 text-sm focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
            />
            <input
              type="text"
              value={proposalReason}
              onChange={(e) => setProposalReason(e.target.value)}
              placeholder="Değişiklik gerekçesi (ör. Güncel kılavuz dozu eklendi)"
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900"
            />
            <ContentDisclaimerBox checked={proposalDisclaimer} onChange={setProposalDisclaimer} />
            {proposalNotice && <p className="text-xs font-semibold text-clinic-teal">{proposalNotice}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setProposalOpen(false)}
                className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold dark:border-stone-700"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                className="rounded-xl bg-clinic-teal px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                Moderatör Onayına Gönder
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Paylaşılan Çizimli Not Görüntüleyici Modalı */}
      {viewingShared && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-3 sm:p-5">
          <div className="mx-auto my-2 max-w-4xl rounded-2xl border border-stone-200 bg-white p-4 shadow-2xl sm:p-6 dark:border-stone-700 dark:bg-clinic-darkSurface">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3 dark:border-stone-800">
              <div>
                <h2 className="text-sm font-bold text-stone-900 dark:text-stone-100">
                  {topic.title} — @{viewingShared.username} Notu
                </h2>
                {viewingShared.share_title && (
                  <p className="text-xs text-stone-500">{viewingShared.share_title}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setViewingShared(null)}
                className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700"
              >
                <X className="h-4 w-4" />
                Kapat
              </button>
            </div>

            <div className="mb-4 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setViewerTab('ozet')}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                  viewerTab === 'ozet'
                    ? 'bg-clinic-teal text-white'
                    : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                }`}
              >
                Konu Özeti
              </button>
              <button
                type="button"
                onClick={() => setViewerTab('super')}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                  viewerTab === 'super'
                    ? 'bg-clinic-teal text-white'
                    : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                }`}
              >
                Hızlı / Süper Özet
              </button>
              {isStaj && (
                <button
                  type="button"
                  onClick={() => setViewerTab('sozlu')}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                    viewerTab === 'sozlu'
                      ? 'bg-clinic-teal text-white'
                      : 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                >
                  Sözlü Özeti
                </button>
              )}
            </div>

            <ClozeProvider
              active={clozeMode}
              revealSignal={clozeRevealSignal}
              hideSignal={clozeHideSignal}
            >
              <PersonalScratchpad
                topicId={topic.id}
                tabKey={viewerTab}
                topicTitle={`${topic.title} — @${viewingShared.username}`}
                user={user}
                sharedNote={viewingShared}
              >
                {viewerTab === 'ozet' && <MarkdownBlock content={topic.summary} />}
                {viewerTab === 'super' && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/30">
                      <MarkdownBlock content={topic.super_summary} />
                    </div>
                    {topic.high_yield_traps && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 dark:border-rose-900 dark:bg-rose-950/30">
                        <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-rose-800 dark:text-rose-300">
                          Sınav Tuzakları
                        </h3>
                        <MarkdownBlock content={topic.high_yield_traps} />
                      </div>
                    )}
                  </div>
                )}
                {viewerTab === 'sozlu' && isStaj && (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-stone-200 p-4 dark:border-stone-700">
                      <h3 className="mb-2 text-sm font-bold text-clinic-teal">Sözlü Özeti</h3>
                      <MarkdownBlock content={topic.oral_summary || 'Henüz sözlü özeti eklenmemiş.'} />
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/30">
                      <h3 className="mb-2 text-sm font-bold text-amber-800 dark:text-amber-300">
                        Sözlü Süper Özeti
                      </h3>
                      <MarkdownBlock content={topic.oral_super_summary || 'Henüz sözlü süper özeti eklenmemiş.'} />
                    </div>
                  </div>
                )}
              </PersonalScratchpad>
            </ClozeProvider>
          </div>
        </div>
      )}

      {isNoteReadingTab(tab) && (
        <RsvpReaderModal
          open={rsvpOpen}
          onClose={() => setRsvpOpen(false)}
          topicId={topic.id}
          tabKey={tab}
          topicTitle={topic.title}
          courseName={topic.course_name}
          tabLabel={NOTE_TAB_LABELS[tab]}
          markdown={rsvpMarkdown}
          onProgressChange={(wordIndex, totalWords) => {
            if (totalWords > 1 && wordIndex > 0) {
              setRsvpSavedPct(Math.round((wordIndex / (totalWords - 1)) * 100));
            } else {
              setRsvpSavedPct(null);
            }
          }}
        />
      )}
    </div>
  );
};
