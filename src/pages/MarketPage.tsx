import { useEffect, useMemo, useState } from 'react';
import type { Market, Outcome, Holder, Position, Side, Verdict } from '../../shared/types.ts';
import { tokenPrice, marketCap, claimPerToken, pot, supplyOf } from '../../shared/curve.ts';
import { outcomeLabel, repLabel, repTier, REVIEW_MIN_STAKE } from '../../shared/rules.ts';
import { useStore, toast } from '../lib/store.ts';
import { request } from '../lib/socket.ts';
import { ago, compact, pct, sol, timeLeft } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { isLive, tokenName, displayChance } from '../lib/market.ts';
import { claimPrize } from '../lib/claim.ts';
import { Avatar, BotTag, ConfirmButton, OddsBar, Pop, Sticker, useNow } from '../components/ui.tsx';
import { ProbChart, RANGES, series } from '../components/Charts.tsx';
import { TradePanel } from '../components/TradePanel.tsx';
import { StatusTag, GradBar, RepMark } from '../components/MarketCard.tsx';
import { Chat } from '../components/Chat.tsx';

const px = (v: number) => `◎${v >= 1 ? v.toFixed(3) : v.toFixed(4)}`;
const tok = (n: number) => (n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(n >= 100 ? 1 : 2));
const OUTCOMES: Outcome[] = ['yes', 'no', 'void'];
const btnFor = (o: Outcome) => (o === 'yes' ? 'btn-yes' : o === 'no' ? 'btn-no' : 'btn-cream');

function act(promise: Promise<unknown>, ok: string, body = '') {
  return promise.then(
    () => toast({ kind: 'success', title: ok, body }),
    (e: Error) => toast({ kind: 'error', title: 'That did not work', body: e.message }),
  );
}

// ---------------- right column: the call, the result, the review ----------------

function CreatorCall({ m, now, position }: { m: Market; now: number; position?: Position }) {
  const [busy, setBusy] = useState(false);
  const closed = !isLive(m, now);
  const holds = !!position && (position.yes > 1e-9 || position.no > 1e-9);
  const call = async (o: Outcome) => {
    setBusy(true);
    await act(request({ t: 'market:resolve', marketId: m.id, outcome: o }), `Called ${outcomeLabel(o)}`, o === 'void' ? 'Everyone can claim their money back' : 'Winners can claim now');
    setBusy(false);
  };
  return (
    <section className="panel call-box">
      <h2 className="panel-title">👑 Your call</h2>
      <p className="mute small" style={{ margin: 0 }}>
        {closed
          ? `Trading is frozen. Call it within ${timeLeft(m.resolveBy - now)} or it voids and you lose your bond.`
          : holds
            ? `You hold tokens here, so you can call it once trading closes in ${timeLeft(m.endsAt - now)}. That stops anyone calling early to beat a big bet.`
            : 'Know the answer already? Calling it now ends trading.'}{' '}
        {!holds || closed ? 'Pick VOID if neither happened. Your call is final and traders will rate it.' : ''}
      </p>
      {(!holds || closed) && <div className="three">
        {OUTCOMES.map((o) => (
          <ConfirmButton key={o} className={`btn btn-sm ${btnFor(o)}`} disabled={busy} confirmLabel="Final? Tap again" onConfirm={() => call(o)}>
            {outcomeLabel(o)}
          </ConfirmButton>
        ))}
      </div>}
    </section>
  );
}

function Result({ m, position }: { m: Market; position?: Position }) {
  const me = useStore((s) => s.me);
  const creatorIsDemo = useStore((s) => !!s.users[m.creatorId]?.isBot);
  const [busy, setBusy] = useState(false);
  const prize = position?.prize ?? 0;
  const traded = !!position && position.spent > 0;
  const canReview = traded && me?.id !== m.creatorId && position.spent >= REVIEW_MIN_STAKE - 1e-9;

  const claim = async () => {
    setBusy(true);
    try {
      await claimPrize(m.id);
    } catch (e) {
      toast({ kind: 'error', title: 'Could not claim', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const review = (v: Verdict) => act(request({ t: 'market:review', marketId: m.id, verdict: v }), 'Thanks for the review', 'It counts toward the creator’s reputation');

  return (
    <section className="panel result-box">
      <div className={`final ${m.outcome}`}>
        <b>{m.outcome === 'void' ? 'VOID' : `${outcomeLabel(m.outcome)} won`}</b>
        <small>{m.outcome === 'void' ? 'Neither happened. Everyone gets their money back.' : m.refund ? 'Nobody held the winner, so the other side gets refunded.' : m.resolution}</small>
      </div>
      {position?.settled && prize > 0 && !position.claimed && (
        <button className="btn btn-gold btn-lg btn-block claim-btn sheen" disabled={busy} onClick={claim}>
          {busy ? 'Claiming…' : `🏆 CLAIM ${sol(prize)}`}
        </button>
      )}
      {position?.settled && prize > 0 && position.claimed && <div className="claimed">✓ You claimed {sol(prize)}</div>}
      {position?.settled && prize <= 0 && traded && <div className="claimed lost">Your tokens did not win this one.</div>}
      {canReview && (
        <div className="review">
          <span>Was this a fair call?</span>
          <div>
            <button className={`chip${position?.review === 'up' ? ' on' : ''}`} onClick={() => review('up')}>
              👍 Fair
            </button>
            <button className={`chip${position?.review === 'down' ? ' on' : ''}`} onClick={() => review('down')}>
              👎 Unfair
            </button>
          </div>
        </div>
      )}
      {traded && !canReview && me?.id !== m.creatorId && <span className="dim small">Reviews are open to anyone who put {sol(REVIEW_MIN_STAKE)}+ into this market.</span>}
      <span className="dim small">{m.reviews.up + m.reviews.down > 0 ? `${m.reviews.up} fair · ${m.reviews.down} unfair` : 'No reviews yet'}</span>
      {creatorIsDemo && <span className="dim small">Demo market: results on real-world events are simulated in play mode.</span>}
    </section>
  );
}

// ---------------- tabs ----------------

function Holders({ m }: { m: Market }) {
  const users = useStore((s) => s.users);
  const me = useStore((s) => s.me);
  const [data, setData] = useState<{ yes: Holder[]; no: Holder[] } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      request<{ yes: Holder[]; no: Holder[] }>({ t: 'market:holders', marketId: m.id })
        .then((d) => alive && setData(d))
        .catch(() => {});
    load();
    const id = setInterval(load, 8000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [m.id]);
  if (!data) return <p className="mute">Loading holders…</p>;
  return (
    <div className="holders-grid">
      {(['yes', 'no'] as Side[]).map((side) => {
        const supply = supplyOf(m, side);
        return (
          <div key={side}>
            <div className={`eyebrow ${side}-t`} style={{ marginBottom: 8 }}>
              {tokenName(m, side)} · mcap ◎{compact(marketCap(m, side))}
            </div>
            {data[side].length === 0 && <p className="dim small">No holders yet.</p>}
            {data[side].map((h) => {
              const u = users[h.userId];
              return (
                <div key={h.userId} className="act-row">
                  <Avatar user={u} size={24} />
                  <span className="who">{h.userId === me?.id ? 'You' : u?.handle}</span>
                  {h.userId === m.creatorId && <span className="tag tag-gold">creator</span>}
                  <span className="amt">{supply > 0 ? pct(h.tokens / supply) : '0%'}</span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function About({ m }: { m: Market }) {
  const users = useStore((s) => s.users);
  const creator = users[m.creatorId];
  const ch = m.creatorHolds;
  return (
    <div className="about">
      {m.details && <p className="details-text">{m.details}</p>}
      <div className="about-grid">
        <span>Creator</span>
        <b>
          @{creator?.handle} · {creator ? repLabel(creator.rep) : ''}
        </b>
        <span>Creator holds</span>
        <b>{ch.yes || ch.no ? [ch.yes ? `${tok(ch.yes)} YES` : '', ch.no ? `${tok(ch.no)} NO` : ''].filter(Boolean).join(' · ') : 'nothing'}</b>
        <span>Closes</span>
        <b>{new Date(m.endsAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</b>
        <span>Volume</span>
        <b>◎{compact(m.volume)}</b>
      </div>
      <GradBar market={m} />
      <p className="details-text">
        Two tokens, {tokenName(m, 'yes')} and {tokenName(m, 'no')}, each on a bonding curve: buying pushes the price up, selling brings it down. Trade until it closes, then the tokens freeze. The creator calls the result and holders of the winning token split the pot. If neither happens, it is VOID and everyone gets their money back.
      </p>
    </div>
  );
}

// ---------------- page ----------------

export function MarketPage({ id }: { id: string }) {
  const market = useStore((s) => s.markets[id]);
  const me = useStore((s) => s.me);
  const users = useStore((s) => s.users);
  const position = useStore((s) => s.positions[id]);
  const tapeRaw = useStore((s) => s.tapes[id]);
  const trades = useStore((s) => s.trades);
  const bubble = useStore((s) => (market?.bubbleId ? s.bubbles[market.bubbleId] : undefined));
  const now = useNow(1000);
  const [range, setRange] = useState('all');
  const [view, setView] = useState<1 | 2 | 3>(1);
  const [tab, setTab] = useState<'trades' | 'holders' | 'about'>('trades');

  const tape = useMemo(() => (tapeRaw ?? trades.filter((t) => t.marketId === id)).slice(-60).reverse(), [tapeRaw, trades, id]);
  const hist = useMemo(() => (market ? series(market.history, view) : []), [market, view]);

  if (!market) {
    return (
      <div className="empty">
        <span className="big">🫥</span>
        <p>This market does not exist or is private to a bubble you are not in.</p>
        <button className="btn btn-cream" onClick={() => go('/')}>
          Back to the floor
        </button>
      </div>
    );
  }

  const creator = users[market.creatorId];
  const p = displayChance(market);
  const live = isLive(market, now);
  const isCreator = me?.id === market.creatorId;
  const r = RANGES.find((x) => x.id === range) ?? RANGES[4];
  const end = market.status === 'open' ? undefined : market.resolvedAt ?? Math.min(now, market.endsAt);
  const curV = view === 1 ? p : tokenPrice(market, view === 2 ? 'yes' : 'no');
  const lowRep = creator && repTier(creator.rep) === 'low';

  const share = async () => {
    const url = location.href;
    try {
      await navigator.clipboard.writeText(url);
      toast({ kind: 'success', title: 'Link copied', body: market.visibility === 'bubble' ? 'Only members of the bubble can open it.' : 'Send it to your friends.' });
    } catch {
      toast({ kind: 'info', title: 'Copy this link', body: url });
    }
  };

  return (
    <div>
      <button className="back" onClick={() => (bubble ? go(`/b/${bubble.id}`) : history.length > 1 ? history.back() : go('/'))}>
        ← {bubble ? bubble.name : 'Back'}
      </button>
      {(market.flagged || lowRep) && (
        <div className="warn" style={{ marginBottom: 14 }}>
          {market.flagged ? '🚩 Several people reported this market, so it is hidden from the public feed.' : '⚠️ Traders often rate this creator’s calls as unfair.'} Trade carefully.
        </div>
      )}
      <header className="mk-head">
        <Sticker emoji={market.emoji} color={market.color} size={68} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1>{market.question}</h1>
          <div className="mk-stats">
            <span className="creator-link" onClick={() => go(`/u/${market.creatorId}`)}>
              <Avatar user={creator} size={22} /> @{creator?.handle} <BotTag user={creator} />
              <RepMark user={creator} />
              <span className="dim">{creator ? repLabel(creator.rep) : ''}</span>
            </span>
            <StatusTag market={market} now={now} />
            {bubble && <span className="tag tag-bubble">🫧 {bubble.name}</span>}
            <span>
              <b>◎{compact(pot(market))}</b> pot
            </span>
            <span className="head-acts">
              <button className="icon-btn sm" onClick={share} aria-label="Copy link" title="Copy link">
                🔗
              </button>
              {!isCreator && (
                <ConfirmButton className="icon-btn sm" confirmLabel="Report?" onConfirm={() => act(request({ t: 'market:report', marketId: market.id }), 'Reported', 'Three reports hide a market from the feed')}>
                  🚩
                </ConfirmButton>
              )}
            </span>
          </div>
        </div>
      </header>

      <div className="mk-grid">
        <div style={{ minWidth: 0 }}>
          <section className="panel">
            <div className="chart-head">
              <div>
                <div className="seg-mini" role="tablist">
                  <button className={view === 1 ? 'on' : ''} onClick={() => setView(1)}>
                    Odds
                  </button>
                  <button className={view === 2 ? 'on yes' : ''} onClick={() => setView(2)}>
                    {tokenName(market, 'yes')} <span className="dim">{px(tokenPrice(market, 'yes'))}</span>
                  </button>
                  <button className={view === 3 ? 'on no' : ''} onClick={() => setView(3)}>
                    {tokenName(market, 'no')} <span className="dim">{px(tokenPrice(market, 'no'))}</span>
                  </button>
                </div>
                <Pop value={Math.round(curV * 10000)} className={`now ${view === 1 ? (p >= 0.5 ? 'yes-t' : 'no-t') : view === 2 ? 'yes-t' : 'no-t'}`}>
                  {view === 1 ? (market.status === 'resolved' ? outcomeLabel(market.outcome) : `${pct(p)} YES`) : px(curV)}
                </Pop>
              </div>
              <div className="ranges">
                {RANGES.map((x) => (
                  <button key={x.id} className={range === x.id ? 'on' : ''} onClick={() => setRange(x.id)}>
                    {x.label}
                  </button>
                ))}
              </div>
            </div>
            <ProbChart history={hist} now={now} range={r.ms} createdAt={market.createdAt} end={end} mode={view === 1 ? 'chance' : 'price'} color={view === 2 ? '#C8F135' : view === 3 ? '#FF4F8B' : undefined} />
            <div style={{ marginTop: 14 }}>
              <OddsBar market={market} thick />
            </div>
          </section>

          <section className="panel">
            <div className="tabs">
              <button className={tab === 'trades' ? 'on' : ''} onClick={() => setTab('trades')}>
                Trades
              </button>
              <button className={tab === 'holders' ? 'on' : ''} onClick={() => setTab('holders')}>
                Holders ({market.holders.yes + market.holders.no})
              </button>
              <button className={tab === 'about' ? 'on' : ''} onClick={() => setTab('about')}>
                About
              </button>
            </div>
            {tab === 'trades' && (
              <div className="activity">
                {tape.length === 0 && <p className="mute" style={{ margin: 0 }}>No trades yet. It is cheapest at the bottom of the curve.</p>}
                {tape.map((t, i) => {
                  const u = users[t.userId];
                  return (
                    <div key={t.id} className={`act-row${i === 0 && now - t.t < 3000 ? ' new' : ''}`}>
                      <Avatar user={u} size={26} />
                      <span className="who">{u?.id === me?.id ? 'You' : u?.handle}</span>
                      <span className="mute">{t.action === 'buy' ? 'bought' : 'sold'}</span>
                      <span className={`tag tag-${t.side}`}>{t.side}</span>
                      <span className="amt">{sol(t.amount)}</span>
                      <span className="t">{ago(t.t, now)}</span>
                    </div>
                  );
                })}
              </div>
            )}
            {tab === 'holders' && <Holders m={market} />}
            {tab === 'about' && <About m={market} />}
          </section>
        </div>

        <aside style={{ minWidth: 0 }}>
          {market.status === 'resolved' ? (
            <Result m={market} position={position} />
          ) : (
            <>
              {live && (
                <section className="panel">
                  <TradePanel key={market.id} market={market} />
                </section>
              )}
              {isCreator ? (
                <CreatorCall m={market} now={now} position={position} />
              ) : (
                !live && (
                  <section className="panel">
                    <p className="mute small" style={{ margin: 0 }}>
                      ❄️ Tokens frozen. Waiting for @{creator?.handle} to call it. If they do not within {timeLeft(market.resolveBy - now)}, it voids and everyone gets their money back.
                    </p>
                  </section>
                )
              )}
              {position && (position.yes > 1e-9 || position.no > 1e-9) && (
                <section className="panel bags">
                  {(['yes', 'no'] as Side[]).map((side) =>
                    position[side] > 1e-9 ? (
                      <div key={side} className="pos-line">
                        <span className={`tag tag-${side}`}>{side}</span>
                        <span className="mono">{tok(position[side])} tokens</span>
                        <span className="v">wins ≈ {sol(position[side] * claimPerToken(market, side))}</span>
                      </div>
                    ) : null,
                  )}
                </section>
              )}
            </>
          )}

          <section className="panel" style={{ padding: 0, overflow: 'hidden', height: 440, display: 'flex', flexDirection: 'column' }}>
            <Chat room={`m:${market.id}`} title="Live chat" sub={<span className="online">{market.watching} here</span>} />
          </section>
        </aside>
      </div>
    </div>
  );
}
