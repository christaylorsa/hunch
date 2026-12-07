// Game-feel layer: numbers that roll instead of jump, balance deltas that float up,
// and tiered win screens (WIN / BIG WIN / MEGA WIN) with a counting prize and a coin shower.
import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { useStore, setWin, type WinShow } from '../lib/store.ts';
import { sol } from '../lib/format.ts';
import { sfx } from '../lib/fx.ts';
import { Sticker } from './ui.tsx';
export { Rolling } from './ui.tsx';

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (k: number) => 1 - (1 - k) ** 3;

/** "+◎2.31" floating up off the balance whenever it changes. */
export function BalanceDeltas({ balance }: { balance: number }) {
  const prev = useRef(balance);
  const [pops, setPops] = useState<{ id: number; d: number }[]>([]);
  const seq = useRef(0);
  useEffect(() => {
    const d = balance - prev.current;
    prev.current = balance;
    if (Math.abs(d) < 0.005) return;
    const id = ++seq.current;
    setPops((p) => [...p.slice(-2), { id, d }]);
    const t = setTimeout(() => setPops((p) => p.filter((x) => x.id !== id)), 1500);
    return () => clearTimeout(t);
  }, [balance]);
  return (
    <>
      {pops.map((p) => (
        <span key={p.id} className={`bal-pop ${p.d > 0 ? 'up' : 'down'}`}>
          {p.d > 0 ? '+' : '−'}
          {sol(Math.abs(p.d))}
        </span>
      ))}
    </>
  );
}

// ---------------- win screen ----------------

type Tier = { key: 'refund' | 'win' | 'big' | 'mega'; title: string; sub: string };

export function tierFor(w: WinShow): Tier {
  if (w.refund) return { key: 'refund', title: 'REFUND', sub: 'Money back, pro rata' };
  if (w.mult >= 5) return { key: 'mega', title: 'MEGA WIN', sub: `${w.mult.toFixed(1)}x your stake` };
  if (w.mult >= 2) return { key: 'big', title: 'BIG WIN', sub: `${w.mult.toFixed(1)}x your stake` };
  return { key: 'win', title: 'YOU WON', sub: w.mult > 1 ? `${w.mult.toFixed(2)}x your stake` : 'Prize claimed' };
}

function coinShower(intensity: number) {
  if (reduced()) return;
  const gold = ['#FFD23F', '#FFE58A', '#F5EFE2', '#FF8A2A'];
  const end = Date.now() + 700 + intensity * 500;
  const frame = () => {
    confetti({ particleCount: 3 + intensity * 2, angle: 90, spread: 100, startVelocity: 18, gravity: 0.9, ticks: 220, origin: { x: Math.random(), y: -0.05 }, shapes: ['circle'], scalar: 1.3, colors: gold, zIndex: 520, disableForReducedMotion: true });
    if (Date.now() < end) requestAnimationFrame(frame);
  };
  frame();
  confetti({ particleCount: 60 + intensity * 50, spread: 110, startVelocity: 46, origin: { x: 0.5, y: 0.58 }, colors: [...gold, '#C8F135', '#FF4F8B'], zIndex: 520, disableForReducedMotion: true });
}

export function WinOverlay() {
  const win = useStore((s) => s.win);
  const [shown, setShown] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!win) return;
    const tier = tierFor(win);
    const intensity = tier.key === 'mega' ? 3 : tier.key === 'big' ? 2 : tier.key === 'win' ? 1 : 0;
    setDone(false);
    sfx(tier.key === 'refund' ? 'pop' : tier.key === 'win' ? 'win' : 'jackpot');
    if (intensity) coinShower(intensity);
    if (reduced()) {
      setShown(win.amount);
      setDone(true);
      return;
    }
    // count the prize up like a slot payout, ticking as it goes
    const dur = 900 + intensity * 450;
    const t0 = performance.now();
    let raf = 0;
    let lastTick = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      setShown(win.amount * ease(k));
      if (t - lastTick > 70 && k < 1) {
        lastTick = t;
        sfx('coin');
      }
      if (k < 1) raf = requestAnimationFrame(step);
      else setDone(true);
    };
    raf = requestAnimationFrame(step);
    const auto = setTimeout(() => setWin(null), dur + 4200);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(auto);
    };
  }, [win]);

  useEffect(() => {
    if (!win) return;
    const onKey = (e: KeyboardEvent) => (e.key === 'Escape' || e.key === 'Enter') && setWin(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [win]);

  if (!win) return null;
  const tier = tierFor(win);
  return (
    <div className={`win-overlay tier-${tier.key}`} role="dialog" aria-modal="true" aria-label={`${tier.title} ${sol(win.amount)}`} onClick={() => setWin(null)}>
      <div className="win-rays" aria-hidden />
      <div className="win-card" onClick={(e) => e.stopPropagation()}>
        <div className="win-stickers">
          {win.markets.slice(0, 4).map((m, i) => (
            <Sticker key={i} emoji={m.emoji} color={m.color} size={44} style={{ transform: `rotate(${(i - 1.5) * 9}deg)` }} />
          ))}
        </div>
        <div className="win-title" data-text={tier.title}>
          {tier.title}
        </div>
        <div className={`win-amount mono${done ? ' landed' : ''}`}>{sol(shown)}</div>
        <div className="win-sub">{tier.sub}</div>
        <div className="win-q">{win.markets.length === 1 ? win.markets[0].question : `${win.markets.length} markets cashed in`}</div>
        <button className="btn btn-gold btn-lg btn-block sheen" onClick={() => setWin(null)} autoFocus>
          {tier.key === 'refund' ? 'Got it' : 'Collect'}
        </button>
      </div>
    </div>
  );
}
