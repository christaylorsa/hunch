// Progression rules shared by server (authoritative) and client (display).

export const START_BALANCE = 100;

export const XP = {
  bet: 10,
  bigBet: 15, // extra for 5+ SOL
  create: 40,
  win: 60,
  chat: 2, // capped per minute on the server
  bubble: 25,
  graduate: 80,
  review: 5,
  daily: 20,
} as const;

/** Total XP needed to reach `level` (level 1 = 0 XP). */
export function xpForLevel(level: number): number {
  return 60 * (level - 1) * level;
}

export function levelFromXp(xp: number): number {
  let l = 1;
  while (xpForLevel(l + 1) <= xp) l++;
  return l;
}

export function levelProgress(xp: number): { level: number; into: number; span: number; pct: number } {
  const level = levelFromXp(xp);
  const base = xpForLevel(level);
  const span = xpForLevel(level + 1) - base;
  const into = xp - base;
  return { level, into, span, pct: into / span };
}

const TITLES: [number, string][] = [
  [1, 'Fresh Hunch'],
  [3, 'Gut Truster'],
  [5, 'Signal Sniffer'],
  [8, 'Odds Bender'],
  [12, 'Oracle'],
  [17, 'Prophet'],
  [25, 'Galaxy Brain'],
];

export function titleFor(level: number): string {
  let t = TITLES[0][1];
  for (const [l, name] of TITLES) if (level >= l) t = name;
  return t;
}

export interface BadgeDef {
  id: string;
  emoji: string;
  name: string;
  how: string;
}

export const BADGES: BadgeDef[] = [
  { id: 'first-call', emoji: '🎯', name: 'First Call', how: 'Place your first bet' },
  { id: 'creator', emoji: '🧪', name: 'Market Maker', how: 'Launch a market' },
  { id: 'whale', emoji: '🐋', name: 'Whale', how: 'Bet 10 SOL or more in one go' },
  { id: 'contrarian', emoji: '🦔', name: 'Contrarian', how: 'Back a side under 25%' },
  { id: 'winner', emoji: '🏆', name: 'Called It', how: 'Win your first market' },
  { id: 'sharp', emoji: '🔪', name: 'Sharpshooter', how: 'Win 3 markets' },
  { id: 'bubbly', emoji: '🫧', name: 'Bubbly', how: 'Start a bubble' },
  { id: 'yapper', emoji: '🗣️', name: 'Yapper', how: 'Send 25 chat messages' },
  { id: 'streak3', emoji: '🔥', name: 'On Fire', how: 'Claim the daily drop 3 days running' },
  { id: 'tailgater', emoji: '🚂', name: 'Tailgater', how: 'Tail a friend’s bet from chat' },
  { id: 'early', emoji: '🐣', name: 'Early Bird', how: 'Buy a token before 5 other holders' },
  { id: 'graduate', emoji: '🎓', name: 'Graduate', how: 'Launch a market that graduates' },
  { id: 'claimer', emoji: '💰', name: 'Cashed In', how: 'Claim a winning prize' },
  { id: 'trusted', emoji: '⭐', name: 'Trusted Creator', how: '10+ reviews and 85% rated fair' },
  { id: 'critic', emoji: '🧐', name: 'Critic', how: 'Review a creator\u2019s call' },
];

export const BADGE_MAP: Record<string, BadgeDef> = Object.fromEntries(BADGES.map((b) => [b.id, b]));

/** Daily drop wheel. Weights must sum to 100. */
export const DAILY_WHEEL: { amount: number; weight: number }[] = [
  { amount: 2, weight: 30 },
  { amount: 3, weight: 25 },
  { amount: 5, weight: 20 },
  { amount: 8, weight: 12 },
  { amount: 12, weight: 8 },
  { amount: 25, weight: 4 },
  { amount: 50, weight: 1 },
];

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Sticker colours for avatars, market covers and bubbles (all readable with ink text). */
/** Every bubble is pink (a softer pink than NO). */
export const BUBBLE_PINK = '#FF9EC7';

export const STICKERS = ['#C8F135', '#FF4F8B', '#FF8A2A', '#FFD23F', '#8FB8FF', '#7CF2C9', '#FFB3C7', '#F5EFE2'];

export const AVATARS = ['🦊', '🐸', '🦄', '🐙', '🦖', '🐼', '🦉', '🐯', '🐵', '🐳', '🦩', '🐲', '👽', '🤖', '👻', '🧙', '🥷', '🦁', '🐺', '🦝', '🐨', '🐧', '🦈', '🍄'];

export const MARKET_EMOJI = ['🚀', '📈', '📉', '🔥', '💎', '🐸', '🏆', '⚽', '🏀', '🏏', '🎮', '🎤', '🎬', '🍕', '☕', '💍', '✈️', '🌧️', '🧠', '🤖', '👀', '💀', '🎂', '🐶', '🪙', '🗳️', '🏎️', '🥊', '📊', '🐳', '👥', '💰', '⚔️'];
