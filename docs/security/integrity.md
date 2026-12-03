# Security and game integrity pass (branch `security-and-integrity`)

This builds on `docs/security/README.md` (security checklist, 12 November) and `docs/AUDIT_REPORT.md` (8 November). Items those reports proved are reused, not redone.

## Section A: secrets exposure and spend caps

| Item | Result | Evidence | Files |
|---|---|---|---|
| A1.1 Secret inventory | PASS | 73 variables listed in `.env.example`, each marked REQ, REC or OPT and as game, admin or both. Server-only keys: Supabase service and secret keys, Anthropic, Resend, Resend webhook, admin and internal secrets, signing and encryption keys, Turnstile secret, deploy drain token, origin secret. | `.env.example` |
| A1.2 Values that reach the browser | PASS | No `VITE_`, `NEXT_PUBLIC_`, `REACT_APP_` or `PUBLIC_` variables (no build step). `/api/config/public` sends only the Supabase URL and **anon** key, analytics provider and id, the Turnstile site key, company details and footer links: all public by design. | `server/index.js` |
| A1.3 `.env` files and build | PASS | `.env` and `.env.*` are git-ignored. No env, dump, key or backup file is tracked. No Dockerfile; Railway builds with Nixpacks. Static serving is limited to `client/`. | `.gitignore` |
| A2.1 Built output and live scan | PASS | No build step. Playwright loaded 16 live pages: 90 HTML, JS, CSS and JSON responses (1.4 MB) scanned for 12 secret patterns. **0 findings.** The one `sk-` match was a competition slug made of words. The one JWT seen has role `anon`. | `scratchpad jsscan.js` |
| A2.2 Source maps | PASS | None in `client/`; `.map` requests 404 on the live site. | |
| A2.3 Bot paths, live | PASS | 31 paths (`/.env*`, `/.git/*`, `/package*.json`, `/server.js`, `*.sql`, `*.zip`, `/swagger`, `/metrics`, `/graphql`, `/wp-admin`, `*.php`, folder listings and more) on **both** www and admin: **all 404**. `/health` shows only `ok` and uptime. | |
| A2.4 Static serving | PASS (kept `ignore`) | Game: `express.static(client/, { dotfiles: 'ignore' })`. A dotfile request falls through to a plain 404, which reveals less than `deny`'s 403. Admin serves only `/css`, `/js`, `/components` and `/icons`. | `server/index.js`, `admin/server.js` |
| A2.5 Error pages | PASS | Unknown API route gives `{"error":"Not found"}`. Profile with a bad id gives a plain message. A malformed URL is turned away by Cloudflare's edge before it reaches us: the server kept running and its uptime kept rising, checked live. No stack traces (the production check script verifies this in CI). | `scripts/prod-check.js` |
| A2.6 Headers | PASS | `server: cloudflare`, no `X-Powered-By`, CSP on every page, HSTS, no CORS header for a foreign origin, admin `X-Robots-Tag: noindex` and robots `Disallow: /`. | |
| A2.7 Admin exposure | PARTIAL | `admin.spikeandcrush.com` behind Cloudflare with the origin lock on (direct requests 403), login rate limited, 2FA for the master account, not indexed. **Not behind Cloudflare Access** yet (dashboard step 7 in `docs/my-security-todo.md`). | |
| A2.8 Supabase and RLS | PASS (12 Nov) | Reused from the security checklist item 5: RLS on all tables, anon reads only public sponsor rows, 0 rows written by player tokens. The prod policy list you ran on 9 November matches. | |
| A2.9 Git history | PASS | `npm run test:secrets` (history mode): **0 findings**. The one known old leak (admin password fallback) is allow-listed and was rotated 12 Nov. | `scripts/secret-scan.js` |
| A2.10 Logs | FIXED | The email sender printed the recipient address when no Resend key was set; it now prints only the subject. Failed sends print a reason, never an address. Railway's own logs are UNVERIFIED (no access). | `admin/lib/email.js` |
| A3 Bot probes | FIXED | New probe guard on both servers: a plain 404 before any other work, counted in Tech health as a hashed visitor (never the IP), and a visitor who sends 20 probes in 10 minutes is blocked for 15 (`/health` always answers). Tested locally: 20 probes 404, then 429 site-wide for that visitor only. | `server/probeGuard.js` |
| A3 Startup check, env file | PASS (12 Nov) | `server/envCheck.js` stops both servers in production on a missing or placeholder variable. | |
| A3 Rotation runbook | DONE | `docs/key-rotation.md`. Nothing needs rotating now. | |
| A3 Old Stripe | PASS in code | No Stripe package, key or route left. **Revoke the keys in Stripe** (to-do item 4). | |
| A4.1 Support chat caps | FIXED | Per IP 20 messages per 15 minutes, per conversation 10 a minute and 50 a day per visitor. Message max 2,000 characters, reply max 1,024 tokens, AI answers per account 30 an hour, **new** 40 AI answers per conversation, daily token cap **now saved in the database** (a restart no longer resets it), **new** admin off switch and editable cap (Support analytics), **new** email alerts at 50, 80 and 100%. Over a limit a person takes the chat and the player sees "Support is busy right now… or email us". Never an error. | `server/support/budget.js`, `server/support/service.js`, `admin/routes/support.js`, `admin/support-analytics.html` |
| A4.2 Email abuse | FIXED | **New** per-recipient cap (8 an hour to any outside address) and daily cap (3,000 per server, alerts at 80% and 100%) inside the one email sender. **Fixed:** the partner and contact form confirmations repeated the visitor's typed name and company to whatever address they typed, so they could be used to send someone our email containing their text. They now repeat nothing typed. No endpoint sends free text to an address a visitor chooses. | `admin/lib/emailGuard.js`, `admin/lib/email.js`, `server/lobby.js`, `server/leads.js` |
| A4.3 Supabase and Railway spend | TO DO (you) | Steps in `docs/my-security-todo.md` items 5 and 6. Current dashboard settings UNVERIFIED (no dashboard access). | |
| A4.4 Abuse tests (dev) | PASS | Local server on dev, emails in dry run, no AI calls made (0 in the log): AI off gives the busy message; over the token cap gives the busy message; 22 rapid messages trip the limit with no 5xx; 20 probes then a block. Unit tests: `test/integrity-a.test.js` (6 tests). | |
| A5 Dashboard checklist | DONE | `docs/my-security-todo.md` | |

**Secrets to rotate now:** none found. Revoke the unused Stripe keys.

## Section B: game integrity, abuse, accounts, resilience, privacy

Attack and abuse tests ran against a local server on the **dev** database only. Production was only probed with read-only GET and HEAD requests.

| Item | Before | After | Evidence | Files |
|---|---|---|---|---|
| B1.1 Server price and timing | PROVEN | PASS + FIXED | The order payload has no price or time field. A forged price of 0.000001 and timestamp 0 filled at the server price. **New** price age rule: orders are refused while the last price is over 2 s old after a stall (closing never refused). | `server/gameEngine.js`, `test/integrity-b1-price.test.js` |
| B1.2 Latency advantage | NOT MEASURED | MEASURED | 53 instruments, 30 matches: an order arriving 380 ms later fills at a different price 82% of the time, about $4.84 per lot on average (gold up to $20). The difference is random in direction. A "fill at the price the client saw" window would let cheaters pick prices, so nothing was changed. | `scratchpad latency.js` |
| B1.3 Forged socket events | PARTIAL | PASS | Unknown event ignored. A trade into another player's match refused. Malformed payload refused. 300 KB message: socket dropped. 1,000 events in a burst: 960 refused "Slow down". Server healthy, 0 coins changed. | `scratchpad attackB.js` |
| B1.4 Races and double spend | PARTIAL | PASS | 50 parallel streak claims paid once (+5). 50 parallel Quick War joins gave 1 seat and 1 fee (10 coins). Every coin move goes through `coin_apply` with an idempotency key (audit of 8 Nov). | |
| B1.5 Collusion | NOT DONE | DONE | Admin **Integrity** page flags repeat pairs, win-trading, card targeting by one player or a group, and shared network or device. Never auto-bans; review, dismiss and warn are audit-logged. Staged cheaters on dev were all flagged. Private rooms confirmed unranked. | `server/integrity.js`, `admin/integrity.html`, `admin/routes/integrity.js` |
| B1.6 Bots and EAs | NOT DONE | DONE | Machine-regular timing, inhumanly fast actions, round-the-clock trading, identical openings. A staged script was flagged; irregular human play was not. Aggregate timing only, no keystroke logging. | same |
| B1.7 Leak paths | PARTIAL | FIXED | Other players' positions, unused cards and account numbers were already hidden. **Fixed:** a private room's join code was shown to anyone by match id; now only its own players get it. | `server/gameEngine.js` |
| B1.8 Immutable records | PARTIAL | PARTIAL | Coin moves are append-only through `coin_apply`, and corrections are new rows. Not done: a database trigger blocking UPDATE and DELETE, because account deletion cascades through `coin_transactions` today. It needs an anonymise-on-delete design first (see B6.1). | |
| B2.1 Welcome-bonus farming | PARTIAL | FIXED | Email verification and Turnstile already existed. **New:** disposable inboxes refused, 10 sign-ups per network per day. **Not changed (your decision):** releasing the 500 coins after the first match instead of at sign-up. | `server/accountRules.js` |
| B2.2 Mission caps | PROVEN | PROVEN | `test/fire` engine tests: per-minute and per-match caps, never twice for one trade. | |
| B2.3 Referral abuse | PROVEN | PROVEN | Invite reward only after the friend finishes a real match with another real player, 50 max (invite rules). | |
| B2.4 `/go/` open redirect | UNTESTED | PASS | 40 path and query tricks across `/go/:id`, `/go/l/` and `/go/c/`: none leave the site. The destination is only ever the stored one. Bot user agents are already excluded from counts. | |
| B2.5 One entry per person | PARTIAL | PARTIAL | Competition entry is one per account. Duplicate-person checks now show on the Integrity page (shared network or device). | |
| B3.1 Credential stuffing | PARTIAL | FIXED | Login limits per IP and account already existed, with generic errors. **New:** breached passwords refused at sign-up, change and reset. Have I Been Pwned range API, 5-character prefix only. | |
| B3.2 2FA | PARTIAL | PARTIAL | Optional player 2FA exists. Admin 2FA is mandatory (enrolment forced at login) and wrong codes are rate-limited. **Missing:** recovery codes (needs a column). | |
| B3.3 New-device alerts | NOT DONE | DONE | Email on a new browser and device (device and country only). **New** "Sign out all other devices"; on dev the other device could no longer refresh its sign-in. | `server/loginAlerts.js` |
| B3.4 Takeover paths | PROVEN | PROVEN | Email and password changes need the current password and notify the old email. Reset never reveals whether an account exists. Staff can't see or set passwords. | |
| B3.5 Names | PARTIAL | FIXED | Character rules already existed. **New:** reserved and staff look-alike names, partner names and offensive names refused (normalised: Adm1n, SUPPORT_). | |
| B3.6 Report, block, mute | PROVEN | PROVEN | Reports queue in admin Players. Blocks hide players from each other and stop requests and invites. The Integrity page links to the reports. | |
| B3.7 Age gate | NOT DONE | DONE | Required "I am 18 or older" at sign-up; the Google line confirms it. Only the time it was declared is stored. `[LEGAL REVIEW]` UAE rules on minors. Not added yet at the competition claim step. | |
| B4.1 WebSocket hardening | PARTIAL | FIXED | Auth on connect, origin check, 100 KB messages and per-socket rate limits already existed. **New:** 50 connections per address and 12 per account. 5,000 junk connections refused in 2 s and the server stayed healthy. | |
| B4.2 Request limits | PROVEN | PROVEN | JSON 200 KB, avatar 2 MB, limits on every public form and route (security checklist item 8). | |
| B4.3 Browser protections | PARTIAL | PARTIAL | CSP, frame-ancestors none, nosniff, Referrer-Policy and Permissions-Policy are all live. Scripts are pinned with SRI. Inline scripts are still allowed, because 60 pages use them. | |
| B4.4 Object and property access | PARTIAL | FIXED | **Critical, fixed and live 2026-11-21:** public profiles returned email, login id, ban, 2FA, coins and settings to anyone. A's requests for B's coins, matches and admin functions are refused. | `server/publicProfile.js` |
| B4.5 SSRF | PROVEN | PROVEN | The server only fetches fixed hosts (Resend, Anthropic, Have I Been Pwned, Cloudflare). No user-supplied URL is ever fetched. | |
| B4.6 Supply chain | PARTIAL | FIXED | `npm ci` and `npm audit` (high) in CI, secret scan in CI and pre-commit, no install scripts. **New:** Dependabot. Branch protection and GitHub push protection are your steps. | `.github/dependabot.yml` |
| B4.7 Email DNS | UNVERIFIED | REPORTED | DKIM present, DMARC quarantine. **No SPF on the bare domain, and no CAA records.** Steps in `docs/my-security-todo.md` item 9. | |
| B4.8 Lookalike domains | UNVERIFIED | REPORTED | 13 lookalikes checked, all unregistered. You need to register them (item 10). | |
| B5.1 Backups and restore drill | UNVERIFIED | UNVERIFIED | Supabase Pro daily backups (owner kept Pro). The restore drill needs the dashboard (item 13). Recovery point is up to 24 hours. Point-in-time recovery is a paid add-on and was declined. | |
| B5.2 Kill switches | PARTIAL | FIXED | Mode, Discover, sponsor and AI switches already existed. **New:** maintenance mode, sign-ups and claimable rewards. Live in 1.8 s, off in 4.6 s, reason required, audit-logged. Running matches always finish. | `server/featureFlags.js`, admin System |
| B5.3 Staging | PARTIAL | PARTIAL | A separate dev Supabase project with its own keys exists. There is no separate Railway staging service. Migrations are written to be safe to run again; written rollbacks are not done. | |
| B5.4 Monitoring | PARTIAL | PARTIAL | UptimeRobot is set up (owner). Server error and alert emails exist. No front-end error tracking service (Sentry) yet. | |
| B5.5 Load test | PROVEN | PROVEN | `docs/CAPACITY.md`: 2,000 live matches at 38% of a core and 461 MB; 8,000 sockets. | |
| B5.6 Incident runbook | NOT DONE | DONE | `docs/incident-runbook.md`, with a breach checklist and a template for telling players. | |
| B5.7 Admin safety | PARTIAL | PARTIAL | The admin audit log records every action, and the new actions need a reason. **Missing:** second-admin approval for balance corrections. | |
| B6.1 Export and delete | PARTIAL | FIXED | Self-service delete already existed. **New:** "Download my data", own data only, 3 an hour, no secrets. Admin request queue and anonymised deletion: not done. | |
| B6.2 Processors and AI redaction | PARTIAL | FIXED | `docs/security/processors.md`. **Fixed:** the support chat now masks emails, passwords, login tokens, API keys and phone numbers before the Claude API (only cards and bank numbers were masked before). | `server/support/safety.js` |
| B6.3 Consent and notices | PROVEN | PROVEN | The cookie banner gates Google Analytics; our own analytics is cookieless. A "Simulated trading, not financial advice, 18+" line is on sign-up. `[LEGAL REVIEW]` the wording. | |
| B6.4 Breach checklist | NOT DONE | DONE | In the incident runbook. | |
