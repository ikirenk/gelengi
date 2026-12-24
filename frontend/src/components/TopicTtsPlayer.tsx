import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ListChecks,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import {
  getTopicReadingProgress,
  saveTopicTtsProgress,
  type NoteReadingTab,
} from '../storage';

export interface TtsSyncBlock {
  index: number;
  startSec: number;
  endSec: number;
  markdown: string;
}

interface Props {
  topicId: number;
  section: NoteReadingTab;
  topicTitle: string;
  hasContent: boolean;
  readMode?: boolean;
  syncEnabled?: boolean;
  onToggleSync?: () => void;
  onBlocksChange?: (blocks: TtsSyncBlock[]) => void;
  onPlaybackChange?: (state: {
    isPlaying: boolean;
    currentTime: number;
    activeBlockIndex: number;
    sessionActive: boolean;
  }) => void;
  seekRequest?: { time: number; seq: number } | null;
}

interface TtsMetaResponse {
  empty?: boolean;
  status: 'empty' | 'unavailable' | 'idle' | 'generating' | 'ready' | 'failed';
  audioUrl?: string;
  durationSec?: number;
  blocks?: TtsSyncBlock[];
  engine?: string;
  format?: string;
  message?: string;
  setupHint?: string;
  error?: string;
  charCount?: number;
  estimatedSeconds?: number;
  totalChunks?: number;
  doneChunks?: number;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;
const SPEED_STORAGE_KEY = 'gelengi_tts_playback_rate';

function loadSavedSpeed(): number {
  try {
    const raw = localStorage.getItem(SPEED_STORAGE_KEY);
    const parsed = raw ? Number(raw) : 1;
    if (SPEED_OPTIONS.includes(parsed as (typeof SPEED_OPTIONS)[number])) {
      return parsed;
    }
  } catch {
    // ignore
  }
  return 1;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function findActiveBlockIndex(blocks: TtsSyncBlock[], currentTime: number): number {
  if (blocks.length === 0) return -1;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (currentTime >= b.startSec && currentTime <= b.endSec) {
      return b.index;
    }
  }
  let fallback = blocks[0].index;
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].startSec <= currentTime + 0.05) {
      fallback = blocks[i].index;
    } else {
      break;
    }
  }
  return fallback;
}

export const TopicTtsPlayer: React.FC<Props> = ({
  topicId,
  section,
  topicTitle,
  hasContent,
  readMode = false,
  syncEnabled = true,
  onToggleSync,
  onBlocksChange,
  onPlaybackChange,
  seekRequest = null,
}) => {
  const [meta, setMeta] = useState<TtsMetaResponse | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [playbackRate, setPlaybackRate] = useState<number>(loadSavedSpeed);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [autoPlayWhenReady, setAutoPlayWhenReady] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const pendingSeekTimeRef = useRef<number | null>(null);
  const lastSeekSeqRef = useRef<number | null>(null);
  const lastTtsSaveAtRef = useRef<number>(0);
  const onBlocksChangeRef = useRef(onBlocksChange);
  const onPlaybackChangeRef = useRef(onPlaybackChange);
  onBlocksChangeRef.current = onBlocksChange;
  onPlaybackChangeRef.current = onPlaybackChange;

  const blocks = useMemo(() => meta?.blocks ?? [], [meta?.blocks]);

  const activeBlockIndex = useMemo(() => {
    if (!sessionActive && !isPlaying) return -1;
    if (!isPlaying && currentTime === 0) return -1;
    return findActiveBlockIndex(blocks, currentTime);
  }, [blocks, currentTime, isPlaying, sessionActive]);

  const clearPoll = () => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const applyPlaybackRate = (audio: HTMLAudioElement, rate: number) => {
    audio.playbackRate = rate;
    try {
      audio.preservesPitch = true;
      (audio as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
    } catch {
      // ignore
    }
  };

  const fetchMeta = async (signal?: AbortSignal) => {
    const res = await apiFetch<TtsMetaResponse>(
      `/api/tts/topics/${topicId}/sections/${section}/meta`,
      { signal }
    );
    setMeta(res);
    return res;
  };

  // Konu veya sekme değişince oynatıcıyı sıfırla, kayıtlı TTS saniyesini yükle ve meta durumunu çek
  useEffect(() => {
    clearPoll();
    setErrorMsg('');
    setIsPlaying(false);
    setDuration(0);
    setAutoPlayWhenReady(false);
    setSessionActive(false);
    setSpeedMenuOpen(false);
    lastSeekSeqRef.current = null;
    lastTtsSaveAtRef.current = 0;
    onBlocksChangeRef.current?.([]);

    const savedTts = getTopicReadingProgress(topicId).ttsByTab?.[section];
    const resumeSec =
      savedTts &&
      savedTts.positionSec >= 2 &&
      (savedTts.durationSec <= 0 || savedTts.positionSec < savedTts.durationSec - 1)
        ? savedTts.positionSec
        : 0;
    setCurrentTime(resumeSec);
    if (savedTts && savedTts.durationSec > 0) {
      setDuration(savedTts.durationSec);
    }
    pendingSeekTimeRef.current = resumeSec > 0 ? resumeSec : null;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }

    if (!hasContent) {
      setMeta(null);
      return;
    }

    const controller = new AbortController();
    setLoadingMeta(true);
    fetchMeta(controller.signal)
      .catch((err) => {
        if (controller.signal.aborted) return;
        setErrorMsg(err instanceof Error ? err.message : 'Ses durumu alınamadı.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMeta(false);
      });

    return () => {
      controller.abort();
      clearPoll();
      const el = audioRef.current;
      if (el && el.currentTime >= 2) {
        const dur = Number.isFinite(el.duration) ? el.duration : meta?.durationSec || 0;
        saveTopicTtsProgress(topicId, section, el.currentTime, dur, { topicTitle }, true);
      }
    };
  }, [topicId, section, hasContent]);

  // Sunucudan başka cihazın güncel TTS pozisyonu gelirse (çalma yoksa) güncelle
  useEffect(() => {
    const onSynced = () => {
      const el = audioRef.current;
      if (el && !el.paused) return;
      const savedTts = getTopicReadingProgress(topicId).ttsByTab?.[section];
      if (!savedTts) return;
      const resumeSec =
        savedTts.positionSec >= 2 &&
        (savedTts.durationSec <= 0 || savedTts.positionSec < savedTts.durationSec - 1)
          ? savedTts.positionSec
          : 0;
      setCurrentTime(resumeSec);
      if (savedTts.durationSec > 0) setDuration(savedTts.durationSec);
      if (el && el.readyState >= 1 && el.getAttribute('src')) {
        el.currentTime = resumeSec;
        pendingSeekTimeRef.current = null;
      } else {
        pendingSeekTimeRef.current = resumeSec > 0 ? resumeSec : null;
      }
    };
    window.addEventListener('gelengi:reading-progress-synced', onSynced);
    return () => window.removeEventListener('gelengi:reading-progress-synced', onSynced);
  }, [topicId, section]);

  // Blok listesi değiştiğinde üst bileşene bildir
  useEffect(() => {
    onBlocksChangeRef.current?.(blocks);
  }, [blocks]);

  // Oynatma durumu ve aktif blok değiştiğinde üst bileşene bildir
  useEffect(() => {
    onPlaybackChangeRef.current?.({
      isPlaying,
      currentTime,
      activeBlockIndex,
      sessionActive,
    });
  }, [isPlaying, currentTime, activeBlockIndex, sessionActive]);

  // Generating durumunda 1.5 sn aralıkla ilerlemeyi takip et
  useEffect(() => {
    clearPoll();
    if (!hasContent || meta?.status !== 'generating') return;

    const controller = new AbortController();
    pollTimerRef.current = window.setTimeout(() => {
      fetchMeta(controller.signal).catch((err) => {
        if (controller.signal.aborted) return;
        setErrorMsg(err instanceof Error ? err.message : 'Ses hazırlama durumu alınamadı.');
      });
    }, 1500);

    return () => {
      controller.abort();
      clearPoll();
    };
  }, [meta?.status, meta?.doneChunks, topicId, section, hasContent]);

  // Ses hazır olduğunda otomatik oynatma istenmişse başlat
  useEffect(() => {
    if (meta?.status === 'ready' && meta.audioUrl && autoPlayWhenReady && audioRef.current) {
      const audio = audioRef.current;
      if (audio.getAttribute('src') !== meta.audioUrl) {
        audio.src = meta.audioUrl;
      }
      applyPlaybackRate(audio, playbackRate);
      audio
        .play()
        .then(() => {
          setAutoPlayWhenReady(false);
        })
        .catch(() => {
          setAutoPlayWhenReady(false);
        });
    }
  }, [meta?.status, meta?.audioUrl, autoPlayWhenReady, playbackRate]);

  // Üst bileşenden gelen blok atlama (seekRequest) isteğini uygula
  useEffect(() => {
    if (!seekRequest || seekRequest.seq === lastSeekSeqRef.current) return;
    lastSeekSeqRef.current = seekRequest.seq;

    if (meta?.status !== 'ready' || !meta.audioUrl || !audioRef.current) {
      return;
    }

    const audio = audioRef.current;
    const targetTime = Math.max(0, seekRequest.time);
    setErrorMsg('');
    setSessionActive(true);

    if (audio.getAttribute('src') !== meta.audioUrl) {
      pendingSeekTimeRef.current = targetTime;
      audio.src = meta.audioUrl;
      applyPlaybackRate(audio, playbackRate);
      audio.play().catch(() => {
        setErrorMsg('Tarayıcı ses oynatmayı engelledi, tekrar deneyin.');
      });
      return;
    }

    if (audio.readyState >= 1) {
      audio.currentTime = targetTime;
      setCurrentTime(targetTime);
    } else {
      pendingSeekTimeRef.current = targetTime;
    }

    const maxDur = Number.isFinite(audio.duration) ? audio.duration : duration || meta?.durationSec || 0;
    saveTopicTtsProgress(topicId, section, targetTime, maxDur, { topicTitle });

    applyPlaybackRate(audio, playbackRate);
    if (audio.paused) {
      audio.play().catch(() => {
        setErrorMsg('Tarayıcı ses oynatmayı engelledi, tekrar deneyin.');
      });
    }
  }, [seekRequest, meta?.status, meta?.audioUrl, playbackRate]);

  // Hız değişimini aktif audio elementine anında uygula
  useEffect(() => {
    try {
      localStorage.setItem(SPEED_STORAGE_KEY, String(playbackRate));
    } catch {
      // ignore
    }
    if (audioRef.current) {
      applyPlaybackRate(audioRef.current, playbackRate);
    }
  }, [playbackRate]);

  if (!hasContent) return null;

  const handleListenOrToggle = async () => {
    setErrorMsg('');

    if (meta?.status === 'ready' && meta.audioUrl && audioRef.current) {
      const audio = audioRef.current;
      if (audio.getAttribute('src') !== meta.audioUrl) {
        audio.src = meta.audioUrl;
      }
      applyPlaybackRate(audio, playbackRate);
      if (audio.paused) {
        setSessionActive(true);
        try {
          await audio.play();
        } catch {
          setErrorMsg('Tarayıcı ses oynatmayı engelledi, tekrar deneyin.');
        }
      } else {
        audio.pause();
      }
      return;
    }

    if (meta?.status === 'generating' || starting) {
      return;
    }

    setStarting(true);
    setAutoPlayWhenReady(true);
    setSessionActive(true);
    try {
      const res = await apiFetch<TtsMetaResponse>(
        `/api/tts/topics/${topicId}/sections/${section}/synthesize`,
        { method: 'POST' }
      );
      setMeta(res);
    } catch (err) {
      setAutoPlayWhenReady(false);
      setErrorMsg(err instanceof Error ? err.message : 'Sesli okuma başlatılamadı.');
    } finally {
      setStarting(false);
    }
  };

    const seekBy = (deltaSec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const maxDur = Number.isFinite(audio.duration) ? audio.duration : duration;
    const next = Math.max(0, Math.min(maxDur || 0, audio.currentTime + deltaSec));
    audio.currentTime = next;
    setCurrentTime(next);
    saveTopicTtsProgress(topicId, section, next, maxDur || meta?.durationSec || 0, {
      topicTitle,
    });
  };

  const handleSeekInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    if (audioRef.current) {
      audioRef.current.currentTime = val;
    }
    setCurrentTime(val);
    const maxDur =
      audioRef.current && Number.isFinite(audioRef.current.duration)
        ? audioRef.current.duration
        : duration || meta?.durationSec || 0;
    saveTopicTtsProgress(topicId, section, val, maxDur, { topicTitle });
  };

  const handleDismissDock = () => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    setAutoPlayWhenReady(false);
    setSessionActive(false);
    setSpeedMenuOpen(false);
  };

  const isGenerating = meta?.status === 'generating' || starting;
  const isReady = meta?.status === 'ready' && Boolean(meta.audioUrl);
  const isUnavailable = meta?.status === 'unavailable';
  const progressText =
    meta?.totalChunks && meta.totalChunks > 0
      ? `${meta.doneChunks ?? 0}/${meta.totalChunks}`
      : '';
  const totalDisplayDuration =
    duration > 0 ? duration : meta?.durationSec || meta?.estimatedSeconds || 0;

  return (
    <>
      <audio
        ref={audioRef}
        preload="none"
        aria-label={`${topicTitle} sesli özeti`}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          applyPlaybackRate(el, playbackRate);
          setDuration(Number.isFinite(el.duration) ? el.duration : 0);
          if (pendingSeekTimeRef.current !== null) {
            const target = pendingSeekTimeRef.current;
            pendingSeekTimeRef.current = null;
            el.currentTime = target;
            setCurrentTime(target);
          }
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          setCurrentTime(el.currentTime);
          const now = Date.now();
          if (now - lastTtsSaveAtRef.current >= 3000) {
            lastTtsSaveAtRef.current = now;
            const dur = Number.isFinite(el.duration) ? el.duration : duration || meta?.durationSec || 0;
            saveTopicTtsProgress(topicId, section, el.currentTime, dur, { topicTitle });
          }
        }}
        onPlay={() => {
          setIsPlaying(true);
          setSessionActive(true);
        }}
        onPause={(e) => {
          setIsPlaying(false);
          const el = e.currentTarget;
          const dur = Number.isFinite(el.duration) ? el.duration : duration || meta?.durationSec || 0;
          saveTopicTtsProgress(topicId, section, el.currentTime, dur, { topicTitle }, true);
        }}
        onEnded={(e) => {
          setIsPlaying(false);
          setCurrentTime(0);
          const el = e.currentTarget;
          const dur = Number.isFinite(el.duration) ? el.duration : duration || meta?.durationSec || 0;
          saveTopicTtsProgress(topicId, section, 0, dur, { topicTitle }, true);
        }}
        onError={() => {
          setIsPlaying(false);
          setErrorMsg('Ses dosyası yüklenirken hata oluştu.');
        }}
      />

      {!sessionActive ? (
        <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50/90 px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loadingMeta || isGenerating || isUnavailable}
                onClick={handleListenOrToggle}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  isUnavailable
                    ? 'cursor-not-allowed bg-stone-200 text-stone-500 dark:bg-stone-800 dark:text-stone-400'
                    : isPlaying
                      ? 'bg-amber-600 text-white hover:bg-amber-700'
                      : 'bg-clinic-teal text-white hover:bg-emerald-800 disabled:opacity-60'
                }`}
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Ses hazırlanıyor{progressText ? ` (${progressText})` : '...'}</span>
                  </>
                ) : isPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    <span>Duraklat</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>{isReady ? (currentTime > 0 ? 'Devam Et' : 'Sesli Dinle') : 'Sesli Dinle'}</span>
                  </>
                )}
              </button>

              {isReady && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => seekBy(-15)}
                    title="15 saniye geri sar"
                    className="inline-flex items-center gap-0.5 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
                  >
                    <RotateCcw className="h-3 w-3" />
                    15s
                  </button>
                  <button
                    type="button"
                    onClick={() => seekBy(15)}
                    title="15 saniye ileri sar"
                    className="inline-flex items-center gap-0.5 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
                  >
                    15s
                    <RotateCw className="h-3 w-3" />
                  </button>
                </div>
              )}

              {readMode && isReady && blocks.length > 0 && onToggleSync && (
                <button
                  type="button"
                  onClick={onToggleSync}
                  title="Sadece Oku modunda okunan bölümü metin üzerinde vurgula ve tıklayarak o bölümden dinle"
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                    syncEnabled
                      ? 'border-clinic-teal bg-emerald-50 text-clinic-teal dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300'
                  }`}
                >
                  <ListChecks className="h-3.5 w-3.5" />
                  Metin Takibi
                </button>
              )}

              {!isReady && !isUnavailable && !isGenerating && meta?.estimatedSeconds ? (
                <span className="text-[11px] text-stone-500 dark:text-stone-400">
                  ~{formatTime(meta.estimatedSeconds)} tahmini süre
                </span>
              ) : null}

              {isUnavailable && (
                <span
                  className="inline-flex items-center gap-1 text-[11px] text-stone-500 dark:text-stone-400"
                  title={meta?.setupHint ? `Kurulum komutu: ${meta.setupHint}` : undefined}
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  {meta?.message || 'Sunucuda sesli okuma modeli henüz kurulu değil.'}
                </span>
              )}
            </div>

            {/* Hız ayarı (0.75x – 3x) */}
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">Hız:</span>
              <div className="flex flex-wrap items-center gap-0.5">
                {SPEED_OPTIONS.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setPlaybackRate(rate)}
                    className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold transition ${
                      playbackRate === rate
                        ? 'bg-clinic-teal text-white'
                        : 'bg-white text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700'
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {isReady && (isPlaying || currentTime > 0 || duration > 0) && (
            <div className="mt-2 flex items-center gap-2">
              <span className="w-10 text-right font-mono text-[11px] text-stone-500">
                {formatTime(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={totalDisplayDuration || 1}
                step={0.5}
                value={currentTime}
                onChange={handleSeekInput}
                aria-label="Ses oynatma konumu"
                className="h-1.5 w-full cursor-pointer accent-clinic-teal"
              />
              <span className="w-10 font-mono text-[11px] text-stone-500">
                {formatTime(totalDisplayDuration)}
              </span>
            </div>
          )}

          {(errorMsg || meta?.status === 'failed') && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
              <span className="inline-flex items-center gap-1">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {errorMsg || meta?.error || 'Ses sentezi başarısız oldu.'}
              </span>
              <button
                type="button"
                onClick={handleListenOrToggle}
                className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 font-semibold text-rose-700 hover:bg-rose-100 dark:bg-stone-800 dark:text-rose-200"
              >
                <Play className="h-3 w-3" />
                Tekrar Dene
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-1.5 text-[11px] text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/30 dark:text-emerald-200">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-clinic-teal dark:text-emerald-400" />
              Sesli dinleme aktif — kontroller ekranın altında sabit
            </span>
            <button
              type="button"
              onClick={handleDismissDock}
              className="rounded-md px-2 py-0.5 font-semibold text-emerald-800 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
            >
              Kapat
            </button>
          </div>

          <div className="fixed inset-x-2 bottom-[calc(3.75rem+env(safe-area-inset-bottom,0px))] z-40 mx-auto max-w-3xl rounded-2xl border border-stone-200/90 bg-white/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-md lg:inset-x-4 lg:bottom-4 dark:border-stone-700 dark:bg-stone-900/95">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={loadingMeta || isGenerating || isUnavailable}
                  onClick={handleListenOrToggle}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    isUnavailable
                      ? 'cursor-not-allowed bg-stone-200 text-stone-500 dark:bg-stone-800 dark:text-stone-400'
                      : isPlaying
                        ? 'bg-amber-600 text-white hover:bg-amber-700'
                        : 'bg-clinic-teal text-white hover:bg-emerald-800 disabled:opacity-60'
                  }`}
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Hazırlanıyor{progressText ? ` (${progressText})` : '...'}</span>
                    </>
                  ) : isPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      <span>Duraklat</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>{isReady ? (currentTime > 0 ? 'Devam Et' : 'Sesli Dinle') : 'Sesli Dinle'}</span>
                    </>
                  )}
                </button>

                {isReady && (
                  <>
                    <button
                      type="button"
                      onClick={() => seekBy(-15)}
                      title="15 saniye geri sar"
                      className="inline-flex items-center gap-0.5 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
                    >
                      <RotateCcw className="h-3 w-3" />
                      15s
                    </button>
                    <button
                      type="button"
                      onClick={() => seekBy(15)}
                      title="15 saniye ileri sar"
                      className="inline-flex items-center gap-0.5 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
                    >
                      15s
                      <RotateCw className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setSpeedMenuOpen((v) => !v)}
                    title="Oynatma hızını değiştir"
                    className="rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200 dark:hover:bg-stone-700"
                  >
                    {playbackRate}x
                  </button>
                  {speedMenuOpen && (
                    <div className="absolute bottom-full right-0 mb-2 flex w-44 flex-wrap gap-1 rounded-xl border border-stone-200 bg-white p-1.5 shadow-xl dark:border-stone-700 dark:bg-stone-900">
                      {SPEED_OPTIONS.map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => {
                            setPlaybackRate(rate);
                            setSpeedMenuOpen(false);
                          }}
                          className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                            playbackRate === rate
                              ? 'bg-clinic-teal text-white'
                              : 'bg-stone-50 text-stone-700 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700'
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {readMode && isReady && blocks.length > 0 && onToggleSync && (
                  <button
                    type="button"
                    onClick={onToggleSync}
                    title="Sadece Oku modunda okunan bölümü metin üzerinde vurgula ve tıklayarak o bölümden dinle"
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                      syncEnabled
                        ? 'border-clinic-teal bg-emerald-50 text-clinic-teal dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300'
                    }`}
                  >
                    <ListChecks className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Metin Takibi</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleDismissDock}
                  aria-label="Sesli dinlemeyi kapat"
                  title="Sesli dinlemeyi kapat"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-200 bg-white text-stone-500 hover:bg-stone-100 hover:text-stone-800 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-400 dark:hover:bg-stone-700 dark:hover:text-stone-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {isReady && (
              <div className="mt-1.5 flex items-center gap-2">
                <span className="w-10 text-right font-mono text-[11px] text-stone-500">
                  {formatTime(currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={totalDisplayDuration || 1}
                  step={0.5}
                  value={currentTime}
                  onChange={handleSeekInput}
                  aria-label="Ses oynatma konumu"
                  className="h-1.5 w-full cursor-pointer accent-clinic-teal"
                />
                <span className="w-10 font-mono text-[11px] text-stone-500">
                  {formatTime(totalDisplayDuration)}
                </span>
              </div>
            )}

            {(errorMsg || meta?.status === 'failed') && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                <span className="inline-flex items-center gap-1">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  {errorMsg || meta?.error || 'Ses sentezi başarısız oldu.'}
                </span>
                <button
                  type="button"
                  onClick={handleListenOrToggle}
                  className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 font-semibold text-rose-700 hover:bg-rose-100 dark:bg-stone-800 dark:text-rose-200"
                >
                  <Play className="h-3 w-3" />
                  Tekrar Dene
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
};
