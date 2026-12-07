import { useMemo, useState } from 'react';
import type { PublicUser } from '../../shared/types.ts';
import { titleFor } from '../../shared/game.ts';
import { REP } from '../../shared/rules.ts';
import { useStore } from '../lib/store.ts';
import { sol } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { Avatar, BotTag } from '../components/ui.tsx';

type Board = 'pnl' | 'creators' | 'xp' | 'volume';
// creators rank by share of fair reviews, smoothed so 1/1 does not beat 40/42
const fairScore = (u: PublicUser) => (u.rep.up + u.rep.down >= REP.minReviews ? (u.rep.up + 1) / (u.rep.up + u.rep.down + 2) : -1);
const BOARDS: { id: Board; label: string; val: (u: PublicUser) => number; fmt: (n: number, u: PublicUser) => string }[] = [
  { id: 'pnl', label: '💰 Profit', val: (u) => u.stats.pnl, fmt: (n) => `${n >= 0 ? '+' : ''}${sol(n)}` },
  { id: 'creators', label: '👑 Creators', val: fairScore, fmt: (_n, u) => `${Math.round((u.rep.up / Math.max(1, u.rep.up + u.rep.down)) * 100)}% fair` },
  { id: 'xp', label: '✨ XP', val: (u) => u.xp, fmt: (n) => `${Math.round(n).toLocaleString()} XP` },
  { id: 'volume', label: '🐋 Volume', val: (u) => u.stats.volume, fmt: (n) => sol(n) },
];

export function Leaders() {
  const users = useStore((s) => s.users);
  const me = useStore((s) => s.me);
  const [board, setBoard] = useState<Board>('pnl');
  const b = BOARDS.find((x) => x.id === board)!;
  const ranked = useMemo(() => Object.values(users).filter((u) => board !== 'creators' || u.rep.up + u.rep.down >= REP.minReviews).sort((x, y) => b.val(y) - b.val(x)), [users, b, board]);
  const top = ranked.slice(0, 3);
  const myRank = ranked.findIndex((u) => u.id === me?.id) + 1;

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">{myRank ? `You are #${myRank} of ${ranked.length}` : 'Leaderboard'}</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>
            Hall of Hunches
          </h1>
        </div>
        <div className="sorts">
          {BOARDS.map((x) => (
            <button key={x.id} className={board === x.id ? 'on' : ''} onClick={() => setBoard(x.id)}>
              {x.label}
            </button>
          ))}
        </div>
      </div>
      {top.length === 3 && (
        <div className="podium">
          {[top[1], top[0], top[2]].map((u, i) => {
            const place = [2, 1, 3][i];
            return (
              <div key={u.id} className={`pod p${place}`} onClick={() => go(`/u/${u.id}`)}>
                <Avatar user={u} size={place === 1 ? 64 : 52} />
                <span className="h">@{u.handle}</span>
                <div className="block">
                  <span className="rank">{place === 1 ? '👑' : `#${place}`}</span>
                  <span className="v">{b.fmt(b.val(u), u)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div>
        {ranked.slice(0, 50).map((u, i) => (
          <div key={u.id} className={`lb-row${u.id === me?.id ? ' me' : ''}`} onClick={() => go(`/u/${u.id}`)}>
            <span className="r">{i + 1}</span>
            <span className="u">
              <Avatar user={u} size={34} dot />
              <span style={{ minWidth: 0 }}>
                <b>@{u.handle}</b> <BotTag user={u} />
                <br />
                <span className="dim" style={{ fontSize: 12 }}>
                  Lv {u.level} · {titleFor(u.level)}
                </span>
              </span>
            </span>
            <span className="v extra dim">
              {board === 'creators' ? `${u.rep.up + u.rep.down} reviews` : `${u.stats.wins}W / ${u.stats.losses}L`}
            </span>
            <span className="v" style={{ color: board === 'pnl' ? (b.val(u) >= 0 ? 'var(--yes)' : 'var(--no)') : undefined }}>
              {b.fmt(b.val(u), u)}
            </span>
          </div>
        ))}
        {myRank > 50 && me && (
          <div className="lb-row me" onClick={() => go('/me')}>
            <span className="r">{myRank}</span>
            <span className="u">
              <Avatar user={me} size={34} />
              <b>@{me.handle}</b>
            </span>
            <span className="v extra" />
            <span className="v">{b.fmt(b.val(me), me)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
