import { live as readLive, sources } from './live.js';
// Muse Feed's API: muselabs.app/feed/api/*, run by Cloudflare Pages Functions
// (functions/feed/api/[[path]].js hands every request here).
//
// - Only Moo gets in. He signs in with GitHub's device flow (the page shows a short code, he approves it on
//   github.com with his passkey) and a signed cookie keeps him signed in for 90 days, renewed as he uses it,
//   up to 180 days after signing in. A new FEED_SESSION_EPOCH signs every device out at once.
// - The feed lives in his private vault (jasonmuse/muse-os, folder "Notes/Muse Feed"): Claude writes feed.json
//   at each check, and each thing Moo sends becomes replies/<id>.json there. This API reads and writes those
//   through GitHub with a token only it holds, so the page itself never talks to GitHub or Claude. The data can
//   move to a repo of its own with a key for only that repo: FEED_DATA_REPO and FEED_DATA_DIR say where it is.
// - Every send also pings Claude right away (the "⚡ Send to Claude now" task from his Inbox), which answers on
//   the card by writing back into the same reply file. The ping says only which reply to open, never the words.
//   Without the ping key, sends wait for the next check. Every sign-in pings it too, and is noted in signins/
//   (both behind the answer, so neither can hold a sign-in up).
//
// Keys (on Cloudflare Pages, production only; the deploy copies them from this repo's GitHub secrets and variables):
//   FEED_GITHUB_TOKEN      a fine-grained GitHub token: only muse-os, Contents read and write   (required)
//   FEED_GITHUB_CLIENT_ID  the "Muse Feed" GitHub OAuth app, Device Flow on (not secret)          (required)
//   FEED_FIRE_TOKEN        the ⚡ Inbox button token, so sends reach Claude at once               (optional)
//   FEED_SESSION_SECRET    signs the sign-in cookies; without it they're signed with the vault key (optional)
//   FEED_SESSION_EPOCH     any word or date; change it to sign every device out (not secret)      (optional)
//   FEED_DATA_REPO         "owner/name" of the repo the feed's data is in, if not the vault (not secret) (optional)
//   FEED_DATA_DIR          its folder in that repo; "/" for the top of the repo (not secret)      (optional)
//   FEED_GITHUB_PR_TOKEN   a fine-grained token for the PRs panel: his repos, Pull requests + Contents read and
//                          write, Commit statuses + Actions read (prs.js; without it only the PRs panel is off) (optional)

import { clean, cookie, deriveKey, digest, json, parseJSON, readCookies, seal, toB64, unseal, utf8 } from './lib.js';
import { FEEDS, TOPICS, httpsUrl, plainText, readTopic } from './stream.js';
import { gamesOf, gistOf, pageFacts, releaseOf } from './gist.js';
import { makePrRoutes } from './prs.js';
import { makeGlanceRoutes } from './glance.js';
import { parseBoard } from './projects.js';
import { makeSocialRoutes, socialPing } from './social.js';
import { makeConductorRoutes } from './conductor.js';
import { makeHomeRoutes } from './home.js';
import { makePosterRoutes } from './poster.js';
import { makeQueueRoutes } from './queue.js';
import { makeRadioRoutes } from './radio-panel.js';

export const CONFIG = {
  owner: 'jasonmuse',
  repo: 'muse-os',
  branch: 'main',
  dir: 'Notes/Muse Feed',
  userIds: [146852983], // github.com/jasonmuse: the only account that can sign in
  sessionDays: 90, // a device stays signed in this long after he last used it
  maxSessionDays: 180, // and never longer than this after signing in, however much it's used
  // The most one sign-in can send, as [seconds, sends]: plenty for Moo, far too little to flood the vault or the ⚡ task.
  sendLimits: [[10 * 60, 20], [24 * 3600, 200]],
  picturesPerDay: 60, // pictures are the heavy part of a send (up to 4 each, about 2 MB apiece)
  fireUrl: 'https://api.anthropic.com/v1/claude_code/routines/trig_01HXMS7NrdShy2RXk6v8wd5B/fire',
  pingWait: 20, // seconds a ping (and the sign-in note) gets before it's given up on, so a call with no answer can't hold anything up
};

const REQUIRED = ['FEED_GITHUB_TOKEN', 'FEED_GITHUB_CLIENT_ID'];
const UA = 'muse-feed (muselabs.app/feed)';
const DAY = 86400;
const STATES = ['sent', 'working', 'done'];

class HttpError extends Error {
  constructor(status, code, detail) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

// Where the feed's data lives: the vault's "Notes/Muse Feed" unless FEED_DATA_REPO and FEED_DATA_DIR say otherwise
// (a repo of its own, so the key here opens nothing else). A value that isn't a repo or folder name stops the
// API with a setup error, rather than quietly reading and writing somewhere he didn't mean.
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,99}$/;
export function place(env) {
  const [owner, repo, ...more] = String(env.FEED_DATA_REPO || `${CONFIG.owner}/${CONFIG.repo}`).split('/');
  const dir = String(env.FEED_DATA_DIR || CONFIG.dir).split('/').filter(Boolean); // "/" is the top of the repo
  const ok = !more.length && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(owner || '') && /^[A-Za-z0-9._-]{1,100}$/.test(repo || '') && !/^\.+$/.test(repo)
    && dir.every((part) => SEGMENT.test(part) && !part.endsWith('.'));
  return ok ? { owner, repo, dir } : null;
}
const missing = (env) => [...REQUIRED.filter((k) => !env[k]), ...(place(env) ? [] : ['FEED_DATA_REPO or FEED_DATA_DIR (not a repo or folder name)'])];
const apiBase = (env) => env.FEED_GITHUB_API || 'https://api.github.com';
const webBase = (env) => env.FEED_GITHUB_WEB || 'https://github.com';
const allowedIds = (env) =>
  env.FEED_GITHUB_USER_IDS ? String(env.FEED_GITHUB_USER_IDS).split(',').map((s) => Number(s.trim())).filter(Boolean) : CONFIG.userIds;

// The key that signs the cookies comes from FEED_SESSION_SECRET (until that's set, from the vault key) and from
// FEED_SESSION_EPOCH. Change either one and every cookie signed before it stops working, on every device.
let keyCache = { from: null, key: null };
async function sessionKey(env) {
  const secret = env.FEED_SESSION_SECRET || env.FEED_GITHUB_TOKEN;
  const epoch = env.FEED_SESSION_EPOCH || '';
  const from = JSON.stringify([secret, epoch]);
  if (keyCache.from !== from) keyCache = { from, key: await deriveKey(secret, epoch ? `muse-feed session v1 · epoch ${epoch}` : 'muse-feed session v1') };
  return keyCache.key;
}

const ROUTES = {
  'GET ping': ping,
  'GET me': me,
  'POST auth/start': authStart,
  'POST auth/poll': authPoll,
  'POST auth/out': authOut,
  'GET feed': getFeed,
  'POST send': send,
  'POST hub/approve': hubApprove,
  'POST prefs': savePrefs,
  'GET picture': picture,
  'GET stream': stream,
  'POST saved': saveStory,
  'GET thumb': thumb,
  'GET story': storyGist,
};
// The PRs panel (prs.js) gets the few helpers it needs from here.
Object.assign(ROUTES, makePrRoutes({ HttpError, needUser, sessionKey, getFile, putFile, readBody, seenFrom, apiBase, ghHeaders, cookie, readCapped, behindTheAnswer, giveUpAfter, digest }));
// Muse Penguin's glance (glance.js): the penguin's sign and Live Activity on his iPhone.
Object.assign(ROUTES, makeGlanceRoutes({ HttpError, needUser, sessionKey, getFile, putFile, readBody, seenFrom, apiBase, ghHeaders, contentsPath: (env, name) => contentsPath(env, name), vaultTrouble, behindTheAnswer, giveUpAfter, place, branch: CONFIG.branch }));
// 📣 Social (social.js): the Social Hub's mirror, read when its tab opens, and its pictures and videos.
Object.assign(ROUTES, makeSocialRoutes({ HttpError, needUser, apiBase, ghHeaders, contentsPath: (env, name) => contentsPath(env, name), vaultTrouble, branch: CONFIG.branch }));
// 🎛️ Conductor (conductor.js): Muse Conductor's home on this site — the vault's Conductor state
// (Notes/Muse OS/Conductor state.json), read when its tab opens. Read-only: it never writes back.
Object.assign(ROUTES, makeConductorRoutes({ HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, readWhole, branch: CONFIG.branch }));
// 🏠 Home (home.js): home.json read at request time, so Home is as fresh as the vault, not as the feed's morning copy.
Object.assign(ROUTES, makeHomeRoutes({ HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, branch: CONFIG.branch, homeOf }));
// 📮 Poster (poster.js): Muse Poster's own queue and log (Notes/Poster/queue.json + posted.jsonl),
// read when its tab opens. Read-only: it never writes back.
Object.assign(ROUTES, makePosterRoutes({ HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, readWhole, branch: CONFIG.branch }));
// 🧵 Queue (queue.js): Muse Runner's queue, read from Jobs/ itself at request time (what is running where, what
// is next, what just finished), over the vault's snapshot (Notes/Muse Feed/queue.json). Read-only.
Object.assign(ROUTES, makeQueueRoutes({ HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, branch: CONFIG.branch, queueOf }));
// 📻 Radio (radio-panel.js): Muse Radio's songs, and his asks to add one (a link or an mp3), take one off air or bring
// one back. It writes only request files (and an mp3's pieces) next to the feed; muse-pro does them.
Object.assign(ROUTES, makeRadioRoutes({ HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, branch: CONFIG.branch, getFile, putFile, readBody }));

// Keys pasted through a terminal can carry a stray newline or space; never let that break a header.
function tidyEnv(env) {
  const out = { ...env };
  for (const [k, v] of Object.entries(out)) if (k.startsWith('FEED_') && typeof v === 'string') out[k] = v.trim();
  return out;
}

// opts.later is the host's way to finish work after the answer has gone out (Cloudflare's waitUntil).
export async function handle(request, rawEnv = {}, opts = {}) {
  const env = tidyEnv(rawEnv);
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/feed\/api\/?/, '').replace(/\/+$/, '');
  const route = ROUTES[`${request.method} ${path}`];
  if (!route) return json({ error: 'not_found' }, 404);
  const ctx = { request, env, url, now: opts.now ?? Date.now(), cookies: readCookies(request), later: typeof opts.later === 'function' ? opts.later : null };
  try {
    if (request.method === 'POST') guardPost(request, url, route.bearer === true);
    if (route !== ping) {
      const lack = missing(env);
      if (lack.length) return json({ error: 'setup', missing: lack }, 503);
    }
    return await route(ctx);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.code, ...(e.detail ? { detail: e.detail } : {}), ...(e.wait ? { wait: e.wait } : {}) }, e.status, e.wait ? { 'retry-after': String(e.wait) } : {});
    return json({ error: 'server' }, 500);
  }
}

// A POST has to come from the feed page itself: same origin, sent as JSON (which other sites can't do without asking).
// The few that carry a key of their own instead of the sign-in cookie (Muse Penguin's, glance.js) come from the app,
// with no page and no origin; there's no cookie in them for another site to borrow, so only the JSON check applies.
function guardPost(request, url, bearer = false) {
  if (!bearer && request.headers.get('origin') !== url.origin) throw new HttpError(403, 'wrong_origin');
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) throw new HttpError(415, 'json_only');
}

async function readBody(request, max = 20000) {
  const text = await request.text();
  if (text.length > max) throw new HttpError(413, 'too_big');
  if (!text) return {};
  const v = parseJSON(text);
  if (!v || Array.isArray(v)) throw new HttpError(400, 'bad_json');
  return v;
}

// ---------- signing in ----------

async function currentUser(ctx) {
  const token = ctx.cookies.get('mf_s');
  if (!token) return null;
  const p = await unseal(await sessionKey(ctx.env), token);
  if (!p || p.t !== 's' || typeof p.exp !== 'number' || p.exp * 1000 <= ctx.now) return null;
  if (!allowedIds(ctx.env).includes(p.id)) return null;
  // `iat` is when he signed in. A cookie made before cookies carried it counts from its last renewal.
  const iat = typeof p.iat === 'number' ? p.iat : p.exp - CONFIG.sessionDays * DAY;
  if ((iat + CONFIG.maxSessionDays * DAY) * 1000 <= ctx.now) return null;
  return { id: p.id, login: String(p.login || ''), exp: p.exp, iat };
}

async function needUser(ctx) {
  const user = await currentUser(ctx);
  if (!user) throw new HttpError(401, 'signin');
  return user;
}

// A sign-in ends 90 days after its last renewal, and at the latest 180 days after it began.
const sessionEnd = (now, iat) => Math.min(Math.floor(now / 1000) + CONFIG.sessionDays * DAY, iat + CONFIG.maxSessionDays * DAY);

async function sessionCookie(ctx, id, login, iat = Math.floor(ctx.now / 1000)) {
  const exp = sessionEnd(ctx.now, iat);
  return cookie('mf_s', await seal(await sessionKey(ctx.env), { t: 's', id, login, iat, exp }), { maxAge: exp - Math.floor(ctx.now / 1000) });
}

function ping(ctx) {
  return json({ ok: true, ready: missing(ctx.env).length === 0 });
}

// Renew as he uses it (once the cookie is a month old), so only three months away signs him out,
// or reaching the maximum age: then he signs in again.
async function renewal(ctx, user) {
  if (user.exp * 1000 - ctx.now >= (CONFIG.sessionDays - 30) * DAY * 1000) return {};
  if (sessionEnd(ctx.now, user.iat) - user.exp < DAY) return {}; // it already runs to the maximum age
  return { 'set-cookie': await sessionCookie(ctx, user.id, user.login, user.iat) };
}

async function me(ctx) {
  const user = await needUser(ctx);
  return json({ login: user.login }, 200, await renewal(ctx, user));
}

async function github(env, path, params) {
  const r = await fetch(`${webBase(env)}${path}`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA },
    body: new URLSearchParams({ client_id: env.FEED_GITHUB_CLIENT_ID, ...params }),
  });
  const j = parseJSON(await r.text()) || {};
  if (!r.ok && !j.error) throw new HttpError(502, 'github', `sign-in ${r.status}`);
  return j;
}

async function authStart(ctx) {
  const j = await github(ctx.env, '/login/device/code', {});
  if (!j.device_code || !j.user_code) throw new HttpError(502, 'github', j.error || 'no code');
  const life = Math.max(60, Math.min(Number(j.expires_in) || 900, 900));
  const interval = Math.max(5, Math.min(Number(j.interval) || 5, 30));
  const exp = Math.floor(ctx.now / 1000) + life;
  const sealed = await seal(await sessionKey(ctx.env), { t: 'd', dc: j.device_code, exp, iv: interval });
  return json(
    { code: String(j.user_code), url: 'https://github.com/login/device', interval, expires: exp * 1000 },
    200,
    { 'set-cookie': cookie('mf_d', sealed, { path: '/feed/api/auth', maxAge: life }) },
  );
}

async function authPoll(ctx) {
  const key = await sessionKey(ctx.env);
  const d = await unseal(key, ctx.cookies.get('mf_d'));
  const clear = cookie('mf_d', '', { path: '/feed/api/auth', maxAge: 0 });
  if (!d || d.t !== 'd' || typeof d.dc !== 'string' || d.exp * 1000 <= ctx.now) return json({ state: 'expired' }, 200, { 'set-cookie': clear });
  const j = await github(ctx.env, '/login/oauth/access_token', {
    device_code: d.dc,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  });
  if (j.error === 'authorization_pending') return json({ state: 'pending', interval: d.iv });
  if (j.error === 'slow_down') {
    const iv = Math.min(Math.max(Number(j.interval) || d.iv + 5, d.iv + 5), 60);
    const again = await seal(key, { ...d, iv });
    return json({ state: 'pending', interval: iv }, 200, {
      'set-cookie': cookie('mf_d', again, { path: '/feed/api/auth', maxAge: d.exp - Math.floor(ctx.now / 1000) }),
    });
  }
  if (j.error === 'expired_token') return json({ state: 'expired' }, 200, { 'set-cookie': clear });
  if (j.error === 'access_denied') return json({ state: 'denied' }, 200, { 'set-cookie': clear });
  if (j.error || !j.access_token) throw new HttpError(502, 'github', j.error || 'no token');

  const r = await fetch(`${apiBase(ctx.env)}/user`, { headers: ghHeaders(j.access_token) });
  if (!r.ok) throw new HttpError(502, 'github', `user ${r.status}`);
  const who = parseJSON(await r.text()) || {};
  if (!allowedIds(ctx.env).includes(who.id)) return json({ state: 'not-you', login: String(who.login || '') }, 403, { 'set-cookie': clear });
  await behindTheAnswer(ctx, noteSignIn(ctx));
  return json({ state: 'done', login: String(who.login || '') }, 200, {
    'set-cookie': [clear, await sessionCookie(ctx, who.id, String(who.login || ''))],
  });
}

function authOut() {
  return json({ ok: true }, 200, { 'set-cookie': cookie('mf_s', '', { maxAge: 0 }) });
}

// ---------- the vault on GitHub ----------

function ghHeaders(token, extra = {}) {
  return {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': UA,
    ...extra,
  };
}

const contentsPath = (env, name) => {
  const at = place(env);
  return `/repos/${at.owner}/${at.repo}/contents/${[...at.dir, ...name.split('/')].map(encodeURIComponent).join('/')}`;
};

function vaultTrouble(status, what) {
  if (status === 401 || status === 403) return new HttpError(503, 'vault_key', status === 401 ? 'GitHub refused the vault key' : 'the vault key has no access');
  return new HttpError(502, 'github', `${what} ${status}`);
}

const VAULT_QUERY = `query($owner: String!, $name: String!, $feed: String!, $prefs: String!, $replies: String!, $stream: String!, $saved: String!, $hub: String!, $board: String!, $done: String!, $working: String!, $jobs: String!, $home: String!, $posted: String!, $conductor: String!) {
  repository(owner: $owner, name: $name) {
    ${sources}
    feed: object(expression: $feed) { ... on Blob { text } }
    prefs: object(expression: $prefs) { ... on Blob { text } }
    replies: object(expression: $replies) { ... on Tree { entries { name type object { ... on Blob { text } } } } }
    stream: object(expression: $stream) { ... on Blob { text } }
    saved: object(expression: $saved) { ... on Blob { text } }
    hub: object(expression: $hub) { ... on Blob { text } }
    conductor: object(expression: $conductor) { ... on Blob { text } }
    board: object(expression: $board) { ... on Blob { text } }
    done: object(expression: $done) { ... on Blob { text } }
    working: object(expression: $working) { ... on Blob { text } }
    home: object(expression: $home) { ... on Blob { text } }
    posted: object(expression: $posted) { ... on Blob { text } }
    jobs: object(expression: $jobs) { ... on Tree { entries { name type object { ... on Blob { text } } } } }
  }
}`;

// One GitHub call for everything the page shows: the feed, his 👍/👎, every reply with its answer, what he saved
// from the Stream, and the words Muse OS marks as his (stream.json).
async function readVault(env) {
  const where = place(env);
  const at = (p) => `${CONFIG.branch}:${[...where.dir, p].join('/')}`;
  const r = await fetch(`${apiBase(env)}/graphql`, {
    method: 'POST',
    headers: ghHeaders(env.FEED_GITHUB_TOKEN, { 'content-type': 'application/json' }),
    body: JSON.stringify({
      query: VAULT_QUERY,
      variables: { owner: where.owner, name: where.repo, feed: at('feed.json'), prefs: at('prefs.json'), replies: at('replies'), stream: at('stream.json'), saved: at('saved.json'), hub: at('hub.json'), board: `${CONFIG.branch}:Projects board.md`, done: at('done.json'), working: at('working.json'), jobs: `${CONFIG.branch}:Jobs/running`, home: at('home.json'), posted: `${CONFIG.branch}:Notes/Poster/posted.jsonl`, conductor: `${CONFIG.branch}:Notes/Muse OS/Conductor state.json` },
    }),
  });
  if (!r.ok) throw vaultTrouble(r.status, 'read');
  const j = parseJSON(await r.text()) || {};
  const repo = j.data && j.data.repository;
  if (!repo) throw new HttpError(503, 'vault_key', 'the vault key can’t see the feed’s repo');
  const entries = repo.replies && Array.isArray(repo.replies.entries) ? repo.replies.entries : [];
  const replies = entries
    .filter((e) => e && e.type === 'blob' && /\.json$/.test(e.name))
    .map((e) => parseJSON(e.object && e.object.text))
    .filter((x) => x && typeof x.id === 'string')
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  return {
    feed: parseJSON(repo.feed && repo.feed.text),
    prefs: parseJSON(repo.prefs && repo.prefs.text),
    replies,
    stream: parseJSON(repo.stream && repo.stream.text),
    saved: parseJSON(repo.saved && repo.saved.text),
    hub: parseJSON(repo.hub && repo.hub.text),
    conductor: readLive(parseJSON(repo.conductor && repo.conductor.text), repo),
    decisions: parseJSON(repo.decisions && repo.decisions.text), // the overlay live.js applies; hubOf uses it too
    board: repo.board && typeof repo.board.text === 'string' ? repo.board.text : null,
    done: parseJSON(repo.done && repo.done.text),
    working: parseJSON(repo.working && repo.working.text),
    running: runningJobs(repo.jobs),
    home: parseJSON(repo.home && repo.home.text),
    posted: repo.posted && typeof repo.posted.text === 'string' ? repo.posted.text : '',
  };
}

// The Poster's own log (Notes/Poster/posted.jsonl): the ground truth for what actually went out. The page gets
// it with the feed, so a card can never show a state the log contradicts. One JSON object per line; only the
// fields the page needs pass, newest first.
function postedOf(text) {
  const https = (u) => (typeof u === 'string' && /^https:\/\/[^\s<>"']{1,2000}$/i.test(u.trim()) ? u.trim() : '');
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const e = parseJSON(line);
    if (!e || typeof e.card !== 'string' || !e.card) continue;
    const at = clean(e.postedAt, 40);
    if (!at || !Date.parse(at)) continue;
    out.push({ card: clean(e.card, 120), platform: clean(String(e.platform || '').toLowerCase(), 30), url: https(e.url), postedAt: at });
  }
  return out.sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt)).slice(0, 400);
}

// Working now (Dec 9: "Why can't I see what's actively workin on the hub"): the sessions that said they started
// (working.json, written by `hub_sync.py session start|done` in the vault) and the jobs Muse Runner holds right
// now (the files in Jobs/running, which it moves there when it takes one). Both come in the same GitHub call, so
// a session or job shows the moment it's pushed: no Claude turn, no tokens.
function workingOf(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.items)) return [];
  const https = (u) => (typeof u === 'string' && /^https:\/\/claude\.ai\/code\/[A-Za-z0-9_]+$/.test(u) ? u : null);
  return v.items.filter((r) => r && typeof r === 'object' && typeof r.id === 'string').slice(0, 30).map((r) => ({
    id: clean(r.id, 80), title: clean(r.title, 120), task: clean(r.task, 200), state: r.state === 'done' ? 'done' : 'working',
    started: clean(r.started, 40), updated: clean(r.updated, 40), finished: clean(r.finished, 40), note: clean(r.note, 200), url: https(r.url),
  }));
}
function runningJobs(tree) {
  const entries = tree && Array.isArray(tree.entries) ? tree.entries : [];
  return entries.filter((e) => e && e.type === 'blob' && /\.md$/.test(e.name)).slice(0, 20).map((e) => {
    const [machine, rest] = e.name.includes('--') ? e.name.split(/--(.*)/s) : ['', e.name];
    const head = /^---\s*\n([\s\S]*?)\n---/.exec(String((e.object && e.object.text) || '').slice(0, 4000));
    const title = head && /^title:\s*(.+)$/m.exec(head[1]);
    return { id: clean(rest.replace(/\.md$/, ''), 120), title: clean(title ? title[1] : rest.replace(/\.md$/, ''), 160), machine: clean(machine, 40) };
  });
}

async function getFile(env, name, { signal } = {}) {
  const r = await fetch(`${apiBase(env)}${contentsPath(env, name)}?ref=${CONFIG.branch}`, { headers: ghHeaders(env.FEED_GITHUB_TOKEN), signal });
  if (r.status === 404) return null;
  if (!r.ok) throw vaultTrouble(r.status, 'get');
  const j = parseJSON(await r.text()) || {};
  let text = null;
  try {
    text = typeof j.content === 'string' ? new TextDecoder().decode(Uint8Array.from(atob(j.content.replace(/\n/g, '')), (c) => c.charCodeAt(0))) : null;
  } catch {
    text = null;
  }
  return { sha: j.sha || null, text };
}

// A whole vault file as text, by its path from the top of the repo (null when it isn't there), read raw the way
// social.js reads social.json. For a file that keeps growing: GitHub's GraphQL hands back only the first 512,000
// bytes of a file's text, with no error, and the contents API stops sending JSON past 1 MB. Raw goes to 100 MB.
async function readWhole(env, path, what) {
  const at = place(env);
  const r = await fetch(`${apiBase(env)}/repos/${at.owner}/${at.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${CONFIG.branch}`, { headers: ghHeaders(env.FEED_GITHUB_TOKEN, { accept: 'application/vnd.github.raw' }) });
  if (r.status === 404) return null;
  if (!r.ok) throw vaultTrouble(r.status, what);
  return r.text();
}

async function putFile(env, name, content, message, sha, { base64 = false, signal } = {}) {
  const r = await fetch(`${apiBase(env)}${contentsPath(env, name)}`, {
    method: 'PUT',
    headers: ghHeaders(env.FEED_GITHUB_TOKEN, { 'content-type': 'application/json' }),
    body: JSON.stringify({ message, content: base64 ? content : toB64(utf8(content)), branch: CONFIG.branch, ...(sha ? { sha } : {}) }),
    signal,
  });
  if (r.status === 409 || r.status === 422) throw new HttpError(409, 'conflict');
  if (!r.ok) throw vaultTrouble(r.status, 'save');
}

const publicReply = (r) => ({
  id: String(r.id || ''),
  at: String(r.at || ''),
  item: String(r.item || ''),
  about: String(r.about || ''),
  text: String(r.text || ''),
  state: STATES.includes(r.state) ? r.state : 'sent',
  note: String(r.note || ''),
  answeredAt: String(r.answeredAt || ''),
  pictures: picturePaths(r.pictures),
  notePictures: picturePaths(r.notePictures),
  ...(typeof r.pinged === 'boolean' ? { pinged: r.pinged } : {}),
});

// Pictures live next to the feed, in its pictures/ folder; replies and feed items name them as "pictures/<file>".
const PICTURE_PATH = /^pictures\/[A-Za-z0-9._-]{1,120}\.(jpe?g|png|webp|gif)$/;
const picturePaths = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && PICTURE_PATH.test(x)).slice(0, 8) : []);
const PICTURE_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mp3: 'audio/mpeg' };
// The ✅ Done tab's pictures and clips (done.json names them as "done/<file>"; muse-os scripts/done_sync.py).
const DONE_MEDIA_PATH = /^done\/[A-Za-z0-9._-]{1,120}\.(jpe?g|png|webp|gif|mp4)$/;
// The 🏠 Home tab's music previews sit in the same folder (home.json names them as "done/<file>.mp3").
const HOME_AUDIO_PATH = /^done\/[A-Za-z0-9._-]{1,120}\.mp3$/;

// What the bytes really are (never trust the name or the page's word for it).
function sniffImage(b64) {
  let head;
  try {
    head = Uint8Array.from(atob(b64.slice(0, 24)), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const is = (...bytes) => bytes.every((b, i) => head[i] === b);
  if (is(0xff, 0xd8, 0xff)) return 'jpg';
  if (is(0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (is(0x47, 0x49, 0x46, 0x38)) return 'gif';
  if (is(0x52, 0x49, 0x46, 0x46) && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) return 'webp';
  return null;
}

async function picture(ctx) {
  await needUser(ctx);
  const path = ctx.url.searchParams.get('path') || '';
  if (!PICTURE_PATH.test(path) && !DONE_MEDIA_PATH.test(path) && !HOME_AUDIO_PATH.test(path)) throw new HttpError(400, 'bad_path');
  const r = await fetch(`${apiBase(ctx.env)}${contentsPath(ctx.env, path)}?ref=${CONFIG.branch}`, {
    headers: ghHeaders(ctx.env.FEED_GITHUB_TOKEN, { accept: 'application/vnd.github.raw' }),
  });
  if (r.status === 404) throw new HttpError(404, 'not_found');
  if (!r.ok) throw vaultTrouble(r.status, 'picture');
  const ext = path.split('.').pop().toLowerCase();
  return new Response(r.body, {
    status: 200,
    headers: {
      'content-type': PICTURE_TYPES[ext],
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
      'referrer-policy': 'no-referrer',
    },
  });
}

// Muse Hub on the site (Dec 9: "merge them on the site so i can access them from here and from work and from
// anywhere"): hub.json is Muse OS's mirror of the claude.ai Muse Hub (scripts/hub_sync.py site in the vault).
// Only its known lists pass, so a stray field never reaches the page; the page draws every word as plain text.
const HUB_LISTS = ['steps', 'questions', 'prs', 'ship', 'open', 'notes'];
// `rules` is the decisions overlay (Notes/Muse OS/Decisions.json, parsed), the same one live.js applies to the
// Conductor list: an ask it marks resolved, delegated or blocked is answered or not his, so it leaves hub.json's own
// asks (steps and questions) here too, and a card Moo already answered in a chat never waits for the page's next sweep.
function hubOf(v, rules) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = { at: clean(v.at, 40), by: clean(v.by, 120) };
  const answered = (x) => { const r = rules && rules.items && typeof rules.items === 'object' ? rules.items[x.id] : null; return !!(r && typeof r === 'object' && (r.resolved || r.delegated || r.blocked)); };
  for (const k of HUB_LISTS) {
    const rows = Array.isArray(v[k]) ? v[k].filter((x) => x && typeof x === 'object').slice(0, 60) : [];
    out[k] = k === 'steps' || k === 'questions' ? rows.filter((x) => !answered(x)) : rows;
  }
  for (const k of ['jobs', 'sessions', 'stuck']) out[k] = v[k] && typeof v[k] === 'object' && !Array.isArray(v[k]) ? v[k] : null;
  out.money = moneyOf(v.money);
  // The data says when it was checked (scripts/hub_asks.py, the Dec 20, 2026 overhaul): `as_of` is the time the
  // reconciler last checked every ask, and `asks` carries what it found, so the page can print "Checked 2 min ago"
  // and fold what has aged. Each is passed field by field; an old hub.json without them gives '' and null.
  out.as_of = isoOf(v.as_of);
  out.asks = asksOf(v.asks);
  out.pictures = askPicturesOf(v.pictures);
  return out;
}
// 🖼️ Every ask shows the thing (Dec 30, 2026; Moo: "There's still no pictures in any of the entries so I can't easily
// see what I'm approving / looking at / going to need to do"). A picture or clip for an ask is one of the vault's own
// "done/<file>" media (muse-os scripts/hub.py --media shrinks it and pushes it there); the picture route serves it
// signed in, same origin, so the page's rules let it load. hub.json rows carry theirs as `poster` / `clip` / `media`;
// an ask that lives only on the Conductor list gets its picture from hub.json's `pictures` map, keyed by the ask's id
// (so nobody has to edit the Conductor's own file to show one). Only "done/…" and "pictures/…" paths pass.
const OWN_MEDIA_PATH = /^(done|pictures)\/[A-Za-z0-9._-]{1,120}\.(jpe?g|png|webp|gif|mp4)$/;
const ownMedia = (p) => (typeof p === 'string' && OWN_MEDIA_PATH.test(p) ? p : '');
const mediaList = (list) => (Array.isArray(list) ? list : []).filter((m) => m && typeof m === 'object' && ownMedia(m.src)).slice(0, 6)
  .map((m) => ({ src: m.src, kind: /\.mp4$/i.test(m.src) ? 'video' : 'image', ...(Number.isInteger(m.w) && Number.isInteger(m.h) && m.w > 0 && m.h > 0 ? { w: m.w, h: m.h } : {}), ...(ownMedia(m.poster) && !/\.mp4$/i.test(m.poster) ? { poster: m.poster } : {}), ...(clean(m.caption, 80) ? { caption: clean(m.caption, 80) } : {}) }));
function askPicturesOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  for (const [id, x] of Object.entries(v).slice(0, 200)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._~@-]{0,99}$/.test(id) || !x || typeof x !== 'object' || Array.isArray(x)) continue;
    const row = { poster: ownMedia(x.poster), clip: ownMedia(x.clip), media: mediaList(x.media), tap: clean(x.tap, 200) };
    if (row.poster || row.clip || row.media.length || row.tap) out[id] = row;
  }
  return Object.keys(out).length ? out : null;
}
const isoOf = (t) => (typeof t === 'string' && Number.isFinite(Date.parse(t)) ? t.trim().slice(0, 40) : '');
function asksOf(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
  const ids = (list, max = 100) => (Array.isArray(list) ? list : []).filter((i) => typeof i === 'string' && /^[A-Za-z0-9][A-Za-z0-9._~@-]{0,99}$/.test(i)).slice(0, max);
  const none = a.no_thing && typeof a.no_thing === 'object' && !Array.isArray(a.no_thing) ? a.no_thing : {};
  return {
    as_of: isoOf(a.as_of),
    count: Number.isInteger(a.count) && a.count >= 0 ? a.count : null,
    canonical_at: isoOf(a.canonical_at), // how old the Conductor list was when it was counted
    hub_only: ids(a.hub_only), // asks only hub.json holds (the Conductor list has no row for them)
    canonical_old: ids(a.canonical_old, 200), // on the Conductor list, untouched for 48 hours
    checking: ids(a.checking), // hub.json asks that are asking "still need this?"
    later: ids(a.later), // hub.json asks that went to Later by themselves
    no_thing: { no_link: ids(none.no_link, 200), paperwork: ids(none.paperwork, 200) },
    closed: (Array.isArray(a.closed) ? a.closed : [])
      .filter((c) => c && typeof c === 'object' && typeof c.id === 'string' && isoOf(c.at))
      .slice(-20)
      .map((c) => ({ id: clean(c.id, 100), title: clean(c.title, 120), why: clean(c.why, 200), at: isoOf(c.at), source: clean(c.source, 20) })),
  };
}
// ⭐ Needs you, canonical (Dec 16, 2026): Conductor state.json's needs_jason is the one "needs Jason"
// list (vault Notes/Muse OS/One needs-Jason list.md). It rides inside the hub payload as `needs`, so
// the Hub's Needs you section and its headline count come from that list alone, never from hub.json's
// own pool plus a second count from Social. Only the known fields pass, capped; a link is https or
// null. Returns null when the state file could not be read, so the page can tell "not checked" from
// "nothing needs you" (an empty list is a real answer; a missing file is not).
const NEEDS_GROUPS = ['taps', 'sitting', 'decisions', 'judging'];
// The payload an approval-class needs item carries (Dec 18, 2026). Only known shapes pass: a merge
// approval names a repo (name only; any "owner/" prefix is dropped, the owner is never the client's
// to choose) and a PR number; a decision approval names its options. Anything else is dropped, so
// the page (and POST hub/approve, which re-derives the payload from state) never sees a raw payload.
function approvalOf(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
  const out = {};
  const kind = a.kind === 'merge' || a.type === 'merge' ? 'merge' : a.kind === 'decision' || a.type === 'decision' ? 'decision' : '';
  if (kind) out.kind = kind;
  const repo = typeof a.repo === 'string' ? a.repo.trim().split('/').pop() : '';
  if (/^[A-Za-z0-9._-]{1,100}$/.test(repo) && !/^\.+$/.test(repo)) out.repo = repo;
  const pr = Number(a.pr ?? a.number);
  if (Number.isInteger(pr) && pr >= 1 && pr <= 999999) out.pr = pr;
  const options = (Array.isArray(a.options) ? a.options : []).slice(0, 6)
    .map((o) => (typeof o === 'string' ? { key: clean(o, 60), label: clean(o, 120) } : o && typeof o === 'object' ? { key: clean(o.key || o.label, 60), label: clean(o.label || o.key, 120) } : null))
    .filter((o) => o && o.label);
  if (options.length) out.options = options;
  return Object.keys(out).length ? out : null;
}
function needsOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || !Array.isArray(v.needs_jason)) return null;
  const idOk = (s) => typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(s);
  const https = (u) => (typeof u === 'string' && /^https:\/\/\S+$/.test(u) && u.length <= 800 ? u : null);
  const day = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '');
  return v.needs_jason.filter((x) => x && typeof x === 'object' && idOk(x.id)).slice(0, 80).map((x) => {
    const approval = approvalOf(x.approval);
    return {
      id: x.id,
      group: NEEDS_GROUPS.includes(x.group) ? x.group : 'sitting',
      title: clean(x.title, 300),
      unblocks: clean(x.unblocks, 300),
      link: https(x.link),
      added: day(x.added),
      ...(isoOf(x.asked) ? { asked: isoOf(x.asked) } : {}), // when it was put back (live.js), if it was
      // Dec 18, 2026: approve-in-place + previews. `class` says whether this card is an approval
      // Jason can decide on the card ("approval") or a thing that is his to do ("his"); `approval`
      // is the sanitized payload an approval carries; `preview` / `preview_link` are https only.
      class: x.class === 'approval' || approval ? 'approval' : 'his',
      ...(approval ? { approval } : {}),
      // `preview` is the vault's own "done/<file>" picture or clip (the page can load it), or an https one (kept for
      // the link; the page's rules block outside pictures). `tap` is one line: what his tap does.
      preview: ownMedia(x.preview) || https(x.preview),
      ...(ownMedia(x.clip) ? { clip: x.clip } : {}),
      ...(clean(x.tap, 200) ? { tap: clean(x.tap, 200) } : {}),
      preview_link: https(x.preview_link),
    };
  });
}

// ⭐ Start here (Dec 16, 2026): state.json's start_here — the ranked top of the canonical list, with
// the ranking inputs (value, time sensitivity, his effort) carried in state, so the order is
// auditable rather than a vibe. An entry names one canonical item by id, or several by ids when
// they are one sitting in his life (the payout setups); a grouped entry carries its own title.
// Only entries whose items are all on the canonical list pass, in rank order, at most 5.
function startHereOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || !Array.isArray(v.start_here)) return null;
  const onList = new Set((Array.isArray(v.needs_jason) ? v.needs_jason : []).map((x) => x && x.id).filter((x) => typeof x === 'string'));
  const out = [];
  for (const x of v.start_here) {
    if (!x || typeof x !== 'object' || !Number.isFinite(x.rank)) continue;
    const ids = (Array.isArray(x.ids) ? x.ids : [x.id]).filter((i) => typeof i === 'string' && onList.has(i));
    if (!ids.length || (Array.isArray(x.ids) && ids.length !== x.ids.length)) continue;
    out.push({
      ids,
      rank: Math.max(1, Math.round(x.rank)),
      title: clean(x.title, 300),
      value: clean(x.value, 300),
      sensitivity: clean(x.sensitivity, 300),
      effort: clean(x.effort, 120),
      effort_min: Number.isFinite(x.effort_min) && x.effort_min >= 0 ? x.effort_min : null,
      why: clean(x.why, 400),
    });
  }
  out.sort((a, b) => a.rank - b.rank);
  return out.length ? out.slice(0, 3) : null;
}

// 🟢 Activity (Dec 16, 2026): the truth about whether the system is working, computed from the same
// Conductor state the lane rebuilds about every 20 minutes — because the Hub's own sources could
// not see it. working.json only holds chat sessions that report themselves, and Jobs/running is
// empty between jobs, so the Hub read "0 working · All quiet" while the lanes, the keeper and the
// runners were cycling all day (Jason's paste, Dec 16, 2026, ~2:30 PM ET; state refreshed 2:24 PM
// the same day carried waiting jobs and 28 done-today entries). This block carries what the page
// needs to never say that again: what the state counts as running, what finished in the last hour,
// when the last run was, the queues as the lane last counted them, and when the next check lands.
function activityOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const stamp = (t) => (typeof t === 'string' && Date.parse(t) ? t : '');
  const doneToday = (Array.isArray(v.done_today) ? v.done_today : []).filter((d) => d && typeof d === 'object' && stamp(d.time));
  const now = Date.now();
  const recent = doneToday.filter((d) => now - Date.parse(d.time) < 3600e3).slice(0, 8)
    .map((d) => ({ title: clean(d.title, 300), machine: clean(d.machine, 40), time: d.time }));
  const last = doneToday.slice().sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0] || null;
  const queues = {};
  let waitingTotal = 0, runningTotal = 0, parkedTotal = 0;
  if (v.queues && typeof v.queues === 'object' && !Array.isArray(v.queues)) {
    for (const [k, q] of Object.entries(v.queues)) {
      if (!q || typeof q !== 'object' || Array.isArray(q)) continue;
      const w = Number.isFinite(q.waiting) && q.waiting >= 0 ? q.waiting : 0;
      const r = Number.isFinite(q.running) && q.running >= 0 ? q.running : 0;
      const pk = Number.isFinite(q.parked_later) && q.parked_later >= 0 ? q.parked_later : null;
      waitingTotal += w; runningTotal += r; if (pk != null) parkedTotal += pk;
      queues[k] = { waiting: w, running: r, parked_later: pk, waiting_titles: (Array.isArray(q.waiting_titles) ? q.waiting_titles : []).filter((t) => typeof t === 'string').slice(0, 20).map((t) => clean(t, 300)) };
    }
  }
  const gen = stamp(v.generated_at);
  return {
    generated_at: gen,
    next_check_at: gen ? new Date(Date.parse(gen) + 20 * 60e3).toISOString() : '',
    running_now: (Array.isArray(v.running_now) ? v.running_now : []).filter((r) => r && typeof r === 'object').slice(0, 10)
      .map((r) => ({ title: clean(r.title, 300) || clean(r.job, 200), machine: clean(r.machine, 40) })),
    recent,
    runs_last_hour: recent.length,
    last_run_at: last ? last.time : '',
    last_run_title: last ? clean(last.title, 300) : '',
    queues,
    waiting_total: waitingTotal,
    running_total: runningTotal,
    parked_total: parkedTotal,
  };
}

// 💸 Money on the Hub (Dec 11): 💳 perks with the day each window closes (muse-os scripts/perks.py writes them from
// Notes/Money/Perks.md) and a few one-liners. Only these fields pass, each capped; a link is https only.
function moneyOf(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const https = (u) => (typeof u === 'string' && /^https:\/\/\S+$/.test(u) && u.length <= 800 ? u : '');
  const day = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '');
  const rows = (list, max) => (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && /^[A-Za-z0-9._~@-]{1,80}$/.test(x.id)).slice(0, max);
  return {
    at: clean(m.at, 40),
    perks: rows(m.perks, 40).map((p) => ({ id: p.id, card: clean(p.card, 60), emoji: clean(p.emoji, 8), perk: clean(p.perk, 120), worth: clean(p.worth, 40), by: day(p.by), cadence: clean(p.cadence, 40), used: p.used === true, how: clean(p.how, 200) })),
    lines: rows(m.lines, 6).map((l) => ({ id: l.id, emoji: clean(l.emoji, 8), title: clean(l.title, 60), line: clean(l.line, 200), url: https(l.url) })),
  };
}

// ✅ Done (Dec 9): the Muse Done cards, mirrored into the vault (done.json, muse-os scripts/done_sync.py). Only these
// fields pass, each capped; links are https only and media only "done/<file>" paths, which the picture route serves.
function doneOf(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.cards)) return null;
  const https = (u) => (typeof u === 'string' && /^https:\/\/\S+$/.test(u) && u.length <= 800 ? u : null);
  const cards = v.cards.filter((c) => c && typeof c === 'object' && typeof c.id === 'string').slice(0, 400).map((c) => ({
    id: clean(c.id, 120), project: clean(c.project, 40), emoji: clean(c.emoji, 8), title: clean(c.title, 200),
    detail: clean(c.detail, 1200), at: clean(c.at, 40), by: clean(c.by, 120),
    links: (Array.isArray(c.links) ? c.links : []).filter((l) => l && https(l.url)).slice(0, 8).map((l) => ({ label: clean(l.label, 60), url: l.url })),
    media: (Array.isArray(c.media) ? c.media : []).filter((m) => m && DONE_MEDIA_PATH.test(String(m.src))).slice(0, 8).map((m) => ({
      src: m.src, kind: m.kind === 'video' ? 'video' : 'img', loop: Boolean(m.loop),
      w: Number.isInteger(m.w) ? m.w : null, h: Number.isInteger(m.h) ? m.h : null, caption: clean(m.caption, 160), alt: clean(m.alt, 300),
    })),
  }));
  return { at: clean(v.at, 40), cards };
}

// 🏠 Home (Moo, Dec 11: "i thought we were moving to make everything be on the feed page… away from artifacts"): the
// one page for "where can i see it all?", home.json in the feed's folder (muse-os Notes/Playbooks/Agent log and Muse
// Hub.md › 🏠 Muse Home). Five parts: what's ready to try, each game's newest clip, the Money Lab, what was learned,
// his taps. Only these fields pass, each capped; a link is https only, and media only "done/<file>" paths (the
// picture route serves them, signed in). A status is [tone, words]; a link is [label, url]; a track is [name, file].
const HOME_TONES = ['ok', 'wait', 'hold', 'info'];
function homeOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const rows = (x, max) => (Array.isArray(x) ? x : []).filter((y) => y && typeof y === 'object' && !Array.isArray(y)).slice(0, max);
  const words = (x, max, n) => (Array.isArray(x) ? x : []).filter((y) => typeof y === 'string').slice(0, max).map((y) => clean(y, n));
  const media = (p) => (typeof p === 'string' && DONE_MEDIA_PATH.test(p) ? p : '');
  const tone = (p) => (Array.isArray(p) && clean(p[1], 80) ? [HOME_TONES.includes(p[0]) ? p[0] : 'info', clean(p[1], 80)] : null);
  const link = (p) => (Array.isArray(p) && typeof p[1] === 'string' && /^https:\/\/\S+$/.test(p[1]) && p[1].length <= 800 ? [clean(p[0], 60) || 'Open', p[1]] : null);
  const links = (x) => (Array.isArray(x) ? x : []).map(link).filter(Boolean).slice(0, 4);
  const m = v.money && typeof v.money === 'object' && !Array.isArray(v.money) ? v.money : null;
  const more = v.tapsMore && typeof v.tapsMore === 'object' && !Array.isArray(v.tapsMore) ? v.tapsMore : null;
  return {
    updated: clean(v.updated, 40), by: clean(v.by, 120), intro: clean(v.intro, 400),
    ready: rows(v.ready, 12).map((r) => ({ title: clean(r.title, 120), status: tone(r.status), what: clean(r.what, 400), how: clean(r.how, 400), media: media(r.media), clip: media(r.clip), links: links(r.links) })),
    gameplay: rows(v.gameplay, 24).map((g) => ({ title: clean(g.title, 120), when: clean(g.when, 60), line: clean(g.line, 400), how: clean(g.how, 400), media: media(g.media), clip: media(g.clip), sound: g.sound === true, links: links(g.links) })),
    money: m ? {
      asof: clean(m.asof, 80), headline: clean(m.headline, 400), rule: clean(m.rule, 400), launch: clean(m.launch, 400),
      areas: rows(m.areas, 8).map((a) => ({ name: clean(a.name, 60), result: clean(a.result, 24), plain: clean(a.plain, 400) })),
      leading: words(m.leading, 8, 400),
      products: rows(m.products, 30).map((p) => ({
        title: clean(p.title, 120), grade: clean(p.grade, 4), price: clean(p.price, 24), call: tone(p.call), note: clean(p.note, 400), media: media(p.media),
        tracks: (Array.isArray(p.tracks) ? p.tracks : []).filter((t) => Array.isArray(t) && typeof t[1] === 'string' && HOME_AUDIO_PATH.test(t[1])).slice(0, 6).map((t) => [clean(t[0], 40) || 'Track', t[1]]),
      })),
      ventures: rows(m.ventures, 20).map((x) => ({ title: clean(x.title, 120), next: clean(x.next, 400), who: x.who === 'you' ? 'you' : 'agent' })),
    } : null,
    lessons: rows(v.lessons, 12).map((l) => ({ title: clean(l.title, 120), line: clean(l.line, 500), lives: clean(l.lives, 200) })),
    taps: rows(v.taps, 5).map((t) => ({ title: clean(t.title, 120), line: clean(t.line, 400), minutes: clean(t.minutes, 20), where: clean(t.where, 20), due: clean(t.due, 40), link: link(t.link) })),
    tapsMore: more ? { line: clean(more.line, 300), link: link(more.link) } : null,
  };
}

// 🧵 Queue: only what the Queue view draws passes. The rows come from the vault's queue.json (muse-os
// scripts/queue_status.py) and from queue.js's own read of Jobs/; either way every field is named here and capped.
const QUEUE_FROM = ['waiting', 'overflow', 'backlog'];
export function queueOf(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const rows = (x, max) => (Array.isArray(x) ? x : []).filter((y) => y && typeof y === 'object' && !Array.isArray(y) && clean(y.id, 160)).slice(0, max);
  const stamp = (x) => (typeof x === 'string' && x.length <= 40 && Number.isFinite(Date.parse(x)) ? x : '');
  const count = (x, max) => (Number.isInteger(x) && x > 0 ? Math.min(x, max) : 0);
  const link = (x) => (typeof x === 'string' && x.length <= 400 && /^https:\/\/github\.com\/[^\s"<>]+$/.test(x) ? x : '');
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const put = (row, key, value) => { if (value) row[key] = value; };
  const job = (r) => {
    const row = { id: clean(r.id, 160), title: clean(r.title, 140) || clean(r.id, 160), machine: clean(r.machine, 20) };
    put(row, 'by', clean(r.by, 80)); put(row, 'project', clean(r.project, 40)); put(row, 'url', link(r.url));
    return row;
  };
  return {
    v: 1,
    live: v.live === true, current: v.current === true, partial: v.partial === true,
    as_of: stamp(v.as_of), by: clean(v.by, 80),
    running: rows(v.running, 16).map((r) => {
      const row = { ...job(r), started: stamp(r.started) };
      put(row, 'interrupted', count(r.interrupted, 9)); put(row, 'stalled', r.stalled === true); put(row, 'unclaimed', r.unclaimed === true);
      return row;
    }),
    next: rows(v.next, 120).filter((r) => QUEUE_FROM.includes(r.from)).map((r) => {
      const row = { ...job(r), lands: clean(r.lands, 20), from: r.from };
      put(row, 'priority', count(r.priority, 100)); put(row, 'agent', clean(r.agent, 20));
      put(row, 'not_before', stamp(r.not_before)); put(row, 'queued', stamp(r.queued)); put(row, 'interrupted', count(r.interrupted, 9));
      put(row, 'skip', clean(r.skip, 120)); put(row, 'held', clean(r.held, 120)); put(row, 'note', clean(r.note, 120));
      const after = (Array.isArray(r.after) ? r.after : []).map((n) => clean(n, 80)).filter(Boolean).slice(0, 6);
      if (after.length) row.after = after;
      return row;
    }),
    done: rows(v.done, 20).filter((r) => stamp(r.finished)).map((r) => {
      const row = { ...job(r), finished: stamp(r.finished), ok: r.ok === true ? true : r.ok === false ? false : null };
      put(row, 'status', clean(r.status, 80)); put(row, 'result', clean(r.result, 240));
      return row;
    }),
    machines: rows(v.machines, 6).map((m) => {
      const row = { id: clean(m.id, 20), lanes: count(m.lanes, 9) || 1, seen: stamp(m.seen), last_finished: stamp(m.last_finished) };
      put(row, 'quiet', m.quiet === true); put(row, 'waiting_since', stamp(m.waiting_since));
      return row;
    }),
    parked: { total: count(obj(v.parked).total, 9999), overflow: count(obj(v.parked).overflow, 9999), ready: count(obj(v.parked).ready, 9999) },
    limits: { timeout_min: count(obj(v.limits).timeout_min, 1440) || 60, stall_min: count(obj(v.limits).stall_min, 1440) || 75 },
  };
}

async function getFeed(ctx) {
  const user = await needUser(ctx);
  const v = await readVault(ctx.env);
  const out = {
    user: { login: user.login },
    feed: v.feed,
    prefs: v.prefs,
    replies: v.replies.slice(0, 60).map(publicReply),
    saved: savedList(v.saved),
    stream: { interests: interestsOf(v.stream) },
    hub: (() => { const h = hubOf(v.hub, v.decisions); if (h) { h.needs = needsOf(v.conductor); h.startHere = startHereOf(v.conductor); h.activity = activityOf(v.conductor); } return h; })(),
    working: { sessions: workingOf(v.working), jobs: v.running || [] },
    projects: parseBoard(v.board),
    done: doneOf(v.done),
    home: homeOf(v.home),
    posted: postedOf(v.posted),
  };
  const etag = `W/"${await digest(JSON.stringify(out))}"`;
  const headers = { etag, ...(await renewal(ctx, user)) };
  if (ctx.request.headers.get('if-none-match') === etag) return json(null, 304, headers);
  return json(out, 200, headers);
}

// ---------- sending to Claude ----------

function replyId(now) {
  const d = new Date(now).toISOString(); // 2026-11-24T15:32:10.123Z → 20261124-153210-ab12cd (no colons: the vault is on Windows too)
  const rand = [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 19).replace(/:/g, '')}-${rand}`;
}

// One line for the ⚡ task's payload. It says only which reply to open: the id, which is made here, and words
// that are written here. Nothing the page sent goes in it, so text from a card (a headline, a mail subject,
// someone's feedback) can never arrive looking like Moo's words. His words and the card they're about stay in
// the reply file, each in its own field.
function fireText(r) {
  // (Fresh feed is the one button that wakes Muse OS: the page re-reads the saved feed and the Stream by itself.)
  if (r.item === 'refresh') return `📰 Muse Feed · ${r.id} · refresh: Moo asked for a fresh feed. Prune what's stale or done and make a fresh one now (Wiki/Projects/Muse Feed.md › Work site), then answer this reply.`;
  // Hub taps (the Hub tab: a step's ✓, a question's pick, a note, a queued Merge) go to the same place, marked so
  // whoever answers does it the Muse Hub way (Notes/Dispatch.md in the vault › Taps from muselabs.app).
  if (/^hub:/.test(r.item)) return `📥 Muse Hub · ${r.id} · ${r.item.split(':')[1] || 'note'}: Moo tapped something on Muse Hub at muselabs.app. His words and what it's about are in the feed's replies/${r.id}.json (only "text" is his; the rest is card text). Do it the Muse Hub way (Notes/Dispatch.md › Taps from muselabs.app), then answer in that file.`;
  // Social taps (the Social tab: OK, the week's OK, changes, posted, skip, new words, a reply, a note) the Social Hub way.
  if (/^social:/.test(r.item)) return socialPing(r);
  return `📰 Muse Feed · ${r.id} · reply: Moo sent something on Muse Feed. His words and what they're about are in the feed's replies/${r.id}.json (only "text" is his; the rest is card text). Answer in that file.`;
}

// ---------- a sign-in is never silent ----------
// Every sign-in pings Muse OS (the ⚡ task) and is noted in the feed's signins/ folder, so one that wasn't Moo
// doesn't go unseen: when, which country Cloudflare saw, and what kind of browser, from fixed lists. No address,
// and nothing the browser said in its own words (anyone can make a browser say anything), so this line can't
// carry a message.
function seenFrom(request) {
  const ua = request.headers.get('user-agent') || '';
  const pick = (list) => (list.find(([re]) => re.test(ua)) || list[list.length - 1])[1];
  const browser = pick([[/\bEdg(?:e|A|iOS)?\//, 'Edge'], [/\bOPR\/|\bOpera\b/, 'Opera'], [/\bSamsungBrowser\//, 'Samsung Internet'], [/\bFirefox\/|\bFxiOS\//, 'Firefox'], [/Chrom(?:e|ium)\/|\bCriOS\//, 'Chrome'], [/\bSafari\//, 'Safari'], [/^/, 'another browser']]);
  const device = pick([[/\biPhone\b/, 'iPhone'], [/\biPad\b/, 'iPad'], [/\bAndroid\b/, 'Android'], [/\bWindows\b/, 'Windows'], [/\bMacintosh\b|\bMac OS X\b/, 'Mac'], [/\bCrOS\b/, 'Chromebook'], [/\bLinux\b/, 'Linux'], [/^/, 'another device']]);
  const cc = request.cf && request.cf.country;
  return { country: typeof cc === 'string' && /^[A-Z0-9]{2}$/.test(cc) ? cc : '??', browser: `${browser} on ${device}` };
}

// Both go out at once and never throw. Neither gets longer than CONFIG.pingWait, so this always ends.
async function noteSignIn(ctx) {
  const at = `${new Date(ctx.now).toISOString().slice(0, 19)}Z`;
  const from = seenFrom(ctx.request);
  const signal = giveUpAfter();
  const saved = (async () => {
    const name = `signins/${at.slice(0, 10)}.json`;
    for (let tries = 0; tries < 3; tries++) {
      const cur = await getFile(ctx.env, name, { signal });
      const was = parseJSON(cur && cur.text);
      const list = [...(was && Array.isArray(was.signins) ? was.signins : []), { at, ...from }].slice(-100);
      try {
        return await putFile(ctx.env, name, `${JSON.stringify({ signins: list }, null, 2)}\n`, 'feed: a sign-in to Muse Feed', cur && cur.sha, { signal });
      } catch (e) {
        if (!(e instanceof HttpError && e.code === 'conflict')) throw e;
      }
    }
  })().catch(() => {}); // the note is a courtesy: a sign-in never fails because of it
  await Promise.all([saved, pingClaude(ctx.env, `📰 Muse Feed · signin · ${at} · ${from.country} · ${from.browser}`, signal)]);
}

// Work that mustn't hold up an answer. Cloudflare keeps the function going for it after the answer has gone
// (ctx.later is its waitUntil), so a slow GitHub or a slow ⚡ task costs a sign-in nothing. Where there's no
// such thing (the tests, another host) the answer waits for it, which is why the work has a time limit.
async function behindTheAnswer(ctx, work) {
  const quiet = Promise.resolve(work).catch(() => {});
  try {
    if (ctx.later) return void ctx.later(quiet);
  } catch {
    // the host wouldn't take it: wait for it here instead
  }
  await quiet;
}

function giveUpAfter(seconds = CONFIG.pingWait) {
  return AbortSignal.timeout(Math.round(seconds * 1000));
}

// When a reply was sent: its id starts with the time this API made it (20261124-153210-…), and `at` says the same.
function sentAt(r) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-/.exec(String(r.id));
  const t = m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : Date.parse(r.at);
  return Number.isFinite(t) ? t : 0;
}

// The send limit, counted from the replies already in the vault (so there's nothing extra to keep, and nothing
// to reset). Says how many seconds until the next send fits, or 0 when this one does.
function sendWait(replies, now, pictures = 0) {
  const sent = replies.map((r) => ({ t: sentAt(r), pictures: picturePaths(r.pictures).length })).filter((s) => s.t > 0 && s.t <= now + 60e3).sort((a, b) => b.t - a.t);
  let wait = 0;
  for (const [seconds, max] of CONFIG.sendLimits) {
    const recent = sent.filter((s) => s.t > now - seconds * 1000);
    if (recent.length >= max) wait = Math.max(wait, Math.ceil((recent[max - 1].t + seconds * 1000 - now) / 1000));
  }
  if (pictures) {
    // Pictures are the heavy part of a send, so they have a day's allowance of their own.
    const day = sent.filter((s) => s.t > now - DAY * 1000);
    let room = CONFIG.picturesPerDay - pictures;
    for (const s of day) {
      room -= s.pictures;
      if (room < 0) { wait = Math.max(wait, Math.ceil((s.t + DAY * 1000 - now) / 1000)); break; }
    }
  }
  return Math.max(0, wait);
}

// True when the ⚡ task took the ping. A ping that gets no answer in CONFIG.pingWait seconds counts as not sent
// (the page then says "saved" instead of "sent", and Muse OS sees it at its next check).
async function pingClaude(env, text, signal) {
  if (!env.FEED_FIRE_TOKEN) return false;
  try {
    const r = await fetch(env.FEED_FIRE_URL || CONFIG.fireUrl, {
      method: 'POST',
      signal: signal || giveUpAfter(),
      headers: {
        authorization: `Bearer ${env.FEED_FIRE_TOKEN}`,
        'anthropic-beta': 'experimental-cc-routine-2026-04-01',
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const MAX_PICTURES = 4;
const MAX_PICTURE_B64 = 3_000_000; // about 2.2 MB of picture; the page shrinks them to 1600 px first

// Pictures pasted or attached in the reply box: checked, then saved next to the reply in the vault.
function takePictures(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > MAX_PICTURES) throw new HttpError(400, 'pictures');
  return list.map((p) => {
    const data = p && typeof p.data === 'string' ? p.data.replace(/\s+/g, '') : '';
    if (!data || data.length > MAX_PICTURE_B64 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError(400, 'pictures');
    const ext = sniffImage(data);
    if (!ext) throw new HttpError(400, 'pictures');
    return { data, ext };
  });
}

async function send(ctx) {
  await needUser(ctx);
  const b = await readBody(ctx.request, MAX_PICTURES * MAX_PICTURE_B64 + 40000);
  const item = clean(b.item, 160) || 'feed';
  const about = clean(b.about, 400);
  const text = clean(b.text, 4000);
  const pics = takePictures(b.pictures);
  if (!text && !pics.length) throw new HttpError(400, 'empty');
  const refresh = item === 'refresh';
  const { replies } = await readVault(ctx.env);
  if (refresh) {
    // One fresh feed at a time: a second tap while Claude's still on the first one doesn't ping again.
    const open = replies.find((r) => r.item === 'refresh' && r.state !== 'done' && Date.parse(r.at) > ctx.now - 15 * 60e3);
    if (open) return json({ reply: publicReply(open), pinged: false, already: true });
  }
  // Before anything is saved or pinged: is this sign-in sending more than Moo ever would?
  const wait = sendWait(replies, ctx.now, pics.length);
  if (wait) return json({ error: 'too_many', wait }, 429, { 'retry-after': String(wait) });
  const id = replyId(ctx.now);
  const pictures = [];
  for (const [i, pic] of pics.entries()) {
    const name = `pictures/${id}-${i + 1}.${pic.ext}`;
    await putFile(ctx.env, name, pic.data, 'feed: a picture from Moo on Muse Feed', null, { base64: true });
    pictures.push(name);
  }
  const reply = { id, at: new Date(ctx.now).toISOString(), item, about, text, from: 'muselabs.app/feed', state: 'sent', note: '', answeredAt: '', ...(pictures.length ? { pictures } : {}) };
  await putFile(
    ctx.env,
    `replies/${reply.id}.json`,
    `${JSON.stringify(reply, null, 2)}\n`,
    refresh ? 'feed: Moo asked for a fresh feed' : 'feed: a reply from Moo on Muse Feed',
  );
  const pinged = await pingClaude(ctx.env, fireText(reply));
  return json({ reply: publicReply({ ...reply, pinged }), pinged });
}

// ---------- ⭐ Needs you: Approve / Deny in place (Dec 18, 2026) ----------
// POST hub/approve { tap: "approve" | "deny", id, repo?, pr?, choice? } records one tap for one
// approval-class item. The allowlist is the current Conductor state itself: the id must be on
// needs_jason right now with class "approval", and the payload used is the STATE's approval, never
// the client's. A repo/pr/choice the client echoes back must match the state's exactly or the tap
// is refused (400 approval_mismatch / bad_choice); a client that sends none gets the state's.
// This endpoint never merges anything: a merge approval merges through POST pr/merge (prs.js,
// passkey + CSRF + the PR's live sha). What this records is the tap itself, the same reply file a
// Hub tap has always written (item "hub:approve:<id>"), so Muse OS sees the verdict in the vault
// and answers in that file. Deny is recorded exactly the same way, with its own text.
async function hubApprove(ctx) {
  await needUser(ctx);
  const b = await readBody(ctx.request);
  const action = b.tap === 'deny' || b.action === 'deny' ? 'deny' : b.tap === 'approve' || b.action === 'approve' ? 'approve' : null;
  const id = typeof b.id === 'string' ? b.id : '';
  if (!action || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) throw new HttpError(400, 'bad_approval');
  const v = await readVault(ctx.env);
  const needs = needsOf(v.conductor);
  const item0 = needs ? needs.find((n) => n.id === id) : null;
  if (!item0 || item0.class !== 'approval' || !item0.approval) throw new HttpError(404, 'not_approval', 'that item is not an approval on the current list');
  const ap = item0.approval;
  if (ap.kind === 'merge') {
    const repo = typeof b.repo === 'string' ? b.repo.trim().split('/').pop() : undefined;
    const pr = b.pr != null ? Number(b.pr) : b.number != null ? Number(b.number) : undefined;
    if ((repo !== undefined && repo !== ap.repo) || (pr !== undefined && pr !== ap.pr)) throw new HttpError(400, 'approval_mismatch', 'the tap does not match the approval in state');
  }
  let choice = '';
  if (action === 'approve' && typeof b.choice === 'string' && b.choice) {
    if (!ap.options || !ap.options.some((o) => o.key === b.choice || o.label === b.choice)) throw new HttpError(400, 'bad_choice', 'that choice is not one of this approval’s options');
    choice = b.choice;
  }
  const wait = sendWait(v.replies, ctx.now, 0);
  if (wait) return json({ error: 'too_many', wait }, 429, { 'retry-after': String(wait) });
  const rid = replyId(ctx.now);
  const text = action === 'deny' ? '✕ Deny' : `✓ Approve${choice ? `: ${choice}` : ''}${ap.kind === 'merge' ? ` · merge ${ap.repo} #${ap.pr}` : ''}`;
  const reply = { id: rid, at: new Date(ctx.now).toISOString(), item: `hub:approve:${id}`, about: clean(`Muse Hub approval: ${item0.title}`, 400), text, from: 'muselabs.app/feed', state: 'sent', note: '', answeredAt: '' };
  await putFile(ctx.env, `replies/${reply.id}.json`, `${JSON.stringify(reply, null, 2)}\n`, 'feed: an approval tap from Moo on Muse Hub');
  const pinged = await pingClaude(ctx.env, fireText(reply));
  return json({ ok: true, recorded: true, action, id, approval: ap, reply: publicReply({ ...reply, pinged }), pinged });
}

// ---------- 👍 / 👎 ----------

async function savePrefs(ctx) {
  await needUser(ctx);
  const b = await readBody(ctx.request);
  const weights = {};
  const given = b.weights && typeof b.weights === 'object' && !Array.isArray(b.weights) ? Object.entries(b.weights) : [];
  for (const [k, v] of given.slice(0, 200)) {
    if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(k)) continue;
    const n = Math.round(Number(v));
    if (Number.isFinite(n) && n !== 0) weights[k] = Math.max(-3, Math.min(5, n));
  }
  const sorted = Object.fromEntries(Object.entries(weights).sort(([a], [b2]) => a.localeCompare(b2)));
  for (let tries = 0; ; tries++) {
    const cur = await getFile(ctx.env, 'prefs.json');
    const was = parseJSON(cur && cur.text);
    if (was && JSON.stringify(was.weights || {}) === JSON.stringify(sorted)) return json({ ok: true, weights: sorted, unchanged: true });
    const content = `${JSON.stringify({ weights: sorted, updated: new Date(ctx.now).toISOString(), from: 'muselabs.app/feed' }, null, 2)}\n`;
    try {
      await putFile(ctx.env, 'prefs.json', content, 'feed: Moo tuned Muse Feed (👍/👎)', cur && cur.sha);
      return json({ ok: true, weights: sorted });
    } catch (e) {
      if (!(e instanceof HttpError && e.code === 'conflict') || tries >= 2) throw e;
    }
  }
}

// ---------- the Stream: real RSS from the sites in stream.js ----------
// Read here, one topic a call, never by Muse OS (no usage). Only the fixed list is ever fetched: the page names a
// topic, never an address.

async function stream(ctx) {
  const user = await needUser(ctx);
  const topic = ctx.url.searchParams.get('t') || '';
  if (!Object.hasOwn(TOPICS, topic)) throw new HttpError(400, 'bad_topic');
  const got = await readTopic(topic, { now: ctx.now, later: ctx.later });
  const items = got && Array.isArray(got.items) ? got.items : [];
  const out = { topic, label: TOPICS[topic].label, at: got ? got.at : ctx.now, items };
  const etag = `W/"${await digest(JSON.stringify([topic, items]))}"`; // (the same stories give the same stamp, whenever they were read)
  const headers = { etag, ...(await renewal(ctx, user)) };
  if (ctx.request.headers.get('if-none-match') === etag) return json(null, 304, headers);
  return json(out, 200, headers);
}

// ---------- a story's picture (Dec 1: "thumbnails on the stream") ----------
// Only the picture of a story the API itself just read (the page names a topic and a story, never an address), only
// over https, only an image (checked by its bytes), at most 2.5 MB and 6 seconds. Cloudflare keeps it a day.
const THUMB = { bytes: 2_500_000, seconds: 6 };
const IMAGE_TYPES = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };
function sniffBytes(b) {
  const is = (...x) => x.every((v, i) => b[i] === v);
  if (is(0xff, 0xd8, 0xff)) return 'jpg';
  if (is(0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (is(0x47, 0x49, 0x46, 0x38)) return 'gif';
  if (is(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70 && b[8] === 0x61 && b[9] === 0x76 && b[10] === 0x69) return 'avif';
  return null;
}
export async function readCapped(r, max) {
  const reader = r.body.getReader();
  const parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(size); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}
const imageResponse = (bytes, ext) => new Response(bytes, { status: 200, headers: {
  'content-type': IMAGE_TYPES[ext], 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'", 'referrer-policy': 'no-referrer',
} });

async function thumb(ctx) {
  await needUser(ctx);
  const topic = ctx.url.searchParams.get('t') || '';
  const id = ctx.url.searchParams.get('id') || '';
  if (!Object.hasOwn(TOPICS, topic) || !STORY_ID.test(id)) throw new HttpError(400, 'bad_story');
  const got = await readTopic(topic, { now: ctx.now, later: ctx.later });
  const story = got && Array.isArray(got.items) ? got.items.find((it) => it.id === id) : null;
  const src = story && httpsUrl(story.image);
  if (!src) throw new HttpError(404, 'no_picture');
  const box = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const key = `https://muselabs.app/feed/api/_thumb/${await digest(src)}`;
  if (box) {
    try {
      const hit = await box.match(key);
      if (hit) { const b = new Uint8Array(await hit.arrayBuffer()); const e = sniffBytes(b); if (e) return imageResponse(b, e); }
    } catch { /* no cache here */ }
  }
  let r;
  try {
    r = await fetch(src, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; MuseFeed/1.0; +https://muselabs.app/feed)', accept: 'image/avif,image/webp,image/*' }, redirect: 'follow', signal: giveUpAfter(THUMB.seconds) });
  } catch { throw new HttpError(502, 'picture'); }
  if (!r.ok || !r.body || !/^https:/i.test(r.url || src)) throw new HttpError(502, 'picture');
  const bytes = await readCapped(r, THUMB.bytes).catch(() => null);
  const ext = bytes && sniffBytes(bytes);
  if (!ext) throw new HttpError(502, 'picture');
  // (Cloudflare's cache won't keep a "private" answer, so its copy says public; only this code ever reads it.)
  if (box) await behindTheAnswer(ctx, box.put(key, new Response(bytes.slice(), { headers: { 'content-type': IMAGE_TYPES[ext], 'cache-control': 'public, max-age=86400' } })));
  return imageResponse(bytes, ext);
}

// ---------- a story's gist, when its feed gave none (Dec 9: "tell me the gist rq… be smart, no usage") ----------
// Opening a story whose feed gave no words (or, for a game story, no game) reads the article's own page once, for
// the description and tags it gives link previews, and Cloudflare keeps what came of it a day. Only a story the API
// itself just read (the page names a topic and a story, never an address), only over https, only HTML, at most
// 600 KB and 6 seconds. No AI: the same plain patterns as the feed's own words.
const PAGE = { bytes: 600_000, seconds: 6 };
async function storyGist(ctx) {
  await needUser(ctx);
  const topic = ctx.url.searchParams.get('t') || '';
  const id = ctx.url.searchParams.get('id') || '';
  if (!Object.hasOwn(TOPICS, topic) || !STORY_ID.test(id)) throw new HttpError(400, 'bad_story');
  const got = await readTopic(topic, { now: ctx.now, later: ctx.later });
  const story = got && Array.isArray(got.items) ? got.items.find((it) => it.id === id) : null;
  if (!story) throw new HttpError(404, 'not_in_stream');
  const answer = (facts) => json({ id, ...facts }, 200, { 'cache-control': 'private, max-age=3600' });
  const src = httpsUrl(story.url);
  if (!src) return answer({});
  const box = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const key = `https://muselabs.app/feed/api/_story/${await digest(src)}?v=1`;
  let page = null;
  if (box) {
    try { const hit = await box.match(key); if (hit) page = await hit.json(); } catch { page = null; }
  }
  if (!page) {
    page = { description: '', tags: [] }; let read = false;
    try {
      const r = await fetch(src, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; MuseFeed/1.0; +https://muselabs.app/feed)', accept: 'text/html,application/xhtml+xml' }, redirect: 'follow', signal: giveUpAfter(PAGE.seconds) });
      if (r.ok && r.body && /^https:/i.test(r.url || src) && /html/i.test(r.headers.get('content-type') || '')) {
        // (only the top of the page matters: the meta tags are in its head)
        const reader = r.body.getReader(); const parts = []; let size = 0;
        for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); size += value.byteLength; if (size >= PAGE.bytes) { reader.cancel().catch(() => {}); break; } }
        const bytes = new Uint8Array(size); let at = 0;
        for (const p of parts) { const take = Math.min(p.byteLength, size - at); bytes.set(p.subarray(0, take), at); at += take; }
        const f = pageFacts(new TextDecoder('utf-8').decode(bytes), plainText);
        page = { description: gistOf(f.description), tags: f.tags.map((t) => plainText(t).slice(0, 60)).filter(Boolean).slice(0, 20) };
        read = true;
      }
    } catch { /* the site didn't answer: the story keeps what its feed said */ }
    // A page that was read is kept a day; one that didn't answer (slow, down, not a page) only ten minutes, so one bad
    // moment doesn't cost the story its gist for the rest of the day.
    if (box) await behindTheAnswer(ctx, box.put(key, new Response(JSON.stringify(page), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${read ? 86400 : 600}` } })));
  }
  const title = story.title;
  const summary = story.summary || (page.description && page.description !== title && !title.startsWith(page.description.replace(/…$/, '')) ? page.description : '');
  const games = story.games || (topic === 'games' ? gamesOf(page.tags, title) : []);
  const when = story.when || releaseOf({ title, summary, time: story.time });
  return answer({ ...(summary ? { summary } : {}), ...(games.length ? { games } : {}), ...(when ? { when } : {}) });
}

// ---------- saved from the Stream ("I can snag one that looks interesting") ----------
// saved.json in the feed's folder, newest first. Only a story the API itself just read can be saved: the page sends
// its id and topic, and the title, link and source are taken from the API's own copy, so nothing the page says
// goes into the vault as a story.
const SAVED_MAX = 100;
const STORY_ID = /^s[0-9a-z]{1,14}$/;
const FEED_IDS = new Set(FEEDS.map((f) => f.id));

function savedList(v) {
  const list = v && Array.isArray(v.saved) ? v.saved : [];
  const out = [];
  for (const s of list) {
    if (!s || !STORY_ID.test(String(s.id)) || !FEED_IDS.has(s.src)) continue;
    const url = httpsUrl(s.url);
    const title = plainText(s.title).slice(0, 200);
    if (!url || !title) continue;
    const feed = FEEDS.find((f) => f.id === s.src);
    out.push({
      id: s.id, src: s.src, name: feed.name, topic: feed.topic, title, summary: plainText(s.summary).slice(0, 240), url,
      time: Number.isFinite(s.time) ? s.time : 0, at: typeof s.at === 'string' ? s.at.slice(0, 30) : '',
    });
    if (out.length >= SAVED_MAX) break;
  }
  return out;
}

// The words Muse OS marks as Moo's in the Stream (stream.json › interests): plain words, a few dozen at most.
function interestsOf(v) {
  const list = v && Array.isArray(v.interests) ? v.interests : [];
  const out = [];
  for (const w of list) {
    const word = plainText(typeof w === 'string' ? w : '').slice(0, 40);
    if (word.length >= 2 && !out.includes(word)) out.push(word);
    if (out.length >= 80) break;
  }
  return out;
}

async function saveStory(ctx) {
  await needUser(ctx);
  const b = await readBody(ctx.request);
  const id = String(b.id || '');
  if (!STORY_ID.test(id)) throw new HttpError(400, 'bad_id');
  const remove = b.remove === true;
  let story = null;
  if (!remove) {
    const topic = String(b.topic || '');
    if (!Object.hasOwn(TOPICS, topic)) throw new HttpError(400, 'bad_topic');
    const find = (got) => (got && Array.isArray(got.items) ? got.items.find((it) => it.id === id) : null);
    story = find(await readTopic(topic, { now: ctx.now, later: ctx.later })) || find(await readTopic(topic, { now: ctx.now, later: ctx.later, fresh: true }));
    if (!story) throw new HttpError(404, 'not_in_stream');
  }
  for (let tries = 0; ; tries++) {
    const cur = await getFile(ctx.env, 'saved.json');
    const was = savedList(parseJSON(cur && cur.text));
    if (!remove) {
      // A sign-in that saves more than anyone would in ten minutes is held off (each save is a change in the vault).
      const recent = was.filter((s) => Date.parse(s.at) > ctx.now - 10 * 60e3).length;
      if (recent >= 30 && !was.some((s) => s.id === id)) return json({ error: 'too_many', wait: 600 }, 429, { 'retry-after': '600' });
    }
    const rest = was.filter((s) => s.id !== id);
    if (remove && rest.length === was.length) return json({ ok: true, saved: was, unchanged: true });
    if (!remove && rest.length < was.length) return json({ ok: true, saved: was, unchanged: true });
    const next = remove ? rest : [{ ...story, at: new Date(ctx.now).toISOString() }, ...rest].slice(0, SAVED_MAX);
    const content = `${JSON.stringify({ saved: next, updated: new Date(ctx.now).toISOString(), from: 'muselabs.app/feed' }, null, 2)}\n`;
    try {
      await putFile(ctx.env, 'saved.json', content, remove ? 'feed: Moo unsaved a story from the Stream' : 'feed: Moo saved a story from the Stream', cur && cur.sha);
      return json({ ok: true, saved: savedList({ saved: next }) });
    } catch (e) {
      if (!(e instanceof HttpError && e.code === 'conflict') || tries >= 2) throw e;
    }
  }
}

