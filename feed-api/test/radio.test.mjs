// Tests for Muse Radio's public song list (feed-api/radio.js, GET /api/radio/songs): it reads only the note's
// "On air" section, passes on only title, artist, length and who made it, and keeps its answer at the edge.
// The note here is made up; the real one stays in the vault. Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { radioSongs, onAir, songOf, splitArtist, secondsOf, listOf, SONGS_PATH } from '../radio.js';
import { onRequest } from '../../functions/api/radio/songs.js';

const TOK = ['vault', 'key'].join('-');
const ENV = { FEED_GITHUB_TOKEN: TOK };
const URL_ = 'https://muselabs.app/api/radio/songs';

const NOTE = [
  '---',
  'ai: true',
  '---',
  '# 🎵 Muse Radio songs',
  '[[2day|🎆旅2day旅🌄🫯]] · [[Notes/Muse Radio now|desk note]]',
  '',
  '**Tick = on air, untick = off.** A private note about the bench and the desk.',
  '',
  '_Updated Dec 21, 6:58 PM · 6 songs on air · 17m 50s of music_',
  '',
  '## 🟢 On air (6 · 17m 50s)',
  '- [x] Snow Day · 1:19 · 🎹 mine %%aaaa1111%%',
  '- [x] Night Bus (0.79x) · 4:11 · 🤖 Suno (mine) %%bbbb2222%%',
  '- [x] Pixel Pond - Lily Hop · 2:42 · 📁 dropped in %%cccc3333%%',
  '- [x] ゆきみ - 夜のペンギン - タイムステーション · 3:16 · 📁 dropped in %%dddd4444%%',
  '- [x] - - September Mix - Shop Music · 4:04 · 📁 dropped in %%eeee5555%%',
  '- [ ] Unticked Band - Going Off · 2:00 · 📁 dropped in %%ffff6666%%',
  '- [x] Lonely Title · 2:18 · 🎧 other artist %%00007777%%',
  '',
  '## ⚪ Mine, off air (1)',
  '- [ ] Benched Tune · 1:00 · 🎹 mine %%11118888%%',
  '',
  "## ⚪ Other artists' songs (1)",
  '> - [x] Secret Artist - Not On Air · 3:00 · ❓ unsure match %%22229999%%',
].join('\n');

const COMMITTED = '2026-12-21T23:58:00Z';

// A stand-in GitHub: answers the GraphQL call with the note above, and records what was asked.
function fakeGitHub({ status = 200, note = NOTE, committed = COMMITTED, repository = true } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
    if (status !== 200) return new Response('nope', { status });
    const data = repository
      ? { repository: { note: note == null ? null : { text: note }, last: { history: { nodes: committed ? [{ committedDate: committed }] : [] } } } }
      : { repository: null };
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, calls };
}

// A stand-in for Cloudflare's cache: keeps what's put, and says when it was asked.
function fakeCache() {
  const store = new Map();
  return {
    store,
    async match(key) { const hit = store.get(String(key)); return hit ? new Response(hit.body, { headers: hit.headers }) : undefined; },
    async put(key, res) { store.set(String(key), { body: await res.text(), headers: Object.fromEntries(res.headers) }); },
  };
}

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

test('only the ticked songs in the On air section, in the note’s order', () => {
  const songs = onAir(NOTE);
  assert.equal(songs.length, 6);
  assert.deepEqual(songs.map((s) => s.title), ['Snow Day', 'Night Bus (0.79x)', 'Lily Hop', '夜のペンギン - タイムステーション', 'September Mix - Shop Music', 'Lonely Title']);
  assert.ok(!songs.some((s) => /Going Off|Benched|Not On Air/.test(s.title)));
});

test('🎹 mine and 🤖 Suno (mine) are Muse Labs; everything else is another artist, split at the first " - "', () => {
  const songs = onAir(NOTE);
  assert.deepEqual(songs[0], { title: 'Snow Day', artist: 'Muse Labs', length: '1:19', madeBy: 'muse' });
  assert.deepEqual(songs[1], { title: 'Night Bus (0.79x)', artist: 'Muse Labs', length: '4:11', madeBy: 'muse' });
  assert.deepEqual(songs[2], { title: 'Lily Hop', artist: 'Pixel Pond', length: '2:42', madeBy: 'other' });
  assert.deepEqual(songs[3], { title: '夜のペンギン - タイムステーション', artist: 'ゆきみ', length: '3:16', madeBy: 'other' });
  // a name that starts with a stray dash has no artist part: it all stays the title
  assert.deepEqual(songs[4], { title: 'September Mix - Shop Music', artist: '', length: '4:04', madeBy: 'other' });
  // no " - " at all, and a label that isn't Muse Labs': another artist's, name unknown (crediting is the safe side)
  assert.deepEqual(songs[5], { title: 'Lonely Title', artist: '', length: '2:18', madeBy: 'other' });
});

test('when unsure, a song counts as another artist’s', () => {
  assert.equal(songOf('Mystery Track · 2:00 %%x%%').madeBy, 'other');
  assert.equal(songOf('Mystery Track · 2:00 · 🎹 mine (maybe) %%x%%').madeBy, 'other');
  assert.equal(songOf('Mystery Track · 2:00 · mine %%x%%').madeBy, 'other');
  assert.equal(songOf('Mystery Track · 2:00 · 🎹️ mine %%x%%').madeBy, 'muse'); // (an emoji with its variation selector)
  assert.equal(songOf('No length at all').length, '');
});

test('the hidden ids, the label and anything outside the songs never come out', async () => {
  globalThis.fetch = fakeGitHub().fetch;
  const r = await radioSongs(new Request(URL_), ENV, { cache: null });
  const text = await r.text();
  for (const secret of ['aaaa1111', '%%', 'dropped in', 'Suno', '🎹', 'desk note', 'bench', 'Benched', 'Secret Artist', 'Unticked', TOK, 'Lists/']) {
    assert.ok(!text.includes(secret), `leaked: ${secret}`);
  }
  const body = JSON.parse(text);
  assert.deepEqual(Object.keys(body).sort(), ['count', 'seconds', 'songs', 'updated']);
  for (const s of body.songs) assert.deepEqual(Object.keys(s).sort(), ['artist', 'length', 'madeBy', 'title']);
});

test('the answer: count, total seconds, when the note last changed', async () => {
  globalThis.fetch = fakeGitHub().fetch;
  const r = await radioSongs(new Request(URL_), ENV, { cache: null });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.equal(r.headers.get('cache-control'), 'public, max-age=60');
  const body = await r.json();
  assert.equal(body.count, 6);
  assert.equal(body.seconds, 79 + 251 + 162 + 196 + 244 + 138);
  assert.equal(body.updated, '2026-12-21T23:58:00.000Z');
});

test('it reads the one note, from the vault on main, with the vault key, whatever the request asks', async () => {
  const gh = fakeGitHub();
  globalThis.fetch = gh.fetch;
  await radioSongs(new Request(URL_ + '?path=Notes/Secret.md&file=../../x'), ENV, { cache: null });
  assert.equal(gh.calls.length, 1);
  assert.equal(gh.calls[0].url, 'https://api.github.com/graphql');
  assert.equal(gh.calls[0].init.headers.authorization, `Bearer ${TOK}`);
  assert.deepEqual(gh.calls[0].body.variables, { owner: 'jasonmuse', name: 'muse-os', file: `main:${SONGS_PATH}`, branch: 'main', path: SONGS_PATH });
});

test('Cloudflare keeps the list: the second visit never reaches GitHub', async () => {
  const gh = fakeGitHub();
  globalThis.fetch = gh.fetch;
  const cache = fakeCache();
  const first = await radioSongs(new Request(URL_), ENV, { cache });
  const second = await radioSongs(new Request(URL_ + '?bust=123'), ENV, { cache });
  assert.equal(gh.calls.length, 1);
  assert.equal(await second.text(), await first.text());
  const kept = [...cache.store.values()].map((v) => v.headers['cache-control']).sort();
  assert.deepEqual(kept, ['public, max-age=300', 'public, max-age=86400']);
});

test('after a failed read it waits a minute before asking GitHub again, so a busy page can’t drain the vault key', async () => {
  const gh = fakeGitHub({ status: 500 });
  globalThis.fetch = gh.fetch;
  const cache = fakeCache();
  for (let i = 0; i < 5; i++) assert.equal((await radioSongs(new Request(URL_), ENV, { cache })).status, 502);
  assert.equal(gh.calls.length, 1);
  assert.equal(cache.store.get('https://muselabs.app/api/radio/_songs-miss?v=1').headers['cache-control'], 'public, max-age=60');
});

test('when GitHub fails, the last good list still answers', async () => {
  globalThis.fetch = fakeGitHub().fetch;
  const cache = fakeCache();
  const good = await (await radioSongs(new Request(URL_), ENV, { cache })).text();
  cache.store.delete('https://muselabs.app/api/radio/_songs?v=1'); // (the 5-minute copy has run out)
  globalThis.fetch = fakeGitHub({ status: 502 }).fetch;
  const r = await radioSongs(new Request(URL_), ENV, { cache });
  assert.equal(r.status, 200);
  assert.equal(await r.text(), good);
});

test('no vault key (a preview): 503, so the page shows its sample songs; GitHub is never called', async () => {
  const gh = fakeGitHub();
  globalThis.fetch = gh.fetch;
  const r = await radioSongs(new Request(URL_), {}, { cache: null });
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { error: 'setup' });
  assert.equal(gh.calls.length, 0);
});

test('trouble reading the vault answers plainly, and no list is kept (only the one-minute pause)', async () => {
  const cases = [
    [{ status: 401 }, 503, 'vault_key'],
    [{ status: 500 }, 502, 'github'],
    [{ repository: false }, 503, 'vault_key'],
    [{ note: null }, 503, 'no_list'],
    [{ note: '# A note with no On air section\n- [x] Song · 1:00 · 🎹 mine' }, 503, 'no_list'],
  ];
  for (const [opts, status, error] of cases) {
    globalThis.fetch = fakeGitHub(opts).fetch;
    const cache = fakeCache();
    const r = await radioSongs(new Request(URL_), ENV, { cache });
    assert.equal(r.status, status, JSON.stringify(opts));
    assert.deepEqual(await r.json(), { error });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual([...cache.store.keys()], ['https://muselabs.app/api/radio/_songs-miss?v=1']);
  }
});

test('an empty On air section is an empty list, not an error', async () => {
  globalThis.fetch = fakeGitHub({ note: '## 🟢 On air (0)\n_none_\n\n## ⚪ Mine, off air (0)\n', committed: null }).fetch;
  const body = await (await radioSongs(new Request(URL_), ENV, { cache: null })).json();
  assert.deepEqual(body, { updated: null, count: 0, seconds: 0, songs: [] });
});

test('only GET and HEAD', async () => {
  globalThis.fetch = fakeGitHub().fetch;
  const post = await radioSongs(new Request(URL_, { method: 'POST', body: '{}' }), ENV, { cache: null });
  assert.equal(post.status, 405);
  const head = await radioSongs(new Request(URL_, { method: 'HEAD' }), ENV, { cache: null });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('the Pages Function hands the request over and lets the cache save after the answer', async () => {
  globalThis.fetch = fakeGitHub().fetch;
  const later = [];
  const r = await onRequest({ request: new Request(URL_), env: ENV, waitUntil: (p) => later.push(p) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).count, 6);
});

test('text comes out plain: no control or direction-override characters, capped', () => {
  const s = songOf('Bad\u202E Artist\u0007 - Title\u2066 Here' + 'x'.repeat(400) + ' · 3:00 · 📁 dropped in');
  assert.equal(s.artist, 'Bad Artist');
  assert.ok(!/[\u0000-\u001F\u202A-\u202E\u2066-\u2069]/.test(s.title));
  assert.ok(s.title.length <= 200);
});

test('lengths: m:ss and h:mm:ss', () => {
  assert.equal(secondsOf('4:11'), 251);
  assert.equal(secondsOf('62:05'), 3725);
  assert.equal(secondsOf('1:02:05'), 3725);
  assert.equal(secondsOf(''), 0);
  assert.equal(secondsOf('4:99'), 0);
  assert.equal(listOf('## On air\n- [x] A · 1:00:00 · 🎹 mine\n- [x] B - C · 0:30', 'nope').seconds, 3630);
});

test('splitArtist keeps an odd name whole rather than guessing', () => {
  assert.deepEqual(splitArtist('Artist - Title - Part 2'), { artist: 'Artist', title: 'Title - Part 2' });
  assert.deepEqual(splitArtist('Just A Title'), { artist: '', title: 'Just A Title' });
  assert.deepEqual(splitArtist('Artist - ---'), { artist: '', title: 'Artist - ---' });
});
