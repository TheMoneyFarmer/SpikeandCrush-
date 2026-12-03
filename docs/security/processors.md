# Who sees player data (processor register, security pass B6.2)

| Service | What it does for us | Player data it gets | Not sent |
|---|---|---|---|
| **Supabase** | Database, sign-in and file storage | Everything stored about an account: username, email, hashed password (held by Supabase Auth), coins, matches, trades, login history (IP and browser, cleared after `LOGIN_IP_RETENTION_DAYS`) | Nothing held back: it is our database |
| **Railway** | Runs our two servers | Every request passes through it; server logs (we don't log emails, passwords or tokens) | |
| **Cloudflare** | Sits in front of the site: protection, caching, Turnstile on sign-up, optional Web Analytics | IP address, browser, pages requested | Account details |
| **Resend** | Sends email and receives mail to hello@ | Recipient email, username, and the email's content | Passwords, tokens |
| **Anthropic (Claude API)** | Writes support chat answers | The chat message after masking, plus help articles and the player's own masked account summary (handle, rating, masked email) | Card and bank numbers, long numbers, CVV, **email addresses, passwords, login tokens, API keys and phone numbers** (masked since 2026-11-22, `server/support/safety.js`) |
| **Google Analytics** (only if `ANALYTICS_PROVIDER=ga4` and the visitor accepts the cookie banner) | Visit counts | Pages viewed, shortened IP | Emails, account ids |
| **Google** (sign-in) | "Continue with Google" | Google sends us the player's name and email; Google knows they used our site | |
| **Have I Been Pwned** | Breached-password check at sign-up, change and reset | The first 5 characters of the password's SHA-1 hash only, padded | The password or its full hash |

Our own analytics (the collector at `/api/collect`) is first-party, cookieless, and stored in Supabase. Sponsors and partners only ever get **aggregate** counts.

`[LEGAL REVIEW]` Check the privacy policy names each of these services and what they get, and whether data processing agreements or transfer terms are needed for each, under UAE data protection law and for any EU or UK players.
