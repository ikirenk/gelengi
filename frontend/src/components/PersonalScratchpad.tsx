import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Eraser,
  Hand,
  Highlighter,
  PenTool,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiFetch } from '../api';
import type { User } from '../types';

export type ScratchpadTabKey = 'ozet' | 'super' | 'sozlu';
type ToolMode = 'scroll' | 'pen' | 'highlighter' | 'eraser';

interface Props {
  topicId: number;
  user: User | null;
  tabKey?: ScratchpadTabKey;
  children?: React.ReactNode;
}

interface Stroke {
  tool?: 'pen' | 'highlighter' | 'eraser';
  color: string;
  width: number;
  eraser?: boolean;
  points: Array<{ x: number; y: number }>;
}

interface TabBoardState {
  strokes: Stroke[];
  extraHeight: number;
}

interface StoredBoardV2 {
  v: 2;
  docWidth: number;
  tabs: Record<string, TabBoardState>;
}

const LOGICAL_WIDTH = 760;
const DEFAULT_EXTRA_HEIGHT = 240;
const READ_MODE_KEY = 'gelengi_note_read_mode';
const MAX_UNDO = 40;

const PEN_COLORS = [
  { label: 'Siyah', value: '#1c1917' },
  { label: 'Lacivert', value: '#1d4ed8' },
  { label: 'Kırmızı', value: '#dc2626' },
  { label: 'Yeşil', value: '#0f6b5e' },
];

const HIGHLIGHTER_COLORS = [
  { label: 'Sarı', value: '#fde047' },
  { label: 'Yeşil', value: '#86efac' },
  { label: 'Pembe', value: '#f9a8d4' },
  { label: 'Mavi', value: '#93c5fd' },
  { label: 'Turuncu', value: '#fdba74' },
];

function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

function hitTestStroke(s: Stroke, x: number, y: number): boolean {
  const pts = s.points;
  if (!pts || pts.length === 0) return false;
  const radius = Math.max(12, (s.width || 2.5) / 2 + 10);
  if (pts.length === 1) {
    return Math.hypot(x - pts[0].x, y - pts[0].y) <= radius;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    if (pointToSegmentDist(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= radius) {
      return true;
    }
  }
  return false;
}

function parseStoredBoard(
  rawJson: string | undefined,
  fallbackHeight: number
): Record<string, TabBoardState> {
  if (!rawJson) {
    return {};
  }
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      (parsed as StoredBoardV2).v === 2 &&
      (parsed as StoredBoardV2).tabs
    ) {
      const v2 = parsed as StoredBoardV2;
      const out: Record<string, TabBoardState> = {};
      for (const [k, v] of Object.entries(v2.tabs)) {
        out[k] = {
          strokes: Array.isArray(v?.strokes) ? v.strokes : [],
          extraHeight: Math.max(160, Number(v?.extraHeight) || DEFAULT_EXTRA_HEIGHT),
        };
      }
      return out;
    }
    if (Array.isArray(parsed)) {
      const migrated: Stroke[] = parsed.map((s: Stroke) => ({
        ...s,
        tool: s.eraser ? 'eraser' : s.tool || 'pen',
        points: Array.isArray(s.points)
          ? s.points.map((p) => ({
              x: p.x <= 1.05 ? Math.round(p.x * LOGICAL_WIDTH * 10) / 10 : p.x,
              y: Math.round(p.y * 10) / 10,
            }))
          : [],
      }));
      return {
        ozet: {
          strokes: migrated,
          extraHeight: Math.max(DEFAULT_EXTRA_HEIGHT, fallbackHeight || DEFAULT_EXTRA_HEIGHT),
        },
      };
    }
  } catch {
    return {};
  }
  return {};
}

export const PersonalScratchpad: React.FC<Props> = ({
  topicId,
  user,
  tabKey = 'ozet',
  children,
}) => {
  const [readMode, setReadMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(READ_MODE_KEY);
      if (saved === '1' || saved === 'true') return true;
      if (saved === '0' || saved === 'false') return false;
    } catch {
      // ignore
    }
    return typeof window !== 'undefined' && window.innerWidth < 768;
  });

  const [textNote, setTextNote] = useState('');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [extraHeight, setExtraHeight] = useState(DEFAULT_EXTRA_HEIGHT);

  const [tool, setTool] = useState<ToolMode>('pen');
  const [penColor, setPenColor] = useState('#1c1917');
  const [penWidth, setPenWidth] = useState(2.5);
  const [highlightColor, setHighlightColor] = useState('#fde047');
  const [highlightWidth, setHighlightWidth] = useState(20);
  const [penOnly, setPenOnly] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [canUndo, setCanUndo] = useState(false);

  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [loaded, setLoaded] = useState(false);

  const [containerWidth, setContainerWidth] = useState(LOGICAL_WIDTH);
  const [logicalHeight, setLogicalHeight] = useState(520);

  const outerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const strokesRef = useRef<Stroke[]>([]);
  const undoStackRef = useRef<Stroke[][]>([]);
  const drawingStrokeRef = useRef<Stroke | null>(null);
  const isErasingRef = useRef(false);
  const erasedInGestureRef = useRef(false);
  const activePenRef = useRef(false);
  const activeTouchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const tabsMapRef = useRef<Record<string, TabBoardState>>({});

  const localKey = `gelengi_personal_note_${topicId}`;
  const baseScale = Math.min(1, Math.max(0.35, containerWidth / LOGICAL_WIDTH));
  const effectiveScale = baseScale * zoom;

  const toggleReadMode = (next: boolean) => {
    setReadMode(next);
    try {
      localStorage.setItem(READ_MODE_KEY, next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const pushUndoSnapshot = (snapshot: Stroke[]) => {
    const nextStack = undoStackRef.current.slice(-(MAX_UNDO - 1));
    nextStack.push(snapshot);
    undoStackRef.current = nextStack;
    setCanUndo(true);
  };

  // Dış konteyner genişliğini ölç (cihaz döndürme / responsive / mod değişimi)
  useEffect(() => {
    if (readMode) return;
    const updateWidth = () => {
      if (outerRef.current) {
        const w = outerRef.current.clientWidth;
        if (w > 0) setContainerWidth(w);
      }
    };
    updateWidth();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateWidth) : null;
    if (ro && outerRef.current) ro.observe(outerRef.current);
    window.addEventListener('resize', updateWidth);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, [readMode]);

  // Sabit 760 px belgenin gerçek yüksekliğini ölç
  useEffect(() => {
    if (readMode) return;
    const measureSheet = () => {
      if (sheetRef.current) {
        const h = Math.max(320, sheetRef.current.offsetHeight);
        setLogicalHeight((prev) => (prev !== h ? h : prev));
      }
    };
    measureSheet();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureSheet) : null;
    if (ro && sheetRef.current) ro.observe(sheetRef.current);
    return () => ro?.disconnect();
  }, [extraHeight, children, tabKey, topicId, readMode]);

  // Veriyi API veya localStorage'dan yükle
  useEffect(() => {
    setLoaded(false);
    setSaveStatus('idle');
    undoStackRef.current = [];
    setCanUndo(false);
    if (user) {
      apiFetch<{
        note: { text_note: string; strokes_json: string; canvas_height: number };
      }>(`/api/notes/topics/${topicId}/personal`)
        .then((d) => {
          setTextNote(d.note.text_note || '');
          const map = parseStoredBoard(d.note.strokes_json, d.note.canvas_height);
          tabsMapRef.current = map;
          const cur = map[tabKey] || { strokes: [], extraHeight: DEFAULT_EXTRA_HEIGHT };
          strokesRef.current = cur.strokes;
          setStrokes(cur.strokes);
          setExtraHeight(cur.extraHeight);
          setLoaded(true);
        })
        .catch(() => setLoaded(true));
    } else {
      try {
        const raw = localStorage.getItem(localKey);
        if (raw) {
          const parsed = JSON.parse(raw) as {
            text_note?: string;
            board?: StoredBoardV2;
            strokes?: Stroke[];
            canvas_height?: number;
          };
          setTextNote(parsed.text_note || '');
          const map = parsed.board
            ? parseStoredBoard(
                JSON.stringify(parsed.board),
                parsed.canvas_height || DEFAULT_EXTRA_HEIGHT
              )
            : parseStoredBoard(
                JSON.stringify(parsed.strokes || []),
                parsed.canvas_height || DEFAULT_EXTRA_HEIGHT
              );
          tabsMapRef.current = map;
          const cur = map[tabKey] || { strokes: [], extraHeight: DEFAULT_EXTRA_HEIGHT };
          strokesRef.current = cur.strokes;
          setStrokes(cur.strokes);
          setExtraHeight(cur.extraHeight);
        } else {
          tabsMapRef.current = {};
          strokesRef.current = [];
          setTextNote('');
          setStrokes([]);
          setExtraHeight(DEFAULT_EXTRA_HEIGHT);
        }
      } catch {
        tabsMapRef.current = {};
        strokesRef.current = [];
        setTextNote('');
        setStrokes([]);
        setExtraHeight(DEFAULT_EXTRA_HEIGHT);
      }
      setLoaded(true);
    }
  }, [topicId, user?.id, tabKey]);

  const redrawCanvas = useCallback(
    (list: Stroke[], activeStroke?: Stroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rawDpr = window.devicePixelRatio || 1;
      const effDpr = Math.min(rawDpr, 14000 / Math.max(1, logicalHeight));
      const targetW = Math.max(1, Math.round(LOGICAL_WIDTH * effDpr));
      const targetH = Math.max(1, Math.round(logicalHeight * effDpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(effDpr, 0, 0, effDpr, 0, 0);
      ctx.clearRect(0, 0, LOGICAL_WIDTH, logicalHeight);

      const isDark = document.documentElement.classList.contains('dark');
      const all = activeStroke ? [...list, activeStroke] : list;
      for (const s of all) {
        const pts = s.points;
        if (!pts || pts.length === 0) continue;
        ctx.save();
        if (s.tool === 'eraser' || s.eraser) {
          ctx.globalCompositeOperation = 'destination-out';
          ctx.globalAlpha = 1;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.lineWidth = Math.max(16, s.width * 5);
          ctx.strokeStyle = 'rgba(0,0,0,1)';
          ctx.fillStyle = 'rgba(0,0,0,1)';
        } else if (s.tool === 'highlighter') {
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 0.34;
          ctx.lineCap = 'butt';
          ctx.lineJoin = 'round';
          ctx.lineWidth = s.width;
          ctx.strokeStyle = s.color;
          ctx.fillStyle = s.color;
        } else {
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.lineWidth = s.width;
          const color = isDark && s.color === '#1c1917' ? '#e7e5e4' : s.color;
          ctx.strokeStyle = color;
          ctx.fillStyle = color;
        }

        if (pts.length === 1) {
          ctx.beginPath();
          ctx.arc(pts[0].x, pts[0].y, Math.max(0.8, ctx.lineWidth / 2), 0, Math.PI * 2);
          ctx.fill();
        } else if (pts.length === 2) {
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          ctx.lineTo(pts[1].x, pts[1].y);
          ctx.stroke();
        } else {
          // Orta nokta kuadratik Bezier yumuşatma: köşeli/keskin kırılmaları engeller
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length - 1; i++) {
            const midX = (pts[i].x + pts[i + 1].x) / 2;
            const midY = (pts[i].y + pts[i + 1].y) / 2;
            ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
          }
          const last = pts[pts.length - 1];
          ctx.lineTo(last.x, last.y);
          ctx.stroke();
        }
        ctx.restore();
      }
    },
    [logicalHeight]
  );

  useEffect(() => {
    if (!readMode) {
      redrawCanvas(strokes);
    }
  }, [strokes, logicalHeight, loaded, readMode, redrawCanvas]);

  // Tabletlerde kalem/parmak çizerken veya 2 parmakla yakınlaştırırken sayfanın zıplamasını engelle
  useEffect(() => {
    if (readMode) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onTouchPrevent = (e: TouchEvent) => {
      if (tool === 'scroll') return;
      if (!penOnly || e.touches.length >= 2) {
        e.preventDefault();
        return;
      }
      const touches = Array.from(e.touches).concat(Array.from(e.changedTouches));
      const hasStylus = touches.some(
        (t) => (t as Touch & { touchType?: string }).touchType === 'stylus'
      );
      if (activePenRef.current || hasStylus) {
        e.preventDefault();
      }
    };
    canvas.addEventListener('touchstart', onTouchPrevent, { passive: false });
    canvas.addEventListener('touchmove', onTouchPrevent, { passive: false });
    return () => {
      canvas.removeEventListener('touchstart', onTouchPrevent);
      canvas.removeEventListener('touchmove', onTouchPrevent);
    };
  }, [tool, penOnly, readMode]);

  const buildBoardPayload = (nextStrokes: Stroke[], nextExtraH: number): StoredBoardV2 => {
    const nextTabs = {
      ...tabsMapRef.current,
      [tabKey]: { strokes: nextStrokes, extraHeight: nextExtraH },
    };
    tabsMapRef.current = nextTabs;
    return {
      v: 2,
      docWidth: LOGICAL_WIDTH,
      tabs: nextTabs,
    };
  };

  const persistNow = async (nextText: string, nextStrokes: Stroke[], nextExtraH: number) => {
    setSaveStatus('saving');
    const board = buildBoardPayload(nextStrokes, nextExtraH);
    const boundedHeight = Math.min(12000, Math.max(320, Math.round(nextExtraH)));
    try {
      if (user) {
        await apiFetch(`/api/notes/topics/${topicId}/personal`, {
          method: 'PUT',
          body: JSON.stringify({
            text_note: nextText,
            strokes_json: JSON.stringify(board),
            canvas_height: boundedHeight,
          }),
        });
      } else {
        localStorage.setItem(
          localKey,
          JSON.stringify({
            text_note: nextText,
            board,
            canvas_height: boundedHeight,
          })
        );
      }
      setSaveStatus('saved');
    } catch {
      setSaveStatus('idle');
    }
  };

  const schedulePersist = (nextText: string, nextStrokes: Stroke[], nextExtraH: number) => {
    if (!loaded) return;
    setSaveStatus('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      persistNow(nextText, nextStrokes, nextExtraH).catch(() => undefined);
    }, 700);
  };

  const getPointFromClient = (clientX: number, clientY: number, rect: DOMRect) => {
    const x = ((clientX - rect.left) / Math.max(1, rect.width)) * LOGICAL_WIDTH;
    const y = ((clientY - rect.top) / Math.max(1, rect.height)) * logicalHeight;
    return {
      x: Math.round(Math.min(LOGICAL_WIDTH, Math.max(0, x)) * 10) / 10,
      y: Math.round(Math.min(logicalHeight, Math.max(0, y)) * 10) / 10,
    };
  };

  const eraseAtPoint = (pt: { x: number; y: number }) => {
    const curr = strokesRef.current;
    const remaining = curr.filter((s) => !hitTestStroke(s, pt.x, pt.y));
    if (remaining.length !== curr.length) {
      if (!erasedInGestureRef.current) {
        pushUndoSnapshot(curr);
        erasedInGestureRef.current = true;
      }
      strokesRef.current = remaining;
      setStrokes(remaining);
      redrawCanvas(remaining);
    }
  };

  const handlePointerEnter = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'pen') {
      activePenRef.current = true;
      e.currentTarget.style.touchAction = 'none';
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === 'scroll') return;

    if (e.pointerType === 'touch') {
      activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouchesRef.current.size >= 2) {
        // İki parmak yaklaştırma / kaydırma başladı: yarım kalan çizimi iptal et
        if (drawingStrokeRef.current) {
          drawingStrokeRef.current = null;
          redrawCanvas(strokesRef.current);
        }
        isErasingRef.current = false;
        const pts = Array.from(activeTouchesRef.current.values());
        pinchRef.current = {
          dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
        };
        e.preventDefault();
        return;
      }
    }

    if (e.pointerType === 'pen') {
      activePenRef.current = true;
      e.currentTarget.style.touchAction = 'none';
      e.preventDefault();
    } else if (penOnly) {
      return;
    } else {
      e.preventDefault();
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // opsiyonel
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const pt = getPointFromClient(e.clientX, e.clientY, rect);

    if (tool === 'eraser') {
      isErasingRef.current = true;
      erasedInGestureRef.current = false;
      eraseAtPoint(pt);
      return;
    }

    const activeTool: 'pen' | 'highlighter' = tool === 'highlighter' ? 'highlighter' : 'pen';
    const baseWidth =
      activeTool === 'highlighter'
        ? highlightWidth
        : penWidth * (e.pointerType === 'pen' && e.pressure > 0 ? 0.75 + e.pressure * 0.5 : 1);

    drawingStrokeRef.current = {
      tool: activeTool,
      color: activeTool === 'highlighter' ? highlightColor : penColor,
      width: Number(baseWidth.toFixed(2)),
      points: [pt],
    };
    redrawCanvas(strokesRef.current, drawingStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch' && activeTouchesRef.current.has(e.pointerId)) {
      activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouchesRef.current.size === 2) {
        const pts = Array.from(activeTouchesRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        if (pinchRef.current && pinchRef.current.dist > 10) {
          const ratio = dist / pinchRef.current.dist;
          setZoom((z) => Math.min(3, Math.max(0.75, Number((z * ratio).toFixed(3)))));
          const dx = midX - pinchRef.current.midX;
          const dy = midY - pinchRef.current.midY;
          if (outerRef.current) outerRef.current.scrollLeft -= dx;
          window.scrollBy(0, -dy);
        }
        pinchRef.current = { dist, midX, midY };
        e.preventDefault();
        return;
      }
    }

    if (e.pointerType === 'pen') {
      activePenRef.current = true;
      e.preventDefault();
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const nativeEvt = e.nativeEvent as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] };
    const samples = nativeEvt.getCoalescedEvents ? nativeEvt.getCoalescedEvents() : [nativeEvt];
    const eventsToProcess = samples.length > 0 ? samples : [nativeEvt];

    if (isErasingRef.current) {
      if (penOnly && e.pointerType !== 'pen') return;
      for (const ev of eventsToProcess) {
        eraseAtPoint(getPointFromClient(ev.clientX, ev.clientY, rect));
      }
      return;
    }

    if (!drawingStrokeRef.current) return;
    if (penOnly && e.pointerType !== 'pen') return;

    const stroke = drawingStrokeRef.current;
    let added = false;
    for (const ev of eventsToProcess) {
      const pt = getPointFromClient(ev.clientX, ev.clientY, rect);
      const last = stroke.points[stroke.points.length - 1];
      // 1.5 px altı mikro el titremesini eleyip kırılmaları önle
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
        stroke.points.push(pt);
        added = true;
      }
    }
    if (added) {
      redrawCanvas(strokesRef.current, stroke);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.delete(e.pointerId);
      if (activeTouchesRef.current.size < 2) {
        pinchRef.current = null;
      }
    }
    if (e.pointerType === 'pen') {
      activePenRef.current = false;
      if (penOnly) {
        e.currentTarget.style.touchAction = 'pan-y';
      }
    }

    if (isErasingRef.current) {
      isErasingRef.current = false;
      if (erasedInGestureRef.current) {
        erasedInGestureRef.current = false;
        schedulePersist(textNote, strokesRef.current, extraHeight);
      }
      return;
    }

    if (!drawingStrokeRef.current) return;
    const finished = drawingStrokeRef.current;
    drawingStrokeRef.current = null;
    pushUndoSnapshot(strokesRef.current);
    const next = [...strokesRef.current, finished];
    strokesRef.current = next;
    setStrokes(next);
    schedulePersist(textNote, next, extraHeight);
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'pen' && !drawingStrokeRef.current && !isErasingRef.current) {
      activePenRef.current = false;
      if (penOnly) {
        e.currentTarget.style.touchAction = 'pan-y';
      }
    }
  };

  const handleUndo = () => {
    if (undoStackRef.current.length === 0) {
      if (strokesRef.current.length === 0) return;
      const next = strokesRef.current.slice(0, -1);
      strokesRef.current = next;
      setStrokes(next);
      schedulePersist(textNote, next, extraHeight);
      return;
    }
    const prev = undoStackRef.current.pop()!;
    setCanUndo(undoStackRef.current.length > 0);
    strokesRef.current = prev;
    setStrokes(prev);
    schedulePersist(textNote, prev, extraHeight);
  };

  const handleClear = () => {
    if (strokesRef.current.length === 0) return;
    pushUndoSnapshot(strokesRef.current);
    strokesRef.current = [];
    setStrokes([]);
    schedulePersist(textNote, [], extraHeight);
  };

  const handleExtend = () => {
    const nextH = extraHeight + 400;
    setExtraHeight(nextH);
    schedulePersist(textNote, strokesRef.current, nextH);
  };

  const adjustZoom = (delta: number) => {
    setZoom((z) => Math.min(3, Math.max(0.75, Number((z + delta).toFixed(2)))));
  };

  const activeSwatches = tool === 'highlighter' ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const activeColor = tool === 'highlighter' ? highlightColor : penColor;

  if (readMode) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50/90 px-3 py-2 text-xs dark:border-stone-700 dark:bg-stone-900/60">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 font-semibold text-clinic-teal dark:bg-emerald-950/60 dark:text-emerald-300">
              <BookOpen className="h-3.5 w-3.5" />
              Sadece Okuma Modu
            </span>
            {strokes.length > 0 && (
              <span className="text-[11px] text-stone-500">{strokes.length} çizim kayıtlı</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => toggleReadMode(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-clinic-teal px-3 py-1.5 font-semibold text-white hover:bg-emerald-800"
          >
            <PenTool className="h-3.5 w-3.5" />
            Kalem &amp; Not Moduna Geç
          </button>
        </div>

        <div className="rounded-xl border border-stone-200 bg-white p-4 dark:border-stone-700 dark:bg-stone-900/70">
          {children}
        </div>

        <section className="space-y-1.5 rounded-xl border border-stone-200 bg-stone-50/70 p-3 dark:border-stone-700 dark:bg-stone-900/50">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-stone-800 dark:text-stone-200">
              Kişisel Klavye Notum (Sana Özel Kaydedilir)
            </h3>
            <span className="text-[11px] text-stone-500">
              {saveStatus === 'saving'
                ? 'Kaydediliyor...'
                : saveStatus === 'saved'
                  ? 'Kaydedildi'
                  : ''}
            </span>
          </div>
          <textarea
            rows={3}
            value={textNote}
            onChange={(e) => {
              const val = e.target.value;
              setTextNote(val);
              schedulePersist(val, strokesRef.current, extraHeight);
            }}
            placeholder="Klavye ile kendine özel notlar, hatırlatmalar veya sorular yaz..."
            className="w-full rounded-xl border border-stone-300 bg-white p-3 text-xs leading-relaxed focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-950"
          />
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Yapışkan Kalem, Fosforlu, Obje Silgisi & Zoom Araç Çubuğu */}
      <div className="sticky top-14 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-white/95 px-3 py-2 text-xs shadow-sm backdrop-blur dark:border-stone-700 dark:bg-stone-900/95">
        <div className="flex items-center gap-1 rounded-lg bg-stone-100 p-0.5 dark:bg-stone-800">
          <button
            type="button"
            onClick={() => setTool('scroll')}
            title="Kaydır / Metin Seç"
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
              tool === 'scroll'
                ? 'bg-white text-clinic-teal shadow-sm dark:bg-stone-900'
                : 'text-stone-600 dark:text-stone-300'
            }`}
          >
            <Hand className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Kaydır</span>
          </button>
          <button
            type="button"
            onClick={() => setTool('pen')}
            title="Kalem"
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
              tool === 'pen'
                ? 'bg-white text-clinic-teal shadow-sm dark:bg-stone-900'
                : 'text-stone-600 dark:text-stone-300'
            }`}
          >
            <PenTool className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Kalem</span>
          </button>
          <button
            type="button"
            onClick={() => setTool('highlighter')}
            title="Fosforlu Kalem"
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
              tool === 'highlighter'
                ? 'bg-amber-200 text-amber-950 shadow-sm'
                : 'text-stone-600 dark:text-stone-300'
            }`}
          >
            <Highlighter className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Fosforlu</span>
          </button>
          <button
            type="button"
            onClick={() => setTool('eraser')}
            title="Obje Silgisi (Dokunduğun çizgiyi siler)"
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
              tool === 'eraser'
                ? 'bg-amber-100 text-amber-900 shadow-sm dark:bg-amber-950 dark:text-amber-200'
                : 'text-stone-600 dark:text-stone-300'
            }`}
          >
            <Eraser className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Silgi</span>
          </button>
        </div>

        {(tool === 'pen' || tool === 'highlighter') && (
          <>
            <div className="flex items-center gap-1.5">
              {activeSwatches.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  title={c.label}
                  onClick={() =>
                    tool === 'highlighter' ? setHighlightColor(c.value) : setPenColor(c.value)
                  }
                  className={`h-5 w-5 rounded-full border-2 ${
                    activeColor === c.value
                      ? 'scale-110 border-amber-500'
                      : 'border-stone-300 dark:border-stone-600'
                  }`}
                  style={{ backgroundColor: c.value }}
                />
              ))}
            </div>

            <select
              value={tool === 'highlighter' ? highlightWidth : penWidth}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (tool === 'highlighter') setHighlightWidth(v);
                else setPenWidth(v);
              }}
              className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-[11px] dark:border-stone-700 dark:bg-stone-900"
            >
              {tool === 'highlighter' ? (
                <>
                  <option value={14}>İnce Fosforlu</option>
                  <option value={20}>Orta Fosforlu</option>
                  <option value={28}>Kalın Fosforlu</option>
                </>
              ) : (
                <>
                  <option value={1.5}>İnce</option>
                  <option value={2.5}>Orta</option>
                  <option value={4.5}>Kalın</option>
                </>
              )}
            </select>
          </>
        )}

        {/* Yaklaştırma Kontrolleri */}
        <div className="flex items-center gap-1 rounded-lg border border-stone-200 px-1.5 py-0.5 dark:border-stone-700">
          <button
            type="button"
            onClick={() => adjustZoom(-0.25)}
            disabled={zoom <= 0.75}
            title="Uzaklaştır"
            className="rounded p-0.5 hover:bg-stone-100 disabled:opacity-40 dark:hover:bg-stone-800"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title="Varsayılan (%100)"
            className="min-w-[38px] text-center text-[11px] font-semibold"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => adjustZoom(0.25)}
            disabled={zoom >= 3}
            title="Yaklaştır"
            className="rounded p-0.5 hover:bg-stone-100 disabled:opacity-40 dark:hover:bg-stone-800"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 px-2 py-1 dark:border-stone-700">
          <input
            type="checkbox"
            checked={penOnly}
            onChange={(e) => setPenOnly(e.target.checked)}
            className="accent-clinic-teal"
          />
          <span>Yalnız Kalem (Avuç Reddi)</span>
        </label>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-stone-500">
            {saveStatus === 'saving'
              ? 'Kaydediliyor...'
              : saveStatus === 'saved'
                ? 'Kaydedildi'
                : ''}
          </span>
          <button
            type="button"
            onClick={() => toggleReadMode(true)}
            title="Telefonda rahat okumak için sadece okuma moduna geç"
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 font-semibold text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
          >
            <BookOpen className="h-3 w-3" />
            <span>Sadece Oku</span>
          </button>
          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo && strokes.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 disabled:opacity-40 dark:border-stone-700"
          >
            <RotateCcw className="h-3 w-3" />
            <span className="hidden sm:inline">Geri Al</span>
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={strokes.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-rose-700 disabled:opacity-40 dark:border-rose-900 dark:text-rose-300"
          >
            <Trash2 className="h-3 w-3" />
            <span className="hidden sm:inline">Temizle</span>
          </button>
          <button
            type="button"
            onClick={() => persistNow(textNote, strokesRef.current, extraHeight)}
            className="inline-flex items-center gap-1 rounded-lg bg-clinic-teal px-2.5 py-1 font-semibold text-white hover:bg-emerald-800"
          >
            <Save className="h-3 w-3" />
            Kaydet
          </button>
        </div>
      </div>

      {/* Platformlar arası sabit oranlı (760 px mantıksal genişlik) yazılı özet + üstü çizim kağıdı */}
      <div
        ref={outerRef}
        className="w-full overflow-x-auto overflow-y-hidden rounded-xl border border-stone-200 bg-white dark:border-stone-700 dark:bg-stone-900/70"
      >
        <div
          style={{
            width: `${Math.round(LOGICAL_WIDTH * effectiveScale)}px`,
            height: `${Math.ceil(logicalHeight * effectiveScale)}px`,
            margin: '0 auto',
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <div
            ref={sheetRef}
            className={tool === 'scroll' ? 'select-text' : 'select-none'}
            style={{
              width: `${LOGICAL_WIDTH}px`,
              transform: `scale(${effectiveScale})`,
              transformOrigin: 'top left',
              position: 'relative',
            }}
          >
            {/* Yazılı özet katmanı */}
            <div className="p-4">{children}</div>

            {/* Alttaki uzatılabilir çizgili not defteri alanı */}
            <div
              className="border-t border-dashed border-stone-300 px-4 pt-2 dark:border-stone-700"
              style={{
                height: `${extraHeight}px`,
                backgroundImage:
                  'repeating-linear-gradient(to bottom, transparent 0px, transparent 27px, rgba(120, 113, 108, 0.16) 27px, rgba(120, 113, 108, 0.16) 28px)',
              }}
            >
              <span className="text-[11px] font-medium text-stone-400">
                Ek Serbest Çizim &amp; Not Alanı
              </span>
            </div>

            {/* Yazının ve boş alanın tamamını kaplayan çizim, fosforlu ve obje silgisi katmanı */}
            <canvas
              ref={canvasRef}
              onPointerEnter={handlePointerEnter}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={handlePointerLeave}
              style={{
                position: 'absolute',
                inset: 0,
                width: `${LOGICAL_WIDTH}px`,
                height: `${logicalHeight}px`,
                zIndex: 10,
                pointerEvents: tool === 'scroll' ? 'none' : 'auto',
                touchAction: tool === 'scroll' ? 'auto' : penOnly ? 'pan-y' : 'none',
                cursor:
                  tool === 'scroll' ? 'text' : tool === 'eraser' ? 'cell' : 'crosshair',
              }}
            />
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={handleExtend}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-stone-300 bg-white py-2 text-xs font-semibold text-stone-700 hover:border-clinic-teal hover:text-clinic-teal dark:border-stone-700 dark:bg-stone-950 dark:text-stone-300"
      >
        <Plus className="h-3.5 w-3.5" />
        Alt Çizim Alanını Uzat (+400 px · Şu an {extraHeight} px)
      </button>

      {/* Klavye ile Kişisel Not */}
      <section className="space-y-1.5 rounded-xl border border-stone-200 bg-stone-50/70 p-3 dark:border-stone-700 dark:bg-stone-900/50">
        <h3 className="text-xs font-bold text-stone-800 dark:text-stone-200">
          Kişisel Klavye Notum (Sana Özel Kaydedilir)
        </h3>
        <textarea
          rows={3}
          value={textNote}
          onChange={(e) => {
            const val = e.target.value;
            setTextNote(val);
            schedulePersist(val, strokesRef.current, extraHeight);
          }}
          placeholder="Klavye ile kendine özel notlar, hatırlatmalar veya sorular yaz..."
          className="w-full rounded-xl border border-stone-300 bg-white p-3 text-xs leading-relaxed focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-950"
        />
      </section>
    </div>
  );
};
