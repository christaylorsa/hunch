import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core, GameError, emptyDB, cleanText, LIMITS } from './core.ts';
import { Sim } from './sim.ts';
import { START_BALANCE } from '../shared/game.ts';
import { CREATE_BOND, pot, TRADE_FEE, reserveAt } from '../shared/curve.ts';
import { repTier } from '../shared/rules.ts';

const HOUR = 3600_000;
const T0 = Date.now();
const base = { details: '', emoji: '🌧️', color: '#8FB8FF', category: 'world' as const, visibility: 'public' as const, bubbleId: null, ticker: '', openSide: null, openAmount: 0 };

function world() {
  const core = new Core(emptyDB());
  const alice = core.createUser({ handle: 'alice' });
  const bob = core.createUser({ handle: 'bob' });
  const carol = core.createUser({ handle: 'carol' });
  const m = core.createMarket(alice.id, { ...base, question: 'Will it rain tomorrow?', endsAt: T0 + HOUR }, T0);
  return { core, alice, bob, carol, m };
}

/** Closes the market and has the creator call it. */
function settleNow(core: Core, creatorId: string, marketId: string, outcome: 'yes' | 'no' | 'void', at = T0 + 2 * HOUR) {
  core.tick(at);
  core.resolve(creatorId, marketId, outcome, at);
}

test('creating a market takes the bond and mints nothing yet', () => {
  const { alice, m } = world();
  assert.equal(alice.balance, START_BALANCE - CREATE_BOND);
  assert.equal(m.yesSupply + m.noSupply, 0);
  assert.equal(m.ticker, 'TOMORROW');
});

test('harm markets are refused, anything else goes', () => {
  const { core, alice } = world();
  assert.throws(() => core.createMarket(alice.id, { ...base, question: 'Will the mayor be killed this year?', endsAt: T0 + HOUR }, T0), /dying, being killed/);
  assert.doesNotThrow(() => core.createMarket(alice.id, { ...base, question: 'Will the deadline slip to Friday?', endsAt: T0 + HOUR }, T0 + LIMITS.createCooldownMs));
});

test('buy mints tokens, pays creator fee, tracks holders', () => {
  const { core, alice, bob, m } = world();
  core.buy(bob.id, m.id, 'yes', 10, {}, T0);
  assert.equal(bob.balance, START_BALANCE - 10);
  assert.ok(Math.abs(alice.balance - (START_BALANCE - CREATE_BOND + 10 * TRADE_FEE)) < 1e-9);
  const p = core.db.positions[`${m.id}:${bob.id}`];
  assert.ok(Math.abs(p.yes - m.yesSupply) < 1e-6);
  assert.equal(m.holders.yes, 1);
  assert.ok(bob.badges.includes('early'));
  core.sell(bob.id, m.id, 'yes', p.yes, {}, T0);
  assert.equal(m.holders.yes, 0);
});

test('tokens freeze at close', () => {
  const { core, bob, m } = world();
  core.buy(bob.id, m.id, 'yes', 2, {}, T0);
  core.tick(m.endsAt + 1);
  assert.equal(m.status, 'closed');
  assert.throws(() => core.buy(bob.id, m.id, 'yes', 1, {}, m.endsAt + 2), /frozen/);
  assert.throws(() => core.sell(bob.id, m.id, 'yes', 1, {}, m.endsAt + 2), /frozen/);
});

test('the creator call is final; winners claim the whole pot', () => {
  const { core, alice, bob, carol, m } = world();
  core.buy(bob.id, m.id, 'yes', 10, {}, T0);
  core.buy(carol.id, m.id, 'no', 10, {}, T0);
  const potBefore = pot(m) + CREATE_BOND; // bond joins the prize (never graduated)
  settleNow(core, alice.id, m.id, 'yes');
  assert.equal(m.status, 'resolved');
  const p = core.db.positions[`${m.id}:${bob.id}`];
  assert.ok(Math.abs(p.prize - potBefore) < 1e-4);
  assert.equal(core.db.positions[`${m.id}:${carol.id}`].prize, 0);
  const before = bob.balance;
  core.claim(bob.id, m.id);
  assert.ok(Math.abs(bob.balance - before - p.prize) < 1e-6);
  assert.throws(() => core.claim(bob.id, m.id), /Already claimed/);
  assert.throws(() => core.claim(carol.id, m.id), /Nothing to claim/);
  assert.equal(bob.stats.wins, 1);
  assert.equal(carol.stats.losses, 1);
});

test('only the creator calls it; VOID refunds both sides', () => {
  const { core, alice, bob, carol, m } = world();
  core.buy(bob.id, m.id, 'yes', 10, {}, T0);
  core.buy(carol.id, m.id, 'no', 30, {}, T0);
  core.tick(T0 + 2 * HOUR);
  assert.throws(() => core.resolve(bob.id, m.id, 'yes', T0 + 2 * HOUR), /creator/);
  core.resolve(alice.id, m.id, 'void', T0 + 2 * HOUR);
  assert.equal(m.status, 'resolved');
  const pb = core.db.positions[`${m.id}:${bob.id}`].prize;
  const pc = core.db.positions[`${m.id}:${carol.id}`].prize;
  assert.ok(pb > 9 && pb < 10.5, `bob ${pb}`);
  assert.ok(pc > 29 && pc < 31, `carol ${pc}`);
});

test('creator who never calls it is slashed and the market voids', () => {
  const { core, bob, m } = world();
  core.buy(bob.id, m.id, 'yes', 5, {}, T0);
  core.tick(m.endsAt + 1);
  core.tick(m.resolveBy + 1);
  assert.equal(m.status, 'resolved');
  assert.equal(m.outcome, 'void');
  const p = core.db.positions[`${m.id}:${bob.id}`];
  assert.ok(p.prize > 4.9, `${p.prize}`); // refund plus the slashed bond
});

test('traders review the call and build the creator reputation', () => {
  const { core, alice, bob, carol, m } = world();
  const dan = core.createUser({ handle: 'dan' });
  core.buy(bob.id, m.id, 'yes', 5, {}, T0);
  core.buy(carol.id, m.id, 'no', 5, {}, T0);
  assert.throws(() => core.review(bob.id, m.id, 'up'), /settled/);
  settleNow(core, alice.id, m.id, 'yes');
  assert.equal(alice.rep.calls, 1);
  assert.throws(() => core.review(alice.id, m.id, 'up'), /own market/);
  assert.throws(() => core.review(dan.id, m.id, 'up'), /at least 0.1 SOL/);
  core.review(bob.id, m.id, 'up');
  core.review(carol.id, m.id, 'down');
  core.review(carol.id, m.id, 'up'); // changed their mind
  assert.deepEqual(m.reviews, { up: 2, down: 0 });
  assert.deepEqual({ up: alice.rep.up, down: alice.rep.down }, { up: 2, down: 0 });
  assert.equal(core.db.positions[`${m.id}:${carol.id}`].review, 'up');
  assert.equal(repTier(alice.rep), 'new');
  assert.equal(repTier({ up: 2, down: 3, calls: 5 }), 'low');
  assert.equal(repTier({ up: 10, down: 1, calls: 11 }), 'trusted');
});

test('reports hide a market after three people flag it', () => {
  const { core, alice, bob, carol, m } = world();
  const dan = core.createUser({ handle: 'dan' });
  const fresh = core.createUser({ handle: 'fresh' });
  for (const u of [bob, carol, dan, fresh]) u.stats.bets = 3;
  fresh.stats.bets = 0;
  assert.throws(() => core.report(alice.id, m.id), /own/);
  assert.throws(() => core.report(fresh.id, m.id), /3 bets/, 'brand-new accounts cannot report');
  core.report(bob.id, m.id);
  core.report(carol.id, m.id);
  assert.equal(m.flagged, false);
  core.report(dan.id, m.id);
  assert.equal(m.flagged, true);
});

test('bubble markets and rooms are private to members', () => {
  const { core, alice, bob, carol } = world();
  const b = core.createBubble(alice.id, { name: 'Crew', emoji: '🫧', color: '#8FB8FF', members: [bob.id] });
  const pm = core.createMarket(alice.id, { ...base, question: 'Will Bob be late again?', endsAt: T0 + HOUR, visibility: 'bubble', bubbleId: b.id }, T0 + LIMITS.createCooldownMs);
  assert.ok(core.canSeeMarket(bob.id, pm));
  assert.ok(!core.canSeeMarket(carol.id, pm));
  assert.throws(() => core.buy(carol.id, pm.id, 'yes', 1, {}, T0), /not found/);
  assert.throws(() => core.holdersOf(carol.id, pm.id), /not found/);
  assert.throws(() => core.postChat(carol.id, `b:${b.id}`, 'hi'), GameError);
  assert.throws(() => core.postChat(alice.id, 'lobby', '', pm.id), /private/);
  core.joinBubble(carol.id, b.code);
  assert.ok(core.canSeeMarket(carol.id, pm));
  core.leaveBubble(carol.id, b.id);
  assert.ok(!core.canSeeMarket(carol.id, pm));
});

test('graduation returns the bond at an honest finish', () => {
  const { core, alice, bob, carol, m } = world();
  core.buy(bob.id, m.id, 'yes', 40, {}, T0);
  core.buy(carol.id, m.id, 'no', 40, {}, T0);
  assert.ok(m.graduatedAt);
  const before = alice.balance;
  settleNow(core, alice.id, m.id, 'yes');
  assert.ok(Math.abs(alice.balance - before - CREATE_BOND) < 1e-6);
});

test('daily drop: once per 20h, streak builds', () => {
  const { core, bob } = world();
  assert.equal(core.claimDaily(bob.id, T0, 0), 2);
  assert.throws(() => core.claimDaily(bob.id, T0 + HOUR), /not ready/);
  core.claimDaily(bob.id, T0 + 21 * HOUR, 0.999);
  core.claimDaily(bob.id, T0 + 42 * HOUR, 0.5);
  assert.equal(bob.streak, 3);
});

test('seeded world is consistent', () => {
  const core = new Core(emptyDB());
  new Sim(core).seed();
  const markets = Object.values(core.db.markets);
  assert.ok(markets.length >= 15);
  for (const m of markets) {
    assert.ok(m.history.length > 1, m.question);
    const ySum = Object.values(core.db.positions).filter((p) => p.marketId === m.id).reduce((a, p) => a + p.yes, 0);
    assert.ok(Math.abs(ySum - m.yesSupply) < 1e-3, `supply mismatch ${m.question}`);
  }
  assert.equal(markets.filter((m) => m.status === 'resolved').length, 3);
  for (const m of markets) {
    assert.ok(!m.question.includes('{end}') && !m.details.includes('{end}'), `unfilled date in ${m.question}`);
    assert.ok(m.question.length <= 120, m.question);
  }
});

test('quick-fire demo markets are specific and resolve from what really happened', () => {
  const core = new Core(emptyDB());
  const sim = new Sim(core);
  sim.seed();
  for (let i = 0; i < 40; i++) sim.spawnShortMarket();
  const quick = Object.values(core.db.markets).filter((m) => m.details && m.endsAt - m.createdAt < 2 * HOUR && m.status === 'open');
  assert.ok(quick.length >= 1);
  for (const m of quick) {
    assert.ok(sim.special.has(m.id), `no truthful rule for ${m.question}`);
    assert.ok(/minutes/.test(m.question), m.question);
    const outcome = sim.special.get(m.id)!();
    assert.ok(outcome === 'yes' || outcome === 'no');
  }
});

// ---------- security & money-safety ----------

/** Every SOL in the system: balances + both curve reserves + forfeited bonus + held bonds + unclaimed prizes. */
function totalSol(core: Core): number {
  let t = 0;
  for (const u of Object.values(core.db.users)) t += u.balance;
  for (const m of Object.values(core.db.markets)) {
    if (m.status === 'resolved') continue;
    t += pot(m) + m.bond;
  }
  for (const p of Object.values(core.db.positions)) if (p.settled && !p.claimed) t += p.prize;
  return t;
}

test('money is conserved and claims never exceed the pot, across hundreds of random trades', () => {
  for (let run = 0; run < 12; run++) {
    const core = new Core(emptyDB());
    const users = Array.from({ length: 6 }, (_, i) => core.createUser({ handle: `u${run}x${i}` }));
    const m = core.createMarket(users[0].id, { ...base, question: 'Will the money add up?', endsAt: T0 + HOUR }, T0);
    const start = totalSol(core);
    let seed = run + 1;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 300; i++) {
      const u = users[Math.floor(r() * users.length)];
      const side = r() < 0.5 ? 'yes' : 'no';
      const p = core.db.positions[`${m.id}:${u.id}`];
      try {
        if (p && p[side] > 0 && r() < 0.35) core.sell(u.id, m.id, side, r() < 0.3 ? p[side] : p[side] * r(), {}, T0);
        else core.buy(u.id, m.id, side, Math.round((0.01 + r() * 8) * 100) / 100, {}, T0);
      } catch (e) {
        if (!(e instanceof GameError)) throw e;
      }
    }
    assert.ok(Math.abs(totalSol(core) - start) < 1e-4, `run ${run}: SOL leaked or appeared (${totalSol(core) - start})`);
    const ySum = Object.values(core.db.positions).reduce((a, p) => a + p.yes, 0);
    const nSum = Object.values(core.db.positions).reduce((a, p) => a + p.no, 0);
    assert.ok(Math.abs(ySum - m.yesSupply) < 1e-9 && Math.abs(nSum - m.noSupply) < 1e-9, 'holdings must add up to the supply exactly');
    const potBefore = pot(m) + (m.graduatedAt ? 0 : m.bond);
    const outcome = (['yes', 'no', 'void'] as const)[run % 3];
    settleNow(core, users[0].id, m.id, outcome);
    const prizes = Object.values(core.db.positions).reduce((a, p) => a + p.prize, 0);
    assert.ok(prizes <= potBefore + 1e-9, `run ${run}: prizes ${prizes} exceed pot ${potBefore}`);
    assert.ok(potBefore - prizes < 1e-4, `run ${run}: ${potBefore - prizes} SOL stranded in the pot`);
  }
});

test('ids like __proto__ or constructor never resolve to anything', () => {
  const { core, alice, bob } = world();
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.throws(() => core.market(id), /not found/);
    assert.throws(() => core.buy(bob.id, id, 'yes', 1, {}, T0), GameError);
    assert.throws(() => core.claim(bob.id, id), GameError);
    assert.throws(() => core.resolve(bob.id, id, 'yes'), GameError);
    assert.throws(() => core.leaveBubble(bob.id, id), GameError);
    assert.equal(core.userByToken(id), null);
    assert.equal(core.canAccessRoom(bob.id, `b:${id}`), false);
    assert.equal(core.canAccessRoom(bob.id, `m:${id}`), false);
  }
  const b = core.createBubble(alice.id, { name: 'Crew', emoji: '🫧', color: '#000', members: ['__proto__', 'constructor', bob.id, 42 as unknown as string] });
  assert.deepEqual(b.members, [alice.id, bob.id], 'only real users get added');
});

test('session tokens are stored hashed, slide forward and expire', () => {
  const { core, bob } = world();
  const token = core.issueToken(bob.id, T0);
  assert.ok(!(token in core.db.tokens), 'raw token must not be stored');
  assert.equal(core.userByToken(token, T0 + 1000)?.id, bob.id);
  assert.equal(core.userByToken(token, T0 + LIMITS.sessionTtlMs + 2000), null, 'idle sessions expire');
  const many = Array.from({ length: 8 }, (_, i) => core.issueToken(bob.id, T0 + i));
  assert.equal(Object.values(core.db.tokens).filter((s) => s.uid === bob.id).length, LIMITS.sessionsPerUser);
  assert.equal(core.userByToken(many[7], T0 + 10)?.id, bob.id, 'newest session survives');
  assert.equal(core.userByToken(many[0], T0 + 10), null, 'oldest sessions are dropped');
});

test('old saves with raw tokens are migrated to hashes', () => {
  const db = emptyDB();
  const c1 = new Core(db);
  const u = c1.createUser({ handle: 'legacy' });
  (db.tokens as Record<string, unknown>)['legacy-token-1234567890abc'] = u.id;
  const c2 = new Core(db);
  assert.equal(c2.userByToken('legacy-token-1234567890abc')?.id, u.id);
  assert.ok(!('legacy-token-1234567890abc' in db.tokens));
});

test('a bad opening bet charges nothing and leaves no half-made market', () => {
  const { core, bob } = world();
  const before = Object.keys(core.db.markets).length;
  for (const bad of [{ openSide: 'maybe', openAmount: 1 }, { openSide: 'yes', openAmount: 0.001 }, { openSide: 'yes', openAmount: 5000 }]) {
    assert.throws(() => core.createMarket(bob.id, { ...base, question: 'Will this fail cleanly?', endsAt: T0 + HOUR, ...(bad as { openSide: 'yes'; openAmount: number }) }, T0), GameError);
  }
  assert.equal(Object.keys(core.db.markets).length, before);
  assert.equal(bob.balance, START_BALANCE);
});

test('humans are rate limited when launching markets and bubbles', () => {
  const { core, alice, bob } = world();
  assert.throws(() => core.createMarket(alice.id, { ...base, question: 'Will spam work here?', endsAt: T0 + HOUR }, T0 + 1000), /one market every/);
  core.createBubble(bob.id, { name: 'One', emoji: '🫧', color: '', members: [] }, T0);
  assert.throws(() => core.createBubble(bob.id, { name: 'Two', emoji: '🫧', color: '', members: [] }, T0 + 1000), /few seconds/);
});

test('a creator holding tokens cannot call early, only after close', () => {
  const { core, alice, bob, m } = world();
  core.buy(alice.id, m.id, 'yes', 1, {}, T0);
  core.buy(bob.id, m.id, 'no', 20, {}, T0);
  assert.throws(() => core.resolve(alice.id, m.id, 'yes', T0 + 1000), /after trading closes/);
  settleNow(core, alice.id, m.id, 'no');
  assert.equal(m.outcome, 'no');
  // a creator with no tokens can still call early when the answer is known
  const m2 = core.createMarket(bob.id, { ...base, question: 'Will the launch slip a week?', endsAt: T0 + HOUR }, T0);
  core.buy(alice.id, m2.id, 'yes', 1, {}, T0);
  core.resolve(bob.id, m2.id, 'yes', T0 + 1000);
  assert.equal(m2.status, 'resolved');
});

test('leaving a bubble keeps your money reachable: see, sell and claim, but no new buys', () => {
  const { core, alice, bob } = world();
  const b = core.createBubble(alice.id, { name: 'Crew', emoji: '🫧', color: '', members: [bob.id] }, T0);
  const pm = core.createMarket(alice.id, { ...base, question: 'Will Bob be late again?', endsAt: T0 + HOUR, visibility: 'bubble', bubbleId: b.id }, T0 + LIMITS.createCooldownMs);
  core.buy(bob.id, pm.id, 'yes', 4, {}, T0);
  core.leaveBubble(bob.id, b.id);
  assert.ok(core.canSeeMarket(bob.id, pm));
  assert.throws(() => core.buy(bob.id, pm.id, 'yes', 1, {}, T0), /only sell or claim/);
  const p = core.db.positions[`${pm.id}:${bob.id}`];
  core.sell(bob.id, pm.id, 'yes', p.yes / 2, {}, T0);
  settleNow(core, alice.id, pm.id, 'yes');
  assert.ok(core.claim(bob.id, pm.id) > 0);
  assert.equal(core.canAccessRoom(bob.id, `b:${b.id}`), false, 'the bubble chat itself stays closed');
});

test('text is cleaned of invisible and spoofing characters', () => {
  assert.equal(cleanText('hi‮gnp.exe​ there', 50), 'hignp.exe there');
  assert.equal(cleanText('  lots   of\n\n\n\nspace  ', 50), 'lots of space');
  assert.equal(cleanText('line one\n\n\n\nline two', 50, true), 'line one\n\nline two');
  assert.equal(cleanText('👨‍👩‍👧 family', 50), '👨‍👩‍👧 family', 'emoji joiners survive');
  assert.equal(cleanText('🔥🔥🔥🔥', 2), '🔥🔥', 'length counts characters, not halves of emoji');
  const { core, bob } = world();
  assert.throws(() => core.postChat(bob.id, 'lobby', '​​'), /Say something/);
});

test('reserved handles cannot be taken', () => {
  const { core, bob } = world();
  assert.throws(() => core.updateProfile(bob.id, { handle: 'Admin' }), /reserved/);
  assert.notEqual(core.createUser({ handle: 'hunch' }).handle.toLowerCase(), 'hunch');
});

test('quick-fire markets void after a restart instead of guessing', () => {
  const core = new Core(emptyDB());
  const sim = new Sim(core);
  sim.seed();
  for (let i = 0; i < 40 && !Object.values(core.db.markets).some((m) => m.ticker === 'WHALE' || m.ticker === 'GM'); i++) sim.spawnShortMarket();
  const quick = Object.values(core.db.markets).find((m) => m.status === 'open' && m.endsAt - m.createdAt < 2 * HOUR);
  assert.ok(quick);
  const restarted = new Sim(core); // fresh process: no in-memory rules
  core.tick(quick.endsAt + 1);
  const realNow = Date.now;
  Date.now = () => quick.endsAt + 60_000;
  try {
    restarted.resolveClosed();
  } finally {
    Date.now = realNow;
  }
  assert.equal(quick.outcome, 'void');
  void reserveAt;
});

// ---------------- sign-in methods + profile setup ----------------

test('email sign-in finds the same account again and keeps emails private', () => {
  const core = new Core(emptyDB());
  const a = core.emailLogin('  Chris.Taylor@Example.com ', { marketing: true });
  assert.ok(a.created);
  assert.equal(a.user.handle, 'christaylor');
  assert.equal(a.user.onboarded, false, 'new accounts go through setup');
  assert.equal(a.user.email, 'chris.taylor@example.com');
  assert.deepEqual(core.toPrivate(a.user).marketing, true);
  const again = core.emailLogin('chris.taylor@example.com');
  assert.equal(again.user.id, a.user.id);
  assert.ok(!again.created);
  const pub = core.toPublic(a.user) as unknown as Record<string, unknown>;
  assert.ok(!('email' in pub) && !('marketingOptIn' in pub) && !('googleSub' in pub), 'nothing private in the public profile');
  assert.ok(!JSON.stringify(core.snapshotFor(core.createUser({ handle: 'other' }).id).users).includes('example.com'));
  assert.throws(() => core.emailLogin('not-an-email'), /does not look right/);
  assert.throws(() => core.emailLogin('new@example.com', { mayCreate: false }), /Too many new accounts/);
});

test('Google lands in the email account with the same verified address', () => {
  const core = new Core(emptyDB());
  const byEmail = core.emailLogin('ada@gmail.com').user;
  const g = core.googleLogin({ sub: 'g-1', email: 'ADA@gmail.com', name: 'Ada' });
  assert.equal(g.user.id, byEmail.id);
  assert.equal(core.googleLogin({ sub: 'g-1', email: null }).user.id, byEmail.id, 'matched on the Google id next time');
  const fresh = core.googleLogin({ sub: 'g-2', email: null, name: 'Grace Hopper' });
  assert.ok(fresh.created);
  assert.equal(fresh.user.handle, 'GraceHopper');
  assert.equal(fresh.user.marketingOptIn, null, 'marketing is opt-in, never on by default');
});

test('marketing consent records when it was given and can be withdrawn', () => {
  const core = new Core(emptyDB());
  const u = core.emailLogin('m@x.io').user;
  core.setMarketing(u.id, true, 1000);
  assert.deepEqual(u.marketingOptIn, { at: 1000, email: 'm@x.io' });
  core.setMarketing(u.id, false);
  assert.equal(u.marketingOptIn, null);
});

test('wallet sign-ups go through setup too; linking a wallet does not', () => {
  const core = new Core(emptyDB());
  const w = core.walletLogin('So1anaKey11111111111111111111111111111111', null, { marketing: true });
  assert.ok(w.created && w.user.onboarded === false && w.user.marketingOptIn);
  const e = core.emailLogin('x@y.io').user;
  core.finishOnboarding(e.id);
  const linked = core.walletLogin('AnotherKey1111111111111111111111111111111', e.id);
  assert.equal(linked.user.id, e.id);
  assert.equal(linked.user.onboarded, true);
});

test('username check, bio cleaning and finishing setup', () => {
  const core = new Core(emptyDB());
  core.createUser({ handle: 'taken' });
  const u = core.emailLogin('me@x.io').user;
  assert.equal(core.checkHandle(u.id, 'TAKEN').ok, false);
  assert.equal(core.checkHandle(u.id, 'admin').ok, false);
  assert.equal(core.checkHandle(u.id, 'ab').ok, false);
  assert.equal(core.checkHandle(u.id, u.handle).ok, true, 'your own name is not "taken"');
  assert.deepEqual(core.checkHandle(u.id, 'fresh name!'), { ok: true, handle: 'freshname', reason: '' });
  core.updateProfile(u.id, { bio: '  line one‮\n\n\n\nline two\nthree\nfour\nfive  ' + 'x'.repeat(300) });
  assert.ok([...u.bio].length <= LIMITS.bioMax);
  assert.ok(u.bio.split('\n').length <= LIMITS.bioLines);
  assert.ok(!u.bio.includes('‮'));
  assert.equal(core.finishOnboarding(u.id), true);
  assert.equal(core.finishOnboarding(u.id), false, 'the welcome only runs once');
});

test('older saves count as set up', () => {
  const db = emptyDB();
  const c1 = new Core(db);
  const u = c1.createUser({ handle: 'oldtimer' }) as unknown as Record<string, unknown>;
  for (const k of ['email', 'googleSub', 'marketingOptIn', 'photo', 'bio', 'onboarded']) delete u[k];
  const c2 = new Core(db);
  const back = c2.user(u.id as string);
  assert.equal(back.onboarded, true);
  assert.equal(back.bio, '');
  assert.equal(back.photo, null);
});
