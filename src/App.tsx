import { useEffect, useMemo, useRef, useState } from 'react';
import { displayChance } from './lib/market.ts';
import { outcomeLabel } from '../shared/rules.ts';
import { useStore, openModal, onServer, dismissToast, setChatOpen } from './lib/store.ts';
import { pct, sol } from './lib/format.ts';
import { go, useRoute } from './lib/router.ts';
import { party, sfx } from './lib/fx.ts';
import { Avatar, Logo } from './components/ui.tsx';
import { Rolling, BalanceDeltas, WinOverlay } from './components/Juice.tsx';
import { claimAll } from './lib/claim.ts';
import { Ticker } from './components/Ticker.tsx';
import { Floaters } from './components/Floaters.tsx';
import { Chat } from './components/Chat.tsx';
import { ModalHost } from './components/Modals.tsx';
import { Feed } from './pages/Feed.tsx';
import { MarketPage } from './pages/MarketPage.tsx';
import { BubbleList, BubbleView } from './pages/Bubbles.tsx';
import { Leaders } from './pages/Leaders.tsx';
import { Profile } from './pages/Profile.tsx';
import { SignIn, Setup } from './pages/Welcome.tsx';

// ---------------- top bar ----------------

function Search() {
  const markets = useStore((s) => s.markets);
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState(false);
  const [sel, setSel] = useState(0);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return Object.values(markets)
      .filter((m) => m.question.toLowerCase().includes(s))
      .sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.volume - a.volume)
      .slice(0, 8);
  }, [q, markets]);
  const pickIt = (id: string) => {
    setQ('');
    setFocus(false);
    go(`/m/${id}`);
  };
  return (
    <div className="search">
      <span className="glass">⌕</span>
      <input
        placeholder="Search markets"
        value={q}
        onChange={(e) => { setQ(e.target.value); setSel(0); }}
        onFocus={() => setFocus(true)}
        onBlur={() => setTimeout(() => setFocus(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setSel((x) => Math.min(results.length - 1, x + 1));
          if (e.key === 'ArrowUp') setSel((x) => Math.max(0, x - 1));
          if (e.key === 'Enter' && results[sel]) pickIt(results[sel].id);
          if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
        aria-label="Search markets"
      />
      {focus && q.trim() && (
        <div className="search-results">
          {results.length === 0 && <p className="mute" style={{ margin: 8 }}>No markets match. Make it yourself?</p>}
          {results.map((m, i) => (
            <button key={m.id} className={i === sel ? 'on' : ''} onMouseDown={() => pickIt(m.id)}>
              <span>{m.emoji}</span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.question}</span>
              <span className="mono yes-t" style={{ fontSize: 11 }}>
                {m.status === 'resolved' ? outcomeLabel(m.outcome) : pct(displayChance(m))}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One tap claims every prize waiting for you and ends on the win screen. */
function ClaimAllButton({ amount }: { amount: number }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn btn-gold btn-sm claim-top sheen"
      disabled={busy}
      title="Claim every prize waiting for you"
      onClick={async () => {
        setBusy(true);
        try {
          await claimAll();
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? 'Claiming…' : <>🏆 Claim {sol(amount)}</>}
    </button>
  );
}

function TopBar() {
  const me = useStore((s) => s.me);
  const xpPops = useStore((s) => s.xpPops);
  const claimable = useStore((s) => Object.values(s.positions).reduce((n, p) => n + (p.settled && !p.claimed ? p.prize : 0), 0));
  const dailyReady = !!me && (!me.lastDaily || Date.now() + useStore.getState().skew >= me.lastDaily + 20 * 3600_000);
  return (
    <header className="topbar">
      <a href="#/" aria-label="Hunch home">
        <Logo />
      </a>
      <Search />
      <div className="top-right">
        <button className="btn btn-yes hide-sm sheen" onClick={() => openModal({ kind: 'create' })}>
          + Create market
        </button>
        {claimable > 0.0001 && <ClaimAllButton amount={claimable} />}
        <button className={`icon-btn daily-btn${dailyReady ? ' ready' : ''}`} onClick={() => openModal({ kind: 'daily' })} aria-label="Daily drop" title="Daily drop">
          🎁
        </button>
        {me && (
          <div className="balance" title="Play-money balance">
            <span className="coin">◎</span>
            <Rolling value={me.balance} format={(v) => sol(v).slice(1)} className="mono" />
            <BalanceDeltas balance={me.balance} />
            {xpPops.map((x) => (
              <span key={x.id} className="xp-pop">
                +{x.amount} XP
              </span>
            ))}
          </div>
        )}
        {me && (
          <button className="me-btn" onClick={() => go('/me')} aria-label="Your profile">
            <Avatar user={me} size={34} ring />
            <span className="hide-sm" style={{ display: 'grid', textAlign: 'left', lineHeight: 1.1 }}>
              <b style={{ fontSize: 13 }}>{me.handle}</b>
              <span className="lvl">
                LV {me.level}
                {me.streak > 1 && <span className="streak" style={{ display: 'inline' }}> · 🔥{me.streak}</span>}
              </span>
            </span>
          </button>
        )}
      </div>
    </header>
  );
}

// ---------------- side nav ----------------

function SideNav() {
  const route = useRoute();
  const bubbles = useStore((s) => s.bubbles);
  const unread = useStore((s) => s.unread);
  const me = useStore((s) => s.me);
  const marketBubble = useStore((s) => (route.name === 'market' ? s.markets[route.id]?.bubbleId ?? null : null));
  const list = Object.values(bubbles).sort((a, b) => b.lastActivity - a.lastActivity);
  const item = (on: boolean, ico: string, label: string, path: string, count = 0) => (
    <button className={`nav-item${on ? ' on' : ''}`} onClick={() => go(path)}>
      <span className="ico">{ico}</span>
      {label}
      {count > 0 && <span className="count">{count > 99 ? '99+' : count}</span>}
    </button>
  );
  const bubbleUnread = list.reduce((n, b) => n + (unread[`b:${b.id}`] ?? 0), 0);
  return (
    <nav className="sidenav" aria-label="Main">
      {item(route.name === 'feed' || (route.name === 'market' && !marketBubble), '🔮', 'The floor', '/')}
      {item(route.name === 'bubbles', '🫧', 'Bubbles', '/bubbles', bubbleUnread)}
      {item(route.name === 'leaders', '🏆', 'Leaderboard', '/leaders')}
      {item(route.name === 'profile', '👤', 'Profile', '/me')}
      <button className="btn btn-yes btn-block nav-create" onClick={() => openModal({ kind: 'create' })}>
        + New market
      </button>
      <div className="nav-section">
        <span className="eyebrow">Your bubbles</span>
        <button className="icon-btn" style={{ width: 28, height: 28, fontSize: 14 }} onClick={() => openModal({ kind: 'bubble' })} aria-label="New bubble">
          ＋
        </button>
      </div>
      {list.length === 0 && <p className="dim" style={{ fontSize: 13, padding: '0 12px' }}>No bubbles yet.</p>}
      {list.map((b) => (
        <button key={b.id} className={`nav-item${(route.name === 'bubble' && route.id === b.id) || marketBubble === b.id ? ' on' : ''}`} onClick={() => go(`/b/${b.id}`)}>
          <span className="ico">{b.emoji}</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</span>
          {(unread[`b:${b.id}`] ?? 0) > 0 && <span className="count">{unread[`b:${b.id}`]}</span>}
        </button>
      ))}
      {me && !me.wallet && (
        <button className="nav-wallet" onClick={() => openModal({ kind: 'wallet' })}>
          🔗 Connect wallet
        </button>
      )}
    </nav>
  );
}

function BottomTabs() {
  const route = useRoute();
  const unread = useStore((s) => s.unread);
  const bubbles = useStore((s) => s.bubbles);
  const bubbleUnread = Object.keys(bubbles).reduce((n, id) => n + (unread[`b:${id}`] ?? 0), 0);
  return (
    <nav className="bottom-tabs" aria-label="Main">
      <button className={route.name === 'feed' || route.name === 'market' ? 'on' : ''} onClick={() => go('/')}>
        <span className="ico">🔮</span>Floor
      </button>
      <button className={route.name === 'bubbles' || route.name === 'bubble' ? 'on' : ''} onClick={() => go('/bubbles')}>
        <span className="ico">🫧</span>Bubbles
        {bubbleUnread > 0 && <span className="count">{bubbleUnread}</span>}
      </button>
      <button className="plus" onClick={() => openModal({ kind: 'create' })} aria-label="Create market">
        <span className="ico">＋</span>Create
      </button>
      <button className={route.name === 'leaders' ? 'on' : ''} onClick={() => go('/leaders')}>
        <span className="ico">🏆</span>Ranks
      </button>
      <button className={route.name === 'profile' ? 'on' : ''} onClick={() => go('/me')}>
        <span className="ico">👤</span>Me
      </button>
    </nav>
  );
}

// ---------------- toasts ----------------

const TOAST_EMOJI: Record<string, string> = { win: '🏆', loss: '🫠', badge: '🏅', level: '⭐', info: '🔔', error: '⚠️', success: '✨' };

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} onClick={() => dismissToast(t.id)}>
          <span className="e">{t.kind === 'badge' ? t.title.split(' ')[0] : TOAST_EMOJI[t.kind]}</span>
          <div style={{ minWidth: 0 }}>
            <b>
              {t.kind === 'badge' ? `Badge unlocked: ${t.title.split(' ').slice(1).join(' ')}` : t.title}
              {t.kind === 'win' && t.amount ? ` +${sol(t.amount)}` : ''}
            </b>
            {t.body && <small>{t.body}</small>}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------- shell ----------------

function useServerEffects() {
  useEffect(
    () =>
      onServer((m) => {
        if (m.t !== 'toast') return;
        if (m.kind === 'win') {
          sfx('win');
          party();
        } else if (m.kind === 'level') {
          sfx('level');
          party();
        } else if (m.kind === 'badge') sfx('level');
        else if (m.kind === 'loss') sfx('loss');
      }),
    [],
  );
}

function Page() {
  const route = useRoute();
  switch (route.name) {
    case 'market':
      return <MarketPage id={route.id} />;
    case 'bubbles':
      return <BubbleList />;
    case 'bubble':
      return <BubbleView id={route.id} />;
    case 'leaders':
      return <Leaders />;
    case 'profile':
      return <Profile id={route.id} />;
    default:
      return <Feed />;
  }
}

function LobbyChat() {
  return <Chat room="lobby" title="Live lobby" />;
}

export function App() {
  const auth = useStore((s) => s.auth);
  const conn = useStore((s) => s.conn);
  const chatOpen = useStore((s) => s.chatOpen);
  const lobbyUnread = useStore((s) => s.unread.lobby ?? 0);
  const needsSetup = useStore((s) => s.auth === 'authed' && !!s.me && s.me.onboarded === false);
  const route = useRoute();
  const wasOnline = useRef(false);
  useServerEffects();

  useEffect(() => {
    if (conn === 'online') wasOnline.current = true;
  }, [conn]);
  useEffect(() => setChatOpen(false), [route.name]);

  if (auth === 'unknown') {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <Logo size={56} />
          <p className="mute" style={{ marginTop: 16 }}>{conn === 'offline' ? 'Cannot reach the server. Retrying…' : 'Loading the floor…'}</p>
        </div>
      </div>
    );
  }

  if (auth === 'needs-auth') {
    return (
      <>
        <SignIn />
        <Toasts />
      </>
    );
  }
  if (needsSetup) {
    return (
      <>
        <Setup />
        <Toasts />
      </>
    );
  }

  // market and bubble pages carry their own chat, so the lobby dock steps aside
  const ownChat = route.name === 'market' || route.name === 'bubble';
  return (
    <div className={`shell${ownChat ? ' no-dock' : ''}`}>
      <Floaters count={10} intensity={0.5} chips={false} rings={false} />
      <TopBar />
      <div className="ticker-wrap">
        <Ticker />
      </div>
      <SideNav />
      <main className="main" id="main">
        <Page />
      </main>
      {!ownChat && (
        <aside className="dock" aria-label="Lobby chat">
          <LobbyChat />
        </aside>
      )}
      {!ownChat && (
        <button className="chat-fab" onClick={() => setChatOpen(true)} aria-label="Open lobby chat">
          💬{lobbyUnread > 0 && <span className="count">{lobbyUnread > 99 ? '99+' : lobbyUnread}</span>}
        </button>
      )}
      {chatOpen && (
        <div className="drawer" onMouseDown={(e) => e.target === e.currentTarget && setChatOpen(false)}>
          <div className="sheet">
            <button className="icon-btn" style={{ position: 'absolute', right: 12, top: 10, zIndex: 2 }} onClick={() => setChatOpen(false)} aria-label="Close chat">
              ✕
            </button>
            <LobbyChat />
          </div>
        </div>
      )}
      <BottomTabs />
      <ModalHost />
      <WinOverlay />
      <Toasts />
      <div className="grain" aria-hidden />
      {conn !== 'online' && wasOnline.current && <div className="conn-banner">Reconnecting…</div>}
    </div>
  );
}
