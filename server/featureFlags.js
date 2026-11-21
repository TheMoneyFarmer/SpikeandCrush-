'use strict';

// Admin switches (security pass B5.2), saved in app_settings 'site.flags' and
// re-read every 5 seconds, so a change takes effect without a deploy:
//   maintenance   new matches, joins and competition entries stop and /play
//                 shows a friendly page. Matches already running always finish.
//   signups       new accounts (email and Google)
//   coinRewards   claimable rewards (streaks, starter tasks, Battle Pass
//                 challenges). Match prizes are never stopped.
// Each game mode and Discover already have their own switch (admin, Fire);
// those are not duplicated here.
// Anything missing or unreadable falls back to the defaults (everything on), so
// a database problem can never switch the site off by itself.

const DEFAULTS = Object.freeze({ maintenance: false, maintenanceMessage: '', signups: true, coinRewards: true });
const SETTING_KEY = 'site.flags';

function normalizeFlags(input) {
  const f = input && typeof input === 'object' ? input : {};
  return {
    maintenance: f.maintenance === true,
    maintenanceMessage: typeof f.maintenanceMessage === 'string' ? f.maintenanceMessage.trim().slice(0, 200) : '',
    signups: f.signups !== false,
    coinRewards: f.coinRewards !== false,
  };
}

function createFlags({ load, intervalMs = 5000, now = () => Date.now() } = {}) {
  let current = { ...DEFAULTS };
  let loadedAt = 0;
  let timer = null;

  async function refresh() {
    try {
      const raw = load ? await load() : null;
      current = normalizeFlags(raw);
      loadedAt = now();
    } catch (e) {
      // keep the last good flags
    }
    return current;
  }

  function start() {
    refresh();
    timer = setInterval(refresh, intervalMs);
    if (timer.unref) timer.unref();
  }

  return { refresh, start, stop: () => clearInterval(timer), get: () => current, loadedAt: () => loadedAt };
}

// What players are told. One place, so every route says the same thing.
const MESSAGES = {
  maintenance: (f) => f.maintenanceMessage || 'Spike & Crush is having a short break for maintenance. Matches already running will finish. Please check back soon.',
  signups: 'New accounts are paused for a short while. Please try again later.',
  coinRewards: 'Rewards are paused for a short while. Your progress is kept, so you can collect later.',
};

module.exports = { DEFAULTS, SETTING_KEY, normalizeFlags, createFlags, MESSAGES };
