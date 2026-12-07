import { createHash, createPublicKey, randomInt, timingSafeEqual, verify as cryptoVerify } from 'node:crypto';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

/**
 * Sign-In-With-Solana style message. The domain line lets wallets (Phantom, Solflare, Backpack)
 * warn when a different site asks you to sign it, so a phishing page cannot borrow a Hunch nonce.
 */
export function walletMessage(nonce: string, domain = 'hunch', issuedAt = ''): string {
  return [
    `${domain} wants you to sign in to Hunch with your Solana account.`,
    '',
    'This proves you own this wallet. It costs nothing and sends no transaction.',
    '',
    `URI: ${domain}`,
    `Nonce: ${nonce}`,
    ...(issuedAt ? [`Issued At: ${issuedAt}`] : []),
  ].join('\n');
}

/** True if `signature` (base58) is `pubkey`'s ed25519 signature of exactly `message`. */
export function verifyWalletSignature(pubkey: string, signature: string, message: string): boolean {
  try {
    if (typeof pubkey !== 'string' || typeof signature !== 'string' || pubkey.length > 64 || signature.length > 128) return false;
    const pub = bs58.decode(pubkey);
    const sig = bs58.decode(signature);
    return pub.length === 32 && sig.length === 64 && nacl.sign.detached.verify(new TextEncoder().encode(message), sig, pub);
  } catch {
    return false;
  }
}

// ---------------- Google ----------------

const GOOGLE_CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

type Jwk = JsonWebKey & { kid?: string };
let certCache: { keys: Jwk[]; exp: number } | null = null;

async function googleKeys(fetchImpl: typeof fetch, now: number, force = false): Promise<Jwk[]> {
  if (!force && certCache && certCache.exp > now) return certCache.keys;
  const res = await fetchImpl(GOOGLE_CERTS, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Google certs ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
  certCache = { keys: body.keys ?? [], exp: now + Math.min(maxAge, 86_400) * 1000 };
  return certCache.keys;
}

function b64url(part: string): Buffer {
  return Buffer.from(part, 'base64url');
}

export interface GoogleIdentity {
  sub: string;
  email: string | null; // only set when Google has verified it
  name: string;
}

/**
 * Checks a Google Identity Services ID token the way Google's own libraries do: RS256 signature
 * against Google's published keys, issuer, audience (our client ID), expiry, and the nonce this
 * connection handed out, so a token lifted from another site or session cannot be replayed here.
 */
export async function verifyGoogleIdToken(
  token: unknown,
  opts: { clientId: string; nonce: string | null; now?: number; fetchImpl?: typeof fetch; keys?: Jwk[] },
): Promise<GoogleIdentity | null> {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const now = opts.now ?? Date.now();
  try {
    const header = JSON.parse(b64url(parts[0]).toString('utf8')) as { alg?: string; kid?: string };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const fetchImpl = opts.fetchImpl ?? fetch;
    let keys = opts.keys ?? (await googleKeys(fetchImpl, now));
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk && !opts.keys) {
      keys = await googleKeys(fetchImpl, now, true); // Google rotated its keys
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return null;
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    const ok = cryptoVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, b64url(parts[2]));
    if (!ok) return null;
    const p = JSON.parse(b64url(parts[1]).toString('utf8')) as Record<string, unknown>;
    const skew = 60;
    if (!GOOGLE_ISSUERS.has(String(p.iss))) return null;
    if (p.aud !== opts.clientId) return null;
    if (typeof p.exp !== 'number' || p.exp + skew < now / 1000) return null;
    if (typeof p.iat === 'number' && p.iat - skew > now / 1000) return null;
    if (opts.nonce !== null && p.nonce !== opts.nonce) return null;
    if (typeof p.sub !== 'string' || !p.sub) return null;
    const verified = p.email_verified === true || p.email_verified === 'true';
    return { sub: p.sub, email: verified && typeof p.email === 'string' ? p.email : null, name: typeof p.name === 'string' ? p.name : '' };
  } catch {
    return null;
  }
}

// ---------------- email codes ----------------

/** Six digits from the OS random source. */
export function emailCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function sameCode(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
}
