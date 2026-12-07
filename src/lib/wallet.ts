import bs58 from 'bs58';
import { request } from './socket.ts';

interface InjectedProvider {
  publicKey?: { toBase58(): string; toBytes?(): Uint8Array } | null;
  connect(opts?: unknown): Promise<unknown>;
  signMessage(msg: Uint8Array, display?: string): Promise<Uint8Array | { signature: Uint8Array }>;
}

export interface WalletOption {
  id: 'phantom' | 'solflare' | 'backpack';
  name: string;
  installUrl: string;
  provider: InjectedProvider | null;
}

declare global {
  interface Window {
    phantom?: { solana?: InjectedProvider & { isPhantom?: boolean } };
    solflare?: InjectedProvider & { isSolflare?: boolean };
    backpack?: InjectedProvider;
    solana?: InjectedProvider & { isPhantom?: boolean };
  }
}

export function walletOptions(): WalletOption[] {
  const phantom = window.phantom?.solana ?? (window.solana?.isPhantom ? window.solana : null);
  return [
    { id: 'phantom', name: 'Phantom', installUrl: 'https://phantom.com/download', provider: phantom ?? null },
    { id: 'solflare', name: 'Solflare', installUrl: 'https://solflare.com/download', provider: window.solflare?.isSolflare ? window.solflare : null },
    { id: 'backpack', name: 'Backpack', installUrl: 'https://backpack.app/download', provider: window.backpack ?? null },
  ];
}

/** Connects the wallet and proves ownership by signing a one-off message. No transaction is sent. */
export async function signInWithWallet(opt: WalletOption, marketing = false): Promise<string> {
  const p = opt.provider;
  if (!p) throw new Error(`${opt.name} is not installed in this browser`);
  await p.connect();
  const pk = p.publicKey;
  if (!pk) throw new Error('The wallet did not share a public key');
  const pubkey = pk.toBase58();
  const { nonce, message } = await request<{ nonce: string; message: string }>({ t: 'auth:nonce' });
  const signed = await p.signMessage(new TextEncoder().encode(message), 'utf8');
  const sig = signed instanceof Uint8Array ? signed : signed.signature;
  await request({ t: 'auth:wallet', pubkey, signature: bs58.encode(sig), nonce, marketing }, 30000);
  return pubkey;
}
