// 📣 Social on muselabs.app/feed (Moo, Dec 9: "I want everything consolidated on a site I can use anywhere").
//
// The Social tab is the claude.ai Social Hub, carried over: every post waiting on his OK, the week's batch, replies
// drafted in his voice, and what's posted.
// - What it shows: social.json in the vault (Notes/Muse Feed/social.json), Muse OS's mirror of the Social Hub's
//   database, written by scripts/social_sync.py after every Social Hub write. It's read only when the tab opens
//   (GET social, with an ETag), so the feed's own call stays small.
// - Its pictures and videos: copied into the vault's social/media/ folder (private), handed out here only to the
//   signed-in Moo (GET media). Videos answer byte ranges, so a phone can play and seek them. Public ones (jsDelivr)
//   stay as their https links.
// - His taps are reply files like everything else on the site (POST send, items "social:*"); index.js pings them
//   the Social Hub way (Notes/Dispatch.md › Taps from muselabs.app › 📣 Social).
// - Only known fields pass, every link is https, every media path is one of ours. The page draws every word as text.
import { clean, digest, json, parseJSON } from './lib.js';

export const MEDIA_PATH = /^social\/media\/[A-Za-z0-9][A-Za-z0-9._-]{0,159}\.(jpe?g|png|webp|gif|mp4|m4v|mov)$/;
const MEDIA_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime' };
const LIMITS = { posts: 400, replies: 300, sent: 100 };

const s = (v, max = 400) => clean(typeof v === 'number' ? String(v) : v, max);
const https = (v) => (typeof v === 'string' && /^https:\/\/[^\s<>"']{1,2000}$/i.test(v.trim()) ? v.trim() : '');
// A picture or video: one of ours from the vault, or a public https file.
const media = (v) => (typeof v === 'string' && MEDIA_PATH.test(v) ? v : https(v));
const list = (v, fn, max = 40) => (Array.isArray(v) ? v.map(fn).filter((x) => x !== '' && x != null).slice(0, max) : []);
const when = (v) => s(v, 40);

const PLATFORMS = ['instagram', 'reddit', 'threads', 'x', 'bluesky', 'tiktok', 'shorts', 'facebook', 'youtube'];
const FORMATS = ['reel', 'video', 'carousel', 'text', 'reddit', 'image'];
const STATUSES = ['needs_ok', 'approved', 'scheduled', 'posted', 'skipped', 'dropped', 'draft', 'changes'];

function postOf(p) {
  const account = String(p?.account || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const individual = ['muselabsstudio','jasonwmuse','musejason'].includes(account);
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !/^[A-Za-z0-9._~-]{1,120}$/.test(p.id)) return null;
  const out = {
    id: p.id,
    platform: PLATFORMS.includes(p.platform) ? p.platform : s(p.platform, 30).toLowerCase(),
    format: FORMATS.includes(p.format) ? p.format : '',
    status: STATUSES.includes(p.status) ? p.status : 'needs_ok',
    title: s(p.title, 200),
    caption: s(p.caption, 6000),
    tags: s(p.tags, 600),
    topic: s(p.topic, 80),
    account: s(p.account, 80),
    avatar: s(p.avatar, 8),
    by: s(p.by, 60),
    project: s(p.project, 60),
    projectName: s(p.projectName, 80),
    date: /^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? p.date : '',
    time: s(p.time, 20),
    whenNote: s(p.whenNote, 80),
    order: typeof p.order === 'number' && Number.isFinite(p.order) ? p.order : 999,
    batch: individual ? '' : s(p.batch, 80),
    batchTitle: s(p.batchTitle, 120),
    batchNote: s(p.batchNote, 400),
    group: individual ? '' : s(p.group, 80),
    groupTitle: s(p.groupTitle, 160),
    skip: p.skip === true,
    parked: Boolean(p.parked),
    length: s(p.length, 20),
    audio: s(p.audio, 120),
    note: s(p.note, 1200),
    skipNote: s(p.skipNote, 400),
    notes: list(p.notes, (x) => s(x, 800), 20),
    results: s(p.results, 300),
    okAt: when(p.okAt),
    scheduledAt: when(p.scheduledAt),
    postedAt: when(p.postedAt),
    editedAt: when(p.editedAt),
    updatedAt: when(p.updatedAt),
    postedUrl: https(p.postedUrl),
    chat: https(p.chat),
    poster: media(p.poster),
    video: media(p.video),
    image: media(p.image),
    slides: list(p.slides, media, 20),
    images: list(p.images, media, 20),
    imagesNote: s(p.imagesNote, 300),
    alsoOn: list(p.alsoOn, (x) => s(x, 40), 6),
    alt: typeof p.alt === 'string' ? s(p.alt, 1500) : list(p.alt, (x) => s(x, 1500), 20),
    location: s(p.location, 120),
    sub: /^[A-Za-z0-9_]{1,40}$/.test(p.sub || '') ? p.sub : '',
    flair: s(p.flair, 80),
    redditTitle: s(p.redditTitle, 300),
    redditBody: s(p.redditBody, 12000),
    rulesUrl: https(p.rulesUrl),
    modSubject: s(p.modSubject, 200),
    modMessage: s(p.modMessage, 3000),
    tiktok: p.tiktok && typeof p.tiktok === 'object' ? { caption: s(p.tiktok.caption, 2200), tags: s(p.tiktok.tags, 400), note: s(p.tiktok.note, 400) } : null,
    shorts: p.shorts && typeof p.shorts === 'object' ? { title: s(p.shorts.title, 120), description: s(p.shorts.description, 3000), tags: s(p.shorts.tags, 500), playlist: s(p.shorts.playlist, 120) } : null,
    conversation: list(p.conversation, (m) => (m && typeof m === 'object' ? { who: m.who === 'claude' ? 'claude' : 'you', at: s(m.at, 40), ts: when(m.ts), text: s(m.text, 3000), pictures: list(m.pictures, (x) => media(typeof x === 'string' ? x : x && x.src), 8) } : null), 40),
    missing: list(p.missing, (x) => s(x, 60), 20), // media the mirror couldn't copy (the claude.ai page still has them)
  };
  // Leave out what's empty, so the page's copy stays small.
  for (const [k, v] of Object.entries(out)) if (v === '' || v === null || v === false || (Array.isArray(v) && !v.length)) delete out[k];
  return out;
}

function replyOf(r) {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !/^[A-Za-z0-9._~-]{1,120}$/.test(r.id)) return null;
  const out = {
    id: r.id,
    post: s(r.post, 120),
    platform: s(r.platform, 30).toLowerCase(),
    account: s(r.account, 80),
    from: s(r.from, 80),
    kind: s(r.kind, 30),
    comment: s(r.comment, 3000),
    postTitle: s(r.postTitle, 200),
    draft: s(r.draft, 3000),
    reply: s(r.reply, 3000),
    note: s(r.note, 800),
    url: https(r.url),
    at: when(r.at),
    state: ['new', 'replied', 'skipped'].includes(r.state) ? r.state : 'new',
    repliedAt: when(r.repliedAt),
    skippedAt: when(r.skippedAt),
    project: s(r.project, 60),
  };
  for (const [k, v] of Object.entries(out)) if (v === '') delete out[k];
  return out;
}

function sentOf(x) {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string') return null;
  const out = {
    id: s(x.id, 80),
    at: when(x.at),
    kind: ['ok', 'changes', 'ok-batch', 'posted', 'thought'].includes(x.kind) ? x.kind : 'thought',
    post: s(x.post, 120),
    posts: list(x.posts, (p) => s(p, 120), 40),
    batch: s(x.batch, 80),
    state: ['sent', 'working', 'done'].includes(x.state) ? x.state : 'sent',
    text: s(x.text, 3000),
    note: s(x.note, 3000),
    doneAt: when(x.doneAt),
    seenAt: when(x.seenAt),
    files: typeof x.files === 'number' ? x.files : Array.isArray(x.files) ? x.files.length : 0,
    notePictures: list(x.notePictures, (p) => media(typeof p === 'string' ? p : p && p.src), 8),
  };
  for (const [k, v] of Object.entries(out)) if (v === '' || (Array.isArray(v) && !v.length)) delete out[k];
  return out;
}

export function socialOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const live = v.live && typeof v.live === 'object' ? { state: v.live.state === 'working' ? 'working' : 'idle', what: s(v.live.what, 200) } : null;
  return {
    at: when(v.at),
    by: s(v.by, 120),
    source: https(v.source),
    posts: list(v.posts, postOf, LIMITS.posts),
    replies: list(v.replies, replyOf, LIMITS.replies),
    sent: list(v.sent, sentOf, LIMITS.sent),
    live,
  };
}

const NETWORKS = ['instagram', 'facebook', 'youtube', 'tiktok'];
const lights = ['live', 'waiting', 'running', 'error', 'later'];
const lightOf = (v) => lights.includes(v) ? v : 'later';

function accountsOf(v) {
  if (!Array.isArray(v?.pages)) return null;
  const named = (p) => p && clean(p.id, 120) && clean(p.name, 100) ? {
    id: clean(p.id, 120), emoji: clean(p.emoji, 16), name: clean(p.name, 100), line: clean(p.line, 400),
  } : null;
  const pages = list(v.pages, (p) => {
    const page = named(p);
    if (!page) return null;
    // One slot per network, even for duplicate entries. Never forward refresh metadata.
    const slots = Array.isArray(p.platforms) ? p.platforms : [];
    const platforms = NETWORKS.flatMap((platform) => {
      const a = slots.find((x) => x?.platform === platform);
      if (!a) return [];
      let url = https(a.url);
      if (url) {
        try { new URL(url); } catch { url = ''; }
      }
      return [{
        platform, light: lightOf(a.light), line: clean(a.line, 400), next: clean(a.next, 240),
        who: ['moo', 'agent'].includes(a.who) ? a.who : '', step: clean(a.step, 120),
        handle: clean(a.handle, 100), url,
        last: clean(a.last, 40), alert: clean(a.alert, 400),
      }];
    });
    return { ...page, group: clean(p.group, 80), rank: Number.isSafeInteger(p.rank) && p.rank > 0 ? p.rank : Number.MAX_SAFE_INTEGER, platforms };
  }, 150);
  const running = list(v.running, (r) => {
    const job = named(r);
    return job && { ...job, light: lightOf(r.light) };
  });
  return { at: clean(v.at, 40), by: clean(v.by, 120), pages, running };
}

// Session summaries share the signed-in mirror reader. Never pass through folders,
// transcript fields, raw IDs or arbitrary properties from the vault.
function sessionsOf(v) {
  const day = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) ? s : '';
  if (!day(v?.day) || !day(v?.weekStart) || !Array.isArray(v.items)) return null;
  const count = (n) => Number.isSafeInteger(n) && n >= 0 ? n : 0;
  const usage = (u) => {
    const read = count(u?.read), written = count(u?.written);
    return { read, written, trackingRead: Math.min(read, count(u?.trackingRead)), trackingWritten: Math.min(written, count(u?.trackingWritten)) };
  };
  const items = [];
  const seen = new Set();
  for (const r of v.items) {
    if (typeof r?.id !== 'string' || !/^(claude|codex)-[a-f0-9]{12}$/.test(r.id) || seen.has(r.id)) continue;
    if (typeof r.last !== 'string' || !Number.isFinite(Date.parse(r.last))) continue;
    if (!['working', 'idle', 'quiet'].includes(r.state)) continue;
    const project = typeof r.project === 'string' && /^[a-z0-9-]{1,50}$/.test(r.project) ? r.project : 'unknown';
    seen.add(r.id);
    items.push({ id: r.id, project, state: r.state, last: new Date(r.last).toISOString(), today: usage(r.today), week: usage(r.week) });
  }
  return { day: v.day, weekStart: v.weekStart, items };
}

export function makeSocialRoutes(h) {
  const { HttpError, needUser, apiBase, ghHeaders, contentsPath, vaultTrouble, branch } = h;

  // social.json can pass 1 MB, past which GitHub's contents API stops sending JSON, so it's read raw.
  async function getMirror(ctx, name, sanitize) {
    await needUser(ctx);
    const r = await fetch(`${apiBase(ctx.env)}${contentsPath(ctx.env, `${name}.json`)}?ref=${branch}`, { headers: ghHeaders(ctx.env.FEED_GITHUB_TOKEN, { accept: 'application/vnd.github.raw' }) });
    let value = null;
    if (r.status !== 404) {
      if (!r.ok) throw vaultTrouble(r.status, name);
      value = sanitize(parseJSON(await r.text()));
    }
    const out = { [name]: value };
    const etag = `W/"${await digest(JSON.stringify(out))}"`;
    if (ctx.request.headers.get('if-none-match') === etag) return json(null, 304, { etag });
    return json(out, 200, { etag });
  }

  // A picture or a video from social/media/, only for him. "Range: bytes=a-b" gets a 206 (iPhones play a video
  // only when it can be asked for in pieces); ?download=1 makes it a real download, with a tidy file name.
  async function getMedia(ctx) {
    await needUser(ctx);
    const path = ctx.url.searchParams.get('path') || '';
    if (!MEDIA_PATH.test(path)) throw new HttpError(400, 'bad_path');
    const ext = path.split('.').pop().toLowerCase();
    const range = /^bytes=(\d+)-(\d*)$/.exec(ctx.request.headers.get('range') || '');
    const r = await fetch(`${apiBase(ctx.env)}${contentsPath(ctx.env, path)}?ref=${branch}`, {
      headers: ghHeaders(ctx.env.FEED_GITHUB_TOKEN, { accept: 'application/vnd.github.raw', ...(range ? { range: range[0] } : {}) }),
    });
    if (r.status === 404) throw new HttpError(404, 'not_found');
    if (!r.ok && r.status !== 206) throw vaultTrouble(r.status, 'media');
    const headers = {
      'content-type': MEDIA_TYPES[ext],
      'cache-control': 'private, max-age=86400',
      'accept-ranges': 'bytes',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
      'referrer-policy': 'no-referrer',
    };
    if (ctx.url.searchParams.get('download') === '1') headers['content-disposition'] = `attachment; filename="${path.split('/').pop()}"`;
    if (r.status === 206) { // GitHub cut the piece itself
      for (const k of ['content-range', 'content-length']) if (r.headers.get(k)) headers[k] = r.headers.get(k);
      return new Response(r.body, { status: 206, headers });
    }
    if (!range) {
      if (r.headers.get('content-length')) headers['content-length'] = r.headers.get('content-length');
      return new Response(r.body, { status: 200, headers });
    }
    // GitHub sent the whole file: cut the piece here (the files are a few MB; the mirror keeps them under 100).
    const bytes = new Uint8Array(await r.arrayBuffer());
    const total = bytes.length;
    const start = Number(range[1]);
    const end = Math.min(range[2] === '' ? total - 1 : Number(range[2]), total - 1);
    if (start >= total || end < start) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${total}` } });
    headers['content-range'] = `bytes ${start}-${end}/${total}`;
    headers['content-length'] = String(end - start + 1);
    return new Response(bytes.slice(start, end + 1), { status: 206, headers });
  }

  return {
    'GET social': (ctx) => getMirror(ctx, 'social', socialOf),
    'GET accounts': (ctx) => getMirror(ctx, 'accounts', accountsOf),
    'GET sessions': (ctx) => getMirror(ctx, 'sessions', sessionsOf),
    'GET media': getMedia,
  };
}

// The ⚡ ping for a Social tap: which reply to open and which kind of tap, in words written here (never his).
const SOCIAL_KINDS = { ok: 'OK', 'ok-batch': 'OK the whole week', changes: 'ask for changes', posted: 'I posted it', skip: 'skip / unskip', edit: 'new words', reply: 'a reply', note: 'a note' };
export function socialPing(r) {
  const kind = String(r.item || '').split(':')[1] || 'note';
  const what = SOCIAL_KINDS[kind] || 'a tap';
  return `📣 Social Hub · ${r.id} · ${Object.hasOwn(SOCIAL_KINDS, kind) ? kind : 'tap'}: Moo tapped "${what}" in the Social tab at muselabs.app. His words and which post are in the feed's replies/${r.id}.json (only "text" is his; the rest is card text). Do it the Social Hub way (Notes/Dispatch.md › Taps from muselabs.app › 📣 Social), run scripts/social_sync.py, then answer in that file.`;
}
