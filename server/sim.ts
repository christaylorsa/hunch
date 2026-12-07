// Seed data and demo traders that keep the floor lively in play mode.
// Every demo account is flagged isBot and shown with a DEMO tag in the app. Disable with SIM=0.
import { Core, GameError, type MarketRec, type UserRec } from './core.ts';
import { chance, pot, type Side } from '../shared/curve.ts';
import { DAY_MS } from '../shared/game.ts';
import type { Category, ChatMessage } from '../shared/types.ts';

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

type Style = 'momentum' | 'contrarian' | 'random';

const BOTS: { handle: string; avatar: string; color: string; style: Style }[] = [
  { handle: 'moonmaxi', avatar: '🚀', color: '#C8F135', style: 'momentum' },
  { handle: 'oddsqueen', avatar: '🦩', color: '#FF4F8B', style: 'contrarian' },
  { handle: 'chartwitch', avatar: '🧙', color: '#8FB8FF', style: 'momentum' },
  { handle: 'lowcapcarl', avatar: '🦝', color: '#FF8A2A', style: 'random' },
  { handle: 'touchgrass', avatar: '🐸', color: '#7CF2C9', style: 'contrarian' },
  { handle: 'basedbeth', avatar: '🦊', color: '#FFD23F', style: 'momentum' },
  { handle: 'sofa_scout', avatar: '🐼', color: '#FFB3C7', style: 'random' },
  { handle: 'rugsurvivor', avatar: '👻', color: '#F5EFE2', style: 'contrarian' },
  { handle: 'pixelpundit', avatar: '🤖', color: '#8FB8FF', style: 'random' },
  { handle: 'gmgmgm', avatar: '🐳', color: '#C8F135', style: 'momentum' },
  { handle: 'alphaleak', avatar: '🦉', color: '#FF8A2A', style: 'contrarian' },
  { handle: 'vibecheck', avatar: '🦄', color: '#FF4F8B', style: 'random' },
  { handle: 'ser_degen', avatar: '🥷', color: '#FFD23F', style: 'momentum' },
  { handle: 'copeseeker', avatar: '🐙', color: '#7CF2C9', style: 'contrarian' },
];

interface SeedMarket {
  q: string; // {end} becomes the close date, e.g. "Sat 5 Dec"
  details: string;
  emoji: string;
  color: string;
  cat: Category;
  ageH: number; // hours since creation
  endsH: number; // hours until close (negative = already closed)
  drift: number; // where bots push the odds
  ticker: string;
  trades: number;
  resolve?: Side;
  end?: 'sunday' | 'midnight'; // snap the close to the next Sunday night or the next 00:00 UTC
}

const D = 24; // hours per day

// Every demo market names who and what, how it resolves, and when.
// Real-world ones avoid fixed fixture dates so they never go stale; dates come from {end}.
const SEED: SeedMarket[] = [
  { q: 'Will SOL trade above $300 on Coinbase before {end}?', details: 'YES if SOL/USD prints above $300.00 on Coinbase at any moment before {end}, 23:59 UTC.', emoji: '🚀', color: '#C8F135', cat: 'crypto', ageH: 70, endsH: 29 * D, drift: 0.34, ticker: 'SOL300', trades: 70 },
  { q: 'Will Bitcoin set a new all-time high on Coinbase before {end}?', details: 'YES if BTC/USD trades above its previous all-time high on Coinbase before {end}, 23:59 UTC.', emoji: '📈', color: '#FFD23F', cat: 'crypto', ageH: 50, endsH: 22 * D, drift: 0.41, ticker: 'BTCATH', trades: 60 },
  { q: 'Will a Pump.fun token launched this week hit a $100M market cap by {end}?', details: 'The token must have launched on Pump.fun this week (from Monday 00:00 UTC). Market cap as shown on DexScreener, any time before {end}, 23:59 UTC.', emoji: '🐸', color: '#7CF2C9', cat: 'memes', ageH: 30, endsH: 5 * D, drift: 0.58, ticker: 'PUMP100', trades: 55, end: 'sunday' },
  { q: 'Will Liverpool score 3 or more goals in their next Premier League match?', details: 'Goals in 90 minutes plus stoppage time count, own goals included. Extra time does not apply in the league.', emoji: '⚽', color: '#FF4F8B', cat: 'sports', ageH: 20, endsH: 4 * D, drift: 0.36, ticker: 'LFC3', trades: 36 },
  { q: 'Will Kaizer Chiefs beat Orlando Pirates in the next Soweto Derby?', details: 'Next league or cup meeting. Result after 90 minutes only, so a draw resolves NO.', emoji: '🏆', color: '#FFD23F', cat: 'sports', ageH: 26, endsH: 30 * D, drift: 0.42, ticker: 'SOWETO', trades: 40 },
  { q: 'Will Arsenal be top of the Premier League table on {end}?', details: 'Official Premier League table at 23:59 UK time on {end}.', emoji: '🔥', color: '#FF8A2A', cat: 'sports', ageH: 60, endsH: 22 * D, drift: 0.55, ticker: 'AFCTOP', trades: 44 },
  { q: 'Will the LA Lakers win more than half their NBA games before {end}?', details: 'Regular-season games played from today until {end}, per NBA.com. Exactly half resolves NO.', emoji: '🏀', color: '#8FB8FF', cat: 'sports', ageH: 40, endsH: 28 * D, drift: 0.48, ticker: 'LAKERS', trades: 30 },
  { q: 'Will South Africa win their next men’s Test match in cricket?', details: 'The Proteas’ next men’s Test. A draw or a loss resolves NO.', emoji: '🏏', color: '#7CF2C9', cat: 'sports', ageH: 18, endsH: 20 * D, drift: 0.52, ticker: 'PROTEAS', trades: 24 },
  { q: 'Will Cape Town International Airport record 1mm+ of rain this weekend (by {end})?', details: 'South African Weather Service daily rainfall for Cape Town International (FACT), Saturday and Sunday added together.', emoji: '🌧️', color: '#8FB8FF', cat: 'world', ageH: 16, endsH: 4 * D, drift: 0.22, ticker: 'CPTRAIN', trades: 28, end: 'sunday' },
  { q: 'Will OpenAI release a new GPT model to the public before {end}?', details: 'A new numbered or named GPT model that paying ChatGPT users can pick. Previews, waitlists and API-only releases do not count.', emoji: '🤖', color: '#FF8A2A', cat: 'tech', ageH: 40, endsH: 21 * D, drift: 0.44, ticker: 'NEWGPT', trades: 48 },
  { q: 'Will the Nvidia RTX 5090 sell below $1,999 on Amazon US before {end}?', details: 'New, sold and shipped by Amazon.com. Third-party sellers and refurbished units do not count.', emoji: '🧠', color: '#F5EFE2', cat: 'tech', ageH: 90, endsH: 28 * D, drift: 0.29, ticker: 'RTX5090', trades: 30 },
  { q: 'Will the #1 film at the US box office this weekend take more than $100M?', details: 'Fri–Sun domestic gross of the #1 film on Box Office Mojo’s weekend chart for the weekend ending {end}.', emoji: '🎬', color: '#FFB3C7', cat: 'culture', ageH: 26, endsH: 5 * D, drift: 0.46, ticker: 'BOXOFF', trades: 33, end: 'sunday' },
  { q: 'Will Bad Bunny be Spotify’s most-streamed artist of the year in Wrapped?', details: 'Spotify’s official global Top Artist of the year, as announced in this year’s Wrapped.', emoji: '🎤', color: '#FF4F8B', cat: 'culture', ageH: 10, endsH: 3 * D, drift: 0.4, ticker: 'WRAPPED', trades: 26 },
  { q: 'Will any G20 government announce a national Bitcoin reserve before {end}?', details: 'An official government announcement of buying or holding BTC as a national reserve asset. Proposals and bills do not count.', emoji: '🪙', color: '#FFD23F', cat: 'world', ageH: 110, endsH: 28 * D, drift: 0.18, ticker: 'BTCRES', trades: 40 },
  { q: 'Will SOL’s Coinbase daily close at 00:00 UTC on {end} beat the day before?', details: 'Compares the SOL/USD daily candle that closes at 00:00 UTC on {end} with the previous daily close, on Coinbase.', emoji: '📊', color: '#C8F135', cat: 'crypto', ageH: 5, endsH: 9, drift: 0.57, ticker: 'SOLDAY', trades: 34, end: 'midnight' },
  { q: 'Will "yes" win the Hunch lobby poll "Does pineapple belong on pizza?"', details: 'The lobby poll closes {end}. Most votes wins. A tie resolves NO.', emoji: '🍕', color: '#FF8A2A', cat: 'memes', ageH: 12, endsH: 36, drift: 0.66, ticker: 'PINEAP', trades: 30 },
  { q: 'Will @sofa_scout’s office Christmas party on {end} wrap up before midnight?', details: 'Last person out of the venue before 00:00 local time, as confirmed by @sofa_scout with a photo in the lobby.', emoji: '🎂', color: '#FFB3C7', cat: 'friends', ageH: 18, endsH: 14 * D, drift: 0.24, ticker: 'PARTY', trades: 18 },
  // already settled, about things that happened on Hunch itself
  { q: 'Did the Hunch lobby pick tacos over burgers in last Friday’s lunch poll?', details: 'Lobby poll, most votes wins.', emoji: '🍕', color: '#FFD23F', cat: 'memes', ageH: 120, endsH: -20, drift: 0.7, ticker: 'TACOS', trades: 30, resolve: 'yes' },
  { q: 'Did @moonmaxi reach level 5 on Hunch before Sunday midnight?', details: 'Level shown on @moonmaxi’s profile at Sunday 23:59 UTC.', emoji: '👀', color: '#7CF2C9', cat: 'friends', ageH: 200, endsH: -48, drift: 0.38, ticker: 'MAXLV5', trades: 40, resolve: 'no' },
  { q: 'Did any Hunch market pass a ◎500 pot last week?', details: 'Any public market, Monday to Sunday UTC.', emoji: '💎', color: '#8FB8FF', cat: 'crypto', ageH: 150, endsH: -60, drift: 0.2, ticker: 'POT500', trades: 24, resolve: 'no' },
];

/** "Sat 5 Dec" */
export function shortDate(t: number): string {
  return new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
const fill = (text: string, endsAt: number) => text.replaceAll('{end}', shortDate(endsAt));

/** Next Sunday 23:59 UTC at least a day away, or the next 00:00 UTC at least two hours away. */
export function snapEnd(kind: 'sunday' | 'midnight', now: number): number {
  const d = new Date(now);
  if (kind === 'midnight') {
    let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
    if (t - now < 2 * HOUR) t += DAY_MS;
    return t;
  }
  const daysToSunday = (7 - d.getUTCDay()) % 7;
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + daysToSunday, 23, 59);
  if (t - now < DAY_MS) t += 7 * DAY_MS;
  return t;
}

/**
 * Quick-fire markets about things that happen on Hunch itself, so the demo creator can
 * resolve them truthfully when they close. `check` returns the real outcome.
 */
interface ShortCtx {
  sim: Sim;
  createdAt: number;
  target?: MarketRec; // another market the question is about
  start?: number; // a value captured at creation
}
interface ShortTemplate {
  emoji: string;
  cat: Category;
  color: string;
  ticker: string;
  needsTarget?: boolean;
  question: (mins: number, ctx: ShortCtx) => string;
  details: (mins: number, ctx: ShortCtx) => string;
  start?: (ctx: ShortCtx) => number;
  check: (ctx: ShortCtx, m: MarketRec) => Side;
}

const shortQ = (q: string) => (q.length > 48 ? `${q.slice(0, 46).trim()}…` : q);

const SHORT_TEMPLATES: ShortTemplate[] = [
  {
    emoji: '☕', cat: 'memes', color: '#FFB3C7', ticker: 'GM',
    question: (n) => `Will anyone say "gm" in the Hunch lobby chat in the next ${n} minutes?`,
    details: () => 'YES if any lobby message contains the word "gm" before this market closes.',
    check: (c, m) => ((c.sim.core.db.rooms.lobby ?? []).some((x) => x.t >= c.createdAt && x.t <= m.endsAt && /\bgm\b/i.test(x.text)) ? 'yes' : 'no'),
  },
  {
    emoji: '🐳', cat: 'crypto', color: '#8FB8FF', ticker: 'WHALE',
    question: (n) => `Will anyone make a single ◎25+ buy on any Hunch market in the next ${n} minutes?`,
    details: () => 'One buy of 25 SOL or more, on any public market, before this market closes. Shows in the live ticker.',
    check: (c, m) => (c.sim.core.db.trades.some((t) => t.t >= c.createdAt && t.t <= m.endsAt && t.action === 'buy' && t.amount >= 25) ? 'yes' : 'no'),
  },
  {
    emoji: '👥', cat: 'memes', color: '#7CF2C9', ticker: 'HOLD15',
    question: (n) => `Will this market reach 15 token holders before it closes in ${n} minutes?`,
    details: () => 'Counts everyone holding YES or NO tokens of this market at close. Shown as "holders" on the card.',
    check: (_c, m) => (m.holders.yes + m.holders.no >= 15 ? 'yes' : 'no'),
  },
  {
    emoji: '💰', cat: 'crypto', color: '#C8F135', ticker: 'POTRUN', needsTarget: true,
    question: (n, c) => `Will the pot on "${shortQ(c.target!.question)}" grow by ◎15+ in the next ${n} minutes?`,
    details: (_n, c) => `Pot was ◎${c.start!.toFixed(2)} when this opened. YES if it is ◎${(c.start! + 15).toFixed(2)} or more at close.`,
    start: (c) => pot(c.target!),
    check: (c) => (pot(c.target!) >= c.start! + 15 ? 'yes' : 'no'),
  },
  {
    emoji: '⚔️', cat: 'memes', color: '#FF4F8B', ticker: 'FLIP', needsTarget: true,
    question: (n, c) => `Will YES be ahead on "${shortQ(c.target!.question)}" in ${n} minutes?`,
    details: (_n, c) => `YES if that market shows over 50% YES when this closes. It was at ${Math.round(c.start! * 100)}% when this opened.`,
    start: (c) => chance(c.target!),
    check: (c) => (chance(c.target!) > 0.5 ? 'yes' : 'no'),
  },
];

const LOBBY_LINES = [
  'gm hunchers',
  'who else is fading the SOL market lol',
  'YES gang where you at',
  'this is free money tbh',
  'ngl the odds on the derby are cooked',
  'just aped 3 into the memecoin one',
  'touch grass? never heard of her',
  'whoever keeps buying NO, I see you',
  'the pizza market is the most important market on this site',
  'king of the hill is moving fast today',
  'daily drop gave me 12, feeling blessed',
  'my bubble is betting on whether Dave shows up on time 💀',
  'contrarian badge unlocked, again',
  'chart looks like a staircase rn',
  'leaderboard is mine by Friday',
  'who made the rain market, I need answers',
  'just hit level 6 lets gooo',
  'the 1h markets are pure chaos, love it',
  'tail me on the derby, trust the process',
  'someone in my bubble bet against me and won 💀',
  'cashed out early and it flipped right after. classic',
  'new short market just dropped, get in',
  'this chart has more steps than my fitbit',
  'odds on the AI one feel way too low',
  'I only bet NO now. it\u2019s a lifestyle',
  'whale alert on the bitcoin market 🐳',
  'how is the cat video market this close',
];

const MARKET_LINES = {
  yes: ['YES all day', 'loaded the YES bag', 'this is happening, trust', 'easy YES', 'adding more YES', 'YES is underpriced here'],
  no: ['fading this hard', 'NO and it’s not close', 'shorting the hopium', 'NO bag secured', 'everyone on YES is coping', 'NO is free money'],
  neutral: ['odds are moving fast', 'who’s selling lol', 'this chart 👀', 'waiting for a dip', 'big buy just came in', 'volume is wild on this one'],
};

const BUBBLE_REPLIES = ['haha facts', 'I’m in', 'send the market', 'nah I’m fading that', 'bet', 'loading up', 'who made this one 😂', 'this bubble is undefeated', 'say less', 'ok I tailed'];

function rand(a: number, b: number) {
  return a + Math.random() * (b - a);
}
function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
function betSize(): number {
  // log-normal-ish: lots of small bets, the odd whale
  const r = Math.random();
  const v = r < 0.6 ? rand(0.1, 2) : r < 0.9 ? rand(2, 8) : r < 0.98 ? rand(8, 20) : rand(20, 40);
  return Math.round(v * 100) / 100;
}

export class Sim {
  core: Core;
  styles = new Map<string, Style>();
  drift = new Map<string, number>(); // marketId -> target prob
  /** Each market has its own crowd of demo traders, so cards don't all show every bot as a holder. Memory only. */
  private crowd = new Map<string, string[]>();
  special = new Map<string, () => Side>(); // custom resolution rules
  timers: NodeJS.Timeout[] = [];

  constructor(core: Core) {
    this.core = core;
    for (const u of Object.values(core.db.users)) {
      if (!u.isBot) continue;
      const def = BOTS.find((b) => b.handle === u.handle);
      this.styles.set(u.id, def?.style ?? 'random');
    }
  }

  bots() {
    return Object.values(this.core.db.users).filter((u) => u.isBot);
  }

  /** Builds a fresh world with backdated history, so prices, positions and charts all agree. */
  seed() {
    const core = this.core;
    const now = Date.now();
    for (const b of BOTS) {
      const u = core.createUser({ handle: b.handle, avatar: b.avatar, color: b.color, isBot: true, balance: 5000, now: now - 30 * DAY_MS });
      this.styles.set(u.id, b.style);
    }
    const bots = this.bots();
    for (const s of SEED) {
      const created = now - s.ageH * HOUR;
      const ends = s.end ? snapEnd(s.end, now) : now + s.endsH * HOUR;
      const creator = pick(bots);
      // createMarket validates against "now", so create at the backdated time
      const endsAt = Math.max(ends, created + 6 * MIN);
      const m = core.createMarket(
        creator.id,
        { question: fill(s.q, ends), details: fill(s.details, ends), emoji: s.emoji, color: s.color, category: s.cat, endsAt, visibility: 'public', bubbleId: null, ticker: s.ticker, openSide: null, openAmount: 0 },
        created,
      );
      if (s.endsH < 0) m.endsAt = ends;
      this.drift.set(m.id, s.drift);
      const until = Math.min(now - 2 * MIN, m.endsAt - MIN);
      const times = Array.from({ length: s.trades }, () => rand(created + MIN, until)).sort((a, b) => a - b);
      for (const t of times) this.botTrade(m, t, true);
      if (s.resolve) {
        m.status = 'closed';
        core.resolve(m.creatorId, m.id, s.resolve, m.endsAt + 10 * MIN);
        this.botReviews(m.id);
      }
    }
    const lobbyStart = now - 40 * MIN;
    LOBBY_LINES.slice(0, 12).forEach((line, i) => {
      core.postChat(pick(bots).id, 'lobby', line, null, lobbyStart + i * 3 * MIN);
    });
    core.refreshVolume24h(now);
    for (const u of bots) u.balance = 5000;
  }

  /** One bot trade. `quiet` = seeding (no chat chatter). */
  botTrade(m: MarketRec, now = Date.now(), quiet = false) {
    const core = this.core;
    const bots = this.bots();
    if (!bots.length) return;
    const bot = this.crowdPick(m, bots);
    if (bot.balance < 60) bot.balance = 2000;
    const p = chance(m);
    const target = this.drift.get(m.id) ?? 0.5;
    const style = this.styles.get(bot.id) ?? 'random';
    let yesChance = 0.5 + (target - p) * 1.6; // pull toward the drift
    if (style === 'momentum') yesChance += p > 0.5 ? 0.12 : -0.12;
    if (style === 'contrarian') yesChance += p > 0.5 ? -0.12 : 0.12;
    const side: Side = Math.random() < Math.min(0.9, Math.max(0.1, yesChance)) ? 'yes' : 'no';
    const pos = core.db.positions[`${m.id}:${bot.id}`];
    const other: Side = side === 'yes' ? 'no' : 'yes';
    try {
      // people rarely hold both sides: changing your mind usually means selling the other side
      if (pos && pos[other] > 1 && pos[side] < 0.01 && Math.random() < 0.2) {
        core.sell(bot.id, m.id, other, Math.round(pos[other] * (Math.random() < 0.5 ? 1 : rand(0.4, 0.9)) * 100) / 100, {}, now);
      } else if (pos && Math.random() < 0.08 && pos[side] > 1) {
        // occasionally take profit
        core.sell(bot.id, m.id, side, Math.round(pos[side] * rand(0.15, 0.5) * 100) / 100, {}, now);
      } else {
        core.buy(bot.id, m.id, side, betSize(), {}, now);
      }
      if (!quiet && Math.random() < 0.18) {
        const lines = Math.random() < 0.7 ? MARKET_LINES[side] : MARKET_LINES.neutral;
        setTimeout(() => this.safeChat(bot.id, `m:${m.id}`, pick(lines)), rand(600, 2500));
      }
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
    }
  }

  /** A trader from this market's crowd. Crowds start at 4–12 bots and slowly pick up newcomers. */
  private crowdPick(m: MarketRec, bots: UserRec[]): UserRec {
    const byId = new Map(bots.map((b) => [b.id, b]));
    let ids = this.crowd.get(m.id)?.filter((id) => byId.has(id));
    if (!ids?.length) {
      const traded = m.traderIds.filter((id) => byId.has(id));
      ids = traded.length >= 3 ? traded : [...bots].sort(() => Math.random() - 0.5).slice(0, 4 + Math.floor(Math.random() * 9)).map((b) => b.id);
      this.crowd.set(m.id, ids);
    }
    if (Math.random() < 0.03 && ids.length < bots.length) {
      const fresh = bots.filter((b) => !ids!.includes(b.id));
      if (fresh.length) ids.push(pick(fresh).id);
    }
    return byId.get(pick(ids))!;
  }

  safeChat(uid: string, room: string, text: string) {
    try {
      this.core.postChat(uid, room, text);
    } catch (e) {
      if (!(e instanceof GameError)) console.error(e);
    }
  }

  openPublic(): MarketRec[] {
    const now = Date.now();
    return Object.values(this.core.db.markets).filter((m) => m.status === 'open' && m.visibility === 'public' && m.endsAt > now + 5000);
  }

  step() {
    const markets = this.openPublic();
    if (!markets.length) return;
    // markets people are watching get more action, so the demo feels alive where you look
    const weighted = markets.flatMap((m) => Array(1 + Math.min(6, (this.core.watchers.get(m.id) ?? 0) * 3)).fill(m) as MarketRec[]);
    this.botTrade(pick(weighted));
  }

  chatter() {
    const bots = this.bots();
    if (!bots.length) return;
    const watched = [...this.core.watchers.entries()].filter(([, n]) => n > 0).map(([id]) => id);
    if (watched.length && Math.random() < 0.6) {
      const mid = pick(watched);
      const m = this.core.db.markets[mid];
      if (m && m.visibility === 'public' && m.status === 'open') {
        const lean: Side = chance(m) > 0.5 ? 'yes' : 'no';
        const recent = new Set((this.core.db.rooms[`m:${mid}`] ?? []).slice(-8).map((x) => x.text));
        const pool = (Math.random() < 0.5 ? MARKET_LINES[lean] : MARKET_LINES.neutral).filter((l) => !recent.has(l));
        if (pool.length) this.safeChat(pick(bots).id, `m:${mid}`, pick(pool));
        return;
      }
    }
    // avoid repeating anything said recently
    const recent = new Set((this.core.db.rooms.lobby ?? []).slice(-12).map((m) => m.text));
    const fresh = LOBBY_LINES.filter((l) => !recent.has(l));
    this.safeChat(pick(bots).id, 'lobby', pick(fresh.length ? fresh : LOBBY_LINES));
  }

  spawnShortMarket() {
    const core = this.core;
    const now = Date.now();
    const live = this.openPublic().filter((m) => m.endsAt - now < 2 * HOUR);
    if (live.length >= 4) return;
    const t = pick(SHORT_TEMPLATES);
    if (this.openPublic().some((m) => m.ticker === t.ticker)) return;
    const ctx: ShortCtx = { sim: this, createdAt: now };
    if (t.needsTarget) {
      const candidates = this.openPublic().filter((m) => m.endsAt - now > HOUR && !SHORT_TEMPLATES.some((x) => x.ticker === m.ticker));
      if (!candidates.length) return;
      ctx.target = pick(candidates);
    }
    if (t.start) ctx.start = t.start(ctx);
    const mins = Math.round(rand(12, 40));
    const bot = pick(this.bots());
    try {
      const m = core.createMarket(bot.id, {
        question: t.question(mins, ctx),
        details: t.details(mins, ctx),
        emoji: t.emoji,
        color: t.color,
        category: t.cat,
        endsAt: now + mins * MIN,
        visibility: 'public',
        bubbleId: null,
        ticker: t.ticker,
        openSide: Math.random() < 0.5 ? 'yes' : 'no',
        openAmount: betSize(),
      });
      this.drift.set(m.id, rand(0.2, 0.8));
      // the demo creator resolves it truthfully from what actually happened
      this.special.set(m.id, () => t.check(ctx, m));
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
    }
  }

  /** Bot creators call their markets shortly after close, then demo holders review the call. */
  resolveClosed() {
    const core = this.core;
    const now = Date.now();
    for (const m of Object.values(core.db.markets)) {
      const creator = core.db.users[m.creatorId];
      if (!creator?.isBot) continue; // never touch a real person's market
      if (m.status !== 'closed' || now - m.endsAt < 12_000) continue;
      const rule = this.special.get(m.id);
      // Quick-fire markets resolve from what really happened. Their rules live in memory, so after a
      // server restart the answer is unknown: refund everyone (VOID) rather than make one up.
      const quickFire = m.ticker === 'FIRSTBET' || SHORT_TEMPLATES.some((t) => t.ticker === m.ticker);
      const outcome: Side | 'void' = rule ? rule() : quickFire ? 'void' : Math.random() < chance(m) ? 'yes' : 'no';
      try {
        core.resolve(creator.id, m.id, outcome, now);
        setTimeout(() => this.botReviews(m.id), rand(5000, 30000));
      } catch (e) {
        if (!(e instanceof GameError)) throw e;
      }
    }
  }

  /** Demo traders who held a bot market rate the bot creator's call (mostly fair). Never reviews a real person. */
  botReviews(marketId: string) {
    const core = this.core;
    const m = core.db.markets[marketId];
    if (!m || m.status !== 'resolved' || !core.db.users[m.creatorId]?.isBot) return;
    for (const p of Object.values(core.db.positions)) {
      if (p.marketId !== marketId || p.review || p.userId === m.creatorId || !core.db.users[p.userId]?.isBot) continue;
      if (Math.random() < 0.6) {
        try {
          core.review(p.userId, marketId, Math.random() < 0.88 ? 'up' : 'down');
        } catch (e) {
          if (!(e instanceof GameError)) throw e;
        }
      }
    }
  }

  /** A starter bubble so the first visit shows how bubbles work. */
  welcome(uid: string) {
    const core = this.core;
    const bots = this.bots();
    if (bots.length < 2) return;
    const [a, b] = [...bots].sort(() => Math.random() - 0.5);
    const bubble = core.createBubble(uid, { name: 'Starter Bubble', emoji: '🫧', color: '#8FB8FF', members: [a.id, b.id] }, Date.now(), true);
    const me = core.user(uid);
    setTimeout(() => this.safeChat(a.id, `b:${bubble.id}`, `yo @${me.handle} 👋 this is a bubble. private chat + private markets, only people in here can see them`), 1500);
    setTimeout(() => {
      try {
        const m = core.createMarket(b.id, {
          question: `Will @${me.handle} place their first bet in the next 15 minutes?`,
          details: 'Bubble-only market. Only members of this bubble can see or trade it.',
          emoji: '👀',
          color: '#FF4F8B',
          category: 'friends',
          endsAt: Date.now() + 15 * MIN,
          visibility: 'bubble',
          bubbleId: bubble.id,
          ticker: 'FIRSTBET',
          openSide: 'yes',
          openAmount: 2,
        });
        this.special.set(m.id, () => (core.db.users[uid]?.stats.bets ?? 0) > 0 ? 'yes' : 'no');
        this.safeChat(b.id, `b:${bubble.id}`, 'made us a market about you 😂 tap YES or NO on the card');
      } catch (e) {
        if (!(e instanceof GameError)) console.error(e);
      }
    }, 3500);
  }

  onHumanMessage(msg: ChatMessage) {
    if (!msg.room.startsWith('b:')) return;
    const bubble = this.core.db.bubbles[msg.room.slice(2)];
    if (!bubble) return;
    const bots = bubble.members.map((id) => this.core.db.users[id]).filter((u) => u?.isBot);
    if (!bots.length || Math.random() > 0.55) return;
    const bot = pick(bots);
    setTimeout(() => this.safeChat(bot.id, msg.room, pick(BUBBLE_REPLIES)), rand(1500, 4500));
  }

  start() {
    const loop = (fn: () => void, min: number, max: number) => {
      const run = () => {
        try {
          fn();
        } catch (e) {
          console.error('[sim]', e);
        }
        this.timers.push(setTimeout(run, rand(min, max)));
      };
      this.timers.push(setTimeout(run, rand(min, max)));
    };
    loop(() => this.step(), 900, 3200);
    loop(() => this.chatter(), 5000, 14000);
    loop(() => this.spawnShortMarket(), 60_000, 180_000);
    loop(() => this.resolveClosed(), 4000, 4000);
    setTimeout(() => this.spawnShortMarket(), 3000);
  }

  stop() {
    this.timers.forEach(clearTimeout);
  }
}
