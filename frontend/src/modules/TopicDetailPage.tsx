import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Edit3,
  Eye,
  FileAudio,
  Flame,
  MessageSquarePlus,
  Pin,
  Share2,
  Sparkles,
  Star,
  ThumbsUp,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { CardOriginBadge } from '../components/CardOriginBadge';
import { ContentDisclaimerBox } from '../components/LegalNoticeModal';
import { MarkdownBlock } from '../components/MarkdownBlock';
import { PersonalScratchpad } from '../components/PersonalScratchpad';
import {
  canUserModerateTerm,
  getAnonBookmarks,
  getAnonTopicProgress,
  getOfflineTopic,
  setAnonTopicProgress,
  toggleAnonBookmark,
} from '../storage';
import type {
  AudioRecording,
  ExtraNote,
  Flashcard,
  SharedTopicNote,
  TopicDetail,
  TopicStatus,
  User,
} from '../types';

interface Props {
  topicId: number;
  user: User | null;
  onBack: () => void;
}

type TopicTab = 'ozet' | 'super' | 'sozlu' | 'ek' | 'ses' | 'kartlar';

const CATEGORY_LABELS: Record<ExtraNote['category'], string> = {
  hoca_ipucu: 'Hoca İpucu',
  kaynak: 'Kaynak',
  kodlama: 'Kodlama / Hafıza',
  ek_not: 'Ek Not',
};

export const TopicDetailPage: React.FC<Props> = ({ topicId, user, onBack }) => {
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

  const loadSharedNotes = async () => {
    const sRes = await apiFetch<{ notes: SharedTopicNote[] }>(`/api/notes/topics/${topicId}/shared-notes`);
    setSharedNotes(sRes.notes);
  };

  const loadAll = async () => {
    setFromOffline(false);
    try {
      const [tRes, eRes, sRes, aRes] = await Promise.all([
        apiFetch<{ topic: TopicDetail; flashcards: Flashcard[] }>(`/api/curriculum/topics/${topicId}`),
        apiFetch<{ notes: ExtraNote[] }>(`/api/notes/topics/${topicId}/extra`),
        apiFetch<{ notes: SharedTopicNote[] }>(`/api/notes/topics/${topicId}/shared-notes`),
        apiFetch<{ recordings: AudioRecording[] }>(`/api/audio/topics/${topicId}/audio`),
      ]);
      setTopic(tRes.topic);
      setFlashcards(tRes.flashcards);
      setExtraNotes(eRes.notes);
      setSharedNotes(sRes.notes);
      setRecordings(aRes.recordings);
      if (user) {
        setReadStatus(tRes.topic.progress_status);
      } else {
        setReadStatus(getAnonTopicProgress()[tRes.topic.id] || 'not_started');
      }
    } catch {
      const offlineHit = getOfflineTopic(topicId);
      if (offlineHit) {
        setTopic(offlineHit);
        setFromOffline(true);
        setReadStatus(getAnonTopicProgress()[offlineHit.id] || 'not_started');
      }
    }
  };

  useEffect(() => {
    loadAll().catch(() => undefined);
    if (user) {
      apiFetch<{ ids: { topic: number[] } }>('/api/notes/bookmarks')
        .then((res) => setIsStarred(res.ids.topic.includes(topicId)))
        .catch(() => undefined);
    } else {
      setIsStarred(getAnonBookmarks().topic.includes(topicId));
    }
  }, [topicId, user]);

  const toggleTopicStar = async () => {
    if (user) {
      try {
        const res = await apiFetch<{ bookmarked: boolean }>('/api/notes/bookmarks/toggle', {
          method: 'POST',
          body: JSON.stringify({ item_type: 'topic', item_id: topicId }),
        });
        setIsStarred(res.bookmarked);
      } catch {
        // ignore
      }
      return;
    }
    setIsStarred(toggleAnonBookmark('topic', topicId));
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
      setAnonTopicProgress(topic.id, next);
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
    { id: 'ses', label: `Ses Kayıtları (${recordings.length})` },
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
          Ders Programına Dön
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

      <div className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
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
        </div>
        <h1 className="mt-2 text-xl font-bold">{topic.title}</h1>

        <div className="mt-4 flex flex-wrap gap-1.5 border-b border-stone-200 pb-3 dark:border-stone-800">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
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

        <div className="pt-4">
          {tab === 'ozet' && (
            <PersonalScratchpad
              topicId={topic.id}
              tabKey="ozet"
              topicTitle={topic.title}
              user={user}
              onSharedChanged={() => loadSharedNotes().catch(() => undefined)}
            >
              <MarkdownBlock content={topic.summary} />
            </PersonalScratchpad>
          )}

          {tab === 'super' && (
            <PersonalScratchpad
              topicId={topic.id}
              tabKey="super"
              topicTitle={topic.title}
              user={user}
              onSharedChanged={() => loadSharedNotes().catch(() => undefined)}
            >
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
            </PersonalScratchpad>
          )}

          {tab === 'sozlu' && isStaj && (
            <PersonalScratchpad
              topicId={topic.id}
              tabKey="sozlu"
              topicTitle={topic.title}
              user={user}
              onSharedChanged={() => loadSharedNotes().catch(() => undefined)}
            >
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
                    <p className="text-sm text-stone-800 dark:text-stone-200">{n.content}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'ses' && (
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
          </div>
        </div>
      )}
    </div>
  );
};
