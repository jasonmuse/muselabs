// Hub live pull, Phase 2 (Dec 20, 2026): the freshness bands and Home's request-time route.
// - freshness(): live under 5 min, aging 5 to 30, stale over 30, unknown with no readable stamp (never LIVE).
//   The helper's own source is read out of site/feed/hub.js (between its freshness:start/end markers) and run here.
// - GET home: one blob read of home.json at request time, so a change in the vault shows with no redeploy.
// Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../index.js';
import { deriveKey, seal } from '../lib.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HUB = readFileSync(join(ROOT, 'site/feed/hub.js'), 'utf8');
const src = /\/\/ freshness:start\n([\s\S]*?)\/\/ freshness:end/.exec(HUB);
const freshness = new Function('str', `const ms = (v) => Date.parse(str(v)) || 0;\n${src ? src[1] : ''}\nreturn freshness;`)((v) => (typeof v === 'string' ? v : v == null ? '' : String(v)));

const NOW = Date.parse('2026-12-20T20:00:00Z');
const back = (min) => new Date(NOW - min * 60e3).toISOString();

test('the helper is in hub.js and exported on window.MuseUI', () => {
  assert.ok(src, 'freshness:start/end markers are in hub.js');
  assert.match(HUB, /window\.MuseUI = \{[^}]*\bfreshness\b/);
});

test('bands follow the data’s own age: 2 min live, 12 min aging, 45 min stale', () => {
  assert.deepEqual(freshness(back(2), NOW), { ageMin: 2, band: 'live', label: 'LIVE, data 2 min old' });
  assert.deepEqual(freshness(back(12), NOW), { ageMin: 12, band: 'aging', label: 'data 12 min old' });
  assert.deepEqual(freshness(back(45), NOW), { ageMin: 45, band: 'stale', label: 'STALE, data 45 min old' });
});

test('the edges: under a minute, 4:59 vs 5, 30 vs 31, floored N', () => {
  assert.equal(freshness(back(0), NOW).label, 'LIVE, data under a minute old');
  assert.equal(freshness(new Date(NOW - 59e3).toISOString(), NOW).label, 'LIVE, data under a minute old');
  assert.equal(freshness(new Date(NOW - (4 * 60 + 59) * 1e3).toISOString(), NOW).band, 'live');
  assert.equal(freshness(new Date(NOW - (4 * 60 + 59) * 1e3).toISOString(), NOW).label, 'LIVE, data 4 min old'); // floored, not rounded
  assert.equal(freshness(back(5), NOW).band, 'aging');
  assert.equal(freshness(back(30), NOW).band, 'aging');
  assert.equal(freshness(new Date(NOW - 30.5 * 60e3).toISOString(), NOW).band, 'aging'); // 30 min floored
  assert.equal(freshness(back(31), NOW).band, 'stale');
  assert.equal(freshness(back(-3), NOW).band, 'live', 'a stamp a little in the future (clock skew) is never negative');
});

test('no stamp, or one that does not parse, is unknown and never LIVE', () => {
  for (const v of [undefined, null, '', 'not a date']) {
    const f = freshness(v, NOW);
    assert.equal(f.band, 'unknown');
    assert.equal(f.label, 'freshness unknown');
    assert.equal(f.ageMin, null);
    assert.ok(!/LIVE/.test(f.label));
  }
});

// ---- the Home route ----
const ORIGIN = 'https://muselabs.app';
const MOO = 146852983;
const TOK = ['vault', 'key'].join('-');
const ENV = { FEED_GITHUB_TOKEN: TOK, FEED_GITHUB_CLIENT_ID: 'client-x' };
const HOME = (updated, extra = {}) => JSON.stringify({ updated, by: 'Muse OS', intro: 'hello', secret: 'must not pass', ready: [{ title: '🎮 Game', what: 'try it', status: ['ok', 'Ready'] }], ...extra });

function fakeWorld({ home = HOME(back(2)), status = 200 } = {}) {
  const calls = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    calls.push({ url: url.href, body: init.body ? JSON.parse(init.body) : null });
    if (url.origin === 'https://api.github.com' && url.pathname === '/graphql') {
      if (status !== 200) return new Response('nope', { status });
      return new Response(JSON.stringify({ data: { repository: { home: home == null ? null : { text: home } } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`unexpected fetch ${url.href}`);
  };
  return { fetch, calls };
}
let world;
test.beforeEach(() => { world = fakeWorld(); globalThis.fetch = world.fetch; });
async function session() {
  const key = await deriveKey(TOK, 'muse-feed session v1');
  const iat = Math.floor(NOW / 1000) - 3600;
  return seal(key, { t: 's', id: MOO, login: 'jasonmuse', iat, exp: iat + 90 * 86400 });
}
async function call(path, { signed = true, headers = {} } = {}) {
  const h = new Headers(headers);
  if (signed) h.set('cookie', `mf_s=${await session()}`);
  const res = await handle(new Request(`${ORIGIN}/feed/api/${path}`, { method: 'GET', headers: h }), ENV, { now: NOW });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers };
}

test('signed out, Home answers nothing and nothing is fetched', async () => {
  const r = await call('home', { signed: false });
  assert.equal(r.status, 401);
  assert.equal(world.calls.length, 0);
});

test('Home is one GraphQL blob read of home.json, at request time, known fields only', async () => {
  const r = await call('home');
  assert.equal(r.status, 200);
  assert.equal(world.calls.length, 1, 'one call, the same cost shape as the Conductor route');
  assert.match(world.calls[0].body.variables.home, /^main:.*home\.json$/);
  assert.equal(r.json.home.updated, back(2));
  assert.equal(r.json.home.ready[0].title, '🎮 Game');
  assert.ok(!('secret' in r.json.home), 'a field the page does not draw never passes');
});

test('change the vault copy and the next read shows it, with no redeploy', async () => {
  const first = await call('home');
  world = fakeWorld({ home: HOME(back(1), { intro: 'changed in the vault' }) }); globalThis.fetch = world.fetch;
  const second = await call('home');
  assert.equal(first.json.home.intro, 'hello');
  assert.equal(second.json.home.intro, 'changed in the vault');
  assert.notEqual(first.headers.get('etag'), second.headers.get('etag'));
});

test('an ETag answers 304 when nothing moved', async () => {
  const first = await call('home');
  const second = await call('home', { headers: { 'if-none-match': first.headers.get('etag') } });
  assert.equal(second.status, 304);
});

test('no file yet: told plainly with a 200; GitHub down: a plain error the page turns into its problem line', async () => {
  world = fakeWorld({ home: null }); globalThis.fetch = world.fetch;
  const none = await call('home');
  assert.equal(none.status, 200);
  assert.equal(none.json.home, null);
  world = fakeWorld({ status: 502 }); globalThis.fetch = world.fetch;
  const down = await call('home');
  assert.ok(down.status >= 500, `got ${down.status}`);
});

test('an age reads in hours and days once it is long, and each kind of data can set where late starts', () => {
  // (Dec 30, 2026: the needs-you list is rebuilt every three hours or so, and "STALE, data 158 min old" sat on it all day.)
  assert.equal(freshness(back(59), NOW).label, 'STALE, data 59 min old');
  assert.equal(freshness(back(60), NOW).label, 'STALE, data 1 h old');
  assert.equal(freshness(back(158), NOW).label, 'STALE, data 2 h 38 min old');
  assert.equal(freshness(back(47 * 60 + 59), NOW).label, 'STALE, data 47 h 59 min old');
  assert.equal(freshness(back(3 * 1440 + 5), NOW).label, 'STALE, data 3 days old');
  assert.equal(freshness(back(158), NOW).ageMin, 158, 'the number itself is still minutes');
  // the same age, judged by a slower beat
  assert.deepEqual(freshness(back(158), NOW, 300), { ageMin: 158, band: 'aging', label: 'data 2 h 38 min old' });
  assert.equal(freshness(back(300), NOW, 300).band, 'aging');
  assert.deepEqual(freshness(back(301), NOW, 300), { ageMin: 301, band: 'stale', label: 'STALE, data 5 h 1 min old' });
  assert.equal(freshness(back(2), NOW, 300).band, 'live', 'live is live on any beat');
  assert.equal(freshness('', NOW, 300).band, 'unknown');
  assert.match(HUB, /const LIST_STALE_MIN = 300;/);
  assert.match(HUB, /window\.MuseUI = \{[^}]*\bspan\b[^}]*\bLIST_STALE_MIN\b/);
});
