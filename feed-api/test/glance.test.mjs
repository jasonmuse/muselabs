// Tests for Muse Penguin's glance (feed-api/glance.js) with a pretend GitHub and a pretend Apple.
// Run: node --test feed-api/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../index.js';
import { GLANCE_CONFIG, summarize } from '../glance.js';
import { deriveKey, fromB64url, seal, toB64 } from '../lib.js';

const ORIGIN = 'https://muselabs.app';
const MOO = 146852983;
const NOW = Date.parse('2026-12-01T21:00:00Z');
const BASE = { FEED_GITHUB_TOKEN: 'vault-token', FEED_GITHUB_CLIENT_ID: 'client-123', FEED_GLANCE_WEBHOOK_SECRET: 'hook-secret-123' };
const DIR = '/repos/jasonmuse/muse-os/contents/Notes/Muse%20Feed/';

// Apple's key, made fresh for the tests: the private half as a .p8 file's text, the public half to check the tokens.
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const p8 = `-----BEGIN PRIVATE KEY-----\n${toB64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
const ENV = { ...BASE, FEED_APNS_KEY: p8, FEED_APNS_KEY_ID: 'KEY123ABCD', FEED_APNS_TEAM_ID: 'ABNG89SP95' };

function fakeWorld() {
  const files = new Map(); // name inside "Notes/Muse Feed" → { text, sha }
  const calls = [];
  const apple = { status: {}, sent: [] }; // apple.status[token] = what Apple answers that token
  let shaN = 0;
  const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers || {});
    const body = init.body == null ? '' : String(init.body);
    calls.push({ method, url: url.href, headers, body });
    if (url.origin === 'https://api.push.apple.com') {
      const token = url.pathname.replace('/3/device/', '');
      apple.sent.push({ token, headers, payload: JSON.parse(body) });
      const st = apple.status[token] || 200;
      return st === 200 ? new Response(null, { status: 200 }) : reply({ reason: st === 410 ? 'Unregistered' : 'BadDeviceToken' }, st);
    }
    if (url.origin === 'https://api.github.com' && url.pathname.startsWith(DIR)) {
      assert.equal(headers.get('authorization'), 'Bearer vault-token');
      const name = url.pathname.slice(DIR.length).split('/').map(decodeURIComponent).join('/');
      const f = files.get(name);
      if (method === 'GET') {
        if (f) return reply({ sha: f.sha, content: Buffer.from(f.text).toString('base64') });
        const inside = [...files.keys()].filter((k) => k.startsWith(`${name}/`) && !k.slice(name.length + 1).includes('/'));
        return inside.length ? reply(inside.map((k) => ({ name: k.slice(name.length + 1), type: 'file' }))) : reply({ message: 'Not Found' }, 404);
      }
      if (method === 'PUT') {
        const p = JSON.parse(body);
        if ((f && p.sha !== f.sha) || (!f && p.sha)) return reply({ message: 'sha mismatch' }, 409);
        shaN += 1;
        files.set(name, { text: Buffer.from(p.content, 'base64').toString('utf8'), sha: `sha${shaN}` });
        return reply({ content: { sha: `sha${shaN}` } }, f ? 200 : 201);
      }
    }
    throw new Error(`unexpected fetch ${method} ${url.href}`);
  };
  return { files, calls, apple, fetch };
}

let world;
test.beforeEach(() => {
  world = fakeWorld();
  globalThis.fetch = world.fetch;
});

async function call(method, path, { body, cookies, origin = ORIGIN, key, headers = {}, env = ENV, now = NOW } = {}) {
  const h = new Headers(headers);
  if (method === 'POST') {
    if (origin) h.set('origin', origin);
    h.set('content-type', 'application/json');
  }
  if (cookies) h.set('cookie', Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '));
  if (key) h.set('authorization', `Bearer ${key}`);
  const req = new Request(`${ORIGIN}/feed/api/${path}`, { method, headers: h, body: body == null ? undefined : JSON.stringify(body) });
  const res = await handle(req, env, { now });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

// Signed in, the way the feed page is: the same sealed cookie the API makes.
async function signedIn(env = ENV, now = NOW) {
  const key = await deriveKey(env.FEED_SESSION_SECRET || env.FEED_GITHUB_TOKEN, env.FEED_SESSION_EPOCH ? `muse-feed session v1 · epoch ${env.FEED_SESSION_EPOCH}` : 'muse-feed session v1');
  const iat = Math.floor(now / 1000);
  return { mf_s: await seal(key, { t: 's', id: MOO, login: 'jasonmuse', iat, exp: iat + 90 * 86400 }) };
}

async function addPhone() {
  const r = await call('POST', 'glance/device', { cookies: await signedIn(), body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}

const setJSON = (name, obj) => world.files.set(name, { text: JSON.stringify(obj), sha: `s-${name}` });
const fileJSON = (name) => JSON.parse(world.files.get(name).text);
const GLANCE = { waiting: 3, working: 4, at: '2026-12-01T20:58:00Z', link: 'https://claude.ai/artifact/AbCdEf123456', top: [{ who: 'Muse Shelf', what: 'Settings, take 2' }, { who: 'I Love Boston', what: 'A real place' }, 'Muse Penguin · Pick a widget', 'a fourth one'] };

test('a phone gets its own key only while he is signed in, and the link hands it to Muse Penguin', async () => {
  const out = await call('POST', 'glance/device', { body: {} });
  assert.equal(out.status, 401);
  const phone = await addPhone();
  assert.match(phone.did, /^[0-9a-f]{16}$/);
  assert.equal(phone.link, `musepenguin://hub?key=${encodeURIComponent(phone.key)}`);
  const note = fileJSON(`glance/devices/${phone.did}.json`);
  assert.equal(note.did, phone.did);
  assert.equal(note.by, 'jasonmuse');
  assert.equal(note.live, null);
  const other = await call('POST', 'glance/device', { cookies: await signedIn(), body: {}, origin: 'https://evil.example' });
  assert.equal(other.status, 403, 'and only from the feed page itself');
});

test('the sign: from glance.json, plain and short, three lines at most', async () => {
  const phone = await addPhone();
  setJSON('glance.json', GLANCE);
  const r = await call('GET', 'glance', { key: phone.key });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { waiting: 3, working: 4, top: ['Muse Shelf · Settings, take 2', 'I Love Boston · A real place', 'Muse Penguin · Pick a widget'], at: '2026-12-01T20:58:00.000Z', from: 'glance', link: 'https://claude.ai/artifact/AbCdEf123456' });
  assert.equal(summarize({ ...GLANCE, link: 'https://evil.example/x' }, null, NOW).link, 'https://muselabs.app/feed/', 'only one of his claude.ai artifacts, or the feed');
  const messy = summarize({ waiting: '12', working: -2, top: [{ who: 'x'.repeat(80), what: `line\u0007one\n${'y'.repeat(200)}` }] }, null, NOW);
  assert.equal(messy.waiting, 12);
  assert.equal(messy.working, 0);
  assert.ok(messy.top[0].length <= 40 + 3 + 90 && !/[\u0007\n]/.test(messy.top[0]));
});

test('until Muse OS writes glance.json, the sign counts feed.json\'s "agents that need you"', async () => {
  const phone = await addPhone();
  setJSON('feed.json', { v: 1, updated: '2026-12-01T20:00:00Z', items: [
    { id: 'a', kind: 'agent-needs', by: 'Muse Shelf', title: 'Settings, take 2' },
    { id: 'b', kind: 'agent', title: 'Merged #19' },
    { id: 'c', kind: 'agent-needs', tag: 'Frog Quest', title: 'One paste on muse-pro' },
  ] });
  const r = await call('GET', 'glance', { key: phone.key });
  assert.deepEqual(r.json, { waiting: 2, working: 1, top: ['Muse Shelf · Settings, take 2', 'Frog Quest · One paste on muse-pro'], at: '2026-12-01T20:00:00.000Z', from: 'feed', link: 'https://muselabs.app/feed/' });
  const sorted = summarize(null, { items: [
    { kind: 'agent-needs', tag: 'Old', title: 'older', time: '2026-12-01T10:00:00Z' },
    { kind: 'agent-needs', tag: 'New', title: 'newer', time: '2026-12-01T12:00:00Z' },
    { kind: 'agent-needs', tag: 'Hot', title: 'act on it', time: '2026-12-01T09:00:00Z', hot: true },
  ] }, NOW);
  assert.deepEqual(sorted.top, ['Hot · act on it', 'New · newer', 'Old · older'], 'what he has to act on first, then the newest');
});

test('a wrong, old or signed-out key gets nothing', async () => {
  const phone = await addPhone();
  setJSON('glance.json', GLANCE);
  assert.equal((await call('GET', 'glance')).status, 401);
  assert.equal((await call('GET', 'glance', { key: `${phone.key}x` })).status, 401);
  assert.equal((await call('GET', 'glance', { key: phone.key, now: NOW + (GLANCE_CONFIG.keyDays + 1) * 86400e3 })).status, 401, 'a year on');
  assert.equal((await call('GET', 'glance', { key: phone.key, env: { ...ENV, FEED_SESSION_EPOCH: 'dec-2' } })).status, 401, 'a new epoch ends every phone\'s key');
  const cookieOnly = await call('GET', 'glance', { cookies: await signedIn() });
  assert.equal(cookieOnly.status, 401, 'his sign-in cookie isn\'t a phone key');
  world.files.delete(`glance/devices/${phone.did}.json`);
  assert.equal((await call('GET', 'glance', { key: phone.key })).status, 401, 'a phone taken off the list');
});

test('the app hands over its push tokens with its key, with no page and no origin', async () => {
  const phone = await addPhone();
  const start = 'ab'.repeat(40);
  const live = 'cd'.repeat(40);
  const r = await call('POST', 'glance/token', { key: phone.key, origin: null, body: { start, live } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  let note = fileJSON(`glance/devices/${phone.did}.json`);
  assert.equal(note.start, start);
  assert.equal(note.live, live);
  await call('POST', 'glance/token', { key: phone.key, origin: null, body: { live: null } });
  note = fileJSON(`glance/devices/${phone.did}.json`);
  assert.equal(note.live, null, 'a Live Activity that has gone');
  assert.equal(note.start, start);
  assert.equal((await call('POST', 'glance/token', { key: phone.key, origin: null, body: { live: 'not hex!' } })).status, 400);
  assert.equal((await call('POST', 'glance/token', { origin: null, body: { live } })).status, 401);
});

// GitHub's webhook on the vault: a push event, signed the way GitHub signs it (HMAC-SHA256 of the body, hex).
const PUSHED = { ref: 'refs/heads/main', repository: { full_name: 'jasonmuse/muse-os' }, commits: [{ id: 'c1', added: [], removed: [], modified: ['Notes/Muse Feed/feed.json', 'Notes/Muse Feed/glance.json'] }] };
async function hook(payload = PUSHED, { now = NOW, event = 'push', secret = 'hook-secret-123', sig, env = ENV } = {}) {
  const text = JSON.stringify(payload);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const req = new Request(`${ORIGIN}/feed/api/glance/push`, { method: 'POST', body: text, headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-hub-signature-256': sig ?? `sha256=${mac}`, 'user-agent': 'GitHub-Hookshot/abc' } });
  const res = await handle(req, env, { now });
  const body = await res.text();
  return { status: res.status, json: body ? JSON.parse(body) : null };
}

test('the webhook only listens to GitHub, and only to a push that touched glance.json', async () => {
  setJSON('glance.json', GLANCE);
  assert.equal((await hook(PUSHED, { secret: 'not-the-secret' })).status, 401, 'signed with another secret');
  assert.equal((await hook(PUSHED, { sig: '' })).status, 401, 'not signed');
  assert.equal((await hook(PUSHED, { sig: 'sha256=zz' })).status, 401);
  assert.equal((await hook(PUSHED, { env: { ...ENV, FEED_GLANCE_WEBHOOK_SECRET: '' } })).status, 401, 'no secret set: nothing gets in');
  assert.deepEqual((await hook({ zen: 'Keep it logically awesome.' }, { event: 'ping' })).json, { ok: true, pong: true });
  assert.deepEqual((await hook(PUSHED, { event: 'issues' })).json, { ok: true, ignored: 'issues' });
  const elsewhere = [
    { ...PUSHED, commits: [{ modified: ['Notes/Muse Feed/feed.json'] }] },
    { ...PUSHED, repository: { full_name: 'jasonmuse/other' } },
    { ...PUSHED, ref: 'refs/heads/a-branch' },
  ];
  for (const p of elsewhere) assert.deepEqual((await hook(p)).json, { ok: true, ignored: 'not the glance' });
  assert.equal(world.apple.sent.length, 0);
  const noApple = await hook(PUSHED, { env: { ...BASE } });
  assert.equal(noApple.status, 503);
  assert.deepEqual(noApple.json.missing, ['FEED_APNS_KEY', 'FEED_APNS_KEY_ID', 'FEED_APNS_TEAM_ID']);
});

async function verifyJwt(jwt) {
  const [h, c, s] = jwt.split('.');
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, fromB64url(s), new TextEncoder().encode(`${h}.${c}`));
  return { ok, header: JSON.parse(new TextDecoder().decode(fromB64url(h))), claims: JSON.parse(new TextDecoder().decode(fromB64url(c))) };
}
const pushNow = (now = NOW) => hook(PUSHED, { now });

test('a new sign goes to every phone through Apple: the Live Activity showing is updated, or one is started', async () => {
  const a = await addPhone();
  const b = await addPhone();
  await call('POST', 'glance/token', { key: a.key, origin: null, body: { start: '11'.repeat(32), live: '22'.repeat(32) } });
  await call('POST', 'glance/token', { key: b.key, origin: null, body: { start: '33'.repeat(32) } });
  setJSON('glance.json', GLANCE);
  const r = await pushNow();
  assert.deepEqual(r.json, { ok: true, same: false, sent: 2, dropped: 0 });
  const update = world.apple.sent.find((x) => x.token === '22'.repeat(32));
  const start = world.apple.sent.find((x) => x.token === '33'.repeat(32));
  assert.equal(world.apple.sent.length, 2, 'phone a has a Live Activity up: no second one started');
  for (const x of [update, start]) {
    assert.equal(x.headers.get('apns-push-type'), 'liveactivity');
    assert.equal(x.headers.get('apns-topic'), 'com.jasonmuse.musepenguin.push-type.liveactivity');
    const jwt = await verifyJwt(x.headers.get('authorization').replace(/^bearer /, ''));
    assert.ok(jwt.ok, 'signed with Apple\'s key');
    assert.deepEqual(jwt.header, { alg: 'ES256', kid: 'KEY123ABCD' });
    assert.deepEqual(jwt.claims, { iss: 'ABNG89SP95', iat: Math.floor(NOW / 1000) });
    assert.deepEqual(x.payload.aps['content-state'], { waiting: 3, working: 4, top: ['Muse Shelf · Settings, take 2', 'I Love Boston · A real place', 'Muse Penguin · Pick a widget'], at: Math.floor(Date.parse(GLANCE.at) / 1000) });
  }
  assert.equal(update.payload.aps.event, 'update');
  assert.equal(update.headers.get('apns-priority'), '10', 'something new waits on him');
  assert.equal(update.payload.aps.alert.body, '3 waiting on you: Muse Shelf · Settings, take 2');
  assert.equal(start.payload.aps.event, 'start');
  assert.equal(start.payload.aps['attributes-type'], 'HubAttributes');
  assert.deepEqual(start.payload.aps.attributes, { name: 'Muse Hub' });

  world.apple.sent.length = 0;
  assert.deepEqual((await pushNow(NOW + 60e3)).json, { ok: true, same: true, sent: 0 }, 'the same sign again: nothing sent');
  assert.equal(world.apple.sent.length, 0);
  setJSON('glance.json', { ...GLANCE, working: 2 });
  await pushNow(NOW + 12 * 60e3);
  const quieter = world.apple.sent.find((x) => x.token === '22'.repeat(32));
  assert.equal(quieter.headers.get('apns-priority'), '5', 'only who\'s working changed: a quiet update');
  assert.equal(quieter.payload.aps.alert, undefined);
});

test('nothing waiting and nobody working ends the Live Activity, and its spent token is let go', async () => {
  const a = await addPhone();
  await call('POST', 'glance/token', { key: a.key, origin: null, body: { start: '11'.repeat(32), live: '22'.repeat(32) } });
  setJSON('glance.json', { waiting: 0, working: 0, top: [], at: '2026-12-01T20:59:00Z' });
  const r = await pushNow();
  assert.equal(r.json.sent, 1);
  const end = world.apple.sent[0];
  assert.equal(end.payload.aps.event, 'end');
  assert.equal(end.payload.aps['dismissal-date'], Math.floor(NOW / 1000) + GLANCE_CONFIG.endAfterMinutes * 60);
  assert.equal(fileJSON(`glance/devices/${a.did}.json`).live, null);
  world.apple.sent.length = 0;
  setJSON('glance.json', { waiting: 1, working: 0, top: ['Muse Shelf · One more'], at: '2026-12-01T21:05:00Z' });
  await pushNow(NOW + 5 * 60e3);
  assert.equal(world.apple.sent[0].payload.aps.event, 'start', 'the next time something waits, a new one starts');
});

test('a token Apple says is gone is forgotten, and the change still reaches the phone', async () => {
  const a = await addPhone();
  await call('POST', 'glance/token', { key: a.key, origin: null, body: { start: '11'.repeat(32), live: '22'.repeat(32) } });
  world.apple.status['22'.repeat(32)] = 410;
  setJSON('glance.json', GLANCE);
  const r = await pushNow();
  assert.deepEqual(r.json, { ok: true, same: false, sent: 1, dropped: 1 });
  assert.deepEqual(world.apple.sent.map((x) => [x.token, x.payload.aps.event]), [['22'.repeat(32), 'update'], ['11'.repeat(32), 'start']], 'the Live Activity was gone: a fresh one starts in the same run');
  const note = fileJSON(`glance/devices/${a.did}.json`);
  assert.equal(note.live, null);
  assert.equal(note.start, '11'.repeat(32), 'the start token stays');
  // both gone: both let go, nothing sent
  world.apple.sent.length = 0;
  await call('POST', 'glance/token', { key: a.key, origin: null, body: { live: '44'.repeat(32) } });
  world.apple.status['44'.repeat(32)] = 410;
  world.apple.status['11'.repeat(32)] = 400;
  setJSON('glance.json', { ...GLANCE, waiting: 5 });
  assert.deepEqual((await pushNow(NOW + 60e3)).json, { ok: true, same: false, sent: 0, dropped: 2 });
  const after = fileJSON(`glance/devices/${a.did}.json`);
  assert.equal(after.live, null);
  assert.equal(after.start, null);
});

test('a push GitHub cut short still counts when its head commit touched glance.json', async () => {
  const a = await addPhone();
  await call('POST', 'glance/token', { key: a.key, origin: null, body: { start: '11'.repeat(32) } });
  setJSON('glance.json', GLANCE);
  const r = await hook({ ...PUSHED, commits: [], head_commit: { id: 'h', added: [], removed: [], modified: ['Notes/Muse Feed/glance.json'] } });
  assert.equal(r.json.sent, 1);
});

test('a new Apple key, even one just as long, signs with the new key at once', async () => {
  const a = await addPhone();
  await call('POST', 'glance/token', { key: a.key, origin: null, body: { start: '11'.repeat(32) } });
  setJSON('glance.json', GLANCE);
  await pushNow();
  const pair2 = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const p8b = `-----BEGIN PRIVATE KEY-----\n${toB64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair2.privateKey))).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
  assert.equal(p8b.length, p8.length, 'the same length as the old one');
  setJSON('glance.json', { ...GLANCE, waiting: 9 });
  world.apple.sent.length = 0;
  await hook(PUSHED, { now: NOW + 60e3, env: { ...ENV, FEED_APNS_KEY: p8b } });
  const [h, c, sig] = world.apple.sent[0].headers.get('authorization').replace(/^bearer /, '').split('.');
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair2.publicKey, fromB64url(sig), new TextEncoder().encode(`${h}.${c}`));
  assert.ok(ok, 'signed with the new key, not the old one\'s cached token');
});
