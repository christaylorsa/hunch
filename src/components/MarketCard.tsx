import { memo, useEffect, useState } from 'react';
import type { Market, PublicUser } from '../../shared/types.ts';
import { tokenPrice, pot } from '../../shared/curve.ts';
import { outcomeLabel, repTier } from '../../shared/rules.ts';
import { useStore, openModal } from '../lib/store.ts';
import { compact } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { graduation, isLive, statusTag, momentum, FINAL_MINUTES } from '../lib/market.ts';
import { Avatar, OddsBar, Sticker } from './ui.tsx';

export function StatusTag({ market, now }: { market: Market; now: number }) {
  const s = statusTag(market, now);
  return <span className={`tag ${s.cls}`}>{s.text}</span>;
}

/** Small reputation marker next to a creator's name. */
export function RepMark({ user }: { user?: PublicUser | null }) {
  if (!user) return null;
  const tier = repTier(user.rep);
  if (tier === 'trusted') return <span className="rep trusted" title="Trusted creator">⭐</span>;
  if (tier === 'low') return <span className="rep low" title="Low-rated creator">⚠️</span>;
  return null;
}

export function GradBar({ market }: { market: Market }) {
  const g = graduation(market);
  return (
    <div className={`grad${g.done ? ' done' : ''}`} title={g.done ? 'Graduated: the pot hit its target' : `Graduates at a ◎${g.target} pot`}>
      <div className="grad-l">
        <span>{g.done ? '🎓 Graduated' : '🎓 Graduation'}</span>
        <span className="mono">
          ◎{compact(pot(market))}
          {!g.done && <span className="dim"> / {g.target}</span>}
        </span>
      </div>
      <div className="grad-bar">
        <i style={{ width: `${Math.max(2, g.pct * 100)}%` }} />
      </div>
    </div>
  );
}

const fmtPrice = (v: number) => `◎${v >= 1 ? v.toFixed(2) : v >= 0.1 ? v.toFixed(3) : v.toFixed(4)}`;

export const MarketCard = memo(function MarketCard({ market, now, preview = false, hot = false }: { market: Market; now: number; preview?: boolean; hot?: boolean }) {
  const creator = useStore((s) => s.users[market.creatorId]);
  const flash = useStore((s) => s.flash[market.id]);
  const [flashCls, setFlashCls] = useState('');
  const open = isLive(market, now) || preview;
  const move = preview ? 0 : momentum(market, now);
  const ending = !preview && isLive(market, now) && market.endsAt - now < FINAL_MINUTES;

  useEffect(() => {
    if (!flash || Date.now() - flash.t > 1500) return;
    setFlashCls(`flash-${flash.side}`);
    const id = setTimeout(() => setFlashCls(''), 1200);
    return () => clearTimeout(id);
  }, [flash]);

  const bet = (side: 'yes' | 'no') => (e: React.MouseEvent) => {
    e.stopPropagation();
    openModal({ kind: 'bet', marketId: market.id, side });
  };

  return (
    <article
      className={`card ${flashCls}${ending ? ' ending' : ''}`}
      style={{ ['--c' as string]: market.color }}
      onClick={() => !preview && go(`/m/${market.id}`)}
      tabIndex={preview ? -1 : 0}
      onKeyDown={(e) => e.key === 'Enter' && !preview && go(`/m/${market.id}`)}
      aria-label={market.question}
    >
      <div className="card-top">
        <Sticker emoji={market.emoji} color={market.color} size={52} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <h3 className="card-q">{market.question || 'Your question shows up here'}</h3>
          <div className="card-meta">
            <Avatar user={creator} size={18} />
            <span className="who">{creator ? `@${creator.handle}` : 'you'}</span>
            <RepMark user={creator} />
            <span className="dot-sep" />
            <StatusTag market={market} now={now} />
            {market.visibility === 'bubble' && <span className="tag tag-bubble">🫧</span>}
            {hot && open && !preview && <span className="tag tag-hot">🔥</span>}
            {market.graduatedAt && <span className="tag tag-grad" title="Graduated">🎓</span>}
          </div>
        </div>
      </div>
      <OddsBar market={market} />
      {open ? (
        <div className="card-acts">
          <button className="btn btn-yes" onClick={bet('yes')} disabled={preview}>
            YES <span className="btn-sub">{fmtPrice(tokenPrice(market, 'yes'))}</span>
          </button>
          <button className="btn btn-no" onClick={bet('no')} disabled={preview}>
            NO <span className="btn-sub">{fmtPrice(tokenPrice(market, 'no'))}</span>
          </button>
        </div>
      ) : (
        <div className={`resolved-banner ${market.status === 'resolved' ? market.outcome ?? '' : ''}`}>
          {market.status === 'resolved' ? (market.outcome === 'void' ? 'VOID · money back' : `${outcomeLabel(market.outcome)} won`) : '❄️ Frozen · waiting on the creator'}
        </div>
      )}
      <div className="card-foot">
        <span>
          <span className="mono">◎{compact(pot(market))}</span> pot
        </span>
        {Math.abs(move) >= 0.03 ? (
          <span className={`mo ${move > 0 ? 'up' : 'down'}`} title={`${move > 0 ? 'YES' : 'NO'} gained ${Math.round(Math.abs(move) * 100)} points in the last hour`}>
            {move > 0 ? 'YES' : 'NO'} ▲ {Math.round(Math.abs(move) * 100)} pts
          </span>
        ) : (
          <span>{market.holders.yes + market.holders.no} holders</span>
        )}
      </div>
    </article>
  );
});
