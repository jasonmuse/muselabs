// Tests for Muse Conductor's page data (feed-api/conductor.js): the vault's Conductor state, read through
// GitHub's GraphQL like the feed's own call, and handed to the page with only the fields it draws.
// Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../index.js';
import { conductorOf } from '../conductor.js';
import { deriveKey, seal } from '../lib.js';

const ORIGIN = 'https://muselabs.app';
const MOO = 146852983;
const NOW = Date.parse('2026-12-16T14:00:00Z');
const TOK = ['vault', 'key'].join('-');
const ENV = { FEED_GITHUB_TOKEN: TOK, FEED_GITHUB_CLIENT_ID: 'client-x' };

const STATE = {
  name: 'Muse Conductor state',
  version: 2,
  generated_at: '2026-12-16T08:42:00-05:00',
  generated_by: 'Onyx lane',
  machines: [
    { id: 'mac', name: 'Mac', status: 'active', last_activity: '2026-12-15T11:13:00-05:00', evidence: 'Jobs/ holds 5 waiting Mac jobs.', secret_note: 'must not pass' },
    { id: 'muse-pro', name: 'muse-pro', status: 'active', last_activity: '2026-12-15T19:59:00-05:00', evidence: 'One job running.' },
    { id: 'onyx-vm', name: 'Onyx VM', status: 'active', last_activity: '2026-12-16T08:42:00-05:00', evidence: 'Lane ran at 8:22 AM ET.' },
  ],
  agents: [
    { id: 'onyx', name: 'Onyx', role: 'Main agent', status: 'working', detail: 'Lane cycling.' },
    { id: 'claude', name: 'Claude', role: 'Fallback agent', status: 'stood down', detail: 'Weekly limit used.', usage: '100% of weekly limit', usage_source: 'Jason’s screenshot, Dec 15, 2026', usage_date: '2026-12-15' },
    { id: 'codex', name: 'Codex', role: 'Runner agent', status: 'working', detail: 'Rendering on muse-pro.', usage: 'weekly 83%', usage_source: '', usage_date: '2026-12-15' },
  ],
  queues: {
    mac: { waiting: 5, running: 0, parked_later: 67, waiting_titles: ['Build Reel 05'] },
    'muse-pro': { waiting: 1, running: 1, parked_later: null, waiting_titles: ['Bestiary No.021 v3'] },
  },
  running_now: [{ job: 'Jobs/running/muse-pro--zodiac-finals-1.md', machine: 'muse-pro', title: 'Zodiac Derby: render Race 2 final' }],
  needs_jason: [
    { id: 'merge-muselabs-pr-56', group: 'taps', title: 'Merge muselabs PR #56', unblocks: 'TikTok can verify the URLs', link: 'https://github.com/jasonmuse/muselabs/pull/56', added: '2026-12-15', source: 'muselabs PR #56' },
    { id: 'bad-link', group: 'sitting', title: 'A sitting with a bad link', unblocks: 'Nothing yet', link: 'http://example.com/nope', added: '2026-12-15', source: 'note' },
    { id: 'family-gifts', group: 'decisions', title: 'Family gifts, one line each', unblocks: 'Christmas is covered', link: null, added: '2026-12-14', source: 'note' },
  ],
  posting_health: {
    today: [
      { account: '@8bitbestiary', item: 'No.019 Pegasus', slot: '2026-12-16T12:00:00-05:00', state: 'queued', detail: 'Pending in queue.json.' },
      { account: '@muse.penguin', item: 'Volleyball clip', slot: '2026-12-16T19:00:00-05:00', state: 'missed', detail: 'Slot passed with nothing posted.' },
    ],
    last_48h: 'No outstanding misses before today.',
    source: 'Notes/Poster/queue.json + posted.jsonl',
  },
  live_changes: [{ date: '2026-12-16', what: 'Penguin volleyball was OK’d and queued', where: 'Poster queue', state: 'queued' }],
  done_today: [{ machine: 'onyx-vm', time: '2026-12-16T08:42:00-05:00', title: 'Analytics events progressed' }],
  usage: [{ name: 'Codex usage', value: '5h 19% · weekly 83%', note: 'Weekly resets Dec 20', source: 'Codex rollout on muse-pro', date: '2026-12-15' }],
  scoreboard: { jobs_done_total: 247, muse_shelf: '1.2.1 live', muse_commute: '0.9.3 in review', frog_quest_plus: '1.1 live', money_lifetime: '~$48 evidenced', source: 'the lane' },
};

// A pretend GitHub: only the two calls the Conductor route makes. `state`, `receipts` and `queue` are the files'
// texts (or null when a file is not there); `status` / `queueStatus` are what GitHub answers when it is not a 200.
// The queue comes raw, from the contents API: GraphQL would hand back only its first 512,000 bytes (poster.test.mjs).
function fakeWorld({ state = JSON.stringify(STATE), receipts = null, queue = null, status = 200, queueStatus = 200 } = {}) {
  const calls = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    calls.push({ url: url.href, method: (init.method || 'GET').toUpperCase(), body: init.body ? JSON.parse(init.body) : null, headers: new Headers(init.headers || {}) });
    if (url.origin === 'https://api.github.com' && url.pathname === '/graphql') {
      if (status !== 200) return new Response('nope', { status });
      const blob = (text) => (text == null ? null : { text: Buffer.from(text).subarray(0, 512000).toString('utf8') });
      return new Response(JSON.stringify({ data: { repository: { state: blob(state), receipts: blob(receipts), posterQueue: blob(queue) } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.origin === 'https://api.github.com' && url.pathname === '/repos/jasonmuse/muse-os/contents/Notes/Poster/queue.json') {
      if (queueStatus !== 200) return new Response('nope', { status: queueStatus });
      return queue == null ? new Response('{"message":"Not Found"}', { status: 404 }) : new Response(queue, { status: 200 });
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

test('signed out, the Conductor answers nothing', async () => {
  const r = await call('conductor');
  assert.equal(r.status, 401);
  assert.equal(world.calls.length, 0, 'no GitHub call is made for a stranger');
});

test('the state is read from the Muse OS notes, not the feed folder', async () => {
  const r = await call('conductor', { cookies: { mf_s: await session() } });
  assert.equal(r.status, 200);
  assert.equal(world.calls.length, 2);
  for (const c of world.calls) assert.equal(c.headers.get('authorization'), 'Bearer ' + TOK);
  const state = world.calls.find((c) => c.url === 'https://api.github.com/graphql');
  assert.equal(state.body.variables.state, 'main:Notes/Muse OS/Conductor state.json');
  assert.equal(state.body.variables.name, 'muse-os');
  assert.ok(!state.body.query.includes('queue.json'), 'the Poster’s queue is never asked for through GraphQL, which would cut it short');
  const queue = world.calls.find((c) => c.method === 'GET');
  assert.equal(queue.url, 'https://api.github.com/repos/jasonmuse/muse-os/contents/Notes/Poster/queue.json?ref=main');
  assert.equal(queue.headers.get('accept'), 'application/vnd.github.raw');
});

test('posting health reads the whole queue, however long it is', async () => {
  const queue = JSON.stringify({ about: 'x'.repeat(600000), items: [
    { id: 'gone-out', page: 'musepenguin', platform: 'instagram', at: '2026-12-15T12:00:00-05:00' },
    { id: 'far-off', page: 'zodiacderby', platform: 'youtube', at: '2099-01-02T12:00:00-05:00' },
    { id: 'next-up', page: '8bitbestiary', platform: 'instagram', at: '2099-01-01T12:00:00-05:00' },
  ] });
  world = fakeWorld({ queue, receipts: JSON.stringify({ id: 'gone-out', postedAt: '2026-12-15T17:00:09+00:00' }) });
  globalThis.fetch = world.fetch;
  const r = await call('conductor', { cookies: { mf_s: await session() } });
  assert.equal(r.status, 200);
  const h = r.json.conductor.posting_health;
  assert.equal(h.source, 'Poster queue and receipts at page load', 'not the state’s own older copy');
  assert.deepEqual(h.today.map((x) => x.item), ['next-up', 'far-off']);
});

test('a queue that can’t be read leaves the state’s own posting health, and the rest of the page', async () => {
  for (const trouble of [{ queueStatus: 500 }, { queue: '{"items": [' }, { queue: null }]) {
    world = fakeWorld({ ...trouble, receipts: '' });
    globalThis.fetch = world.fetch;
    const r = await call('conductor', { cookies: { mf_s: await session() } });
    assert.equal(r.status, 200);
    assert.equal(r.json.conductor.posting_health.source, 'Notes/Poster/queue.json + posted.jsonl');
    assert.equal(r.json.conductor.machines.length, 3);
  }
});

test('only the fields the page draws pass, each with its source still on it', async () => {
  const r = await call('conductor', { cookies: { mf_s: await session() } });
  const c = r.json.conductor;
  assert.equal(c.generated_at, '2026-12-16T08:42:00-05:00');
  assert.equal(c.machines.length, 3);
  assert.equal(c.machines[0].evidence, 'Jobs/ holds 5 waiting Mac jobs.');
  assert.ok(!('secret_note' in c.machines[0]), 'a field the page does not draw never passes');
  assert.ok(!('name' in c) && !('version' in c), 'the file’s own bookkeeping stays in the vault');
  // Usage passes only with its source and date: Claude's has both, Codex's has no source, so it is dropped.
  assert.equal(c.agents[1].usage, '100% of weekly limit');
  assert.equal(c.agents[1].usage_source, 'Jason’s screenshot, Dec 15, 2026');
  assert.equal(c.agents[1].usage_date, '2026-12-15');
  assert.ok(!('usage' in c.agents[2]), 'usage without a source does not pass');
  assert.ok(!('usage' in c.agents[0]), 'no usage in the state, no usage on the page');
  // Counts come from the data: three waiting items, one per group here.
  assert.equal(c.needs_jason.length, 3);
  assert.equal(c.needs_jason[0].link, 'https://github.com/jasonmuse/muselabs/pull/56');
  assert.ok(!('link' in c.needs_jason[1]), 'an http link never passes');
  assert.equal(c.queues.mac.waiting, 5);
  assert.equal(c.queues.mac.parked_later, 67);
  assert.equal(c.queues['muse-pro'].parked_later, null);
  assert.equal(c.posting_health.today[1].state, 'missed');
  assert.equal(c.scoreboard.jobs_done_total, 247);
});

test('an ETag answers 304 when nothing moved', async () => {
  const jar = { mf_s: await session() };
  const first = await call('conductor', { cookies: jar });
  assert.equal(first.status, 200);
  const etag = first.headers.get('etag');
  assert.ok(etag);
  const second = await call('conductor', { cookies: jar, headers: { 'if-none-match': etag } });
  assert.equal(second.status, 304);
  assert.equal(second.json, null);
});

test('no state file yet: the page is told plainly, with a 200', async () => {
  world = fakeWorld({ state: null });
  globalThis.fetch = world.fetch;
  const r = await call('conductor', { cookies: { mf_s: await session() } });
  assert.equal(r.status, 200);
  assert.equal(r.json.conductor, null);
});

test('GitHub refusing is a vault problem, said so', async () => {
  world = fakeWorld({ status: 500 });
  globalThis.fetch = world.fetch;
  const r = await call('conductor', { cookies: { mf_s: await session() } });
  assert.equal(r.status, 502);
  assert.equal(r.json.error, 'github');
});

test('conductorOf on junk is null, never a half page', () => {
  assert.equal(conductorOf(null), null);
  assert.equal(conductorOf('state'), null);
  assert.equal(conductorOf([1, 2]), null);
  assert.deepEqual(conductorOf({}), {});
});
