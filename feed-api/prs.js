// Muse Feed › PRs: Moo's open pull requests, and the two taps he makes most (Ready for review, Merge), straight
// from the page with no Claude turn (Moo, Nov 30: "sometimes I just want to refresh or merge or sumn and I feel
// like it's blowing usage").
//
// - The PR key is FEED_GITHUB_PR_TOKEN: a fine-grained token Moo made for his own repos (Pull requests and
//   Contents read and write, Commit statuses and Actions read). It lives only on Cloudflare's production side, like
//   the other FEED_* keys, and only this file sends it anywhere (to api.github.com). The page never sees it.
// - Merge needs a passkey (WebAuthn) on top of the sign-in: a passkey check in the same tap, or one from the last
//   five minutes on that device. A passkey can only be added within 15 minutes of a GitHub sign-in on that device,
//   so a stolen sign-in cookie can't add its own. The public keys sit in the feed's folder (passkeys.json).
// - Every POST here also needs the page's CSRF token (x-feed-csrf, made from the sign-in), on top of the same-origin
//   and JSON-only checks every POST already gets.
// - Every merge, ready-for-review and new passkey is logged in the feed's folder (actions/<date>.json): who, what,
//   when, from which country and kind of browser. That log is also the rate limit, so a stolen sign-in can't merge
//   a pile of PRs: 10 actions in 10 minutes, 40 a day.

import { clean, fromB64url, json, parseJSON, seal, toB64url, unseal, utf8 } from './lib.js';

export const PR_CONFIG = {
  owner: 'jasonmuse', // only his own repos
  unlockSeconds: 5 * 60, // a passkey check covers merges for this long, on that device
  freshSignInSeconds: 15 * 60, // a passkey can only be added this soon after a GitHub sign-in
  challengeSeconds: 3 * 60,
  actionLimits: [[10 * 60, 10], [24 * 3600, 40]], // [seconds, actions]
  listCacheMs: 15e3, // the list is asked of GitHub at most this often (per server)
  maxPasskeys: 10,
  // Working now › builds (Dec 9): what's building right now in these repos (GitHub Actions runs, and Xcode Cloud's
  // check runs on main). Read with the same key, at most every listCacheMs; a repo that refuses is just left out.
  buildRepos: ['muselabs', 'muse-commute'],
};

const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;
const ALGS = { '-7': 'ES256', '-257': 'RS256' };
const dec = new TextDecoder();

// A little per-server limiter for the calls that don't write anything (the durable one is the action log).
const buckets = new Map();
function hit(name, max, perMs, now) {
  const list = (buckets.get(name) || []).filter((t) => t > now - perMs);
  list.push(now);
  buckets.set(name, list);
  return list.length <= max;
}
export function resetLimits() { buckets.clear(); listCache = null; }

// The list holds the 40 changed most recently. issueCount is how many are open in all, so the page can say the real
// number (Dec 30, 2026: the badge read 40 while 72 were open, and nothing said the list was cut short).
const PR_QUERY = `query($q: String!) {
  search(type: ISSUE, query: $q, first: 40) {
    issueCount
    nodes {
      ... on PullRequest {
        id number title url isDraft mergeable updatedAt headRefOid body
        repository { name owner { login } squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}`;

// The pictures, GIFs and videos in a PR's description (Dec 1: "Need the gifs and pics and even videos for the PRs"):
// only ones GitHub itself holds (the PR pictures branch, uploads to GitHub), at most 8. The page never loads them
// from GitHub: GET /feed/api/pr-media hands them over, signed in, one by one.
const MEDIA_MAX = 8;
const VIDEO_EXT = /\.(mp4|webm|mov)(?:$|\?)/i;
export function mediaOf(body) {
  const text = String(body || '').slice(0, 60000);
  const found = [];
  const add = (raw, kind) => {
    let u;
    try { u = new URL(raw.replace(/&amp;/g, '&')); } catch { return; }
    if (u.protocol !== 'https:' || u.username || u.password) return;
    const ok = (u.hostname === 'raw.githubusercontent.com' && u.pathname.startsWith(`/${PR_CONFIG.owner}/`))
      || (u.hostname === 'github.com' && (/^\/user-attachments\/assets\/[0-9a-f-]{20,}$/i.test(u.pathname) || u.pathname.startsWith(`/${PR_CONFIG.owner}/`)))
      || u.hostname === 'user-images.githubusercontent.com' || u.hostname === 'private-user-images.githubusercontent.com';
    if (!ok || found.some((f) => f.url === u.href)) return;
    found.push({ url: u.href, kind: kind || (VIDEO_EXT.test(u.pathname) ? 'video' : 'image') });
  };
  for (const m of text.matchAll(/<(img|video|source)\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)) add(m[2], m[1].toLowerCase() === 'img' ? null : 'video');
  for (const m of text.matchAll(/!\[[^\]]*\]\((https:\/\/[^)\s]+)\)/g)) add(m[1]);
  // A GitHub upload alone on its line is how GitHub shows a video.
  for (const m of text.matchAll(/^\s*(https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{20,})\s*$/gim)) add(m[1], 'video');
  return found.slice(0, MEDIA_MAX);
}
const MEDIA_TYPES = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|quicktime))\b/i;
const MEDIA_BYTES = { image: 12_000_000, video: 40_000_000 };

const CI = { SUCCESS: 'passing', FAILURE: 'failing', ERROR: 'failing', PENDING: 'running', EXPECTED: 'running' };
const MERGEABLE = { MERGEABLE: 'yes', CONFLICTING: 'conflicts', UNKNOWN: 'checking' };
let listCache = null;

function methodsOf(r) {
  const out = [];
  if (r.squashMergeAllowed ?? r.allow_squash_merge) out.push('squash');
  if (r.mergeCommitAllowed ?? r.allow_merge_commit) out.push('merge');
  if (r.rebaseMergeAllowed ?? r.allow_rebase_merge) out.push('rebase');
  return out;
}

export function makePrRoutes(kit) {
  const { HttpError, needUser, sessionKey, getFile, putFile, readBody, seenFrom, apiBase, ghHeaders } = kit;

  const token = (env) => env.FEED_GITHUB_PR_TOKEN;
  function needToken(env) {
    if (!token(env)) throw new HttpError(503, 'pr_setup', 'FEED_GITHUB_PR_TOKEN');
  }
  function prTrouble(status, what) {
    if (status === 401) return new HttpError(503, 'pr_key', 'GitHub refused the PR key');
    if (status === 403) return new HttpError(503, 'pr_key', 'the PR key has no access to that');
    if (status === 404) return new HttpError(404, 'no_pr');
    return new HttpError(502, 'github', `${what} ${status}`);
  }
  async function gh(env, path, init = {}) {
    const r = await fetch(`${apiBase(env)}${path}`, { ...init, headers: ghHeaders(token(env), init.body ? { 'content-type': 'application/json' } : {}) });
    const body = parseJSON(await r.text()) || {};
    return { status: r.status, ok: r.ok, body };
  }

  // ---------- the CSRF token: made from the sign-in, so it changes with every sign-in ----------
  async function csrfFor(ctx, user) {
    const key = await sessionKey(ctx.env);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8(`csrf ${user.id} ${user.iat}`)));
    return toB64url(sig).slice(0, 32);
  }
  async function needCsrf(ctx, user) {
    if (ctx.request.headers.get('x-feed-csrf') !== (await csrfFor(ctx, user))) throw new HttpError(403, 'csrf');
  }

  // ---------- builds running now ----------
  async function builds(env) {
    const out = [];
    await Promise.all(PR_CONFIG.buildRepos.map(async (repo) => {
      try {
        const [runs, checks] = await Promise.all([
          gh(env, `/repos/${PR_CONFIG.owner}/${repo}/actions/runs?status=in_progress&per_page=5`),
          gh(env, `/repos/${PR_CONFIG.owner}/${repo}/commits/HEAD/check-runs?status=in_progress&per_page=5`),
        ]);
        const seen = new Set();
        for (const r of (runs.ok && Array.isArray(runs.body.workflow_runs) ? runs.body.workflow_runs : [])) {
          seen.add(Number(r.id));
          out.push({ repo, title: clean(r.display_title || r.name, 160), what: clean(r.name, 60), started: String(r.run_started_at || r.created_at || ''), url: `https://github.com/${PR_CONFIG.owner}/${repo}/actions/runs/${Number(r.id)}` });
        }
        for (const c of (checks.ok && Array.isArray(checks.body.check_runs) ? checks.body.check_runs : [])) {
          if (c.app && c.app.slug === 'github-actions') continue; // already listed as a run
          const url = typeof c.html_url === 'string' && /^https:\/\/\S+$/.test(c.html_url) ? c.html_url : `https://github.com/${PR_CONFIG.owner}/${repo}`;
          out.push({ repo, title: clean(c.name, 160), what: clean((c.app && c.app.name) || 'build', 60), started: String(c.started_at || ''), url });
        }
      } catch { /* left out */ }
    }));
    return out.sort((a, b) => a.started.localeCompare(b.started)).slice(0, 10);
  }

  // ---------- the list ----------
  async function list(ctx) {
    const user = await needUser(ctx);
    needToken(ctx.env);
    if (!hit('list', 40, 60e3, ctx.now)) return json({ error: 'too_many', wait: 60 }, 429, { 'retry-after': '60' });
    let prs; let total;
    if (listCache && ctx.now - listCache.at < PR_CONFIG.listCacheMs && !ctx.url.searchParams.has('fresh')) ({ prs, total } = listCache);
    else {
      const r = await gh(ctx.env, '/graphql', {
        method: 'POST',
        body: JSON.stringify({ query: PR_QUERY, variables: { q: `is:pr is:open archived:false user:${PR_CONFIG.owner} sort:updated-desc` } }),
      });
      if (!r.ok) throw prTrouble(r.status, 'list');
      const nodes = r.body.data && r.body.data.search && Array.isArray(r.body.data.search.nodes) ? r.body.data.search.nodes : null;
      if (!nodes) throw new HttpError(503, 'pr_key', 'GitHub didn’t list the pull requests');
      prs = nodes.filter((n) => n && n.repository && n.repository.owner && n.repository.owner.login === PR_CONFIG.owner && REPO.test(n.repository.name)).map((n) => {
        const roll = n.commits && n.commits.nodes && n.commits.nodes[0] && n.commits.nodes[0].commit && n.commits.nodes[0].commit.statusCheckRollup;
        return {
          repo: n.repository.name,
          number: Number(n.number),
          title: clean(n.title, 300),
          url: `https://github.com/${PR_CONFIG.owner}/${n.repository.name}/pull/${Number(n.number)}`,
          draft: !!n.isDraft,
          ci: roll ? CI[roll.state] || 'none' : 'none',
          mergeable: MERGEABLE[n.mergeable] || 'checking',
          sha: SHA.test(n.headRefOid || '') ? n.headRefOid : '',
          methods: methodsOf(n.repository),
          updated: String(n.updatedAt || ''),
          media: mediaOf(n.body).map((m) => m.kind),
        };
      });
      const count = Number(r.body.data.search.issueCount);
      total = Number.isInteger(count) && count > prs.length ? count : prs.length; // never fewer than the list shows
      listCache = { at: ctx.now, prs, total, builds: await builds(ctx.env) };
    }
    const keys = await passkeys(ctx.env);
    return json({
      prs,
      total,
      builds: (listCache && listCache.builds) || [],
      at: listCache ? listCache.at : ctx.now,
      csrf: await csrfFor(ctx, user),
      passkeys: keys.map((k) => k.id),
      unlocked: await unlockedUntil(ctx, user),
      canAddPasskey: ctx.now / 1000 - user.iat < PR_CONFIG.freshSignInSeconds,
    });
  }

  // ---------- the action log (and the rate limit) ----------
  const logName = (now) => `actions/${new Date(now).toISOString().slice(0, 10)}.json`;
  async function readLog(ctx) {
    const cur = await getFile(ctx.env, logName(ctx.now));
    const was = parseJSON(cur && cur.text);
    return { cur, actions: was && Array.isArray(was.actions) ? was.actions : [] };
  }
  function actionWait(actions, now) {
    const times = actions.map((a) => Date.parse(a.at)).filter((t) => Number.isFinite(t) && t <= now + 60e3).sort((a, b) => b - a);
    let wait = 0;
    for (const [seconds, max] of PR_CONFIG.actionLimits) {
      const recent = times.filter((t) => t > now - seconds * 1000);
      if (recent.length >= max) wait = Math.max(wait, Math.ceil((recent[max - 1] + seconds * 1000 - now) / 1000));
    }
    return wait;
  }
  async function writeLog(ctx, user, entry, first) {
    const line = { at: new Date(ctx.now).toISOString(), who: user.login || String(user.id), ...entry, ...seenFrom(ctx.request) };
    let got = first;
    for (let tries = 0; tries < 3; tries++) {
      if (!got) got = await readLog(ctx);
      const content = `${JSON.stringify({ actions: [...got.actions, line].slice(-500) }, null, 2)}\n`;
      try {
        await putFile(ctx.env, logName(ctx.now), content, `feed: ${entry.what} from Muse Feed`, got.cur && got.cur.sha);
        return true;
      } catch (e) {
        if (!(e instanceof HttpError && e.code === 'conflict')) return false;
        got = null;
      }
    }
    return false;
  }
  async function gate(ctx, user) {
    const log = await readLog(ctx);
    const wait = actionWait(log.actions, ctx.now);
    if (wait) throw Object.assign(new HttpError(429, 'too_many'), { wait });
    return log;
  }

  function target(b) {
    const repo = String(b.repo || '');
    const number = Number(b.number);
    if (!REPO.test(repo) || /^\.+$/.test(repo) || !Number.isInteger(number) || number < 1 || number > 999999) throw new HttpError(400, 'bad_pr');
    return { repo, number, path: `/repos/${PR_CONFIG.owner}/${encodeURIComponent(repo)}` };
  }
  async function openPr(ctx, t) {
    const r = await gh(ctx.env, `${t.path}/pulls/${t.number}`);
    if (!r.ok) throw prTrouble(r.status, 'pull');
    const p = r.body;
    if (p.state !== 'open' || p.merged) throw new HttpError(409, 'not_open', p.merged ? 'already merged' : 'closed');
    return p;
  }

  // ---------- Ready for review ----------
  async function ready(ctx) {
    const user = await needUser(ctx);
    await needCsrf(ctx, user);
    needToken(ctx.env);
    const t = target(await readBody(ctx.request));
    const log = await gate(ctx, user);
    const p = await openPr(ctx, t);
    const what = { what: 'ready-for-review', repo: `${PR_CONFIG.owner}/${t.repo}`, number: t.number, title: clean(p.title, 200) };
    if (!p.draft) return json({ ok: true, already: true });
    const r = await gh(ctx.env, '/graphql', {
      method: 'POST',
      body: JSON.stringify({ query: 'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }', variables: { id: String(p.node_id || '') } }),
    });
    const done = r.ok && r.body.data && r.body.data.markPullRequestReadyForReview;
    const logged = await writeLog(ctx, user, { ...what, ok: !!done, ...(done ? {} : { error: r.ok ? 'GitHub said no' : `HTTP ${r.status}` }) }, log);
    listCache = null;
    if (!done) throw r.ok ? new HttpError(502, 'github', 'ready') : prTrouble(r.status, 'ready');
    return json({ ok: true, logged });
  }

  // ---------- passkeys ----------
  async function passkeys(env) {
    const cur = await getFile(env, 'passkeys.json');
    const v = parseJSON(cur && cur.text);
    const list = v && Array.isArray(v.passkeys) ? v.passkeys : [];
    return list.filter((k) => k && typeof k.id === 'string' && /^[A-Za-z0-9_-]{16,1400}$/.test(k.id) && typeof k.key === 'string' && ALGS[String(k.alg)]);
  }
  async function unlockedUntil(ctx, user) {
    const u = await unseal(await sessionKey(ctx.env), ctx.cookies.get('mf_u'));
    return u && u.t === 'u' && u.id === user.id && u.iat === user.iat && u.exp * 1000 > ctx.now ? u.exp * 1000 : 0;
  }
  const cookieOpts = (maxAge) => ({ path: '/feed/api', maxAge });

  async function challenge(ctx) {
    const user = await needUser(ctx);
    await needCsrf(ctx, user);
    if (!hit('challenge', 20, 60e3, ctx.now)) return json({ error: 'too_many', wait: 60 }, 429, { 'retry-after': '60' });
    const b = await readBody(ctx.request);
    const purpose = b.purpose === 'register' ? 'register' : 'merge';
    if (purpose === 'register' && ctx.now / 1000 - user.iat >= PR_CONFIG.freshSignInSeconds) throw new HttpError(403, 'fresh_signin');
    const ch = toB64url(crypto.getRandomValues(new Uint8Array(32)));
    const exp = Math.floor(ctx.now / 1000) + PR_CONFIG.challengeSeconds;
    const sealed = await seal(await sessionKey(ctx.env), { t: 'c', id: user.id, p: purpose, ch, exp });
    const keys = await passkeys(ctx.env);
    return json({
      challenge: ch,
      rpId: ctx.url.hostname,
      user: { id: toB64url(utf8(`muse-feed ${user.id}`)), name: user.login || 'moo', displayName: 'Moo (Muse Feed)' },
      allow: keys.map((k) => k.id),
    }, 200, { 'set-cookie': kit.cookie('mf_c', sealed, cookieOpts(PR_CONFIG.challengeSeconds)) });
  }
  async function takeChallenge(ctx, user, purpose) {
    const c = await unseal(await sessionKey(ctx.env), ctx.cookies.get('mf_c'));
    if (!c || c.t !== 'c' || c.id !== user.id || c.p !== purpose || c.exp * 1000 <= ctx.now) throw new HttpError(403, 'passkey', 'the passkey check ran out; try again');
    return c.ch;
  }
  function clientData(b64, type, ch, ctx) {
    let cd;
    try { cd = JSON.parse(dec.decode(fromB64url(String(b64 || '')))); } catch { cd = null; }
    if (!cd || cd.type !== type || cd.challenge !== ch || cd.origin !== ctx.url.origin || cd.crossOrigin === true) throw new HttpError(403, 'passkey', 'that passkey answer isn’t for this page');
  }
  async function importKey(k) {
    const der = fromB64url(k.key);
    if (String(k.alg) === '-7') return crypto.subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.importKey('spki', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  }

  async function register(ctx) {
    const user = await needUser(ctx);
    await needCsrf(ctx, user);
    if (!hit('register', 5, 10 * 60e3, ctx.now)) return json({ error: 'too_many', wait: 600 }, 429, { 'retry-after': '600' });
    if (ctx.now / 1000 - user.iat >= PR_CONFIG.freshSignInSeconds) throw new HttpError(403, 'fresh_signin');
    const b = await readBody(ctx.request);
    const ch = await takeChallenge(ctx, user, 'register');
    clientData(b.clientDataJSON, 'webauthn.create', ch, ctx);
    const k = { id: String(b.id || ''), alg: Number(b.alg), key: String(b.publicKey || '') };
    if (!/^[A-Za-z0-9_-]{16,1400}$/.test(k.id) || !ALGS[String(k.alg)] || !/^[A-Za-z0-9_-]{40,2000}$/.test(k.key)) throw new HttpError(400, 'passkey', 'that passkey isn’t a kind this page knows');
    try { await importKey(k); } catch { throw new HttpError(400, 'passkey', 'that passkey isn’t a kind this page knows'); }
    const log = await gate(ctx, user);
    const device = seenFrom(ctx.request).browser;
    for (let tries = 0; ; tries++) {
      const cur = await getFile(ctx.env, 'passkeys.json');
      const v = parseJSON(cur && cur.text);
      const was = v && Array.isArray(v.passkeys) ? v.passkeys : [];
      const next = [...was.filter((x) => x && x.id !== k.id), { ...k, device, at: new Date(ctx.now).toISOString() }].slice(-PR_CONFIG.maxPasskeys);
      try {
        await putFile(ctx.env, 'passkeys.json', `${JSON.stringify({ passkeys: next }, null, 2)}\n`, 'feed: a passkey for Muse Feed merges', cur && cur.sha);
        break;
      } catch (e) {
        if (!(e instanceof HttpError && e.code === 'conflict') || tries >= 2) throw e;
      }
    }
    const logged = await writeLog(ctx, user, { what: 'passkey-added', device, ok: true }, log);
    return json({ ok: true, id: k.id, logged }, 200, { 'set-cookie': kit.cookie('mf_c', '', cookieOpts(0)) });
  }

  // The signature in a WebAuthn ES256 answer is DER; Web Crypto wants the two numbers side by side.
  function derToRaw(der) {
    if (der[0] !== 0x30) throw new Error('der');
    let i = 2;
    const int = () => {
      if (der[i] !== 0x02) throw new Error('der');
      const len = der[i + 1];
      let v = der.slice(i + 2, i + 2 + len);
      i += 2 + len;
      while (v.length > 32 && v[0] === 0) v = v.slice(1);
      if (v.length > 32) throw new Error('der');
      const out = new Uint8Array(32);
      out.set(v, 32 - v.length);
      return out;
    };
    const r = int();
    const s = int();
    const raw = new Uint8Array(64);
    raw.set(r, 0);
    raw.set(s, 32);
    return raw;
  }

  async function checkAssertion(ctx, user, a) {
    if (!a || typeof a !== 'object') throw new HttpError(403, 'passkey_needed');
    const ch = await takeChallenge(ctx, user, 'merge');
    clientData(a.clientDataJSON, 'webauthn.get', ch, ctx);
    const keys = await passkeys(ctx.env);
    const k = keys.find((x) => x.id === a.id);
    if (!k) throw new HttpError(403, 'passkey', 'that passkey isn’t one of yours here');
    let ad, cdj, sig;
    try {
      ad = fromB64url(String(a.authenticatorData || ''));
      cdj = fromB64url(String(a.clientDataJSON || ''));
      sig = fromB64url(String(a.signature || ''));
    } catch { throw new HttpError(403, 'passkey', 'that passkey answer is broken'); }
    if (ad.length < 37) throw new HttpError(403, 'passkey', 'that passkey answer is broken');
    const rp = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(ctx.url.hostname)));
    if (!rp.every((x, i) => ad[i] === x)) throw new HttpError(403, 'passkey', 'that passkey is for another site');
    const flags = ad[32];
    if (!(flags & 0x01) || !(flags & 0x04)) throw new HttpError(403, 'passkey', 'the passkey didn’t check it was you');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', cdj));
    const signed = new Uint8Array(ad.length + hash.length);
    signed.set(ad, 0);
    signed.set(hash, ad.length);
    let ok = false;
    try {
      const key = await importKey(k);
      ok = String(k.alg) === '-7'
        ? await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(sig), signed)
        : await crypto.subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, sig, signed);
    } catch { ok = false; }
    if (!ok) throw new HttpError(403, 'passkey', 'the passkey’s signature didn’t check out');
  }

  // ---------- Merge ----------
  async function merge(ctx) {
    const user = await needUser(ctx);
    await needCsrf(ctx, user);
    needToken(ctx.env);
    const b = await readBody(ctx.request);
    const t = target(b);
    const sha = String(b.sha || '');
    if (!SHA.test(sha)) throw new HttpError(400, 'bad_pr');
    const headers = {};
    if (!(await unlockedUntil(ctx, user))) {
      await checkAssertion(ctx, user, b.passkey);
      const exp = Math.floor(ctx.now / 1000) + PR_CONFIG.unlockSeconds;
      headers['set-cookie'] = [
        kit.cookie('mf_c', '', cookieOpts(0)),
        kit.cookie('mf_u', await seal(await sessionKey(ctx.env), { t: 'u', id: user.id, iat: user.iat, exp }), cookieOpts(PR_CONFIG.unlockSeconds)),
      ];
    }
    const log = await gate(ctx, user);
    const p = await openPr(ctx, t);
    const what = { what: 'merge', repo: `${PR_CONFIG.owner}/${t.repo}`, number: t.number, title: clean(p.title, 200), sha };
    if (p.draft) throw new HttpError(409, 'draft');
    if (p.head && p.head.sha !== sha) throw new HttpError(409, 'moved', 'the PR changed since you looked; check it again');
    const repo = await gh(ctx.env, t.path);
    const allowed = repo.ok ? methodsOf(repo.body) : [];
    const tryList = allowed.length ? allowed : ['squash', 'merge', 'rebase'];
    let r = null; let method = '';
    for (const m of tryList) {
      method = m;
      r = await gh(ctx.env, `${t.path}/pulls/${t.number}/merge`, { method: 'PUT', body: JSON.stringify({ merge_method: m, sha }) });
      if (r.ok || allowed.length || r.status !== 405 || !/not allowed/i.test(String(r.body.message || ''))) break;
    }
    const merged = !!(r && r.ok && r.body.merged);
    const why = merged ? '' : clean(String(r && r.body.message || ''), 200) || `HTTP ${r && r.status}`;
    const logged = await writeLog(ctx, user, { ...what, method, ok: merged, ...(merged ? { commit: String(r.body.sha || '').slice(0, 40) } : { error: why }) }, log);
    listCache = null;
    if (merged) return json({ ok: true, method, logged }, 200, headers);
    if (r && (r.status === 405 || r.status === 409)) return json({ error: 'not_mergeable', detail: why }, 409, headers);
    const e = prTrouble(r ? r.status : 502, 'merge');
    return json({ error: e.code, ...(e.detail ? { detail: e.detail } : {}) }, e.status, headers);
  }

  // ---------- a PR's pictures and videos ----------
  // Asked again from the PR itself (the page names a PR and a number, never an address). The PR key goes only to
  // GitHub's own addresses; a hop to GitHub's file storage goes without it. Videos answer in ranges, so iPhones play them.
  function slice(bytes, type, range) {
    const head = { 'content-type': type, 'cache-control': 'private, max-age=86400', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'", 'referrer-policy': 'no-referrer' };
    const m = /^bytes=(\d*)-(\d*)$/.exec(range || '');
    if (!m || (!m[1] && !m[2])) return new Response(bytes, { status: 200, headers: { ...head, 'content-length': String(bytes.length) } });
    let start = m[1] ? Number(m[1]) : Math.max(0, bytes.length - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), bytes.length - 1) : bytes.length - 1;
    if (start >= bytes.length || start > end) return new Response(null, { status: 416, headers: { ...head, 'content-range': `bytes */${bytes.length}` } });
    return new Response(bytes.subarray(start, end + 1), { status: 206, headers: { ...head, 'content-range': `bytes ${start}-${end}/${bytes.length}`, 'content-length': String(end - start + 1) } });
  }
  async function media(ctx) {
    await needUser(ctx);
    needToken(ctx.env);
    if (!hit('media', 240, 60e3, ctx.now)) return json({ error: 'too_many', wait: 60 }, 429, { 'retry-after': '60' });
    const t = target({ repo: ctx.url.searchParams.get('repo'), number: ctx.url.searchParams.get('n') });
    const i = Number(ctx.url.searchParams.get('i'));
    if (!Number.isInteger(i) || i < 0 || i >= MEDIA_MAX) throw new HttpError(400, 'bad_media');
    const range = ctx.request.headers.get('range');
    const box = typeof caches !== 'undefined' && caches.default ? caches.default : null;
    const p = await gh(ctx.env, `${t.path}/pulls/${t.number}`);
    if (!p.ok) throw prTrouble(p.status, 'pull');
    const item = mediaOf(p.body.body)[i];
    if (!item) throw new HttpError(404, 'no_media');
    const key = `https://muselabs.app/feed/api/_prmedia/${await kit.digest(item.url)}`;
    if (box) {
      try {
        const got = await box.match(key);
        if (got) return slice(new Uint8Array(await got.arrayBuffer()), got.headers.get('content-type'), range);
      } catch { /* no cache here */ }
    }
    let url = item.url; let r = null;
    for (let hops = 0; hops < 4; hops++) {
      const own = /^https:\/\/(github\.com|raw\.githubusercontent\.com)\//.test(url);
      r = await fetch(url, { redirect: 'manual', signal: kit.giveUpAfter(25), headers: { 'user-agent': 'muse-feed (muselabs.app/feed)', ...(own ? { authorization: `Bearer ${token(ctx.env)}` } : {}) } }).catch(() => null);
      if (!r) throw new HttpError(502, 'media');
      if (r.status < 300 || r.status >= 400) break;
      const next = r.headers.get('location');
      if (!next) break;
      url = new URL(next, url).href;
      if (!url.startsWith('https://')) throw new HttpError(502, 'media');
    }
    const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!r.ok || !r.body || !MEDIA_TYPES.test(type)) throw new HttpError(502, 'media');
    const bytes = await kit.readCapped(r, MEDIA_BYTES[type.startsWith('video/') ? 'video' : 'image']).catch(() => null);
    if (!bytes) throw new HttpError(502, 'media');
    if (box) await kit.behindTheAnswer(ctx, box.put(key, new Response(bytes.slice(), { headers: { 'content-type': type, 'cache-control': 'public, max-age=86400' } })));
    return slice(bytes, type, range);
  }

  return { 'GET pr-media': media, 'GET prs': list, 'POST pr/ready': ready, 'POST pr/merge': merge, 'POST passkey/challenge': challenge, 'POST passkey/register': register };
}
