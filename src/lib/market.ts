import type { Market, Side } from '../../shared/types.ts';
import { chance, pot, GRADUATE_POT } from '../../shared/curve.ts';
import { outcomeLabel } from '../../shared/rules.ts';
import { timeLeft } from './format.ts';

export const tokenName = (m: Pick<Market, 'ticker'>, side: Side) => `$${m.ticker}-${side.toUpperCase()}`;

export const isLive = (m: Market, now: number) => m.status === 'open' && now < m.endsAt;

/** Odds to display: live crowd odds, or the final result. */
export function displayChance(m: Market): number {
  if (m.status === 'resolved') return m.outcome === 'yes' ? 1 : m.outcome === 'no' ? 0 : chance(m);
  return chance(m);
}

export function graduation(m: Market): { pct: number; target: number; done: boolean } {
  const target = m.visibility === 'bubble' ? GRADUATE_POT.bubble : GRADUATE_POT.public;
  return { pct: Math.min(1, pot(m) / target), target, done: !!m.graduatedAt };
}

/** How far the YES odds moved over the last `windowMs` (in probability, e.g. 0.06 = 6 points). */
export function momentum(m: Market, now: number, windowMs = 3600_000): number {
  if (m.status !== 'open' || m.history.length < 2) return 0;
  const since = now - windowMs;
  let base = m.history[0];
  for (const h of m.history) {
    if (h[0] > since) break;
    base = h;
  }
  return chance(m) - base[1];
}

export const FINAL_MINUTES = 5 * 60_000;

/** Short status for tags. */
export function statusTag(m: Market, now: number): { text: string; cls: string } {
  if (m.status === 'resolved') return { text: `✓ ${outcomeLabel(m.outcome)}`, cls: m.outcome === 'void' ? 'tag-void' : `tag-${m.outcome}` };
  if (m.status === 'closed' || now >= m.endsAt) return { text: '❄️ frozen', cls: 'tag-frozen' };
  const left = m.endsAt - now;
  if (left < FINAL_MINUTES) return { text: `⏳ ${timeLeft(left)}`, cls: 'tag-live tag-final' };
  return left < 3600_000 ? { text: timeLeft(left), cls: 'tag-live' } : { text: timeLeft(left), cls: '' };
}
