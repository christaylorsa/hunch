import { test } from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { walletMessage, verifyWalletSignature } from './auth.ts';

test('accepts a real wallet signature and rejects tampering', () => {
  const kp = nacl.sign.keyPair();
  const pubkey = bs58.encode(kp.publicKey);
  const msg = walletMessage('abc123', 'localhost:4321', '2026-12-03T10:00:00.000Z');
  const sig = bs58.encode(nacl.sign.detached(new TextEncoder().encode(msg), kp.secretKey));
  assert.ok(verifyWalletSignature(pubkey, sig, msg));
  assert.ok(!verifyWalletSignature(pubkey, sig, walletMessage('other-nonce', 'localhost:4321', '2026-12-03T10:00:00.000Z')));
  assert.ok(!verifyWalletSignature(pubkey, sig, walletMessage('abc123', 'evil.example', '2026-12-03T10:00:00.000Z')), 'a message for another domain must not verify');
  assert.ok(!verifyWalletSignature(bs58.encode(nacl.sign.keyPair().publicKey), sig, msg));
  assert.ok(!verifyWalletSignature('not-base58!!', sig, msg));
  assert.ok(!verifyWalletSignature(['x'] as unknown as string, sig, msg), 'non-string input is refused');
});

test('the message names the site so wallets can flag phishing', () => {
  const msg = walletMessage('n1', 'hunch.example', '2026-12-03T10:00:00.000Z');
  assert.match(msg, /^hunch\.example wants you to sign in/);
  assert.match(msg, /Nonce: n1/);
});

// ---------------- Google ID tokens ----------------
import { generateKeyPairSync, sign as rsaSign } from 'node:crypto';
import { verifyGoogleIdToken, sameCode, emailCode } from './auth.ts';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const NOW = Date.UTC(2026, 11, 3, 12);

function idToken(claims: Record<string, unknown>, kid = 'k1', key = privateKey) {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = enc({ alg: 'RS256', kid, typ: 'JWT' });
  const body = enc({ iss: 'https://accounts.google.com', aud: 'client-1', sub: '1234', email: 'a@gmail.com', email_verified: true, name: 'Ada', iat: NOW / 1000, exp: NOW / 1000 + 3600, nonce: 'n1', ...claims });
  const sig = rsaSign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url');
  return `${head}.${body}.${sig}`;
}
const opts = { clientId: 'client-1', nonce: 'n1', now: NOW, keys: [jwk] };

test('a genuine Google ID token signs in', async () => {
  assert.deepEqual(await verifyGoogleIdToken(idToken({}), opts), { sub: '1234', email: 'a@gmail.com', name: 'Ada' });
});

test('Google tokens for another app, expired, replayed or forged are refused', async () => {
  assert.equal(await verifyGoogleIdToken(idToken({ aud: 'someone-else' }), opts), null, 'audience');
  assert.equal(await verifyGoogleIdToken(idToken({ iss: 'https://evil.example' }), opts), null, 'issuer');
  assert.equal(await verifyGoogleIdToken(idToken({ exp: NOW / 1000 - 3600 }), opts), null, 'expired');
  assert.equal(await verifyGoogleIdToken(idToken({ nonce: 'other' }), opts), null, 'nonce from another session');
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  assert.equal(await verifyGoogleIdToken(idToken({}, 'k1', other), opts), null, 'signed by someone else');
  assert.equal(await verifyGoogleIdToken(idToken({}, 'unknown'), opts), null, 'unknown key');
  const t = idToken({});
  const [h, , s] = t.split('.');
  const body = Buffer.from(JSON.stringify({ iss: 'accounts.google.com', aud: 'client-1', sub: 'admin', exp: NOW / 1000 + 60, nonce: 'n1' })).toString('base64url');
  assert.equal(await verifyGoogleIdToken(`${h}.${body}.${s}`, opts), null, 'edited claims');
  const none = Buffer.from(JSON.stringify({ alg: 'none', kid: 'k1' })).toString('base64url');
  assert.equal(await verifyGoogleIdToken(`${none}.${t.split('.')[1]}.`, opts), null, 'alg none');
  assert.equal(await verifyGoogleIdToken({} as unknown as string, opts), null, 'not a string');
});

test('an unverified Google email is not trusted', async () => {
  const id = await verifyGoogleIdToken(idToken({ email_verified: false }), opts);
  assert.equal(id?.email, null);
});

test('email codes are six digits and compare exactly', () => {
  for (let i = 0; i < 50; i++) assert.match(emailCode(), /^\d{6}$/);
  assert.ok(sameCode('012345', '012345'));
  assert.ok(!sameCode('012345', '12345'));
});
