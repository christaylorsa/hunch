import { useMemo, useState } from 'react';
import { chance } from '../../shared/curve.ts';
import { statusTag, isLive } from '../lib/market.ts';
import { useStore, openModal, toast } from '../lib/store.ts';
import { request } from '../lib/socket.ts';
import { pct, timeLeft } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { Avatar, BotTag, ConfirmButton, OddsBar, Sticker, useNow } from '../components/ui.tsx';
import { Chat } from '../components/Chat.tsx';

export function BubbleList() {
  const bubbles = useStore((s) => s.bubbles);
  const unread = useStore((s) => s.unread);
  const users = useStore((s) => s.users);
  const [code, setCode] = useState('');
  const list = Object.values(bubbles).sort((a, b) => b.lastActivity - a.lastActivity);

  const join = async () => {
    try {
      const r = await request<{ bubbleId: string }>({ t: 'bubble:join', code });
      setCode('');
      go(`/b/${r.bubbleId}`);
    } catch (e) {
      toast({ kind: 'error', title: 'Could not join', body: (e as Error).message });
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">Private group chats + private markets</div>
          <h1 className="page-title" style={{ marginTop: 6 }}>
            Your bubbles
          </h1>
        </div>
        <div className="join-row">
          <input className="input" style={{ height: 44, fontFamily: 'var(--f-mono)', letterSpacing: '.12em', textTransform: 'uppercase' }} placeholder="INVITE CODE" value={code} maxLength={6} onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && code.length === 6 && join()} aria-label="Invite code" />
          <button className="btn btn-cream" disabled={code.length !== 6} onClick={join}>
            Join
          </button>
        </div>
      </div>
      <p className="mute" style={{ maxWidth: 620, marginTop: -6, marginBottom: 26 }}>
        Open a bubble, pull your friends in, and argue about what happens next. Drop public markets into the chat, or make bubble-only markets that nobody outside can see.
      </p>
      <div className="bubble-grid">
        <button className="bubble-tile new" onClick={() => openModal({ kind: 'bubble' })}>
          <span className="e">＋</span>
          <span className="n">Blow a bubble</span>
          <span style={{ fontSize: 12 }}>start a group</span>
        </button>
        {list.map((b) => (
          <button key={b.id} className="bubble-tile" style={{ ['--c' as string]: b.color }} onClick={() => go(`/b/${b.id}`)}>
            {(unread[`b:${b.id}`] ?? 0) > 0 && <span className="badge">{unread[`b:${b.id}`]}</span>}
            <span className="e">{b.emoji}</span>
            <span className="n">{b.name}</span>
            <span className="stack">
              {b.members.slice(0, 5).map((id) => (
                <Avatar key={id} user={users[id]} size={24} />
              ))}
            </span>
            <span className="mute" style={{ fontSize: 12 }}>
              {b.members.length} {b.members.length === 1 ? 'member' : 'members'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function BubbleView({ id }: { id: string }) {
  const bubble = useStore((s) => s.bubbles[id]);
  const users = useStore((s) => s.users);
  const markets = useStore((s) => s.markets);
  const me = useStore((s) => s.me);
  const now = useNow(1000);
  const [tab, setTab] = useState<'markets' | 'people'>('markets');

  const bubbleMarkets = useMemo(() => Object.values(markets).filter((m) => m.bubbleId === id).sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.createdAt - a.createdAt), [markets, id]);
  const shareable = useMemo(
    () => [...bubbleMarkets, ...Object.values(markets).filter((m) => m.visibility === 'public')].filter((m) => m.status === 'open' && m.endsAt > now).sort((a, b) => Number(!!b.bubbleId) - Number(!!a.bubbleId) || b.volume24h - a.volume24h).slice(0, 40),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bubbleMarkets, markets, Math.floor(now / 10000)],
  );

  if (!bubble) {
    return (
      <div className="empty">
        <span className="big">🫧</span>
        <p>This bubble popped, or you are not in it.</p>
        <button className="btn btn-cream" onClick={() => go('/bubbles')}>
          Your bubbles
        </button>
      </div>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bubble.code);
      toast({ kind: 'success', title: `Code ${bubble.code} copied`, body: 'Friends paste it in Bubbles → Join.' });
    } catch {
      toast({ kind: 'info', title: `Invite code: ${bubble.code}`, body: 'Friends paste it in Bubbles → Join.' });
    }
  };

  const leave = async () => {
    try {
      await request({ t: 'bubble:leave', bubbleId: bubble.id });
      go('/bubbles');
    } catch (e) {
      toast({ kind: 'error', title: 'Could not leave', body: (e as Error).message });
    }
  };

  const online = bubble.members.filter((m) => users[m]?.online).length;

  return (
    <div>
      <button className="back" onClick={() => go('/bubbles')}>
        ← Bubbles
      </button>
      <div className="bv-head">
        <span className="sticker" style={{ ['--s' as string]: '60px', background: bubble.color, borderRadius: '50%' }}>
          {bubble.emoji}
        </span>
        <div style={{ minWidth: 0 }}>
          <h1>{bubble.name}</h1>
          <span className="mute" style={{ fontSize: 13 }}>
            {bubble.members.length} members · {online} online
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
          <span className="code-chip" title="Invite code">
            {bubble.code}
            <button className="btn btn-sm btn-ghost" style={{ height: 24, padding: '0 8px' }} onClick={copy}>
              copy
            </button>
          </span>
          <button className="btn btn-sm btn-cream" onClick={() => openModal({ kind: 'add', bubbleId: bubble.id })}>
            + Add people
          </button>
          <button className="btn btn-sm btn-yes" onClick={() => openModal({ kind: 'create', bubbleId: bubble.id })}>
            + Bubble market
          </button>
        </div>
      </div>
      <div className="bv">
        <div className="bv-chat">
          <Chat room={`b:${bubble.id}`} title={bubble.name} sub={<span className="online">{online} online</span>} shareFrom={shareable} />
        </div>
        <aside className="bv-side">
          <div className="tabs" style={{ margin: 0 }}>
            <button className={tab === 'markets' ? 'on' : ''} onClick={() => setTab('markets')}>
              Bubble markets ({bubbleMarkets.length})
            </button>
            <button className={tab === 'people' ? 'on' : ''} onClick={() => setTab('people')}>
              People
            </button>
          </div>
          {tab === 'markets' ? (
            <>
              {bubbleMarkets.length === 0 && (
                <div className="empty" style={{ padding: 24 }}>
                  <span className="big">🔮</span>
                  <p style={{ margin: '0 0 12px' }}>No private markets yet. Who&apos;s going to be late to the braai?</p>
                  <button className="btn btn-sm btn-yes" onClick={() => openModal({ kind: 'create', bubbleId: bubble.id })}>
                    Make one
                  </button>
                </div>
              )}
              {bubbleMarkets.map((m) => {
                const open = isLive(m, now);
                const p = chance(m);
                const st = statusTag(m, now);
                return (
                  <div key={m.id} className="mini-market" onClick={() => go(`/m/${m.id}`)}>
                    <div className="q">
                      <Sticker emoji={m.emoji} color={m.color} size={32} />
                      <span>{m.question}</span>
                    </div>
                    <OddsBar market={m} />
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      {open ? (
                        <>
                          <button className="btn btn-sm btn-yes" style={{ flex: 1 }} onClick={(e) => { e.stopPropagation(); openModal({ kind: 'bet', marketId: m.id, side: 'yes' }); }}>
                            YES {pct(p)}
                          </button>
                          <button className="btn btn-sm btn-no" style={{ flex: 1 }} onClick={(e) => { e.stopPropagation(); openModal({ kind: 'bet', marketId: m.id, side: 'no' }); }}>
                            NO {pct(1 - p)}
                          </button>
                        </>
                      ) : (
                        <span className={`tag ${st.cls}`}>{st.text}</span>
                      )}
                      {open && <span className="mono dim" style={{ fontSize: 11 }}>{timeLeft(m.endsAt - now)}</span>}
                    </div>
                  </div>
                );
              })}
            </>
          ) : (
            <div className="holders">
              {bubble.members.map((uid) => {
                const u = users[uid];
                return (
                  <div key={uid} className="act-row" style={{ cursor: 'pointer' }} onClick={() => go(`/u/${uid}`)}>
                    <Avatar user={u} size={32} dot />
                    <span className="who">
                      {u?.handle} {uid === me?.id && <span className="dim">(you)</span>}
                    </span>
                    <BotTag user={u} />
                    {uid === bubble.ownerId && <span className="tag" style={{ background: 'var(--gold)', color: 'var(--ink)' }}>owner</span>}
                    <span className="amt gold-t">Lv {u?.level}</span>
                  </div>
                );
              })}
              <ConfirmButton className="btn btn-sm btn-ghost" confirmLabel="Tap again to leave" onConfirm={leave}>
                Pop out (leave bubble)
              </ConfirmButton>
              <span className="dim" style={{ fontSize: 12 }}>Leaving removes your access to its chat and private markets.</span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
