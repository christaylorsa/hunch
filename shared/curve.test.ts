import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quoteBuy, quoteSell, reserveAt, priceAt, pot, chance, settle, claimPerToken, suggestTicker, TRADE_FEE, type Curves } from './curve.ts';

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const empty = (): Curves => ({ yesSupply: 0, noSupply: 0, bonus: 0 });

test('buy puts exactly the net SOL into the curve and price rises', () => {
  const q = quoteBuy(empty(), 'yes', 10)!;
  close(reserveAt(q.curves.yesSupply), 10 * (1 - TRADE_FEE));
  assert.ok(q.priceAfter > q.priceBefore);
  close(q.priceAfter, priceAt(q.tokens));
});

test('early buyers get more tokens per SOL', () => {
  const a = quoteBuy(empty(), 'yes', 5)!;
  const b = quoteBuy(a.curves, 'yes', 5)!;
  assert.ok(b.tokens < a.tokens);
});

test('buy then sell everything returns net minus the sell fee, curve back to start', () => {
  const b = quoteBuy(empty(), 'no', 20)!;
  const s = quoteSell(b.curves, 'no', b.tokens)!;
  close(s.gross, 20 * (1 - TRADE_FEE));
  close(s.proceeds, 20 * (1 - TRADE_FEE) * (1 - TRADE_FEE));
  close(s.curves.noSupply, 0);
});

test('cannot sell more than supply', () => {
  const b = quoteBuy(empty(), 'yes', 1)!;
  assert.equal(quoteSell(b.curves, 'yes', b.tokens + 1), null);
});

test('chance follows the money and starts at 50%', () => {
  close(chance(empty()), 0.5);
  const y = quoteBuy(empty(), 'yes', 30)!;
  assert.ok(chance(y.curves) > 0.5);
  const n = quoteBuy(y.curves, 'no', 60)!;
  assert.ok(chance(n.curves) < 0.5);
});

test('winners split the whole pot; total payout equals the pot', () => {
  let c = empty();
  c = quoteBuy(c, 'yes', 10)!.curves;
  c = quoteBuy(c, 'no', 25)!.curves;
  c = { ...c, bonus: 0.5 };
  const { payout, refund } = settle(c, 'yes');
  assert.equal(refund, false);
  close(payout.yes * c.yesSupply, pot(c));
  assert.equal(payout.no, 0);
  close(claimPerToken(c, 'yes'), payout.yes);
});

test('nobody on the winning side means the other side is refunded', () => {
  const c = quoteBuy(empty(), 'no', 10)!.curves;
  const { payout, refund } = settle(c, 'yes');
  assert.equal(refund, true);
  close(payout.no * c.noSupply, pot(c));
});

test('VOID refunds each side its own reserve plus a share of the bonus', () => {
  let c = empty();
  c = quoteBuy(c, 'yes', 10)!.curves;
  c = quoteBuy(c, 'no', 30)!.curves;
  c = { ...c, bonus: 4 };
  const { payout } = settle(c, 'void');
  const ry = reserveAt(c.yesSupply);
  const rn = reserveAt(c.noSupply);
  close(payout.yes * c.yesSupply, ry + (4 * ry) / (ry + rn));
  close(payout.yes * c.yesSupply + payout.no * c.noSupply, pot(c));
});

test('tickers', () => {
  assert.equal(suggestTicker('Will it rain in Cape Town this weekend?'), 'WEEKEND');
  assert.ok(/^[A-Z0-9]{2,8}$/.test(suggestTicker('Will SOL flip $300?')));
  assert.equal(suggestTicker('???'), 'HUNCH');
});
