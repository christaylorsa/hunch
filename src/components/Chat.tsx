import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ChatMessage, Market } from '../../shared/types.ts';
import { chance } from '../../shared/curve.ts';
import { outcomeLabel } from '../../shared/rules.ts';
import { isLive } from '../lib/market.ts';
import { useStore, enterRoom, exitRoom, openModal, toast, now as serverNow } from '../lib/store.ts';
import { request, send, joinRoom, leaveRoom } from '../lib/socket.ts';
import { ago, pct, sol } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { Avatar, BotTag, Sticker, useNow } from './ui.tsx';
import { sfx } from '../lib/fx.ts';

const REACTIONS = ['🔥', '😂', '💀', '🫡', '🚀', '🧢'];
const EMPTY: ChatMessage[] = [];

function withMentions(text: string): ReactNode {
  const parts = text.split(/(@[a-zA-Z0-9_]{2,16})/g);
  return parts.map((p, i) => (p.startsWith('@') ? <span key={i} className="mention">{p}</span> : <Fragment key={i}>{p}</Fragment>));
}

function ShareCard({ market }: { market: Market }) {
  const now = serverNow();
  const open = isLive(market, now);
  const p = chance(market);
  return (
    <div className="share-card" onClick={() => go(`/m/${market.id}`)}>
      <div className="top">
        <Sticker emoji={market.emoji} color={market.color} size={36} />
        <span>{market.question}</span>
      </div>
      {open ? (
        <div className="acts">
          <button className="btn btn-yes" onClick={(e) => { e.stopPropagation(); openModal({ kind: 'bet', marketId: market.id, side: 'yes' }); }}>
            YES {pct(p)}
          </button>
          <button className="btn btn-no" onClick={(e) => { e.stopPropagation(); openModal({ kind: 'bet', marketId: market.id, side: 'no' }); }}>
            NO {pct(1 - p)}
          </button>
        </div>
      ) : (
        <span className="mute" style={{ fontSize: 12 }}>
          {market.status === 'resolved' ? `Resolved ${outcomeLabel(market.outcome)}` : '❄️ Tokens frozen'}
        </span>
      )}
    </div>
  );
}

function Message({ msg, prev, room }: { msg: ChatMessage; prev?: ChatMessage; room: string }) {
  const user = useStore((s) => s.users[msg.userId]);
  const me = useStore((s) => s.me);
  const market = useStore((s) => (msg.ref ? s.markets[msg.ref] : undefined));
  const mine = msg.userId === me?.id;

  const react = (emoji: string) => request({ t: 'chat:react', room, msgId: msg.id, emoji }).catch((e) => toast({ kind: 'error', title: 'Could not react', body: e.message }));

  if (msg.kind === 'trade') {
    if (!market) return null;
    const open = market.status === 'open' && serverNow() < market.endsAt;
    const sell = msg.text === 'sold' || msg.text === 'cashed out';
    return (
      <div className={`sys trade ${msg.side}`}>
        <Avatar user={user} size={20} />
        <b>{mine ? 'You' : user?.handle}</b>
        <span>{sell ? 'sold' : 'aped'}</span>
        <b className="mono" style={{ fontSize: 12 }}>
          {sol(msg.amount ?? 0)}
        </b>
        <span>{sell ? 'of' : 'into'}</span>
        <span className={`tag tag-${msg.side}`}>{msg.side}</span>
        {!mine && !sell && open && (
          <button
            className="btn btn-sm btn-ghost tail"
            onClick={() => {
              const bal = useStore.getState().me?.balance ?? 0;
              openModal({ kind: 'bet', marketId: market.id, side: msg.side ?? 'yes', amount: Math.max(0.01, Math.min(msg.amount ?? 1, Math.floor(bal * 100) / 100)), tail: true });
            }}
            title="Copy this bet"
          >
            🚂 Tail
          </button>
        )}
        {!room.startsWith('m:') && (
          <span className="q" onClick={() => go(`/m/${market.id}`)} style={{ cursor: 'pointer' }}>
            {market.emoji} {market.question}
          </span>
        )}
      </div>
    );
  }

  if (msg.kind === 'system') {
    // resolution / graduation events carry the result word at the end ("resolved VOID")
    const m = msg.text.match(/^(resolved) (YES|NO|VOID)$/);
    const grad = msg.text === 'graduated';
    const icon = grad ? '🎓' : m ? '✅' : '';
    return (
      <div className={`sys${grad ? ' grad-msg' : ''}`}>
        <Avatar user={user} size={20} />
        <b>{mine ? 'You' : user?.handle}</b>
        <span>
          {icon} {m ? 'called it:' : grad ? 'market graduated!' : msg.text}
        </span>
        {m && <span className={`tag ${m[2] === 'VOID' ? 'tag-void' : `tag-${m[2].toLowerCase()}`}`}>{m[2]}</span>}
        {(m || grad) && market && !room.startsWith('m:') && <span className="q">{market.question}</span>}
      </div>
    );
  }

  const cont = prev && prev.userId === msg.userId && (prev.kind === 'msg' || prev.kind === 'market') && msg.t - prev.t < 180_000;
  return (
    <div className={`msg${cont ? ' cont' : ''}${mine ? ' mine' : ''}`}>
      <Avatar user={user} size={30} />
      <div className="body">
        {!cont && (
          <div className="who">
            <b style={{ color: user?.color }}>{user?.handle ?? 'someone'}</b>
            <BotTag user={user} />
            <span className="t">{ago(msg.t)}</span>
          </div>
        )}
        {msg.text && <div className="txt">{withMentions(msg.text)}</div>}
        {msg.kind === 'market' && market && <ShareCard market={market} />}
        {msg.kind === 'market' && !market && <div className="txt dim">(market no longer visible)</div>}
        {Object.keys(msg.reactions).length > 0 && (
          <div className="reacts">
            {Object.entries(msg.reactions).map(([e, ids]) => (
              <button key={e} className={me && ids.includes(me.id) ? 'on' : ''} onClick={() => react(e)}>
                {e} <span className="mono" style={{ fontSize: 10 }}>{ids.length}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="react-bar">
        {REACTIONS.map((e) => (
          <button key={e} onClick={() => react(e)} aria-label={`React ${e}`}>
            {e}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Chat({ room, title, sub, shareFrom, header = true }: { room: string; title: string; sub?: ReactNode; shareFrom?: Market[]; header?: boolean }) {
  const messages = useStore((s) => s.rooms[room] ?? EMPTY);
  const typingMap = useStore((s) => s.typing[room]);
  const users = useStore((s) => s.users);
  const me = useStore((s) => s.me);
  const onlineCount = useStore((s) => s.online.size);
  const [text, setText] = useState('');
  const [picker, setPicker] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const lastTyping = useRef(0);
  const lastCount = useRef(messages.length);
  const t = useNow(1500);

  useEffect(() => {
    enterRoom(room);
    joinRoom(room).catch(() => {});
    return () => {
      exitRoom(room);
      if (room.startsWith('m:')) leaveRoom(room);
    };
  }, [room]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const added = messages.length - lastCount.current;
    lastCount.current = messages.length;
    const lastMine = messages[messages.length - 1]?.userId === me?.id;
    if (atBottom || lastMine) {
      el.scrollTop = el.scrollHeight;
      setUnseen(0);
    } else if (added > 0) setUnseen((u) => u + added);
  }, [messages, atBottom, me?.id]);

  useEffect(() => {
    // jump to bottom when switching rooms
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    setAtBottom(true);
    setUnseen(0);
    setText('');
    setPicker(false);
  }, [room]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    setAtBottom(bottom);
    if (bottom) setUnseen(0);
  };

  const typers = useMemo(
    () => Object.entries(typingMap ?? {}).filter(([id, ts]) => id !== me?.id && t - useStore.getState().skew - ts < 4000).map(([id]) => users[id]?.handle).filter(Boolean),
    [typingMap, t, users, me?.id],
  );

  const submit = async (ref: string | null = null) => {
    const body = text.trim();
    if (!body && !ref) return;
    try {
      await request({ t: 'chat:send', room, text: ref ? body : body, ref });
      setText('');
      setPicker(false);
      sfx('pop');
    } catch (e) {
      toast({ kind: 'error', title: 'Message not sent', body: (e as Error).message });
    }
  };

  const onType = (v: string) => {
    setText(v);
    const n = Date.now();
    if (n - lastTyping.current > 2500 && v.trim()) {
      lastTyping.current = n;
      send({ t: 'typing', room });
    }
  };

  return (
    <div className="chat">
      {header && (
        <div className="chat-head">
          <span className="t">{title}</span>
          {sub ?? <span className="online">{onlineCount} online</span>}
        </div>
      )}
      <div className="msgs" ref={listRef} onScroll={onScroll}>
        {messages.length === 0 && (
          <div className="empty" style={{ margin: 'auto 0', padding: 30, border: 0 }}>
            <span className="big">💬</span>
            No messages yet. Say something spicy.
          </div>
        )}
        {messages.map((m, i) => (
          <Message key={m.id} msg={m} prev={messages[i - 1]} room={room} />
        ))}
      </div>
      {unseen > 0 && (
        <button className="btn btn-sm btn-cream jump" onClick={() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; }}>
          ↓ {unseen} new
        </button>
      )}
      <div className="typing">
        {typers.length > 0 && (
          <>
            <i>
              <span />
              <span />
              <span />
            </i>
            {typers.slice(0, 2).join(', ')} {typers.length > 1 ? 'are' : 'is'} typing
          </>
        )}
      </div>
      <div className="composer">
        {picker && shareFrom && (
          <div className="picker-pop" role="listbox" aria-label="Share a market">
            {shareFrom.length === 0 && <p className="mute" style={{ padding: 8, margin: 0 }}>No open markets to share yet.</p>}
            {shareFrom.map((m) => (
              <button key={m.id} onClick={() => submit(m.id)}>
                <Sticker emoji={m.emoji} color={m.color} size={30} />
                <span style={{ flex: 1 }}>{m.question}</span>
                <span className="mono yes-t" style={{ fontSize: 11 }}>
                  {pct(chance(m))}
                </span>
              </button>
            ))}
          </div>
        )}
        {shareFrom && (
          <button className="icon-btn" style={{ width: 44, height: 44 }} onClick={() => setPicker((v) => !v)} aria-label="Share a market" title="Share a market">
            📊
          </button>
        )}
        <textarea
          rows={1}
          value={text}
          placeholder={`Message ${title.toLowerCase().startsWith('live') ? 'the room' : title}`}
          maxLength={500}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          aria-label="Message"
        />
        <button className="btn btn-cream send" onClick={() => submit()} disabled={!text.trim()} aria-label="Send">
          ➤
        </button>
      </div>
    </div>
  );
}
