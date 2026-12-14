import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Download,
  Eraser,
  Hand,
  Highlighter,
  ImagePlus,
  Move,
  PenTool,
  Plus,
  RotateCcw,
  Save,
  Share2,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiFetch } from '../api';
import { ContentDisclaimerBox } from './LegalNoticeModal';
import { RainbowLaserOverlay } from './RainbowLaserOverlay';
import type { SharedTopicNote, User } from '../types';

export type ScratchpadTabKey = 'ozet' | 'super' | 'sozlu';
type ToolMode = 'scroll' | 'pen' | 'highlighter' | 'arrow' | 'eraser' | 'laser';

interface Props {
  topicId: number;
  user: User | null;
  tabKey?: ScratchpadTabKey;
  topicTitle?: string;
  onSharedChanged?: () => void;
  sharedNote?: SharedTopicNote | null;
  clozeActive?: boolean;
  onReadModeChange?: (readMode: boolean) => void;
  children?: React.ReactNode;
}

interface Stroke {
  tool?: 'pen' | 'highlighter' | 'arrow' | 'eraser';
  color: string;
  width: number;
  eraser?: boolean;
  shape?: 'arrow' | 'line' | 'rect' | 'ellipse';
  points: Array<{ x: number; y: number }>;
}

interface PinnedImage {
  id: string;
  dataUrl: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TabBoardState {
  strokes: Stroke[];
  images?: PinnedImage[];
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

function isStylusEraserEvent(e: {
  pointerType: string;
  button: number;
  buttons: number;
}): boolean {
  if (e.pointerType !== 'pen') return false;
  // W3C Pointer Events (tüm kalem 1./2. yan tuşları ve ters silgi uçları):
  // button 1 (orta/2. tuş), button 2 (sağ/1. yan tuş), button 3-4 (XButton1/2), button 5 (silgi ucu)
  // buttons bitmask: 2 (sağ), 4 (orta), 8 (X1), 16 (X2), 32 (eraser)
  return (
    e.button === 1 ||
    e.button === 2 ||
    e.button === 3 ||
    e.button === 4 ||
    e.button === 5 ||
    (e.buttons & (2 | 4 | 8 | 16 | 32)) !== 0
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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

function hitTestStroke(s: Stroke, x: number, y: number, customRadius?: number): boolean {
  const pts = s.points;
  if (!pts || pts.length === 0) return false;
  const radius = customRadius ?? Math.max(12, (s.width || 2.5) / 2 + 10);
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

function densifyPoints(
  pts: Array<{ x: number; y: number }>,
  maxStep = 3.5
): Array<{ x: number; y: number }> {
  if (pts.length <= 1) return pts;
  const out: Array<{ x: number; y: number }> = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / maxStep));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      out.push({
        x: Math.round((a.x + (b.x - a.x) * t) * 10) / 10,
        y: Math.round((a.y + (b.y - a.y) * t) * 10) / 10,
      });
    }
  }
  return out;
}

function splitStrokeAtEraser(
  s: Stroke,
  x: number,
  y: number,
  radius: number
): Stroke[] {
  if (!hitTestStroke(s, x, y, radius)) return [s];
  if (!s.points || s.points.length <= 1) return [];

  const polylines: Array<Array<{ x: number; y: number }>> = [];
  if ((s.tool === 'arrow' || s.shape === 'arrow') && s.points.length >= 2) {
    const p1 = s.points[0];
    const p2 = s.points[s.points.length - 1];
    polylines.push([p1, p2]);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len >= 4) {
      const angle = Math.atan2(dy, dx);
      const headLen = Math.min(len * 0.45, Math.max(10, s.width * 3.8));
      const spread = 0.45;
      const h1 = {
        x: Math.round((p2.x - headLen * Math.cos(angle - spread)) * 10) / 10,
        y: Math.round((p2.y - headLen * Math.sin(angle - spread)) * 10) / 10,
      };
      const h2 = {
        x: Math.round((p2.x - headLen * Math.cos(angle + spread)) * 10) / 10,
        y: Math.round((p2.y - headLen * Math.sin(angle + spread)) * 10) / 10,
      };
      polylines.push([h1, p2, h2]);
    }
  } else {
    polylines.push(s.points);
  }

  const baseTool: 'pen' | 'highlighter' = s.tool === 'highlighter' ? 'highlighter' : 'pen';
  const result: Stroke[] = [];

  for (const poly of polylines) {
    const dense = densifyPoints(poly, 3.5);
    let run: Array<{ x: number; y: number }> = [];
    for (const pt of dense) {
      if (Math.hypot(pt.x - x, pt.y - y) > radius) {
        run.push(pt);
      } else {
        if (run.length >= 2) {
          result.push({
            tool: baseTool,
            color: s.color,
            width: s.width,
            points: run,
          });
        }
        run = [];
      }
    }
    if (run.length >= 2) {
      result.push({
        tool: baseTool,
        color: s.color,
        width: s.width,
        points: run,
      });
    }
  }

  return result;
}

function buildStrokePathD(pts: Array<{ x: number; y: number }>): string {
  if (!pts || pts.length === 0) return '';
  if (pts.length === 1) {
    const p = pts[0];
    return `M ${p.x - 0.05} ${p.y} L ${p.x + 0.05} ${p.y}`;
  }
  if (pts.length === 2) {
    return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
  }
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = Math.round(((pts[i].x + pts[i + 1].x) / 2) * 100) / 100;
    const midY = Math.round(((pts[i].y + pts[i + 1].y) / 2) * 100) / 100;
    d += ` Q ${pts[i].x} ${pts[i].y} ${midX} ${midY}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

function buildArrowHeadPathD(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  strokeWidth: number
): string {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 4) return '';
  const angle = Math.atan2(dy, dx);
  const headLen = Math.min(len * 0.45, Math.max(10, strokeWidth * 3.8));
  const spread = 0.45;
  const x1 = Math.round((p2.x - headLen * Math.cos(angle - spread)) * 10) / 10;
  const y1 = Math.round((p2.y - headLen * Math.sin(angle - spread)) * 10) / 10;
  const x2 = Math.round((p2.x - headLen * Math.cos(angle + spread)) * 10) / 10;
  const y2 = Math.round((p2.y - headLen * Math.sin(angle + spread)) * 10) / 10;
  return `M ${x1} ${y1} L ${p2.x} ${p2.y} L ${x2} ${y2}`;
}

function buildCombinedStrokeD(s: {
  tool?: string;
  shape?: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}): string {
  const pts = s.points;
  if (s.tool === 'arrow' || s.shape === 'arrow') {
    const p1 = pts[0];
    const p2 = pts[pts.length - 1];
    if (!p1 || !p2) return '';
    return `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y} ${buildArrowHeadPathD(p1, p2, s.width)}`;
  }
  if (s.shape === 'rect' || s.shape === 'line') {
    return pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  }
  return buildStrokePathD(pts);
}

function trySnapStroke(
  pts: Array<{ x: number; y: number }>
): { shape: 'line' | 'rect' | 'ellipse'; points: Array<{ x: number; y: number }> } | null {
  if (pts.length < 6) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);
  if (diag < 26) return null;

  const first = pts[0];
  const last = pts[pts.length - 1];
  const endDist = Math.hypot(last.x - first.x, last.y - first.y);

  // Kapalı şekil (Kutu veya Elips)
  if (endDist <= Math.max(28, diag * 0.24) && w >= 18 && h >= 18) {
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rx = w / 2;
    const ry = h / 2;
    let rectErr = 0;
    let ellErr = 0;
    for (const p of pts) {
      const dxEdge = Math.min(Math.abs(p.x - minX), Math.abs(maxX - p.x)) / Math.max(1, rx);
      const dyEdge = Math.min(Math.abs(p.y - minY), Math.abs(maxY - p.y)) / Math.max(1, ry);
      rectErr += Math.min(dxEdge, dyEdge);
      const normR = Math.hypot((p.x - cx) / Math.max(1, rx), (p.y - cy) / Math.max(1, ry));
      ellErr += Math.abs(normR - 1);
    }
    const r1 = (n: number) => Math.round(n * 10) / 10;
    if (rectErr < ellErr * 0.9) {
      return {
        shape: 'rect',
        points: [
          { x: r1(minX), y: r1(minY) },
          { x: r1(maxX), y: r1(minY) },
          { x: r1(maxX), y: r1(maxY) },
          { x: r1(minX), y: r1(maxY) },
          { x: r1(minX), y: r1(minY) },
        ],
      };
    }
    const circlePts: Array<{ x: number; y: number }> = [];
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      circlePts.push({ x: r1(cx + rx * Math.cos(a)), y: r1(cy + ry * Math.sin(a)) });
    }
    return { shape: 'ellipse', points: circlePts };
  }

  // Açık düz çizgi
  if (endDist >= 26) {
    let maxDev = 0;
    for (const p of pts) {
      const d = pointToSegmentDist(p.x, p.y, first.x, first.y, last.x, last.y);
      if (d > maxDev) maxDev = d;
    }
    if (maxDev <= Math.max(14, endDist * 0.14)) {
      return { shape: 'line', points: [first, last] };
    }
  }
  return null;
}

async function compressImageFileToDataUrl(
  file: Blob
): Promise<{ dataUrl: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
    const cw = Math.max(1, Math.round(img.naturalWidth * scale));
    const ch = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);
    }
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    const logicalW = Math.min(380, Math.max(140, cw));
    const logicalH = Math.max(60, Math.round((logicalW * ch) / Math.max(1, cw)));
    return { dataUrl, w: logicalW, h: logicalH };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function buildSvgMarkupForPdf(list: Stroke[], exportHeight: number): string {
  const shapes: string[] = [];
  for (const s of list) {
    if (s.tool === 'eraser' || s.eraser || !s.points || s.points.length === 0) continue;
    const isHl = s.tool === 'highlighter';
    const opacityAttr = isHl ? ' fill-opacity="0.34" stroke-opacity="0.34"' : '';
    if (s.points.length === 1) {
      const p = s.points[0];
      const r = Math.max(0.8, s.width / 2);
      shapes.push(
        `<circle cx="${p.x}" cy="${p.y}" r="${r}" fill="${escapeHtml(s.color)}"${opacityAttr} />`
      );
    } else {
      const d = buildCombinedStrokeD(s);
      const linecap = isHl ? 'butt' : 'round';
      shapes.push(
        `<path d="${d}" fill="none" stroke="${escapeHtml(s.color)}" stroke-width="${s.width}" stroke-linecap="${linecap}" stroke-linejoin="round"${opacityAttr} />`
      );
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${LOGICAL_WIDTH} ${exportHeight}" width="${LOGICAL_WIDTH}" height="${exportHeight}" class="stroke-layer" shape-rendering="geometricPrecision">${shapes.join('')}</svg>`;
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
          images: Array.isArray(v?.images) ? v.images : [],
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
  topicTitle = '',
  onSharedChanged,
  sharedNote = null,
  clozeActive = false,
  onReadModeChange,
  children,
}) => {
  const isViewer = Boolean(sharedNote);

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

  const effectiveReadMode = isViewer ? false : readMode;
  const onReadModeChangeRef = useRef(onReadModeChange);
  onReadModeChangeRef.current = onReadModeChange;

  useEffect(() => {
    onReadModeChangeRef.current?.(effectiveReadMode);
  }, [effectiveReadMode]);

  const [textNote, setTextNote] = useState('');
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [images, setImages] = useState<PinnedImage[]>([]);
  const [extraHeight, setExtraHeight] = useState(DEFAULT_EXTRA_HEIGHT);

  const [tool, setTool] = useState<ToolMode>('pen');
  const [penColor, setPenColor] = useState('#1c1917');
  const [penWidth, setPenWidth] = useState(2.5);
  const [highlightColor, setHighlightColor] = useState('#fde047');
  const [highlightWidth, setHighlightWidth] = useState(20);
  const [penOnly, setPenOnly] = useState(true);
  const [eraserMode, setEraserMode] = useState<'object' | 'normal'>('object');
  const [eraserSize, setEraserSize] = useState<number>(18);
  const [eraserOnlyHighlighter, setEraserOnlyHighlighter] = useState(false);
  const [readModeLaser, setReadModeLaser] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [canUndo, setCanUndo] = useState(false);
  const [stylusButtonErasing, setStylusButtonErasing] = useState(false);
  const [snapToast, setSnapToast] = useState(false);

  const eraserModeRef = useRef<'object' | 'normal'>('object');
  const eraserSizeRef = useRef<number>(18);
  const eraserOnlyHighlighterRef = useRef(false);
  eraserModeRef.current = eraserMode;
  eraserSizeRef.current = eraserSize;
  eraserOnlyHighlighterRef.current = eraserOnlyHighlighter;

  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [loaded, setLoaded] = useState(false);

  // Temizle & Paylaş onay modalları
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [isShared, setIsShared] = useState(false);
  const [shareTitle, setShareTitle] = useState('');
  const [shareDisclaimer, setShareDisclaimer] = useState(false);
  const [shareNotice, setShareNotice] = useState('');
  const [sharingBusy, setSharingBusy] = useState(false);

  const [containerWidth, setContainerWidth] = useState(LOGICAL_WIDTH);
  const [logicalHeight, setLogicalHeight] = useState(520);

  const outerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const contentWrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const activePathRef = useRef<SVGPathElement | null>(null);

  const strokesRef = useRef<Stroke[]>([]);
  const imagesRef = useRef<PinnedImage[]>([]);
  const undoStackRef = useRef<Stroke[][]>([]);
  const drawingStrokeRef = useRef<Stroke | null>(null);
  const isErasingRef = useRef(false);
  const erasedInGestureRef = useRef(false);
  const activePenRef = useRef(false);
  const stylusButtonErasingRef = useRef(false);
  const holdTimerRef = useRef<number | null>(null);
  const holdAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const strokeSnappedRef = useRef(false);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const draggingImgRef = useRef<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);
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

  // Dış konteyner genişliğini ölç
  useEffect(() => {
    if (effectiveReadMode) return;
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
  }, [effectiveReadMode]);

  // Sabit 760 px belgenin gerçek yüksekliğini ölç
  useEffect(() => {
    if (effectiveReadMode) return;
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
  }, [extraHeight, children, tabKey, topicId, effectiveReadMode, sharedNote?.user_id]);

  // Veriyi sharedNote, API veya localStorage'dan yükle
  useEffect(() => {
    setLoaded(false);
    setSaveStatus('idle');
    undoStackRef.current = [];
    setCanUndo(false);

    if (sharedNote) {
      setTextNote(sharedNote.text_note || '');
      const map = parseStoredBoard(sharedNote.strokes_json, sharedNote.canvas_height);
      tabsMapRef.current = map;
      const cur = map[tabKey] || { strokes: [], images: [], extraHeight: DEFAULT_EXTRA_HEIGHT };
      strokesRef.current = cur.strokes;
      setStrokes(cur.strokes);
      imagesRef.current = cur.images || [];
      setImages(cur.images || []);
      setExtraHeight(cur.extraHeight);
      setIsShared(true);
      setShareTitle(sharedNote.share_title || '');
      setLoaded(true);
      return;
    }

    if (user) {
      apiFetch<{
        note: {
          text_note: string;
          strokes_json: string;
          canvas_height: number;
          is_shared?: number;
          share_title?: string;
        };
      }>(`/api/notes/topics/${topicId}/personal`)
        .then((d) => {
          setTextNote(d.note.text_note || '');
          setIsShared(Boolean(d.note.is_shared));
          setShareTitle(d.note.share_title || '');
          const map = parseStoredBoard(d.note.strokes_json, d.note.canvas_height);
          tabsMapRef.current = map;
          const cur = map[tabKey] || { strokes: [], images: [], extraHeight: DEFAULT_EXTRA_HEIGHT };
          strokesRef.current = cur.strokes;
          setStrokes(cur.strokes);
          imagesRef.current = cur.images || [];
          setImages(cur.images || []);
          setExtraHeight(cur.extraHeight);
          setLoaded(true);
        })
        .catch(() => setLoaded(true));
    } else {
      setIsShared(false);
      setShareTitle('');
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
          const cur = map[tabKey] || { strokes: [], images: [], extraHeight: DEFAULT_EXTRA_HEIGHT };
          strokesRef.current = cur.strokes;
          setStrokes(cur.strokes);
          imagesRef.current = cur.images || [];
          setImages(cur.images || []);
          setExtraHeight(cur.extraHeight);
        } else {
          tabsMapRef.current = {};
          strokesRef.current = [];
          imagesRef.current = [];
          setTextNote('');
          setStrokes([]);
          setImages([]);
          setExtraHeight(DEFAULT_EXTRA_HEIGHT);
        }
      } catch {
        tabsMapRef.current = {};
        strokesRef.current = [];
        imagesRef.current = [];
        setTextNote('');
        setStrokes([]);
        setImages([]);
        setExtraHeight(DEFAULT_EXTRA_HEIGHT);
      }
      setLoaded(true);
    }
  }, [topicId, user?.id, tabKey, sharedNote?.user_id, sharedNote?.strokes_json]);

  useEffect(() => {
    if (clozeActive && !isViewer) {
      setTool('scroll');
    }
  }, [clozeActive, isViewer]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const updateActiveStrokeDom = (activeStroke: Stroke | null) => {
    const pathEl = activePathRef.current;
    if (!pathEl) return;
    if (!activeStroke || activeStroke.points.length === 0) {
      pathEl.setAttribute('d', '');
      pathEl.setAttribute('visibility', 'hidden');
      return;
    }
    const isHl = activeStroke.tool === 'highlighter';
    const isDark = document.documentElement.classList.contains('dark');
    const color =
      !isHl && isDark && activeStroke.color === '#1c1917' ? '#e7e5e4' : activeStroke.color;
    let d: string;
    if (activeStroke.points.length === 1 && isHl) {
      const p = activeStroke.points[0];
      const half = Math.max(1, activeStroke.width / 2);
      d = `M ${p.x - half} ${p.y} L ${p.x + half} ${p.y}`;
    } else {
      d = buildCombinedStrokeD(activeStroke);
    }
    pathEl.setAttribute('d', d);
    pathEl.setAttribute('stroke', color);
    pathEl.setAttribute('stroke-width', String(activeStroke.width));
    pathEl.setAttribute('stroke-opacity', isHl ? '0.34' : '1');
    pathEl.setAttribute('stroke-linecap', isHl ? 'butt' : 'round');
    pathEl.setAttribute('visibility', 'visible');
  };

  useEffect(() => {
    drawingStrokeRef.current = null;
    isErasingRef.current = false;
    updateActiveStrokeDom(null);
  }, [topicId, tabKey, sharedNote?.user_id]);

  // Tabletlerde kalem/parmak çizerken veya 2 parmakla yakınlaştırırken sayfanın zıplamasını engelle
  useEffect(() => {
    if (effectiveReadMode || isViewer) return;
    const svg = svgRef.current;
    if (!svg) return;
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
      if (hasStylus || drawingStrokeRef.current !== null || isErasingRef.current) {
        e.preventDefault();
      }
    };
    svg.addEventListener('touchstart', onTouchPrevent, { passive: false });
    svg.addEventListener('touchmove', onTouchPrevent, { passive: false });
    return () => {
      svg.removeEventListener('touchstart', onTouchPrevent);
      svg.removeEventListener('touchmove', onTouchPrevent);
    };
  }, [tool, penOnly, effectiveReadMode, isViewer]);

  const buildBoardPayload = (
    nextStrokes: Stroke[],
    nextExtraH: number,
    nextImages: PinnedImage[] = imagesRef.current
  ): StoredBoardV2 => {
    const nextTabs = {
      ...tabsMapRef.current,
      [tabKey]: { strokes: nextStrokes, images: nextImages, extraHeight: nextExtraH },
    };
    tabsMapRef.current = nextTabs;
    return {
      v: 2,
      docWidth: LOGICAL_WIDTH,
      tabs: nextTabs,
    };
  };

  const persistNow = async (
    nextText: string,
    nextStrokes: Stroke[],
    nextExtraH: number,
    nextImages: PinnedImage[] = imagesRef.current
  ) => {
    if (isViewer) return;
    setSaveStatus('saving');
    const board = buildBoardPayload(nextStrokes, nextExtraH, nextImages);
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

  const schedulePersist = (
    nextText: string,
    nextStrokes: Stroke[],
    nextExtraH: number,
    nextImages: PinnedImage[] = imagesRef.current
  ) => {
    if (!loaded || isViewer) return;
    setSaveStatus('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      persistNow(nextText, nextStrokes, nextExtraH, nextImages).catch(() => undefined);
    }, 700);
  };

  const pinImageBlob = async (blob: Blob) => {
    if (isViewer) return;
    try {
      const { dataUrl, w, h } = await compressImageFileToDataUrl(blob);
      const sheetTop = sheetRef.current?.getBoundingClientRect().top ?? 0;
      const offsetY = Math.max(24, Math.round((-sheetTop + 80) / Math.max(0.4, effectiveScale)));
      const y = Math.min(Math.max(24, logicalHeight - h - 16), offsetY);
      const nextImg: PinnedImage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        dataUrl,
        x: Math.round((LOGICAL_WIDTH - w) / 2),
        y: Math.max(24, y),
        w,
        h,
      };
      const nextImages = [...imagesRef.current, nextImg];
      imagesRef.current = nextImages;
      setImages(nextImages);
      schedulePersist(textNote, strokesRef.current, extraHeight, nextImages);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (isViewer || effectiveReadMode) return;
    const onPaste = (e: ClipboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((it) => it.type.startsWith('image/'));
      if (!imgItem) return;
      const file = imgItem.getAsFile();
      if (!file) return;
      e.preventDefault();
      pinImageBlob(file).catch(() => undefined);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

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
    let remaining: Stroke[];
    let changed = false;

    if (eraserModeRef.current === 'normal') {
      const r = eraserSizeRef.current;
      const next: Stroke[] = [];
      for (const s of curr) {
        if (eraserOnlyHighlighterRef.current && s.tool !== 'highlighter') {
          next.push(s);
          continue;
        }
        const pieces = splitStrokeAtEraser(s, pt.x, pt.y, r);
        if (pieces.length !== 1 || pieces[0] !== s) {
          changed = true;
        }
        next.push(...pieces);
      }
      remaining = next;
    } else {
      remaining = curr.filter((s) => {
        if (eraserOnlyHighlighterRef.current && s.tool !== 'highlighter') {
          return true;
        }
        return !hitTestStroke(s, pt.x, pt.y);
      });
      changed = remaining.length !== curr.length;
    }

    if (changed) {
      if (!erasedInGestureRef.current) {
        pushUndoSnapshot(curr);
        erasedInGestureRef.current = true;
      }
      strokesRef.current = remaining;
      setStrokes(remaining);
    }
  };

  const setStylusEraserVisual = (active: boolean) => {
    if (stylusButtonErasingRef.current !== active) {
      stylusButtonErasingRef.current = active;
      setStylusButtonErasing(active);
    }
  };

  const handlePointerEnter = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isViewer) return;
    if (e.pointerType === 'pen') {
      activePenRef.current = true;
      e.currentTarget.style.touchAction = 'none';
      setStylusEraserVisual(isStylusEraserEvent(e));
    }
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const stylusEraser = isStylusEraserEvent(e);
    if (isViewer || tool === 'laser' || (tool === 'scroll' && !stylusEraser)) return;

    if (e.pointerType === 'touch') {
      activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouchesRef.current.size >= 2) {
        if (drawingStrokeRef.current) {
          drawingStrokeRef.current = null;
          updateActiveStrokeDom(null);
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
      if (penOnly) {
        activePenRef.current = false;
        e.currentTarget.style.touchAction = 'pan-x pan-y';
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

    if (tool === 'eraser' || stylusEraser) {
      isErasingRef.current = true;
      erasedInGestureRef.current = false;
      setStylusEraserVisual(stylusEraser);
      eraseAtPoint(pt);
      return;
    }
    setStylusEraserVisual(false);

    const activeTool: 'pen' | 'highlighter' | 'arrow' =
      tool === 'highlighter' ? 'highlighter' : tool === 'arrow' ? 'arrow' : 'pen';
    const baseWidth =
      activeTool === 'highlighter'
        ? highlightWidth
        : penWidth * (e.pointerType === 'pen' && e.pressure > 0 ? 0.75 + e.pressure * 0.5 : 1);

    strokeSnappedRef.current = false;
    clearHoldTimer();
    holdAnchorRef.current = pt;

    drawingStrokeRef.current = {
      tool: activeTool,
      shape: activeTool === 'arrow' ? 'arrow' : undefined,
      color: activeTool === 'highlighter' ? highlightColor : penColor,
      width: Number(baseWidth.toFixed(2)),
      points: activeTool === 'arrow' ? [pt, pt] : [pt],
    };
    updateActiveStrokeDom(drawingStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isViewer) return;
    if (e.pointerType === 'touch' && activeTouchesRef.current.has(e.pointerId)) {
      activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouchesRef.current.size === 2) {
        clearHoldTimer();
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
      const stylusEraser = isStylusEraserEvent(e);
      if (stylusEraser && drawingStrokeRef.current) {
        clearHoldTimer();
        const pendingStroke = drawingStrokeRef.current;
        drawingStrokeRef.current = null;
        updateActiveStrokeDom(null);
        if (pendingStroke.points.length > 2) {
          pushUndoSnapshot(strokesRef.current);
          const committed = [...strokesRef.current, pendingStroke];
          strokesRef.current = committed;
          setStrokes(committed);
          schedulePersist(textNote, committed, extraHeight);
        }
        isErasingRef.current = true;
        erasedInGestureRef.current = false;
        setStylusEraserVisual(true);
      } else if (!stylusEraser && isErasingRef.current && tool !== 'eraser') {
        isErasingRef.current = false;
        setStylusEraserVisual(false);
        if (erasedInGestureRef.current) {
          erasedInGestureRef.current = false;
          schedulePersist(textNote, strokesRef.current, extraHeight);
        }
      } else if (!drawingStrokeRef.current && !isErasingRef.current) {
        setStylusEraserVisual(stylusEraser);
      }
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
    if (stroke.tool === 'arrow') {
      const lastEv = eventsToProcess[eventsToProcess.length - 1];
      const endPt = getPointFromClient(lastEv.clientX, lastEv.clientY, rect);
      stroke.points = [stroke.points[0], endPt];
      updateActiveStrokeDom(stroke);
      return;
    }

    if (strokeSnappedRef.current) {
      if (stroke.shape === 'line') {
        const lastEv = eventsToProcess[eventsToProcess.length - 1];
        stroke.points = [stroke.points[0], getPointFromClient(lastEv.clientX, lastEv.clientY, rect)];
        updateActiveStrokeDom(stroke);
      }
      return;
    }

    let added = false;
    let latestPt = stroke.points[stroke.points.length - 1];
    for (const ev of eventsToProcess) {
      const pt = getPointFromClient(ev.clientX, ev.clientY, rect);
      const last = stroke.points[stroke.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
        stroke.points.push(pt);
        latestPt = pt;
        added = true;
      }
    }
    if (added) {
      updateActiveStrokeDom(stroke);
      if ((stroke.tool === 'pen' || stroke.tool === 'highlighter') && stroke.points.length >= 6) {
        const anchor = holdAnchorRef.current;
        if (!anchor || Math.hypot(latestPt.x - anchor.x, latestPt.y - anchor.y) >= 5) {
          holdAnchorRef.current = latestPt;
          clearHoldTimer();
          holdTimerRef.current = window.setTimeout(() => {
            const curStroke = drawingStrokeRef.current;
            if (
              !curStroke ||
              (curStroke.tool !== 'pen' && curStroke.tool !== 'highlighter') ||
              strokeSnappedRef.current
            ) {
              return;
            }
            const snapped = trySnapStroke(curStroke.points);
            if (snapped) {
              strokeSnappedRef.current = true;
              curStroke.shape = snapped.shape;
              curStroke.points = snapped.points;
              updateActiveStrokeDom(curStroke);
              setSnapToast(true);
              window.setTimeout(() => setSnapToast(false), 1400);
            }
          }, 480);
        }
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    clearHoldTimer();
    if (isViewer) return;
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.delete(e.pointerId);
      if (activeTouchesRef.current.size < 2) {
        pinchRef.current = null;
      }
    }
    if (e.pointerType === 'pen') {
      activePenRef.current = false;
      setStylusEraserVisual(false);
      if (penOnly) {
        e.currentTarget.style.touchAction = 'pan-x pan-y';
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
    updateActiveStrokeDom(null);
    pushUndoSnapshot(strokesRef.current);
    const next = [...strokesRef.current, finished];
    strokesRef.current = next;
    setStrokes(next);
    schedulePersist(textNote, next, extraHeight);
  };

  const handlePointerLeave = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isViewer) return;
    if (e.pointerType === 'pen' && !drawingStrokeRef.current && !isErasingRef.current) {
      activePenRef.current = false;
      setStylusEraserVisual(false);
      if (penOnly) {
        e.currentTarget.style.touchAction = 'pan-x pan-y';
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

  const confirmClearStrokes = () => {
    setConfirmClearOpen(false);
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

  // Konu metnini ve üstüne yapılan çizim / fosforlu katmanını tek A4 PDF olarak yazdır / indir
  const handleExportPdf = () => {
    const summaryHtml = contentWrapRef.current?.innerHTML || '';
    let exportHeight = logicalHeight;

    if (effectiveReadMode || !sheetRef.current) {
      const meas = document.createElement('div');
      meas.style.position = 'fixed';
      meas.style.left = '-99999px';
      meas.style.top = '0';
      meas.style.width = `${LOGICAL_WIDTH}px`;
      meas.innerHTML = `<div class="p-4">${summaryHtml}</div>`;
      document.body.appendChild(meas);
      const maxStrokeY = strokesRef.current.reduce((mx, s) => {
        for (const p of s.points) {
          if (p.y > mx) mx = p.y;
        }
        return mx;
      }, 0);
      const maxImgY = imagesRef.current.reduce((mx, im) => Math.max(mx, im.y + im.h), 0);
      exportHeight = Math.max(
        420,
        meas.offsetHeight + extraHeight,
        Math.ceil(Math.max(maxStrokeY, maxImgY) + 40)
      );
      document.body.removeChild(meas);
    }

    const strokeSvgMarkup = buildSvgMarkupForPdf(strokesRef.current, exportHeight);
    const imagesHtml = imagesRef.current
      .map(
        (im) =>
          `<img src="${im.dataUrl}" style="position:absolute; left:${im.x}px; top:${im.y}px; width:${im.w}px; height:${im.h}px; border-radius:8px; border:1px solid #d6d3d1; z-index:5; pointer-events:none;" />`
      )
      .join('');

    const headStyles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((el) => el.outerHTML)
      .join('\n');

    const tabLabel =
      tabKey === 'super' ? 'Hızlı / Süper Özet' : tabKey === 'sozlu' ? 'Sözlü Özeti' : 'Detaylı Özet';
    const headerTitle = topicTitle ? `${topicTitle} — ${tabLabel}` : tabLabel;

    const htmlContent = `<!doctype html>
<html lang="tr">
  <head>
    <meta charset="utf-8" />
    <base href="${window.location.origin}/" />
    <title>${escapeHtml(headerTitle)} — Gelengi PDF</title>
    ${headStyles}
    <style>
      @page { size: A4; margin: 10mm; }
      @media print { .no-print { display: none !important; } }
      html, body { background: #ffffff !important; color: #1c1917 !important; margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; }
      .print-toolbar { position: sticky; top: 0; z-index: 50; display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 10px 16px; background: #f5f5f4; border-bottom: 1px solid #d6d3d1; }
      .print-btn { border: 0; border-radius: 8px; padding: 7px 14px; font-size: 12px; font-weight: 700; cursor: pointer; background: #0f6b5e; color: #ffffff; }
      .close-btn { border: 1px solid #d6d3d1; border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer; background: #ffffff; color: #44403c; }
      .print-wrap { width: ${LOGICAL_WIDTH}px; max-width: 100%; margin: 12px auto; }
      .sheet-box { position: relative; width: ${LOGICAL_WIDTH}px; min-height: ${exportHeight}px; background: #ffffff; }
      .stroke-layer { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 10; }
      .sheet-box table { border-collapse: collapse; width: 100%; font-size: 12px; }
      .sheet-box th, .sheet-box td { border: 1px solid #d6d3d1; padding: 5px 8px; text-align: left; vertical-align: top; }
      .sheet-box th { background: #f5f5f4; font-weight: 700; }
    </style>
  </head>
  <body>
    <div class="no-print print-toolbar">
      <span style="font-size:12px; color:#44403c;">Yazdırma penceresinde hedef olarak <strong>PDF olarak kaydet</strong> seçebilirsin.</span>
      <div style="display:flex; gap:8px;">
        <button type="button" class="print-btn" onclick="window.print()">PDF Kaydet / Yazdır</button>
        <button type="button" class="close-btn" onclick="window.close()">Kapat</button>
      </div>
    </div>
    <div class="print-wrap">
      <div style="border-bottom: 1px solid #e7e5e4; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; font-size: 12px; color: #57534e;">
        <strong style="color:#0F6B5E; font-size: 14px;">${escapeHtml(headerTitle)}</strong>
        <span>Gelengi Çalışma Notu</span>
      </div>
      <div class="sheet-box">
        <div class="p-4">${summaryHtml}</div>
        <div style="height:${extraHeight}px; border-top:1px dashed #d6d3d1; padding:8px 16px; background-image:repeating-linear-gradient(to bottom, transparent 0px, transparent 27px, rgba(120,113,108,0.22) 27px, rgba(120,113,108,0.22) 28px);">
          <span style="font-size:11px; color:#a8a29e;">Ek Serbest Çizim & Not Alanı</span>
        </div>
        ${imagesHtml}
        ${strokeSvgMarkup}
      </div>
      ${
        textNote.trim()
          ? `<div style="margin-top: 16px; border: 1px solid #d6d3d1; border-radius: 10px; padding: 12px; background: #fafaf9;">
              <div style="font-size: 12px; font-weight: 700; margin-bottom: 6px;">Kişisel Klavye Notu</div>
              <div style="font-size: 12px; white-space: pre-wrap; line-height: 1.5;">${escapeHtml(textNote)}</div>
            </div>`
          : ''
      }
    </div>
  </body>
</html>`;

    // Birincil yöntem: kullanıcı tıklaması içinde yeni sekme açarak güvenilir PDF diyaloğu
    const popup = window.open('', '_blank');
    if (popup) {
      popup.document.open();
      popup.document.write(htmlContent);
      popup.document.close();
      let didPrint = false;
      const runPopupPrint = () => {
        if (didPrint) return;
        didPrint = true;
        try {
          popup.focus();
          popup.print();
        } catch {
          // Kullanıcı üstteki "PDF Kaydet / Yazdır" düğmesini kullanabilir
        }
      };
      popup.addEventListener('load', () => setTimeout(runPopupPrint, 120), { once: true });
      setTimeout(runPopupPrint, 450);
      return;
    }

    // Yedek yöntem (ör. PWA veya açılır pencere engeli durumunda)
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '0';
    iframe.style.width = `${LOGICAL_WIDTH}px`;
    iframe.style.height = '1000px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const cleanupIframe = () => {
      if (iframe.parentNode) document.body.removeChild(iframe);
    };

    const doc = iframe.contentDocument;
    if (!doc) {
      cleanupIframe();
      return;
    }

    let iframePrinted = false;
    const triggerIframePrint = () => {
      if (iframePrinted) return;
      iframePrinted = true;
      try {
        iframe.contentWindow?.addEventListener('afterprint', cleanupIframe, { once: true });
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(cleanupIframe, 60000);
      }
    };

    iframe.addEventListener('load', () => setTimeout(triggerIframePrint, 120), { once: true });
    doc.open();
    doc.write(htmlContent);
    doc.close();
    setTimeout(triggerIframePrint, 550);
  };

  const openShareModal = () => {
    setShareDisclaimer(false);
    setShareNotice('');
    setShareModalOpen(true);
  };

  const confirmShareWithClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !shareDisclaimer) return;
    setSharingBusy(true);
    setShareNotice('');
    try {
      const board = buildBoardPayload(strokesRef.current, extraHeight);
      const boundedHeight = Math.min(12000, Math.max(320, Math.round(extraHeight)));
      await apiFetch(`/api/notes/topics/${topicId}/personal/share`, {
        method: 'POST',
        body: JSON.stringify({
          share_title: shareTitle.trim(),
          text_note: textNote,
          strokes_json: JSON.stringify(board),
          canvas_height: boundedHeight,
        }),
      });
      setIsShared(true);
      setShareModalOpen(false);
      onSharedChanged?.();
    } catch (err) {
      setShareNotice(err instanceof Error ? err.message : 'Paylaşılamadı.');
    } finally {
      setSharingBusy(false);
    }
  };

  const handleUnshare = async () => {
    if (!user) return;
    setSharingBusy(true);
    setShareNotice('');
    try {
      await apiFetch(`/api/notes/topics/${topicId}/personal/share`, {
        method: 'DELETE',
      });
      setIsShared(false);
      setShareModalOpen(false);
      onSharedChanged?.();
    } catch (err) {
      setShareNotice(err instanceof Error ? err.message : 'Paylaşım kaldırılamadı.');
    } finally {
      setSharingBusy(false);
    }
  };

  const activeSwatches = tool === 'highlighter' ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const activeColor = tool === 'highlighter' ? highlightColor : penColor;

  const renderedStrokes = useMemo(() => {
    return strokes.map((s, idx) => {
      if (s.tool === 'eraser' || s.eraser || !s.points || s.points.length === 0) {
        return null;
      }
      const isHl = s.tool === 'highlighter';
      const isDefaultBlack = !isHl && s.color === '#1c1917';
      if (s.points.length === 1) {
        const p = s.points[0];
        const r = Math.max(0.8, s.width / 2);
        return (
          <circle
            key={idx}
            cx={p.x}
            cy={p.y}
            r={r}
            pointerEvents="none"
            fill={isDefaultBlack ? undefined : s.color}
            fillOpacity={isHl ? 0.34 : 1}
            className={isDefaultBlack ? 'fill-[#1c1917] dark:fill-[#e7e5e4]' : undefined}
          />
        );
      }
      return (
        <path
          key={idx}
          d={buildCombinedStrokeD(s)}
          pointerEvents="none"
          fill="none"
          stroke={isDefaultBlack ? undefined : s.color}
          strokeWidth={s.width}
          strokeOpacity={isHl ? 0.34 : 1}
          strokeLinecap={isHl ? 'butt' : 'round'}
          strokeLinejoin="round"
          className={isDefaultBlack ? 'stroke-[#1c1917] dark:stroke-[#e7e5e4]' : undefined}
        />
      );
    });
  }, [strokes]);

  if (effectiveReadMode) {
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
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setReadModeLaser((v) => !v)}
              title="Okurken altını geçici olarak gökkuşağı lazerle çiz"
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold transition ${
                readModeLaser
                  ? 'border-fuchsia-400 bg-gradient-to-r from-rose-500 via-amber-500 to-cyan-500 text-white shadow-sm'
                  : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Lazer İşaretçi
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-semibold text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
            >
              <Download className="h-3.5 w-3.5" />
              PDF İndir
            </button>
            <button
              type="button"
              onClick={() => toggleReadMode(false)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-clinic-teal px-3 py-1.5 font-semibold text-white hover:bg-emerald-800"
            >
              <PenTool className="h-3.5 w-3.5" />
              Kalem &amp; Not Moduna Geç
            </button>
          </div>
        </div>

        <div
          ref={contentWrapRef}
          className="relative rounded-xl border border-stone-200 bg-white p-4 dark:border-stone-700 dark:bg-stone-900/70"
        >
          {children}
          <RainbowLaserOverlay active={readModeLaser} />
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
      {/* Üst Araç Çubuğu: Paylaşımlı İzleyici vs Kişisel Düzenleyici */}
      {isViewer ? (
        <div className="sticky top-14 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/95 px-3 py-2 text-xs shadow-sm backdrop-blur dark:border-emerald-900 dark:bg-emerald-950/90">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-clinic-teal px-2 py-0.5 font-bold text-white">
              @{sharedNote?.username}
            </span>
            {sharedNote?.share_title && (
              <span className="font-semibold text-stone-800 dark:text-stone-200">
                {sharedNote.share_title}
              </span>
            )}
            <span className="text-[11px] text-stone-500">
              ({strokes.length} çizim)
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-1.5 py-0.5 dark:border-stone-700 dark:bg-stone-900">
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
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1 rounded-lg bg-clinic-teal px-3 py-1.5 font-semibold text-white hover:bg-emerald-800"
            >
              <Download className="h-3.5 w-3.5" />
              PDF İndir
            </button>
          </div>
        </div>
      ) : (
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
              onClick={() => setTool('arrow')}
              title="Düz Ok Çiz"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
                tool === 'arrow'
                  ? 'bg-white text-clinic-teal shadow-sm dark:bg-stone-900'
                  : 'text-stone-600 dark:text-stone-300'
              }`}
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Ok</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('eraser')}
              title="Silgi (Kalem yan düğmesiyle anlık silgi)"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
                tool === 'eraser' || stylusButtonErasing
                  ? 'bg-amber-100 text-amber-900 shadow-sm dark:bg-amber-950 dark:text-amber-200'
                  : 'text-stone-600 dark:text-stone-300'
              }`}
            >
              <Eraser className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Silgi</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('laser')}
              title="Gökkuşağı Lazer İşaretçi (Geçici olarak parlar ve kaybolur)"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
                tool === 'laser'
                  ? 'bg-gradient-to-r from-rose-500 via-amber-500 to-cyan-500 text-white shadow-sm'
                  : 'text-stone-600 dark:text-stone-300'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Lazer</span>
            </button>
          </div>

          <input
            ref={imgInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) pinImageBlob(f).catch(() => undefined);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => imgInputRef.current?.click()}
            title="Görsel veya ekran görüntüsü ekle (Ctrl+V ile de yapıştırabilirsin)"
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 font-semibold text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
          >
            <ImagePlus className="h-3.5 w-3.5 text-clinic-teal" />
            <span className="hidden sm:inline">Görsel</span>
          </button>

          {snapToast && (
            <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-clinic-teal dark:bg-emerald-950/60 dark:text-emerald-300">
              Şekil düzeltildi
            </span>
          )}

          {(tool === 'eraser' || stylusButtonErasing) && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-2 py-0.5 dark:border-amber-900 dark:bg-amber-950/30">
              <button
                type="button"
                onClick={() => setEraserMode('object')}
                title="Dokunulan tüm çizgiyi tek seferde siler"
                className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                  eraserMode === 'object'
                    ? 'bg-amber-600 text-white'
                    : 'text-stone-700 hover:bg-amber-100 dark:text-stone-300 dark:hover:bg-amber-900/40'
                }`}
              >
                Obje Silgisi
              </button>
              <button
                type="button"
                onClick={() => setEraserMode('normal')}
                title="Yalnızca silgi ucunun değdiği kısmı siler"
                className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                  eraserMode === 'normal'
                    ? 'bg-amber-600 text-white'
                    : 'text-stone-700 hover:bg-amber-100 dark:text-stone-300 dark:hover:bg-amber-900/40'
                }`}
              >
                Normal Silgi
              </button>
              {eraserMode === 'normal' && (
                <select
                  value={eraserSize}
                  onChange={(e) => setEraserSize(Number(e.target.value))}
                  className="rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[11px] dark:border-amber-800 dark:bg-stone-900"
                >
                  <option value={10}>Küçük (10px)</option>
                  <option value={18}>Orta (18px)</option>
                  <option value={30}>Büyük (30px)</option>
                </select>
              )}
              <button
                type="button"
                onClick={() => setEraserOnlyHighlighter((v) => !v)}
                title="Açıkken kalem çizgilerine dokunmadan yalnızca fosforlu vurguları siler"
                className={`rounded px-2 py-0.5 text-[11px] font-semibold transition ${
                  eraserOnlyHighlighter
                    ? 'bg-yellow-300 text-amber-950 shadow-sm'
                    : 'text-stone-700 hover:bg-amber-100 dark:text-stone-300 dark:hover:bg-amber-900/40'
                }`}
              >
                Sadece Fosforlu
              </button>
            </div>
          )}

          {(tool === 'pen' || tool === 'highlighter' || tool === 'arrow') && (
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
              onClick={handleExportPdf}
              title="Yazılı özeti üstündeki çizimlerle birlikte PDF olarak indir"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 font-semibold text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
            >
              <Download className="h-3 w-3" />
              <span className="hidden sm:inline">PDF İndir</span>
            </button>
            <button
              type="button"
              onClick={openShareModal}
              title="Çizimli notunu sınıf arkadaşlarınla paylaş"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold ${
                isShared
                  ? 'border-emerald-300 bg-emerald-50 text-clinic-teal dark:border-emerald-800 dark:bg-emerald-950/50'
                  : 'border-stone-200 text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800'
              }`}
            >
              <Share2 className="h-3 w-3" />
              <span>{isShared ? 'Paylaşıldı' : 'Sınıfla Paylaş'}</span>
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
              onClick={() => setConfirmClearOpen(true)}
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
      )}

      {/* Sabit 760 px belge katmanı + üstü çizim kağıdı */}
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
            className={isViewer || tool === 'scroll' ? 'select-text' : 'select-none'}
            style={{
              width: `${LOGICAL_WIDTH}px`,
              transform: `scale(${effectiveScale})`,
              transformOrigin: 'top left',
              position: 'relative',
            }}
          >
            <div ref={contentWrapRef} className="p-4">
              {children}
            </div>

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

            {/* Yapıştırılmış Görseller Katmanı (zIndex: 5) */}
            <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 5 }}>
              {images.map((im) => (
                <img
                  key={im.id}
                  src={im.dataUrl}
                  alt="Ekli görsel"
                  draggable={false}
                  style={{
                    position: 'absolute',
                    left: `${im.x}px`,
                    top: `${im.y}px`,
                    width: `${im.w}px`,
                    height: `${im.h}px`,
                    borderRadius: '8px',
                    border: '1px solid rgba(120,113,108,0.35)',
                    objectFit: 'contain',
                  }}
                />
              ))}
            </div>

            {!isViewer && images.length > 0 && (
              <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 12 }}>
                {images.map((im) => (
                  <div
                    key={im.id}
                    style={{
                      position: 'absolute',
                      left: `${im.x}px`,
                      top: `${Math.max(0, im.y - 24)}px`,
                      pointerEvents: 'auto',
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white/95 px-1.5 py-0.5 text-[10px] font-semibold text-stone-700 shadow-sm dark:border-stone-700 dark:bg-stone-900/95 dark:text-stone-200"
                  >
                    <button
                      type="button"
                      title="Görseli sürükle"
                      onPointerDown={(ev) => {
                        ev.preventDefault();
                        ev.stopPropagation();
                        draggingImgRef.current = {
                          id: im.id,
                          startClientX: ev.clientX,
                          startClientY: ev.clientY,
                          origX: im.x,
                          origY: im.y,
                        };
                        const onMove = (me: PointerEvent) => {
                          const d = draggingImgRef.current;
                          if (!d) return;
                          const dx = (me.clientX - d.startClientX) / Math.max(0.35, effectiveScale);
                          const dy = (me.clientY - d.startClientY) / Math.max(0.35, effectiveScale);
                          const updated = imagesRef.current.map((item) =>
                            item.id === d.id
                              ? {
                                  ...item,
                                  x: Math.max(0, Math.min(LOGICAL_WIDTH - item.w, Math.round(d.origX + dx))),
                                  y: Math.max(0, Math.round(d.origY + dy)),
                                }
                              : item
                          );
                          imagesRef.current = updated;
                          setImages(updated);
                        };
                        const onUp = () => {
                          window.removeEventListener('pointermove', onMove);
                          window.removeEventListener('pointerup', onUp);
                          draggingImgRef.current = null;
                          schedulePersist(textNote, strokesRef.current, extraHeight, imagesRef.current);
                        };
                        window.addEventListener('pointermove', onMove);
                        window.addEventListener('pointerup', onUp);
                      }}
                      className="cursor-move rounded p-0.5 hover:bg-stone-100 dark:hover:bg-stone-800"
                    >
                      <Move className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="Küçült"
                      onClick={() => {
                        const updated = imagesRef.current.map((item) =>
                          item.id === im.id
                            ? {
                                ...item,
                                w: Math.max(80, Math.round(item.w * 0.85)),
                                h: Math.max(50, Math.round(item.h * 0.85)),
                              }
                            : item
                        );
                        imagesRef.current = updated;
                        setImages(updated);
                        schedulePersist(textNote, strokesRef.current, extraHeight, updated);
                      }}
                      className="rounded px-1 hover:bg-stone-100 dark:hover:bg-stone-800"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      title="Büyüt"
                      onClick={() => {
                        const updated = imagesRef.current.map((item) =>
                          item.id === im.id
                            ? {
                                ...item,
                                w: Math.min(LOGICAL_WIDTH - 20, Math.round(item.w * 1.15)),
                                h: Math.round(item.h * 1.15),
                              }
                            : item
                        );
                        imagesRef.current = updated;
                        setImages(updated);
                        schedulePersist(textNote, strokesRef.current, extraHeight, updated);
                      }}
                      className="rounded px-1 hover:bg-stone-100 dark:hover:bg-stone-800"
                    >
                      +
                    </button>
                    <button
                      type="button"
                      title="Görseli sil"
                      onClick={() => {
                        const updated = imagesRef.current.filter((item) => item.id !== im.id);
                        imagesRef.current = updated;
                        setImages(updated);
                        schedulePersist(textNote, strokesRef.current, extraHeight, updated);
                      }}
                      className="rounded p-0.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <svg
              ref={svgRef}
              viewBox={`0 0 ${LOGICAL_WIDTH} ${logicalHeight}`}
              width={LOGICAL_WIDTH}
              height={logicalHeight}
              shapeRendering="geometricPrecision"
              onPointerEnter={handlePointerEnter}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={handlePointerLeave}
              onAuxClick={(e) => {
                if (!isViewer) e.preventDefault();
              }}
              onContextMenu={(e) => {
                if (!isViewer) e.preventDefault();
              }}
              style={{
                position: 'absolute',
                inset: 0,
                width: `${LOGICAL_WIDTH}px`,
                height: `${logicalHeight}px`,
                zIndex: 10,
                pointerEvents: isViewer || tool === 'scroll' || tool === 'laser' ? 'none' : 'auto',
                touchAction:
                  isViewer || tool === 'scroll' || tool === 'laser'
                    ? 'auto'
                    : penOnly
                      ? 'pan-x pan-y'
                      : 'none',
                cursor:
                  isViewer || tool === 'scroll'
                    ? 'text'
                    : tool === 'eraser' || stylusButtonErasing
                      ? 'cell'
                      : 'crosshair',
              }}
            >
              {renderedStrokes}
              <path
                ref={activePathRef}
                pointerEvents="none"
                fill="none"
                strokeLinejoin="round"
                visibility="hidden"
              />
            </svg>
            {!isViewer && <RainbowLaserOverlay active={tool === 'laser'} penOnly={penOnly} />}
          </div>
        </div>
      </div>

      {!isViewer && (
        <button
          type="button"
          onClick={handleExtend}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-stone-300 bg-white py-2 text-xs font-semibold text-stone-700 hover:border-clinic-teal hover:text-clinic-teal dark:border-stone-700 dark:bg-stone-950 dark:text-stone-300"
        >
          <Plus className="h-3.5 w-3.5" />
          Alt Çizim Alanını Uzat (+400 px · Şu an {extraHeight} px)
        </button>
      )}

      {/* Klavye Notu */}
      {isViewer ? (
        textNote.trim() && (
          <section className="space-y-1.5 rounded-xl border border-stone-200 bg-stone-50/70 p-3 dark:border-stone-700 dark:bg-stone-900/50">
            <h3 className="text-xs font-bold text-stone-800 dark:text-stone-200">
              @{sharedNote?.username} — Kişisel Klavye Notu
            </h3>
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-stone-700 dark:text-stone-300">
              {textNote}
            </p>
          </section>
        )
      ) : (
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
      )}

      {/* Temizle Onay Penceresi */}
      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-xl dark:border-stone-700 dark:bg-clinic-darkSurface">
            <h3 className="flex items-center gap-2 text-sm font-bold text-rose-700 dark:text-rose-300">
              <AlertTriangle className="h-4 w-4" />
              Tüm Çizimleri Temizle?
            </h3>
            <p className="text-xs leading-relaxed text-stone-600 dark:text-stone-300">
              Bu sekmede yer alan <strong>{strokes.length} adet</strong> çizim ve fosforlu vurgu
              temizlenecek. Emin misin?
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="rounded-xl border border-stone-300 px-3.5 py-1.5 text-xs font-semibold dark:border-stone-700"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={confirmClearStrokes}
                className="rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Evet, Temizle
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sınıfla Paylaş Onay Penceresi */}
      {shareModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={confirmShareWithClass}
            className="w-full max-w-md space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-xl dark:border-stone-700 dark:bg-clinic-darkSurface"
          >
            <h3 className="flex items-center gap-2 text-sm font-bold text-clinic-teal">
              <Share2 className="h-4 w-4" />
              Notunu Üstündekilerle Sınıfla Paylaş
            </h3>

            {!user ? (
              <div className="space-y-3">
                <p className="text-xs text-stone-600 dark:text-stone-300">
                  Çizimli notunu sınıfla paylaşabilmek için önce hesabına giriş yapmalısın; anonim
                  moddaki çizimler yalnızca kendi cihazında saklanır.
                </p>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShareModalOpen(false)}
                    className="rounded-xl border border-stone-300 px-3.5 py-1.5 text-xs font-semibold dark:border-stone-700"
                  >
                    Kapat
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="text-xs leading-relaxed text-stone-600 dark:text-stone-300">
                  Onayladığında <strong>@{user.username}</strong> kullanıcı adınla bu konudaki
                  çizimlerin, fosforlu vurguların ve kişisel klavye notun{' '}
                  <strong>Kullanıcı Notları</strong> sekmesinde arkadaşlarına açılır (yanlışlıkla
                  paylaşılmaması için bu onay istenir).
                </p>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-stone-600 dark:text-stone-300">
                    Paylaşım Başlığı (İsteğe Bağlı)
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={shareTitle}
                    onChange={(e) => setShareTitle(e.target.value)}
                    placeholder="Ör. Hızlı Tekrar Vurgularım ve Şemalar"
                    className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs focus:border-clinic-teal focus:outline-none dark:border-stone-700 dark:bg-stone-900"
                  />
                </div>

                <ContentDisclaimerBox
                  checked={shareDisclaimer}
                  onChange={setShareDisclaimer}
                  label="Paylaştığım notun ve çizimlerin telif hakkı, KVKK ve kişilik haklarını ihlal etmediğini; sorumluluğun bana ait olduğunu ve sınıf arkadaşlarımla paylaşılmasını onaylıyorum."
                />

                {shareNotice && (
                  <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                    {shareNotice}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {isShared ? (
                    <button
                      type="button"
                      disabled={sharingBusy}
                      onClick={handleUnshare}
                      className="rounded-xl border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:text-rose-300"
                    >
                      Paylaşımı Kaldır
                    </button>
                  ) : (
                    <span />
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShareModalOpen(false)}
                      className="rounded-xl border border-stone-300 px-3.5 py-1.5 text-xs font-semibold dark:border-stone-700"
                    >
                      Vazgeç
                    </button>
                    <button
                      type="submit"
                      disabled={sharingBusy || !shareDisclaimer}
                      className="rounded-xl bg-clinic-teal px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {sharingBusy
                        ? 'Kaydediliyor...'
                        : isShared
                          ? 'Paylaşımı Güncelle'
                          : 'Evet, Sınıfla Paylaş'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </form>
        </div>
      )}
    </div>
  );
};
