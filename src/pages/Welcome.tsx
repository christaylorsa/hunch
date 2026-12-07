// Sign in (Google, email code or wallet, with the marketing opt-in), then a 3-step setup:
// username → profile picture → bio. A live player card on the left fills in as you go.
import { useCallback, useEffect, useRef, useState } from 'react';
import { START_BALANCE } from '../../shared/game.ts';
import type { AuthConfig } from '../../shared/types.ts';
import { useStore, toast } from '../lib/store.ts';
import { request } from '../lib/socket.ts';
import { party, sfx } from '../lib/fx.ts';
import { Logo } from '../components/ui.tsx';
import { Floaters } from '../components/Floaters.tsx';
import { WalletPicker } from '../components/Modals.tsx';
import { AvatarPreview, BioInput, HandleInput, PicturePicker, useHandleCheck } from '../components/ProfileFields.tsx';

const FLOATERS: { text: string; side: string; pos: React.CSSProperties; r: string }[] = [
  { text: '🚀 $SOL300-YES ◎0.042', side: 'yes', pos: { top: '4%', left: '34%' }, r: '-4deg' },
  { text: '🍕 $PINEAP-NO ◎0.031', side: 'no', pos: { bottom: '4%', left: '3%' }, r: '3deg' },
  { text: '👀 Jay late again?', side: 'yes', pos: { bottom: '6%', left: '36%' }, r: '-2deg' },
  { text: '🌧️ Rain this weekend', side: 'no', pos: { top: '3%', left: '3%' }, r: '2deg' },
  { text: '🎓 $RAIN graduated', side: 'yes', pos: { top: '13%', left: '44%' }, r: '5deg' },
  { text: '🏆 claimed ◎18.40', side: 'yes', pos: { bottom: '3%', left: '54%' }, r: '-5deg' },
  { text: '⚖️ dispute: VOID?', side: 'no', pos: { top: '2%', right: '6%' }, r: '3deg' },
  { text: '🐸 $MEME100-YES', side: 'yes', pos: { bottom: '3%', right: '8%' }, r: '-3deg' },
];

function Backdrop() {
  return (
    <>
      <Floaters count={30} seed={3} intensity={1.4} />
      <div className="floaters" aria-hidden>
        {FLOATERS.map((f, i) => (
          <div key={i} className="floater" style={{ ...f.pos, ['--r' as string]: f.r, animationDelay: `${-i * 2}s` }}>
            {f.text} <span className={`tag tag-${f.side}`}>{f.side}</span>
          </div>
        ))}
      </div>
    </>
  );
}

// ---------------- Google ----------------

interface GsiApi {
  accounts: {
    id: {
      initialize(o: { client_id: string; nonce: string; callback: (r: { credential: string }) => void; use_fedcm_for_prompt?: boolean; ux_mode?: 'popup' }): void;
      renderButton(el: HTMLElement, o: Record<string, unknown>): void;
    };
  };
}
declare global {
  interface Window {
    google?: GsiApi;
  }
}

let gsiLoad: Promise<GsiApi> | null = null;
function loadGsi(): Promise<GsiApi> {
  gsiLoad ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => (window.google ? resolve(window.google) : reject(new Error('Google did not load')));
    s.onerror = () => {
      gsiLoad = null;
      reject(new Error('Could not reach Google'));
    };
    document.head.appendChild(s);
  });
  return gsiLoad;
}

const GoogleG = () => (
  <svg viewBox="0 0 48 48" width="22" height="22" aria-hidden>
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

/** Real Google button (Google's own, rendered in its iframe) when a client ID is set, otherwise the demo stand-in. */
function GoogleSignIn({ cfg, marketing, onDemo, refresh }: { cfg: AuthConfig; marketing: React.RefObject<boolean>; onDemo: () => void; refresh: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    if (!cfg.google) return;
    let live = true;
    loadGsi()
      .then((g) => {
        if (!live || !box.current) return;
        g.accounts.id.initialize({
          client_id: cfg.google!,
          nonce: cfg.googleNonce,
          ux_mode: 'popup',
          use_fedcm_for_prompt: true,
          callback: async (r) => {
            try {
              await request({ t: 'auth:google', credential: r.credential, marketing: marketing.current === true }, 20000);
              sfx('pop');
            } catch (e) {
              toast({ kind: 'error', title: 'Google sign-in failed', body: (e as Error).message });
              refresh(); // the nonce is single-use
            }
          },
        });
        g.accounts.id.renderButton(box.current, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', logo_alignment: 'center', width: Math.min(400, box.current.clientWidth || 360) });
      })
      .catch((e: Error) => live && setFailed(e.message));
    return () => {
      live = false;
    };
  }, [cfg.google, cfg.googleNonce, marketing, refresh]);

  if (cfg.google && !failed) return <div ref={box} className="gsi-box" />;
  if (!cfg.google && !cfg.demo) return null;
  return (
    <button type="button" className="btn-google" onClick={cfg.google ? () => toast({ kind: 'error', title: 'Google is not reachable', body: failed }) : onDemo}>
      <GoogleG />
      Continue with Google
    </button>
  );
}

function GoogleDemo({ marketing, onBack }: { marketing: boolean; onBack: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await request({ t: 'auth:google:demo', email, name, marketing });
      sfx('pop');
    } catch (e) {
      toast({ kind: 'error', title: 'Could not sign in', body: (e as Error).message });
      setBusy(false);
    }
  };
  return (
    <div className="signin-step">
      <button type="button" className="back-link" onClick={onBack}>
        ← Back
      </button>
      <div className="gdemo-head">
        <GoogleG />
        <div>
          <h2 className="modal-title">Continue with Google</h2>
          <p className="demo-note">Demo mode. Real Google sign-in switches on once a Google client ID is added to the server.</p>
        </div>
      </div>
      <div className="field">
        <label htmlFor="gd-name">Name</label>
        <input id="gd-name" className="input" value={name} maxLength={40} autoComplete="name" onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="gd-email">Gmail address</label>
        <input id="gd-email" className="input" type="email" value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
      </div>
      <button type="button" className="btn btn-yes btn-lg btn-block sheen" disabled={busy || !email.includes('@')} onClick={go}>
        {busy ? 'Signing in…' : 'Continue →'}
      </button>
    </div>
  );
}

// ---------------- email code ----------------

function CodeBoxes({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <label className="code-boxes">
      <input
        value={value}
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label="6-digit code"
        maxLength={6}
        disabled={disabled}
        autoFocus
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      />
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className={`cb mono${i === value.length ? ' cur' : ''}${value[i] ? ' on' : ''}`} aria-hidden>
          {value[i] ?? ''}
        </span>
      ))}
    </label>
  );
}

function EmailCode({ email, demoCode, onBack, onResend }: { email: string; demoCode: string | null; onBack: () => void; onResend: () => Promise<void> }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(30);
  const tried = useRef('');
  useEffect(() => {
    const t = setInterval(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  const verify = async (c: string) => {
    if (c.length !== 6 || busy) return;
    tried.current = c;
    setBusy(true);
    try {
      await request({ t: 'auth:email:verify', email, code: c });
      sfx('pop');
    } catch (e) {
      const msg = (e as Error).message;
      toast({ kind: 'error', title: 'Not quite', body: msg });
      setCode('');
      setBusy(false);
      if (/expired|new one/i.test(msg)) setWait(0);
    }
  };
  useEffect(() => {
    if (code.length === 6 && code !== tried.current) verify(code);
  }, [code]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="signin-step">
      <button type="button" className="back-link" onClick={onBack}>
        ← Use something else
      </button>
      <div>
        <h2 className="modal-title">Check your email</h2>
        <p className="modal-sub" style={{ margin: '6px 0 0' }}>
          We sent a 6-digit code to <b>{email}</b>
        </p>
      </div>
      {demoCode && (
        <div className="demo-code">
          <span>
            Demo mode, no email sent. Your code is <b className="mono">{demoCode}</b>
          </span>
          <button type="button" className="btn btn-sm btn-cream" onClick={() => setCode(demoCode)}>
            Fill it
          </button>
        </div>
      )}
      <CodeBoxes value={code} onChange={setCode} disabled={busy} />
      <button type="button" className="btn btn-yes btn-lg btn-block sheen" disabled={busy || code.length !== 6} onClick={() => verify(code)}>
        {busy ? 'Checking…' : 'Sign in →'}
      </button>
      <button
        type="button"
        className="resend"
        disabled={wait > 0}
        onClick={async () => {
          await onResend();
          setWait(30);
          setCode('');
          tried.current = '';
        }}
      >
        {wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
      </button>
    </div>
  );
}

// ---------------- sign in ----------------

export function SignIn() {
  const conn = useStore((s) => s.conn);
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [mode, setMode] = useState<'pick' | 'code' | 'google-demo'>('pick');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<{ email: string; demoCode: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const marketingRef = useRef(false);
  marketingRef.current = marketing;

  const refreshRef = useRef<() => void>(() => {});
  refreshRef.current = () => {
    request<AuthConfig>({ t: 'auth:config' })
      .then(setCfg)
      .catch(() => setTimeout(() => refreshRef.current(), 1500));
  };
  const refresh = useCallback(() => refreshRef.current(), []);
  useEffect(() => {
    if (conn === 'online') refresh();
  }, [conn, refresh]);

  const sendCode = async (to = email) => {
    setBusy(true);
    try {
      const r = await request<{ email: string; demoCode?: string }>({ t: 'auth:email:start', email: to, marketing }, 15000);
      setSent({ email: r.email, demoCode: r.demoCode ?? null });
      setMode('code');
    } catch (e) {
      toast({ kind: 'error', title: 'Code not sent', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
  const ready = conn === 'online' && !!cfg;

  return (
    <div className="onboard">
      <Backdrop />
      <div className="hero">
        <Logo size={44} />
        <h1>
          Call it <br />
          <span className="hl-y">before</span> it <br />
          <span className="hl-n">happens.</span>
        </h1>
        <p className="lede">
          Make a market about <b>anything</b>. Bet YES or NO with friends, trash talk in live chat, and spin up <b>bubbles</b> for private markets only your crew can see.
        </p>
        <div className="feats">
          <span className="chip">🔮 Make any market</span>
          <span className="chip">🫧 Private bubbles</span>
          <span className="chip">💬 Live chat on every call</span>
          <span className="chip">🏆 XP, badges, streaks</span>
        </div>
      </div>

      <div className="join-card">
        {mode === 'code' && sent ? (
          <EmailCode email={sent.email} demoCode={sent.demoCode} onBack={() => setMode('pick')} onResend={() => sendCode(sent.email)} />
        ) : mode === 'google-demo' ? (
          <GoogleDemo marketing={marketing} onBack={() => setMode('pick')} />
        ) : (
          <>
            <div>
              <div className="eyebrow">Start with {START_BALANCE} play SOL</div>
              <h2 className="modal-title" style={{ marginTop: 6 }}>
                Sign in to play
              </h2>
            </div>
            {!ready ? (
              <div className="signin-wait">
                <span className="spin" /> {conn !== 'online' ? 'Connecting…' : 'Loading sign-in…'}
              </div>
            ) : (
              <>
                <GoogleSignIn cfg={cfg} marketing={marketingRef} onDemo={() => setMode('google-demo')} refresh={refresh} />
                {cfg.email !== 'off' && (
                  <form
                    className="email-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (emailOk) sendCode();
                    }}
                  >
                    <input className="input" type="email" placeholder="you@email.com" value={email} autoComplete="email" aria-label="Email" onChange={(e) => setEmail(e.target.value)} />
                    <button className="btn btn-cream" disabled={busy || !emailOk}>
                      {busy ? 'Sending…' : 'Email me a code'}
                    </button>
                  </form>
                )}
                <div className="or">OR USE A WALLET</div>
                <WalletPicker marketing={marketing} />
              </>
            )}
            <label className={`optin${marketing ? ' on' : ''}`}>
              <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
              <span className="box" aria-hidden>
                {marketing ? '✓' : ''}
              </span>
              <span>
                Email me new features, hot markets and prize drops. <span className="dim">Optional, unsubscribe any time.</span>
              </span>
            </label>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------- setup: username → picture → bio ----------------

const STEPS = ['Username', 'Picture', 'Bio'] as const;

export function Setup() {
  const me = useStore((s) => s.me)!;
  const [step, setStep] = useState(0);
  const [handle, setHandle] = useState(me.handle);
  const [avatar, setAvatar] = useState(me.avatar);
  const [color, setColor] = useState(me.color);
  const [bio, setBio] = useState(me.bio ?? '');
  const [busy, setBusy] = useState(false);
  const check = useHandleCheck(handle);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (e) {
      toast({ kind: 'error', title: 'Could not save', body: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const next = async () => {
    if (step === 0) {
      if (check.state !== 'ok') return;
      if (handle !== me.handle && !(await run(() => request({ t: 'profile:update', handle })))) return;
      sfx('tick');
      setStep(1);
    } else if (step === 1) {
      if ((avatar !== me.avatar || color !== me.color) && !(await run(() => request({ t: 'profile:update', avatar, color })))) return;
      sfx('tick');
      setStep(2);
    } else {
      finish(true);
    }
  };

  const finish = async (saveBio: boolean) => {
    const ok = await run(async () => {
      if (saveBio && bio.trim()) await request({ t: 'profile:update', bio });
      await request({ t: 'profile:finish' });
    });
    if (ok) {
      party();
      sfx('win');
      toast({ kind: 'success', title: `Welcome, @${handle}`, body: `${START_BALANCE} play SOL is in your balance. Go call something.` });
    }
  };

  const shownBio = step === 2 ? bio : me.bio;

  return (
    <div className="onboard setup">
      <Backdrop />
      <div className="hero setup-hero">
        <Logo size={36} />
        <div className="player-card" style={{ ['--pc' as string]: color }}>
          <div className="pc-top">
            <span className="eyebrow">Player card</span>
            <span className="pc-lvl mono">LVL 1</span>
          </div>
          <AvatarPreview photo={me.photo} avatar={avatar} color={color} size={120} />
          <div className="pc-handle">@{handle || '…'}</div>
          <p className={`pc-bio${shownBio ? '' : ' blank'}`}>{shownBio || 'Your bio shows here'}</p>
          <div className="pc-stats">
            <span>
              <b className="mono">◎{START_BALANCE}</b>
              <small>play SOL</small>
            </span>
            <span>
              <b className="mono">0</b>
              <small>calls</small>
            </span>
            <span>
              <b className="mono">—</b>
              <small>win rate</small>
            </span>
          </div>
        </div>
      </div>

      <div className="join-card setup-card">
        <div className="steps" aria-label={`Step ${step + 1} of 3`}>
          {STEPS.map((s, i) => (
            <span key={s} className={`st${i === step ? ' cur' : ''}${i < step ? ' done' : ''}`}>
              <i>{i < step ? '✓' : i + 1}</i>
              {s}
            </span>
          ))}
        </div>

        {step === 0 && (
          <div className="signin-step" key="u">
            <div>
              <h2 className="modal-title">Pick a username</h2>
              <p className="modal-sub" style={{ margin: '6px 0 0' }}>
                How people see you in chat and on the leaderboard. You can change it later.
              </p>
            </div>
            <HandleInput value={handle} onChange={setHandle} check={check} onEnter={next} autoFocus />
          </div>
        )}
        {step === 1 && (
          <div className="signin-step" key="p">
            <div>
              <h2 className="modal-title">Add a profile picture</h2>
              <p className="modal-sub" style={{ margin: '6px 0 0' }}>
                Upload a photo or pick a sticker. It shows next to every bet and message.
              </p>
            </div>
            <PicturePicker avatar={avatar} color={color} onAvatar={setAvatar} onColor={setColor} />
          </div>
        )}
        {step === 2 && (
          <div className="signin-step" key="b">
            <div>
              <h2 className="modal-title">Write a short bio</h2>
              <p className="modal-sub" style={{ margin: '6px 0 0' }}>
                One or two lines on your profile. What do you call best?
              </p>
            </div>
            <BioInput value={bio} onChange={setBio} autoFocus />
          </div>
        )}

        <div className="setup-nav">
          {step > 0 && (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setStep(step - 1)}>
              ← Back
            </button>
          )}
          {step > 0 && (
            <button type="button" className="skip" disabled={busy} onClick={() => {
                if (step === 2) return finish(false);
                setAvatar(me.avatar); // nothing picked is saved, so the card goes back to what is stored
                setColor(me.color);
                setStep(2);
              }}>
              Skip
            </button>
          )}
          <button type="button" className="btn btn-yes btn-lg sheen grow" disabled={busy || (step === 0 && check.state !== 'ok')} onClick={next}>
            {busy ? 'Saving…' : step === 2 ? "Let's play →" : 'Continue →'}
          </button>
        </div>
      </div>
    </div>
  );
}
