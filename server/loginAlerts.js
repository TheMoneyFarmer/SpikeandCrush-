'use strict';

// New-device sign-in alerts (security pass B3.3). When an account signs in
// from a browser and device it hasn't used in its recent logins, the player
// gets an email with the device and the country (never the city or the IP),
// and what to do if it wasn't them. The very first sign-in after sign-up
// never alerts, and an account gets at most one alert an hour.

const HOUR_MS = 60 * 60 * 1000;

// "Chrome on Windows", "Safari on iPhone". Broad on purpose: a browser update
// must not count as a new device.
function deviceLabel(ua) {
  const s = String(ua || '');
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /CrOS/.test(s) ? 'Chromebook' : /Linux/.test(s) ? 'Linux' : 'an unknown system';
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet' : /Firefox\/|FxiOS/.test(s) ? 'Firefox' : /CriOS|Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'a browser';
  return `${browser} on ${os}`;
}

let regionNames = null;
function countryName(code) {
  const c = String(code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c) || c === 'XX' || c === 'T1') return null;
  try {
    regionNames = regionNames || new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(c) || c;
  } catch (e) {
    return c;
  }
}

// previous: the account's recent login rows, newest first ({ user_agent }).
function isNewDevice(currentUa, previous) {
  if (!Array.isArray(previous) || !previous.length) return false; // first sign-in
  const label = deviceLabel(currentUa);
  return !previous.some((p) => deviceLabel(p.user_agent) === label);
}

function alertEmail({ username, device, country, when }) {
  const where = country ? ` in ${country}` : '';
  const text = `Hi ${username},\n\nYour Spike & Crush account was just signed in to from ${device}${where} (${when}).\n\nIf this was you, there's nothing to do.\n\nIf it wasn't you: change your password in Settings, Security, then press "Sign out all other devices". Changing your password signs out every other device too.\n\nWe never ask for your password or for any payment by email.\n\nSpike & Crush\nhello@spikeandcrush.com`;
  const esc = (x) => String(x).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const html = `<div style="background:#07090F;padding:24px;font-family:Inter,Arial,sans-serif;color:#E8ECF4"><div style="max-width:480px;margin:auto">
<p>Hi ${esc(username)},</p>
<p>Your Spike &amp; Crush account was just signed in to from <b>${esc(device)}</b>${esc(where)} (${esc(when)}).</p>
<p>If this was you, there's nothing to do.</p>
<p>If it wasn't you: change your password in <b>Settings, Security</b>, then press <b>Sign out all other devices</b>. Changing your password signs out every other device too.</p>
<p style="font-size:12px;color:#9AA4B8">We never ask for your password or for any payment by email.</p>
<p>Spike &amp; Crush<br>hello@spikeandcrush.com</p></div></div>`;
  return { subject: 'New sign-in to your Spike & Crush account', text, html };
}

function createLoginAlerts({ loadRecent, send, now = () => Date.now() }) {
  const lastAlert = new Map();
  // Call BEFORE recording this login. Never throws: an alert must not block a sign-in.
  return async function maybeAlert({ player, userAgent, countryCode }) {
    try {
      if (!player || !player.email) return false;
      const previous = await loadRecent(player.id);
      if (!isNewDevice(userAgent, previous)) return false;
      const last = lastAlert.get(player.id);
      if (last !== undefined && now() - last < HOUR_MS) return false;
      lastAlert.set(player.id, now());
      if (lastAlert.size > 100000) lastAlert.clear();
      const when = new Date(now()).toUTCString().replace(' GMT', ' UTC');
      await send({ to: player.email, ...alertEmail({ username: player.username, device: deviceLabel(userAgent), country: countryName(countryCode), when }) });
      return true;
    } catch (e) {
      return false;
    }
  };
}

module.exports = { deviceLabel, countryName, isNewDevice, alertEmail, createLoginAlerts };
