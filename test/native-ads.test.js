'use strict';

// Native ads: every ad carries its format, pictures from our own storage
// only, a headline/text/button, the "Sponsored" label and its daily cap;
// the two new spots resolve; ad pictures are checked by their bytes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSponsorSlots, SLOTS } = require('../server/sponsorSlots');
const { validateAdImage } = require('../admin/lib/logoValidation');

const HOST = 'abc.supabase.co';
const sponsor = { id: 's1', name: 'Ledgerline Charts', tier: 'gold', status: 'active', logo_url: `https://${HOST}/storage/v1/object/public/sponsor-logos/s1/logo.png`, link_url: 'https://ledgerline.example', tagline: 'Charts that warn you' };
const row = (over = {}) => ({
  id: '11111111-1111-4111-8111-111111111111', slot: 'lobby_strip', targets: 'all', weight: 1, status: 'active', creative: 'logo_tagline_cta',
  headline: 'Spot the spike first', body: 'Alerts the moment a level breaks.', cta_text: 'Try it free', cta_url: 'https://ledgerline.example/a',
  images: [`https://${HOST}/storage/v1/object/public/sponsor-logos/s1/ads/1.jpg`, 'https://evil.example/x.jpg'], freq_cap: 3, sponsor, ...over,
});
const make = (rows) => createSponsorSlots({ db: { listLivePlacements: async (slot) => rows.filter((r) => r.slot === slot), getAppSetting: async () => null }, logoHosts: [HOST], secret: 't', optionalViewerId: async () => null });

test('every spot has a format and the Sponsored label', () => {
  for (const [k, d] of Object.entries(SLOTS)) {
    assert.ok(d.format, `${k} has a format`);
    assert.equal(d.label, 'Sponsored', `${k} is labelled Sponsored`);
  }
  assert.equal(SLOTS.landing_partners.format, 'ribbon');
  assert.equal(SLOTS.lobby_strip.format, 'ribbon');
  assert.equal(SLOTS.comp_grid_card.format, 'ribbon');
  assert.equal(SLOTS.shop_tile.format, 'ribbon');
  assert.equal(SLOTS.leaderboard_header.format, 'slim');
  assert.equal(SLOTS.result_screen.format, 'slim');
  assert.equal(SLOTS.prematch.format, 'still');
  assert.equal(SLOTS.competition_card.format, 'stack');
  assert.equal(SLOTS.event_banner.format, 'feature');
  assert.equal(SLOTS.match_header_chip.multi, undefined, 'one sponsor per match in the header');
  assert.equal(SLOTS.spike_strip_tag.multi, undefined, 'one sponsor per match on the spike alert');
});

test('a sponsor carries its offer, tier, button, cap and only our own pictures', async () => {
  const [p] = await make([row({ offer: '50% deposit bonus' })]).resolve('lobby_strip', null);
  assert.equal(p.format, 'ribbon');
  assert.equal(p.label, 'Sponsored');
  assert.equal(p.offer, '50% deposit bonus');
  assert.equal(p.tier, 'gold');
  assert.equal(p.headline, 'Spot the spike first');
  assert.deepEqual(p.cta, { text: 'Try it free' });
  assert.equal(p.freqCap, 3);
  assert.deepEqual(p.images, [`https://${HOST}/storage/v1/object/public/sponsor-logos/s1/ads/1.jpg`], 'pictures from other sites are dropped');
  assert.equal(p.href, `/go/${row().id}`);
});

test('an old sponsor (no offer, no headline) still shows, with the tagline and a default button', async () => {
  const [p] = await make([row({ headline: null, body: null, images: undefined, cta_text: null, freq_cap: null, creative: 'logo_tagline' })]).resolve('lobby_strip', null);
  assert.equal(p.headline, 'Charts that warn you');
  assert.equal(p.offer, null);
  assert.deepEqual(p.cta, { text: 'Learn more' });
  assert.equal(p.freqCap, null);
});

test('the landing page and other spots resolve; small spots carry no pictures', async () => {
  const slots = make([row({ slot: 'landing_partners' }), row({ slot: 'shop_tile', id: '22222222-2222-4222-8222-222222222222' }), row({ slot: 'match_header_chip', id: '33333333-3333-4333-8333-333333333333' })]);
  assert.equal((await slots.resolve('landing_partners', 'landing'))[0].format, 'ribbon');
  assert.equal((await slots.resolve('shop_tile', 'shop'))[0].format, 'ribbon');
  const chip = (await slots.resolve('match_header_chip', 'mode:quick'))[0];
  assert.equal(chip.format, 'chip');
  assert.deepEqual(chip.images, []);
});

test('ribbon spots show every live sponsor; a sponsor aimed at this target comes first', async () => {
  const rows = [1, 2, 3, 4, 5].map((n) => row({ id: `${n}${n}${n}${n}${n}${n}${n}${n}-1111-4111-8111-111111111111` }));
  rows[4].targets = 'competition:daily';
  rows[4].slot = 'competition_card';
  const all = rows.map((r) => ({ ...r, slot: 'competition_card' }));
  const list = await make(all).resolve('competition_card', 'competition:daily');
  assert.equal(list.length, 5);
  assert.equal(list[0].placementId, rows[4].id);
});

test('the email line names the sponsors', async () => {
  const names = ['A Co', 'B Co', 'C Co', 'D Co', 'E Co'];
  const rows = names.map((n, i) => row({ id: `${i + 1}${i + 1}${i + 1}${i + 1}${i + 1}${i + 1}${i + 1}${i + 1}-1111-4111-8111-111111111111`, slot: 'email_footer', sponsor: { ...sponsor, id: `s${i}`, name: n } }));
  const one = await make(rows.slice(0, 1)).sponsorNameFor('email_footer', 'competition:daily');
  assert.equal(one, 'A Co');
  const two = await make(rows.slice(0, 2)).sponsorNameFor('email_footer', 'competition:daily');
  assert.match(two, /^[AB] Co and [AB] Co$/);
  const five = await make(rows).sponsorNameFor('email_footer', 'competition:daily');
  assert.match(five, /and 2 other sponsors$/);
});

test('ad pictures: JPG, PNG and WebP by their bytes, 2 MB max, never SVG', () => {
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  assert.equal(validateAdImage(jpg).ext, 'jpg');
  assert.equal(validateAdImage(png).ext, 'png');
  assert.equal(validateAdImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')).ok, false);
  assert.equal(validateAdImage(Buffer.from('MZ this is not a picture at all')).ok, false);
  assert.equal(validateAdImage(Buffer.concat([jpg, Buffer.alloc(2 * 1024 * 1024)])).ok, false);
});

test('the renderer: banner, ribbon, slim, still and stack, with "Sponsored by", offers and a button per logo', () => {
  // ad-render.js is browser code: run it against a tiny window/document stand-in.
  const ctx = { window: {}, document: { documentElement: { getAttribute: () => 'dark' }, addEventListener() {} }, location: { pathname: '/play' } };
  ctx.window.TW = {};
  const fn = new Function('window', 'document', 'location', require('fs').readFileSync(require.resolve('../client/js/ad-render.js'), 'utf8'));
  fn(ctx.window, ctx.document, ctx.location);
  const R = ctx.window.TW.AdRender;
  const base = { placementId: 'x1', label: 'Sponsored', href: '/go/x1', sponsor: { name: 'Ledger<b>line', logoUrl: null }, headline: 'Head "line"', body: 'Body', offer: '50% <deposit> bonus', tier: 'gold', cta: { text: 'Go' } };
  const checks = [['banner', R.html({ ...base, format: 'feature' }, { page: '/play' })], ['chip', R.html({ ...base, format: 'chip' }, { page: '/play' })], ['tag', R.html({ ...base, format: 'tag' }, { page: '/play' })]];
  for (const f of ['ribbon', 'slim', 'still', 'stack']) checks.push([f, R.many([base, { ...base, placementId: 'x2', href: '/go/x2' }], f, { page: '/play' })]);
  for (const [f, html] of checks) {
    assert.match(html, /Sponsored by/, `${f} shows Sponsored by`);
    assert.doesNotMatch(html, /<b>line|<deposit>/, `${f} escapes the name and offer`);
    assert.match(html, /rel="noopener sponsored"/, `${f} links are marked sponsored`);
    assert.match(html, /\/go\/x1\?p=%2Fplay/, `${f} carries the page for click counts`);
    assert.doesNotMatch(html, /Hide this ad|data-adx-menu/, `${f}: paid sponsorships have no hide menu`);
  }
  const rib = R.many([base, { ...base, placementId: 'x2', offer: null }], 'ribbon', { page: '/play' });
  assert.equal((rib.match(/class="adx-mcta"/g) || []).length, 2, 'a button next to every logo');
  assert.match(rib, /50% &lt;deposit&gt; bonus/, 'the offer under the name');
  assert.match(rib, /adx-tier">Gold/, 'no offer: the tier');
  assert.match(R.many(Array.from({ length: 8 }, (_, i) => ({ ...base, placementId: `y${i}` })), 'still'), /\+2</, 'countdown shows 6 logos and +2');
  assert.match(R.many(Array.from({ length: 10 }, (_, i) => ({ ...base, placementId: `z${i}` })), 'stack'), /\+ 9 more/, 'stack says + 9 more');
  assert.equal((R.html({ ...base, format: 'feature' }).match(/class="adx-cta/g) || []).length, 1, 'the banner has one button');
  assert.doesNotMatch(R.html({ ...base, format: 'feature', internal: true }), /target="_blank"/, 'our own listings open in the same tab');
});
