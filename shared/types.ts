import type { Side } from './curve.ts';
import type { Outcome, Verdict, Rep } from './rules.ts';

export type { Side, Outcome, Verdict, Rep };

export type Category = 'crypto' | 'sports' | 'culture' | 'memes' | 'tech' | 'world' | 'friends';

export const CATEGORIES: { id: Category; label: string; emoji: string }[] = [
  { id: 'crypto', label: 'Crypto', emoji: '🪙' },
  { id: 'sports', label: 'Sports', emoji: '🏟️' },
  { id: 'culture', label: 'Culture', emoji: '🎬' },
  { id: 'memes', label: 'Memes', emoji: '🐸' },
  { id: 'tech', label: 'Tech', emoji: '🤖' },
  { id: 'world', label: 'World', emoji: '🌍' },
  { id: 'friends', label: 'Friends', emoji: '🫂' },
];

export interface PublicUser {
  id: string;
  handle: string;
  avatar: string; // emoji, shown when there is no photo
  color: string; // hex from the sticker palette
  photo: string | null; // URL of an uploaded profile picture (/p/…), served by the Hunch server
  bio: string;
  wallet: string | null; // base58 public key, if linked
  xp: number;
  level: number;
  badges: string[];
  streak: number;
  stats: { bets: number; wins: number; losses: number; volume: number; pnl: number; created: number };
  isBot: boolean;
  online: boolean;
  rep: Rep; // creator reputation
}

/** Fields only the signed-in user sees about themselves. */
export interface PrivateUser extends PublicUser {
  balance: number;
  lastDaily: number; // ms timestamp of last daily drop claim, 0 = never
  email: string | null; // verified sign-in email (email or Google)
  google: boolean; // signs in with Google
  marketing: boolean; // opted in to marketing emails
  onboarded: boolean; // finished the username → picture → bio setup
}

/** What the sign-in screen can offer on this server. */
export interface AuthConfig {
  google: string | null; // Google client ID; null = real Google sign-in is not set up
  googleNonce: string; // bound to this connection, checked inside the Google ID token
  email: 'live' | 'demo' | 'off'; // demo = no mail service, the code is shown on screen
  demo: boolean; // demo sign-ins allowed (no mail key / no Google client ID)
}

/** open → closed (tokens frozen, waiting on the creator) → resolved (claims open) */
export type MarketStatus = 'open' | 'closed' | 'resolved';

export interface Market {
  id: string;
  question: string;
  details: string;
  emoji: string;
  color: string;
  category: Category;
  creatorId: string;
  createdAt: number;
  endsAt: number;
  visibility: 'public' | 'bubble';
  bubbleId: string | null;
  ticker: string; // tokens are $TICKER-YES and $TICKER-NO
  yesSupply: number;
  noSupply: number;
  bonus: number; // forfeited bond added to the pot
  bond: number; // creator bond still held (0 once returned or forfeited)
  graduatedAt: number | null;
  holders: { yes: number; no: number };
  payout: { yes: number; no: number } | null; // SOL per token once resolved
  refund: boolean; // nobody held the winner, so the other side was refunded
  volume: number;
  volume24h: number;
  traders: number;
  status: MarketStatus;
  outcome: Outcome | null;
  resolvedAt: number | null;
  resolveBy: number; // creator must call it before this, or the market voids
  resolution: string; // how the result was decided
  reviews: { up: number; down: number }; // traders rating the creator's call
  creatorHolds: { yes: number; no: number }; // public, so nobody is surprised
  reports: number;
  flagged: boolean;
  history: [number, number, number, number][]; // [timestamp, chance of YES, YES token price, NO token price]
  watching: number;
  lastTradeAt: number;
}

export interface Position {
  marketId: string;
  userId: string;
  yes: number; // YES tokens held
  no: number; // NO tokens held
  spent: number; // SOL put in (cost basis)
  received: number; // SOL taken out via sells and claims
  settled: boolean; // resolution processed for this holder
  prize: number; // SOL claimable after resolution
  claimed: boolean;
  review: Verdict | null; // this trader's rating of the creator's call
}

export interface Holder {
  userId: string;
  tokens: number;
}

export interface Trade {
  id: string;
  marketId: string;
  userId: string;
  side: Side;
  action: 'buy' | 'sell';
  amount: number; // SOL
  tokens: number;
  price: number; // token spot price after the trade
  chance: number; // odds of YES after the trade
  t: number;
}

export type MsgKind = 'msg' | 'trade' | 'market' | 'system';

export interface ChatMessage {
  id: string;
  room: string; // 'lobby' | 'm:<marketId>' | 'b:<bubbleId>'
  userId: string;
  kind: MsgKind;
  text: string;
  ref: string | null; // marketId for 'market'/'trade', trade id etc.
  side: Side | null;
  amount: number | null;
  t: number;
  reactions: Record<string, string[]>; // emoji -> userIds
}

export interface Bubble {
  id: string;
  name: string;
  emoji: string;
  color: string;
  ownerId: string;
  members: string[];
  code: string; // invite code
  createdAt: number;
  lastActivity: number;
}

export interface Snapshot {
  me: PrivateUser;
  users: PublicUser[];
  markets: Market[];
  positions: Position[]; // mine
  trades: Trade[]; // recent, visible to me
  bubbles: Bubble[]; // mine
  rooms: Record<string, ChatMessage[]>; // lobby + my bubbles
  serverTime: number;
}

// ---- protocol ----

export type ClientMsg =
  | { t: 'auth:resume'; token: string }
  | { t: 'auth:config' }
  | { t: 'auth:nonce' }
  | { t: 'auth:wallet'; pubkey: string; signature: string; nonce: string; marketing?: boolean }
  | { t: 'auth:email:start'; email: string; marketing?: boolean }
  | { t: 'auth:email:verify'; email: string; code: string }
  | { t: 'auth:google'; credential: string; marketing?: boolean }
  | { t: 'auth:google:demo'; email: string; name?: string; marketing?: boolean }
  | { t: 'profile:update'; handle?: string; avatar?: string; color?: string; bio?: string }
  | { t: 'profile:check'; handle: string }
  | { t: 'profile:photo'; data: string | null }
  | { t: 'profile:marketing'; optIn: boolean }
  | { t: 'profile:finish' }
  | { t: 'market:create'; question: string; details: string; emoji: string; color: string; category: Category; endsAt: number; visibility: 'public' | 'bubble'; bubbleId: string | null; ticker: string; openSide: Side | null; openAmount: number }
  | { t: 'trade:buy'; marketId: string; side: Side; amount: number; maxSlippage?: number; expectedTokens?: number; tail?: boolean }
  | { t: 'trade:sell'; marketId: string; side: Side; tokens: number; minProceeds?: number }
  | { t: 'claim'; marketId: string }
  | { t: 'market:holders'; marketId: string }
  | { t: 'market:resolve'; marketId: string; outcome: Outcome }
  | { t: 'market:review'; marketId: string; verdict: Verdict }
  | { t: 'market:report'; marketId: string }
  | { t: 'room:join'; room: string }
  | { t: 'room:leave'; room: string }
  | { t: 'chat:send'; room: string; text: string; ref?: string | null }
  | { t: 'chat:react'; room: string; msgId: string; emoji: string }
  | { t: 'bubble:create'; name: string; emoji: string; color: string; members: string[] }
  | { t: 'bubble:add'; bubbleId: string; userIds: string[] }
  | { t: 'bubble:join'; code: string }
  | { t: 'bubble:leave'; bubbleId: string }
  | { t: 'daily:claim' }
  | { t: 'typing'; room: string };

export type ServerMsg =
  | { t: 'snapshot'; data: Snapshot; token: string }
  | { t: 'nonce'; nonce: string; message: string }
  | { t: 'me'; me: PrivateUser }
  | { t: 'user'; user: PublicUser }
  | { t: 'market'; market: Market }
  | { t: 'trade'; trade: Trade }
  | { t: 'position'; position: Position }
  | { t: 'room'; room: string; messages: ChatMessage[] }
  | { t: 'chat'; msg: ChatMessage }
  | { t: 'chat:update'; msg: ChatMessage }
  | { t: 'bubble'; bubble: Bubble }
  | { t: 'bubble:gone'; bubbleId: string }
  | { t: 'typing'; room: string; userId: string }
  | { t: 'presence'; online: string[] }
  | { t: 'toast'; kind: 'win' | 'loss' | 'badge' | 'level' | 'info' | 'xp'; title: string; body: string; amount?: number }
  | { t: 'daily'; amount: number; me: PrivateUser }
  | { t: 'ack'; id: number; ok: boolean; error?: string; data?: unknown };

export type Envelope = ClientMsg & { id?: number };
