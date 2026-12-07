// Outcome-token bonding curves.
//
// Every market mints two tokens, one per outcome (e.g. $RAIN-YES and $RAIN-NO).
// Each token has its own linear bonding curve: price = BASE + SLOPE * supply.
// Buying mints tokens up the curve and the SOL goes into that curve's reserve;
// selling burns tokens back down the curve and pays out of the reserve.
// Both reserves together are the market's pot. When the market closes the tokens
// freeze; once resolved, holders of the winning token claim the whole pot pro rata.
// The engine is pure and shared by the server (authoritative) and the client (quotes).

export type Side = 'yes' | 'no';

export const CURVE = { base: 0.01, slope: 0.0001 };
/** Fee on every buy and sell, paid to the market creator. */
export const TRADE_FEE = 0.01;
/** SOL the creator puts up to launch; returned at graduation, otherwise added to the prize. */
export const CREATE_BOND = 0.5;
/** Pot size at which a market graduates. */
export const GRADUATE_POT = { public: 60, bubble: 12 } as const;
/** Virtual SOL per side when computing crowd odds, so the first tiny bet does not read as 100%. */
const VIRTUAL_ODDS = 5;
const MIN_AMOUNT = 0.001;

export interface Curves {
  yesSupply: number;
  noSupply: number;
  bonus: number; // extra SOL in the pot (forfeited bond)
}

export const supplyOf = (c: Curves, side: Side) => (side === 'yes' ? c.yesSupply : c.noSupply);
const withSupply = (c: Curves, side: Side, s: number): Curves => (side === 'yes' ? { ...c, yesSupply: s } : { ...c, noSupply: s });

/** Spot price of one token at a given supply. */
export function priceAt(supply: number): number {
  return CURVE.base + CURVE.slope * supply;
}

/** SOL locked in a curve at a given supply (area under the price line). */
export function reserveAt(supply: number): number {
  return CURVE.base * supply + (CURVE.slope * supply * supply) / 2;
}

export function tokenPrice(c: Curves, side: Side): number {
  return priceAt(supplyOf(c, side));
}

export function reserveOf(c: Curves, side: Side): number {
  return reserveAt(supplyOf(c, side));
}

export function pot(c: Curves): number {
  return reserveAt(c.yesSupply) + reserveAt(c.noSupply) + c.bonus;
}

/** Market cap of an outcome token at spot price. */
export function marketCap(c: Curves, side: Side): number {
  const s = supplyOf(c, side);
  return s * priceAt(s);
}

/** Crowd odds of YES: the share of the money sitting behind YES (damped while the pot is small). */
export function chance(c: Curves): number {
  const y = reserveAt(c.yesSupply) + VIRTUAL_ODDS;
  const n = reserveAt(c.noSupply) + VIRTUAL_ODDS;
  return y / (y + n);
}

export function chanceOf(c: Curves, side: Side): number {
  const y = chance(c);
  return side === 'yes' ? y : 1 - y;
}

/** What one token of `side` would claim if `side` won right now. */
export function claimPerToken(c: Curves, side: Side): number {
  const s = supplyOf(c, side);
  return s > 1e-9 ? pot(c) / s : 0;
}

export interface BuyQuote {
  side: Side;
  amount: number; // SOL in, fee included
  fee: number;
  tokens: number; // minted to the buyer
  avgPrice: number; // SOL per token, fee included
  priceBefore: number;
  priceAfter: number;
  chanceBefore: number; // odds of `side`
  chanceAfter: number;
  claimIfWin: number; // SOL these tokens would claim if `side` won with the pot as it would stand
  multiplier: number; // claimIfWin / amount
  curves: Curves; // after the trade
}

export function quoteBuy(c: Curves, side: Side, amount: number): BuyQuote | null {
  if (!Number.isFinite(amount) || amount < MIN_AMOUNT) return null;
  const fee = amount * TRADE_FEE;
  const net = amount - fee;
  const s = supplyOf(c, side);
  const b = priceAt(s);
  // solve slope/2·t² + b·t = net for t (stable form of the quadratic root)
  const tokens = (2 * net) / (b + Math.sqrt(b * b + 2 * CURVE.slope * net));
  if (!Number.isFinite(tokens) || tokens <= 0) return null;
  const curves = withSupply(c, side, s + tokens);
  const claimIfWin = tokens * claimPerToken(curves, side);
  return {
    side,
    amount,
    fee,
    tokens,
    avgPrice: amount / tokens,
    priceBefore: b,
    priceAfter: priceAt(s + tokens),
    chanceBefore: chanceOf(c, side),
    chanceAfter: chanceOf(curves, side),
    claimIfWin,
    multiplier: claimIfWin / amount,
    curves,
  };
}

export interface SellQuote {
  side: Side;
  tokens: number;
  gross: number;
  fee: number;
  proceeds: number; // SOL out after fee
  avgPrice: number;
  priceBefore: number;
  priceAfter: number;
  curves: Curves;
}

export function quoteSell(c: Curves, side: Side, tokens: number): SellQuote | null {
  const s = supplyOf(c, side);
  if (!Number.isFinite(tokens) || tokens <= 0 || tokens > s + 1e-9) return null;
  const t = Math.min(tokens, s);
  const gross = reserveAt(s) - reserveAt(s - t);
  if (!Number.isFinite(gross) || gross <= 0) return null;
  const fee = gross * TRADE_FEE;
  return {
    side,
    tokens: t,
    gross,
    fee,
    proceeds: gross - fee,
    avgPrice: (gross - fee) / t,
    priceBefore: priceAt(s),
    priceAfter: priceAt(s - t),
    curves: withSupply(c, side, s - t),
  };
}

/**
 * Per-token payout once a market resolves. Winners split the pot.
 * If nobody holds the winning token, the pot is refunded to the other side pro rata.
 */
export function settle(c: Curves, outcome: Side | 'void'): { payout: Record<Side, number>; refund: boolean } {
  const p = pot(c);
  if (outcome === 'void') {
    // VOID: each side gets its own reserve back, plus a share of any bonus, pro rata
    const ry = reserveAt(c.yesSupply);
    const rn = reserveAt(c.noSupply);
    const total = ry + rn;
    const share = (r: number) => (total > 0 ? r + (c.bonus * r) / total : 0);
    return {
      payout: {
        yes: c.yesSupply > 1e-9 ? share(ry) / c.yesSupply : 0,
        no: c.noSupply > 1e-9 ? share(rn) / c.noSupply : 0,
      },
      refund: true,
    };
  }
  const win = supplyOf(c, outcome);
  const loseSide: Side = outcome === 'yes' ? 'no' : 'yes';
  const lose = supplyOf(c, loseSide);
  if (win > 1e-9) return { payout: { [outcome]: p / win, [loseSide]: 0 } as Record<Side, number>, refund: false };
  if (lose > 1e-9) return { payout: { [outcome]: 0, [loseSide]: p / lose } as Record<Side, number>, refund: true };
  return { payout: { yes: 0, no: 0 }, refund: false };
}

/** Short ticker from a question, e.g. "Will it rain in Cape Town?" → "RAIN". */
export function suggestTicker(question: string): string {
  const stop = new Set(['WILL', 'THE', 'A', 'AN', 'BE', 'IN', 'ON', 'BY', 'OF', 'TO', 'AT', 'IT', 'THIS', 'NEXT', 'BEFORE', 'AFTER', 'DID', 'DOES', 'IS', 'ARE', 'FOR', 'AND', 'OR', 'GET', 'HIT', 'MAKE', 'ITS', 'WITH', 'ANY', 'NEW', 'MORE', 'THAN', 'OVER', 'UNDER', 'ABOVE', 'WEEK', 'TODAY', 'TONIGHT', 'END', 'FIRST']);
  const words = question.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !stop.has(w));
  const pick = words.find((w) => /\d/.test(w) && /[A-Z]/.test(w)) ?? words.sort((a, b) => b.length - a.length)[0] ?? 'HUNCH';
  return cleanTicker(pick);
}

export function cleanTicker(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}
