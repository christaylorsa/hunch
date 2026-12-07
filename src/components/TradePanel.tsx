import { useMemo, useRef, useState } from 'react';
import type { Market, Side } from '../../shared/types.ts';
import { quoteBuy, quoteSell, tokenPrice, TRADE_FEE } from '../../shared/curve.ts';
import { useStore, toast, closeModal, now as serverNow } from '../lib/store.ts';
import { request } from '../lib/socket.ts';
import { sol } from '../lib/format.ts';
import { tokenName, isLive } from '../lib/market.ts';
import { burst, originOf, sfx } from '../lib/fx.ts';

const QUICK = [0.5, 1, 5, 10];
const tok = (n: number) => (n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(n >= 100 ? 1 : 2));
const px = (v: number) => `◎${v >= 1 ? v.toFixed(3) : v.toFixed(4)}`;

export function TradePanel({ market, initialSide = 'yes', initialAmount, tail = false, compact = false, onDone }: { market: Market; initialSide?: Side; initialAmount?: number; tail?: boolean; compact?: boolean; onDone?: () => void }) {
  const me = useStore((s) => s.me);
  const position = useStore((s) => s.positions[market.id]);
  const [side, setSide] = useState<Side>(initialSide);
  const [mode, setMode] = useState<'buy' | 'sell'>('buy');
  const [raw, setRaw] = useState(initialAmount ? String(initialAmount) : '1');
  const [busy, setBusy] = useState(false);
  const cta = useRef<HTMLButtonElement>(null);
  const balance = me?.balance ?? 0;
  const held = position ? position[side] : 0;
  const amount = Number(raw);
  const valid = Number.isFinite(amount) && amount > 0;
  const name = tokenName(market, side);

  const buyQ = useMemo(() => (mode === 'buy' && valid ? quoteBuy(market, side, amount) : null), [market, side, amount, mode, valid]);
  const sellQ = useMemo(() => (mode === 'sell' && valid && amount <= held + 1e-9 ? quoteSell(market, side, held - amount < 0.01 ? held : Math.min(amount, held)) : null), [market, side, amount, mode, valid, held]);

  let error = '';
  if (mode === 'buy' && valid && amount > balance + 1e-9) error = 'Not enough SOL. Grab your daily drop for more.';
  if (mode === 'buy' && valid && amount < 0.01) error = 'Minimum buy is ◎0.01';
  if (mode === 'sell' && valid && amount > held + 1e-9) error = `You hold ${tok(held)} ${name}`;
  const impact = buyQ ? buyQ.priceAfter / buyQ.priceBefore - 1 : 0;

  const submit = async () => {
    if (busy || error || !valid) return;
    setBusy(true);
    try {
      if (mode === 'buy') {
        if (!buyQ) throw new Error('Could not price that buy');
        await request({ t: 'trade:buy', marketId: market.id, side, amount, expectedTokens: buyQ.tokens, maxSlippage: 0.05, tail });
        sfx('bet');
        burst(side, originOf(cta.current));
        toast({ kind: 'success', title: `${side === 'yes' ? '🟢' : '🩷'} Bought ${tok(buyQ.tokens)} ${name}`, body: `${sol(amount)} in · claims about ${sol(buyQ.claimIfWin)} if ${side.toUpperCase()} wins` });
      } else {
        if (!sellQ) throw new Error('Could not price that sale');
        // the amount box shows 2 decimals; when that is (almost) everything, sell it all so no dust is left behind
        const tokens = held - amount < 0.01 ? held : Math.min(amount, held);
        await request({ t: 'trade:sell', marketId: market.id, side, tokens, minProceeds: sellQ.proceeds * 0.95 });
        sfx('pop');
        toast({ kind: 'success', title: `💸 Sold for ${sol(sellQ.proceeds)}`, body: `${tok(Math.min(amount, held))} ${name} burned back into the curve` });
        setRaw('');
      }
      onDone?.();
    } catch (e) {
      toast({ kind: 'error', title: 'Trade did not go through', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const quick = mode === 'buy' ? QUICK : [0.25, 0.5, 0.75, 1].map((f) => Math.floor(held * f * 100) / 100);

  return (
    <div className="trade">
      <div className="seg" role="tablist" aria-label="Pick a token">
        <button className={`yes${side === 'yes' ? ' on' : ''}`} onClick={() => setSide('yes')} role="tab" aria-selected={side === 'yes'}>
          YES <small>{px(tokenPrice(market, 'yes'))}</small>
        </button>
        <button className={`no${side === 'no' ? ' on' : ''}`} onClick={() => setSide('no')} role="tab" aria-selected={side === 'no'}>
          NO <small>{px(tokenPrice(market, 'no'))}</small>
        </button>
      </div>

      {!compact && (position?.yes || position?.no) ? (
        <div className="mode">
          <button className={mode === 'buy' ? 'on' : ''} onClick={() => { setMode('buy'); setRaw('1'); }}>
            BUY
          </button>
          <button className={mode === 'sell' ? 'on' : ''} onClick={() => { setMode('sell'); setRaw(held ? String(Math.floor(held * 100) / 100) : ''); }}>
            SELL
          </button>
        </div>
      ) : null}

      <div className="amount">
        <span className="pre">{mode === 'buy' ? '◎' : '#'}</span>
        <input
          inputMode="decimal"
          value={raw}
          onChange={(e) => setRaw(e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1'))}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          aria-label={mode === 'buy' ? 'Amount in SOL' : `${name} to sell`}
          placeholder="0"
        />
        <span className="bal">
          {mode === 'buy' ? 'balance' : 'you hold'}
          <br />
          {mode === 'buy' ? sol(balance) : tok(held)}
        </span>
      </div>

      <div className="quick">
        {quick.map((q, i) => (
          <button key={i} onClick={() => { sfx('tick'); setRaw(String(mode === 'buy' ? Math.round(((Number(raw) || 0) + q) * 100) / 100 : q)); }}>
            {mode === 'buy' ? `+${q}` : `${[25, 50, 75, 100][i]}%`}
          </button>
        ))}
        {mode === 'buy' ? <button onClick={() => setRaw(String(Math.floor(balance * 100) / 100))}>MAX</button> : <button onClick={() => setRaw('')}>CLR</button>}
      </div>

      {buyQ && (
        <div className="quote">
          <div className="row">
            <span>You get</span>
            <b>
              {tok(buyQ.tokens)} {name}
            </b>
          </div>
          <div className="win">
            <span className="mute">If {side.toUpperCase()} wins</span>
            <span>
              <span className={`v ${side}-t`}>{sol(buyQ.claimIfWin)}</span>
              <span className="x" style={{ background: side === 'yes' ? 'var(--yes)' : 'var(--no)' }}>
                {buyQ.multiplier.toFixed(2)}x
              </span>
            </span>
          </div>
          {buyQ.multiplier < 1 && <span className="fine-l warn-l">Under 1x: lots of money is already on {side.toUpperCase()}, so holding to the end would not pay. You can still profit by selling if the price rises.</span>}
          <span className="fine-l">
            avg {px(buyQ.avgPrice)} · price moves to {px(buyQ.priceAfter)} · {TRADE_FEE * 100}% fee. Winners split the pot, so this can change as others trade.
          </span>
        </div>
      )}
      {sellQ && (
        <div className="quote">
          <div className="win" style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }}>
            <span className="mute">You get</span>
            <span className="v gold-t">{sol(sellQ.proceeds)}</span>
          </div>
          <span className="fine-l">
            avg {px(sellQ.avgPrice)} · price moves to {px(sellQ.priceAfter)} · {TRADE_FEE * 100}% fee
          </span>
        </div>
      )}
      {impact > 0.25 && !error && <div className="warn">Big buy: pushes the {name} price up {Math.round(impact * 100)}%.</div>}
      {error && <div className="warn">{error}</div>}

      <button ref={cta} className={`btn btn-lg btn-block ${mode === 'sell' ? 'btn-gold' : side === 'yes' ? 'btn-yes' : 'btn-no'}`} disabled={busy || !!error || !valid || !(buyQ || sellQ)} onClick={submit}>
        {busy ? 'Sending…' : mode === 'buy' ? `${tail ? 'TAIL' : 'BUY'} ${side.toUpperCase()} ${valid ? sol(amount) : ''}` : `SELL FOR ${sellQ ? sol(sellQ.proceeds) : ''}`}
      </button>

    </div>
  );
}

export function BetModalBody({ marketId, side, amount, tail }: { marketId: string; side: Side; amount?: number; tail?: boolean }) {
  const market = useStore((s) => s.markets[marketId]);
  if (!market) return <p className="mute">That market is not available.</p>;
  return (
    <>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 18, paddingRight: 44 }}>
        <span className="sticker" style={{ ['--s' as string]: '48px', background: market.color }}>
          {market.emoji}
        </span>
        <h2 className="modal-title" style={{ fontSize: 18, lineHeight: 1.2 }}>
          {market.question}
        </h2>
      </div>
      {isLive(market, serverNow()) ? <TradePanel market={market} initialSide={side} initialAmount={amount} tail={tail} compact onDone={closeModal} /> : <p className="mute">❄️ Tokens are frozen. Trading has closed on this market.</p>}
    </>
  );
}
