import { useStore } from '../lib/store.ts';
import { sol } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { Avatar } from './ui.tsx';

export function Ticker() {
  const trades = useStore((s) => s.trades);
  const users = useStore((s) => s.users);
  const markets = useStore((s) => s.markets);
  const recent = trades.slice(-14).reverse();
  const newest = recent[0]?.id;
  return (
    <div className="ticker" aria-label="Live trades">
      <span className="tag tag-live live">LIVE</span>
      {recent.map((t) => {
        const u = users[t.userId];
        const m = markets[t.marketId];
        if (!m) return null;
        const fresh = t.id === newest && Date.now() - t.t < 4000;
        return (
          <button key={t.id} className={`tick ${fresh ? `fresh ${t.side}` : ''}`} onClick={() => go(`/m/${m.id}`)}>
            <Avatar user={u} size={22} />
            <b>{u?.handle ?? 'someone'}</b>
            <span>{t.action === 'buy' ? 'bought' : 'sold'}</span>
            <b className="mono" style={{ fontSize: 11.5 }}>
              {sol(t.amount)}
            </b>
            <span className={`tag tag-${t.side}`} style={fresh ? { background: 'var(--ink)', color: t.side === 'yes' ? 'var(--yes)' : 'var(--no)' } : undefined}>
              {t.side}
            </span>
            <span>{m.emoji}</span>
            <span className="q">{m.question}</span>
          </button>
        );
      })}
    </div>
  );
}
