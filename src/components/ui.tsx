import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PublicUser, Market } from '../../shared/types.ts';
import { displayChance } from '../lib/market.ts';
import { levelProgress } from '../../shared/game.ts';
import { pct } from '../lib/format.ts';
import { now as serverNow } from '../lib/store.ts';

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (k: number) => 1 - (1 - k) ** 3;


export function Logo({ size = 34 }: { size?: number }) {
  return (
    <span className="logo">
      <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden>
        <circle cx="20" cy="20" r="17" fill="#C8F135" stroke="#000" strokeWidth="3" />
        <path d="M32 8 A17 17 0 0 1 8 32 Z" fill="#FF4F8B" stroke="#000" strokeWidth="3" strokeLinejoin="round" />
        <circle cx="14.5" cy="17" r="2.6" fill="#0F0D0B" />
        <circle cx="24" cy="17" r="2.6" fill="#0F0D0B" />
        <path d="M14 24.5 q5.5 4 11 0" fill="none" stroke="#0F0D0B" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
      <span className="word">hunch</span>
      <span className="fun word">.fun</span>
    </span>
  );
}

export function Avatar({ user, size = 32, ring = false, dot = false }: { user?: PublicUser | null; size?: number; ring?: boolean; dot?: boolean }) {
  const av = (
    <span className="av" style={{ ['--s' as string]: `${size}px`, background: user?.color ?? '#36302A' }} title={user ? `@${user.handle}` : ''}>
      {user?.photo ? <img src={user.photo} alt="" loading="lazy" decoding="async" draggable={false} /> : (user?.avatar ?? '❔')}
      {dot && user?.online && <span className="dot" />}
    </span>
  );
  if (!ring || !user) return av;
  const p = levelProgress(user.xp).pct;
  const r = 46;
  const c = 2 * Math.PI * r;
  return (
    <span className="av-ring">
      <svg viewBox="0 0 100 100">
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(245,239,226,.12)" strokeWidth="6" />
        <circle cx="50" cy="50" r={r} fill="none" stroke="#FFD23F" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${c * p} ${c}`} />
      </svg>
      {av}
    </span>
  );
}

export function Sticker({ emoji, color, size = 56, style }: { emoji: string; color: string; size?: number; style?: React.CSSProperties }) {
  return (
    <span className="sticker" style={{ ['--s' as string]: `${size}px`, background: color, ...style }}>
      {emoji}
    </span>
  );
}

export function OddsBar({ market, thick = false }: { market: Market; thick?: boolean }) {
  const p = displayChance(market);
  return (
    <div className="odds">
      <div className="odds-labels">
        <span className="side yes-t">
          <Rolling className="n" value={p} format={pct} />
          <span className="l">YES</span>
        </span>
        <span className="side no-t">
          <span className="l">NO</span>
          <Rolling className="n" value={1 - p} format={pct} />
        </span>
      </div>
      <div className={`bar${thick ? ' thick' : ''}`}>
        <i style={{ width: `${p * 100}%` }} />
      </div>
    </div>
  );
}

/** Tweens to the new value and flashes green/pink for a moment in the direction it moved. */
export function Rolling({ value, format, className = '', duration = 650, flash = true }: { value: number; format: (v: number) => string; className?: string; duration?: number; flash?: boolean }) {
  const [shown, setShown] = useState(value);
  const [dir, setDir] = useState<'' | 'up' | 'down'>('');
  const cur = useRef(value);
  useEffect(() => {
    const start = cur.current;
    const delta = value - start;
    if (Math.abs(delta) < 1e-9) return;
    if (flash && format(value) !== format(start)) setDir(delta > 0 ? 'up' : 'down');
    const clear = setTimeout(() => setDir(''), 900);
    if (reduced()) {
      cur.current = value;
      setShown(value);
      return () => clearTimeout(clear);
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / duration);
      const v = start + delta * ease(k);
      cur.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(clear);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return <span className={`roll ${dir} ${className}`}>{format(shown)}</span>;
}

/** Re-renders every `ms` so countdowns tick. */
export function useNow(ms = 1000): number {
  const [t, setT] = useState(serverNow());
  useEffect(() => {
    const id = setInterval(() => setT(serverNow()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t;
}

/** Adds a pop animation class whenever `value` changes. */
export function Pop({ value, children, className = '' }: { value: unknown; children: ReactNode; className?: string }) {
  const [k, setK] = useState(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setK((x) => x + 1);
  }, [value]);
  return (
    <span key={k} className={`${k ? 'num-pop ' : ''}${className}`}>
      {children}
    </span>
  );
}

export function Modal({ children, onClose, wide = false, label }: { children: ReactNode; onClose: () => void; wide?: boolean; label: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={label}>
        <button className="icon-btn x" onClick={onClose} aria-label="Close">
          ✕
        </button>
        {children}
      </div>
    </div>
  );
}

/** Two-tap button: first tap arms it, second tap within 3s runs it. No browser pop-ups. */
export function ConfirmButton({ className, confirmLabel, onConfirm, disabled, children }: { className: string; confirmLabel: string; onConfirm: () => void; disabled?: boolean; children: ReactNode }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(id);
  }, [armed]);
  return (
    <button
      className={`${className}${armed ? ' armed' : ''}`}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? confirmLabel : children}
    </button>
  );
}

export function BotTag({ user }: { user?: PublicUser | null }) {
  return user?.isBot ? (
    <span className="tag tag-bot" title="Demo trader that keeps the floor lively in play mode">
      demo
    </span>
  ) : null;
}
