import { useMemo, useState } from 'react';
import type { Category, Market } from '../../shared/types.ts';
import { CATEGORIES } from '../../shared/types.ts';
import { chance, pot } from '../../shared/curve.ts';
import { momentum } from '../lib/market.ts';
import { useStore, openModal } from '../lib/store.ts';
import { compact, pct, timeLeft } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { MarketCard, StatusTag } from '../components/MarketCard.tsx';
import { Avatar, Rolling, Sticker, useNow } from '../components/ui.tsx';
import { ProbChart, series } from '../components/Charts.tsx';

type Sort = 'trending' | 'new' | 'ending' | 'volume' | 'resolved';

const SORTS: { id: Sort; label: string }[] = [
  { id: 'trending', label: '🔥 Trending' },
  { id: 'new', label: '✨ New' },
  { id: 'ending', label: '⏳ Ending soon' },
  { id: 'volume', label: '🐋 Biggest' },
  { id: 'resolved', label: '✓ Resolved' },
];

function heat(m: Market, now: number) {
  // recent volume plus a boost for fresh trades
  const recency = Math.max(0, 1 - (now - m.lastTradeAt) / (30 * 60_000));
  return m.volume24h + recency * 40 + m.watching * 10;
}

function King({ market, now }: { market: Market; now: number }) {
  const creator = useStore((s) => s.users[market.creatorId]);
  const p = chance(market);
  const move = momentum(market, now);
  return (
    <section className="koth" style={{ ['--c' as string]: market.color }} onClick={() => go(`/m/${market.id}`)} aria-label="King of the hill">
      <div>
        <span className="crown">👑 King of the hill</span>
        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
          <Sticker emoji={market.emoji} color={market.color} size={64} style={{ marginTop: 18 }} />
          <h2>{market.question}</h2>
        </div>
        <div className="big-odds">
          <Rolling value={p >= 0.5 ? p : 1 - p} format={pct} className={`n ${p >= 0.5 ? 'yes-t' : 'no-t'}`} duration={900} />
          <span className="display" style={{ fontSize: 18, color: p >= 0.5 ? 'var(--yes)' : 'var(--no)' }}>
            {p >= 0.5 ? 'YES' : 'NO'}
          </span>
          {Math.abs(move) >= 0.01 && (
            <span className={`mo big ${move > 0 ? 'up' : 'down'}`} title={`${move > 0 ? 'YES' : 'NO'} gained ${Math.round(Math.abs(move) * 100)} points in the last hour`}>
              {move > 0 ? 'YES' : 'NO'} ▲ {Math.round(Math.abs(move) * 100)} pts · 1h
            </span>
          )}
        </div>
        <div className="meta">
          <span className="jackpot">
            <b>
              ◎<Rolling value={pot(market)} format={(v) => compact(v)} flash={false} />
            </b>{' '}
            pot
          </span>
          <span>
            <b>◎{compact(market.volume24h)}</b> 24h vol
          </span>
          <span>
            <b>{market.traders}</b> traders
          </span>
          <span>
            <b>{timeLeft(market.endsAt - now)}</b> left
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Avatar user={creator} size={18} /> @{creator?.handle}
          </span>
        </div>
        <div className="acts">
          <button className="btn btn-yes btn-lg" onClick={(e) => { e.stopPropagation(); openModal({ kind: 'bet', marketId: market.id, side: 'yes' }); }}>
            YES {pct(p)}
          </button>
          <button className="btn btn-no btn-lg" onClick={(e) => { e.stopPropagation(); openModal({ kind: 'bet', marketId: market.id, side: 'no' }); }}>
            NO {pct(1 - p)}
          </button>
        </div>
      </div>
      <div className="koth-chart">
        <ProbChart history={series(market.history, 1)} now={now} range={24 * 3600_000} createdAt={market.createdAt} height={230} />
      </div>
    </section>
  );
}

export function Feed() {
  const markets = useStore((s) => s.markets);
  const now = useNow(1000);
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [sort, setSort] = useState<Sort>('trending');

  // reported markets drop out of the public feed (still reachable by link)
  const all = useMemo(() => Object.values(markets).filter((m) => m.visibility === 'public' && !m.flagged), [markets]);
  const live = all.filter((m) => m.status === 'open' && m.endsAt > now);
  const byVol = useMemo(() => [...live].sort((a, b) => b.volume24h - a.volume24h), [live]);
  const king = byVol[0];
  const hotIds = new Set(byVol.slice(0, 3).map((m) => m.id));

  const list = useMemo(() => {
    let l = sort === 'resolved' ? all.filter((m) => m.status !== 'open' || m.endsAt <= now) : live;
    if (cat !== 'all') l = l.filter((m) => m.category === cat);
    const sorted = [...l];
    switch (sort) {
      case 'trending':
        sorted.sort((a, b) => heat(b, now) - heat(a, now));
        break;
      case 'new':
        sorted.sort((a, b) => b.createdAt - a.createdAt);
        break;
      case 'ending':
        sorted.sort((a, b) => a.endsAt - b.endsAt);
        break;
      case 'volume':
        sorted.sort((a, b) => b.volume - a.volume);
        break;
      case 'resolved':
        sorted.sort((a, b) => (b.resolvedAt ?? b.endsAt) - (a.resolvedAt ?? a.endsAt));
        break;
    }
    // trending order reshuffles every trade; keep it stable to the second to avoid jitter
    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, live.length, cat, sort, Math.floor(now / 5000)]);

  return (
    <div>
      {king && sort === 'trending' && cat === 'all' && <King market={king} now={now} />}
      <div className="page-head">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="eyebrow">{live.length} live markets</div>
          <h1 className="page-title" style={{ marginTop: 6, fontSize: 'clamp(24px, 2.4vw, 32px)' }}>
            The floor
          </h1>
        </div>
        <div className="sorts" role="tablist">
          {SORTS.map((s) => (
            <button key={s.id} className={sort === s.id ? 'on' : ''} onClick={() => setSort(s.id)} role="tab" aria-selected={sort === s.id}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="filters" style={{ marginBottom: 18 }}>
        <button className={`chip${cat === 'all' ? ' on' : ''}`} onClick={() => setCat('all')}>
          🌀 All
        </button>
        {CATEGORIES.map((c) => (
          <button key={c.id} className={`chip${cat === c.id ? ' on' : ''}`} onClick={() => setCat(c.id)}>
            {c.emoji} {c.label}
          </button>
        ))}
      </div>
      {list.length ? (
        <div className="grid">
          {list.map((m) => (
            <MarketCard key={m.id} market={m} now={now} hot={hotIds.has(m.id)} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <span className="big">🔮</span>
          <p>Nothing here yet. Be the first to call it.</p>
          <button className="btn btn-yes" onClick={() => openModal({ kind: 'create' })}>
            + Create a market
          </button>
        </div>
      )}
    </div>
  );
}

export { StatusTag };
