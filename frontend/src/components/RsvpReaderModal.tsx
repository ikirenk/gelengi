import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  X,
  Zap,
} from 'lucide-react';
import {
  getRsvpPrefs,
  getTopicReadingProgress,
  saveRsvpPrefs,
  saveTopicRsvpProgress,
  type NoteReadingTab,
  type RsvpPrefs,
} from '../storage';

interface Props {
  open: boolean;
  onClose: () => void;
  topicId: number;
  tabKey: NoteReadingTab;
  topicTitle: string;
  courseName?: string;
  tabLabel: string;
  markdown: string;
  onProgressChange?: (wordIndex: number, totalWords: number) => void;
}

interface RsvpToken {
  text: string;
  section: string;
  multiplier: number;
}

function cleanLatexAndMarkdown(raw: string): string {
  let s = raw
    // Linkleri etiketine indirge, görselleri atla
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

  // Yaygın $...$ LaTeX sembollerini okunabilir Unicode karşılıklarına çevir
  s = s
    .replace(/\\geq?\b/g, '≥')
    .replace(/\\leq?\b/g, '≤')
    .replace(/\\neq?\b/g, '≠')
    .replace(/\\approx\b/g, '≈')
    .replace(/\\pm\b/g, '±')
    .replace(/\\times\b/g, '×')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\rightarrow\b|\\to\b/g, '→')
    .replace(/\\leftarrow\b/g, '←')
    .replace(/\\leftrightarrow\b/g, '↔')
    .replace(/\\uparrow\b/g, '↑')
    .replace(/\\downarrow\b/g, '↓')
    .replace(/\\alpha\b/g, 'α')
    .replace(/\\beta\b/g, 'β')
    .replace(/\\gamma\b/g, 'γ')
    .replace(/\\delta\b/g, 'δ')
    .replace(/\\Delta\b/g, 'Δ')
    .replace(/\\mu\b/g, 'μ')
    .replace(/\\kappa\b/g, 'κ')
    .replace(/\\lambda\b/g, 'λ')
    .replace(/\\%/g, '%')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\(?:frac)\{([^}]*)\}\{([^}]*)\}/g, '$1/$2')
    .replace(/\$/g, '')
    .replace(/[{}]/g, '');

  // Markdown vurgulama, kod ve alıntı işaretlerini temizle
  s = s
    .replace(/^>\s*/gm, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/[*_`]/g, '');

  return s;
}

export function tokenizeMarkdownForRsvp(markdown: string): RsvpToken[] {
  const tokens: RsvpToken[] = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let currentSection = '';
  let inCodeFence = false;

  for (let li = 0; li < lines.length; li++) {
    const rawLine = lines[li].trim();
    if (!rawLine) {
      if (tokens.length > 0) {
        tokens[tokens.length - 1].multiplier = Math.max(tokens[tokens.length - 1].multiplier, 1.6);
      }
      continue;
    }

    if (rawLine.startsWith('```')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    // Yatay çizgi ve tablo hizalama satırlarını atla
    if (/^[-*_]{3,}$/.test(rawLine)) continue;
    if (/^\|?[\s:|-]+\|?$/.test(rawLine) && rawLine.includes('-')) continue;

    const headingMatch = rawLine.match(/^#{1,4}\s+(.+)$/);
    let lineText = rawLine;
    let isHeading = false;

    if (headingMatch) {
      isHeading = true;
      lineText = cleanLatexAndMarkdown(headingMatch[1]).trim();
      if (lineText) {
        currentSection = lineText;
      }
    } else {
      // Liste öneklerini ve tablo sütun ayırıcılarını sadeleştir
      lineText = lineText
        .replace(/^[-*+]\s+/, '')
        .replace(/^\d+[.)]\s+/, '');
      if (lineText.startsWith('|') || lineText.endsWith('|')) {
        lineText = lineText
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .replace(/\s*\|\s*/g, ' · ');
      }
      lineText = cleanLatexAndMarkdown(lineText);
    }

    const words = lineText
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length > 0 && w !== '·');

    if (words.length === 0) continue;

    words.forEach((word, idx) => {
      let multiplier = 1;
      if (/[.!?:]["')\]]*$/.test(word)) {
        multiplier = Math.max(multiplier, 1.9);
      } else if (/[,;—–]["')\]]*$/.test(word)) {
        multiplier = Math.max(multiplier, 1.35);
      }
      if (word.length >= 12) {
        multiplier = Math.max(multiplier, 1.25);
      }
      if (isHeading && idx === words.length - 1) {
        multiplier = Math.max(multiplier, 1.6);
      }
      tokens.push({
        text: word,
        section: currentSection,
        multiplier,
      });
    });
  }

  return tokens;
}

function splitWordAtOrp(word: string): { before: string; pivot: string; after: string } {
  if (!word) return { before: '', pivot: '', after: '' };
  const chars = Array.from(word);
  const coreIndices: number[] = [];
  chars.forEach((ch, idx) => {
    if (/[A-Za-zÇĞİÖŞÜçğıöşü0-9]/.test(ch)) {
      coreIndices.push(idx);
    }
  });

  if (coreIndices.length === 0) {
    const mid = Math.floor(chars.length / 2);
    return {
      before: chars.slice(0, mid).join(''),
      pivot: chars[mid] || '',
      after: chars.slice(mid + 1).join(''),
    };
  }

  const len = coreIndices.length;
  let corePos = 0;
  if (len <= 1) corePos = 0;
  else if (len <= 5) corePos = 1;
  else if (len <= 9) corePos = 2;
  else if (len <= 13) corePos = 3;
  else corePos = 4;

  const pivotIdx = coreIndices[Math.min(corePos, coreIndices.length - 1)];
  return {
    before: chars.slice(0, pivotIdx).join(''),
    pivot: chars[pivotIdx] || '',
    after: chars.slice(pivotIdx + 1).join(''),
  };
}

function formatRemaining(wordsLeft: number, wpm: number): string {
  if (wordsLeft <= 0) return '0 sn';
  const totalSec = Math.max(1, Math.round((wordsLeft / Math.max(60, wpm)) * 60));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min === 0) return `${sec} sn`;
  return `${min} dk ${sec} sn`;
}

export const RsvpReaderModal: React.FC<Props> = ({
  open,
  onClose,
  topicId,
  tabKey,
  topicTitle,
  courseName,
  tabLabel,
  markdown,
  onProgressChange,
}) => {
  const tokens = useMemo(() => tokenizeMarkdownForRsvp(markdown), [markdown]);
  const [prefs, setPrefs] = useState<RsvpPrefs>(() => getRsvpPrefs());
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [resumedFromSaved, setResumedFromSaved] = useState(false);

  const indexRef = useRef(0);
  const totalRef = useRef(tokens.length);
  const onProgressChangeRef = useRef(onProgressChange);
  onProgressChangeRef.current = onProgressChange;

  useEffect(() => {
    indexRef.current = index;
  }, [index]);

  useEffect(() => {
    totalRef.current = tokens.length;
  }, [tokens.length]);

  const persistPosition = useCallback(
    (wordIdx: number) => {
      if (totalRef.current <= 0) return;
      const clamped = Math.max(0, Math.min(totalRef.current - 1, wordIdx));
      saveTopicRsvpProgress(topicId, tabKey, clamped, totalRef.current, {
        topicTitle,
        courseName,
      });
      onProgressChangeRef.current?.(clamped, totalRef.current);
    },
    [topicId, tabKey, topicTitle, courseName]
  );

  // Modal açıldığında kaldığı kelimeyi yükle
  useEffect(() => {
    if (!open) return;
    setPlaying(false);
    const saved = getTopicReadingProgress(topicId).rsvpByTab?.[tabKey];
    const startIdx =
      saved && tokens.length > 0
        ? Math.max(0, Math.min(tokens.length - 1, saved.wordIndex))
        : 0;
    indexRef.current = startIdx;
    setIndex(startIdx);
    setResumedFromSaved(startIdx > 0);
  }, [open, topicId, tabKey, tokens.length]);

  // Modal kapanırken veya unmount olurken son pozisyonu kaydet
  useEffect(() => {
    if (!open) return;
    return () => {
      persistPosition(indexRef.current);
    };
  }, [open, persistPosition]);

  // Oynatma döngüsü
  useEffect(() => {
    if (!open || !playing || tokens.length === 0) return;
    if (index >= tokens.length - 1) {
      setPlaying(false);
      persistPosition(tokens.length - 1);
      return;
    }

    const step = prefs.chunkSize === 2 && index + 1 < tokens.length ? 2 : 1;
    const tokenA = tokens[index];
    const tokenB = step === 2 ? tokens[index + 1] : null;
    const mult = Math.max(tokenA?.multiplier || 1, tokenB?.multiplier || 1);
    const baseMs = (60_000 / prefs.wpm) * step;
    const delay = Math.max(45, Math.round(baseMs * mult));

    const timer = window.setTimeout(() => {
      setIndex((prev) => {
        const next = Math.min(tokens.length - 1, prev + step);
        indexRef.current = next;
        if (next % 5 === 0 || next >= tokens.length - 1) {
          persistPosition(next);
        }
        if (next >= tokens.length - 1) {
          setPlaying(false);
        }
        return next;
      });
    }, delay);

    return () => window.clearTimeout(timer);
  }, [open, playing, index, tokens, prefs.wpm, prefs.chunkSize, persistPosition]);

  const handleClose = useCallback(() => {
    setPlaying(false);
    persistPosition(indexRef.current);
    onClose();
  }, [persistPosition, onClose]);

  const updatePrefs = (patch: Partial<RsvpPrefs>) => {
    setPrefs((prev) => {
      const next: RsvpPrefs = {
        wpm: patch.wpm !== undefined ? Math.max(120, Math.min(750, patch.wpm)) : prev.wpm,
        chunkSize: patch.chunkSize ?? prev.chunkSize,
        orpHighlight: patch.orpHighlight ?? prev.orpHighlight,
      };
      saveRsvpPrefs(next);
      return next;
    });
  };

  const jumpTo = (nextIdx: number) => {
    if (tokens.length === 0) return;
    const clamped = Math.max(0, Math.min(tokens.length - 1, nextIdx));
    indexRef.current = clamped;
    setIndex(clamped);
    setResumedFromSaved(false);
    persistPosition(clamped);
  };

  const togglePlay = useCallback(() => {
    if (tokens.length === 0) return;
    setPlaying((prev) => {
      if (prev) {
        persistPosition(indexRef.current);
        return false;
      }
      if (indexRef.current >= tokens.length - 1) {
        indexRef.current = 0;
        setIndex(0);
      }
      setResumedFromSaved(false);
      return true;
    });
  }, [tokens.length, persistPosition]);

  // Klavye kısayolları: Space (Oynat/Duraklat), Sol/Sağ (Adım), Yukarı/Aşağı (Hız), Esc (Kapat)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      } else if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        jumpTo(indexRef.current - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlaying(false);
        jumpTo(indexRef.current + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        updatePrefs({ wpm: prefs.wpm + 25 });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        updatePrefs({ wpm: prefs.wpm - 25 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, handleClose, togglePlay, prefs.wpm]);

  if (!open) return null;

  const currentToken = tokens[index];
  const secondToken = prefs.chunkSize === 2 ? tokens[index + 1] : undefined;
  const pct =
    tokens.length <= 1 ? (tokens.length === 1 ? 100 : 0) : Math.round((index / (tokens.length - 1)) * 100);
  const wordsLeft = Math.max(0, tokens.length - 1 - index);
  const contextBefore = tokens.slice(Math.max(0, index - 5), index).map((t) => t.text).join(' ');
  const contextAfterStart = prefs.chunkSize === 2 && secondToken ? index + 2 : index + 1;
  const contextAfter = tokens
    .slice(contextAfterStart, Math.min(tokens.length, contextAfterStart + 5))
    .map((t) => t.text)
    .join(' ');
  const orpParts = splitWordAtOrp(currentToken?.text || '');
  const singleWordLen = (currentToken?.text || '').length;
  const singleWordSizeClass =
    singleWordLen <= 10
      ? 'text-3xl sm:text-5xl'
      : singleWordLen <= 14
        ? 'text-2xl sm:text-4xl'
        : singleWordLen <= 18
          ? 'text-xl sm:text-3xl'
          : singleWordLen <= 24
            ? 'text-base sm:text-2xl'
            : 'text-xs sm:text-xl';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/80 p-3 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="RSVP Hızlı Okuma"
    >
      <div className="flex w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-stone-200 bg-white shadow-2xl dark:border-stone-800 dark:bg-stone-900">
        {/* Üst Başlık */}
        <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-4 py-3 sm:px-5 dark:border-stone-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-clinic-teal dark:bg-emerald-950/70 dark:text-emerald-300">
                <Zap className="h-3 w-3" />
                RSVP Okuma
              </span>
              <span className="text-xs font-semibold text-stone-500 dark:text-stone-400">
                {tabLabel}
              </span>
              {resumedFromSaved && (
                <span className="rounded-lg bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  Kaldığın yerden devam
                </span>
              )}
            </div>
            <h2 className="mt-1 truncate text-sm font-bold text-stone-900 sm:text-base dark:text-stone-100">
              {topicTitle}
            </h2>
            {currentToken?.section && (
              <p className="truncate text-[11px] text-clinic-teal dark:text-emerald-400">
                Bölüm: {currentToken.section}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="RSVP okuyucuyu kapat"
            className="rounded-xl p-2 text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Odak Sahnesi */}
        <button
          type="button"
          onClick={togglePlay}
          className="group relative flex min-h-[210px] w-full flex-col items-center justify-center bg-stone-50 px-4 py-8 text-center transition focus:outline-none sm:min-h-[240px] dark:bg-stone-950"
          title="Başlat / Duraklat (Boşluk tuşu)"
        >
          {tokens.length === 0 ? (
            <p className="text-sm text-stone-500">Bu sekmede RSVP ile okunacak metin bulunmuyor.</p>
          ) : (
            <>
              {/* Merkez Hizalama Çizgileri */}
              <div className="pointer-events-none absolute inset-x-8 top-6 flex justify-center">
                <div className="h-3 w-0.5 rounded-full bg-clinic-amber/60" />
              </div>
              <div className="pointer-events-none absolute inset-x-8 bottom-6 flex justify-center">
                <div className="h-3 w-0.5 rounded-full bg-clinic-amber/60" />
              </div>

              {prefs.chunkSize === 1 ? (
                singleWordLen <= 14 ? (
                  <div
                    className={`grid w-full max-w-xl grid-cols-[1fr_auto_1fr] items-baseline font-mono font-bold tracking-tight ${singleWordSizeClass}`}
                  >
                    <span className="whitespace-nowrap text-right text-stone-900 dark:text-stone-100">
                      {orpParts.before}
                    </span>
                    <span
                      className={
                        prefs.orpHighlight
                          ? 'text-clinic-amber dark:text-amber-400'
                          : 'text-stone-900 dark:text-stone-100'
                      }
                    >
                      {orpParts.pivot}
                    </span>
                    <span className="whitespace-nowrap text-left text-stone-900 dark:text-stone-100">
                      {orpParts.after}
                    </span>
                  </div>
                ) : (
                  <div
                    className={`inline-flex max-w-full flex-wrap items-baseline justify-center break-words font-mono font-bold tracking-tight ${singleWordSizeClass}`}
                  >
                    <span className="text-stone-900 dark:text-stone-100">{orpParts.before}</span>
                    <span
                      className={
                        prefs.orpHighlight
                          ? 'text-clinic-amber dark:text-amber-400'
                          : 'text-stone-900 dark:text-stone-100'
                      }
                    >
                      {orpParts.pivot}
                    </span>
                    <span className="text-stone-900 dark:text-stone-100">{orpParts.after}</span>
                  </div>
                )
              ) : (
                <div className="flex max-w-xl flex-wrap items-baseline justify-center gap-3 font-mono text-2xl font-bold tracking-tight sm:text-4xl">
                  <span>
                    <span className="text-stone-900 dark:text-stone-100">{orpParts.before}</span>
                    <span
                      className={
                        prefs.orpHighlight
                          ? 'text-clinic-amber dark:text-amber-400'
                          : 'text-stone-900 dark:text-stone-100'
                      }
                    >
                      {orpParts.pivot}
                    </span>
                    <span className="text-stone-900 dark:text-stone-100">{orpParts.after}</span>
                  </span>
                  {secondToken && (
                    <span className="text-stone-700 dark:text-stone-300">{secondToken.text}</span>
                  )}
                </div>
              )}

              {/* Duraklatıldığında Çevre Bağlam */}
              <div className="mt-5 min-h-[24px] max-w-xl px-2 text-xs text-stone-400 dark:text-stone-500">
                {!playing ? (
                  <p className="line-clamp-2">
                    {contextBefore && <span className="opacity-75">…{contextBefore} </span>}
                    <span className="font-semibold text-stone-700 dark:text-stone-200">
                      [{currentToken?.text}
                      {secondToken ? ` ${secondToken.text}` : ''}]
                    </span>
                    {contextAfter && <span className="opacity-75"> {contextAfter}…</span>}
                  </p>
                ) : (
                  <span className="text-[11px] opacity-60">Duraklatmak için ekrana dokun veya Boşluk</span>
                )}
              </div>
            </>
          )}
        </button>

        {/* İlerleme Çubuğu */}
        <div className="border-t border-stone-200 px-4 pt-3 pb-4 sm:px-5 dark:border-stone-800">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-stone-500 dark:text-stone-400">
            <span>
              {tokens.length > 0 ? `${index + 1} / ${tokens.length} kelime (%${pct})` : '0 / 0'}
            </span>
            <span>Kalan süre: ~{formatRemaining(wordsLeft, prefs.wpm)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0, tokens.length - 1)}
            value={index}
            disabled={tokens.length === 0}
            onChange={(e) => {
              setPlaying(false);
              jumpTo(Number(e.target.value));
            }}
            aria-label="Okuma konumu"
            className="h-2 w-full cursor-pointer accent-clinic-teal"
          />

          {/* Oynatma Kontrolleri */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  jumpTo(0);
                }}
                disabled={tokens.length === 0}
                title="Baştan Başla"
                className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-40 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Başa</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  jumpTo(index - 10);
                }}
                disabled={tokens.length === 0 || index === 0}
                title="10 kelime geri"
                className="inline-flex items-center gap-0.5 rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-40 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
              >
                <SkipBack className="h-3.5 w-3.5" />
                10
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  jumpTo(index - 1);
                }}
                disabled={tokens.length === 0 || index === 0}
                title="1 kelime geri"
                className="rounded-xl border border-stone-200 p-2 text-stone-700 hover:bg-stone-100 disabled:opacity-40 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={togglePlay}
                disabled={tokens.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl bg-clinic-teal px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-40"
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {playing ? 'Duraklat' : index > 0 ? 'Devam Et' : 'Başlat'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  jumpTo(index + 1);
                }}
                disabled={tokens.length === 0 || index >= tokens.length - 1}
                title="1 kelime ileri"
                className="rounded-xl border border-stone-200 p-2 text-stone-700 hover:bg-stone-100 disabled:opacity-40 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  jumpTo(index + 10);
                }}
                disabled={tokens.length === 0 || index >= tokens.length - 1}
                title="10 kelime ileri"
                className="inline-flex items-center gap-0.5 rounded-xl border border-stone-200 px-2.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-40 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
              >
                10
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Hız ve Görünüm Ayarları */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-xl border border-stone-200 px-2 py-1 dark:border-stone-700">
                <button
                  type="button"
                  onClick={() => updatePrefs({ wpm: prefs.wpm - 25 })}
                  aria-label="Hızı azalt"
                  className="rounded-lg p-1 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[66px] text-center font-mono text-xs font-bold text-stone-800 dark:text-stone-100">
                  {prefs.wpm} WPM
                </span>
                <button
                  type="button"
                  onClick={() => updatePrefs({ wpm: prefs.wpm + 25 })}
                  aria-label="Hızı artır"
                  className="rounded-lg p-1 text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => updatePrefs({ chunkSize: prefs.chunkSize === 1 ? 2 : 1 })}
                className="rounded-xl border border-stone-200 px-2.5 py-1.5 text-[11px] font-semibold text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
                title="Tek veya iki kelime göster"
              >
                {prefs.chunkSize} Kelime
              </button>

              <button
                type="button"
                onClick={() => updatePrefs({ orpHighlight: !prefs.orpHighlight })}
                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  prefs.orpHighlight
                    ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                    : 'border-stone-200 text-stone-600 dark:border-stone-700 dark:text-stone-300'
                }`}
                title="Odak harfini (ORP) vurgula"
              >
                <Eye className="h-3.5 w-3.5" />
                Odak
              </button>
            </div>
          </div>

          <div className="mt-2.5 flex items-center gap-3">
            <span className="text-[10px] font-semibold text-stone-400">120</span>
            <input
              type="range"
              min={120}
              max={750}
              step={15}
              value={prefs.wpm}
              onChange={(e) => updatePrefs({ wpm: Number(e.target.value) })}
              aria-label="Dakikadaki kelime sayısı"
              className="h-1.5 flex-1 cursor-pointer accent-clinic-amber"
            />
            <span className="text-[10px] font-semibold text-stone-400">750 WPM</span>
          </div>
        </div>
      </div>
    </div>
  );
};
