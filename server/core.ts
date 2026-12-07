// Authoritative game state: users, markets, trades, chat, bubbles.
// Pure in-memory logic; index.ts wires it to sockets and disk.
import { randomBytes } from 'node:crypto';
import { quoteBuy, quoteSell, chance, tokenPrice, pot, settle, cleanTicker, suggestTicker, CREATE_BOND, GRADUATE_POT, TRADE_FEE, type Side } from '../shared/curve.ts';
import { START_BALANCE, XP, levelFromXp, BADGE_MAP, DAILY_WHEEL, DAY_MS, STICKERS, AVATARS, MARKET_EMOJI, BUBBLE_PINK } from '../shared/game.ts';
import { CATEGORIES } from '../shared/types.ts';
import { RESOLVE_WINDOW_MS, REPORTS_TO_HIDE, REVIEW_MIN_STAKE, REPORT_MIN_BETS, harmCheck, outcomeLabel, repTier, type Outcome, type Verdict } from '../shared/rules.ts';
import { createHash } from 'node:crypto';
import type { PublicUser, PrivateUser, Market, Position, Trade, ChatMessage, Bubble, Snapshot, ServerMsg, Category, Holder } from '../shared/types.ts';

export class GameError extends Error {}

export interface UserRec extends Omit<PrivateUser, 'online' | 'level' | 'google' | 'marketing'> {
  googleSub: string | null; // Google account id ("sub" claim)
  marketingOptIn: { at: number; email: string | null } | null; // consent record: when, and the address it was given for
  createdAt: number;
  chatCount: number;
  chatXpWindow: number; // minute bucket
  chatXpCount: number;
  lastChatAt: number;
}

export interface MarketRec extends Omit<Market, 'watching' | 'traders' | 'creatorHolds' | 'reports'> {
  traderIds: string[];
  reporterIds: string[];
}

export interface DB {
  version: 2;
  users: Record<string, UserRec>;
  markets: Record<string, MarketRec>;
  positions: Record<string, Position>; // key `${marketId}:${userId}`
  trades: Trade[];
  rooms: Record<string, ChatMessage[]>;
  bubbles: Record<string, Bubble>;
  tokens: Record<string, SessionRec>; // sha256(session token) -> session (raw tokens are never stored)
}

export interface SessionRec {
  uid: string;
  exp: number;
}

export type Target =
  | { kind: 'all' }
  | { kind: 'users'; ids: string[] }
  | { kind: 'market'; marketId: string } // everyone allowed to see it
  | { kind: 'room'; room: string; except?: string };

export type Emit = (target: Target, msg: ServerMsg) => void;

export const LIMITS = {
  minBet: 0.01,
  maxBet: 1000,
  questionMin: 8,
  questionMax: 120,
  detailsMax: 400,
  chatMax: 500,
  bubbleNameMax: 32,
  bubbleMaxMembers: 50,
  minDurationMs: 5 * 60 * 1000,
  maxDurationMs: 90 * DAY_MS,
  historyMax: 600,
  roomMax: { lobby: 300, market: 300, bubble: 500 },
  tradesMax: 5000,
  sessionTtlMs: 30 * DAY_MS,
  sessionsPerUser: 5,
  createCooldownMs: 20_000, // humans: one market per 20s
  openMarketsPerCreator: 20,
  bubbleCooldownMs: 10_000,
  bubblesOwned: 20,
  bioMax: 160,
  bioLines: 4,
};

const RESERVED_HANDLES = new Set(['hunch', 'admin', 'admins', 'mod', 'mods', 'moderator', 'support', 'official', 'system', 'team', 'staff', 'root']);

/** Own-property lookup. Ids come from the network, and `__proto__` or `constructor` must never resolve to something. */
export function own<T>(rec: Record<string, T>, key: unknown): T | undefined {
  return typeof key === 'string' && Object.hasOwn(rec, key) ? rec[key] : undefined;
}

// Control characters, zero-width spaces and bidi overrides (used to spoof text). ZWJ stays so emoji sequences survive.
const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;

/** Strips invisible and spoofing characters, squashes whitespace and caps the length by characters, not UTF-16 units. */
export function cleanText(raw: unknown, max: number, multiline = false): string {
  let s = String(raw ?? '').normalize('NFC').replace(INVISIBLE, '');
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  return [...s.trim()].slice(0, max).join('').trim();
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Rounds prizes down to the micro-SOL so the sum of claims can never exceed the pot. */
function floor6(n: number): number {
  return Math.floor(n * 1e6 + 1e-6) / 1e6;
}

export function newId(bytes = 6): string {
  return randomBytes(bytes).toString('base64url').replace(/[-_]/g, 'x');
}

function round(n: number, dp = 6): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const HIDDEN = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;

/** Lower-cased, trimmed email, or null if it does not look like one. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const e = raw.normalize('NFC').trim().toLowerCase();
  return e.length <= 254 && !HIDDEN.test(e) && EMAIL.test(e) ? e : null;
}

/** A starting username from an email or a name: "chris.taylor@x.com" → "christaylor". */
export function handleFrom(raw: string): string {
  return raw.split('@')[0].normalize('NFKD').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16);
}

function cleanHandle(raw: unknown): string {
  return String(raw ?? '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16);
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function emptyDB(): DB {
  return { version: 2, users: {}, markets: {}, positions: {}, trades: [], rooms: { lobby: [] }, bubbles: {}, tokens: {} };
}

export class Core {
  db: DB;
  emit: Emit;
  online = new Set<string>();
  watchers = new Map<string, number>(); // marketId -> connection count in its room
  dirty = false;
  private lastCreate = new Map<string, number>(); // uid -> last market launch (rate limit, memory only)
  private lastBubble = new Map<string, number>();

  constructor(db: DB, emit: Emit = () => {}) {
    this.db = db;
    this.emit = emit;
    this.migrate();
  }

  /** Older saves stored raw session tokens as keys. Hash them in place. */
  private migrate() {
    const now = Date.now();
    for (const [key, val] of Object.entries(this.db.tokens ?? {})) {
      if (typeof val === 'string') {
        delete this.db.tokens[key];
        this.db.tokens[hashToken(key)] = { uid: val, exp: now + LIMITS.sessionTtlMs };
        this.dirty = true;
      }
    }
    // accounts made before email/Google sign-in and profile setup existed count as set up
    for (const u of Object.values(this.db.users)) {
      if (u.onboarded === undefined) {
        Object.assign(u, { email: null, googleSub: null, marketingOptIn: null, photo: null, bio: '', onboarded: true });
        this.dirty = true;
      }
    }
  }

  // ---------- views ----------

  toPublic(u: UserRec): PublicUser {
    return {
      id: u.id,
      handle: u.handle,
      avatar: u.avatar,
      color: u.color,
      photo: u.photo,
      bio: u.bio,
      wallet: u.wallet,
      xp: u.xp,
      level: levelFromXp(u.xp),
      badges: u.badges,
      streak: u.streak,
      stats: u.stats,
      isBot: u.isBot,
      online: u.isBot || this.online.has(u.id),
      rep: u.rep,
    };
  }

  toPrivate(u: UserRec): PrivateUser {
    return {
      ...this.toPublic(u),
      balance: round(u.balance, 4),
      lastDaily: u.lastDaily,
      email: u.email,
      google: !!u.googleSub,
      marketing: !!u.marketingOptIn,
      onboarded: u.onboarded,
    };
  }

  toMarket(m: MarketRec): Market {
    const { traderIds, reporterIds, ...rest } = m;
    const cp = this.db.positions[`${m.id}:${m.creatorId}`];
    return {
      ...rest,
      traders: traderIds.length,
      watching: this.watchers.get(m.id) ?? 0,
      creatorHolds: { yes: round(cp?.yes ?? 0, 2), no: round(cp?.no ?? 0, 2) },
      reports: reporterIds.length,
    };
  }

  user(id: string): UserRec {
    const u = own(this.db.users, id);
    if (!u) throw new GameError('Unknown user');
    return u;
  }

  market(id: string): MarketRec {
    const m = own(this.db.markets, id);
    if (!m) throw new GameError('Market not found');
    return m;
  }

  /** Bubble markets: members of the bubble. */
  isMember(uid: string, m: MarketRec): boolean {
    if (m.visibility === 'public') return true;
    const b = m.bubbleId ? own(this.db.bubbles, m.bubbleId) : undefined;
    return !!b && b.members.includes(uid);
  }

  /** Members, plus anyone who put money in before leaving the bubble, so they can still see, sell and claim. */
  canSeeMarket(uid: string, m: MarketRec): boolean {
    if (this.isMember(uid, m)) return true;
    const p = own(this.db.positions, `${m.id}:${uid}`);
    return !!p && p.spent > 0;
  }

  canAccessRoom(uid: string, room: unknown): boolean {
    if (typeof room !== 'string') return false;
    if (room === 'lobby') return true;
    if (room.startsWith('m:')) {
      const m = own(this.db.markets, room.slice(2));
      return !!m && this.canSeeMarket(uid, m);
    }
    if (room.startsWith('b:')) {
      const b = own(this.db.bubbles, room.slice(2));
      return !!b && b.members.includes(uid);
    }
    return false;
  }

  /** Users who receive every message in a room (bubbles: all members; others: subscribers decided by index). */
  bubbleMembers(room: string): string[] {
    return room.startsWith('b:') ? own(this.db.bubbles, room.slice(2))?.members ?? [] : [];
  }

  snapshotFor(uid: string): Snapshot {
    const me = this.user(uid);
    const markets = Object.values(this.db.markets).filter((m) => this.canSeeMarket(uid, m));
    const visible = new Set(markets.map((m) => m.id));
    const bubbles = Object.values(this.db.bubbles).filter((b) => b.members.includes(uid));
    const rooms: Record<string, ChatMessage[]> = { lobby: (this.db.rooms.lobby ?? []).slice(-80) };
    for (const b of bubbles) rooms[`b:${b.id}`] = (this.db.rooms[`b:${b.id}`] ?? []).slice(-120);
    return {
      me: this.toPrivate(me),
      users: Object.values(this.db.users).map((u) => this.toPublic(u)),
      markets: markets.map((m) => this.toMarket(m)),
      positions: Object.values(this.db.positions).filter((p) => p.userId === uid),
      trades: this.db.trades.filter((t) => visible.has(t.marketId)).slice(-80),
      bubbles,
      rooms,
      serverTime: Date.now(),
    };
  }

  roomHistory(uid: string, room: string): ChatMessage[] {
    if (!this.canAccessRoom(uid, room)) throw new GameError('No access to that chat');
    return (this.db.rooms[room] ?? []).slice(-120);
  }

  // ---------- accounts ----------

  private uniqueHandle(base: string): string {
    let h = cleanHandle(base);
    if (RESERVED_HANDLES.has(h.toLowerCase())) h = '';
    if (h.length < 3) h = `${pick(['anon', 'degen', 'seer', 'caller'])}${Math.floor(Math.random() * 9000 + 1000)}`;
    const taken = new Set(Object.values(this.db.users).map((u) => u.handle.toLowerCase()));
    let out = h;
    while (taken.has(out.toLowerCase())) out = `${h.slice(0, 12)}${Math.floor(Math.random() * 9000 + 1000)}`;
    return out;
  }

  createUser(opts: { handle?: string; wallet?: string | null; email?: string | null; googleSub?: string | null; marketing?: boolean; onboarded?: boolean; isBot?: boolean; avatar?: string; color?: string; balance?: number; now?: number }): UserRec {
    const now = opts.now ?? Date.now();
    const u: UserRec = {
      id: newId(),
      handle: this.uniqueHandle(opts.handle ?? ''),
      avatar: opts.avatar ?? pick(AVATARS),
      color: opts.color ?? pick(STICKERS),
      wallet: opts.wallet ?? null,
      email: opts.email ?? null,
      googleSub: opts.googleSub ?? null,
      marketingOptIn: opts.marketing ? { at: now, email: opts.email ?? null } : null,
      photo: null,
      bio: '',
      onboarded: opts.onboarded ?? true,
      xp: 0,
      badges: [],
      streak: 0,
      stats: { bets: 0, wins: 0, losses: 0, volume: 0, pnl: 0, created: 0 },
      isBot: !!opts.isBot,
      rep: { up: 0, down: 0, calls: 0 },
      balance: opts.balance ?? START_BALANCE,
      lastDaily: 0,
      createdAt: now,
      chatCount: 0,
      chatXpWindow: 0,
      chatXpCount: 0,
      lastChatAt: 0,
    };
    this.db.users[u.id] = u;
    this.dirty = true;
    this.emit({ kind: 'all' }, { t: 'user', user: this.toPublic(u) });
    return u;
  }

  /** New session. Only the hash is stored, each user keeps their newest few, and they expire after 30 idle days. */
  issueToken(uid: string, now = Date.now()): string {
    const token = randomBytes(32).toString('base64url');
    this.db.tokens[hashToken(token)] = { uid, exp: now + LIMITS.sessionTtlMs };
    const mine = Object.entries(this.db.tokens).filter(([, s]) => s.uid === uid).sort((a, b) => b[1].exp - a[1].exp);
    for (const [key] of mine.slice(LIMITS.sessionsPerUser)) delete this.db.tokens[key];
    this.dirty = true;
    return token;
  }

  /** Resumes a session and slides its expiry forward. */
  userByToken(token: unknown, now = Date.now()): UserRec | null {
    if (typeof token !== 'string' || token.length < 20 || token.length > 128) return null;
    const key = hashToken(token);
    const s = own(this.db.tokens, key);
    if (!s) return null;
    if (s.exp < now) {
      delete this.db.tokens[key];
      this.dirty = true;
      return null;
    }
    s.exp = now + LIMITS.sessionTtlMs;
    this.dirty = true;
    return own(this.db.users, s.uid) ?? null;
  }

  purgeSessions(now = Date.now()) {
    for (const [key, s] of Object.entries(this.db.tokens)) {
      if (s.exp < now || !own(this.db.users, s.uid)) {
        delete this.db.tokens[key];
        this.dirty = true;
      }
    }
  }

  /**
   * Signature already verified. Signs into the wallet's account, links the wallet to the signed-in
   * account, or (unless `mayCreate` is false) opens a new account that still has to pick a username.
   */
  walletLogin(pubkey: string, currentUid: string | null, opts: { marketing?: boolean; mayCreate?: boolean } = {}): { user: UserRec; created: boolean } {
    pubkey = String(pubkey);
    const existing = Object.values(this.db.users).find((u) => u.wallet === pubkey);
    if (existing) return { user: existing, created: false };
    const current = currentUid ? own(this.db.users, currentUid) : undefined;
    if (current && !current.wallet) {
      current.wallet = pubkey;
      this.dirty = true;
      this.broadcastUser(current);
      return { user: current, created: false };
    }
    if (opts.mayCreate === false) throw new GameError('Too many new accounts from this network. Try again in an hour');
    const user = this.createUser({ handle: `${pubkey.slice(0, 4)}${pubkey.slice(-4)}`, wallet: pubkey, marketing: opts.marketing, onboarded: false });
    return { user, created: true };
  }

  /** Email code already checked. Signs into the account with that email, or opens a new one. */
  emailLogin(rawEmail: string, opts: { marketing?: boolean; mayCreate?: boolean } = {}): { user: UserRec; created: boolean } {
    const email = normalizeEmail(rawEmail);
    if (!email) throw new GameError('That email does not look right');
    const existing = Object.values(this.db.users).find((u) => u.email === email);
    if (existing) {
      if (existing.isBot) throw new GameError('That account cannot sign in here');
      if (opts.marketing) this.setMarketing(existing.id, true);
      return { user: existing, created: false };
    }
    if (opts.mayCreate === false) throw new GameError('Too many new accounts from this network. Try again in an hour');
    const user = this.createUser({ handle: handleFrom(email), email, marketing: opts.marketing, onboarded: false });
    return { user, created: true };
  }

  /**
   * Google ID token already verified. Matches on the Google account id, then on the verified email
   * (so someone who signed up by email and later taps Google lands in the same account).
   */
  googleLogin(id: { sub: string; email: string | null; name?: string }, opts: { marketing?: boolean; mayCreate?: boolean } = {}): { user: UserRec; created: boolean } {
    const sub = String(id.sub ?? '');
    if (!sub || sub.length > 255) throw new GameError('Google sign-in failed');
    const email = id.email ? normalizeEmail(id.email) : null;
    let user = Object.values(this.db.users).find((u) => u.googleSub === sub);
    if (!user && email) {
      user = Object.values(this.db.users).find((u) => u.email === email);
      if (user && !user.googleSub && !user.isBot) {
        user.googleSub = sub;
        this.dirty = true;
      }
    }
    if (user) {
      if (user.isBot) throw new GameError('That account cannot sign in here');
      if (opts.marketing) this.setMarketing(user.id, true);
      return { user, created: false };
    }
    if (opts.mayCreate === false) throw new GameError('Too many new accounts from this network. Try again in an hour');
    const fresh = this.createUser({ handle: handleFrom(id.name || email || ''), email, googleSub: sub, marketing: opts.marketing, onboarded: false });
    return { user: fresh, created: true };
  }

  /** Marketing consent: records when it was given and for which address; opting out clears it. */
  setMarketing(uid: string, optIn: boolean, now = Date.now()) {
    const u = this.user(uid);
    if (optIn === !!u.marketingOptIn) return;
    u.marketingOptIn = optIn ? { at: now, email: u.email } : null;
    this.dirty = true;
    this.emit({ kind: 'users', ids: [uid] }, { t: 'me', me: this.toPrivate(u) });
  }

  /** Live check for the username step. */
  checkHandle(uid: string, raw: unknown): { ok: boolean; handle: string; reason: string } {
    const h = cleanHandle(raw);
    const no = (reason: string) => ({ ok: false, handle: h, reason });
    if (h.length < 3) return no('3–16 letters, numbers or _');
    if (RESERVED_HANDLES.has(h.toLowerCase())) return no('That one is reserved');
    if (Object.values(this.db.users).some((o) => o.id !== uid && o.handle.toLowerCase() === h.toLowerCase())) return no('Taken. Try another');
    return { ok: true, handle: h, reason: '' };
  }

  /** Photo file already written by the server. `url` null removes it and the emoji avatar shows again. */
  setPhoto(uid: string, url: string | null) {
    const u = this.user(uid);
    u.photo = url;
    this.dirty = true;
    this.broadcastUser(u);
  }

  /** True the first time, so the server can run the welcome (starter bubble) once the username is real. */
  finishOnboarding(uid: string): boolean {
    const u = this.user(uid);
    if (u.onboarded) return false;
    u.onboarded = true;
    this.dirty = true;
    this.broadcastUser(u);
    return true;
  }

  updateProfile(uid: string, patch: { handle?: string; avatar?: string; color?: string; bio?: string }): UserRec {
    const u = this.user(uid);
    if (patch.handle !== undefined) {
      const h = cleanHandle(patch.handle);
      if (h.length < 3) throw new GameError('Usernames need 3–16 letters, numbers or _');
      if (RESERVED_HANDLES.has(h.toLowerCase())) throw new GameError('That username is reserved');
      const clash = Object.values(this.db.users).some((o) => o.id !== uid && o.handle.toLowerCase() === h.toLowerCase());
      if (clash) throw new GameError('That username is taken');
      u.handle = h;
    }
    if (patch.bio !== undefined) {
      const lines = cleanText(patch.bio, LIMITS.bioMax, true).split('\n');
      u.bio = (lines.length > LIMITS.bioLines ? [...lines.slice(0, LIMITS.bioLines - 1), lines.slice(LIMITS.bioLines - 1).join(' ')] : lines).join('\n');
    }
    if (patch.avatar !== undefined) {
      if (!AVATARS.includes(patch.avatar)) throw new GameError('Pick an avatar from the list');
      u.avatar = patch.avatar;
    }
    if (patch.color !== undefined) {
      if (!STICKERS.includes(patch.color)) throw new GameError('Pick a colour from the list');
      u.color = patch.color;
    }
    this.dirty = true;
    this.broadcastUser(u);
    return u;
  }

  private broadcastUser(u: UserRec) {
    this.emit({ kind: 'all' }, { t: 'user', user: this.toPublic(u) });
    this.emit({ kind: 'users', ids: [u.id] }, { t: 'me', me: this.toPrivate(u) });
  }

  // ---------- progression ----------

  addXp(u: UserRec, amount: number) {
    if (amount <= 0) return;
    const before = levelFromXp(u.xp);
    u.xp += amount;
    const after = levelFromXp(u.xp);
    if (!u.isBot) this.emit({ kind: 'users', ids: [u.id] }, { t: 'toast', kind: 'xp', title: `+${amount} XP`, body: '', amount });
    if (after > before && !u.isBot) {
      this.emit({ kind: 'users', ids: [u.id] }, { t: 'toast', kind: 'level', title: `Level ${after}!`, body: 'You levelled up', amount: after });
    }
  }

  award(u: UserRec, badgeId: string) {
    if (u.badges.includes(badgeId) || !BADGE_MAP[badgeId]) return;
    u.badges.push(badgeId);
    const b = BADGE_MAP[badgeId];
    if (!u.isBot) this.emit({ kind: 'users', ids: [u.id] }, { t: 'toast', kind: 'badge', title: `${b.emoji} ${b.name}`, body: b.how });
  }

  // ---------- markets ----------

  createMarket(
    uid: string,
    input: { question: string; details: string; emoji: string; color: string; category: Category; endsAt: number; visibility: 'public' | 'bubble'; bubbleId: string | null; ticker: string; openSide: Side | null; openAmount: number },
    now = Date.now(),
  ): MarketRec {
    const u = this.user(uid);
    const rawQuestion = cleanText(input.question, LIMITS.questionMax + 1);
    if (rawQuestion.length < LIMITS.questionMin) throw new GameError('Make the question a bit longer');
    if (rawQuestion.length > LIMITS.questionMax) throw new GameError(`Keep the question under ${LIMITS.questionMax} characters`);
    const question = rawQuestion;
    const details = cleanText(input.details, LIMITS.detailsMax, true);
    const harm = harmCheck(`${question} ${details}`);
    if (harm) throw new GameError(harm);
    if (!CATEGORIES.some((c) => c.id === input.category)) throw new GameError('Pick a category');
    const endsAt = Number(input.endsAt);
    if (!Number.isFinite(endsAt) || endsAt - now < LIMITS.minDurationMs) throw new GameError('Markets need to run at least 5 minutes');
    if (endsAt - now > LIMITS.maxDurationMs) throw new GameError('Markets can run 90 days at most');
    let bubbleId: string | null = null;
    if (input.visibility === 'bubble') {
      const b = own(this.db.bubbles, input.bubbleId);
      if (!b || !b.members.includes(uid)) throw new GameError('Pick one of your bubbles');
      bubbleId = b.id;
    } else if (input.visibility !== 'public') throw new GameError('Pick who can see it');
    const ticker = cleanTicker(String(input.ticker ?? '')) || suggestTicker(question);
    if (ticker.length < 2) throw new GameError('Tickers need 2–8 letters or numbers');
    // Validate the opening bet before anything is charged, so a bad bet never leaves a half-made market behind.
    const openSide = input.openSide === 'yes' || input.openSide === 'no' ? input.openSide : null;
    if (input.openSide && !openSide) throw new GameError('Pick YES or NO for your opening bet');
    const openAmount = openSide ? round(Number(input.openAmount), 4) : 0;
    if (openSide && (!Number.isFinite(openAmount) || openAmount < LIMITS.minBet)) throw new GameError(`Opening bet must be at least ${LIMITS.minBet} SOL`);
    if (openAmount > LIMITS.maxBet) throw new GameError(`Maximum buy is ${LIMITS.maxBet} SOL`);
    if (!u.isBot) {
      const last = this.lastCreate.get(uid) ?? 0;
      if (now - last < LIMITS.createCooldownMs) throw new GameError(`Easy, one market every ${LIMITS.createCooldownMs / 1000} seconds`);
      const open = Object.values(this.db.markets).filter((x) => x.creatorId === uid && x.status !== 'resolved').length;
      if (open >= LIMITS.openMarketsPerCreator) throw new GameError(`You have ${open} markets waiting on a result. Call some before launching more`);
    }
    if (u.balance + 1e-9 < CREATE_BOND + openAmount) throw new GameError(`You need ${CREATE_BOND} SOL for the launch bond${openAmount ? ' plus your opening bet' : ''}`);

    u.balance = round(u.balance - CREATE_BOND);
    if (!u.isBot) this.lastCreate.set(uid, now);
    const m: MarketRec = {
      id: newId(),
      question,
      details,
      emoji: MARKET_EMOJI.includes(input.emoji) ? input.emoji : '🔮',
      color: STICKERS.includes(input.color) ? input.color : pick(STICKERS),
      category: input.category,
      creatorId: uid,
      createdAt: now,
      endsAt,
      visibility: bubbleId ? 'bubble' : 'public',
      bubbleId,
      ticker,
      yesSupply: 0,
      noSupply: 0,
      bonus: 0,
      bond: CREATE_BOND,
      graduatedAt: null,
      holders: { yes: 0, no: 0 },
      payout: null,
      refund: false,
      volume: 0,
      volume24h: 0,
      traderIds: [],
      status: 'open',
      outcome: null,
      resolvedAt: null,
      resolveBy: endsAt + RESOLVE_WINDOW_MS,
      resolution: '',
      reviews: { up: 0, down: 0 },
      flagged: false,
      reporterIds: [],
      history: [],
      lastTradeAt: now,
    };
    this.pushHistory(m, now);
    this.db.markets[m.id] = m;
    u.stats.created++;
    this.addXp(u, XP.create);
    this.award(u, 'creator');
    this.dirty = true;
    this.emit({ kind: 'market', marketId: m.id }, { t: 'market', market: this.toMarket(m) });
    if (bubbleId) this.postSystem(`b:${bubbleId}`, uid, 'market', '', m.id, now);
    else if (!u.isBot) this.postSystem('lobby', uid, 'market', '', m.id, now);
    if (openSide && openAmount > 0) this.buy(uid, m.id, openSide, openAmount, {}, now);
    this.broadcastUser(u);
    return m;
  }

  graduateTarget(m: MarketRec): number {
    return m.visibility === 'bubble' ? GRADUATE_POT.bubble : GRADUATE_POT.public;
  }

  private position(marketId: string, userId: string): Position {
    const key = `${marketId}:${userId}`;
    let p = this.db.positions[key];
    if (!p) {
      p = { marketId, userId, yes: 0, no: 0, spent: 0, received: 0, settled: false, prize: 0, claimed: false, review: null };
      this.db.positions[key] = p;
    }
    return p;
  }

  private pushHistory(m: MarketRec, now: number) {
    m.history.push([now, round(chance(m), 4), round(tokenPrice(m, 'yes'), 6), round(tokenPrice(m, 'no'), 6)]);
    if (m.history.length > LIMITS.historyMax) {
      const half = Math.floor(m.history.length / 2);
      const older = m.history.slice(0, half).filter((_, i) => i % 2 === 0);
      m.history = older.concat(m.history.slice(half));
    }
  }

  private assertTradable(uid: string, m: MarketRec, now: number, action: 'buy' | 'sell') {
    if (!this.canSeeMarket(uid, m)) throw new GameError('Market not found');
    if (action === 'buy' && !this.isMember(uid, m)) throw new GameError('You left this bubble, so you can only sell or claim here');
    if (m.status !== 'open' || now >= m.endsAt) throw new GameError('Tokens are frozen. Trading has closed on this market');
  }

  /** Keeps holder counts in step as a balance crosses zero. */
  private setHolding(m: MarketRec, p: Position, side: Side, next: number) {
    const was = p[side] > 1e-9;
    p[side] = next > 1e-9 ? next : 0;
    const is = p[side] > 0;
    if (was !== is) m.holders[side] += is ? 1 : -1;
  }

  /** Graduation: the pot crossed the target. The creator now gets their bond back at an honest finish. */
  private checkGraduation(m: MarketRec, now: number) {
    if (m.graduatedAt || pot(m) < this.graduateTarget(m)) return;
    m.graduatedAt = now;
    const creator = this.db.users[m.creatorId];
    if (creator) {
      this.addXp(creator, XP.graduate);
      this.award(creator, 'graduate');
      if (!creator.isBot) this.emit({ kind: 'users', ids: [creator.id] }, { t: 'toast', kind: 'level', title: '🎓 Your market graduated!', body: `${m.question} · your bond comes back when it resolves` });
      this.broadcastUser(creator);
    }
    this.postSystem(`m:${m.id}`, m.creatorId, 'system', 'graduated', m.id, now);
    if (m.bubbleId) this.postSystem(`b:${m.bubbleId}`, m.creatorId, 'system', 'graduated', m.id, now);
  }

  buy(uid: string, marketId: string, side: Side, amount: number, opts: { expectedTokens?: number; maxSlippage?: number; tail?: boolean }, now = Date.now()): Trade {
    const u = this.user(uid);
    const m = this.market(marketId);
    this.assertTradable(uid, m, now, 'buy');
    if (side !== 'yes' && side !== 'no') throw new GameError('Pick YES or NO');
    amount = round(Number(amount), 4);
    if (!Number.isFinite(amount) || amount < LIMITS.minBet) throw new GameError(`Minimum buy is ${LIMITS.minBet} SOL`);
    if (amount > LIMITS.maxBet) throw new GameError(`Maximum buy is ${LIMITS.maxBet} SOL`);
    if (amount > u.balance + 1e-9) throw new GameError('Not enough SOL');
    const q = quoteBuy(m, side, amount);
    if (!q) throw new GameError('Could not price that buy');
    const expected = Number(opts.expectedTokens);
    if (Number.isFinite(expected) && expected > 0) {
      const wanted = Number(opts.maxSlippage);
      const slip = Math.min(0.5, Math.max(0.001, Number.isFinite(wanted) ? wanted : 0.05));
      if (q.tokens < expected * (1 - slip)) throw new GameError('The price moved. Check the new price and try again');
    }
    const holdersBefore = m.holders[side];

    u.balance = round(u.balance - amount);
    const creator = this.db.users[m.creatorId];
    if (creator) creator.balance = round(creator.balance + q.fee);
    m.yesSupply = q.curves.yesSupply;
    m.noSupply = q.curves.noSupply;
    m.volume = round(m.volume + amount);
    m.volume24h = round(m.volume24h + amount);
    m.lastTradeAt = now;
    if (!m.traderIds.includes(uid)) m.traderIds.push(uid);
    this.pushHistory(m, now);

    const p = this.position(marketId, uid);
    const hadSide = p[side] > 1e-9;
    this.setHolding(m, p, side, p[side] + q.tokens); // exact, so holdings always add up to the supply
    p.spent = round(p.spent + amount);

    const t: Trade = { id: newId(), marketId, userId: uid, side, action: 'buy', amount, tokens: round(q.tokens, 4), price: round(q.priceAfter, 6), chance: round(chance(m), 4), t: now };
    this.recordTrade(t);

    u.stats.bets++;
    u.stats.volume = round(u.stats.volume + amount);
    this.addXp(u, XP.bet + (amount >= 5 ? XP.bigBet : 0));
    this.award(u, 'first-call');
    if (amount >= 10) this.award(u, 'whale');
    if (q.chanceBefore < 0.25) this.award(u, 'contrarian');
    if (!hadSide && holdersBefore < 5) this.award(u, 'early');
    if (opts.tail) this.award(u, 'tailgater');

    this.announceTrade(u, m, t, now);
    this.checkGraduation(m, now);
    this.dirty = true;
    this.broadcastUser(u);
    if (creator && creator.id !== uid) this.emit({ kind: 'users', ids: [creator.id] }, { t: 'me', me: this.toPrivate(creator) });
    this.emit({ kind: 'users', ids: [uid] }, { t: 'position', position: p });
    return t;
  }

  sell(uid: string, marketId: string, side: Side, tokens: number, opts: { minProceeds?: number } = {}, now = Date.now()): Trade {
    const u = this.user(uid);
    const m = this.market(marketId);
    this.assertTradable(uid, m, now, 'sell');
    if (side !== 'yes' && side !== 'no') throw new GameError('Pick YES or NO');
    const p = own(this.db.positions, `${marketId}:${uid}`);
    if (!p || p[side] <= 1e-9) throw new GameError('You do not hold any of that token');
    tokens = Number(tokens);
    if (!Number.isFinite(tokens) || tokens <= 0) throw new GameError('Nothing to sell');
    if (tokens > p[side] + 1e-6) throw new GameError('You do not hold that many tokens');
    tokens = Math.min(tokens, p[side]);
    const q = quoteSell(m, side, tokens);
    if (!q) throw new GameError('Could not price that sale');
    const minProceeds = Number(opts.minProceeds);
    if (Number.isFinite(minProceeds) && minProceeds > 0 && q.proceeds < minProceeds) throw new GameError('The price moved. Check the new price and try again');

    u.balance = round(u.balance + q.proceeds);
    const creator = this.db.users[m.creatorId];
    if (creator) creator.balance = round(creator.balance + q.fee);
    m.yesSupply = q.curves.yesSupply;
    m.noSupply = q.curves.noSupply;
    m.volume = round(m.volume + q.gross);
    m.volume24h = round(m.volume24h + q.gross);
    m.lastTradeAt = now;
    this.pushHistory(m, now);
    this.setHolding(m, p, side, p[side] - tokens);
    p.received = round(p.received + q.proceeds);

    const t: Trade = { id: newId(), marketId, userId: uid, side, action: 'sell', amount: round(q.proceeds, 4), tokens: round(tokens, 4), price: round(q.priceAfter, 6), chance: round(chance(m), 4), t: now };
    this.recordTrade(t);
    u.stats.volume = round(u.stats.volume + q.gross);
    this.announceTrade(u, m, t, now);
    this.dirty = true;
    this.broadcastUser(u);
    if (creator && creator.id !== uid) this.emit({ kind: 'users', ids: [creator.id] }, { t: 'me', me: this.toPrivate(creator) });
    this.emit({ kind: 'users', ids: [uid] }, { t: 'position', position: p });
    return t;
  }

  private recordTrade(t: Trade) {
    this.db.trades.push(t);
    if (this.db.trades.length > LIMITS.tradesMax) this.db.trades.splice(0, this.db.trades.length - LIMITS.tradesMax);
  }

  private announceTrade(u: UserRec, m: MarketRec, t: Trade, now: number) {
    this.emit({ kind: 'market', marketId: m.id }, { t: 'market', market: this.toMarket(m) });
    this.emit({ kind: 'market', marketId: m.id }, { t: 'trade', trade: t });
    const text = t.action === 'sell' ? 'sold' : '';
    this.postSystem(`m:${m.id}`, u.id, 'trade', text, m.id, now, t.side, t.amount);
    if (m.bubbleId) {
      this.postSystem(`b:${m.bubbleId}`, u.id, 'trade', text, m.id, now, t.side, t.amount);
    } else if (!u.isBot && t.action === 'buy' && t.amount >= 1) {
      // Friends see your bigger public buys in your bubbles, with a Tail button.
      for (const b of Object.values(this.db.bubbles)) {
        if (b.members.includes(u.id)) this.postSystem(`b:${b.id}`, u.id, 'trade', '', m.id, now, t.side, t.amount);
      }
    }
  }

  /** Top holders of each outcome token. */
  holdersOf(uid: string, marketId: string, limit = 10): { yes: Holder[]; no: Holder[] } {
    const m = this.market(marketId);
    if (!this.canSeeMarket(uid, m)) throw new GameError('Market not found');
    const yes: Holder[] = [];
    const no: Holder[] = [];
    for (const p of Object.values(this.db.positions)) {
      if (p.marketId !== marketId) continue;
      if (p.yes > 1e-9) yes.push({ userId: p.userId, tokens: round(p.yes, 4) });
      if (p.no > 1e-9) no.push({ userId: p.userId, tokens: round(p.no, 4) });
    }
    yes.sort((a, b) => b.tokens - a.tokens);
    no.sort((a, b) => b.tokens - a.tokens);
    return { yes: yes.slice(0, limit), no: no.slice(0, limit) };
  }

  // ---------- resolution: the creator makes the final call; traders review it ----------

  private resolveRooms(m: MarketRec, uid: string, text: string, now: number, side: Side | null = null) {
    this.postSystem(`m:${m.id}`, uid, 'system', text, m.id, now, side);
    if (m.bubbleId) this.postSystem(`b:${m.bubbleId}`, uid, 'system', text, m.id, now, side);
  }

  /** The creator calls YES, NO or VOID. It is final straight away; trading freezes and claims open. */
  resolve(uid: string, marketId: string, outcome: Outcome, now = Date.now()) {
    const m = this.market(marketId);
    if (m.creatorId !== uid) throw new GameError('Only the market creator can call the result');
    if (outcome !== 'yes' && outcome !== 'no' && outcome !== 'void') throw new GameError('Pick YES, NO or VOID');
    if (m.status === 'resolved') throw new GameError('Already resolved');
    // Calling early is for when the answer is already known. A creator holding tokens could use it to
    // snipe a big buy against them, so holders must wait until trading closes and everyone is frozen.
    const early = m.status === 'open' && now < m.endsAt;
    const cp = own(this.db.positions, `${m.id}:${uid}`);
    if (early && cp && (cp.yes > 1e-9 || cp.no > 1e-9)) throw new GameError('You hold tokens in this market, so you can only call it after trading closes');
    const creator = this.user(uid);
    creator.rep.calls++;
    this.finalize(m, outcome, now, outcome === 'void' ? 'The creator called it VOID, so everyone gets their money back' : 'Called by the creator', 'honest');
    this.broadcastUser(creator);
  }

  /** Voids markets whose creator never made the call. Called by the clock. */
  advanceResolution(now = Date.now()) {
    for (const m of Object.values(this.db.markets)) {
      if (m.status === 'closed' && now >= m.resolveBy) this.finalize(m, 'void', now, 'The creator never called it, so everyone gets their money back', 'slash');
    }
  }

  /** Anyone who traded a settled market can rate the creator's call once (and change their mind). */
  review(uid: string, marketId: string, verdict: Verdict) {
    const m = this.market(marketId);
    if (verdict !== 'up' && verdict !== 'down') throw new GameError('Pick fair or unfair');
    if (m.status !== 'resolved') throw new GameError('You can review the call once the market is settled');
    if (uid === m.creatorId) throw new GameError('You cannot review your own market');
    const p = own(this.db.positions, `${marketId}:${uid}`);
    if (!p || p.spent < REVIEW_MIN_STAKE - 1e-9) throw new GameError(`Only people who put at least ${REVIEW_MIN_STAKE} SOL into this market can review it`);
    const creator = this.db.users[m.creatorId];
    const u = this.user(uid);
    if (p.review === verdict) return;
    if (p.review) {
      m.reviews[p.review]--;
      if (creator) creator.rep[p.review]--;
    } else {
      this.addXp(u, XP.review);
      this.award(u, 'critic');
    }
    p.review = verdict;
    m.reviews[verdict]++;
    if (creator) {
      creator.rep[verdict]++;
      if (repTier(creator.rep) === 'trusted') this.award(creator, 'trusted');
      this.broadcastUser(creator);
    }
    this.dirty = true;
    this.broadcastUser(u);
    this.emit({ kind: 'users', ids: [uid] }, { t: 'position', position: p });
    this.emit({ kind: 'market', marketId: m.id }, { t: 'market', market: this.toMarket(m) });
  }

  report(uid: string, marketId: string) {
    const m = this.market(marketId);
    if (!this.canSeeMarket(uid, m)) throw new GameError('Market not found');
    if (uid === m.creatorId) throw new GameError('You cannot report your own market');
    if (m.reporterIds.includes(uid)) throw new GameError('You already reported this market');
    const u = this.user(uid);
    if (u.isBot) throw new GameError('Demo traders do not report');
    if (!u.wallet && u.stats.bets < REPORT_MIN_BETS) throw new GameError(`Place ${REPORT_MIN_BETS} bets (or link a wallet) before you can report markets`);
    m.reporterIds.push(uid);
    if (m.reporterIds.length >= REPORTS_TO_HIDE) m.flagged = true;
    this.dirty = true;
    this.emit({ kind: 'market', marketId: m.id }, { t: 'market', market: this.toMarket(m) });
  }

  /**
   * Locks in the result and works out every holder's prize.
   * Bond: back to the creator if the market graduated, otherwise it joins the prize.
   * A creator who never calls it loses the bond to the pot.
   */
  private finalize(m: MarketRec, outcome: Outcome, now: number, resolution: string, verdict: 'honest' | 'slash') {
    if (m.status === 'resolved') return;
    const creator = this.db.users[m.creatorId];
    const bond = m.bond;
    m.bond = 0;
    if (verdict === 'honest' && m.graduatedAt && creator) creator.balance = round(creator.balance + bond);
    else m.bonus = round(m.bonus + bond);
    if (creator) this.broadcastUser(creator);

    const { payout, refund } = settle(m, outcome);
    m.status = 'resolved';
    m.outcome = outcome;
    m.resolvedAt = now;
    m.resolution = resolution;
    m.payout = { yes: round(payout.yes, 6), no: round(payout.no, 6) };
    m.refund = refund && outcome !== 'void';
    const last = outcome === 'yes' ? 1 : outcome === 'no' ? 0 : chance(m);
    m.history.push([now, round(last, 4), round(tokenPrice(m, 'yes'), 6), round(tokenPrice(m, 'no'), 6)]);

    for (const p of Object.values(this.db.positions)) {
      if (p.marketId !== m.id || p.settled) continue;
      const u = this.db.users[p.userId];
      if (!u) continue;
      p.settled = true;
      p.prize = floor6(p.yes * payout.yes + p.no * payout.no);
      const pnl = round(p.received + p.prize - p.spent);
      u.stats.pnl = round(u.stats.pnl + pnl);
      const played = p.spent > 0;
      if (played && outcome !== 'void' && !refund) {
        if (p[outcome] > 1e-9 && pnl > 0) {
          u.stats.wins++;
          this.addXp(u, XP.win);
          this.award(u, 'winner');
          if (u.stats.wins >= 3) this.award(u, 'sharp');
        } else u.stats.losses++;
      }
      if (p.prize <= 0) p.claimed = true;
      if (u.isBot && p.prize > 0) this.claim(u.id, m.id, now, true);
      else if (!u.isBot && played) {
        this.emit(
          { kind: 'users', ids: [u.id] },
          p.prize > 0
            ? { t: 'toast', kind: 'win', title: outcome === 'void' || refund ? 'Refund ready to claim' : 'You called it! Claim your prize', body: m.question, amount: p.prize }
            : { t: 'toast', kind: 'loss', title: 'Not this time', body: m.question, amount: pnl },
        );
      }
      this.emit({ kind: 'users', ids: [u.id] }, { t: 'position', position: p });
      this.broadcastUser(u);
    }
    this.resolveRooms(m, m.creatorId, `resolved ${outcomeLabel(outcome)}`, now, outcome === 'void' ? null : outcome);
    this.dirty = true;
    this.emit({ kind: 'market', marketId: m.id }, { t: 'market', market: this.toMarket(m) });
  }

  /** Burns the holder's frozen tokens for their share of the pot. */
  claim(uid: string, marketId: string, now = Date.now(), quiet = false): number {
    const u = this.user(uid);
    const m = this.market(marketId);
    if (m.status !== 'resolved') throw new GameError('This market has not been resolved yet');
    const p = own(this.db.positions, `${marketId}:${uid}`);
    if (!p || !p.settled || p.prize <= 0) throw new GameError('Nothing to claim here');
    if (p.claimed) throw new GameError('Already claimed');
    p.claimed = true;
    p.received = round(p.received + p.prize);
    u.balance = round(u.balance + p.prize);
    if (!quiet) this.award(u, 'claimer');
    this.dirty = true;
    void now;
    if (!quiet) {
      this.broadcastUser(u);
      this.emit({ kind: 'users', ids: [uid] }, { t: 'position', position: p });
    }
    return p.prize;
  }

  // ---------- chat ----------

  private roomCap(room: string): number {
    return room === 'lobby' ? LIMITS.roomMax.lobby : room.startsWith('b:') ? LIMITS.roomMax.bubble : LIMITS.roomMax.market;
  }

  private pushMessage(msg: ChatMessage) {
    const list = (this.db.rooms[msg.room] ??= []);
    list.push(msg);
    const cap = this.roomCap(msg.room);
    if (list.length > cap) list.splice(0, list.length - cap);
    if (msg.room.startsWith('b:')) {
      const b = this.db.bubbles[msg.room.slice(2)];
      if (b) b.lastActivity = msg.t;
    }
    this.dirty = true;
    this.emit({ kind: 'room', room: msg.room }, { t: 'chat', msg });
  }

  postSystem(room: string, userId: string, kind: ChatMessage['kind'], text: string, ref: string | null, now = Date.now(), side: Side | null = null, amount: number | null = null) {
    this.pushMessage({ id: newId(), room, userId, kind, text, ref, side, amount, t: now, reactions: {} });
  }

  postChat(uid: string, room: string, text: string, ref: string | null = null, now = Date.now()): ChatMessage {
    const u = this.user(uid);
    if (!this.canAccessRoom(uid, room)) throw new GameError('No access to that chat');
    const clean = cleanText(text, LIMITS.chatMax);
    let kind: ChatMessage['kind'] = 'msg';
    if (ref) {
      const m = own(this.db.markets, ref);
      if (!m || !this.canSeeMarket(uid, m)) throw new GameError('Market not found');
      // A bubble-only market can only be shared inside its own bubble.
      if (m.visibility === 'bubble' && room !== `b:${m.bubbleId}`) throw new GameError('That market is private to its bubble');
      kind = 'market';
    } else if (!clean.trim()) throw new GameError('Say something first');
    if (!u.isBot && now - u.lastChatAt < 400) throw new GameError('Slow down a little');
    u.lastChatAt = now;
    const msg: ChatMessage = { id: newId(), room, userId: uid, kind, text: clean, ref: kind === 'market' ? ref : null, side: null, amount: null, t: now, reactions: {} };
    this.pushMessage(msg);
    u.chatCount++;
    if (u.chatCount >= 25) this.award(u, 'yapper');
    const minute = Math.floor(now / 60000);
    if (u.chatXpWindow !== minute) {
      u.chatXpWindow = minute;
      u.chatXpCount = 0;
    }
    if (u.chatXpCount < 5) {
      u.chatXpCount++;
      u.xp += XP.chat; // quiet XP: no toast for chat
    }
    return msg;
  }

  react(uid: string, room: string, msgId: string, emoji: string): ChatMessage {
    if (!this.canAccessRoom(uid, room)) throw new GameError('No access to that chat');
    if (typeof msgId !== 'string') throw new GameError('Message not found');
    const allowed = ['🔥', '😂', '💀', '🫡', '🚀', '🧢'];
    if (!allowed.includes(emoji)) throw new GameError('Unknown reaction');
    const msg = (this.db.rooms[room] ?? []).find((x) => x.id === msgId);
    if (!msg) throw new GameError('Message not found');
    const list = (msg.reactions[emoji] ??= []);
    const i = list.indexOf(uid);
    if (i >= 0) list.splice(i, 1);
    else list.push(uid);
    if (list.length === 0) delete msg.reactions[emoji];
    this.dirty = true;
    this.emit({ kind: 'room', room }, { t: 'chat:update', msg });
    return msg;
  }

  // ---------- bubbles ----------

  private bubbleCode(): string {
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const used = new Set(Object.values(this.db.bubbles).map((b) => b.code));
    let code = '';
    do {
      code = Array.from(randomBytes(6), (x) => alphabet[x % alphabet.length]).join('');
    } while (used.has(code));
    return code;
  }

  private sendBubble(b: Bubble, extra: string[] = []) {
    const ids = [...new Set([...b.members, ...extra])];
    this.emit({ kind: 'users', ids }, { t: 'bubble', bubble: b });
  }

  createBubble(uid: string, input: { name: string; emoji: string; color: string; members: string[] }, now = Date.now(), starter = false): Bubble {
    const u = this.user(uid);
    if (!u.isBot && !starter) {
      if (now - (this.lastBubble.get(uid) ?? 0) < LIMITS.bubbleCooldownMs) throw new GameError('Give it a few seconds before blowing another bubble');
      const owned = Object.values(this.db.bubbles).filter((b) => b.ownerId === uid).length;
      if (owned >= LIMITS.bubblesOwned) throw new GameError(`You run ${owned} bubbles already. Pop one first`);
    }
    const name = cleanText(input.name, LIMITS.bubbleNameMax);
    if (name.length < 2) throw new GameError('Give your bubble a name');
    const list = Array.isArray(input.members) ? input.members : [];
    const invited = [...new Set(list.filter((id) => typeof id === 'string' && id !== uid && own(this.db.users, id)))];
    if (invited.length + 1 > LIMITS.bubbleMaxMembers) throw new GameError(`Bubbles hold up to ${LIMITS.bubbleMaxMembers} people`);
    const b: Bubble = {
      id: newId(),
      name,
      emoji: [...cleanText(input.emoji, 4)].slice(0, 2).join('') || '🫧',
      color: BUBBLE_PINK,
      ownerId: uid,
      members: [uid, ...invited],
      code: this.bubbleCode(),
      createdAt: now,
      lastActivity: now,
    };
    this.db.bubbles[b.id] = b;
    this.db.rooms[`b:${b.id}`] = [];
    if (!u.isBot && !starter) this.lastBubble.set(uid, now);
    if (!starter) {
      this.addXp(u, XP.bubble);
      this.award(u, 'bubbly');
    }
    this.dirty = true;
    this.sendBubble(b);
    this.postSystem(`b:${b.id}`, uid, 'system', starter ? 'got a starter bubble' : 'blew this bubble', null, now);
    if (invited.length) this.postSystem(`b:${b.id}`, uid, 'system', `added ${invited.map((id) => '@' + this.db.users[id].handle).join(', ')}`, null, now);
    this.broadcastUser(u);
    return b;
  }

  addToBubble(uid: string, bubbleId: string, userIds: string[], now = Date.now()): Bubble {
    const b = own(this.db.bubbles, bubbleId);
    if (!b || !b.members.includes(uid)) throw new GameError('Bubble not found');
    const list = Array.isArray(userIds) ? userIds : [];
    const fresh = [...new Set(list)].filter((id) => typeof id === 'string' && own(this.db.users, id) && !b.members.includes(id));
    if (!fresh.length) throw new GameError('They are already in here');
    if (b.members.length + fresh.length > LIMITS.bubbleMaxMembers) throw new GameError(`Bubbles hold up to ${LIMITS.bubbleMaxMembers} people`);
    b.members.push(...fresh);
    this.dirty = true;
    this.sendBubble(b);
    this.pushRoomTo(fresh, `b:${b.id}`);
    this.pushBubbleMarketsTo(fresh, b.id);
    this.postSystem(`b:${b.id}`, uid, 'system', `added ${fresh.map((id) => '@' + this.db.users[id].handle).join(', ')}`, null, now);
    return b;
  }

  joinBubble(uid: string, code: string, now = Date.now()): Bubble {
    const clean = String(code ?? '').trim().toUpperCase();
    const b = Object.values(this.db.bubbles).find((x) => x.code === clean);
    if (!b) throw new GameError('No bubble with that code');
    if (b.members.includes(uid)) return b;
    if (b.members.length >= LIMITS.bubbleMaxMembers) throw new GameError('That bubble is full');
    b.members.push(uid);
    this.dirty = true;
    this.sendBubble(b);
    this.pushRoomTo([uid], `b:${b.id}`);
    this.pushBubbleMarketsTo([uid], b.id);
    this.postSystem(`b:${b.id}`, uid, 'system', 'floated in with the invite code', null, now);
    return b;
  }

  leaveBubble(uid: string, bubbleId: string, now = Date.now()) {
    const b = own(this.db.bubbles, bubbleId);
    if (!b || !b.members.includes(uid)) throw new GameError('Bubble not found');
    b.members = b.members.filter((id) => id !== uid);
    this.emit({ kind: 'users', ids: [uid] }, { t: 'bubble:gone', bubbleId });
    const humans = b.members.filter((id) => !this.db.users[id]?.isBot);
    if (humans.length === 0) {
      delete this.db.bubbles[bubbleId];
      delete this.db.rooms[`b:${bubbleId}`];
      this.emit({ kind: 'users', ids: b.members }, { t: 'bubble:gone', bubbleId });
    } else {
      if (b.ownerId === uid) b.ownerId = humans[0];
      this.sendBubble(b);
      this.postSystem(`b:${b.id}`, uid, 'system', 'popped out of the bubble', null, now);
    }
    this.dirty = true;
  }

  private pushRoomTo(ids: string[], room: string) {
    this.emit({ kind: 'users', ids }, { t: 'room', room, messages: (this.db.rooms[room] ?? []).slice(-120) });
  }

  private pushBubbleMarketsTo(ids: string[], bubbleId: string) {
    for (const m of Object.values(this.db.markets)) {
      if (m.bubbleId === bubbleId) this.emit({ kind: 'users', ids }, { t: 'market', market: this.toMarket(m) });
    }
  }

  // ---------- daily drop ----------

  claimDaily(uid: string, now = Date.now(), roll = Math.random()): number {
    const u = this.user(uid);
    if (u.lastDaily && now - u.lastDaily < 20 * 60 * 60 * 1000) throw new GameError('Your next drop is not ready yet');
    u.streak = u.lastDaily && now - u.lastDaily < 2 * DAY_MS ? u.streak + 1 : 1;
    u.lastDaily = now;
    let acc = 0;
    let amount = DAILY_WHEEL[0].amount;
    for (const slot of DAILY_WHEEL) {
      acc += slot.weight / 100;
      if (roll < acc) {
        amount = slot.amount;
        break;
      }
    }
    u.balance = round(u.balance + amount);
    this.addXp(u, XP.daily);
    if (u.streak >= 3) this.award(u, 'streak3');
    this.dirty = true;
    this.broadcastUser(u);
    return amount;
  }

  // ---------- clock ----------

  /** Closes expired markets and refreshes 24h volume. Returns markets that just closed. */
  tick(now = Date.now()): MarketRec[] {
    const closed: MarketRec[] = [];
    for (const m of Object.values(this.db.markets)) {
      if (m.status === 'open' && now >= m.endsAt) {
        m.status = 'closed';
        closed.push(m);
        this.dirty = true;
        this.emit({ kind: 'market', marketId: m.id }, { t: 'market', market: this.toMarket(m) });
        const creator = this.db.users[m.creatorId];
        if (creator && !creator.isBot) {
          this.emit({ kind: 'users', ids: [creator.id] }, { t: 'toast', kind: 'info', title: 'Tokens frozen. Time to call it', body: `Call the result within 24h or the market voids: ${m.question}` });
        }
      }
    }
    this.advanceResolution(now);
    return closed;
  }

  refreshVolume24h(now = Date.now()) {
    const since = now - DAY_MS;
    const vol: Record<string, number> = {};
    for (const t of this.db.trades) if (t.t >= since) vol[t.marketId] = (vol[t.marketId] ?? 0) + t.amount;
    for (const m of Object.values(this.db.markets)) {
      const v = round(vol[m.id] ?? 0, 4);
      if (Math.abs(v - m.volume24h) > 1e-4) {
        m.volume24h = v;
        this.dirty = true;
        this.emit({ kind: 'market', marketId: m.id }, { t: 'market', market: this.toMarket(m) });
      }
    }
  }

  setWatchers(marketId: string, count: number) {
    if ((this.watchers.get(marketId) ?? 0) === count) return;
    this.watchers.set(marketId, count);
    const m = this.db.markets[marketId];
    if (m) this.emit({ kind: 'market', marketId }, { t: 'market', market: this.toMarket(m) });
  }
}

export { TRADE_FEE };
