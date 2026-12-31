// Tests for Hub › Radio's routes (feed-api/radio-panel.js): the list (muse-pro's snapshot, or the note on main),
// his asks as request files (a link, an mp3 in pieces, take off, bring back), and what they refuse. Every song and
// file here is made up. Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../index.js';
import { deriveKey, seal } from '../lib.js';
import { linkOf, sourceOf, fileName, looksMp3, fromNote, fromSnapshot, requestIn, PART, MAX_FILE } from '../radio-panel.js';

const ORIGIN = 'https://muselabs.app';
const MOO = 146852983;
const TOK = ['vault', 'key'].join('-');
const ENV = { FEED_GITHUB_TOKEN: TOK, FEED_GITHUB_CLIENT_ID: 'client-x' };
const NOW = Date.parse('2026-12-30T22:00:00Z');
const FEED = 'Notes/Muse Feed';

const SNAP = {
  at: '2026-12-30T21:58:00Z',
  on_air: [
    { id: 'aaaa1111', title: 'Snow Day', length: '1:19', made: 'mine' },
    { id: 'bbbb2222', title: 'Pixel Pond - Lily Hop', length: '2:42', made: 'dropped' },
    { id: 'cccc3333', title: 'Night Bus', length: '4:11', made: 'suno' },
  ],
  off_air: [{ id: 'dddd4444', title: 'Benched Band - Quiet One', length: '3:00', made: 'other', why: 'benched' }],
};
const NOTE = [
  '# 🎵 Muse Radio songs', '',
  '## 🟢 On air (2 · 3m 0s)',
  '- [x] Snow Day · 1:19 · 🎹 mine %%aaaa1111%%',
  '- [x] Pixel Pond - Lily Hop · 2:42 · 📁 dropped in %%bbbb2222%%',
  '', '## ⚪ Mine, off air (1)',
  '- [ ] Old Tune · 1:00 · 🎹 mine %%eeee5555%%',
  '', "## ⚪ Other artists' songs (1)",
  '> [!note]- Liked songs (1)',
  '> - [ ] Benched Band - Quiet One · 3:00 · ❓ unsure match %%dddd4444%%',
].join('\n');

// A pretend vault on GitHub: the GraphQL read, and the contents API's GET and PUT (with its sha rule).
function fakeVault({ snap = SNAP, note = NOTE, status = 200 } = {}) {
  const files = new Map();
  if (snap) files.set(`${FEED}/radio.json`, JSON.stringify(snap));
  if (note) files.set('Lists/Muse Radio songs.md', note);
  const calls = [];
  let n = 0;
  const shaOf = (path) => `sha-${path.length}-${files.get(path).length}`;
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = init.method || 'GET';
    calls.push({ method, url: url.href, body: init.body || null });
    if (status !== 200) return new Response('nope', { status });
    if (url.pathname === '/graphql') {
      const v = JSON.parse(init.body).variables;
      const blob = (expr) => { const p = expr.replace(/^main:/, ''); return files.has(p) ? { text: files.get(p) } : null; };
      const dir = v.reqs.replace(/^main:/, '');
      const entries = [...files].filter(([p]) => p.startsWith(`${dir}/`)).map(([p, text]) => ({ name: p.slice(dir.length + 1), type: 'blob', object: { text } }));
      return Response.json({ data: { repository: { snap: blob(v.snap), note: blob(v.note), reqs: entries.length ? { entries } : null, last: { history: { nodes: [{ committedDate: '2026-12-23T14:32:53Z' }] } } } } });
    }
    const m = /^\/repos\/jasonmuse\/muse-os\/contents\/(.+)$/.exec(url.pathname);
    if (!m) throw new Error(`unexpected fetch ${url.href}`);
    const path = decodeURIComponent(m[1]);
    if (method === 'GET') {
      if (!files.has(path)) return new Response('{}', { status: 404 });
      return Response.json({ sha: shaOf(path), content: Buffer.from(files.get(path), 'utf8').toString('base64') });
    }
    const body = JSON.parse(init.body);
    if (files.has(path) && body.sha !== shaOf(path)) return new Response('{}', { status: 422 });
    files.set(path, path.endsWith('.part') ? `b64:${body.content}` : Buffer.from(body.content, 'base64').toString('utf8'));
    n += 1;
    return Response.json({ content: { sha: `new-${n}` } });
  };
  return { files, calls, fetch };
}
let vault;
test.beforeEach(() => { vault = fakeVault(); globalThis.fetch = vault.fetch; });

async function session() {
  const key = await deriveKey(TOK, 'muse-feed session v1');
  const iat = Math.floor(NOW / 1000) - 3600;
  return seal(key, { t: 's', id: MOO, login: 'jasonmuse', iat, exp: iat + 90 * 86400 });
}
async function call(path, { body, signed = true, now = NOW, origin = ORIGIN } = {}) {
  const h = new Headers();
  if (signed) h.set('cookie', `mf_s=${await session()}`);
  const init = { method: body === undefined ? 'GET' : 'POST', headers: h };
  if (body !== undefined) { h.set('content-type', 'application/json'); h.set('origin', origin); init.body = JSON.stringify(body); }
  const res = await handle(new Request(`${ORIGIN}/feed/api/${path}`, init), ENV, { now });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers };
}
const requests = () => [...vault.files].filter(([p]) => p.startsWith(`${FEED}/radio/requests/`)).map(([, t]) => JSON.parse(t));
const mp3 = (size) => { const b = Buffer.alloc(size, 7); b.write('ID3', 0, 'latin1'); return b; };

test('signed out, nothing: the list and every ask need his sign-in', async () => {
  assert.equal((await call('radio', { signed: false })).status, 401);
  assert.equal((await call('radio/remove', { signed: false, body: { song: 'aaaa1111' } })).status, 401);
  assert.equal(vault.calls.length, 0);
});

test('a POST from another site is refused before anything is read', async () => {
  const r = await call('radio/remove', { body: { song: 'aaaa1111' }, origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  assert.equal(vault.calls.length, 0);
});

test('the list comes from muse-pro’s snapshot, with an ETag', async () => {
  const r = await call('radio');
  assert.equal(r.status, 200);
  const radio = r.json.radio;
  assert.equal(radio.live, true);
  assert.equal(radio.count, 3);
  assert.deepEqual(radio.on.map((s) => s.id), ['aaaa1111', 'bbbb2222', 'cccc3333']);
  assert.deepEqual(radio.on[0], { id: 'aaaa1111', title: 'Snow Day', artist: 'Muse Labs', length: '1:19', made: 'mine' });
  assert.deepEqual({ title: radio.on[1].title, artist: radio.on[1].artist }, { title: 'Lily Hop', artist: 'Pixel Pond' });
  assert.equal(radio.off[0].why, 'benched');
  assert.ok(r.headers.get('etag'));
  // One GitHub read a look.
  assert.equal(vault.calls.length, 1);
});

test('with no snapshot yet, the note on main stands in, and says it is not live', async () => {
  vault = fakeVault({ snap: null }); globalThis.fetch = vault.fetch;
  const { radio } = (await call('radio')).json;
  assert.equal(radio.live, false);
  assert.equal(radio.as_of, '2026-12-23T14:32:53.000Z');
  assert.deepEqual(radio.on.map((s) => [s.id, s.made]), [['aaaa1111', 'mine'], ['bbbb2222', 'dropped']]);
  assert.deepEqual(radio.off.map((s) => [s.id, s.why]), [['eeee5555', 'mine'], ['dddd4444', 'benched']]);
});

test('a pasted link becomes one queued request; the same link again is the same request', async () => {
  const r = await call('radio/add', { body: { link: 'listen to this https://open.spotify.com/track/abc123?si=x, so good' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.request.state, 'queued');
  assert.equal(r.json.request.source, 'Spotify');
  const [saved] = requests();
  assert.equal(saved.kind, 'add');
  assert.equal(saved.link, 'https://open.spotify.com/track/abc123?si=x');
  assert.equal(saved.from, 'muselabs.app/feed');
  const again = await call('radio/add', { body: { link: 'https://open.spotify.com/track/abc123?si=x' } });
  assert.equal(again.json.already, true);
  assert.equal(requests().length, 1);
});

test('links that are not https, or point at an address or a home network, are refused', async () => {
  for (const link of ['http://example.com/a.mp3', 'https://127.0.0.1/a.mp3', 'https://router.local/a.mp3', 'https://user:pw@example.com/a.mp3', 'https://example.com:8080/a.mp3', 'no link here']) {
    const r = await call('radio/add', { body: { link } });
    assert.equal(r.status, 400, link);
  }
  assert.equal(requests().length, 0);
});

test('an mp3 goes up in pieces: uploading until the last piece, then queued for muse-pro', async () => {
  const size = PART + 1000;
  const file = mp3(size);
  const start = await call('radio/add', { body: { file: { name: 'My Beat.mp3', size, parts: 2, sha256: 'a'.repeat(64), mine: true } } });
  assert.equal(start.status, 200);
  const { id } = start.json.request;
  assert.equal(start.json.request.state, 'uploading');
  const p1 = await call('radio/part', { body: { id, n: 1, data: file.subarray(0, PART).toString('base64') } });
  assert.equal(p1.status, 200);
  assert.equal(requests()[0].state, 'uploading');
  const p2 = await call('radio/part', { body: { id, n: 2, data: file.subarray(PART).toString('base64') } });
  assert.equal(p2.status, 200);
  assert.equal(p2.json.request.state, 'queued');
  const [saved] = requests();
  assert.deepEqual(saved.file, { name: 'My Beat.mp3', size, parts: 2, sha256: 'a'.repeat(64), mine: true });
  assert.ok(vault.files.has(`${FEED}/radio/uploads/${id}-1.part`) && vault.files.has(`${FEED}/radio/uploads/${id}-2.part`));
  // A piece sent again after it landed (a lost answer) does no harm.
  const late = await call('radio/part', { body: { id, n: 2, data: file.subarray(PART).toString('base64') } });
  assert.equal(late.json.already, true);
});

test('a piece of the wrong size, or a first piece that is not an mp3, is refused', async () => {
  const size = 100000;
  const { id } = (await call('radio/add', { body: { file: { name: 'x', size, parts: 1, sha256: 'b'.repeat(64) } } })).json.request;
  assert.equal((await call('radio/part', { body: { id, n: 1, data: mp3(size - 1).toString('base64') } })).status, 400);
  const notMp3 = Buffer.alloc(size, 0x41).toString('base64');
  assert.equal((await call('radio/part', { body: { id, n: 1, data: notMp3 } })).status, 415);
  assert.equal((await call('radio/part', { body: { id, n: 2, data: mp3(size).toString('base64') } })).status, 400);
  assert.equal(requests()[0].state, 'uploading');
});

test('a file too big, too small, unnamed or with the wrong piece count is refused before anything is saved', async () => {
  const sha256 = 'c'.repeat(64);
  assert.equal((await call('radio/add', { body: { file: { name: 'big', size: MAX_FILE + 1, parts: 9, sha256 } } })).status, 413);
  assert.equal((await call('radio/add', { body: { file: { name: 'tiny', size: 100, parts: 1, sha256 } } })).status, 400);
  assert.equal((await call('radio/add', { body: { file: { name: '???', size: 100000, parts: 1, sha256 } } })).status, 400);
  assert.equal((await call('radio/add', { body: { file: { name: 'ok', size: 100000, parts: 3, sha256 } } })).status, 400);
  assert.equal(requests().length, 0);
});

test('take off: only a song on air now, with the list’s own title; a second tap is the same request', async () => {
  const r = await call('radio/remove', { body: { song: 'bbbb2222' } });
  assert.equal(r.status, 200);
  const [saved] = requests();
  assert.deepEqual([saved.kind, saved.song, saved.title, saved.state], ['remove', 'bbbb2222', 'Pixel Pond - Lily Hop', 'queued']);
  assert.equal((await call('radio/remove', { body: { song: 'bbbb2222' } })).json.already, true);
  assert.equal((await call('radio/remove', { body: { song: 'dddd4444' } })).status, 404); // off air already
  assert.equal((await call('radio/remove', { body: { song: 'not-an-id' } })).status, 400);
  assert.equal(requests().length, 1);
});

test('bring back: only a song that is off air now', async () => {
  assert.equal((await call('radio/restore', { body: { song: 'aaaa1111' } })).status, 404);
  const r = await call('radio/restore', { body: { song: 'dddd4444' } });
  assert.equal(r.status, 200);
  assert.equal(requests()[0].kind, 'restore');
});

test('his asks show on the list with their state and muse-pro’s line', async () => {
  await call('radio/add', { body: { link: 'https://youtu.be/xyz' } });
  const [req] = requests();
  vault.files.set(`${FEED}/radio/requests/${req.id}.json`, JSON.stringify({ ...req, state: 'wanted', title: 'Lily Hop', note: 'YouTube links aren’t ripped. Add the mp3 and it goes on air.', updated: '2026-12-30T22:02:00Z' }));
  const { radio } = (await call('radio')).json;
  assert.equal(radio.requests.length, 1);
  assert.deepEqual([radio.requests[0].state, radio.requests[0].source, radio.requests[0].title], ['wanted', 'YouTube', 'Lily Hop']);
});

test('a flood of asks from one sign-in stops at the limit', async () => {
  for (let i = 0; i < 40; i += 1) vault.files.set(`${FEED}/radio/requests/20261230-21${String(i).padStart(2, '0')}00-abcdef.json`, JSON.stringify({ id: `20261230-21${String(i).padStart(2, '0')}00-abcdef`, at: new Date(NOW - 60e3 * (i + 1)).toISOString(), kind: 'add', state: 'done', link: `https://example.com/${i}.mp3` }));
  const r = await call('radio/add', { body: { link: 'https://example.com/new.mp3' } });
  assert.equal(r.status, 429);
});

test('the helpers: links, sources, file names, mp3 bytes', () => {
  assert.equal(linkOf('https://music.youtube.com/watch?v=abc'), 'https://music.youtube.com/watch?v=abc');
  assert.equal(sourceOf('https://music.youtube.com/watch?v=abc'), 'YouTube Music');
  assert.equal(sourceOf('https://youtu.be/abc'), 'YouTube');
  assert.equal(sourceOf('https://files.example.com/song.mp3'), 'an mp3 link');
  assert.equal(fileName('  ../../evil:<name>?.mp3 '), 'evil name.mp3');
  assert.equal(fileName('CON'), 'CON song.mp3');
  assert.equal(fileName('***'), '');
  assert.equal(looksMp3(Buffer.from('ID3\u0004').toString('base64')), true);
  assert.equal(looksMp3(Buffer.from([0xff, 0xfb, 0x90, 0x00]).toString('base64')), true);
  assert.equal(looksMp3(Buffer.from('<html>').toString('base64')), false);
  assert.equal(fromSnapshot({ nope: true }), null);
  assert.equal(fromNote('no sections here'), null);
  assert.equal(requestIn({ id: 'bad', kind: 'add' }), null);
});
