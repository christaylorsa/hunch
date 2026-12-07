import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'feed' }
  | { name: 'market'; id: string }
  | { name: 'bubbles' }
  | { name: 'bubble'; id: string }
  | { name: 'leaders' }
  | { name: 'profile'; id: string | null };

export function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  switch (parts[0]) {
    case 'm':
      return parts[1] ? { name: 'market', id: parts[1] } : { name: 'feed' };
    case 'bubbles':
      return { name: 'bubbles' };
    case 'b':
      return parts[1] ? { name: 'bubble', id: parts[1] } : { name: 'bubbles' };
    case 'leaders':
      return { name: 'leaders' };
    case 'me':
      return { name: 'profile', id: null };
    case 'u':
      return { name: 'profile', id: parts[1] ?? null };
    default:
      return { name: 'feed' };
  }
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  return parse(hash);
}

export function go(path: string) {
  if (location.hash !== `#${path}`) location.hash = path;
  window.scrollTo({ top: 0 });
}
