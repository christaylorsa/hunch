// How markets get settled, creator reputation, and the one hard line on what can be listed.
import type { Side } from './curve.ts';

/** VOID = neither outcome happened. Everyone gets their money back, pro rata. */
export type Outcome = Side | 'void';
export type Verdict = 'up' | 'down';

const HOUR = 3_600_000;

/** The creator makes the final call. If they have not called it this long after close, the market voids and the bond is slashed. */
export const RESOLVE_WINDOW_MS = 24 * HOUR;

/** Reports from different users before a market is hidden from the public feed (it stays reachable by link). */
export const REPORTS_TO_HIDE = 3;

/** Only people with real money in a market can review its call, so throwaway accounts cannot pump or sink a creator. */
export const REVIEW_MIN_STAKE = 0.1;

/** Reports only count from accounts that have played a few times (or linked a wallet), so three fresh guests cannot hide a market. */
export const REPORT_MIN_BETS = 3;

/** Creator reputation: traders rate each call as fair or unfair once it settles. */
export const REP = {
  minReviews: 3, // below this a creator shows as "new"
  trusted: 0.85, // share of fair votes for the Trusted badge…
  trustedMin: 10, // …with at least this many reviews
  low: 0.6, // under this, markets carry a warning
};

export interface Rep {
  up: number;
  down: number;
  calls: number; // markets they have settled
}

export type RepTier = 'new' | 'trusted' | 'ok' | 'low';

export function repTier(r: Rep): RepTier {
  const n = r.up + r.down;
  if (n < REP.minReviews) return 'new';
  const share = r.up / n;
  if (share < REP.low) return 'low';
  if (n >= REP.trustedMin && share >= REP.trusted) return 'trusted';
  return 'ok';
}

export function repLabel(r: Rep): string {
  const n = r.up + r.down;
  if (n < REP.minReviews) return r.calls ? `new creator · ${r.calls} call${r.calls === 1 ? '' : 's'}` : 'new creator';
  return `${Math.round((r.up / n) * 100)}% fair · ${n} reviews`;
}

/**
 * The one hard line in an open market: nothing that pays out on someone being killed,
 * dying or getting hurt. Those markets create an incentive to make it happen.
 */
const HARM = /\b(die|dies|died|dying|death|dead|kill|kills|killed|killing|murder\w*|assassinat\w*|suicide|overdose|shoot|shooting|stab|stabbed|kidnap\w*|bomb\w*|attack(ed)? on)\b/i;

export function harmCheck(text: string): string | null {
  return HARM.test(text) ? 'Hunch does not list markets on anyone dying, being killed or getting hurt. Anything else goes.' : null;
}

export function outcomeLabel(o: Outcome | null | undefined): string {
  return o === 'yes' ? 'YES' : o === 'no' ? 'NO' : o === 'void' ? 'VOID' : '';
}
