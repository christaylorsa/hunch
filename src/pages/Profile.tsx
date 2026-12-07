import { useMemo, useState } from 'react';
import { BADGES, levelProgress, titleFor } from '../../shared/game.ts';
import { quoteSell } from '../../shared/curve.ts';
import { outcomeLabel } from '../../shared/rules.ts';
import { useStore, openModal, toast, setMuted } from '../lib/store.ts';
import { repLabel, repTier } from '../../shared/rules.ts';
import { signOut } from '../lib/socket.ts';
import { tokenName, statusTag } from '../lib/market.ts';
import { claimPrize } from '../lib/claim.ts';
import { sol, shortKey } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { Avatar, BotTag, ConfirmButton, Sticker } from '../components/ui.tsx';

export function Profile({ id }: { id: string | null }) {
  const me = useStore((s) => s.me);
  const users = useStore((s) => s.users);
  const positions = useStore((s) => s.positions);
  const markets = useStore((s) => s.markets);
  const isMe = !id || id === me?.id;
  const user = isMe ? (me ? { ...users[me.id], ...me } : undefined) : users[id!];

  const myPositions = useMemo(() => {
    if (!isMe) return { open: [], closed: [], claim: [] };
    const rows = Object.values(positions)
      .map((p) => ({ p, m: markets[p.marketId] }))
      .filter((r) => r.m && (r.p.spent > 0 || r.p.received > 0));
    return {
      open: rows.filter((r) => !r.p.settled && (r.p.yes > 0.0001 || r.p.no > 0.0001)),
      closed: rows.filter((r) => r.p.settled).sort((a, b) => (b.m.resolvedAt ?? 0) - (a.m.resolvedAt ?? 0)),
      claim: rows.filter((r) => r.p.settled && r.p.prize > 0 && !r.p.claimed),
    };
  }, [isMe, positions, markets]);

  if (!user) {
    return (
      <div className="empty">
        <span className="big">👻</span>
        <p>No one here.</p>
      </div>
    );
  }

  const prog = levelProgress(user.xp);
  const winRate = user.stats.wins + user.stats.losses ? Math.round((user.stats.wins / (user.stats.wins + user.stats.losses)) * 100) : 0;

  return (
    <div>
      <section className="prof-hero" style={{ ['--c' as string]: user.color }}>
        <Avatar user={user} size={96} ring />
        <div style={{ display: 'grid', gap: 8, minWidth: 0, flex: 1 }}>
          <div className="eyebrow" style={{ color: 'var(--gold)' }}>
            Level {prog.level} · {titleFor(prog.level)}
          </div>
          <h1>
            @{user.handle} <BotTag user={user} />
          </h1>
          {user.bio && <p className="prof-bio">{user.bio}</p>}
          <div className="xpbar" title={`${prog.into} / ${prog.span} XP`}>
            <i style={{ width: `${Math.max(3, prog.pct * 100)}%` }} />
          </div>
          <span className="mono dim" style={{ fontSize: 11 }}>
            {prog.into.toLocaleString()} / {prog.span.toLocaleString()} XP to level {prog.level + 1}
          </span>
          <span className="mute" style={{ fontSize: 13 }}>
            {user.wallet ? `🔗 ${shortKey(user.wallet)}` : isMe && me?.email ? `✉️ ${me.email}` : ''}
            {user.streak > 0 && <span className="streak" style={{ display: 'inline-flex', marginLeft: 10 }}>🔥 {user.streak} day streak</span>}
          </span>
        </div>
        {isMe && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-cream" onClick={() => openModal({ kind: 'profile' })}>
              Edit profile
            </button>
            {!user.wallet && (
              <button className="btn btn-gold" onClick={() => openModal({ kind: 'wallet' })}>
                Connect wallet
              </button>
            )}
          </div>
        )}
      </section>

      <div className="stats">
        {isMe && me && (
          <div className="stat">
            <div className="eyebrow">Balance</div>
            <div className="v gold-t">{sol(me.balance)}</div>
          </div>
        )}
        <div className="stat">
          <div className="eyebrow">Profit</div>
          <div className="v" style={{ color: user.stats.pnl >= 0 ? 'var(--yes)' : 'var(--no)' }}>
            {user.stats.pnl >= 0 ? '+' : ''}
            {sol(user.stats.pnl)}
          </div>
        </div>
        <div className="stat">
          <div className="eyebrow">Win rate</div>
          <div className="v">{winRate}%</div>
        </div>
        <div className="stat">
          <div className="eyebrow">Bets</div>
          <div className="v">{user.stats.bets}</div>
        </div>
        <div className="stat">
          <div className="eyebrow">Volume</div>
          <div className="v">{sol(user.stats.volume)}</div>
        </div>
        <div className="stat">
          <div className="eyebrow">As a creator</div>
          <div className="v" style={{ fontSize: 18, color: repTier(user.rep) === 'low' ? 'var(--no)' : repTier(user.rep) === 'trusted' ? 'var(--gold)' : undefined }}>
            {repTier(user.rep) === 'trusted' ? '⭐ ' : ''}
            {repLabel(user.rep)}
          </div>
        </div>
      </div>

      {isMe && myPositions.claim.length > 0 && (
        <section className="panel claim-panel">
          <h2 className="panel-title">🏆 Ready to claim ({myPositions.claim.length})</h2>
          {myPositions.claim.map(({ p, m }) => (
            <ClaimRow key={m.id} marketId={m.id} question={m.question} emoji={m.emoji} color={m.color} prize={p.prize} outcome={outcomeLabel(m.outcome)} />
          ))}
        </section>
      )}

      {isMe && (
        <section className="panel">
          <h2 className="panel-title">Open positions ({myPositions.open.length})</h2>
          {myPositions.open.length === 0 && <p className="mute" style={{ margin: 0 }}>No open bets. The floor is waiting.</p>}
          {myPositions.open.map(({ p, m }) => {
            const live = m.status === 'open';
            const value = live ? (p.yes > 0 ? quoteSell(m, 'yes', p.yes)?.proceeds ?? 0 : 0) + (p.no > 0 ? quoteSell(m, 'no', p.no)?.proceeds ?? 0 : 0) : 0;
            const basis = p.spent - p.received;
            const st = statusTag(m, Date.now());
            return (
              <div key={m.id} className="pos-row" onClick={() => go(`/m/${m.id}`)}>
                <span className="q">
                  <Sticker emoji={m.emoji} color={m.color} size={34} />
                  <span>{m.question}</span>
                </span>
                <span className="v">
                  {p.yes > 0.0001 && <span className="tag tag-yes">{p.yes.toFixed(1)} {tokenName(m, 'yes')}</span>} {p.no > 0.0001 && <span className="tag tag-no">{p.no.toFixed(1)} {tokenName(m, 'no')}</span>}
                  <br />
                  {live ? <span style={{ color: value - basis >= 0 ? 'var(--yes)' : 'var(--no)' }}>sells for {sol(value)}</span> : <span className={`tag ${st.cls}`}>{st.text}</span>}
                </span>
              </div>
            );
          })}
        </section>
      )}

      {isMe && myPositions.closed.length > 0 && (
        <section className="panel">
          <h2 className="panel-title">History</h2>
          {myPositions.closed.slice(0, 20).map(({ p, m }) => {
            const pnl = p.received + (p.claimed ? 0 : p.prize) - p.spent;
            return (
              <div key={m.id} className="pos-row" onClick={() => go(`/m/${m.id}`)}>
                <span className="q">
                  <Sticker emoji={m.emoji} color={m.color} size={34} />
                  <span>{m.question}</span>
                </span>
                <span className="v" style={{ color: pnl >= 0 ? 'var(--yes)' : 'var(--no)' }}>
                  {pnl >= 0 ? '+' : ''}
                  {sol(pnl)}
                  <br />
                  <span className={`tag ${m.outcome === 'void' ? 'tag-void' : `tag-${m.outcome}`}`}>{outcomeLabel(m.outcome)}</span>
                </span>
              </div>
            );
          })}
        </section>
      )}

      <section className="panel">
        <h2 className="panel-title">
          Badges <span className="mono mute" style={{ fontSize: 12 }}>{user.badges.length}/{BADGES.length}</span>
        </h2>
        <div className="badges">
          {BADGES.map((b) => {
            const got = user.badges.includes(b.id);
            return (
              <div key={b.id} className={`badge-tile ${got ? 'got' : 'locked'}`} title={b.how}>
                <span className="e">{b.emoji}</span>
                <b>{b.name}</b>
                <small>{b.how}</small>
              </div>
            );
          })}
        </div>
      </section>

      {isMe && <SoundToggle />}
      {isMe && (
        <p style={{ textAlign: 'center', marginTop: 26 }}>
          <ConfirmButton className="btn btn-sm btn-ghost" confirmLabel={user.wallet ? 'Tap again to sign out' : 'Guest progress is lost. Tap again'} onConfirm={signOut}>
            Sign out
          </ConfirmButton>
        </p>
      )}
    </div>
  );
}

function ClaimRow({ marketId, question, emoji, color, prize, outcome }: { marketId: string; question: string; emoji: string; color: string; prize: number; outcome: string }) {
  const [busy, setBusy] = useState(false);
  const claim = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setBusy(true);
    try {
      await claimPrize(marketId);
    } catch (err) {
      toast({ kind: 'error', title: 'Could not claim', body: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pos-row" onClick={() => go(`/m/${marketId}`)}>
      <span className="q">
        <Sticker emoji={emoji} color={color} size={34} />
        <span>{question}</span>
      </span>
      <span className="v" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span className="tag">{outcome}</span>
        <button className="btn btn-sm btn-gold" disabled={busy} onClick={claim}>
          {busy ? '…' : `Claim ${sol(prize)}`}
        </button>
      </span>
    </div>
  );
}

function SoundToggle() {
  const muted = useStore((s) => s.muted);
  return (
    <p style={{ textAlign: 'center', marginTop: 20, marginBottom: 0 }}>
      <button className="btn btn-sm btn-ghost" onClick={() => setMuted(!muted)}>
        {muted ? '🔇 Sounds off' : '🔊 Sounds on'}
      </button>
    </p>
  );
}
