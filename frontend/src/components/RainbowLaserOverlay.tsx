import React, { useEffect, useRef } from 'react';

interface LaserPoint {
  x: number;
  y: number;
  t: number;
  hue: number;
}

interface LaserTrail {
  points: LaserPoint[];
  cumDist: number;
  baseHue: number;
}

interface Props {
  active: boolean;
  penOnly?: boolean;
}

const HOLD_MS = 450;
const FADE_MS = 1000;
const LIFE_MS = HOLD_MS + FADE_MS;

export const RainbowLaserOverlay: React.FC<Props> = ({ active, penOnly = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trailsRef = useRef<LaserTrail[]>([]);
  const activeTrailRef = useRef<LaserTrail | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number; hue: number } | null>(null);
  const rafRef = useRef<number | null>(null);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const hueOffsetRef = useRef<number>(0);

  const renderFrame = () => {
    rafRef.current = null;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { w, h, dpr } = sizeRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const now = performance.now();
    const aliveTrails: LaserTrail[] = [];

    for (const trail of trailsRef.current) {
      const alivePoints = trail.points.filter((p) => now - p.t < LIFE_MS);
      if (alivePoints.length > 0) {
        trail.points = alivePoints;
        aliveTrails.push(trail);
      }
    }
    trailsRef.current = aliveTrails;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const trail of aliveTrails) {
      const pts = trail.points;
      if (pts.length === 1) {
        const p = pts[0];
        const age = now - p.t;
        const alpha = age <= HOLD_MS ? 1 : Math.max(0, 1 - (age - HOLD_MS) / FADE_MS);
        ctx.save();
        ctx.shadowBlur = 14;
        ctx.shadowColor = `hsla(${p.hue}, 100%, 60%, ${alpha * 0.85})`;
        ctx.fillStyle = `hsla(${p.hue}, 100%, 72%, ${alpha * 0.9})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5 * alpha, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        continue;
      }

      for (let i = 1; i < pts.length; i++) {
        const prev = pts[i - 1];
        const curr = pts[i];
        const age = now - curr.t;
        const alpha = age <= HOLD_MS ? 1 : Math.max(0, 1 - (age - HOLD_MS) / FADE_MS);
        if (alpha <= 0.01) continue;

        // Dış parlak neon hale
        ctx.save();
        ctx.shadowBlur = 14;
        ctx.shadowColor = `hsla(${curr.hue}, 100%, 60%, ${alpha * 0.85})`;
        ctx.strokeStyle = `hsla(${curr.hue}, 100%, 58%, ${alpha * 0.5})`;
        ctx.lineWidth = Math.max(1.5, 11 * alpha);
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(curr.x, curr.y);
        ctx.stroke();

        // İç parlak çekirdek
        ctx.shadowBlur = 0;
        ctx.strokeStyle = `hsla(${curr.hue}, 100%, 88%, ${alpha * 0.95})`;
        ctx.lineWidth = Math.max(0.8, 3.2 * alpha);
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(curr.x, curr.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Aktif kalem/imleç ucundaki parlayan nokta
    if (pointerPosRef.current) {
      const tip = pointerPosRef.current;
      ctx.save();
      ctx.shadowBlur = 18;
      ctx.shadowColor = `hsla(${tip.hue}, 100%, 65%, 0.95)`;
      ctx.fillStyle = `hsla(${tip.hue}, 100%, 92%, 0.98)`;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (trailsRef.current.length > 0 || pointerPosRef.current) {
      rafRef.current = window.requestAnimationFrame(renderFrame);
    }
  };

  const ensureAnimating = () => {
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(renderFrame);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;

    const syncSize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(parent.clientWidth || parent.getBoundingClientRect().width));
      const h = Math.max(1, Math.round(parent.clientHeight || parent.getBoundingClientRect().height));
      if (sizeRef.current.w !== w || sizeRef.current.h !== h || sizeRef.current.dpr !== dpr) {
        sizeRef.current = { w, h, dpr };
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
    };

    syncSize();
    const observer = new ResizeObserver(syncSize);
    observer.observe(parent);

    return () => {
      observer.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!active) {
      activeTrailRef.current = null;
      pointerPosRef.current = null;
    }
  }, [active]);

  const toLocalPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const { w, h } = sizeRef.current;
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * (w || rect.width),
      y: ((clientY - rect.top) / Math.max(1, rect.height)) * (h || rect.height),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!active) return;
    if (penOnly && e.pointerType !== 'pen') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.preventDefault();
    e.stopPropagation();

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // opsiyonel
    }

    const pt = toLocalPoint(e.clientX, e.clientY);
    const now = performance.now();
    hueOffsetRef.current = (hueOffsetRef.current + 47) % 360;
    const baseHue = hueOffsetRef.current;

    const trail: LaserTrail = {
      points: [{ x: pt.x, y: pt.y, t: now, hue: baseHue }],
      cumDist: 0,
      baseHue,
    };
    trailsRef.current.push(trail);
    activeTrailRef.current = trail;
    pointerPosRef.current = { x: pt.x, y: pt.y, hue: baseHue };
    ensureAnimating();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!active || !activeTrailRef.current) return;
    if (penOnly && e.pointerType !== 'pen') return;

    e.preventDefault();
    e.stopPropagation();

    const trail = activeTrailRef.current;
    const now = performance.now();
    const nativeEvt = e.nativeEvent as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] };
    const samples = nativeEvt.getCoalescedEvents ? nativeEvt.getCoalescedEvents() : [nativeEvt];
    const list = samples.length > 0 ? samples : [nativeEvt];

    for (const ev of list) {
      const pt = toLocalPoint(ev.clientX, ev.clientY);
      const last = trail.points[trail.points.length - 1];
      const dist = last ? Math.hypot(pt.x - last.x, pt.y - last.y) : 0;
      if (!last || dist >= 1.5) {
        trail.cumDist += dist;
        const hue = (trail.baseHue + trail.cumDist * 0.65) % 360;
        trail.points.push({ x: pt.x, y: pt.y, t: now, hue });
        pointerPosRef.current = { x: pt.x, y: pt.y, hue };
      }
    }
    ensureAnimating();
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeTrailRef.current) return;
    e.stopPropagation();
    activeTrailRef.current = null;
    pointerPosRef.current = null;
    ensureAnimating();
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onContextMenu={(e) => {
        if (active) e.preventDefault();
      }}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        zIndex: 25,
        pointerEvents: active ? 'auto' : 'none',
        touchAction: active ? (penOnly ? 'pan-x pan-y' : 'none') : 'auto',
        cursor: active ? 'crosshair' : 'default',
      }}
    />
  );
};
