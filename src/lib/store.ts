import { create } from 'zustand';
import type { PrivateUser, PublicUser, Market, Position, Trade, ChatMessage, Bubble, ServerMsg, Side } from '../../shared/types.ts';

export type ConnStatus = 'connecting' | 'online' | 'offline';
export type AuthStatus = 'unknown' | 'needs-auth' | 'authed';

export interface Toast {
  id: number;
  kind: 'win' | 'loss' | 'badge' | 'level' | 'info' | 'error' | 'success';
  title: string;
  body: string;
  amount?: number;
}

/** A claimed prize to celebrate. `mult` = prize / net stake. */
export interface WinShow {
  amount: number;
  mult: number;
  refund: boolean;
  markets: { question: string; emoji: string; color: string }[];
}

export interface Flash {
  side: Side;
  t: number;
}

interface State {
  conn: ConnStatus;
  auth: AuthStatus;
  skew: number; // serverTime - Date.now()
  me: PrivateUser | null;
  users: Record<string, PublicUser>;
  markets: Record<string, Market>;
  positions: Record<string, Position>; // by marketId (mine)
  trades: Trade[]; // newest last (global ticker)
  tapes: Record<string, Trade[]>; // per-market trade history, loaded when a market page opens
  rooms: Record<string, ChatMessage[]>;
  bubbles: Record<string, Bubble>;
  online: Set<string>;
  typing: Record<string, Record<string, number>>; // room -> userId -> time
  unread: Record<string, number>;
  activeRooms: Record<string, number>; // room -> mount count
  flash: Record<string, Flash>;
  toasts: Toast[];
  xpPops: { id: number; amount: number }[];
  muted: boolean;
  modal: null | { kind: 'create'; bubbleId?: string } | { kind: 'daily' } | { kind: 'bet'; marketId: string; side: Side; amount?: number; tail?: boolean } | { kind: 'bubble' } | { kind: 'add'; bubbleId: string } | { kind: 'wallet' } | { kind: 'profile' };
  chatOpen: boolean; // mobile/tablet drawer
  win: WinShow | null;
}

const initial: State = {
  conn: 'connecting',
  auth: 'unknown',
  skew: 0,
  me: null,
  users: {},
  markets: {},
  positions: {},
  trades: [],
  tapes: {},
  rooms: {},
  bubbles: {},
  online: new Set(),
  typing: {},
  unread: {},
  activeRooms: {},
  flash: {},
  toasts: [],
  xpPops: [],
  muted: localStorage.getItem('hunch:muted') === '1',
  modal: null,
  chatOpen: false,
  win: null,
};

export const useStore = create<State>(() => initial);
const set = useStore.setState;
const get = useStore.getState;

let toastSeq = 1;

export function now(): number {
  return Date.now() + get().skew;
}

export function toast(t: Omit<Toast, 'id'>) {
  const id = toastSeq++;
  set((s) => ({ toasts: [...s.toasts.slice(-4), { ...t, id }] }));
  setTimeout(() => dismissToast(id), t.kind === 'win' || t.kind === 'level' ? 6500 : 4200);
}

export function dismissToast(id: number) {
  set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
}

export function openModal(modal: State['modal']) {
  set({ modal });
}
export function closeModal() {
  set({ modal: null });
}

export function setMuted(muted: boolean) {
  localStorage.setItem('hunch:muted', muted ? '1' : '0');
  set({ muted });
}

export function enterRoom(room: string) {
  set((s) => ({ activeRooms: { ...s.activeRooms, [room]: (s.activeRooms[room] ?? 0) + 1 }, unread: { ...s.unread, [room]: 0 } }));
}
export function exitRoom(room: string) {
  set((s) => {
    const n = (s.activeRooms[room] ?? 1) - 1;
    const activeRooms = { ...s.activeRooms };
    if (n <= 0) delete activeRooms[room];
    else activeRooms[room] = n;
    return { activeRooms };
  });
}

export function setRoom(room: string, messages: ChatMessage[]) {
  set((s) => ({ rooms: { ...s.rooms, [room]: messages } }));
}

type Hook = (m: ServerMsg) => void;
const hooks: Hook[] = [];
/** Lets UI effects (confetti, sound) react to server events without living in the store. */
export function onServer(h: Hook) {
  hooks.push(h);
  return () => {
    const i = hooks.indexOf(h);
    if (i >= 0) hooks.splice(i, 1);
  };
}

function upsertMessage(list: ChatMessage[] | undefined, msg: ChatMessage): ChatMessage[] {
  const arr = list ? [...list] : [];
  const i = arr.findIndex((x) => x.id === msg.id);
  if (i >= 0) arr[i] = msg;
  else arr.push(msg);
  return arr.length > 300 ? arr.slice(-300) : arr;
}

export function applyServer(m: ServerMsg) {
  switch (m.t) {
    case 'snapshot': {
      const d = m.data;
      set({
        auth: 'authed',
        skew: d.serverTime - Date.now(),
        me: d.me,
        users: Object.fromEntries(d.users.map((u) => [u.id, u])),
        markets: Object.fromEntries(d.markets.map((x) => [x.id, x])),
        positions: Object.fromEntries(d.positions.map((p) => [p.marketId, p])),
        trades: d.trades,
        rooms: { ...get().rooms, ...d.rooms },
        bubbles: Object.fromEntries(d.bubbles.map((b) => [b.id, b])),
        online: new Set(d.users.filter((u) => u.online).map((u) => u.id)),
      });
      break;
    }
    case 'me':
      set((s) => ({ me: m.me, users: { ...s.users, [m.me.id]: { ...m.me } } }));
      break;
    case 'user':
      set((s) => ({ users: { ...s.users, [m.user.id]: m.user } }));
      break;
    case 'market':
      set((s) => ({ markets: { ...s.markets, [m.market.id]: m.market } }));
      break;
    case 'trade':
      set((s) => ({
        trades: [...s.trades.slice(-149), m.trade],
        tapes: s.tapes[m.trade.marketId] ? { ...s.tapes, [m.trade.marketId]: [...s.tapes[m.trade.marketId].slice(-99), m.trade] } : s.tapes,
        flash: { ...s.flash, [m.trade.marketId]: { side: m.trade.side, t: Date.now() } },
      }));
      break;
    case 'position':
      set((s) => ({ positions: { ...s.positions, [m.position.marketId]: m.position } }));
      break;
    case 'room':
      setRoom(m.room, m.messages);
      break;
    case 'chat': {
      const s = get();
      const mine = m.msg.userId === s.me?.id;
      const watching = (s.activeRooms[m.msg.room] ?? 0) > 0;
      const counts = m.msg.room === 'lobby' || m.msg.room.startsWith('b:');
      set({
        rooms: { ...s.rooms, [m.msg.room]: upsertMessage(s.rooms[m.msg.room], m.msg) },
        unread: !mine && !watching && counts ? { ...s.unread, [m.msg.room]: (s.unread[m.msg.room] ?? 0) + 1 } : s.unread,
        typing: s.typing[m.msg.room]?.[m.msg.userId] ? { ...s.typing, [m.msg.room]: { ...s.typing[m.msg.room], [m.msg.userId]: 0 } } : s.typing,
      });
      break;
    }
    case 'chat:update':
      set((s) => ({ rooms: { ...s.rooms, [m.msg.room]: upsertMessage(s.rooms[m.msg.room], m.msg) } }));
      break;
    case 'bubble':
      set((s) => ({ bubbles: { ...s.bubbles, [m.bubble.id]: m.bubble } }));
      break;
    case 'bubble:gone':
      set((s) => {
        const bubbles = { ...s.bubbles };
        delete bubbles[m.bubbleId];
        // keep bubble markets you put money in: you can still sell and claim after leaving
        const markets = Object.fromEntries(Object.entries(s.markets).filter(([id, x]) => x.bubbleId !== m.bubbleId || (s.positions[id]?.spent ?? 0) > 0));
        return { bubbles, markets };
      });
      break;
    case 'typing':
      set((s) => ({ typing: { ...s.typing, [m.room]: { ...s.typing[m.room], [m.userId]: Date.now() } } }));
      break;
    case 'presence':
      set((s) => {
        const online = new Set(m.online);
        const users = { ...s.users };
        for (const id of Object.keys(users)) {
          const on = users[id].isBot || online.has(id);
          if (users[id].online !== on) users[id] = { ...users[id], online: on };
        }
        return { online, users };
      });
      break;
    case 'toast':
      if (m.kind === 'xp') {
        const id = toastSeq++;
        set((s) => ({ xpPops: [...s.xpPops.slice(-3), { id, amount: m.amount ?? 0 }] }));
        setTimeout(() => set((s) => ({ xpPops: s.xpPops.filter((x) => x.id !== id) })), 1400);
      } else toast({ kind: m.kind, title: m.title, body: m.body, amount: m.amount });
      break;
    default:
      break;
  }
  for (const h of hooks) h(m);
}

export function resetSession() {
  set({ ...initial, conn: get().conn, auth: 'needs-auth', muted: get().muted });
}

export function setConn(conn: ConnStatus) {
  set({ conn });
}
export function setAuth(auth: AuthStatus) {
  set({ auth });
}
export function setChatOpen(chatOpen: boolean) {
  set({ chatOpen });
}

export function setTape(marketId: string, trades: Trade[]) {
  set((s) => ({ tapes: { ...s.tapes, [marketId]: trades } }));
}

export function setWin(win: WinShow | null) {
  set({ win });
}
