import type { ClientMsg, ServerMsg } from '../../shared/types.ts';
import { applyServer, setConn, setAuth, setTape, useStore } from './store.ts';
import type { Trade } from '../../shared/types.ts';

const TOKEN_KEY = 'hunch:token';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

let ws: WebSocket | null = null;
let seq = 1;
const pending = new Map<number, Pending>();
let retry = 0;
const joined = new Set<string>(); // market rooms to re-join after reconnect
let started = false;

function url() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws`;
}

function connect() {
  setConn('connecting');
  const sock = new WebSocket(url());
  ws = sock;
  sock.onopen = () => {
    retry = 0;
    setConn('online');
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) {
      request({ t: 'auth:resume', token })
        .then(() => {
          // re-join watched markets, refreshing chat and the trade tape missed while offline
          for (const room of joined) joinRoom(room).catch(() => joined.delete(room));
        })
        .catch(() => {
          localStorage.removeItem(TOKEN_KEY);
          setAuth('needs-auth');
        });
    } else setAuth('needs-auth');
  };
  sock.onmessage = (ev) => {
    let m: ServerMsg;
    try {
      m = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (m.t === 'ack') {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.ok) p.resolve(m.data);
      else p.reject(new Error(m.error ?? 'Request failed'));
      return;
    }
    if (m.t === 'snapshot') localStorage.setItem(TOKEN_KEY, m.token);
    applyServer(m);
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    setConn('offline');
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error('Connection lost. Reconnecting…'));
      pending.delete(id);
    }
    const delay = Math.min(8000, 500 * 2 ** retry++);
    setTimeout(connect, delay);
  };
}

export function start() {
  if (started) return;
  started = true;
  connect();
}

export function request<T = unknown>(msg: ClientMsg, timeoutMs = 10000): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      reject(new Error('Not connected yet. Hang on a second'));
      return;
    }
    const id = seq++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('The server took too long. Try again'));
    }, timeoutMs);
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
    ws.send(JSON.stringify({ ...msg, id }));
  });
}

/** Fire-and-forget (typing indicators). */
export function send(msg: ClientMsg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

export async function joinRoom(room: string) {
  if (room.startsWith('m:')) joined.add(room);
  const r = await request<{ messages: []; trades?: Trade[] }>({ t: 'room:join', room });
  applyServer({ t: 'room', room, messages: r.messages });
  if (r.trades) setTape(room.slice(2), r.trades);
}

export function leaveRoom(room: string) {
  joined.delete(room);
  send({ t: 'room:leave', room });
}

export function signOut() {
  localStorage.removeItem(TOKEN_KEY);
  location.hash = '#/';
  location.reload();
}

export function isAuthed() {
  return useStore.getState().auth === 'authed';
}
