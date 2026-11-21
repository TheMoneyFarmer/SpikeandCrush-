# Incident runbook

What to do, in order, when something goes wrong. Keep calm, write down times as you go (UTC), and fix first, explain second.

**Switches you have in admin, all live within seconds:**
- **System > Site switches:** maintenance mode, sign-ups, claimable rewards.
- **Fire > Game Modes:** turn off any game mode, or Discover.
- **Sponsors:** sponsor placements off.
- **Support analytics:** the support chat AI off.
- **Railway:** `ORIGIN_LOCK=off` and redeploy, only if Cloudflare itself breaks the site.
- **Railway:** `EMAIL_VERIFICATION=off` and redeploy, if sign-up email breaks.

## 1. A key or password leaked

1. Rotate it now, following `docs/key-rotation.md` (new value, Railway, redeploy, then revoke the old one).
2. If it was `SUPABASE_SERVICE_KEY`, turn on maintenance mode while you rotate. Afterwards check the coin ledger (section 3) and admin Activity Log for anything you didn't do.
3. If it was `ANTHROPIC_API_KEY` or `RESEND_API_KEY`, check that service's usage page for spikes, and switch the support AI off until the new key is in.
4. Find how it leaked (git history scan: `npm run test:secrets`) and close that path.

## 2. Wave of account takeovers

**Signs:** players reporting logins they didn't make, many "new device" emails, failed logins spiking in Tech health.

1. Turn on Cloudflare's Under Attack mode, or a rate-limiting rule on `/api/auth/*`.
2. Turn off sign-ups (Site switches) if new fake accounts are part of it.
3. For each affected player: in admin, ban temporarily with the reason "account secured". Then send a password reset from their player page and tell them by email to use "Sign out all other devices".
4. If passwords were guessed from leaked lists, the breached-password check already blocks known ones for new passwords. Consider asking affected players to turn on two-step login.

## 3. Coin ledger looks wrong

1. Turn off claimable rewards (Site switches). If matches are paying out wrongly, turn on maintenance mode.
2. Never edit or delete ledger rows. Corrections are new rows with a reason (admin player page > balance correction), and a second admin should check them.
3. Compare the player's balance with the sum of their `coin_transactions`. Every move has an idempotency key, so look for duplicate keys or missing ones around the time it started.
4. Fix the code, deploy, then turn the switches back on.

## 4. Bot or traffic flood

1. Check Tech health > Bot probes and Real-time Monitor.
2. Cloudflare: Under Attack mode, or a rate-limiting rule on the flooded path. The site already blocks repeat bot-path probers for 15 minutes, and socket floods are cut per connection.
3. If matches are suffering, cap new ones with `MAX_LIVE_MATCHES` (Railway) or turn on maintenance mode. Running matches finish.

## 5. Partner dispute about clicks or sign-ups

1. Admin > Sponsors > the sponsor > report, for the dates in question. Every click is a separate row (page, device, hashed daily visitor), bot user agents are excluded, and the raw log is kept for the analytics retention period (`ANALYTICS_RETENTION_DAYS`, default 400 days).
2. Send the partner the aggregate report only. Never send player names, emails or IDs.

## 6. Restore the database

Point-in-time recovery is off (owner decision). You can restore the last daily backup on Supabase Pro.

1. Turn on maintenance mode, and tell players on Discord or social media.
2. Supabase > Database > Backups: restore into a **new** project first, never straight over production.
3. Check counts in the new project against what you expect: players, matches and coin_transactions totals.
4. Repoint Railway (`SUPABASE_URL`, keys) at the restored project, redeploy, and check the site.
5. Anything after the backup time is lost. Tell affected players honestly what was lost and what you will do about it.

## 7. Who to tell

- **Players:** a short notice on the site and social media (template below), then an email if accounts or coins were affected.
- **Partners and sponsors:** if their links, reports or prizes were affected.
- **Authorities:** if personal data was exposed, get legal advice the same day about whether and when you must notify a regulator or the people affected. `[LEGAL REVIEW]` UAE data protection rules on breach notification.

### Breach notification checklist

- [ ] What data, how many people, between which times.
- [ ] Is it contained? (key rotated, hole closed)
- [ ] Evidence saved (logs, timestamps, admin Activity Log export).
- [ ] Legal advice on notification duties and deadlines.
- [ ] Players told, in plain words, with what they should do.
- [ ] Partners told, if affected.
- [ ] Follow-up: what changes so it can't happen again.

### Template: telling players

> **What happened:** On [date] between [time] and [time] UTC, [plain description].
> **What it means for you:** [what data or coins were affected, or "your account and coins were not affected"].
> **What we did:** [fixed the problem, rotated keys, restored balances].
> **What you should do:** [for example, change your password and use "Sign out all other devices" in Settings], or "nothing".
> We're sorry. If you have questions, reply to this email or write to hello@spikeandcrush.com.
