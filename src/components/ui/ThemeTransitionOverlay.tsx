import { useEffect, useRef } from 'react';
import type { ThemeMode } from '../../shared/types.ts';

export interface ThemeWaveEvent {
  x: number;
  y: number;
  nextTheme: ThemeMode;
  mode: 'snapshot' | 'live';
}

type Listener = (event: ThemeWaveEvent) => void;
const listeners = new Set<Listener>();

export function triggerThemeWave(event: ThemeWaveEvent) {
  listeners.forEach((fn) => fn(event));
}

export function clearThemeWave() {
  listeners.forEach((fn) =>
    fn({ x: 0, y: 0, nextTheme: 'light', mode: 'snapshot' })
  );
  clearListeners.forEach((fn) => fn());
}

const clearListeners = new Set<() => void>();

interface Particle {
  angle: number;
  speedJitter: number;
  radialOffset: number;
  size: number;
  alpha: number;
  hue: string;
  drift: number;
  delay: number;
  ring: 'lead' | 'trail' | 'spark';
}

const DARK_PALETTE = [
  '16, 185, 129',  // emerald-500
  '52, 211, 153',  // emerald-400
  '5, 150, 105',   // emerald-600
  '4, 120, 87',    // emerald-700
  '110, 231, 183', // emerald-300
];

const LIGHT_PALETTE = [
  '52, 211, 153',  // emerald-400
  '110, 231, 183', // emerald-300
  '167, 243, 208', // emerald-200
  '16, 185, 129',  // emerald-500
  '74, 222, 128',  // green-400
];

function easeOutQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5);
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function createParticles(nextTheme: ThemeMode, total = 180): Particle[] {
  const palette = nextTheme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
  const list: Particle[] = [];

  for (let i = 0; i < total; i++) {
    const roll = i % 10;
    const ring: Particle['ring'] = roll < 5 ? 'lead' : roll < 8 ? 'trail' : 'spark';
    list.push({
      angle: (Math.PI * 2 * i) / total + (Math.random() - 0.5) * 0.28,
      speedJitter:
        ring === 'lead'
          ? 0.94 + Math.random() * 0.12
          : ring === 'trail'
            ? 0.68 + Math.random() * 0.28
            : 1.0 + Math.random() * 0.18,
      radialOffset: (Math.random() - 0.5) * (ring === 'lead' ? 32 : ring === 'trail' ? 110 : 48),
      size:
        ring === 'lead'
          ? 2.6 + Math.random() * 4.8
          : ring === 'trail'
            ? 3.4 + Math.random() * 8.5
            : 1.6 + Math.random() * 2.8,
      alpha:
        ring === 'lead'
          ? 0.78 + Math.random() * 0.22
          : ring === 'trail'
            ? 0.3 + Math.random() * 0.38
            : 0.85 + Math.random() * 0.15,
      hue: palette[Math.floor(Math.random() * palette.length)],
      drift: (Math.random() - 0.5) * 0.18,
      delay: Math.random() * 0.06,
      ring,
    });
  }
  return list;
}

function drawEmeraldCircleRing(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  radius: number,
  isDark: boolean,
  fade: number,
  strokeScale = 1
) {
  const bandWidth = Math.max(46, Math.min(130, radius * 0.36));
  const innerR = Math.max(0, radius - bandWidth);
  const outerR = radius + bandWidth * 0.45;
  const grad = ctx.createRadialGradient(ox, oy, innerR, ox, oy, outerR);
  grad.addColorStop(0, 'rgba(16, 185, 129, 0)');
  grad.addColorStop(
    0.45,
    isDark
      ? `rgba(5, 150, 105, ${(0.28 * fade).toFixed(3)})`
      : `rgba(52, 211, 153, ${(0.26 * fade).toFixed(3)})`
  );
  grad.addColorStop(
    0.72,
    isDark
      ? `rgba(16, 185, 129, ${(0.62 * fade).toFixed(3)})`
      : `rgba(110, 231, 183, ${(0.62 * fade).toFixed(3)})`
  );
  grad.addColorStop(0.84, `rgba(167, 243, 208, ${(0.76 * fade).toFixed(3)})`);
  grad.addColorStop(1, 'rgba(16, 185, 129, 0)');

  ctx.save();
  ctx.beginPath();
  ctx.arc(ox, oy, outerR, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(ox, oy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = isDark
    ? `rgba(52, 211, 153, ${(0.78 * fade).toFixed(3)})`
    : `rgba(16, 185, 129, ${(0.72 * fade).toFixed(3)})`;
  ctx.lineWidth = Math.max(1.5, 4 * strokeScale);
  ctx.stroke();
  ctx.restore();
}

function sizeCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = window.innerWidth;
  const height = window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { width, height };
}

/**
 * Draws a crisp high-res emerald particle circle snapshot synchronously so
 * View Transitions can GPU-scale & swirl it cleanly above ::view-transition-new(root).
 */
export function drawThemeBurstSnapshot(event: {
  x: number;
  y: number;
  nextTheme: ThemeMode;
}) {
  snapshotListeners.forEach((fn) => fn(event));
}

const snapshotListeners = new Set<
  (event: { x: number; y: number; nextTheme: ThemeMode }) => void
>();

export function ThemeTransitionOverlay() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const clearNow = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    };

    const drawSnapshot = (event: { x: number; y: number; nextTheme: ThemeMode }) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      const { width, height } = sizeCanvas(canvas, ctx);
      ctx.clearRect(0, 0, width, height);

      const ox = Number.isFinite(event.x) ? event.x : width - 90;
      const oy = Number.isFinite(event.y) ? event.y : 42;
      const endRadius = Math.hypot(Math.max(ox, width - ox), Math.max(oy, height - oy));
      const baseR = Math.max(180, endRadius * 0.42);
      const isDark = event.nextTheme === 'dark';

      // Multi-ring luminous emerald halo
      drawEmeraldCircleRing(ctx, ox, oy, baseR, isDark, 1, 1.15);
      drawEmeraldCircleRing(ctx, ox, oy, baseR * 0.78, isDark, 0.48, 0.65);

      // Rich emerald particle ring ready for GPU scale + swirl
      const particles = createParticles(event.nextTheme, 200);
      ctx.save();
      for (const p of particles) {
        const radius = Math.max(0, baseR * p.speedJitter + p.radialOffset * 0.72);
        const px = ox + Math.cos(p.angle) * radius;
        const py = oy + Math.sin(p.angle) * radius;

        if (p.ring !== 'trail') {
          ctx.beginPath();
          ctx.arc(px, py, p.size * 2.25, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${p.hue}, ${(p.alpha * 0.28).toFixed(3)})`;
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${p.hue}, ${p.alpha.toFixed(3)})`;
        ctx.fill();
      }
      ctx.restore();
    };

    const startLiveWave = (event: ThemeWaveEvent) => {
      if (event.mode !== 'live') return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      const { width, height } = sizeCanvas(canvas, ctx);
      const ox = Number.isFinite(event.x) ? event.x : width - 90;
      const oy = Number.isFinite(event.y) ? event.y : 42;
      const endRadius =
        Math.hypot(Math.max(ox, width - ox), Math.max(oy, height - oy)) + 90;
      const isDark = event.nextTheme === 'dark';
      const particles = createParticles(event.nextTheme, 170);
      const duration = 1450;
      const startTime = performance.now();

      const draw = (now: number) => {
        const rawT = Math.min(1, (now - startTime) / duration);
        const expandT = easeOutCubic(Math.min(1, rawT / 0.84));
        const currentR = expandT * endRadius;
        const fadeOut = rawT < 0.56 ? 1 : 1 - easeOutQuint((rawT - 0.56) / 0.44);

        ctx.clearRect(0, 0, width, height);

        // Translucent emerald gulp wash for non-ViewTransition browsers
        if (rawT < 0.96) {
          const fillAlpha =
            rawT < 0.35
              ? easeOutCubic(rawT / 0.35) * 0.55
              : (1 - (rawT - 0.35) / 0.61) * 0.55;
          ctx.save();
          ctx.beginPath();
          ctx.arc(ox, oy, currentR, 0, Math.PI * 2);
          ctx.fillStyle = isDark
            ? `rgba(4, 47, 36, ${fillAlpha.toFixed(3)})`
            : `rgba(209, 250, 229, ${fillAlpha.toFixed(3)})`;
          ctx.fill();
          ctx.restore();
        }

        if (currentR > 2 && fadeOut > 0.01) {
          drawEmeraldCircleRing(ctx, ox, oy, currentR, isDark, fadeOut, 1 - rawT * 0.6);
        }

        ctx.save();
        for (const p of particles) {
          const localRaw = Math.max(0, Math.min(1, (rawT - p.delay) / (0.94 - p.delay)));
          if (localRaw <= 0) continue;
          const pExpand = easeOutCubic(localRaw);
          const radius = Math.max(
            0,
            currentR * p.speedJitter + p.radialOffset * (0.4 + pExpand * 0.85)
          );
          const angle = p.angle + p.drift * pExpand;
          const px = ox + Math.cos(angle) * radius;
          const py = oy + Math.sin(angle) * radius;

          if (px < -24 || px > width + 24 || py < -24 || py > height + 24) continue;

          const env =
            localRaw < 0.14
              ? localRaw / 0.14
              : localRaw > 0.62
                ? 1 - easeOutQuint((localRaw - 0.62) / 0.38)
                : 1;
          const alpha = p.alpha * env * fadeOut;
          if (alpha <= 0.01) continue;

          const size =
            p.size * (p.ring === 'trail' ? 0.8 + (1 - localRaw) * 0.45 : 0.75 + env * 0.35);

          if (p.ring !== 'trail') {
            ctx.beginPath();
            ctx.arc(px, py, size * 2.1, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${p.hue}, ${(alpha * 0.24).toFixed(3)})`;
            ctx.fill();
          }

          ctx.beginPath();
          ctx.arc(px, py, size, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${p.hue}, ${alpha.toFixed(3)})`;
          ctx.fill();
        }
        ctx.restore();

        if (rawT < 1) {
          rafRef.current = requestAnimationFrame(draw);
        } else {
          ctx.clearRect(0, 0, width, height);
          rafRef.current = null;
        }
      };

      rafRef.current = requestAnimationFrame(draw);
    };

    listeners.add(startLiveWave);
    snapshotListeners.add(drawSnapshot);
    clearListeners.add(clearNow);
    return () => {
      listeners.delete(startLiveWave);
      snapshotListeners.delete(drawSnapshot);
      clearListeners.delete(clearNow);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="kb-theme-burst fixed inset-0 z-[120] pointer-events-none"
    />
  );
}
