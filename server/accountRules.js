'use strict';

// Sign-up and account rules from the security pass (B2.1, B3.1, B3.5).
//
// - nameProblem: usernames that pretend to be staff, the site or a sponsor, or
//   are offensive. Checked on a normalised form, so "Adm1n", "SUPPORT_" and
//   "spike_and_crush" are caught too.
// - isDisposableEmail: throwaway inbox services used to farm the sign-up bonus.
// - breachedCount: how often a password appears in known data breaches (Have I
//   Been Pwned "range" API). Only the first 5 characters of the password's SHA-1
//   leave the server, never the password or its full hash. If the service
//   can't be reached the check is skipped: it must never stop honest sign-ups.
// - createSignupLimiter: sign-ups per network per day.

const crypto = require('crypto');

// Matched against the name with digits read as letters and separators removed.
const RESERVED = [
  'admin', 'administrator', 'support', 'helpdesk', 'moderator', 'mod', 'staff', 'official', 'system', 'root',
  'security', 'billing', 'payments', 'team', 'owner', 'ceo', 'founder', 'spikeandcrush', 'spikecrush', 'spikencrush',
  'spikeandcrushsupport', 'anthropic', 'claude', 'cloudflare', 'supabase', 'railway', 'resend',
];
// Contained anywhere in the name.
const RESERVED_PARTS = ['admin', 'support', 'moderator', 'spikeandcrush', 'spikecrush', 'official', 'staff'];
// Kept short and unambiguous so real names and words aren't caught.
const OFFENSIVE_PARTS = [
  'fuck', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'retard', 'whore', 'slut', 'rapist', 'nazi', 'hitler', 'kkk',
  'pedo', 'paedo', 'bitch', 'dick', 'cock', 'pussy', 'wank', 'twat', 'spastic', 'tranny', 'chink', 'kike',
];
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's' };

function normaliseName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[0-9@$]/g, (c) => LEET[c] || c)
    .replace(/[^a-z]/g, '');
}

// extraBlocked: sponsor and broker names (from the database), normalised or not.
function nameProblem(username, extraBlocked = []) {
  const n = normaliseName(username);
  if (!n) return null;
  if (RESERVED.includes(n) || RESERVED_PARTS.some((p) => n.includes(p))) {
    return "That name is reserved. Pick one that doesn't look like staff or the site.";
  }
  const extra = extraBlocked.map(normaliseName).filter((x) => x.length >= 4);
  if (extra.some((x) => n === x || n.includes(x))) {
    return "That name belongs to one of our partners. Pick another one.";
  }
  if (OFFENSIVE_PARTS.some((p) => n.includes(p))) return 'Pick a different name.';
  return null;
}

const DISPOSABLE = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'sharklasers.com', 'grr.la',
  '10minutemail.com', '10minutemail.net', 'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tempmail.net', 'tempmailo.com',
  'yopmail.com', 'yopmail.net', 'trashmail.com', 'trashmail.net', 'getnada.com', 'nada.email', 'dispostable.com',
  'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'mintemail.com', 'emailondeck.com', 'moakt.com', 'tempinbox.com',
  'mohmal.com', 'mailnesia.com', 'mailcatch.com', 'spamgourmet.com', 'mytemp.email', 'tempr.email', 'discard.email',
  'burnermail.io', 'inboxkitten.com', 'emailfake.com', 'fakemail.net', 'mail.tm', 'tmail.ws', 'tmpmail.org',
  'harakirimail.com', 'spambox.us', 'mailpoof.com', 'linshiyouxiang.net', 'byom.de', 'tempail.com', 'luxusmail.org',
  'mail-temp.com', 'minuteinbox.com', 'trbvm.com', 'dropmail.me', 'emltmp.com', '1secmail.com', '1secmail.org', '1secmail.net',
]);

function isDisposableEmail(email) {
  const domain = String(email || '').trim().toLowerCase().split('@').pop();
  if (!domain) return false;
  if (DISPOSABLE.has(domain)) return true;
  // Subdomains of a listed service (for example x.mailinator.com).
  return [...DISPOSABLE].some((d) => domain.endsWith(`.${d}`));
}

// null when the service can't be reached (the caller lets the password through).
async function breachedCount(password, { fetchImpl = fetch, timeoutMs = 3000 } = {}) {
  const hash = crypto.createHash('sha1').update(String(password)).digest('hex').toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  try {
    const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'SpikeAndCrush-password-check' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const body = await res.text();
    for (const line of body.split('\n')) {
      const [s, count] = line.trim().split(':');
      if (s === suffix) return Number(count) || 0;
    }
    return 0;
  } catch (e) {
    return null;
  }
}

const BREACHED_MESSAGE = 'That password has appeared in a data breach, so it is easy to guess. Please choose a different one.';

// Sign-ups per network per day, counted on a hashed address.
// Default 25: shared mobile networks and event Wi-Fi put many real players behind one address.
function createSignupLimiter({ perDay = Number(process.env.SIGNUP_PER_NETWORK_DAY) || 25, now = () => Date.now() } = {}) {
  const hits = new Map();
  const salt = crypto.randomBytes(16).toString('hex');
  const key = (ip) => crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 20);
  return {
    // true = allowed (and counted)
    take(ip) {
      // A local address is a developer or a test run, never a real visitor.
      if (/^(127\.|::1$|::ffff:127\.)/.test(String(ip))) return true;
      const k = key(ip);
      const cutoff = now() - 24 * 60 * 60 * 1000;
      const list = (hits.get(k) || []).filter((t) => t > cutoff);
      if (list.length >= perDay) {
        hits.set(k, list);
        return false;
      }
      list.push(now());
      hits.set(k, list);
      if (hits.size > 100000) hits.clear();
      return true;
    },
  };
}

module.exports = { nameProblem, normaliseName, isDisposableEmail, breachedCount, BREACHED_MESSAGE, createSignupLimiter };
