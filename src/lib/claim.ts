// Claiming prizes, one market or everything at once, ending on the win screen.
import { useStore, setWin, toast } from './store.ts';
import { request } from './socket.ts';

function basisOf(marketId: string): number {
  const p = useStore.getState().positions[marketId];
  return p ? Math.max(0, p.spent - p.received) : 0; // what is still at stake after any sells
}

async function claimOne(marketId: string) {
  const s = useStore.getState();
  const m = s.markets[marketId];
  const basis = basisOf(marketId);
  const r = await request<{ amount: number }>({ t: 'claim', marketId });
  return { amount: r.amount, basis, refund: !!m && (m.outcome === 'void' || m.refund), market: { question: m?.question ?? '', emoji: m?.emoji ?? '🏆', color: m?.color ?? '#FFD23F' } };
}

export async function claimPrize(marketId: string): Promise<number> {
  const c = await claimOne(marketId);
  setWin({ amount: c.amount, mult: c.basis > 0 ? c.amount / c.basis : 1, refund: c.refund, markets: [c.market] });
  return c.amount;
}

/** Claims every settled prize, then shows one win screen with the total. */
export async function claimAll(): Promise<number> {
  const ids = Object.values(useStore.getState().positions)
    .filter((p) => p.settled && !p.claimed && p.prize > 0)
    .map((p) => p.marketId);
  let amount = 0;
  let basis = 0;
  let allRefunds = true;
  const markets: { question: string; emoji: string; color: string }[] = [];
  for (const id of ids) {
    try {
      const c = await claimOne(id);
      amount += c.amount;
      basis += c.basis;
      allRefunds &&= c.refund;
      markets.push(c.market);
    } catch (e) {
      toast({ kind: 'error', title: 'Could not claim one prize', body: (e as Error).message });
    }
  }
  if (markets.length) setWin({ amount, mult: basis > 0 ? amount / basis : 1, refund: allRefunds, markets });
  return amount;
}
