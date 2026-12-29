// Tests for Muse Poster's board data (feed-api/poster.js): the Poster's own queue and log
// (Notes/Poster/queue.json + posted.jsonl), the queue read raw so it comes whole however long it gets,
// and handed to the page with only the fields it draws.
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

// GitHub's two ways to read a vault file, each with its real limit. GraphQL hands back only the first
// 512,000 bytes of a file's text and says nothing about the rest (checked live on Dec 24, 2026: a
// 568,638-byte file came back as exactly 512,000). The contents API, asked for raw, sends all of it.
const GRAPHQL_TEXT_BYTES = 512000;
const throughGraphql = (text) => (text == null ? null : { text: Buffer.from(text).subarray(0, GRAPHQL_TEXT_BYTES).toString('utf8') });

// A pretend GitHub: only the two calls the Poster route makes. `queue` / `posted` are the files' texts
// (or null when a file is not there); `status` / `queueStatus` are what GitHub answers when it is not a 200.
function fakeWorld({ queue = JSON.stringify(QUEUE), posted = POSTED, status = 200, queueStatus = 200 } = {}) {
  const calls = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    calls.push({ url: url.href, method: (init.method || 'GET').toUpperCase(), body: init.body ? JSON.parse(init.body) : null, headers: new Headers(init.headers || {}) });
    if (url.origin === 'https://api.github.com' && url.pathname === '/graphql') {
      if (status !== 200) return new Response('nope', { status });
      return new Response(JSON.stringify({ data: { repository: { queue: throughGraphql(queue), posted: throughGraphql(posted) } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.origin === 'https://api.github.com' && url.pathname === '/repos/jasonmuse/muse-os/contents/Notes/Poster/queue.json') {
      if (queueStatus !== 200) return new Response('nope', { status: queueStatus });
      if (queue == null) return new Response('{"message":"Not Found"}', { status: 404 });
      return new Response(queue, { status: 200 });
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
  assert.equal(world.calls.length, 2);
  for (const c of world.calls) assert.equal(c.headers.get('authorization'), 'Bearer ' + TOK);
  const log = world.calls.find((c) => c.url === 'https://api.github.com/graphql');
  assert.equal(log.body.variables.posted, 'main:Notes/Poster/posted.jsonl');
  assert.equal(log.body.variables.name, 'muse-os');
  assert.ok(!JSON.stringify(log.body).includes('queue.json'), 'the queue is never asked for through GraphQL, which would cut it short');
  const queue = world.calls.find((c) => c.method === 'GET');
  assert.equal(queue.url, 'https://api.github.com/repos/jasonmuse/muse-os/contents/Notes/Poster/queue.json?ref=main');
  assert.equal(queue.headers.get('accept'), 'application/vnd.github.raw');
});

// A queue the size the real one is about to be: long captions, emoji and all, and the older posts still in it.
function longQueue({ out = 240, upcoming = 180 } = {}) {
  const pages = ['8bitbestiary', 'zodiacderby', '8bitaquarium', 'poopstorical', 'tinyhideoutz', 'musepenguin'];
  const items = Array.from({ length: out + upcoming }, (_, n) => ({
    id: `long-${n}`, card: `long-${n}`, page: pages[n % pages.length], platform: ['instagram', 'facebook', 'youtube'][n % 3],
    video: `https://cdn.example/long-${n}.mp4`,
    caption: `Sample post ${n} 🐧\n\n${'A made-up caption line, about as long as they get. '.repeat(20)}\n\n#sample`,
    at: new Date(NOW + (n - out + 0.5) * 36e5).toISOString(), // one an hour: the first `out` of them behind us
    ok: { by: 'Moo', at: '2026-12-18T12:00:00-05:00' },
    ...(n < out ? { status: 'posted', url: `https://www.instagram.com/reel/L${n}/` } : {}),
  }));
  return JSON.stringify({ about: "Muse Poster's queue.", items }, null, 2);
}

test('a queue longer than GraphQL hands back still fills the board', async () => {
  const queue = longQueue();
  assert.ok(Buffer.byteLength(queue) > GRAPHQL_TEXT_BYTES, 'the sample is past the cut');
  assert.throws(() => JSON.parse(throughGraphql(queue).text), 'and GraphQL’s copy of it is half a JSON file');
  const posted = JSON.stringify({ id: 'long-239', card: 'long-239', page: 'musepenguin', platform: 'youtube', url: 'https://youtube.com/shorts/L239', postedAt: '2026-12-19T16:30:00+00:00' });
  world = fakeWorld({ queue, posted });
  globalThis.fetch = world.fetch;
  const r = await call('poster', { cookies: { mf_s: await session() } });
  assert.equal(r.status, 200);
  const p = r.json.poster;
  assert.equal(p.queue.length, 180, 'every post still to go out is there');
  assert.equal(p.queue[0].id, 'long-240');
  assert.equal(p.queue.at(-1).id, 'long-419', 'down to the last row of the file, well past the cut');
  for (const page of ['8bitbestiary', 'zodiacderby', '8bitaquarium', 'poopstorical', 'tinyhideoutz', 'musepenguin']) assert.equal(p.queue.filter((i) => i.page === page).length, 30, page);
  assert.equal(p.posted[0].title, 'Sample post 239 🐧', 'a landed post still gets its title from the queue');
});

test('a queue that is there but does not read is trouble, never an empty board', async () => {
  for (const queue of [longQueue().slice(0, GRAPHQL_TEXT_BYTES), '<<<<<<< HEAD\n{"items":[]}', '']) {
    world = fakeWorld({ queue });
    globalThis.fetch = world.fetch;
    const r = await call('poster', { cookies: { mf_s: await session() } });
    assert.equal(r.status, 502, 'so the page keeps its last board, or says it can’t load the queue');
    assert.equal(r.json.error, 'bad_queue');
  }
});

test('a valid JSON document without an items array must not clear the board', async () => {
  for (const queue of ['{}', '{"items":{}}', '[]']) {
    world = fakeWorld({ queue });
    globalThis.fetch = world.fetch;
    const r = await call('poster', { cookies: { mf_s: await session() } });
    assert.equal(r.status, 502, queue);
    assert.equal(r.json.error, 'bad_queue');
  }
  world = fakeWorld({ queue: '{"items":[]}' });
  globalThis.fetch = world.fetch;
  const empty = await call('poster', { cookies: { mf_s: await session() } });
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json.poster.queue, []);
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
  // The queue's own read, on its own: refused is trouble, and only a file that isn't there is an empty queue.
  world = fakeWorld({ queueStatus: 500 });
  globalThis.fetch = world.fetch;
  const q = await call('poster', { cookies: { mf_s: await session() } });
  assert.equal(q.status, 502);
  assert.equal(q.json.error, 'github');
  world = fakeWorld({ queue: null });
  globalThis.fetch = world.fetch;
  const none = await call('poster', { cookies: { mf_s: await session() } });
  assert.equal(none.status, 200);
  assert.equal(none.json.poster.queue.length, 0);
  assert.equal(none.json.poster.posted.length, 2, 'the log still shows');
});

test('a long queue shows every post, and past the cap it drops the furthest off, never this week’s', () => {
  // The queue file is in the order posts were added, so the soonest can be anywhere in it: here they are last.
  const rows = (n) => ({ items: Array.from({ length: n }, (_, i) => ({ id: `r${n - i}`, page: 'musepenguin', platform: 'instagram', caption: 'a sample', at: new Date(NOW + (n - i) * 36e5).toISOString() })) });
  assert.equal(posterOf(rows(320), '').queue.length, 320);
  const capped = posterOf(rows(1200), '').queue;
  assert.equal(capped.length, 1000);
  assert.equal(capped[0].id, 'r1', 'the next post up');
  assert.equal(capped.at(-1).id, 'r1000');
});

test('posterOf on junk is null or empty, never a half board', () => {
  assert.equal(posterOf(null, null), null);
  assert.equal(posterOf('queue', undefined), null);
  assert.deepEqual(posterOf({ items: 'nope' }, ''), { accounts: posterOf({ items: [] }, '').accounts, queue: [], posted: [] });
  assert.deepEqual(posterOf(null, '').queue, []);
});
