// Tests for Muse Poster's board data (feed-api/poster.js): the Poster's own queue and log
// (Notes/Poster/queue.json + posted.jsonl), read through GitHub's GraphQL like the Conductor's
// state, and handed to the page with only the fields it draws.
// Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../index.js';
import { posterOf } from '../poster.js';
import { deriveKey, seal } from '../lib.js';

const ORIGIN = 'https://muselabs.app';
const MOO = 146852983;
const NOW = Date.parse('2026-12-19T17:00:00Z');
const TOK = ['vault', 'key'].join('-');
const ENV = { FEED_GITHUB_TOKEN: TOK, FEED_GITHUB_CLIENT_ID: 'feed-app' };

const QUEUE = {
  about: "Muse Poster's queue.",
  items: [
    { id: 'zd-cup1-ig', card: 'zd-cup1', page: 'zodiacderby', platform: 'instagram', video: 'https://cdn.example/cup1.mp4', caption: 'find your sign.\n\nthe cup starts now', at: '2026-12-20T18:00:00-05:00', ok: { by: 'Moo', at: '2026-12-19T12:00:00-05:00' }, secret_note: 'must not pass' },
    { id: 'zd-cup1-yt', card: 'zd-cup1', page: 'zodiacderby', platform: 'youtube', video: 'https://cdn.example/cup1.mp4', caption: 'find your sign.', at: '2026-12-20T19:00:00-05:00', ok: { by: 'Moo', at: '2026-12-19T12:00:00-05:00' } },
    { id: 'zd-ig-5-ig', card: 'zd-ig-5', page: 'zodiacderby', platform: 'instagram', caption: 'a held race', at: '2026-12-25T18:00:00-05:00', status: 'held', note: 'Awaiting approval.' },
    { id: 'aq-new-ig', card: 'aq-new', page: '8bitaquarium', platform: 'instagram', caption: 'no ok yet', at: '2026-12-21T19:00:00-05:00' },
    { id: 'bestiary-023-ig', card: 'bestiary-023', page: '8bitbestiary', platform: 'instagram', caption: 'Dragons aren’t real. These 3 fire animals are.', at: '2026-12-19T09:00:00-05:00', ok: { by: 'Moo', at: '2026-12-18T12:00:00-05:00' }, status: 'posted', url: 'https://www.instagram.com/reel/AAA/', postedAt: '2026-12-19T14:04:37+00:00' },
  ],
};
const POSTED = [
  { id: 'bestiary-023-ig', card: 'bestiary-023', page: '8bitbestiary', platform: 'instagram', url: 'https://www.instagram.com/reel/AAA/', remote_id: '1', postedAt: '2026-12-19T14:04:37+00:00' },
  { id: 'bestiary-023-yt', card: 'bestiary-023', page: '8bitbestiary', platform: 'youtube', url: 'https://youtube.com/shorts/BBB', remote_id: 'BBB', postedAt: '2026-12-19T14:08:15+00:00' },
  { id: 'bad-http', card: 'bad', page: '8bitbestiary', platform: 'instagram', url: 'http://example.com/nope', postedAt: '2026-12-19T14:00:00+00:00' },
].map((x) => JSON.stringify(x)).join('\n');

// A pretend GitHub: only the GraphQL call the Poster route makes. `queue` / `posted` are the blobs'
// texts (or null when a file is not there); `status` is what GitHub answers when it is not a 200.
function fakeWorld({ queue = JSON.stringify(QUEUE), posted = POSTED, status = 200 } = {}) {
  const calls = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    calls.push({ url: url.href, method: (init.method || 'GET').toUpperCase(), body: init.body ? JSON.parse(init.body) : null, headers: new Headers(init.headers || {}) });
    if (url.origin === 'https://api.github.com' && url.pathname === '/graphql') {
      if (status !== 200) return new Response('nope', { status });
      return new Response(JSON.stringify({ data: { repository: { queue: queue == null ? null : { text: queue }, posted: posted == null ? null : { text: posted } } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`unexpected fetch ${url.href}`);
  };
  return { fetch, calls };
}

let world;
test.beforeEach(() => { world = fakeWorld(); globalThis.fetch = world.fetch; });

async function session() {
  const key = await deriveKey(ENV.FEED_GITHUB_TOKEN, 'muse-feed session v1');
  const iat = Math.floor(NOW / 1000) - 3600;
  return seal(key, { t: 's', id: MOO, login: 'jasonmuse', iat, exp: iat + 90 * 86400 });
}

async function call(path, { cookies, headers = {} } = {}) {
  const h = new Headers(headers);
  if (cookies) h.set('cookie', Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '));
  const res = await handle(new Request(`${ORIGIN}/feed/api/${path}`, { method: 'GET', headers: h }), ENV, { now: NOW });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers };
}

test('signed out, the Poster board answers nothing', async () => {
  const r = await call('poster');
  assert.equal(r.status, 401);
  assert.equal(world.calls.length, 0, 'no GitHub call is made for a stranger');
});

test('the queue and the log are read from the Poster notes, not the feed folder', async () => {
  const r = await call('poster', { cookies: { mf_s: await session() } });
  assert.equal(r.status, 200);
  assert.equal(world.calls.length, 1);
  assert.equal(world.calls[0].headers.get('authorization'), 'Bearer ' + TOK);
  assert.equal(world.calls[0].body.variables.queue, 'main:Notes/Poster/queue.json');
  assert.equal(world.calls[0].body.variables.posted, 'main:Notes/Poster/posted.jsonl');
  assert.equal(world.calls[0].body.variables.name, 'muse-os');
});

test('only the fields the board draws pass', async () => {
  const r = await call('poster', { cookies: { mf_s: await session() } });
  const p = r.json.poster;
  // The roster leads, in its order, so an account with nothing queued still gets its section.
  assert.deepEqual(p.accounts.slice(0, 3).map((a) => a.page), ['8bitbestiary', 'zodiacderby', '8bitaquarium']);
  assert.equal(p.accounts.find((a) => a.page === 'musepenguin').handle, '@muse.penguin');
  // Upcoming: the posted queue row is gone (the log tells that story), the rest are time-sorted.
  assert.deepEqual(p.queue.map((i) => i.id), ['zd-cup1-ig', 'zd-cup1-yt', 'aq-new-ig', 'zd-ig-5-ig']);
  const cup = p.queue[0];
  assert.equal(cup.title, 'find your sign.', 'the title is the caption’s first line');
  assert.equal(cup.status, 'queued');
  assert.equal(cup.ok, true);
  assert.ok(!('video' in cup) && !('secret_note' in cup) && !('caption' in cup), 'the queue’s own fields stay in the vault');
  assert.equal(p.queue.find((i) => i.id === 'aq-new-ig').ok, false, 'a queued row with no OK on it says so');
  assert.equal(p.queue.find((i) => i.id === 'zd-ig-5-ig').status, 'held');
  // Landed: newest first, https links only, and the title comes from the queue row for the same card.
  assert.deepEqual(p.posted.map((x) => x.id), ['bestiary-023-yt', 'bestiary-023-ig']);
  assert.equal(p.posted[0].title, 'Dragons aren’t real. These 3 fire animals are.');
  assert.equal(p.posted[0].url, 'https://youtube.com/shorts/BBB');
});

test('an ETag answers 304 when nothing moved', async () => {
  const jar = { mf_s: await session() };
  const first = await call('poster', { cookies: jar });
  assert.equal(first.status, 200);
  const etag = first.headers.get('etag');
  assert.ok(etag);
  const second = await call('poster', { cookies: jar, headers: { 'if-none-match': etag } });
  assert.equal(second.status, 304);
  assert.equal(second.json, null);
});

test('neither file there yet: the page is told plainly, with a 200', async () => {
  world = fakeWorld({ queue: null, posted: null });
  globalThis.fetch = world.fetch;
  const r = await call('poster', { cookies: { mf_s: await session() } });
  assert.equal(r.status, 200);
  assert.equal(r.json.poster, null);
});

test('GitHub refusing is a vault problem, said so', async () => {
  world = fakeWorld({ status: 500 });
  globalThis.fetch = world.fetch;
  const r = await call('poster', { cookies: { mf_s: await session() } });
  assert.equal(r.status, 502);
  assert.equal(r.json.error, 'github');
});

test('posterOf on junk is null or empty, never a half board', () => {
  assert.equal(posterOf(null, null), null);
  assert.equal(posterOf('queue', undefined), null);
  assert.deepEqual(posterOf({ items: 'nope' }, ''), { accounts: posterOf({ items: [] }, '').accounts, queue: [], posted: [] });
  assert.deepEqual(posterOf(null, '').queue, []);
});
