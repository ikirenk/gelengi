import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Copy,
  ListMusic,
  Play,
  Plus,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import type { StudyPlaylist, StudyPlaylistDetail, User } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  user: User | null;
  onOpenTopic: (topicId: number) => void;
}

interface QuickSearchHit {
  topics: Array<{ id: number; title: string; course_name: string }>;
  flashcards: Array<{ id: number; front: string; deck_name: string }>;
  oral_questions: Array<{ id: number; prompt: string; course_name: string | null }>;
}

export const StudyPlaylistsModal: React.FC<Props> = ({
  open,
  onClose,
  user,
  onOpenTopic,
}) => {
  const [playlists, setPlaylists] = useState<StudyPlaylist[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<StudyPlaylistDetail | null>(null);
  const [isViewingShared, setIsViewingShared] = useState(false);

  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newShared, setNewShared] = useState(true);
  const [shareLookupCode, setShareLookupCode] = useState('');
  const [notice, setNotice] = useState('');

  // Öğe eklemek için hızlı arama
  const [itemSearch, setItemSearch] = useState('');
  const [searchHits, setSearchHits] = useState<QuickSearchHit>({
    topics: [],
    flashcards: [],
    oral_questions: [],
  });

  // Sırayla Çalış modu
  const [playingIdx, setPlayingIdx] = useState<number | null>(null);
  const [playRevealed, setPlayRevealed] = useState(false);

  const loadPlaylists = async () => {
    if (!user) {
      setPlaylists([]);
      return;
    }
    try {
      const res = await apiFetch<{ playlists: StudyPlaylist[] }>('/api/notes/playlists');
      setPlaylists(res.playlists);
    } catch {
      setPlaylists([]);
    }
  };

  useEffect(() => {
    if (!open) return;
    setNotice('');
    setPlayingIdx(null);
    loadPlaylists().catch(() => undefined);
  }, [open, user?.id]);

  useEffect(() => {
    if (!open || !selectedDetail || isViewingShared) return;
    const q = itemSearch.trim();
    if (q.length < 2) {
      setSearchHits({ topics: [], flashcards: [], oral_questions: [] });
      return;
    }
    const t = window.setTimeout(() => {
      apiFetch<QuickSearchHit>(`/api/curriculum/search?q=${encodeURIComponent(q)}`)
        .then((res) => setSearchHits(res))
        .catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(t);
  }, [itemSearch, open, selectedDetail?.playlist.id, isViewingShared]);

  if (!open) return null;

  const openPlaylist = async (id: number) => {
    setNotice('');
    setPlayingIdx(null);
    setIsViewingShared(false);
    const res = await apiFetch<StudyPlaylistDetail>(`/api/notes/playlists/${id}`);
    setSelectedDetail(res);
  };

  const openByShareCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = shareLookupCode.trim();
    if (!code) return;
    setNotice('');
    setPlayingIdx(null);
    try {
      const res = await apiFetch<StudyPlaylistDetail>(
        `/api/notes/playlists/shared/${encodeURIComponent(code)}`
      );
      setIsViewingShared(true);
      setSelectedDetail(res);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Paylaşımlı liste bulunamadı.');
    }
  };

  const createPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || newTitle.trim().length < 2) return;
    setNotice('');
    try {
      const res = await apiFetch<{ playlist: StudyPlaylist }>('/api/notes/playlists', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDesc.trim(),
          is_shared: newShared,
        }),
      });
      setNewTitle('');
      setNewDesc('');
      await loadPlaylists();
      await openPlaylist(res.playlist.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Liste oluşturulamadı.');
    }
  };

  const addItem = async (itemType: 'topic' | 'flashcard' | 'oral', itemId: number) => {
    if (!selectedDetail || isViewingShared) return;
    await apiFetch(`/api/notes/playlists/${selectedDetail.playlist.id}/items`, {
      method: 'POST',
      body: JSON.stringify({ item_type: itemType, item_id: itemId }),
    });
    await openPlaylist(selectedDetail.playlist.id);
    await loadPlaylists();
  };

  const removeItem = async (rowId: number) => {
    if (!selectedDetail || isViewingShared) return;
    await apiFetch(`/api/notes/playlists/${selectedDetail.playlist.id}/items/${rowId}`, {
      method: 'DELETE',
    });
    await openPlaylist(selectedDetail.playlist.id);
    await loadPlaylists();
  };

  const deletePlaylist = async (id: number) => {
    await apiFetch(`/api/notes/playlists/${id}`, { method: 'DELETE' });
    if (selectedDetail?.playlist.id === id) setSelectedDetail(null);
    await loadPlaylists();
  };

  const playableItems = (selectedDetail?.items || []).filter(
    (it) => it.item_type === 'flashcard' || it.item_type === 'oral'
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/55 p-3 pt-10 sm:p-6">
      <div className="w-full max-w-4xl rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl dark:border-stone-700 dark:bg-clinic-darkSurface">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3 dark:border-stone-800">
          <div className="flex items-center gap-2">
            <ListMusic className="h-5 w-5 text-clinic-teal" />
            <div>
              <h2 className="text-base font-bold">Özel Çalışma Listeleri</h2>
              <p className="text-[11px] text-stone-500">
                Konuları, kartları ve sözlü sorularını kendi listelerinde topla veya kodla paylaş.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold hover:bg-stone-50 dark:border-stone-700"
          >
            <X className="h-4 w-4" />
            Kapat
          </button>
        </div>

        {notice && (
          <div className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {notice}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Sol Sütun: Listeler & Yeni Oluştur */}
          <div className="space-y-3 lg:col-span-1">
            <form
              onSubmit={openByShareCode}
              className="flex gap-1.5 rounded-xl border border-stone-200 bg-stone-50 p-2 dark:border-stone-700 dark:bg-stone-900/50"
            >
              <input
                type="text"
                value={shareLookupCode}
                onChange={(e) => setShareLookupCode(e.target.value)}
                placeholder="Paylaşım kodu ile aç..."
                className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs dark:border-stone-700 dark:bg-stone-950"
              />
              <button
                type="submit"
                className="rounded-lg bg-clinic-teal px-2.5 py-1.5 text-xs font-semibold text-white"
              >
                Aç
              </button>
            </form>

            {user ? (
              <>
                <form
                  onSubmit={createPlaylist}
                  className="space-y-2 rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs dark:border-stone-700 dark:bg-stone-900/50"
                >
                  <div className="font-bold text-stone-700 dark:text-stone-200">
                    Yeni Çalışma Listesi
                  </div>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Ör. Cuma Sözlüsü Son Tekrar"
                    className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs dark:border-stone-700 dark:bg-stone-950"
                  />
                  <input
                    type="text"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Kısa açıklama (isteğe bağlı)"
                    className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs dark:border-stone-700 dark:bg-stone-950"
                  />
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-stone-600 dark:text-stone-300">
                    <input
                      type="checkbox"
                      checked={newShared}
                      onChange={(e) => setNewShared(e.target.checked)}
                      className="accent-clinic-teal"
                    />
                    Sınıf arkadaşlarıyla kodla paylaşılabilir
                  </label>
                  <button
                    type="submit"
                    className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-clinic-teal py-1.5 font-semibold text-white hover:bg-emerald-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Liste Oluştur
                  </button>
                </form>

                <div className="max-h-64 space-y-1.5 overflow-y-auto">
                  {playlists.map((pl) => (
                    <div
                      key={pl.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs ${
                        selectedDetail?.playlist.id === pl.id && !isViewingShared
                          ? 'border-clinic-teal bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-950/30'
                          : 'border-stone-200 dark:border-stone-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openPlaylist(pl.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate font-bold">{pl.title}</div>
                        <div className="text-[11px] text-stone-500">
                          {pl.item_count ?? 0} öğe
                          {pl.is_shared ? ` · Kod: ${pl.share_code}` : ''}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => deletePlaylist(pl.id)}
                        title="Listeyi sil"
                        className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  {playlists.length === 0 && (
                    <p className="text-center text-[11px] text-stone-500">Henüz listen yok.</p>
                  )}
                </div>
              </>
            ) : (
              <p className="rounded-xl border border-stone-200 p-3 text-xs text-stone-500 dark:border-stone-700">
                Kendi listeni oluşturmak için giriş yap; elindeki paylaşım kodunu yukarıdan açabilirsin.
              </p>
            )}
          </div>

          {/* Sağ Sütun: Seçili Liste İçeriği & Sırayla Çalış */}
          <div className="space-y-3 lg:col-span-2">
            {!selectedDetail ? (
              <div className="rounded-xl border border-dashed border-stone-300 p-10 text-center text-xs text-stone-500 dark:border-stone-700">
                Soldan bir liste seç, yeni liste oluştur veya bir paylaşım kodu aç.
              </div>
            ) : playingIdx !== null && playableItems.length > 0 ? (
              (() => {
                const cur = playableItems[playingIdx % playableItems.length];
                return (
                  <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 dark:border-emerald-900 dark:bg-emerald-950/20">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-clinic-teal">
                        {selectedDetail.playlist.title} — Kart {(playingIdx % playableItems.length) + 1} /{' '}
                        {playableItems.length}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPlayingIdx(null)}
                        className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-semibold dark:border-stone-700 dark:bg-stone-900"
                      >
                        Listeye Dön
                      </button>
                    </div>
                    <div className="rounded-xl border border-stone-200 bg-white p-4 dark:border-stone-700 dark:bg-stone-900">
                      <span className="text-[10px] font-bold uppercase text-stone-400">
                        {cur.item_type === 'oral' ? 'Sözlü Sorusu' : 'Flashcard'}
                      </span>
                      <p className="mt-1 whitespace-pre-wrap text-sm font-semibold">{cur.title}</p>
                    </div>
                    {!playRevealed ? (
                      <button
                        type="button"
                        onClick={() => setPlayRevealed(true)}
                        className="w-full rounded-xl bg-clinic-teal py-2 text-xs font-semibold text-white"
                      >
                        Cevabı Göster
                      </button>
                    ) : (
                      <div className="rounded-xl border border-emerald-300 bg-white p-4 text-xs dark:border-emerald-800 dark:bg-stone-900">
                        <p className="font-bold text-clinic-teal">{cur.answer}</p>
                        {cur.explanation && <p className="mt-1 text-stone-500">{cur.explanation}</p>}
                      </div>
                    )}
                    <div className="flex justify-between text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setPlayRevealed(false);
                          setPlayingIdx((i) =>
                            i !== null ? (i - 1 + playableItems.length) % playableItems.length : 0
                          );
                        }}
                        className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-semibold dark:border-stone-700 dark:bg-stone-900"
                      >
                        ← Önceki
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPlayRevealed(false);
                          setPlayingIdx((i) => (i !== null ? (i + 1) % playableItems.length : 0));
                        }}
                        className="rounded-lg bg-clinic-teal px-3 py-1.5 font-semibold text-white"
                      >
                        Sonraki →
                      </button>
                    </div>
                  </div>
                );
              })()
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50/70 p-3 dark:border-stone-700 dark:bg-stone-900/50">
                  <div>
                    <h3 className="text-sm font-bold">{selectedDetail.playlist.title}</h3>
                    {selectedDetail.playlist.description && (
                      <p className="text-[11px] text-stone-500">{selectedDetail.playlist.description}</p>
                    )}
                    {selectedDetail.playlist.author_username && (
                      <p className="text-[11px] text-clinic-teal">
                        Paylaşan: @{selectedDetail.playlist.author_username}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Boolean(selectedDetail.playlist.is_shared) && selectedDetail.playlist.share_code && (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(selectedDetail.playlist.share_code).catch(() => undefined);
                          setNotice(`Paylaşım kodu kopyalandı: ${selectedDetail.playlist.share_code}`);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold dark:border-stone-700 dark:bg-stone-900"
                      >
                        <Share2 className="h-3 w-3 text-clinic-teal" />
                        Kod: {selectedDetail.playlist.share_code}
                        <Copy className="h-3 w-3 text-stone-400" />
                      </button>
                    )}
                    {playableItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPlayRevealed(false);
                          setPlayingIdx(0);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-clinic-teal px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Sırayla Çalış ({playableItems.length})
                      </button>
                    )}
                  </div>
                </div>

                {!isViewingShared && (
                  <div className="space-y-2 rounded-xl border border-stone-200 p-3 dark:border-stone-700">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
                      <input
                        type="search"
                        value={itemSearch}
                        onChange={(e) => setItemSearch(e.target.value)}
                        placeholder="Listeye eklemek için konu, kart veya sözlü ara (en az 2 harf)..."
                        className="w-full rounded-lg border border-stone-300 bg-white py-1.5 pl-8 pr-2.5 text-xs dark:border-stone-700 dark:bg-stone-950"
                      />
                    </div>
                    {(searchHits.topics.length > 0 ||
                      searchHits.flashcards.length > 0 ||
                      searchHits.oral_questions.length > 0) && (
                      <div className="max-h-40 space-y-1 overflow-y-auto text-xs">
                        {searchHits.topics.slice(0, 5).map((t) => (
                          <button
                            key={`t-${t.id}`}
                            type="button"
                            onClick={() => addItem('topic', t.id)}
                            className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left hover:bg-stone-100 dark:hover:bg-stone-800"
                          >
                            <span className="truncate">
                              <strong className="text-clinic-teal">[Konu]</strong> {t.title}
                            </span>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-clinic-teal" />
                          </button>
                        ))}
                        {searchHits.flashcards.slice(0, 5).map((f) => (
                          <button
                            key={`f-${f.id}`}
                            type="button"
                            onClick={() => addItem('flashcard', f.id)}
                            className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left hover:bg-stone-100 dark:hover:bg-stone-800"
                          >
                            <span className="truncate">
                              <strong className="text-sky-600">[Kart]</strong> {f.front}
                            </span>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-clinic-teal" />
                          </button>
                        ))}
                        {searchHits.oral_questions.slice(0, 5).map((o) => (
                          <button
                            key={`o-${o.id}`}
                            type="button"
                            onClick={() => addItem('oral', o.id)}
                            className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left hover:bg-stone-100 dark:hover:bg-stone-800"
                          >
                            <span className="truncate">
                              <strong className="text-amber-600">[Sözlü]</strong> {o.prompt}
                            </span>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-clinic-teal" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {selectedDetail.items.length === 0 ? (
                    <p className="py-6 text-center text-xs text-stone-500">
                      Bu listede henüz öğe yok. Yukarıdan arayarak konu, kart veya sözlü sorusu ekleyebilirsin.
                    </p>
                  ) : (
                    selectedDetail.items.map((it) => (
                      <div
                        key={it.row_id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 p-2.5 text-xs dark:border-stone-700"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-bold uppercase dark:bg-stone-800">
                              {it.item_type === 'topic'
                                ? 'Konu'
                                : it.item_type === 'oral'
                                  ? 'Sözlü'
                                  : 'Kart'}
                            </span>
                            {it.course_name && (
                              <span className="truncate text-[11px] text-stone-500">{it.course_name}</span>
                            )}
                          </div>
                          <div className="mt-1 truncate font-semibold">{it.title}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {(it.item_type === 'topic' || it.topic_id) && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenTopic(it.item_type === 'topic' ? it.item_id : it.topic_id!);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 text-[11px] font-semibold hover:border-clinic-teal dark:border-stone-700"
                            >
                              <BookOpen className="h-3 w-3 text-clinic-teal" />
                              Aç
                            </button>
                          )}
                          {!isViewingShared && (
                            <button
                              type="button"
                              onClick={() => removeItem(it.row_id)}
                              className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
