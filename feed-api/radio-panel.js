// 📻 Hub › Radio: Muse Radio's songs, signed in (Moo, Dec 20, 2026: "make it easy to add songs to the Muse Radio
// playlist and delete them, a nice easy UI", from his phone or his work computer, so it lives on Muse Feed).
//
// - GET radio: the songs on air and off air, and his recent requests, in one GitHub read. The list is muse-pro's own
//   snapshot (radio.json next to the feed, written by the radio's 2-minute song-list task). Until that file exists it
//   falls back to the song-list note on main (Lists/Muse Radio songs.md) and says the list may be old.
// - POST radio/add { link } or { file: { name, size, parts, sha256, mine, wants } }: one request file in the vault,
//   radio/requests/<id>.json. A link is only written down. muse-pro decides what it is and never rips a YouTube,
//   YouTube Music or Spotify link: those go on the Wanted list until he adds the mp3.
// - POST radio/part { id, n, data }: one piece of an mp3 (4 MB at most), saved as radio/uploads/<id>-<n>.part. The
//   last piece makes the request "queued", so muse-pro only ever sees a whole file.
// - POST radio/remove { song } and radio/restore { song }: take a song off air (to the bench; nothing is deleted) or
//   bring one back. The song must be on the list as it is now, and its title comes from that list, never the page.
// - Nothing here touches the radio. muse-pro reads the requests, does them, and writes each one's state back
//   (queued → working → done, failed or wanted, with one line why). The contract is in docs/radio-panel.md.
import { clean, json, parseJSON } from './lib.js';
import { songOf, splitArtist } from './radio.js';

export const SNAPSHOT = 'radio.json'; // next to the feed (Notes/Muse Feed)
export const REQUESTS = 'radio/requests';
export const UPLOADS = 'radio/uploads';
export const NOTE_PATH = 'Lists/Muse Radio songs.md'; // the fallback, from the top of the repo
export const PART = 4 * 1024 * 1024; // bytes in one piece of an mp3
export const MAX_FILE = 30 * 1024 * 1024; // the biggest mp3 the panel takes (about 20 minutes at 192 kbps)
export const MIN_FILE = 32 * 1024;
export const LIMITS = { addsPerDay: 40, changesPerDay: 150, bytesPerDay: 300 * 1024 * 1024, perTenMinutes: 40 };
export const STATES = ['uploading', 'queued', 'working', 'done', 'failed', 'wanted', 'cancelled'];
export const OPEN = new Set(['uploading', 'queued', 'working']);
export const MADE = ['mine', 'suno', 'dropped', 'other'];
const KINDS = ['add', 'remove', 'restore'];
const ID = /^\d{8}-\d{6}-[0-9a-f]{6}$/;
const SONG_ID = /^[0-9a-f]{8}$/;
const LENGTH = /^\d{1,3}:[0-5]\d(?::[0-5]\d)?$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DAY = 86400e3;
const FROM = 'muselabs.app/feed';
const KEEP_DAYS = 7; // requests the panel shows (muse-pro tidies older ones away)

const tidy = (v, max) => clean(String(v ?? ''), 2000).replace(/[\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const isoOr = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : '');

export function requestId(now) {
  const d = new Date(now).toISOString(); // 20261230-210512-ab12cd (no colons: the vault is on Windows too)
  const rand = [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 19).replace(/:/g, '')}-${rand}`;
}

// ---------- links ----------
// The first https link in what he pasted (a share sheet often adds words: "Check out this song: https://…").
export function linkOf(v) {
  const text = clean(typeof v === 'string' ? v : '', 2000);
  const m = /https:\/\/[^\s<>"'`]{4,1000}/i.exec(text);
  if (!m) return '';
  let u;
  try { u = new URL(m[0].replace(/[),.;!?]+$/, '')); } catch { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
  const host = u.hostname.toLowerCase();
  // A name, not an address: no IPs and nothing that only means something on a home network.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /^\d+(\.\d+)+$/.test(host) || /(^|\.)(local|localhost|internal|lan|home|arpa)$/.test(host)) return '';
  const out = u.toString();
  return out.length <= 1000 ? out : '';
}

// Where a link is from, in his words, so the row has a name before muse-pro has looked at it.
export function sourceOf(link) {
  let host = '';
  try { host = new URL(link).hostname.toLowerCase().replace(/^www\./, ''); } catch { return 'a link'; }
  if (host === 'music.youtube.com') return 'YouTube Music';
  if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) return 'YouTube';
  if (host === 'open.spotify.com' || host === 'spotify.link' || host.endsWith('.spotify.com')) return 'Spotify';
  if (host === 'soundcloud.com' || host.endsWith('.soundcloud.com') || host === 'on.soundcloud.com') return 'SoundCloud';
  if (host === 'suno.com' || host.endsWith('.suno.com') || host === 'suno.ai' || host.endsWith('.suno.ai')) return 'Suno';
  if (host === 'music.apple.com') return 'Apple Music';
  if (host.endsWith('bandcamp.com')) return 'Bandcamp';
  try { if (/\.mp3$/i.test(new URL(link).pathname)) return 'an mp3 link'; } catch { /* above */ }
  return host;
}

// A file name that is safe in the songs folder on Windows: no path, no reserved characters, ends in .mp3.
export function fileName(v) {
  let s = tidy(v, 200).replace(/\.mp3$/i, '').replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = `${s} song`;
  s = s.slice(0, 120).trim();
  return /[\p{L}\p{N}]/u.test(s) ? `${s}.mp3` : '';
}

// The first bytes of an mp3: an ID3 tag, or an MPEG audio frame.
export function looksMp3(b64) {
  let head;
  try { head = Uint8Array.from(atob(String(b64).slice(0, 16)), (c) => c.charCodeAt(0)); } catch { return false; }
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) return true; // "ID3"
  return head[0] === 0xff && (head[1] & 0xe0) === 0xe0 && (head[1] & 0x18) !== 0x08 && (head[1] & 0x06) !== 0x00;
}
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const b64Bytes = (s) => (s.length / 4) * 3 - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);

// ---------- the list ----------
function songIn(s) {
  if (!s || typeof s !== 'object' || !SONG_ID.test(String(s.id || ''))) return null;
  const made = MADE.includes(s.made) ? s.made : 'other';
  const name = tidy(s.title, 300);
  if (!name) return null;
  const split = made === 'mine' || made === 'suno' ? { artist: '', title: name } : splitArtist(name);
  return {
    id: s.id,
    title: tidy(split.title, 200),
    artist: made === 'mine' || made === 'suno' ? 'Muse Labs' : tidy(s.artist || split.artist, 120),
    length: LENGTH.test(String(s.length || '')) ? s.length : '',
    made,
    ...(s.why === 'removed' || s.why === 'benched' || s.why === 'mine' ? { why: s.why } : {}),
  };
}

// muse-pro's snapshot: { at, on_air: [...], off_air: [...] }.
export function fromSnapshot(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.on_air)) return null;
  const on = v.on_air.map(songIn).filter(Boolean).slice(0, 2000);
  const off = (Array.isArray(v.off_air) ? v.off_air : []).map(songIn).filter(Boolean).slice(0, 3000);
  return { live: true, as_of: isoOr(v.at), on, off };
}

// The fallback: the song-list note's rows, with their hidden ids. On air is the "🟢 On air" section; every other
// ticked or unticked row is off air, with why from its section.
const LABELS = { '🎹 mine': 'mine', '🤖 suno (mine)': 'suno', '📁 dropped in': 'dropped' };
export function fromNote(text, committed) {
  const lines = String(text || '').split(/\r?\n/);
  if (!lines.some((l) => /^##\s+(?:\S+\s+)?on air\b/i.test(l.trim()))) return null;
  const on = []; const off = [];
  let section = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (/^##\s/.test(line)) { section = /on air\b/i.test(line) && !/off air/i.test(line) ? 'on' : /took these off/i.test(line) ? 'removed' : /mine, off air/i.test(line) ? 'mine' : 'benched'; continue; }
    const m = /^(?:>\s*)?[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (!m || !section) continue;
    const id = /%%([0-9a-f]{8})%%/.exec(m[2]);
    const song = songOf(m[2]);
    if (!id || !song) continue;
    const bits = m[2].replace(/%%[^%]*%%/g, ' ').trim().split(/\s+·\s+/); // title · length · label
    const label = bits.length >= 3 ? bits[bits.length - 1] : '';
    const made = LABELS[label.replace(/\uFE0F/g, '').trim().toLowerCase()] || (song.madeBy === 'muse' ? 'mine' : 'other');
    const row = { id: id[1], title: song.artist && song.madeBy !== 'muse' ? `${song.artist} - ${song.title}` : song.title, length: song.length, made };
    if (section === 'on' && m[1] !== ' ') on.push(songIn(row));
    else off.push(songIn({ ...row, why: section === 'on' ? 'removed' : section }));
  }
  return { live: false, as_of: isoOr(committed), on: on.filter(Boolean), off: off.filter(Boolean) };
}

// ---------- requests ----------
export function requestIn(r) {
  if (!r || typeof r !== 'object' || !ID.test(String(r.id || '')) || !KINDS.includes(r.kind)) return null;
  const out = {
    id: r.id,
    at: isoOr(r.at),
    kind: r.kind,
    state: STATES.includes(r.state) ? r.state : 'queued',
    title: tidy(r.title, 200),
    note: tidy(r.note, 300),
    updated: isoOr(r.updated),
  };
  const link = linkOf(r.link);
  if (link) { out.link = link; out.source = sourceOf(link); }
  if (SONG_ID.test(String(r.song || ''))) out.song = r.song;
  if (r.file && typeof r.file === 'object') {
    out.file = { size: Math.max(0, Math.floor(Number(r.file.size) || 0)), parts: Math.max(0, Math.floor(Number(r.file.parts) || 0)), mine: r.file.mine === true };
    if (ID.test(String(r.file.wants || ''))) out.file.wants = r.file.wants;
  }
  return out;
}

const QUERY = `query($owner: String!, $name: String!, $snap: String!, $note: String!, $reqs: String!, $branch: String!, $path: String!) {
  repository(owner: $owner, name: $name) {
    snap: object(expression: $snap) { ... on Blob { text } }
    note: object(expression: $note) { ... on Blob { text } }
    reqs: object(expression: $reqs) { ... on Tree { entries { name type object { ... on Blob { text } } } } }
    last: object(expression: $branch) { ... on Commit { history(first: 1, path: $path) { nodes { committedDate } } } }
  }
}`;

export function makeRadioRoutes(h) {
  const { HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, branch, getFile, putFile, readBody } = h;

  async function read(ctx) {
    const where = place(ctx.env);
    if (!where) throw new HttpError(503, 'setup', 'the feed’s data home is not set');
    const at = (p) => `${branch}:${[...where.dir, p].join('/')}`;
    const r = await fetch(`${apiBase(ctx.env)}/graphql`, {
      method: 'POST',
      headers: ghHeaders(ctx.env.FEED_GITHUB_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({ query: QUERY, variables: { owner: where.owner, name: where.repo, snap: at(SNAPSHOT), note: `${branch}:${NOTE_PATH}`, reqs: at(REQUESTS), branch, path: NOTE_PATH } }),
    });
    if (!r.ok) throw vaultTrouble(r.status, 'radio');
    const j = parseJSON(await r.text()) || {};
    const repo = j.data && j.data.repository;
    if (!repo) throw new HttpError(503, 'vault_key', 'the vault key can’t see the feed’s repo');
    const snap = repo.snap && typeof repo.snap.text === 'string' ? fromSnapshot(parseJSON(repo.snap.text)) : null;
    const nodes = repo.last && repo.last.history && Array.isArray(repo.last.history.nodes) ? repo.last.history.nodes : [];
    const list = snap || (repo.note && typeof repo.note.text === 'string' ? fromNote(repo.note.text, nodes[0] && nodes[0].committedDate) : null);
    const entries = repo.reqs && Array.isArray(repo.reqs.entries) ? repo.reqs.entries : [];
    const requests = entries
      .filter((e) => e && e.type === 'blob' && /\.json$/.test(e.name))
      .map((e) => requestIn(parseJSON(e.object && e.object.text)))
      .filter(Boolean)
      .sort((a, b) => b.id.localeCompare(a.id));
    return { list, requests };
  }

  // Counted from the requests already in the vault, like the feed's send limit: nothing extra to keep or reset.
  function overLimit(requests, now, { add = false, bytes = 0 } = {}) {
    const recent = requests.filter((r) => { const t = Date.parse(r.at); return t > now - DAY && t <= now + 60e3; });
    if (recent.filter((r) => Date.parse(r.at) > now - 600e3).length >= LIMITS.perTenMinutes) return true;
    if (add && recent.filter((r) => r.kind === 'add').length >= LIMITS.addsPerDay) return true;
    if (!add && recent.filter((r) => r.kind !== 'add').length >= LIMITS.changesPerDay) return true;
    return bytes > 0 && recent.reduce((t, r) => t + (r.file ? r.file.size : 0), 0) + bytes > LIMITS.bytesPerDay;
  }
  const tooMany = () => json({ error: 'too_many' }, 429, { 'retry-after': '600' });
  const save = (ctx, req, message, sha) => putFile(ctx.env, `${REQUESTS}/${req.id}.json`, `${JSON.stringify(req, null, 2)}\n`, message, sha);

  async function getRadio(ctx) {
    await needUser(ctx);
    const { list, requests } = await read(ctx);
    const keep = ctx.now - KEEP_DAYS * DAY;
    const out = {
      radio: list ? {
        live: list.live,
        as_of: list.as_of,
        count: list.on.length,
        on: list.on,
        off: list.off,
        requests: requests.filter((r) => OPEN.has(r.state) || r.state === 'wanted' || Date.parse(r.updated || r.at) > keep).slice(0, 80),
        limits: { part: PART, file: MAX_FILE },
      } : null,
    };
    const etag = `W/"${await digest(JSON.stringify(out))}"`;
    if (ctx.request.headers.get('if-none-match') === etag) return json(null, 304, { etag });
    return json(out, 200, { etag });
  }

  async function add(ctx) {
    await needUser(ctx);
    const b = await readBody(ctx.request, 6000);
    const { requests } = await read(ctx);
    const now = new Date(ctx.now).toISOString();
    let req;
    if (b.link != null) {
      const link = linkOf(b.link);
      if (!link) throw new HttpError(400, 'bad_link', 'that isn’t an https link');
      const open = requests.find((r) => r.kind === 'add' && r.link === link && (OPEN.has(r.state) || r.state === 'wanted'));
      if (open) return json({ request: open, already: true });
      if (overLimit(requests, ctx.now, { add: true })) return tooMany();
      req = { id: requestId(ctx.now), at: now, kind: 'add', from: FROM, state: 'queued', link, title: '', note: '', updated: '' };
    } else if (b.file && typeof b.file === 'object') {
      const f = b.file;
      const name = fileName(f.name);
      const size = Math.floor(Number(f.size));
      if (!name) throw new HttpError(400, 'bad_name', 'give the song a name');
      if (!Number.isFinite(size) || size < MIN_FILE) throw new HttpError(400, 'too_small', 'that file is too small to be a song');
      if (size > MAX_FILE) throw new HttpError(413, 'too_big', 'that mp3 is over 30 MB');
      const parts = Math.ceil(size / PART);
      if (Number(f.parts) !== parts || !SHA256.test(String(f.sha256 || ''))) throw new HttpError(400, 'bad_file');
      if (overLimit(requests, ctx.now, { add: true, bytes: size })) return tooMany();
      const wants = ID.test(String(f.wants || '')) && requests.some((r) => r.id === f.wants && r.state === 'wanted') ? f.wants : '';
      req = { id: requestId(ctx.now), at: now, kind: 'add', from: FROM, state: 'uploading', title: name.replace(/\.mp3$/i, ''), file: { name, size, parts, sha256: f.sha256, mine: f.mine === true, ...(wants ? { wants } : {}) }, note: '', updated: '' };
    } else throw new HttpError(400, 'empty', 'paste a link or pick an mp3');
    await save(ctx, req, req.link ? 'radio: Moo pasted a song link on Muse Feed' : 'radio: Moo is adding an mp3 on Muse Feed');
    return json({ request: requestIn(req) });
  }

  async function part(ctx) {
    await needUser(ctx);
    const b = await readBody(ctx.request, Math.ceil(PART / 3) * 4 + 2000);
    const id = typeof b.id === 'string' && ID.test(b.id) ? b.id : '';
    const n = Number(b.n);
    const data = typeof b.data === 'string' ? b.data.replace(/\s+/g, '') : '';
    if (!id || !Number.isInteger(n) || n < 1) throw new HttpError(400, 'bad_part');
    if (!data || data.length % 4 !== 0 || !B64.test(data)) throw new HttpError(400, 'bad_part');
    const path = `${REQUESTS}/${id}.json`;
    const cur = await getFile(ctx.env, path);
    const req = parseJSON(cur && cur.text);
    if (!req || req.kind !== 'add' || !req.file || typeof req.file !== 'object') throw new HttpError(404, 'not_found');
    if (req.state !== 'uploading') return json({ ok: true, n, request: requestIn(req), already: true });
    const { size, parts } = req.file;
    if (n > parts) throw new HttpError(400, 'bad_part');
    const expect = n < parts ? PART : size - PART * (parts - 1);
    if (b64Bytes(data) !== expect) throw new HttpError(400, 'bad_part', `piece ${n} should be ${expect} bytes`);
    if (n === 1 && !looksMp3(data)) throw new HttpError(415, 'not_mp3', 'that file isn’t an mp3');
    try {
      await putFile(ctx.env, `${UPLOADS}/${id}-${n}.part`, data, `radio: piece ${n} of ${parts} of a song from Moo`, null, { base64: true });
    } catch (e) {
      // A piece sent twice (an answer lost on the way back): the first copy is already there.
      if (!(e instanceof HttpError && e.code === 'conflict')) throw e;
    }
    if (n < parts) return json({ ok: true, n });
    const ready = { ...req, state: 'queued', updated: new Date(ctx.now).toISOString() };
    await save(ctx, ready, 'radio: a song from Moo is uploaded', cur.sha);
    return json({ ok: true, n, request: requestIn(ready) });
  }

  async function change(ctx, kind) {
    await needUser(ctx);
    const b = await readBody(ctx.request, 2000);
    const songId = typeof b.song === 'string' && SONG_ID.test(b.song) ? b.song : '';
    if (!songId) throw new HttpError(400, 'bad_song');
    const { list, requests } = await read(ctx);
    if (!list) throw new HttpError(503, 'no_list', 'the song list can’t be read right now');
    const song = (kind === 'remove' ? list.on : list.off).find((s) => s.id === songId);
    if (!song) throw new HttpError(404, kind === 'remove' ? 'not_on_air' : 'not_off_air');
    const open = requests.find((r) => r.kind === kind && r.song === songId && OPEN.has(r.state));
    if (open) return json({ request: open, already: true });
    if (overLimit(requests, ctx.now)) return tooMany();
    const title = song.made === 'mine' || song.made === 'suno' || !song.artist ? song.title : `${song.artist} - ${song.title}`;
    const req = { id: requestId(ctx.now), at: new Date(ctx.now).toISOString(), kind, from: FROM, state: 'queued', song: songId, title, note: '', updated: '' };
    await save(ctx, req, kind === 'remove' ? 'radio: Moo took a song off air on Muse Feed' : 'radio: Moo brought a song back on Muse Feed');
    return json({ request: requestIn(req) });
  }

  return {
    'GET radio': getRadio,
    'POST radio/add': add,
    'POST radio/part': part,
    'POST radio/remove': (ctx) => change(ctx, 'remove'),
    'POST radio/restore': (ctx) => change(ctx, 'restore'),
  };
}
