import { useMemo, useRef, useState } from 'react';
import { pct } from '../lib/format.ts';

type Pt = [number, number];
export type History = [number, number, number, number][]; // [t, chance, yesPrice, noPrice]

/** Picks one series out of the market history: 1 = chance of YES, 2 = YES price, 3 = NO price. */
export function series(history: History, col: 1 | 2 | 3): Pt[] {
  return history.map((h) => [h[0], h[col]] as Pt);
}

/** Step-interpolated history clipped to [from, to], with the current value carried to `to`. */
function window_(history: Pt[], from: number, to: number): Pt[] {
  if (!history.length) return [];
  let start = history[0][1];
  for (const [t, p] of history) {
    if (t <= from) start = p;
    else break;
  }
  const inside = history.filter(([t]) => t > from && t <= to);
  const last = inside.length ? inside[inside.length - 1][1] : start;
  const first = Math.max(from, history[0][0]);
  return [[first, start], ...inside, [to, last]];
}

/** Smooth line through every trade (monotone cubic, so it never overshoots past 0% / 100% or invents a wiggle). */
function pathOf(pts: Pt[], x: (t: number) => number, y: (p: number) => number): string {
  if (!pts.length) return '';
  // drop points that land on the same x so the curve stays well defined
  const P: [number, number][] = [];
  for (const [t, p] of pts) {
    const px = x(t), py = y(p);
    if (P.length && px - P[P.length - 1][0] < 0.5) P[P.length - 1] = [P[P.length - 1][0], py];
    else P.push([px, py]);
  }
  const f = (v: number) => v.toFixed(1);
  if (P.length < 3) return P.map((q, i) => `${i ? 'L' : 'M'}${f(q[0])},${f(q[1])}`).join('');
  const n = P.length;
  const dx: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(P[i + 1][0] - P[i][0]);
    m.push((P[i + 1][1] - P[i][1]) / dx[i]);
  }
  // Fritsch–Carlson tangents
  const tg: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) tg.push(0);
    else {
      const w1 = 2 * dx[i] + dx[i - 1], w2 = dx[i] + 2 * dx[i - 1];
      tg.push((w1 + w2) / (w1 / m[i - 1] + w2 / m[i]));
    }
  }
  tg.push(m[n - 2]);
  let d = `M${f(P[0][0])},${f(P[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${f(P[i][0] + h)},${f(P[i][1] + tg[i] * h)} ${f(P[i + 1][0] - h)},${f(P[i + 1][1] - tg[i + 1] * h)} ${f(P[i + 1][0])},${f(P[i + 1][1])}`;
  }
  return d;
}

const fmtPrice = (v: number) => `◎${v >= 1 ? v.toFixed(2) : v >= 0.1 ? v.toFixed(3) : v.toFixed(4)}`;

export function Sparkline({ history, now, span = 24 * 3600_000, height = 40 }: { history: Pt[]; now: number; span?: number; height?: number }) {
  const w = 300;
  const pts = useMemo(() => window_(history, now - span, now), [history, now, span]);
  if (pts.length < 2) return <svg viewBox={`0 0 ${w} ${height}`} height={height} width="100%" />;
  const t0 = pts[0][0];
  const t1 = pts[pts.length - 1][0] || t0 + 1;
  const ps = pts.map((p) => p[1]);
  const lo = Math.max(0, Math.min(...ps) - 0.04);
  const hi = Math.min(1, Math.max(...ps) + 0.04);
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * w;
  const y = (p: number) => height - 3 - ((p - lo) / Math.max(0.02, hi - lo)) * (height - 6);
  const d = pathOf(pts, x, y);
  const up = ps[ps.length - 1] >= ps[0];
  const color = up ? '#C8F135' : '#FF4F8B';
  return (
    <svg viewBox={`0 0 ${w} ${height}`} height={height} width="100%" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={`sg-${up ? 'u' : 'd'}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.28" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d}V${height}H0Z`} fill={`url(#sg-${up ? 'u' : 'd'})`} />
      <path d={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export const RANGES: { id: string; label: string; ms: number }[] = [
  { id: '1h', label: '1H', ms: 3600_000 },
  { id: '6h', label: '6H', ms: 6 * 3600_000 },
  { id: '1d', label: '1D', ms: 24 * 3600_000 },
  { id: '1w', label: '1W', ms: 7 * 24 * 3600_000 },
  { id: 'all', label: 'ALL', ms: 0 },
];

/**
 * Line chart for either odds (0–100%) or a token price (auto-scaled, in SOL).
 * `color` overrides the default green-above-50% / pink-below rule.
 */
export function ProbChart({ history, now, range, createdAt, height = 260, end, mode = 'chance', color: fixedColor }: { history: Pt[]; now: number; range: number; createdAt: number; height?: number; end?: number; mode?: 'chance' | 'price'; color?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; t: number; p: number } | null>(null);
  const to = end ?? now;
  const from = range ? Math.max(createdAt, to - range) : createdAt;
  const pts = useMemo(() => window_(history, from, to), [history, from, to]);
  const w = 800;
  const pad = { l: 0, r: 56, t: 16, b: 22 };
  let lo = 0;
  let hi = 1;
  if (mode === 'price' && pts.length) {
    const vs = pts.map((p) => p[1]);
    const mn = Math.min(...vs);
    const mx = Math.max(...vs);
    const spread = Math.max(mx - mn, mx * 0.1, 0.002);
    lo = Math.max(0, mn - spread * 0.15);
    hi = mx + spread * 0.15;
  }
  const x = (t: number) => pad.l + ((t - from) / Math.max(1, to - from)) * (w - pad.l - pad.r);
  const y = (p: number) => pad.t + (1 - (p - lo) / (hi - lo)) * (height - pad.t - pad.b);
  const d = pathOf(pts, x, y);
  const last = pts.length ? pts[pts.length - 1][1] : 0.5;
  const color = fixedColor ?? (last >= 0.5 ? '#C8F135' : '#FF4F8B');
  const fmt = (v: number) => (mode === 'price' ? fmtPrice(v) : pct(v));

  const onMove = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || pts.length < 2) return;
    const r = el.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    const vx = fx * w;
    const t = from + ((vx - pad.l) / (w - pad.l - pad.r)) * (to - from);
    if (t < from || t > to) return setHover(null);
    let p = pts[0][1];
    for (const [pt, pp] of pts) {
      if (pt <= t) p = pp;
      else break;
    }
    setHover({ x: fx * 100, t, p });
  };

  const labels = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + f * (hi - lo));
  const fmtT = (t: number) => {
    const span = to - from;
    const dt = new Date(t);
    return span > 2 * 86400_000 ? dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  };
  const gid = `pc-fill-${mode}-${color.slice(1)}`;

  return (
    <div className="chart" ref={ref} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${w} ${height}`} height={height} preserveAspectRatio="none" role="img" aria-label={`${mode === 'price' ? 'Token price' : 'Chance of YES'} over time, now ${fmt(last)}`}>
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.22" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {labels.map((l, i) => (
          <line key={i} x1={pad.l} x2={w - pad.r} y1={y(l)} y2={y(l)} stroke="rgba(245,239,226,.08)" strokeDasharray={i === 2 && mode === 'chance' ? '0' : '3 5'} vectorEffect="non-scaling-stroke" />
        ))}
        {pts.length > 1 && (
          <>
            <path d={`${d}V${y(lo)}H${x(pts[0][0])}Z`} fill={`url(#${gid})`} />
            <path d={d} fill="none" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </>
        )}
        {hover && <line x1={(hover.x / 100) * w} x2={(hover.x / 100) * w} y1={pad.t} y2={height - pad.b} stroke="rgba(245,239,226,.35)" vectorEffect="non-scaling-stroke" />}
      </svg>
      {/* dot and labels live in HTML so they never stretch with the chart */}
      {pts.length > 1 && <span className="chart-dot" style={{ left: `${(x(to) / w) * 100}%`, top: `${(y(last) / height) * 100}%`, background: color }} />}
      {labels.map((l, i) => (
        <span key={i} className="axis-y" style={{ top: `${(y(l) / height) * 100}%` }}>
          {fmt(l)}
        </span>
      ))}
      <span className="axis-x" style={{ left: 0 }}>
        {fmtT(from)}
      </span>
      <span className="axis-x" style={{ right: `${(pad.r / w) * 100}%` }}>
        {end ? fmtT(to) : 'now'}
      </span>
      {hover && (
        <div className="tip" style={{ left: `${Math.min(88, Math.max(8, hover.x))}%` }}>
          {mode === 'price' ? fmtPrice(hover.p) : `${pct(hover.p)} YES`} · {fmtT(hover.t)}
        </div>
      )}
    </div>
  );
}
