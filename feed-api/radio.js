// 📻 Muse Radio's song list, public: GET muselabs.app/api/radio/songs (functions/api/radio/songs.js hands it here),
// read by the page at muselabs.app/radio/songs/ (Moo, Dec 21: "a nice link for people to see the song list and like
// request more songs or request removal").
//
// - The list lives in Moo's private vault, Lists/Muse Radio songs.md, which the radio's own script rewrites every couple
//   of minutes. This reads that one note with the feed's vault key (one GraphQL call, like the Conductor's) and passes
//   on only the songs in its "🟢 On air" section: title, artist, length, and whether Muse Labs made it. Nothing else in
//   the note (its hidden ids, the bench, the other sections, its notes) ever leaves.
// - It's public, with no sign-in, so it never reads anything a request names: one fixed note, one fixed query, and the
//   query string is ignored.
// - Cloudflare keeps the answer 5 minutes (so however many people open the page, the vault is read at most once per
//   data centre per 5 minutes, far inside the vault key's GitHub allowance, which Muse Feed shares), keeps the last good
//   list a day (a GitHub hiccup still shows the real list), and after a failed read waits a minute before asking again.
// - Without the vault key (a pull request's preview never has it) it answers 503, and the page shows its sample songs.
// - Who made it: the note's 🎹 mine and 🤖 Suno (mine) are Muse Labs. Everything else is another artist's, named
//   "Artist - Title"; when it isn't clear, the song counts as another artist's (crediting is the safe side).
import { clean, json, parseJSON } from './lib.js';
import { place } from './index.js';

export const SONGS_PATH = 'Lists/Muse Radio songs.md';
export const MUSE = 'Muse Labs';
const BRANCH = 'main';
const MAX_SONGS = 1000;
const FRESH = 300; // seconds Cloudflare keeps an answer
const KEEP = 86400; // seconds it keeps the last good one, for when GitHub doesn't answer
const PAUSE = 60; // seconds it waits after a failed read before asking GitHub again
const KEYS = {
  fresh: 'https://muselabs.app/api/radio/_songs?v=1',
  last: 'https://muselabs.app/api/radio/_songs-last?v=1',
  miss: 'https://muselabs.app/api/radio/_songs-miss?v=1',
};
const UA = 'muse-radio-songs (muselabs.app/radio/songs)';

const LENGTH = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/; // m:ss, or h:mm:ss
const MINE = new Set(['🎹 mine', '🤖 suno (mine)']);

// Plain text only: no control or direction-override characters, one line, capped.
const tidy = (v, max) => clean(String(v ?? ''), 2000)
  .replace(/[\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);

export function secondsOf(length) {
  const m = LENGTH.exec(String(length || ''));
  if (!m) return 0;
  return m[3] === undefined ? Number(m[1]) * 60 + Number(m[2]) : Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

// "Artist - Title", split at the first " - ". A name with no artist part (or one that's only dashes) keeps it all as the title.
export function splitArtist(name) {
  const at = name.indexOf(' - ');
  if (at < 0) return { artist: '', title: name };
  const artist = name.slice(0, at).trim();
  const title = name.slice(at + 3).trim();
  if (!/[\p{L}\p{N}]/u.test(artist)) return { artist: '', title: title.replace(/^[-–—\s]+/, '') || name };
  if (!/[\p{L}\p{N}]/u.test(title)) return { artist: '', title: name };
  return { artist, title };
}

// One on-air line, after its "- [x] ": "Title · 4:11 · 🎹 mine %%id%%". The id never leaves.
export function songOf(rest) {
  const line = String(rest || '').replace(/%%[\s\S]*?%%/g, ' ').trim();
  const m = /^(.*\S)\s+·\s+(\d{1,3}:[0-5]\d(?::[0-5]\d)?)(?:\s+·\s+([^·]*?))?\s*$/u.exec(line);
  const name = tidy(m ? m[1] : line, 300);
  if (!name) return null;
  const length = m ? m[2] : '';
  const label = tidy(m ? m[3] : '', 60).replace(/\uFE0F/g, '').toLowerCase();
  if (MINE.has(label)) return { title: name.slice(0, 200), artist: MUSE, length, madeBy: 'muse' };
  const { artist, title } = splitArtist(name);
  return { title: title.slice(0, 200), artist: artist.slice(0, 120), length, madeBy: 'other' };
}

// The note's "## 🟢 On air (…)" section, ticked songs only, in the note's order. null when the note has no such section.
export function onAir(text) {
  const lines = String(text || '').split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+(?:\S+\s+)?on air\b/i.test(l.trim()));
  if (start < 0) return null;
  const songs = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    const m = /^\s*[-*+]\s+\[[xX]\]\s+(.*)$/.exec(line);
    if (!m) continue;
    const song = songOf(m[1]);
    if (song) songs.push(song);
    if (songs.length >= MAX_SONGS) break;
  }
  return songs;
}

// What the page gets: { updated, count, seconds, songs: [{ title, artist, length, madeBy }] }.
export function listOf(text, updated) {
  const songs = onAir(text);
  if (!songs) return null;
  const when = typeof updated === 'string' && Number.isFinite(Date.parse(updated)) ? new Date(updated).toISOString() : null;
  return { updated: when, count: songs.length, seconds: songs.reduce((t, s) => t + secondsOf(s.length), 0), songs };
}

const QUERY = `query($owner: String!, $name: String!, $file: String!, $branch: String!, $path: String!) {
  repository(owner: $owner, name: $name) {
    note: object(expression: $file) { ... on Blob { text } }
    last: object(expression: $branch) { ... on Commit { history(first: 1, path: $path) { nodes { committedDate } } } }
  }
}`;

class Trouble extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

async function readList(env, signal) {
  const where = place(env);
  if (!where) throw new Trouble(503, 'setup');
  const r = await fetch(`${env.FEED_GITHUB_API || 'https://api.github.com'}/graphql`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.FEED_GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'user-agent': UA,
    },
    body: JSON.stringify({ query: QUERY, variables: { owner: where.owner, name: where.repo, file: `${BRANCH}:${SONGS_PATH}`, branch: BRANCH, path: SONGS_PATH } }),
    signal,
  });
  if (r.status === 401 || r.status === 403) throw new Trouble(503, 'vault_key');
  if (!r.ok) throw new Trouble(502, 'github');
  const j = parseJSON(await r.text()) || {};
  const repo = j.data && j.data.repository;
  if (!repo) throw new Trouble(503, 'vault_key');
  const text = repo.note && typeof repo.note.text === 'string' ? repo.note.text : null;
  const nodes = repo.last && repo.last.history && Array.isArray(repo.last.history.nodes) ? repo.last.history.nodes : [];
  const list = text ? listOf(text, nodes[0] && nodes[0].committedDate) : null;
  if (!list) throw new Trouble(503, 'no_list');
  return list;
}

// Browsers may keep it a minute; only an answer with the real list is ever kept anywhere.
const ok = (text, head) => new Response(head ? null : text, {
  status: 200,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' },
});
const kept = (text, seconds) => new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${seconds}` } });

// opts.cache stands in for Cloudflare's cache in tests (null: none); opts.later is waitUntil.
export async function radioSongs(request, rawEnv = {}, opts = {}) {
  const head = request.method === 'HEAD';
  if (request.method !== 'GET' && !head) return json({ error: 'method' }, 405, { allow: 'GET, HEAD' });
  const env = {};
  for (const [k, v] of Object.entries(rawEnv || {})) env[k] = typeof v === 'string' ? v.trim() : v;
  const box = opts.cache !== undefined ? opts.cache : typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const look = async (key) => {
    if (!box) return null;
    try { const hit = await box.match(key); return hit ? await hit.text() : null; } catch { return null; }
  };
  const save = async (pairs) => {
    if (!box) return;
    const work = Promise.all(pairs.map(([key, text, seconds]) => box.put(key, kept(text, seconds)))).catch(() => {});
    if (typeof opts.later === 'function') { try { return void opts.later(work); } catch { /* the host wouldn't take it */ } }
    await work;
  };
  const fresh = await look(KEYS.fresh);
  if (fresh) return ok(fresh, head);
  if (!env.FEED_GITHUB_TOKEN) return json({ error: 'setup' }, 503);
  // (GitHub failed less than a minute ago: don't ask it again yet)
  let trouble = parseJSON(await look(KEYS.miss));
  let text = null;
  if (!trouble) {
    try {
      text = JSON.stringify(await readList(env, AbortSignal.timeout(8000)));
    } catch (e) {
      trouble = e instanceof Trouble ? { status: e.status, error: e.code } : { status: 502, error: 'github' };
      await save([[KEYS.miss, JSON.stringify(trouble), PAUSE]]);
    }
  }
  if (trouble) {
    const last = await look(KEYS.last);
    if (last) return ok(last, head);
    return json({ error: String(trouble.error || 'github') }, [502, 503].includes(trouble.status) ? trouble.status : 502);
  }
  await save([[KEYS.fresh, text, FRESH], [KEYS.last, text, KEEP]]);
  return ok(text, head);
}
