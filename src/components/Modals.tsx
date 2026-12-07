import { useMemo, useState } from 'react';
import type { Category, Market, Side } from '../../shared/types.ts';
import { CATEGORIES } from '../../shared/types.ts';
import { quoteBuy, suggestTicker, cleanTicker, CREATE_BOND, GRADUATE_POT } from '../../shared/curve.ts';
import { harmCheck } from '../../shared/rules.ts';
import { DAILY_WHEEL, MARKET_EMOJI, STICKERS, BUBBLE_PINK } from '../../shared/game.ts';
import { useStore, closeModal, toast, now as serverNow } from '../lib/store.ts';
import { request } from '../lib/socket.ts';
import { walletOptions, signInWithWallet } from '../lib/wallet.ts';
import { sol, timeLeft } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { burst, party, sfx } from '../lib/fx.ts';
import { Avatar, BotTag, Modal } from './ui.tsx';
import { MarketCard } from './MarketCard.tsx';
import { BioInput, HandleInput, PicturePicker, useHandleCheck } from './ProfileFields.tsx';
import { BetModalBody } from './TradePanel.tsx';

const MIN = 60_000;
const DURATIONS = [
  { label: '15m', ms: 15 * MIN },
  { label: '1h', ms: 60 * MIN },
  { label: '6h', ms: 6 * 60 * MIN },
  { label: '24h', ms: 24 * 60 * MIN },
  { label: '3d', ms: 3 * 24 * 60 * MIN },
  { label: '1w', ms: 7 * 24 * 60 * MIN },
  { label: '30d', ms: 30 * 24 * 60 * MIN },
];

function localInput(t: number) {
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------------- create market ----------------

function CreateMarket({ bubbleId }: { bubbleId?: string }) {
  const me = useStore((s) => s.me);
  const bubbles = useStore((s) => s.bubbles);
  const [question, setQuestion] = useState('');
  const [details, setDetails] = useState('');
  const [emoji, setEmoji] = useState(MARKET_EMOJI[0]);
  const [color, setColor] = useState(STICKERS[0]);
  const [category, setCategory] = useState<Category>(bubbleId ? 'friends' : 'crypto');
  const [dur, setDur] = useState<number | 'custom'>(24 * 60 * MIN);
  const [custom, setCustom] = useState(localInput(Date.now() + 2 * 24 * 60 * MIN));
  const [tickerRaw, setTickerRaw] = useState('');
  const [vis, setVis] = useState<'public' | 'bubble'>(bubbleId ? 'bubble' : 'public');
  const [bid, setBid] = useState<string>(bubbleId ?? Object.keys(bubbles)[0] ?? '');
  const [openSide, setOpenSide] = useState<Side | null>(null);
  const [openAmt, setOpenAmt] = useState('1');
  const [busy, setBusy] = useState(false);

  const endsAt = dur === 'custom' ? new Date(custom).getTime() : serverNow() + dur;
  const q = question.trim();
  const amt = Number(openAmt) || 0;
  const ticker = cleanTicker(tickerRaw) || (q.length >= 3 ? suggestTicker(q) : 'HUNCH');
  const harm = harmCheck(`${q} ${details}`);

  const errors: string[] = [];
  if (q.length > 0 && q.length < 8) errors.push('Make the question a bit longer');
  if (harm) errors.push(harm);
  if (ticker.length < 2) errors.push('Tickers need 2–8 letters or numbers');
  if (!Number.isFinite(endsAt) || endsAt - serverNow() < 5 * MIN) errors.push('Close time must be at least 5 minutes away');
  if (endsAt - serverNow() > 90 * 24 * 60 * MIN) errors.push('Markets can run 90 days at most');
  if (vis === 'bubble' && !bubbles[bid]) errors.push('Pick a bubble (or make one first)');
  if (openSide && amt < 0.01) errors.push('Opening bet must be at least ◎0.01');
  if ((me?.balance ?? 0) < CREATE_BOND + (openSide ? amt : 0)) errors.push(`You need ◎${CREATE_BOND} for the launch bond${openSide ? ' plus your opening bet' : ''}`);

  const preview: Market = useMemo(() => {
    const empty = { yesSupply: 0, noSupply: 0, bonus: 0 };
    const opened = openSide && amt > 0 ? quoteBuy(empty, openSide, amt)?.curves ?? empty : empty;
    return {
      id: 'preview',
      question: q,
      details,
      emoji,
      color,
      category,
      creatorId: me?.id ?? '',
      createdAt: Date.now(),
      endsAt: Number.isFinite(endsAt) ? endsAt : Date.now() + 3600_000,
      visibility: vis,
      bubbleId: vis === 'bubble' ? bid : null,
      ticker,
      ...opened,
      bond: CREATE_BOND,
      graduatedAt: null,
      holders: { yes: opened.yesSupply > 0 ? 1 : 0, no: opened.noSupply > 0 ? 1 : 0 },
      payout: null,
      refund: false,
      volume: 0,
      volume24h: 0,
      traders: 0,
      status: 'open',
      outcome: null,
      resolvedAt: null,
      resolveBy: 0,
      reviews: { up: 0, down: 0 },
      resolution: '',
      creatorHolds: { yes: 0, no: 0 },
      reports: 0,
      flagged: false,
      history: [],
      watching: 0,
      lastTradeAt: Date.now(),
    };
  }, [q, details, emoji, color, category, endsAt, vis, bid, ticker, openSide, amt, me?.id]);

  const launch = async () => {
    if (busy || errors.length || q.length < 8) return;
    setBusy(true);
    try {
      const r = await request<{ marketId: string }>({
        t: 'market:create',
        question: q,
        details: details.trim(),
        emoji,
        color,
        category,
        endsAt,
        visibility: vis,
        bubbleId: vis === 'bubble' ? bid : null,
        ticker,
        openSide,
        openAmount: openSide ? amt : 0,
      });
      party();
      sfx('level');
      toast({ kind: 'success', title: '🚀 Market launched', body: vis === 'bubble' ? `Live in ${bubbles[bid]?.name}` : 'It is live on the floor. Share it!' });
      closeModal();
      go(`/m/${r.marketId}`);
    } catch (e) {
      toast({ kind: 'error', title: 'Could not launch', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h2 className="modal-title">Launch a market 🚀</h2>
      <p className="modal-sub">Ask a yes-or-no question. Two tokens get minted, YES and NO.</p>
      <div className="create">
        <div className="create-form">
          <div className="field">
            <label htmlFor="q">
              Question <span className="mono">{q.length}/120</span>
            </label>
            <input id="q" className="input input-big" placeholder="Will it rain on Saturday?" value={question} maxLength={120} onChange={(e) => setQuestion(e.target.value)} autoFocus />
          </div>
          <div className="field">
            <span className="label">Cover</span>
            <div className="emoji-grid">
              {MARKET_EMOJI.map((e) => (
                <button key={e} className={emoji === e ? 'on' : ''} onClick={() => setEmoji(e)} aria-label={`Emoji ${e}`}>
                  {e}
                </button>
              ))}
            </div>
            <div className="swatches">
              {STICKERS.map((c) => (
                <button key={c} className={color === c ? 'on' : ''} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Colour ${c}`} />
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label">Category</span>
            <div className="opts">
              {CATEGORIES.map((c) => (
                <button key={c.id} className={`chip${category === c.id ? ' on' : ''}`} onClick={() => setCategory(c.id)}>
                  {c.emoji} {c.label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label">
              Trading closes in <span className="mono">{Number.isFinite(endsAt) ? timeLeft(endsAt - serverNow()) : '—'}</span>
            </span>
            <div className="opts">
              {DURATIONS.map((d) => (
                <button key={d.label} className={`chip${dur === d.ms ? ' on' : ''}`} onClick={() => setDur(d.ms)}>
                  {d.label}
                </button>
              ))}
              <button className={`chip${dur === 'custom' ? ' on' : ''}`} onClick={() => setDur('custom')}>
                📅 Pick
              </button>
            </div>
            {dur === 'custom' && <input type="datetime-local" className="input" value={custom} min={localInput(Date.now() + 5 * MIN)} onChange={(e) => setCustom(e.target.value)} />}
          </div>
          <div className="field">
            <span className="label">Who can see it</span>
            <div className="vis">
              <button className={vis === 'public' ? 'on' : ''} onClick={() => setVis('public')}>
                <b>🌍 Everyone</b>
                <small>Live on the main floor</small>
              </button>
              <button className={vis === 'bubble' ? 'on' : ''} onClick={() => setVis('bubble')}>
                <b>🫧 A bubble</b>
                <small>Only your group sees it</small>
              </button>
            </div>
            {vis === 'bubble' &&
              (Object.keys(bubbles).length ? (
                <select className="input" value={bid} onChange={(e) => setBid(e.target.value)} aria-label="Bubble">
                  {Object.values(bubbles).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.emoji} {b.name}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="warn" style={{ margin: 0 }}>You are not in a bubble yet. Make one from the Bubbles tab.</p>
              ))}
          </div>
          <details className="more">
            <summary>More options</summary>
          <div className="field">
            <label htmlFor="d">Rules (optional)</label>
            <textarea id="d" className="input" placeholder="How will you decide? e.g. 'Counts if at least 1mm falls at the airport.'" value={details} maxLength={400} onChange={(e) => setDetails(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="tk">
              Token ticker <span className="mono">${ticker}-YES · ${ticker}-NO</span>
            </label>
            <input id="tk" className="input" style={{ fontFamily: 'var(--f-mono)', textTransform: 'uppercase', letterSpacing: '.06em' }} placeholder={q.length >= 3 ? suggestTicker(q) : 'RAIN'} value={tickerRaw} maxLength={8} onChange={(e) => setTickerRaw(cleanTicker(e.target.value))} />
            <span className="dim small">Two tokens get minted, one per outcome, each on its own bonding curve.</span>
          </div>
          <div className="field">
            <span className="label">Open with a bet (optional)</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className={`btn btn-sm ${openSide === 'yes' ? 'btn-yes' : 'btn-ghost'}`} onClick={() => setOpenSide(openSide === 'yes' ? null : 'yes')}>
                YES
              </button>
              <button className={`btn btn-sm ${openSide === 'no' ? 'btn-no' : 'btn-ghost'}`} onClick={() => setOpenSide(openSide === 'no' ? null : 'no')}>
                NO
              </button>
              {openSide && <input className="input" style={{ height: 34, maxWidth: 120, fontFamily: 'var(--f-mono)' }} inputMode="decimal" value={openAmt} onChange={(e) => setOpenAmt(e.target.value.replace(/[^0-9.]/g, ''))} aria-label="Opening bet in SOL" />}
            </div>
          </div>
          </details>
        </div>
        <div className="create-preview">
          <span className="eyebrow">Live preview</span>
          <MarketCard market={preview} now={serverNow()} preview />
          {errors.map((e) => (
            <div key={e} className="warn">
              {e}
            </div>
          ))}
          <button className="btn btn-yes btn-lg btn-block" disabled={busy || q.length < 8 || errors.length > 0} onClick={launch}>
            {busy ? 'Launching…' : 'LAUNCH MARKET 🚀'}
          </button>
          <p className="fine">
            ◎{CREATE_BOND} bond, returned if the pot hits ◎{vis === 'bubble' ? GRADUATE_POT.bubble : GRADUATE_POT.public}. You earn 1% of every trade and make the final call (YES, NO or VOID) within 24h of close. Traders rate your call.
          </p>
        </div>
      </div>
    </>
  );
}

// ---------------- people picker ----------------

function PeoplePicker({ selected, onToggle, exclude }: { selected: string[]; onToggle: (id: string) => void; exclude: string[] }) {
  const users = useStore((s) => s.users);
  const [q, setQ] = useState('');
  const list = useMemo(
    () =>
      Object.values(users)
        .filter((u) => !exclude.includes(u.id))
        .filter((u) => u.handle.toLowerCase().includes(q.toLowerCase().replace('@', '')))
        .sort((a, b) => Number(b.online && !b.isBot) - Number(a.online && !a.isBot) || Number(a.isBot) - Number(b.isBot) || a.handle.localeCompare(b.handle))
        .slice(0, 60),
    [users, q, exclude],
  );
  return (
    <div className="field">
      <input className="input" placeholder="Search @handle" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
      <div className="user-pick">
        {list.length === 0 && <p className="mute" style={{ padding: 10, margin: 0 }}>No one by that name yet. Share the invite code instead.</p>}
        {list.map((u) => (
          <button key={u.id} className={selected.includes(u.id) ? 'on' : ''} onClick={() => onToggle(u.id)}>
            <Avatar user={u} size={30} dot />
            <span>@{u.handle}</span>
            <BotTag user={u} />
            <span className="dim" style={{ fontSize: 12 }}>
              Lv {u.level}
            </span>
            <span className="check">{selected.includes(u.id) ? '✓' : ''}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const BUBBLE_EMOJI = ['🫧', '🍻', '🔥', '🎯', '👑', '🦄', '🏀', '💼', '🎮', '🌶️', '🐸', '🚀'];

function CreateBubble() {
  const me = useStore((s) => s.me);
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('🫧');
  const color = BUBBLE_PINK;
  const [members, setMembers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const toggle = (id: string) => setMembers((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const create = async () => {
    setBusy(true);
    try {
      const r = await request<{ bubbleId: string }>({ t: 'bubble:create', name, emoji, color, members });
      burst('yes');
      sfx('pop');
      closeModal();
      go(`/b/${r.bubbleId}`);
    } catch (e) {
      toast({ kind: 'error', title: 'Could not create bubble', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div>
        <h2 className="modal-title">Blow a bubble 🫧</h2>
        <p className="modal-sub" style={{ margin: 0 }}>A private room for your crew: chat, share markets, run bubble-only bets.</p>
      </div>
      <div className="field">
        <label htmlFor="bn">Name</label>
        <input id="bn" className="input input-big" placeholder="Friday Degens" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <span className="label">Vibe</span>
        <div className="emoji-grid">
          {BUBBLE_EMOJI.map((e) => (
            <button key={e} className={emoji === e ? 'on' : ''} onClick={() => setEmoji(e)}>
              {e}
            </button>
          ))}
        </div>
      </div>
      <div>
        <span className="label" style={{ marginBottom: 8 }}>
          Add people <span className="mono">{members.length} picked</span>
        </span>
        <PeoplePicker selected={members} onToggle={toggle} exclude={me ? [me.id] : []} />
      </div>
      <button className="btn btn-cream btn-lg btn-block" disabled={busy || name.trim().length < 2} onClick={create}>
        {busy ? 'Blowing…' : 'Create bubble'}
      </button>
      <p className="fine">You also get an invite code to share with anyone.</p>
    </div>
  );
}

function AddMembers({ bubbleId }: { bubbleId: string }) {
  const bubble = useStore((s) => s.bubbles[bubbleId]);
  const [members, setMembers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  if (!bubble) return <p className="mute">Bubble not found.</p>;
  const toggle = (id: string) => setMembers((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const add = async () => {
    setBusy(true);
    try {
      await request({ t: 'bubble:add', bubbleId, userIds: members });
      sfx('pop');
      closeModal();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not add', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div>
        <h2 className="modal-title">Add to {bubble.name}</h2>
        <p className="modal-sub" style={{ margin: 0 }}>
          Or share code <b className="mono" style={{ color: 'var(--cream)' }}>{bubble.code}</b>
        </p>
      </div>
      <PeoplePicker selected={members} onToggle={toggle} exclude={bubble.members} />
      <button className="btn btn-cream btn-lg btn-block" disabled={busy || !members.length} onClick={add}>
        Add {members.length || ''} {members.length === 1 ? 'person' : 'people'}
      </button>
    </div>
  );
}

// ---------------- daily drop wheel ----------------

const WHEEL_COLORS = ['#C8F135', '#FF4F8B', '#FFD23F', '#8FB8FF', '#FF8A2A', '#7CF2C9', '#F5EFE2'];

function DailyDrop() {
  const me = useStore((s) => s.me);
  const [spinning, setSpinning] = useState(false);
  const [angle, setAngle] = useState(0);
  const [won, setWon] = useState<number | null>(null);
  const n = DAILY_WHEEL.length;
  const seg = 360 / n;
  const nextAt = me?.lastDaily ? me.lastDaily + 20 * 3600_000 : 0;
  const ready = !nextAt || serverNow() >= nextAt;

  const spin = async () => {
    if (spinning || !ready) return;
    setSpinning(true);
    try {
      const r = await request<{ amount: number }>({ t: 'daily:claim' });
      const idx = Math.max(0, DAILY_WHEEL.findIndex((s) => s.amount === r.amount));
      // land the middle of the winning segment under the top pin, with some wobble
      const wobble = (Math.random() - 0.5) * seg * 0.6;
      const target = 360 * 6 + (360 - (idx * seg + seg / 2)) + wobble;
      setAngle((a) => a - (a % 360) + target);
      const ticks = setInterval(() => sfx('tick'), 120);
      setTimeout(() => {
        clearInterval(ticks);
        setWon(r.amount);
        setSpinning(false);
        sfx('win');
        party();
      }, 4300);
    } catch (e) {
      setSpinning(false);
      toast({ kind: 'error', title: 'No drop yet', body: (e as Error).message });
    }
  };

  const r = 100;
  return (
    <div style={{ textAlign: 'center' }}>
      <h2 className="modal-title">Daily drop 🎁</h2>
      <p className="modal-sub">Spin once a day for free play SOL. Keep the streak alive for a badge.</p>
      <div className="wheel-wrap">
        <div className="wheel-pin" />
        <svg className="wheel" viewBox="-104 -104 208 208" style={{ transform: `rotate(${angle}deg)` }} aria-hidden>
          {DAILY_WHEEL.map((s, i) => {
            const a0 = ((i * seg - 90) * Math.PI) / 180;
            const a1 = (((i + 1) * seg - 90) * Math.PI) / 180;
            const mid = (((i + 0.5) * seg - 90) * Math.PI) / 180;
            return (
              <g key={i}>
                <path d={`M0,0 L${r * Math.cos(a0)},${r * Math.sin(a0)} A${r},${r} 0 0 1 ${r * Math.cos(a1)},${r * Math.sin(a1)} Z`} fill={WHEEL_COLORS[i % WHEEL_COLORS.length]} stroke="#000" strokeWidth="3" />
                <text x={64 * Math.cos(mid)} y={64 * Math.sin(mid)} fill="#0F0D0B" fontFamily="Unbounded" fontWeight="900" fontSize="15" textAnchor="middle" dominantBaseline="middle" transform={`rotate(${(i + 0.5) * seg} ${64 * Math.cos(mid)} ${64 * Math.sin(mid)})`}>
                  {s.amount}
                </text>
              </g>
            );
          })}
          <circle r={r} fill="none" stroke="#000" strokeWidth="5" />
        </svg>
        <div className="wheel-hub">{won !== null ? <span className="gold-t">+◎{won}</span> : '◎'}</div>
      </div>
      {won !== null ? (
        <>
          <p className="display" style={{ fontSize: 22, margin: '0 0 6px' }}>
            You won <span className="gold-t">{sol(won)}</span>
          </p>
          <p className="mute" style={{ margin: '0 0 16px' }}>🔥 {me?.streak ?? 1} day streak · come back tomorrow</p>
          <button className="btn btn-cream btn-block" onClick={closeModal}>
            Let&apos;s go
          </button>
        </>
      ) : (
        <button className="btn btn-gold btn-lg btn-block" disabled={spinning || !ready} onClick={spin}>
          {spinning ? 'Spinning…' : ready ? 'SPIN' : `Next spin in ${timeLeft(nextAt - serverNow())}`}
        </button>
      )}
    </div>
  );
}

// ---------------- wallet ----------------

export function WalletPicker({ onDone, marketing = false }: { onDone?: () => void; marketing?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const opts = walletOptions();
  const connect = async (o: (typeof opts)[number]) => {
    setBusy(o.id);
    try {
      const signedIn = useStore.getState().auth === 'authed';
      const pk = await signInWithWallet(o, marketing);
      if (signedIn) toast({ kind: 'success', title: 'Wallet connected', body: `${pk.slice(0, 4)}…${pk.slice(-4)} is linked to your account.` });
      onDone?.();
    } catch (e) {
      const msg = (e as Error).message || 'Wallet request was cancelled';
      toast({ kind: 'error', title: 'Wallet not connected', body: /reject|cancel|denied/i.test(msg) ? 'You cancelled the request.' : msg });
    } finally {
      setBusy(null);
    }
  };
  // official logos from the Solana wallet-adapter packages
  const logos: Record<string, string> = { phantom: '/wallets/phantom.svg', solflare: '/wallets/solflare.svg', backpack: '/wallets/backpack.png' };
  return (
    <div className="wallets">
      {opts.map((o) =>
        o.provider ? (
          <button key={o.id} onClick={() => connect(o)} disabled={!!busy}>
            <img className={`wi ${o.id}`} src={logos[o.id]} alt="" width={34} height={34} />
            {o.name}
            <span className="r">{busy === o.id ? 'Check your wallet…' : 'Detected'}</span>
          </button>
        ) : (
          <a key={o.id} href={o.installUrl} target="_blank" rel="noreferrer">
            <img className={`wi ${o.id}`} src={logos[o.id]} alt="" width={34} height={34} />
            {o.name}
            <span className="r">Install ↗</span>
          </a>
        ),
      )}
      <p className="fine">You only sign a message to prove the wallet is yours. No transaction, no fees.</p>
    </div>
  );
}

function WalletModal() {
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div>
        <h2 className="modal-title">Connect a wallet</h2>
        <p className="modal-sub" style={{ margin: 0 }}>Keeps your account, XP and badges tied to your Solana wallet so you can sign in anywhere.</p>
      </div>
      <WalletPicker onDone={closeModal} />
    </div>
  );
}

// ---------------- profile edit ----------------

function EditProfile() {
  const me = useStore((s) => s.me)!;
  const [handle, setHandle] = useState(me.handle);
  const [avatar, setAvatar] = useState(me.avatar);
  const [color, setColor] = useState(me.color);
  const [bio, setBio] = useState(me.bio ?? '');
  const [marketing, setMarketing] = useState(me.marketing);
  const [busy, setBusy] = useState(false);
  const check = useHandleCheck(handle);
  const save = async () => {
    setBusy(true);
    try {
      await request({ t: 'profile:update', handle, avatar, color, bio });
      if (marketing !== me.marketing) await request({ t: 'profile:marketing', optIn: marketing });
      sfx('pop');
      closeModal();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not save', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <h2 className="modal-title">Edit profile</h2>
      <div className="field">
        <span className="label">Username</span>
        <HandleInput value={handle} onChange={setHandle} check={check} />
      </div>
      <PicturePicker avatar={avatar} color={color} onAvatar={setAvatar} onColor={setColor} />
      <div className="field">
        <span className="label">Bio</span>
        <BioInput value={bio} onChange={setBio} />
      </div>
      <label className={`optin${marketing ? ' on' : ''}`}>
        <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
        <span className="box" aria-hidden>
          {marketing ? '✓' : ''}
        </span>
        <span>
          Email me new features, hot markets and prize drops{me.email ? <> at <b>{me.email}</b></> : null}. <span className="dim">Unsubscribe any time.</span>
        </span>
      </label>
      <button className="btn btn-cream btn-lg btn-block" disabled={busy || check.state === 'bad' || check.state === 'checking' || handle.length < 3} onClick={save}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}

export function ModalHost() {
  const modal = useStore((s) => s.modal);
  if (!modal) return null;
  switch (modal.kind) {
    case 'create':
      return (
        <Modal onClose={closeModal} wide label="Create a market">
          <CreateMarket bubbleId={modal.bubbleId} />
        </Modal>
      );
    case 'bet':
      return (
        <Modal onClose={closeModal} label="Place a bet">
          <BetModalBody marketId={modal.marketId} side={modal.side} amount={modal.amount} tail={modal.tail} />
        </Modal>
      );
    case 'bubble':
      return (
        <Modal onClose={closeModal} label="Create a bubble">
          <CreateBubble />
        </Modal>
      );
    case 'add':
      return (
        <Modal onClose={closeModal} label="Add people">
          <AddMembers bubbleId={modal.bubbleId} />
        </Modal>
      );
    case 'daily':
      return (
        <Modal onClose={closeModal} label="Daily drop">
          <DailyDrop />
        </Modal>
      );
    case 'wallet':
      return (
        <Modal onClose={closeModal} label="Connect wallet">
          <WalletModal />
        </Modal>
      );
    case 'profile':
      return (
        <Modal onClose={closeModal} label="Edit profile">
          <EditProfile />
        </Modal>
      );
  }
}
