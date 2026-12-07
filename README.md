# Hunch

**The first social trading prediction market.** Anyone makes a YES/NO market, everyone bets, chats live on it, and friends spin up **bubbles** (invite-only group chats with their own private markets). Creators make the call and earn a public fairness score.

Built for the Solana *Perps and Prediction Markets* hackathon (December 2026).

- Try it live: https://hunch-g3vu.onrender.com (sign in with any email; demo mode shows the code on screen. Free hosting, so the first load can take up to a minute.)
- Demo video: https://drive.google.com/file/d/1z4r2uoBI3aaMI9X3juHQbIW2mO67ZmP1/view?usp=sharing
- Status: balances are play SOL held by the server; on-chain escrow (Anchor program, YES/NO as SPL mints) is next.

## Run it

```bash
npm install
npm run build
npm start            # http://localhost:4321
```

Development with hot reload (Vite on :5173, game server on :4321):

```bash
npm run dev
```

Tests (pricing engine, game rules, privacy, wallet signatures):

```bash
npm test
```

Settings (environment variables):

| Variable   | Default   | What it does |
|------------|-----------|--------------|
| `PORT`     | `4321`    | Server port |
| `SIM`      | on        | `SIM=0` turns off the demo traders |
| `DATA_DIR` | `./data`  | Where `db.json` and profile pictures (`photos/`) are saved |
| `GOOGLE_CLIENT_ID` | none | Turns on real Google sign-in. Make an OAuth client (type Web) in Google Cloud Console and add your site as an authorised JavaScript origin |
| `RESEND_API_KEY` + `MAIL_FROM` | none | Turns on real sign-in code emails through Resend (`MAIL_FROM` like `Hunch <codes@yourdomain.com>`) |
| `DEMO_AUTH` | off (`1` in the preview launcher) | Local testing only: with no mail key the email code is shown on screen, and with no Google client ID a stand-in Google sheet signs you in. Never set it on a public server |

Delete `data/db.json` and `data/photos/` to reset everything to a freshly seeded world.

## What's in it

- **The floor**: a live feed with a "king of the hill" market, a trade ticker, sorts, category filters, and cards that shake when someone trades.
- **Outcome tokens on bonding curves** (the Oracle Predict model): every market mints `$TICKER-YES` and `$TICKER-NO`, each on its own pump.fun-style curve. The price rises as people buy, so early buyers pay less. You can trade the tokens until the market closes, then they **freeze**. When the result is final, holders of the winning token **claim** the whole pot, pro rata.
- **Graduation**: launching costs a ◎0.5 bond. Once the pot reaches the target (◎60 public, ◎12 in a bubble) the market graduates, and the creator gets the bond back at an honest finish. A market that never graduates adds the bond to the winners' prize.
- **Finality**: the creator makes the final call: YES, NO or **VOID** (neither happened, everyone gets their money back pro rata). A creator who has not called it 24h after close is slashed, and the market voids. A creator can call it early when the answer is already known, but only if they hold none of its tokens, so nobody can snipe a big bet by ending the market on it.
- **Reputation**: everyone who put ◎0.1+ into a settled market can rate the call 👍 fair or 👎 unfair. Creators build a public score (e.g. "92% fair · 40 reviews"); 10+ reviews at 85%+ earns ⭐ Trusted, and under 60% puts a ⚠️ warning on their markets. There is also a Creators leaderboard.
- **Safeguards**: creator holdings are public; reports from 3 different users hide a market from the public feed (it stays reachable by link), and only count from accounts with 3+ bets or a linked wallet; markets on anyone dying, being killed or getting hurt are refused. Everything else is allowed.
- **Market page**: an odds or token-price chart, trades, holders, an About tab, the trade panel, the creator's call buttons, a claim button, reviews and live chat.
- **Bubbles**: always pink (a softer pink than NO), so a group chat never looks like a bet. Leave a bubble and you can still see, sell and claim any market you put money into.
- **Bubbles**: create, add people, invite codes, group chat, shareable bettable market cards, bubble-only markets, and "Tail" buttons on friends' buys.
- **Game layer**: XP, levels, 15 badges, a daily spin wheel, streaks, a leaderboard, confetti and synth sounds. Numbers roll instead of jumping and flash the way they moved, balance changes float off the wallet, cards show which side gained in the last hour, the last 5 minutes of a market throb, and money buttons get a slot-cabinet light sweep.
- **Win screens**: claiming ends on a tiered screen (YOU WON, BIG WIN at 2x, MEGA WIN at 5x, or REFUND) that counts the prize up with coin ticks and a coin shower. The top-bar Claim button cashes in every prize in one tap.
- **Sign in**: Google, an emailed 6-digit code, or a wallet (Phantom, Solflare, Backpack, signed message, official logos). The marketing email opt-in sits on the same screen, unticked by default, and is stored with the time and address it was given for. It can be switched off in Edit profile.
- **Setup**: new accounts go through 3 steps: username (checked live, with ideas when it is taken), profile picture (upload a photo, cropped and shrunk in the browser, or pick a sticker and colour) and a short bio. A player card on the left fills in as you go. Picture and bio can be skipped. The Starter Bubble greets you once your username is set.

## How it works

- `shared/curve.ts`: the bonding-curve maths (price = 0.01 + 0.0001 × supply), quotes, pot, odds (share of money per side, damped while small) and settlement, including VOID refunds.
- `shared/rules.ts`: the resolve deadline, reputation thresholds, the report threshold and the harm filter.
- `server/core.ts`: every rule, applied on the server. The client only shows quotes, and the server re-prices every trade with a slippage guard.
- `server/sim.ts`: seeds the world and runs the demo traders (tagged **DEMO**). They only ever resolve or review demo-created markets, never a real user's.
  Demo markets name the teams, coins or events, the source that settles them, and the close date (dates are filled in when the server starts, so they never go stale). Quick-fire demo markets are about things that happen on Hunch itself (a ◎25+ buy, someone saying "gm" in the lobby, a market's pot or odds), so the demo creator resolves them from what actually happened. Results of real-world demo markets are simulated, and the result panel says so.

## Security

- **Sessions**: random 256-bit tokens, stored only as SHA-256 hashes, 30-day sliding expiry, newest 5 per account.
- **Wallet sign-in**: Sign-In-With-Solana style message naming the site's domain, with a one-time nonce that expires in 5 minutes, so a phishing page cannot borrow a Hunch nonce.
- **Google sign-in**: the ID token's signature is checked against Google's published keys, along with issuer, audience (your client ID), expiry and a one-time nonce tied to the connection. Only verified Google emails are trusted, and a verified email joins the account that signed up with the same address.
- **Email codes**: 6 digits from the OS random source, held in memory only, valid for 10 minutes, 5 wrong tries and the code is burnt. One code per address every 30s, 5 per hour, and 8 per network every 10 minutes.
- **Profile pictures**: resized to 320px in the browser; the server reads the real type and size from the bytes (JPG, PNG or WebP only, max 150 KB and 1024px, never SVG), saves them under a random account id, and serves them with a sandboxing CSP and nosniff.
- **Privacy**: email, Google id and marketing consent are never in the public profile or anyone else's snapshot (a test checks this).
- **WebSocket**: same-origin only (add others with `ALLOWED_ORIGINS`), 12 connections and 10 new accounts per IP per hour, a token-bucket rate limit that replies "slow down", 16 KB messages (a signed-in photo upload may be larger), no compression, and at most 24 watched markets per socket. Set `TRUST_PROXY=1` behind a reverse proxy.
- **Input**: every id is an own-property lookup (so `__proto__` and friends resolve to nothing), text is stripped of invisible and bidi-spoofing characters, and the opening bet is checked before the launch bond is charged.
- **Money**: holdings are tracked exactly so they always add up to the supply, prizes round down so claims can never exceed the pot, and a randomised test checks that no SOL leaks or appears across hundreds of trades.
- **Abuse limits**: one market every 20s and 20 unresolved markets per person, one bubble every 10s and 20 owned bubbles, and reserved handles (admin, hunch, support and similar).
- **HTTP**: strict Content-Security-Policy (no inline scripts, no framing), nosniff, no referrer, GET and HEAD only, and a path check that cannot be escaped with `..`.
- **Demo resilience**: quick-fire demo markets refund (VOID) if the server restarted before they closed, instead of guessing a result.

## Design

- **Palette, "Night Market"**: warm ink blacks (`#0F0D0B`), cream type (`#F5EFE2`), acid lime for YES (`#C8F135`), hot pink for NO (`#FF4F8B`), tangerine for heat (`#FF8A2A`) and gold for progression (`#FFD23F`). Lime and pink stay easy to tell apart for most kinds of colour blindness, and they never borrow Solana's purple and teal.
- **Type**: Unbounded (display and numbers), Onest (UI and body), Martian Mono (prices and figures). All three are self-hosted.
- **Look**: chunky black borders, hard offset shadows, tilted sticker covers, film grain and warm spotlights.

## Not done yet (play mode)

Balances are play-money SOL kept on the server. Real money would need:

1. A Solana program holding each market's curves and pot in escrow, with the tokens as real SPL mints that freeze at close.
2. Stronger Sybil resistance: reviews need ◎0.1 at stake and reports need 3 bets, but real money should weight reviews by stake or tie them to verified wallets. A creator could still trade through a second account.
3. Real moderation behind the report button, plus a legal review, because real-money prediction markets are regulated in most places.
4. A real database and horizontal scaling of the WebSocket layer.
5. A Google client ID and a mail key (see Settings) before going public, plus an unsubscribe link in marketing emails and a way to collect an email from wallet users who opted in.
