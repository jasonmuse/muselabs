// Tests for Muse Feed's PRs panel (prs.js): the list, Ready for review, Merge behind a passkey, the log and the limits.
// A pretend GitHub, and a real passkey made here (an ES256 key pair, signing like an authenticator does).
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { handle } from '../index.js';
import { deriveKey, seal, toB64url, fromB64url, utf8 } from '../lib.js';
import { resetLimits } from '../prs.js';

const ORIGIN = 'https://muselabs.app';
const ENV = { FEED_GITHUB_TOKEN: 'vault-token', FEED_GITHUB_CLIENT_ID: 'client-123', FEED_GITHUB_PR_TOKEN: 'pr-token' };
const MOO = 146852983;
const SHA = 'a'.repeat(40);
const T0 = Date.UTC(2026, 11, 1, 15, 0, 0);
const BODY = 'Pictures\n<img src="https://raw.githubusercontent.com/jasonmuse/muselabs/pr-media/x/1.gif" width="300">\n![a](https://evil.example/x.png)\n![b](https://raw.githubusercontent.com/other/repo/main/y.png)\nhttps://github.com/user-attachments/assets/0123456789abcdef0123456789abcdef\n';
const GIF = Buffer.from('GIF89a-a-tiny-picture');
const VIDEO = Buffer.from('0123456789'.repeat(10));

function fakeGitHub() {
  const files = new Map();
  const calls = [];
  const state = { draft: true, sha: SHA, merged: false, allow: { allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: false } };
  let shaN = 0;
  const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers || {});
    const body = init.body == null ? '' : String(init.body);
    calls.push({ method, url: url.href, auth: headers.get('authorization'), body });
    // PR media: a picture on the PR pictures branch, and a GitHub upload that hops to GitHub's file storage.
    if (url.hostname === 'raw.githubusercontent.com') { assert.equal(headers.get('authorization'), 'Bearer pr-token'); return new Response(GIF, { status: 200, headers: { 'content-type': 'image/gif' } }); }
    if (url.href === 'https://github.com/user-attachments/assets/0123456789abcdef0123456789abcdef') { assert.equal(init.redirect, 'manual'); return new Response(null, { status: 302, headers: { location: 'https://objects.example/video.mp4?sig=1' } }); }
    if (url.hostname === 'objects.example') { assert.equal(headers.get('authorization'), null); return new Response(VIDEO, { status: 200, headers: { 'content-type': 'video/mp4' } }); }
    const vault = '/repos/jasonmuse/muse-os/contents/Notes/Muse%20Feed/';
    if (url.pathname.startsWith(vault)) {
      assert.equal(headers.get('authorization'), 'Bearer vault-token'); // the log and the passkeys go with the vault key
      const name = decodeURIComponent(url.pathname.slice(vault.length));
      const f = files.get(name);
      if (method === 'GET') return f ? reply({ sha: f.sha, content: Buffer.from(f.text).toString('base64') }) : reply({ message: 'Not Found' }, 404);
      const p = JSON.parse(body);
      if ((f && p.sha !== f.sha) || (!f && p.sha)) return reply({ message: 'sha mismatch' }, 409);
      files.set(name, { text: Buffer.from(p.content, 'base64').toString('utf8'), sha: `sha${++shaN}` });
      return reply({}, 201);
    }
    assert.equal(headers.get('authorization'), 'Bearer pr-token'); // everything else on GitHub goes with the PR key only
    if (url.href === 'https://api.github.com/graphql') {
      const q = JSON.parse(body);
      if (q.query.includes('markPullRequestReadyForReview')) { state.draft = false; return reply({ data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } }); }
      assert.match(q.variables.q, /user:jasonmuse/);
      return reply({ data: { search: { ...(state.count === undefined ? {} : { issueCount: state.count }), nodes: [
        { id: 'PR_1', number: 18, title: 'A PR', url: 'x', isDraft: state.draft, mergeable: 'MERGEABLE', updatedAt: '2026-12-01T00:00:00Z', headRefOid: SHA, body: BODY,
          repository: { name: 'muselabs', owner: { login: 'jasonmuse' }, squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: false },
          commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] } },
        { id: 'PR_2', number: 3, title: 'Someone else’s', isDraft: false, mergeable: 'MERGEABLE', headRefOid: SHA, repository: { name: 'x', owner: { login: 'other' } }, commits: { nodes: [] } },
      ] } } });
    }
    if (url.pathname === '/repos/jasonmuse/muselabs/actions/runs') return reply({ workflow_runs: [{ id: 7, name: 'Deploy', display_title: 'Hub calm', run_started_at: '2026-12-09T17:00:00Z' }] });
    if (url.pathname === '/repos/jasonmuse/muselabs/commits/HEAD/check-runs') return reply({ check_runs: [{ name: 'deploy', app: { slug: 'github-actions' } }] });
    if (url.pathname === '/repos/jasonmuse/muse-commute/actions/runs') return reply({ message: 'nope' }, 403);
    if (url.pathname === '/repos/jasonmuse/muse-commute/commits/HEAD/check-runs') return reply({ check_runs: [{ name: 'Xcode Cloud · Build 116', app: { slug: 'xcode-cloud', name: 'Xcode Cloud' }, started_at: '2026-12-09T17:05:00Z', html_url: 'https://appstoreconnect.apple.com/x' }] });
    if (url.pathname === '/repos/jasonmuse/muselabs/pulls/18' && method === 'GET') return reply({ state: state.merged ? 'closed' : 'open', merged: state.merged, draft: state.draft, title: 'A PR', node_id: 'PR_1', head: { sha: state.sha }, body: BODY });
    if (url.pathname === '/repos/jasonmuse/muselabs' && method === 'GET') return reply(state.allow);
    if (url.pathname === '/repos/jasonmuse/muselabs/pulls/18/merge' && method === 'PUT') {
      const p = JSON.parse(body);
      assert.equal(p.sha, SHA);
      state.merged = true; state.mergedWith = p.merge_method;
      return reply({ merged: true, sha: 'b'.repeat(40) });
    }
    throw new Error(`unexpected fetch ${method} ${url.href}`);
  };
  return { files, calls, state, fetch };
}

let gh;
test.beforeEach(() => { gh = fakeGitHub(); globalThis.fetch = gh.fetch; resetLimits(); });

const sessionCookie = async (iat) => seal(await deriveKey('vault-token', 'muse-feed session v1'), { t: 's', id: MOO, login: 'jasonmuse', iat: Math.floor(iat / 1000), exp: Math.floor(iat / 1000) + 90 * 86400 });

async function call(method, path, { body, cookies = {}, headers = {}, now = T0, env = ENV, origin = ORIGIN } = {}) {
  const h = new Headers(headers);
  if (method === 'POST') { h.set('origin', origin); h.set('content-type', 'application/json'); }
  h.set('cookie', Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '));
  const res = await handle(new Request(`${ORIGIN}/feed/api/${path}`, { method, headers: h, body: body == null ? undefined : JSON.stringify(body) }), env, { now });
  const jar = {};
  for (const c of res.headers.getSetCookie()) { const kv = c.split(';')[0]; const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, jar };
}

// A passkey, made here, answering like a phone's authenticator would.
async function makePasskey() {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const spki = new Uint8Array(await webcrypto.subtle.exportKey('spki', pair.publicKey));
  return { pair, id: toB64url(webcrypto.getRandomValues(new Uint8Array(20))), publicKey: toB64url(spki) };
}
const clientData = (type, challenge, origin = ORIGIN) => toB64url(utf8(JSON.stringify({ type, challenge, origin })));
function rawToDer(raw) {
  const int = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = b.slice(i); if (v[0] & 0x80) v = Uint8Array.of(0, ...v); return [0x02, v.length, ...v]; };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return Uint8Array.of(0x30, body.length, ...body);
}
async function assertion(pk, challenge, { flags = 0x05, host = 'muselabs.app', origin = ORIGIN } = {}) {
  const rp = new Uint8Array(await webcrypto.subtle.digest('SHA-256', utf8(host)));
  const ad = Uint8Array.of(...rp, flags, 0, 0, 0, 0);
  const cdj = clientData('webauthn.get', challenge, origin);
  const hash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', fromB64url(cdj)));
  const raw = new Uint8Array(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pk.pair.privateKey, Uint8Array.of(...ad, ...hash)));
  return { id: pk.id, clientDataJSON: cdj, authenticatorData: toB64url(ad), signature: toB64url(rawToDer(raw)) };
}

async function signedIn(iat = T0 - 60e3) {
  const mf_s = await sessionCookie(iat);
  const list = await call('GET', 'prs', { cookies: { mf_s } });
  assert.equal(list.status, 200);
  return { mf_s, csrf: list.json.csrf, list: list.json };
}
async function register(s, pk) {
  const ch = await call('POST', 'passkey/challenge', { cookies: { mf_s: s.mf_s }, headers: { 'x-feed-csrf': s.csrf }, body: { purpose: 'register' } });
  assert.equal(ch.status, 200);
  const r = await call('POST', 'passkey/register', {
    cookies: { mf_s: s.mf_s, mf_c: ch.jar.mf_c }, headers: { 'x-feed-csrf': s.csrf },
    body: { id: pk.id, alg: -7, publicKey: pk.publicKey, clientDataJSON: clientData('webauthn.create', ch.json.challenge) },
  });
  return r;
}
async function mergeChallenge(s) {
  const ch = await call('POST', 'passkey/challenge', { cookies: { mf_s: s.mf_s }, headers: { 'x-feed-csrf': s.csrf }, body: { purpose: 'merge' } });
  assert.equal(ch.status, 200);
  return ch;
}
const logOf = () => JSON.parse(gh.files.get('actions/2026-12-01.json').text).actions;

test('the list needs a sign-in, and without the PR key it says so (only the panel is off)', async () => {
  assert.equal((await call('GET', 'prs')).status, 401);
  const mf_s = await sessionCookie(T0 - 60e3);
  const r = await call('GET', 'prs', { cookies: { mf_s }, env: { ...ENV, FEED_GITHUB_PR_TOKEN: '' } });
  assert.equal(r.status, 503);
  assert.equal(r.json.error, 'pr_setup');
});

test('the list: only his repos, with draft, CI, mergeable, the merge methods and a GitHub link', async () => {
  const { list } = await signedIn();
  assert.equal(list.prs.length, 1);
  assert.deepEqual(list.prs[0], { repo: 'muselabs', number: 18, title: 'A PR', url: 'https://github.com/jasonmuse/muselabs/pull/18', draft: true, ci: 'passing', mergeable: 'yes', sha: SHA, methods: ['squash'], updated: '2026-12-01T00:00:00Z', media: ['image', 'video'] });
  assert.equal(typeof list.csrf, 'string');
  assert.deepEqual(list.passkeys, []);
  assert.equal(list.canAddPasskey, true);
  assert.deepEqual(list.builds.map((b) => [b.repo, b.title, b.what, b.url]), [
    ['muselabs', 'Hub calm', 'Deploy', 'https://github.com/jasonmuse/muselabs/actions/runs/7'],
    ['muse-commute', 'Xcode Cloud · Build 116', 'Xcode Cloud', 'https://appstoreconnect.apple.com/x'],
  ]);
});

test('the list says how many are open in all: GitHub hands over the 40 changed most recently, and there can be more', async () => {
  // Dec 30, 2026: the badge read 40 while 72 were open, and nothing said the list under it was a part.
  gh.state.count = 72;
  const more = (await signedIn()).list;
  assert.equal(more.prs.length, 1);
  assert.equal(more.total, 72);
  // the same answer from the 15-second cache
  assert.equal((await signedIn()).list.total, 72);
  // a count GitHub left out, or one smaller than the list it sent (someone else's PR is dropped from the list, never
  // the other way round): the list's own length, never a number that says fewer are open than are shown
  for (const odd of [undefined, 0, -3, 0.5, 'many', null]) {
    resetLimits();
    if (odd === undefined) delete gh.state.count; else gh.state.count = odd;
    assert.equal((await signedIn()).list.total, 1, `count ${String(odd)}`);
  }
});

test('every POST needs the CSRF token from the sign-in, on top of same origin', async () => {
  const s = await signedIn();
  assert.equal((await call('POST', 'pr/ready', { cookies: { mf_s: s.mf_s }, body: { repo: 'muselabs', number: 18 } })).status, 403);
  assert.equal((await call('POST', 'pr/ready', { cookies: { mf_s: s.mf_s }, headers: { 'x-feed-csrf': 'nope' }, body: { repo: 'muselabs', number: 18 } })).json.error, 'csrf');
  assert.equal((await call('POST', 'pr/ready', { cookies: { mf_s: s.mf_s }, headers: { 'x-feed-csrf': s.csrf }, origin: 'https://evil.example', body: { repo: 'muselabs', number: 18 } })).json.error, 'wrong_origin');
  assert.equal(gh.files.size, 0);
});

test('Ready for review marks the PR ready and logs who, what, when', async () => {
  const s = await signedIn();
  const r = await call('POST', 'pr/ready', { cookies: { mf_s: s.mf_s }, headers: { 'x-feed-csrf': s.csrf }, body: { repo: 'muselabs', number: 18 } });
  assert.equal(r.status, 200);
  assert.equal(gh.state.draft, false);
  const [line] = logOf();
  assert.equal(line.what, 'ready-for-review');
  assert.equal(line.who, 'jasonmuse');
  assert.equal(line.repo, 'jasonmuse/muselabs');
  assert.equal(line.number, 18);
  assert.equal(line.at, new Date(T0).toISOString());
});

test('only his repos: a bad repo name is refused before GitHub hears of it', async () => {
  const s = await signedIn();
  gh.calls.length = 0;
  for (const repo of ['../other', 'a/b', '', '..']) {
    const r = await call('POST', 'pr/ready', { cookies: { mf_s: s.mf_s }, headers: { 'x-feed-csrf': s.csrf }, body: { repo, number: 18 } });
    assert.equal(r.status, 400);
  }
  assert.equal(gh.calls.filter((c) => !c.url.includes('/contents/')).length, 0);
});

test('Merge without a passkey is refused, and nothing is merged', async () => {
  gh.state.draft = false;
  const s = await signedIn();
  const r = await call('POST', 'pr/merge', { cookies: { mf_s: s.mf_s }, headers: { 'x-feed-csrf': s.csrf }, body: { repo: 'muselabs', number: 18, sha: SHA } });
  assert.equal(r.status, 403);
  assert.equal(gh.state.merged, false);
});

test('a passkey can only be added soon after a GitHub sign-in', async () => {
  const s = await signedIn(T0 - 20 * 60e3);
  assert.equal(s.list.canAddPasskey, false);
  const ch = await call('POST', 'passkey/challenge', { cookies: { mf_s: s.mf_s }, headers: { 'x-feed-csrf': s.csrf }, body: { purpose: 'register' } });
  assert.equal(ch.json.error, 'fresh_signin');
});

test('the whole way: add a passkey, merge with it (the repo’s own method), then merges need no new check for five minutes', async () => {
  gh.state.draft = false;
  const pk = await makePasskey();
  const s = await signedIn();
  const reg = await register(s, pk);
  assert.equal(reg.status, 200);
  assert.equal(JSON.parse(gh.files.get('passkeys.json').text).passkeys[0].id, pk.id);
  const ch = await mergeChallenge(s);
  assert.deepEqual(ch.json.allow, [pk.id]);
  const r = await call('POST', 'pr/merge', {
    cookies: { mf_s: s.mf_s, mf_c: ch.jar.mf_c }, headers: { 'x-feed-csrf': s.csrf },
    body: { repo: 'muselabs', number: 18, sha: SHA, passkey: await assertion(pk, ch.json.challenge) },
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.method, 'squash');
  assert.equal(gh.state.mergedWith, 'squash');
  assert.ok(r.jar.mf_u);
  const log = logOf();
  assert.deepEqual(log.map((l) => l.what), ['passkey-added', 'merge']);
  assert.equal(log[1].ok, true);
  // within five minutes, the unlock cookie is enough
  gh.state.merged = false;
  const again = await call('POST', 'pr/merge', { cookies: { mf_s: s.mf_s, mf_u: r.jar.mf_u }, headers: { 'x-feed-csrf': s.csrf }, body: { repo: 'muselabs', number: 18, sha: SHA }, now: T0 + 4 * 60e3 });
  assert.equal(again.status, 200);
  // after it, a passkey again
  gh.state.merged = false;
  const late = await call('POST', 'pr/merge', { cookies: { mf_s: s.mf_s, mf_u: r.jar.mf_u }, headers: { 'x-feed-csrf': s.csrf }, body: { repo: 'muselabs', number: 18, sha: SHA }, now: T0 + 6 * 60e3 });
  assert.equal(late.status, 403);
});

test('a passkey answer for another site, without the user check, from another key or for an old challenge is refused', async () => {
  gh.state.draft = false;
  const pk = await makePasskey();
  const other = await makePasskey();
  const s = await signedIn();
  await register(s, pk);
  const tries = [
    async (ch) => assertion(pk, ch, { host: 'evil.example' }),
    async (ch) => assertion(pk, ch, { flags: 0x01 }),
    async (ch) => assertion(pk, ch, { origin: 'https://evil.example' }),
    async (ch) => ({ ...(await assertion(other, ch)), id: pk.id }),
    async () => assertion(pk, 'not-the-challenge'),
  ];
  for (const make of tries) {
    const ch = await mergeChallenge(s);
    const r = await call('POST', 'pr/merge', { cookies: { mf_s: s.mf_s, mf_c: ch.jar.mf_c }, headers: { 'x-feed-csrf': s.csrf }, body: { repo: 'muselabs', number: 18, sha: SHA, passkey: await make(ch.json.challenge) } });
    assert.equal(r.status, 403);
  }
  assert.equal(gh.state.merged, false);
});

test('a PR that moved since he looked is not merged', async () => {
  gh.state.draft = false; gh.state.sha = 'c'.repeat(40);
  const pk = await makePasskey();
  const s = await signedIn();
  await register(s, pk);
  const ch = await mergeChallenge(s);
  const r = await call('POST', 'pr/merge', { cookies: { mf_s: s.mf_s, mf_c: ch.jar.mf_c }, headers: { 'x-feed-csrf': s.csrf }, body: { repo: 'muselabs', number: 18, sha: SHA, passkey: await assertion(pk, ch.json.challenge) } });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'moved');
  assert.equal(gh.state.merged, false);
});

test('ten actions in ten minutes, then it has to wait (counted from the log)', async () => {
  const s = await signedIn();
  gh.files.set('actions/2026-12-01.json', { sha: 'x', text: JSON.stringify({ actions: Array.from({ length: 10 }, (_, i) => ({ at: new Date(T0 - i * 30e3).toISOString(), what: 'ready-for-review' })) }) });
  const r = await call('POST', 'pr/ready', { cookies: { mf_s: s.mf_s }, headers: { 'x-feed-csrf': s.csrf }, body: { repo: 'muselabs', number: 18 } });
  assert.equal(r.status, 429);
  assert.ok(r.json.wait > 0);
  assert.equal(gh.state.draft, true);
});

test('a PR’s pictures and videos: only GitHub’s own, the key only to GitHub, videos in ranges', async () => {
  const mf_s = await sessionCookie(T0 - 60e3);
  const pic = await handle(new Request(`${ORIGIN}/feed/api/pr-media?repo=muselabs&n=18&i=0`, { headers: { cookie: `mf_s=${mf_s}` } }), ENV, { now: T0 });
  assert.equal(pic.status, 200);
  assert.equal(pic.headers.get('content-type'), 'image/gif');
  assert.equal(Buffer.from(await pic.arrayBuffer()).toString(), GIF.toString());
  const part = await handle(new Request(`${ORIGIN}/feed/api/pr-media?repo=muselabs&n=18&i=1`, { headers: { cookie: `mf_s=${mf_s}`, range: 'bytes=10-19' } }), ENV, { now: T0 });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 10-19/100');
  assert.equal(Buffer.from(await part.arrayBuffer()).toString(), '0123456789');
  assert.equal((await handle(new Request(`${ORIGIN}/feed/api/pr-media?repo=muselabs&n=18&i=2`, { headers: { cookie: `mf_s=${mf_s}` } }), ENV, { now: T0 })).status, 404); // (the other two weren't GitHub's)
  assert.equal((await handle(new Request(`${ORIGIN}/feed/api/pr-media?repo=muselabs&n=18&i=0`), ENV, { now: T0 })).status, 401);
});
