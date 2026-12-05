import React, { useEffect, useRef, useState } from 'react';
import { Eraser, PenTool, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import type { User } from '../types';

interface Props {
  topicId: number;
  user: User | null;
}

interface Stroke {
  color: string;
  width: number;
  eraser?: boolean;
  points: Array<{ x: number; y: number }>;
}

const PEN_COLORS = [
  { label: 'Siyah', value: '#1c1917' },
  { label: 'Lacivert', value: '#1d4ed8' },
  { label: 'Kırmızı', value: '#dc2626' },
  { label: 'Yeşil', value: '#0f6b5e' },
];

export const PersonalScratchpad: React.FC<Props> = ({ topicId, user }) => {
  const [textNote, setTextNote] = useState('');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [canvasHeight, setCanvasHeight] = useState(420);
  const [penColor, setPenColor] = useState('#1c1917');
  const [penWidth, setPenWidth] = useState(2.5);
  const [eraserMode, setEraserMode] = useState(false);
  const [penOnly, setPenOnly] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [loaded, setLoaded] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingStrokeRef = useRef<Stroke | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const localKey = `gelengi_personal_note_${topicId}`;

  useEffect(() => {
    setLoaded(false);
    setSaveStatus('idle');
    if (user) {
      apiFetch<{
        note: { text_note: string; strokes_json: string; canvas_height: number };
      }>(`/api/notes/topics/${topicId}/personal`)
        .then((d) => {
          setTextNote(d.note.text_note || '');
          setCanvasHeight(Math.max(420, d.note.canvas_height || 420));
          try {
            const parsed = JSON.parse(d.note.strokes_json || '[]') as Stroke[];
            setStrokes(Array.isArray(parsed) ? parsed : []);
          } catch {
            setStrokes([]);
          }
          setLoaded(true);
        })
        .catch(() => setLoaded(true));
    } else {
      try {
        const raw = localStorage.getItem(localKey);
        if (raw) {
          const parsed = JSON.parse(raw) as {
            text_note?: string;
            strokes?: Stroke[];
            canvas_height?: number;
          };
          setTextNote(parsed.text_note || '');
          setStrokes(Array.isArray(parsed.strokes) ? parsed.strokes : []);
          setCanvasHeight(Math.max(420, parsed.canvas_height || 420));
        } else {
          setTextNote('');
          setStrokes([]);
          setCanvasHeight(420);
        }
      } catch {
        setTextNote('');
        setStrokes([]);
        setCanvasHeight(420);
      }
      setLoaded(true);
    }
  }, [topicId, user?.id]);

  const redrawCanvas = (list: Stroke[], activeStroke?: Stroke | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(300, Math.round(rect.width * dpr));
    const targetH = Math.round(canvasHeight * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, canvasHeight);

    // Hafif noktalı/çizgili defter zemini
    ctx.strokeStyle = 'rgba(120, 113, 108, 0.14)';
    ctx.lineWidth = 1;
    for (let y = 28; y < canvasHeight; y += 28) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(rect.width, y);
      ctx.stroke();
    }

    const all = activeStroke ? [...list, activeStroke] : list;
    for (const s of all) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = s.eraser ? Math.max(14, s.width * 5) : s.width;
      if (s.eraser) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = s.color;
      }

      ctx.beginPath();
      ctx.moveTo(s.points[0].x * rect.width, s.points[0].y);
      if (s.points.length === 1) {
        ctx.lineTo(s.points[0].x * rect.width + 0.1, s.points[0].y + 0.1);
      } else {
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x * rect.width, s.points[i].y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  };

  useEffect(() => {
    redrawCanvas(strokes);
  }, [strokes, canvasHeight, loaded]);

  useEffect(() => {
    const onResize = () => redrawCanvas(strokes);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [strokes, canvasHeight]);

  const persistNow = async (nextText: string, nextStrokes: Stroke[], nextHeight: number) => {
    setSaveStatus('saving');
    try {
      if (user) {
        await apiFetch(`/api/notes/topics/${topicId}/personal`, {
          method: 'PUT',
          body: JSON.stringify({
            text_note: nextText,
            strokes_json: JSON.stringify(nextStrokes),
            canvas_height: nextHeight,
          }),
        });
      } else {
        localStorage.setItem(
          localKey,
          JSON.stringify({
            text_note: nextText,
            strokes: nextStrokes,
            canvas_height: nextHeight,
          })
        );
      }
      setSaveStatus('saved');
    } catch {
      setSaveStatus('idle');
    }
  };

  const schedulePersist = (nextText: string, nextStrokes: Stroke[], nextHeight: number) => {
    if (!loaded) return;
    setSaveStatus('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      persistNow(nextText, nextStrokes, nextHeight).catch(() => undefined);
    }, 700);
  };

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.min(canvasHeight, Math.max(0, e.clientY - rect.top)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (penOnly && e.pointerType !== 'pen') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getPoint(e);
    const widthBoost = e.pointerType === 'pen' && e.pressure > 0 ? 0.7 + e.pressure * 0.6 : 1;
    drawingStrokeRef.current = {
      color: penColor,
      width: Number((penWidth * widthBoost).toFixed(2)),
      eraser: eraserMode,
      points: [pt],
    };
    redrawCanvas(strokes, drawingStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingStrokeRef.current) return;
    if (penOnly && e.pointerType !== 'pen') return;
    const pt = getPoint(e);
    drawingStrokeRef.current.points.push(pt);
    redrawCanvas(strokes, drawingStrokeRef.current);
  };

  const handlePointerUp = () => {
    if (!drawingStrokeRef.current) return;
    const finished = drawingStrokeRef.current;
    drawingStrokeRef.current = null;
    const next = [...strokes, finished];
    setStrokes(next);
    schedulePersist(textNote, next, canvasHeight);
  };

  const handleUndo = () => {
    if (strokes.length === 0) return;
    const next = strokes.slice(0, -1);
    setStrokes(next);
    schedulePersist(textNote, next, canvasHeight);
  };

  const handleClear = () => {
    setStrokes([]);
    schedulePersist(textNote, [], canvasHeight);
  };

  const handleExtend = () => {
    const nextH = canvasHeight + 400;
    setCanvasHeight(nextH);
    schedulePersist(textNote, strokes, nextH);
  };

  return (
    <section className="mt-6 space-y-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-4 dark:border-stone-700 dark:bg-stone-900/50">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-stone-900 dark:text-stone-100">
            <PenTool className="h-4 w-4 text-clinic-teal" />
            Kişisel Çalışma Notum (Klavye &amp; Tablet Kalemi)
          </h3>
          <p className="text-[11px] text-stone-500">
            Bu alan sadece sana özel kaydedilir; sığmadıkça aşağıdan sınırsız uzatabilirsin.
          </p>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <span className="text-stone-500">
            {saveStatus === 'saving'
              ? 'Kaydediliyor...'
              : saveStatus === 'saved'
                ? 'Kaydedildi'
                : ''}
          </span>
          <button
            type="button"
            onClick={() => persistNow(textNote, strokes, canvasHeight)}
            className="inline-flex items-center gap-1 rounded-lg bg-clinic-teal px-2.5 py-1 font-semibold text-white hover:bg-emerald-800"
          >
            <Save className="h-3 w-3" />
            Kaydet
          </button>
        </div>
      </div>

      {/* Klavye ile Not */}
      <textarea
        rows={3}
        value={textNote}
        onChange={(e) => {
          const val = e.target.value;
          setTextNote(val);
          schedulePersist(val, strokes, canvasHeight);
        }}
        placeholder="Klavye ile kendine özel notlar, hatırlatmalar veya sorular yaz..."
        className="w-full rounded-xl border border-stone-300 bg-white p-3 text-xs leading-relaxed focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-950"
      />

      {/* Kalem Araç Çubuğu */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-950">
        <div className="flex items-center gap-1.5">
          {PEN_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              title={c.label}
              onClick={() => {
                setPenColor(c.value);
                setEraserMode(false);
              }}
              className={`h-5 w-5 rounded-full border-2 ${
                !eraserMode && penColor === c.value
                  ? 'border-amber-500 scale-110'
                  : 'border-stone-300 dark:border-stone-600'
              }`}
              style={{ backgroundColor: c.value }}
            />
          ))}
        </div>

        <select
          value={penWidth}
          onChange={(e) => setPenWidth(Number(e.target.value))}
          className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-[11px] dark:border-stone-700 dark:bg-stone-900"
        >
          <option value={1.5}>İnce</option>
          <option value={2.5}>Orta</option>
          <option value={4.5}>Kalın</option>
        </select>

        <button
          type="button"
          onClick={() => setEraserMode((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ${
            eraserMode
              ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'
              : 'border border-stone-200 dark:border-stone-700'
          }`}
        >
          <Eraser className="h-3.5 w-3.5" />
          Silgi
        </button>

        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1 dark:border-stone-700">
          <input
            type="checkbox"
            checked={penOnly}
            onChange={(e) => setPenOnly(e.target.checked)}
            className="accent-clinic-teal"
          />
          <span>Yalnız Kalem (Avuç Reddi)</span>
        </label>

        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleUndo}
            disabled={strokes.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 disabled:opacity-40 dark:border-stone-700"
          >
            <RotateCcw className="h-3 w-3" />
            Geri Al
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={strokes.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-rose-700 disabled:opacity-40 dark:border-rose-900 dark:text-rose-300"
          >
            <Trash2 className="h-3 w-3" />
            Temizle
          </button>
        </div>
      </div>

      {/* Çizim Alanı */}
      <div className="overflow-hidden rounded-xl border border-stone-300 bg-white dark:border-stone-700 dark:bg-stone-100">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            height: `${canvasHeight}px`,
            width: '100%',
            touchAction: penOnly ? 'pan-y' : 'none',
            display: 'block',
          }}
        />
      </div>

      <button
        type="button"
        onClick={handleExtend}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-stone-300 bg-white py-2 text-xs font-semibold text-stone-700 hover:border-clinic-teal hover:text-clinic-teal dark:border-stone-700 dark:bg-stone-950 dark:text-stone-300"
      >
        <Plus className="h-3.5 w-3.5" />
        Alanı Aşağıya Uzat (+400 px · Şu an {canvasHeight} px)
      </button>
    </section>
  );
};
