import React, { useEffect, useRef, useState } from 'react';
import { Coffee, Pause, Play, RotateCcw, Timer } from 'lucide-react';
import { apiFetch } from '../api';
import { recordAnonActivity } from '../storage';
import type { User } from '../types';

interface Props {
  user: User | null;
}

const PRESETS = [
  { id: '25-5', label: '25 / 5', focus: 25, rest: 5 },
  { id: '50-10', label: '50 / 10', focus: 50, rest: 10 },
] as const;

function playSoftChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.55);
  } catch {
    // Ses engellenirse sessiz devam et
  }
}

export const PomodoroWidget: React.FC<Props> = ({ user }) => {
  const [presetIdx, setPresetIdx] = useState<0 | 1>(0);
  const [phase, setPhase] = useState<'focus' | 'rest'>('focus');
  const [running, setRunning] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(PRESETS[0].focus * 60);

  const preset = PRESETS[presetIdx];
  const loggedRef = useRef(false);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev > 1) return prev - 1;
        // Süre doldu
        playSoftChime();
        if (phase === 'focus' && !loggedRef.current) {
          loggedRef.current = true;
          if (user) {
            apiFetch('/api/notes/activity/minutes', {
              method: 'POST',
              body: JSON.stringify({ minutes: preset.focus }),
            })
              .then(() => window.dispatchEvent(new Event('gelengi:activity-changed')))
              .catch(() => undefined);
          } else {
            recordAnonActivity('minutes', preset.focus);
          }
          setPhase('rest');
          return preset.rest * 60;
        }
        loggedRef.current = false;
        setPhase('focus');
        setRunning(false);
        return preset.focus * 60;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, phase, preset.focus, preset.rest, user]);

  const switchPreset = () => {
    const nextIdx: 0 | 1 = presetIdx === 0 ? 1 : 0;
    setPresetIdx(nextIdx);
    setRunning(false);
    setPhase('focus');
    loggedRef.current = false;
    setSecondsLeft(PRESETS[nextIdx].focus * 60);
  };

  const reset = () => {
    setRunning(false);
    setPhase('focus');
    loggedRef.current = false;
    setSecondsLeft(preset.focus * 60);
  };

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div
      className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1 text-[11px] font-semibold ${
        phase === 'rest'
          ? 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200'
          : running
            ? 'border-emerald-300 bg-emerald-50 text-clinic-teal dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
            : 'border-stone-200 bg-stone-50 text-stone-700 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-200'
      }`}
      title={`Pomodoro (${preset.label} dk)`}
    >
      {phase === 'rest' ? (
        <Coffee className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <Timer className="h-3.5 w-3.5 shrink-0" />
      )}
      <span className="tabular-nums font-bold">
        {mm}:{ss}
      </span>
      <button
        type="button"
        onClick={() => {
          loggedRef.current = false;
          setRunning((r) => !r);
        }}
        title={running ? 'Duraklat' : 'Başlat'}
        className="rounded p-0.5 hover:bg-white/70 dark:hover:bg-stone-700"
      >
        {running ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
      </button>
      <button
        type="button"
        onClick={reset}
        title="Sıfırla"
        className="rounded p-0.5 hover:bg-white/70 dark:hover:bg-stone-700"
      >
        <RotateCcw className="h-3 w-3" />
      </button>
      <button
        type="button"
        onClick={switchPreset}
        title="Süre Modu Değiştir (25/5 veya 50/10)"
        className="hidden rounded bg-white/70 px-1 text-[10px] hover:bg-white sm:inline dark:bg-stone-900/60"
      >
        {preset.label}
      </button>
    </div>
  );
};
