// 📮 Poster on muselabs.app/feed (Moo, Dec 19, 2026: "is there a nice ui to see muse poster's posts easily yet?").
//
// - What it shows: Muse Poster's own queue and log, per account: what goes out in the next seven days,
//   what is held, and what already landed with the real link for each platform. One screen, counted from
//   the data itself, so a thin account is obvious at a glance.
// - Where it comes from: the very files the Poster runs on, Notes/Poster/queue.json and
//   Notes/Poster/posted.jsonl in the vault, read when the tab opens (GET poster, with an ETag): the log
//   through GraphQL, the queue raw, because it outgrows the 512,000 bytes GraphQL hands back (readWhole in
//   index.js). Nothing is copied into this repo and nothing is written back: if the queue moves, this
//   page moves, because it reads the queue itself.
// - Only known fields pass, every link is https, every list is capped. The page draws every word as text.
import { clean, digest, json, parseJSON } from './lib.js';

export const QUEUE_PATH = 'Notes/Poster/queue.json';
export const POSTED_PATH = 'Notes/Poster/posted.jsonl';

// The accounts the board always shows, in this order, even when one has nothing queued: an account
// with an empty queue is a fact the board exists to show, not a row to skip. Any other page the
// queue names is added after these, in the order it first appears.
const ROSTER = [
  ['8bitbestiary', '@8bitbestiary'],
  ['zodiacderby', '@zodiacderby'],
  ['8bitaquarium', '@8bitaquarium'],
  ['poopstorical', '@poopstorical'],
  ['tinyhideoutz', '@tinyhideoutz'],
  ['musepenguin', '@muse.penguin'],
  ['muselabsstudio', '@muselabsstudio'],
  ['jasonwmuse', '@jasonwmuse'],
];
const PLATFORMS = ['instagram', 'facebook', 'youtube', 'tiktok'];

const s = (v, max = 400) => clean(typeof v === 'number' ? String(v) : v, max);
const https = (v) => (typeof v === 'string' && /^https:\/\/[^\s<>"']{1,2000}$/i.test(v.trim()) ? v.trim() : '');
const list = (v, fn, max = 40) => (Array.isArray(v) ? v.map(fn).filter((x) => x !== '' && x != null).slice(0, max) : []);
const stamp = (v) => { const t = s(v, 40); return t && Date.parse(t) ? t : ''; };
const idOf = (v) => (typeof v === 'string' && /^[A-Za-z0-9._~-]{1,120}$/.test(v) ? v : '');
const pageOf = (v) => { const t = s(v, 40).toLowerCase(); return /^[a-z0-9][a-z0-9._-]*$/.test(t) ? t : ''; };
const platformOf = (v) => { const t = s(v, 20).toLowerCase(); return PLATFORMS.includes(t) ? t : ''; };
// What a post is called on the board: the first line of its caption, the way the queue itself leads.
const titleOf = (caption) => s(String(caption || '').split('\n').map((l) => l.trim()).find((l) => l) || '', 200);

function queueItemOf(p, titles) {
  if (!p || typeof p !== 'object') return null;
  const id = idOf(p.id); const page = pageOf(p.page); const platform = platformOf(p.platform);
  const at = stamp(p.at);
  if (!id || !page || !platform || !at) return null;
  const title = titleOf(p.caption);
  if (p.card && title && !titles.has(p.card)) titles.set(p.card, title);
  // What already went out is the log's story, not the queue's: a queue row the Poster marked posted
  // (or that carries its live link) never shows as upcoming.
  if (s(p.status, 20).toLowerCase() === 'posted' || https(p.url)) return null;
  return {
    id,
    card: idOf(p.card) || id,
    page,
    platform,
    at,
    // The queue's own word: "held" is held; anything else unposted is queued (the Poster treats a
    // missing status as queued, and so does this board).
    status: s(p.status, 20).toLowerCase() === 'held' ? 'held' : 'queued',
    title,
    // The Poster only sends what Moo OK'd; a queued row with no OK on it says so on the board.
    ok: Boolean(p.ok && typeof p.ok === 'object' && s(p.ok.by, 60)),
  };
}

function postedOf(text, titles) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const e = parseJSON(line);
    if (!e || typeof e !== 'object') continue;
    const id = idOf(e.id); const page = pageOf(e.page); const platform = platformOf(e.platform);
    const url = https(e.url); const postedAt = stamp(e.postedAt);
    if (!id || !page || !platform || !url || !postedAt) continue;
    const card = idOf(e.card) || id;
    out.push({ id, card, page, platform, url, postedAt, title: titles.get(card) || '' });
  }
  return out.sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt)).slice(0, 300);
}

// The queue file and the log, cut down to what the board draws. Null when neither source is there,
// so the page can say the vault didn't answer instead of drawing an empty board that looks true.
export function posterOf(queue, postedText) {
  const items = queue && typeof queue === 'object' && Array.isArray(queue.items) ? queue.items : null;
  if (items === null && typeof postedText !== 'string') return null;
  const titles = new Map();
  // Put in time order before it's capped: past the cap, the furthest-off posts go, never one due this week.
  const upcoming = list(items || [], (p) => queueItemOf(p, titles), Infinity)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, 1000);
  const landed = postedOf(postedText, titles);
  const seen = new Set(ROSTER.map(([page]) => page));
  const accounts = ROSTER.map(([page, handle]) => ({ page, handle }));
  for (const r of [...upcoming, ...landed]) {
    if (!seen.has(r.page)) { seen.add(r.page); accounts.push({ page: r.page, handle: `@${r.page}` }); }
  }
  return { accounts, queue: upcoming, posted: landed };
}

const LOG_QUERY = `query($owner: String!, $name: String!, $posted: String!) {
  repository(owner: $owner, name: $name) {
    posted: object(expression: $posted) { ... on Blob { text } }
  }
}`;

export function makePosterRoutes(h) {
  const { HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, readWhole, branch } = h;

  // Both files at once, wherever the feed's data home is: the Poster's files sit in that repo's Poster
  // notes, a repo path of their own, not inside the feed's folder.
  async function getPoster(ctx) {
    await needUser(ctx);
    const where = place(ctx.env);
    if (!where) throw new HttpError(503, 'setup', 'the feed’s data home is not set');
    const [r, queueText] = await Promise.all([
      fetch(`${apiBase(ctx.env)}/graphql`, {
        method: 'POST',
        headers: ghHeaders(ctx.env.FEED_GITHUB_TOKEN, { 'content-type': 'application/json' }),
        body: JSON.stringify({ query: LOG_QUERY, variables: { owner: where.owner, name: where.repo, posted: `${branch}:${POSTED_PATH}` } }),
      }),
      readWhole(ctx.env, QUEUE_PATH, 'poster'),
    ]);
    if (!r.ok) throw vaultTrouble(r.status, 'poster');
    const j = parseJSON(await r.text()) || {};
    const repo = j.data && j.data.repository;
    if (!repo) throw new HttpError(503, 'vault_key', 'the vault key can’t see the feed’s repo');
    const queue = parseJSON(queueText);
    // A queue that's there but doesn't read is trouble, not an empty week: the page keeps its last board, or says
    // it can't load the queue, instead of drawing "nothing queued" for every account.
    if (queueText !== null && !Array.isArray(queue?.items)) throw new HttpError(502, 'bad_queue', 'queue.json must contain an items array');
    const postedText = repo.posted && typeof repo.posted.text === 'string' ? repo.posted.text : null;
    const out = { poster: posterOf(queue, postedText) };
    const etag = `W/"${await digest(JSON.stringify(out))}"`;
    if (ctx.request.headers.get('if-none-match') === etag) return json(null, 304, { etag });
    return json(out, 200, { etag });
  }

  return { 'GET poster': getPoster };
}
