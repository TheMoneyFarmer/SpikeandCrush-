'use strict';

// Security pass B5.2: site switches.
const test = require('node:test');
const assert = require('node:assert');
const ff = require('../server/featureFlags');

test('a missing or broken setting can never switch the site off', async () => {
  for (const raw of [null, undefined, 'nonsense', 42, [], { maintenance: 'yes' }, { signups: 0 }]) {
    const f = ff.normalizeFlags(raw);
    assert.strictEqual(f.maintenance, false, JSON.stringify(raw));
    assert.strictEqual(f.signups, raw && raw.signups === 0 ? true : true);
    assert.strictEqual(f.coinRewards, true);
  }
  const broken = ff.createFlags({ load: async () => { throw new Error('database down'); } });
  await broken.refresh();
  assert.deepStrictEqual(broken.get(), { ...ff.DEFAULTS });
});

test('switches are read from the saved setting and the last good value survives an outage', async () => {
  let fail = false;
  const f = ff.createFlags({ load: async () => { if (fail) throw new Error('down'); return { maintenance: true, maintenanceMessage: ' Back by 6 ', signups: false }; } });
  await f.refresh();
  assert.strictEqual(f.get().maintenance, true);
  assert.strictEqual(f.get().maintenanceMessage, 'Back by 6');
  assert.strictEqual(f.get().signups, false);
  fail = true;
  await f.refresh();
  assert.strictEqual(f.get().maintenance, true, 'kept, not reset to defaults');
  assert.match(ff.MESSAGES.maintenance(f.get()), /Back by 6/);
});

test('every route that starts play checks maintenance; rewards and sign-ups check theirs', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server', 'index.js'), 'utf8');
  for (const r of ["'/api/match/create', maintenanceGate", "'/api/match/join', maintenanceGate", "'/api/match/rematch', maintenanceGate", "'/api/competitions/:id/enter', maintenanceGate", "'/api/friends/:friendId/join', maintenanceGate", "'/api/discover/join', maintenanceGate", "'/api/earn/claim', rewardsGate", "'/api/battlepass/challenge/claim', rewardsGate"])
    assert.ok(src.includes(r), r);
  assert.ok(/register[\s\S]{0,200}flags\.get\(\)\.signups/.test(src), 'register checks sign-ups');
});
