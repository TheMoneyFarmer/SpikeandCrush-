'use strict';

// Native ads: every ad carries its format, pictures from our own storage
// only, a headline/text/button, the "Sponsored" label and its daily cap;
// the two new spots resolve; ad pictures are checked by their bytes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSponsorSlots, SLOTS } = require('../server/sponsorSlots');
const { validateAdImage } = require('../admin/lib/logoValidation');

const HOST = 'abc.supabase.co';
const sponsor = { id: 's1', name: 'Ledgerline Charts', status: 'active', logo_url: `https://${HOST}/storage/v1/object/public/sponsor-logos/s1/logo.png`, link_url: 'https://ledgerline.example', tagline: 'Charts that warn you' };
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
  assert.equal(SLOTS.comp_grid_card.format, 'card');
  assert.equal(SLOTS.shop_tile.format, 'card');
  assert.equal(SLOTS.event_banner.format, 'feature');
  assert.equal(SLOTS.leaderboard_header.format, 'row');
});

test('an ad carries headline, text, button, cap and only our own pictures', async () => {
  const [p] = await make([row()]).resolve('lobby_strip', null);
  assert.equal(p.format, 'card');
  assert.equal(p.label, 'Sponsored');
  assert.equal(p.headline, 'Spot the spike first');
  assert.equal(p.body, 'Alerts the moment a level breaks.');
  assert.deepEqual(p.cta, { text: 'Try it free' });
  assert.equal(p.freqCap, 3);
  assert.deepEqual(p.images, [`https://${HOST}/storage/v1/object/public/sponsor-logos/s1/ads/1.jpg`], 'pictures from other sites are dropped');
  assert.equal(p.href, `/go/${row().id}`);
});

test('an old ad (no headline, no pictures) still shows, with the tagline and a default button', async () => {
  const [p] = await make([row({ headline: null, body: null, images: undefined, cta_text: null, freq_cap: null, creative: 'logo_tagline' })]).resolve('lobby_strip', null);
  assert.equal(p.headline, 'Charts that warn you');
  assert.deepEqual(p.images, []);
  assert.deepEqual(p.cta, { text: 'Learn more' });
  assert.equal(p.freqCap, null);
});

test('the new spots resolve, and small spots carry no pictures', async () => {
  const slots = make([row({ slot: 'comp_grid_card' }), row({ slot: 'shop_tile', id: '22222222-2222-4222-8222-222222222222' }), row({ slot: 'match_header_chip', id: '33333333-3333-4333-8333-333333333333' })]);
  assert.equal((await slots.resolve('comp_grid_card', 'competitions'))[0].format, 'card');
  assert.equal((await slots.resolve('shop_tile', 'shop'))[0].format, 'card');
  const chip = (await slots.resolve('match_header_chip', 'mode:quick'))[0];
  assert.equal(chip.format, 'chip');
  assert.deepEqual(chip.images, []);
});

test('the lobby feed shows 3 cards unless the admin sets another number', async () => {
  const rows = [1, 2, 3, 4, 5].map((n) => row({ id: `${n}${n}${n}${n}${n}${n}${n}${n}-1111-4111-8111-111111111111` }));
  assert.equal((await make(rows).resolve('lobby_strip', null)).length, 3);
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

test('the renderer draws every format with the Sponsored line and safe links', () => {
  // ad-render.js is browser code: run it against a tiny window/document stand-in.
  const ctx = { window: {}, document: { documentElement: { getAttribute: () => 'dark' }, addEventListener() {} }, location: { pathname: '/play' } };
  ctx.window.TW = {};
  const fn = new Function('window', 'document', 'location', require('fs').readFileSync(require.resolve('../client/js/ad-render.js'), 'utf8'));
  fn(ctx.window, ctx.document, ctx.location);
  const R = ctx.window.TW.AdRender;
  const base = { placementId: 'x1', label: 'Sponsored', href: '/go/x1', sponsor: { name: 'Ledger<b>line', logoUrl: null }, headline: 'Head "line"', body: 'Body', images: ['https://h/1.jpg', 'https://h/2.jpg'], cta: { text: 'Go' } };
  for (const format of ['card', 'feature', 'row', 'byline', 'chip', 'tag']) {
    const html = R.html({ ...base, format }, { page: '/play' });
    assert.match(html, /Sponsored/, `${format} shows Sponsored`);
    assert.doesNotMatch(html, /<b>line/, `${format} escapes the name`);
    assert.match(html, /rel="noopener sponsored"/, `${format} links are marked sponsored`);
    assert.match(html, /\/go\/x1\?p=%2Fplay/, `${format} carries the page for click counts`);
  }
  const card = R.html({ ...base, format: 'card' });
  assert.match(card, /adx-brand/, 'the banner shows the logo panel');
  assert.match(card, /Sponsored by/, 'the banner says "Sponsored by"');
  assert.equal((card.match(/class="adx-cta/g) || []).length, 1, 'one button');
  assert.doesNotMatch(card, /data-adx-menu|Hide this ad/, 'paid sponsorships have no hide menu');
  assert.match(R.html({ ...base, format: 'card', internal: true }), /href="\/go\/x1\?p=/);
  assert.doesNotMatch(R.html({ ...base, format: 'card', internal: true }), /target="_blank"/, 'our own listings open in the same tab');
});
