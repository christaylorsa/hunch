// HTTP (static build) + WebSocket server for Hunch.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { Core, GameError, emptyDB, type DB, type Target } from './core.ts';
import { Sim } from './sim.ts';
import { walletMessage, verifyWalletSignature, verifyGoogleIdToken, emailCode, sameCode } from './auth.ts';
import { normalizeEmail } from './core.ts';
import { mailLive, sendCode } from './mail.ts';
import { sniffImage } from './images.ts';
import type { AuthConfig, Envelope, ServerMsg } from '../shared/types.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DATA_DIR = process.env.DATA_DIR ?? path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const PORT = Number(process.env.PORT ?? 4321);
const SIM_ON = process.env.SIM !== '0';
/** Extra allowed browser origins (comma separated). Same-host origins are always allowed. */
const ALLOWED_ORIGINS = new Set((process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
/** Set when running behind a reverse proxy, so the client IP comes from X-Forwarded-For. */
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
/** Google Identity Services client ID (console.cloud.google.com → Credentials → OAuth client, type Web). */
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID ?? '').trim();
/**
 * Demo sign-ins for local testing: with no mail key the email code is shown on screen, and with no
 * Google client ID a stand-in Google sheet signs you in. Never set this on a public server.
 */
const DEMO_AUTH = process.env.DEMO_AUTH === '1';

const LIMIT = {
  connsPerIp: 12,
  signupsPerIpPerHour: 10,
  codesPerIpPer10Min: 8,
  codesPerEmailPerHour: 5,
  codeGapMs: 30_000, // between codes to one address
  codeTtlMs: 10 * 60_000,
  codeTries: 5,
  photoBytes: 150 * 1024,
  photoPx: 1024,
  photoGapMs: 3000,
  smallMsg: 16 * 1024, // everything except a photo upload
  roomsPerConn: 24,
  burst: 40, // messages
  refillPerSec: 20,
  nonceTtlMs: 5 * 60_000,
};

// ---------- persistence ----------

function loadDB(): DB | null {
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (raw?.version === 2 && raw.users && raw.markets) return raw as DB;
  } catch {
    /* missing or unreadable: start fresh */
  }
  return null;
}

function saveDB(db: DB) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}

// ---------- connections ----------

interface Conn {
  ws: WebSocket;
  ip: string;
  domain: string; // host the page was served from, written into the wallet sign-in message
  uid: string | null;
  rooms: Set<string>; // market rooms this socket is watching
  nonce: { value: string; message: string; exp: number } | null;
  googleNonce: string | null;
  alive: boolean;
  budget: number; // token bucket rate limit
  warned: boolean;
}

const conns = new Set<Conn>();
const connsByIp = new Map<string, number>();
const signupLog = new Map<string, number[]>(); // ip -> new account times
const codeLogIp = new Map<string, number[]>(); // ip -> email codes sent
const codeLogEmail = new Map<string, number[]>(); // email -> email codes sent
const codes = new Map<string, { code: string; exp: number; tries: number; marketing: boolean }>(); // email -> live code (memory only)
const lastPhoto = new Map<string, number>();

function clientIp(req: http.IncomingMessage): string {
  if (TRUST_PROXY) {
    const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/** Same-host pages always pass. Requests with no Origin (curl, native apps) pass too: tokens live in localStorage, never cookies, so there is nothing ambient to hijack. */
function originAllowed(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** Sliding-window counter. `record` false only peeks. */
function underLimit(log: Map<string, number[]>, key: string, windowMs: number, max: number, record: boolean, now = Date.now()): boolean {
  const recent = (log.get(key) ?? []).filter((t) => now - t < windowMs);
  const ok = recent.length < max;
  if (ok && record) recent.push(now);
  if (recent.length) log.set(key, recent);
  else log.delete(key);
  return ok;
}
const canSignup = (ip: string) => underLimit(signupLog, ip, 3_600_000, LIMIT.signupsPerIpPerHour, false);
const noteSignup = (ip: string) => underLimit(signupLog, ip, 3_600_000, Infinity, true);

function authConfig(c: Conn): AuthConfig {
  c.googleNonce = randomBytes(16).toString('hex');
  return {
    google: GOOGLE_CLIENT_ID || null,
    googleNonce: c.googleNonce,
    email: mailLive ? 'live' : DEMO_AUTH ? 'demo' : 'off',
    demo: DEMO_AUTH,
  };
}

// ---------- profile pictures ----------

function removePhotos(uid: string) {
  for (const ext of ['jpg', 'png', 'webp']) fs.rmSync(path.join(PHOTO_DIR, `${uid}.${ext}`), { force: true });
}

function savePhoto(uid: string, data: unknown): string | null {
  if (!/^[A-Za-z0-9]{1,24}$/.test(uid)) throw new GameError('Unknown user');
  if (data === null) {
    removePhotos(uid);
    return null;
  }
  const now = Date.now();
  if (now - (lastPhoto.get(uid) ?? 0) < LIMIT.photoGapMs) throw new GameError('One picture at a time. Try again in a few seconds');
  lastPhoto.set(uid, now);
  const m = typeof data === 'string' ? /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data) : null;
  if (!m) throw new GameError('Use a JPG, PNG or WebP picture');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > LIMIT.photoBytes) throw new GameError('That picture is too big');
  const img = sniffImage(buf);
  if (!img) throw new GameError('Use a JPG, PNG or WebP picture');
  if (img.w < 32 || img.h < 32 || img.w > LIMIT.photoPx || img.h > LIMIT.photoPx) throw new GameError('Pictures need to be between 32 and 1024 pixels');
  fs.mkdirSync(PHOTO_DIR, { recursive: true });
  removePhotos(uid);
  const file = path.join(PHOTO_DIR, `${uid}.${img.ext}`);
  fs.writeFileSync(`${file}.tmp`, buf);
  fs.renameSync(`${file}.tmp`, file);
  return `/p/${uid}.${img.ext}?v=${now.toString(36)}`;
}

function send(c: Conn, data: string) {
  if (c.ws.readyState === WebSocket.OPEN) c.ws.send(data);
}

const existing = loadDB();
const core = new Core(existing ?? emptyDB(), emit);
const sim = new Sim(core);
if (!existing) {
  console.log('[hunch] fresh database, seeding demo world');
  sim.seed();
  saveDB(core.db);
}

function emit(target: Target, msg: ServerMsg) {
  const data = JSON.stringify(msg);
  if (target.kind === 'all') {
    for (const c of conns) if (c.uid) send(c, data);
    return;
  }
  if (target.kind === 'users') {
    const ids = new Set(target.ids);
    for (const c of conns) if (c.uid && ids.has(c.uid)) send(c, data);
    return;
  }
  if (target.kind === 'market') {
    const m = core.db.markets[target.marketId];
    if (!m) return;
    for (const c of conns) if (c.uid && core.canSeeMarket(c.uid, m)) send(c, data);
    return;
  }
  const { room, except } = target;
  if (room === 'lobby') {
    for (const c of conns) if (c.uid && c.uid !== except) send(c, data);
  } else if (room.startsWith('b:')) {
    const members = new Set(core.bubbleMembers(room));
    for (const c of conns) if (c.uid && members.has(c.uid) && c.uid !== except) send(c, data);
  } else {
    for (const c of conns) if (c.uid && c.rooms.has(room) && c.uid !== except && core.canAccessRoom(c.uid, room)) send(c, data);
  }
}

function refreshWatchers(marketId: string) {
  let n = 0;
  for (const c of conns) if (c.rooms.has(`m:${marketId}`)) n++;
  core.setWatchers(marketId, n);
}

let presenceTimer: NodeJS.Timeout | null = null;
function schedulePresence() {
  if (presenceTimer) return;
  presenceTimer = setTimeout(() => {
    presenceTimer = null;
    const online = new Set<string>();
    for (const c of conns) if (c.uid) online.add(c.uid);
    core.online = online;
    emit({ kind: 'all' }, { t: 'presence', online: [...online] });
  }, 300);
}

function signIn(c: Conn, uid: string, token: string) {
  if (c.uid && c.uid !== uid) {
    // switching accounts on one socket: drop the old account's market rooms
    const old = [...c.rooms];
    c.rooms.clear();
    for (const room of old) refreshWatchers(room.slice(2));
  }
  c.uid = uid;
  core.online.add(uid);
  send(c, JSON.stringify({ t: 'snapshot', data: core.snapshotFor(uid), token } satisfies ServerMsg));
  schedulePresence();
}

/** Shared end of every sign-in: bots refused, new accounts counted against the network's limit, session issued. */
function finishLogin(c: Conn, r: { user: { id: string; isBot: boolean }; created: boolean }) {
  if (r.user.isBot) throw new GameError('That account cannot sign in here');
  if (r.created) noteSignup(c.ip);
  signIn(c, r.user.id, core.issueToken(r.user.id));
  return { userId: r.user.id, created: r.created };
}

async function handle(c: Conn, m: Envelope): Promise<unknown> {
  // ---- auth (no session required) ----
  if (m.t === 'auth:config') return authConfig(c);
  if (m.t === 'auth:email:start') {
    const email = normalizeEmail(m.email);
    if (!email) throw new GameError('That email does not look right');
    if (!mailLive && !DEMO_AUTH) throw new GameError('Email sign-in is not switched on yet. Use Google or a wallet');
    const now = Date.now();
    const prev = codes.get(email);
    if (prev && prev.exp - LIMIT.codeTtlMs + LIMIT.codeGapMs > now) throw new GameError('Code already sent. Wait 30 seconds before asking again');
    if (!underLimit(codeLogIp, c.ip, 600_000, LIMIT.codesPerIpPer10Min, true, now)) throw new GameError('Too many codes from this network. Try again in a few minutes');
    if (!underLimit(codeLogEmail, email, 3_600_000, LIMIT.codesPerEmailPerHour, true, now)) throw new GameError('Too many codes for that email. Try again later');
    const code = emailCode();
    codes.set(email, { code, exp: now + LIMIT.codeTtlMs, tries: 0, marketing: m.marketing === true });
    if (!mailLive) return { email, demoCode: code };
    try {
      await sendCode(email, code);
    } catch (e) {
      codes.delete(email);
      console.error('[hunch] mail failed', (e as Error).message);
      throw new GameError('Could not send the email. Try again in a minute');
    }
    return { email };
  }
  if (m.t === 'auth:email:verify') {
    const email = normalizeEmail(m.email);
    const entry = email ? codes.get(email) : undefined;
    if (!email || !entry || entry.exp < Date.now()) throw new GameError('That code has expired. Ask for a new one');
    const code = String(m.code ?? '').replace(/\D/g, '');
    if (!sameCode(code, entry.code)) {
      if (++entry.tries >= LIMIT.codeTries) {
        codes.delete(email);
        throw new GameError('Too many wrong codes. Ask for a new one');
      }
      throw new GameError(`Wrong code. ${LIMIT.codeTries - entry.tries} tries left`);
    }
    codes.delete(email);
    return finishLogin(c, core.emailLogin(email, { marketing: entry.marketing, mayCreate: canSignup(c.ip) }));
  }
  if (m.t === 'auth:google') {
    if (!GOOGLE_CLIENT_ID) throw new GameError('Google sign-in is not set up on this server');
    const nonce = c.googleNonce;
    c.googleNonce = null; // one token per nonce
    if (!nonce) throw new GameError('Sign-in expired, try again');
    const id = await verifyGoogleIdToken(m.credential, { clientId: GOOGLE_CLIENT_ID, nonce });
    if (!id) throw new GameError('Google sign-in did not check out. Try again');
    return finishLogin(c, core.googleLogin(id, { marketing: m.marketing === true, mayCreate: canSignup(c.ip) }));
  }
  if (m.t === 'auth:google:demo') {
    if (GOOGLE_CLIENT_ID || !DEMO_AUTH) throw new GameError('Demo sign-in is off on this server');
    const email = normalizeEmail(m.email);
    if (!email) throw new GameError('That email does not look right');
    const name = typeof m.name === 'string' ? m.name.slice(0, 40) : '';
    return finishLogin(c, core.googleLogin({ sub: `demo:${email}`, email, name }, { marketing: m.marketing === true, mayCreate: canSignup(c.ip) }));
  }
  if (m.t === 'auth:resume') {
    const u = core.userByToken(m.token);
    if (!u || u.isBot) throw new GameError('Session expired');
    signIn(c, u.id, String(m.token));
    return { userId: u.id };
  }
  if (m.t === 'auth:nonce') {
    const value = randomBytes(16).toString('hex');
    const message = walletMessage(value, c.domain, new Date().toISOString());
    c.nonce = { value, message, exp: Date.now() + LIMIT.nonceTtlMs };
    return { nonce: value, message };
  }
  if (m.t === 'auth:wallet') {
    const n = c.nonce;
    c.nonce = null; // one attempt per nonce
    if (!n || m.nonce !== n.value || Date.now() > n.exp) throw new GameError('Sign-in expired, try again');
    const pubkey = String(m.pubkey ?? '');
    if (!verifyWalletSignature(pubkey, String(m.signature ?? ''), n.message)) throw new GameError('Wallet signature did not check out');
    return finishLogin(c, core.walletLogin(pubkey, c.uid, { marketing: m.marketing === true, mayCreate: canSignup(c.ip) }));
  }

  if (!c.uid) throw new GameError('Not signed in');
  const uid = c.uid;

  switch (m.t) {
    case 'profile:update':
      core.updateProfile(uid, { handle: m.handle, avatar: m.avatar, color: m.color, bio: m.bio });
      return null;
    case 'profile:check':
      return core.checkHandle(uid, m.handle);
    case 'profile:photo': {
      const photo = savePhoto(uid, m.data);
      core.setPhoto(uid, photo);
      return { photo };
    }
    case 'profile:marketing':
      core.setMarketing(uid, m.optIn === true);
      return null;
    case 'profile:finish':
      // the starter bubble greets you by name, so it waits until the username is picked
      if (core.finishOnboarding(uid) && SIM_ON) sim.welcome(uid);
      return null;
    case 'market:create': {
      const mk = core.createMarket(uid, m);
      return { marketId: mk.id };
    }
    case 'trade:buy': {
      const t = core.buy(uid, m.marketId, m.side, m.amount, { expectedTokens: m.expectedTokens, maxSlippage: m.maxSlippage, tail: m.tail });
      return { trade: t };
    }
    case 'trade:sell':
      return { trade: core.sell(uid, m.marketId, m.side, m.tokens, { minProceeds: m.minProceeds }) };
    case 'claim':
      return { amount: core.claim(uid, m.marketId) };
    case 'market:holders':
      return core.holdersOf(uid, m.marketId);
    case 'market:resolve':
      core.resolve(uid, m.marketId, m.outcome);
      return null;
    case 'market:review':
      core.review(uid, m.marketId, m.verdict);
      return null;
    case 'market:report':
      core.report(uid, m.marketId);
      return null;
    case 'room:join': {
      const room = String(m.room);
      const messages = core.roomHistory(uid, room);
      if (room.startsWith('m:')) {
        if (!c.rooms.has(room) && c.rooms.size >= LIMIT.roomsPerConn) {
          // keep the newest rooms: drop the oldest one this socket joined
          const oldest = c.rooms.values().next().value as string;
          c.rooms.delete(oldest);
          refreshWatchers(oldest.slice(2));
        }
        c.rooms.add(room);
        refreshWatchers(room.slice(2));
        const mid = room.slice(2);
        return { messages, trades: core.db.trades.filter((t) => t.marketId === mid).slice(-60) };
      }
      return { messages };
    }
    case 'room:leave': {
      const room = String(m.room);
      if (c.rooms.delete(room) && room.startsWith('m:')) refreshWatchers(room.slice(2));
      return null;
    }
    case 'chat:send': {
      const msg = core.postChat(uid, String(m.room), m.text, typeof m.ref === 'string' ? m.ref : null);
      if (SIM_ON) sim.onHumanMessage(msg);
      return null;
    }
    case 'chat:react':
      core.react(uid, String(m.room), m.msgId, String(m.emoji));
      return null;
    case 'bubble:create':
      return { bubbleId: core.createBubble(uid, m).id };
    case 'bubble:add':
      core.addToBubble(uid, m.bubbleId, m.userIds ?? []);
      return null;
    case 'bubble:join':
      return { bubbleId: core.joinBubble(uid, String(m.code ?? '')).id };
    case 'bubble:leave':
      core.leaveBubble(uid, m.bubbleId);
      return null;
    case 'daily:claim':
      return { amount: core.claimDaily(uid) };
    case 'typing':
      if (typeof m.room === 'string' && core.canAccessRoom(uid, m.room) && (!m.room.startsWith('m:') || c.rooms.has(m.room))) emit({ kind: 'room', room: m.room, except: uid }, { t: 'typing', room: m.room, userId: uid });
      return null;
    default:
      throw new GameError('Unknown request');
  }
}

// ---------- http ----------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

// No inline scripts, no framing, and no third-party code except Google's sign-in script when it is
// switched on. Wallet extensions inject outside the page's CSP.
const GSI = GOOGLE_CLIENT_ID ? ' https://accounts.google.com/gsi/' : '';
const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': [
    "default-src 'self'",
    `script-src 'self'${GSI && ' https://accounts.google.com/gsi/client'}`,
    `style-src 'self' 'unsafe-inline'${GSI && ' https://accounts.google.com/gsi/style'}`,
    `frame-src${GSI || " 'none'"}`,
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ws: wss:${GSI}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  // Google's sign-in popup needs to talk back to this window
  'cross-origin-opener-policy': GOOGLE_CLIENT_ID ? 'same-origin-allow-popups' : 'same-origin',
};

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  const photo = /^\/p\/([A-Za-z0-9]{1,24})\.(jpg|png|webp)$/.exec(url.pathname);
  if (photo) {
    const file = path.join(PHOTO_DIR, `${photo[1]}.${photo[2]}`);
    if (!fs.existsSync(file)) {
      res.writeHead(404, { 'cache-control': 'no-store' }).end();
      return;
    }
    res.writeHead(200, {
      'content-type': photo[2] === 'jpg' ? 'image/jpeg' : `image/${photo[2]}`,
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'public, max-age=604800', // the URL carries a version, so a new picture is a new URL
    });
    fs.createReadStream(file).pipe(res);
    return;
  }
  let rel: string;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let file = path.normalize(path.join(DIST, rel));
  // the trailing separator matters: '/dist-old/x' must not pass as being inside '/dist'
  if (file !== DIST && !file.startsWith(DIST + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(503, { 'content-type': 'text/plain' }).end('Build missing. Run: npm run build');
    return;
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'cache-control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 220 * 1024, // a profile picture; every other message is held to LIMIT.smallMsg below
  perMessageDeflate: false, // avoids zip-bomb style memory blowups
  verifyClient: ({ req }, done) => {
    if (!originAllowed(req)) return done(false, 403, 'Origin not allowed');
    if ((connsByIp.get(clientIp(req)) ?? 0) >= LIMIT.connsPerIp) return done(false, 429, 'Too many connections');
    done(true);
  },
});

wss.on('connection', (ws, req) => {
  const ip = clientIp(req);
  const domain = String(req.headers.host ?? 'hunch').slice(0, 100);
  const c: Conn = { ws, ip, domain, uid: null, rooms: new Set(), nonce: null, googleNonce: null, alive: true, budget: LIMIT.burst, warned: false };
  conns.add(c);
  connsByIp.set(ip, (connsByIp.get(ip) ?? 0) + 1);
  ws.on('pong', () => (c.alive = true));
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    const text = String(raw);
    // only a signed-in photo upload may be large
    if (text.length > LIMIT.smallMsg && (!c.uid || !text.startsWith('{"t":"profile:photo"'))) return;
    let m: Envelope;
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (m.id !== undefined && !Number.isSafeInteger(m.id)) return;
    if (--c.budget < 0) {
      // flood: refuse instead of dropping silently, so the client shows a reason rather than timing out
      if (m.id !== undefined && !c.warned) send(c, JSON.stringify({ t: 'ack', id: m.id, ok: false, error: 'Slow down a little' } satisfies ServerMsg));
      c.warned = true;
      return;
    }
    handle(c, m).then(
      (data) => {
        if (m.id !== undefined) send(c, JSON.stringify({ t: 'ack', id: m.id, ok: true, data } satisfies ServerMsg));
      },
      (e) => {
        const error = e instanceof GameError ? e.message : 'Something went wrong';
        if (!(e instanceof GameError)) console.error('[hunch]', m.t, e);
        if (m.id !== undefined) send(c, JSON.stringify({ t: 'ack', id: m.id, ok: false, error } satisfies ServerMsg));
      },
    );
  });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => {
    conns.delete(c);
    const n = (connsByIp.get(ip) ?? 1) - 1;
    if (n <= 0) connsByIp.delete(ip);
    else connsByIp.set(ip, n);
    for (const room of c.rooms) if (room.startsWith('m:')) refreshWatchers(room.slice(2));
    schedulePresence();
  });
});

// refill rate-limit budgets, ping dead sockets
setInterval(() => {
  for (const c of conns) {
    c.budget = Math.min(LIMIT.burst, c.budget + LIMIT.refillPerSec);
    c.warned = false;
  }
}, 1000);
setInterval(() => {
  for (const c of conns) {
    if (!c.alive) {
      c.ws.terminate();
      continue;
    }
    c.alive = false;
    c.ws.ping();
  }
}, 30_000);

/** A throw inside a timer would kill the process. Log it and keep serving. */
function every(ms: number, name: string, fn: () => void) {
  setInterval(() => {
    try {
      fn();
    } catch (e) {
      console.error(`[hunch] ${name} failed`, e);
    }
  }, ms);
}
every(2000, 'tick', () => core.tick());
every(30_000, 'volume', () => core.refreshVolume24h());
every(3_600_000, 'sessions', () => {
  core.purgeSessions();
  const now = Date.now();
  for (const log of [signupLog, codeLogIp, codeLogEmail]) for (const [k, list] of log) if (!list.some((t) => now - t < 3_600_000)) log.delete(k);
  for (const [email, entry] of codes) if (entry.exp < now) codes.delete(email);
  for (const [uid, t] of lastPhoto) if (now - t > 60_000) lastPhoto.delete(uid);
});
setInterval(() => {
  if (core.dirty) {
    core.dirty = false;
    try {
      saveDB(core.db);
    } catch (e) {
      console.error('[hunch] save failed', e);
      core.dirty = true;
    }
  }
}, 3000);

if (SIM_ON) sim.start();

function shutdown() {
  try {
    saveDB(core.db);
  } finally {
    process.exit(0);
  }
}
process.on('uncaughtException', (e) => console.error('[hunch] uncaught', e));
process.on('unhandledRejection', (e) => console.error('[hunch] unhandled rejection', e));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, () => {
  console.log(`[hunch] live on http://localhost:${PORT}  (demo traders ${SIM_ON ? 'on' : 'off'})`);
  console.log(`[hunch] sign-in: email ${mailLive ? 'live' : DEMO_AUTH ? 'DEMO (codes shown on screen)' : 'off'}, Google ${GOOGLE_CLIENT_ID ? 'live' : DEMO_AUTH ? 'DEMO' : 'off'}, wallets live`);
});
