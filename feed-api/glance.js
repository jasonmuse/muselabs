// Muse Feed › Glance: what Muse Penguin shows on Moo's iPhone. The penguin on his Home and Lock Screen holds up a
// sign (how many things wait on him, how many agents are working, the top three), and a Live Activity on the Lock
// Screen and in the Dynamic Island keeps it up to date the moment it changes (Moo's pick B, Dec 1).
//
// - A phone gets in with a key of its own, made here while he's signed in (POST glance/device, from the feed page's
//   "Add to Muse Penguin"): sealed like his cookies, so a new FEED_SESSION_EPOCH (or FEED_SESSION_SECRET) ends every
//   phone's key at once, and good for a year. The page hands it to the app as musepenguin://hub?key=…, so nothing is
//   pasted. Each phone is noted in the feed's folder (glance/devices/<id>.json), with its push tokens.
// - GET glance (the key as "Authorization: Bearer …") is the sign itself: { waiting, working, top, at }. It comes from
//   glance.json in the feed's folder, which Muse OS writes whenever the Hub's steps or agents change; until there is
//   one, from feed.json (its "agents that need you" items, and its agents for who's working). Its `link` (a tap on
//   the sign) is glance.json's, if it's one of his claude.ai artifacts (Muse Hub), else the feed.
// - POST glance/token (the key again) is how the app hands over its push tokens: one to start a Live Activity from
//   here (iOS 17.2 and later), one for the Live Activity that's showing. These two come from the app, not the page,
//   so they skip the same-origin check (they carry no cookie, so there's nothing for another site to borrow).
// - POST glance/push is GitHub's webhook on the vault (push events, JSON, signed with FEED_GLANCE_WEBHOOK_SECRET):
//   when a push to main touched the feed's glance.json (feed.py writes it with every feed write), the sign is read
//   again with the vault key, and if it changed since the last push, every phone gets it at once through Apple
//   (APNs): the Live Activity that's up is updated (and ended when nothing waits and nobody's working), or one is
//   started. No chat or Action holds a key for it: GitHub signs each delivery, and the API checks the signature.
//   Apple's key is FEED_APNS_KEY (the .p8 file's text) with FEED_APNS_KEY_ID and FEED_APNS_TEAM_ID; it signs a short
//   token (ES256) right here, with WebCrypto, and never goes anywhere else.

import { clean, digest, fromB64, json, parseJSON, seal, toB64url, unseal, utf8 } from './lib.js';

export const GLANCE_CONFIG = {
  keyDays: 365, // a phone's key lasts this long (and a new FEED_SESSION_EPOCH ends them all)
  maxDevices: 8,
  top: 3, // the lines the sign shows under the counts
  apns: 'https://api.push.apple.com', // TestFlight and App Store builds both use Apple's production side
  bundle: 'com.jasonmuse.musepenguin',
  attributes: 'HubAttributes', // the app's ActivityAttributes type, for a Live Activity started from here
  link: 'musepenguin://hub',
  staleMinutes: 90, // a Live Activity says it may be out of date this long after its last push
  endAfterMinutes: 5, // once nothing waits and nobody works, it stays up this long saying so, then goes
};

const DAY = 86400;
const TOKEN = /^[0-9a-f]{32,400}$/i; // APNs device and Live Activity tokens, as hex
const DID = /^[a-z0-9]{12,40}$/;

const n0 = (v, max = 999) => (Number.isFinite(+v) ? Math.max(0, Math.min(max, Math.floor(+v))) : 0);

// The sign, from glance.json when Muse OS has written one, else from feed.json's "agents that need you" items.
// Only plain, short text goes out: it ends up in a notification on his phone.
export function summarize(glance, feed, now) {
  const line = (who, what) => {
    const w = clean(String(who || ''), 40);
    const t = clean(String(what || ''), 90).replace(/\s+/g, ' ');
    return t ? (w ? `${w} · ${t}` : t) : '';
  };
  if (glance && typeof glance === 'object' && (glance.waiting != null || glance.working != null)) {
    const top = (Array.isArray(glance.top) ? glance.top : [])
      .map((x) => (typeof x === 'string' ? line('', x) : x && typeof x === 'object' ? line(x.who, x.what) : ''))
      .filter(Boolean)
      .slice(0, GLANCE_CONFIG.top);
    const at = Date.parse(glance.at);
    return { waiting: n0(glance.waiting), working: n0(glance.working), top, at: Number.isFinite(at) ? at : now, from: 'glance', link: hubLink(glance.link) };
  }
  const items = feed && Array.isArray(feed.items) ? feed.items : [];
  const needs = items.filter((it) => it && it.kind === 'agent-needs' && it.title);
  const agents = items.filter((it) => it && it.kind === 'agent');
  const at = Date.parse(feed && feed.updated);
  const when = (it) => Date.parse(it.time) || 0;
  // (the top lines: what he has to act on first, then the newest)
  const ordered = needs.slice().sort((a, b) => (b.hot === true) - (a.hot === true) || when(b) - when(a));
  return {
    waiting: Math.min(needs.length, 999),
    working: Math.min(agents.length, 999),
    top: ordered.map((it) => line(it.tag || it.by, it.title)).filter(Boolean).slice(0, GLANCE_CONFIG.top),
    at: Number.isFinite(at) ? at : now,
    from: 'feed',
    link: FEED_LINK,
  };
}

// Where a tap on the sign goes: Muse Hub (glance.json's link, one of his claude.ai artifacts), else the feed.
const FEED_LINK = 'https://muselabs.app/feed/';
const hubLink = (v) => (typeof v === 'string' && /^https:\/\/claude\.ai\/artifact\/[A-Za-z0-9-]{8,64}$/.test(v) ? v : FEED_LINK);

// What a Live Activity gets: exactly the app's HubAttributes.ContentState (waiting, working, top, at as seconds).
export const contentState = (s) => ({ waiting: s.waiting, working: s.working == null ? 0 : s.working, top: s.top, at: Math.floor(s.at / 1000) });
const sameSign = (a, b) => !!a && !!b && a.waiting === b.waiting && a.working === b.working && JSON.stringify(a.top) === JSON.stringify(b.top);

// ---------- Apple's side ----------

// The token Apple wants with every push: ES256 over {alg, kid}.{iss, iat}, made from the .p8 key, good for an hour
// (Apple turns away one older than that, and one made more often than every 20 minutes), so it's kept for 50.
let apnsCache = { from: null, at: 0, jwt: null };
async function apnsJwt(env, now) {
  // (kept for the very key it was made with: a new FEED_APNS_KEY, even one just as long, makes a new one)
  const from = `${env.FEED_APNS_KEY_ID}|${env.FEED_APNS_TEAM_ID}|${await digest(String(env.FEED_APNS_KEY))}`;
  if (apnsCache.jwt && apnsCache.from === from && now - apnsCache.at < 50 * 60e3) return apnsCache.jwt;
  const der = fromB64(String(env.FEED_APNS_KEY).replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, ''));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o) => toB64url(utf8(JSON.stringify(o)));
  const body = `${part({ alg: 'ES256', kid: env.FEED_APNS_KEY_ID })}.${part({ iss: env.FEED_APNS_TEAM_ID, iat: Math.floor(now / 1000) })}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(body))); // r‖s, as JWS wants
  apnsCache = { from, at: now, jwt: `${body}.${toB64url(sig)}` };
  return apnsCache.jwt;
}

async function apnsSend(env, now, token, payload, priority, signal) {
  let r;
  try {
    r = await fetch(`${env.FEED_APNS_HOST || GLANCE_CONFIG.apns}/3/device/${token}`, {
      method: 'POST',
      headers: {
        authorization: `bearer ${await apnsJwt(env, now)}`,
        'apns-push-type': 'liveactivity',
        'apns-topic': `${GLANCE_CONFIG.bundle}.push-type.liveactivity`,
        'apns-priority': String(priority),
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch {
    return { ok: false, status: 0, reason: 'unreachable' };
  }
  if (r.ok) return { ok: true, status: r.status };
  const j = parseJSON(await r.text().catch(() => '')) || {};
  return { ok: false, status: r.status, reason: String(j.reason || '') };
}
// Apple says this token is done with (the Live Activity ended, the app was deleted): forget it.
const goneToken = (res) => res.status === 410 || (res.status === 400 && /BadDeviceToken|DeviceTokenNotForTopic/.test(res.reason));

// ---------- the routes ----------

export function makeGlanceRoutes(h) {
  const { HttpError, needUser, sessionKey, getFile, putFile, readBody, seenFrom, apiBase, ghHeaders, contentsPath, vaultTrouble, behindTheAnswer, giveUpAfter, place, branch } = h;

  async function needDevice(ctx) {
    const m = /^Bearer\s+(\S+)$/i.exec(ctx.request.headers.get('authorization') || '');
    const p = m ? await unseal(await sessionKey(ctx.env), m[1]) : null;
    if (!p || p.t !== 'g' || typeof p.did !== 'string' || !DID.test(p.did) || typeof p.exp !== 'number' || p.exp * 1000 <= ctx.now) throw new HttpError(401, 'device_key');
    return { did: p.did };
  }

  const devicePath = (did) => `glance/devices/${did}.json`;

  async function readGlance(env) {
    const [g, f] = await Promise.all([getFile(env, 'glance.json'), getFile(env, 'feed.json')]);
    return { glance: g && parseJSON(g.text), feed: f && parseJSON(f.text) };
  }

  // The phones he's added: the files in glance/devices/.
  async function listDevices(env) {
    const r = await fetch(`${apiBase(env)}${contentsPath(env, 'glance/devices')}?ref=main`, { headers: ghHeaders(env.FEED_GITHUB_TOKEN) });
    if (r.status === 404) return [];
    if (!r.ok) throw vaultTrouble(r.status, 'list');
    const list = parseJSON(await r.text());
    const names = (Array.isArray(list) ? list : []).map((e) => e && e.name).filter((n) => typeof n === 'string' && /^[a-z0-9]{12,40}\.json$/.test(n));
    const out = [];
    for (const name of names.slice(0, GLANCE_CONFIG.maxDevices * 2)) {
      const file = await getFile(env, `glance/devices/${name}`);
      const d = file && parseJSON(file.text);
      if (d && d.did === name.slice(0, -5)) out.push({ ...d, sha: file.sha });
    }
    return out;
  }

  // POST glance/device: a key for a phone, while he's signed in on it (the feed page's "Add to Muse Penguin").
  async function addDevice(ctx) {
    const user = await needUser(ctx);
    await readBody(ctx.request, 2000);
    const have = await listDevices(ctx.env);
    if (have.length >= GLANCE_CONFIG.maxDevices) throw new HttpError(409, 'too_many_devices');
    const did = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const iat = Math.floor(ctx.now / 1000);
    const key = await seal(await sessionKey(ctx.env), { t: 'g', did, iat, exp: iat + GLANCE_CONFIG.keyDays * DAY });
    const note = { did, at: new Date(ctx.now).toISOString(), by: user.login, from: seenFrom(ctx.request), start: null, live: null };
    await putFile(ctx.env, devicePath(did), JSON.stringify(note, null, 2) + '\n', `Muse Feed: a phone added for Muse Penguin's glance (${did})`);
    return json({ did, key, link: `${GLANCE_CONFIG.link}?key=${encodeURIComponent(key)}` });
  }

  // GET glance: the sign, for the app and its widgets.
  async function getGlance(ctx) {
    const { did } = await needDevice(ctx);
    // (a phone taken off the list, its file deleted from glance/devices/, gets nothing more, even with its key)
    const [note, { glance, feed }] = await Promise.all([getFile(ctx.env, devicePath(did)), readGlance(ctx.env)]);
    if (!note) throw new HttpError(401, 'device_key');
    const s = summarize(glance, feed, ctx.now);
    return json({ waiting: s.waiting, working: s.working, top: s.top, at: new Date(s.at).toISOString(), from: s.from, link: s.link });
  }

  // POST glance/token: { start } (to start a Live Activity from here) and/or { live } (the one showing; null once it's gone).
  async function saveToken(ctx) {
    const { did } = await needDevice(ctx);
    const body = await readBody(ctx.request, 3000);
    const pick = (k) => (body[k] === null ? null : typeof body[k] === 'string' && TOKEN.test(body[k]) ? body[k].toLowerCase() : undefined);
    const start = pick('start');
    const live = pick('live');
    if (start === undefined && live === undefined) throw new HttpError(400, 'no_token');
    for (let tries = 0; ; tries++) {
      const file = await getFile(ctx.env, devicePath(did));
      const d = file && parseJSON(file.text);
      if (!d) throw new HttpError(401, 'device_key'); // a phone that's been taken off the list
      const next = { ...d, ...(start !== undefined ? { start } : {}), ...(live !== undefined ? { live } : {}), tokensAt: new Date(ctx.now).toISOString() };
      try {
        await putFile(ctx.env, devicePath(did), JSON.stringify(next, null, 2) + '\n', `Muse Feed: Muse Penguin's push tokens (${did})`, file.sha);
        return json({ ok: true });
      } catch (e) {
        if (!(e instanceof HttpError && e.code === 'conflict') || tries >= 2) throw e;
      }
    }
  }

  // POST glance/push: GitHub's webhook on the vault. A push to main that touched glance.json: the sign is read again,
  // and if it changed, every phone hears it through Apple. Anything else GitHub sends is answered and left alone.
  async function push(ctx) {
    const secret = ctx.env.FEED_GLANCE_WEBHOOK_SECRET;
    if (!secret) throw new HttpError(401, 'webhook');
    const bytes = new Uint8Array(await ctx.request.arrayBuffer());
    if (bytes.length > 2e6) throw new HttpError(413, 'too_big');
    if (!(await signedBy(secret, bytes, ctx.request.headers.get('x-hub-signature-256') || ''))) throw new HttpError(401, 'webhook');
    const event = ctx.request.headers.get('x-github-event') || '';
    if (event === 'ping') return json({ ok: true, pong: true }); // (GitHub's hello, when the webhook is made)
    if (event !== 'push') return json({ ok: true, ignored: event || 'no event' });
    const p = parseJSON(new TextDecoder().decode(bytes)) || {};
    const where = place(ctx.env);
    const file = [...where.dir, 'glance.json'].join('/');
    const fromVault = p.repository && String(p.repository.full_name || '').toLowerCase() === `${where.owner}/${where.repo}`.toLowerCase();
    // (the push's commits, and its head commit too: GitHub can cut the list short on a big push)
    const commits = [...(Array.isArray(p.commits) ? p.commits : []), p.head_commit];
    const touched = fromVault && p.ref === `refs/heads/${branch}`
      && commits.some((c) => c && ['added', 'modified', 'removed'].some((k) => Array.isArray(c[k]) && c[k].includes(file)));
    if (!touched) return json({ ok: true, ignored: 'not the glance' });
    const lack = ['FEED_APNS_KEY', 'FEED_APNS_KEY_ID', 'FEED_APNS_TEAM_ID'].filter((k) => !ctx.env[k]);
    if (lack.length) return json({ error: 'setup', missing: lack }, 503);
    const { glance, feed } = await readGlance(ctx.env);
    const s = summarize(glance, feed, ctx.now);
    const sentFile = await getFile(ctx.env, 'glance/sent.json');
    const last = sentFile && parseJSON(sentFile.text);
    if (sameSign(last && last.sign, s)) return json({ ok: true, same: true, sent: 0 }); // (the same sign again goes nowhere)

    const quiet = s.waiting === 0 && !s.working;
    const more = !last || !last.sign || s.waiting > last.sign.waiting; // something new waits on him: that one may light up the screen
    const t = Math.floor(ctx.now / 1000);
    const state = contentState(s);
    const alert = { title: 'Muse Hub', body: s.waiting ? `${s.waiting} waiting on you${s.top[0] ? `: ${s.top[0]}` : ''}` : 'Nothing waiting on you' };
    const signal = giveUpAfter(20);
    let sent = 0;
    let dropped = 0;
    const startIt = (token) => apnsSend(ctx.env, ctx.now, token, {
      aps: {
        timestamp: t, event: 'start', 'content-state': state, 'stale-date': t + GLANCE_CONFIG.staleMinutes * 60,
        'attributes-type': GLANCE_CONFIG.attributes, attributes: { name: 'Muse Hub' }, alert,
      },
    }, 10, signal);
    for (const d of await listDevices(ctx.env)) {
      const forget = {}; // the tokens of this phone that are spent or gone, written back once
      let res = null;
      if (d.live) {
        res = await apnsSend(ctx.env, ctx.now, d.live, {
          aps: quiet
            ? { timestamp: t, event: 'end', 'content-state': state, 'dismissal-date': t + GLANCE_CONFIG.endAfterMinutes * 60 }
            : { timestamp: t, event: 'update', 'content-state': state, 'stale-date': t + GLANCE_CONFIG.staleMinutes * 60, ...(more ? { alert } : {}) },
        }, more || quiet ? 10 : 5, signal);
        // (an ended Live Activity's token is spent: the next time something waits, one is started afresh)
        if (res.ok && quiet) forget.live = null;
        if (!res.ok && goneToken(res)) {
          dropped++;
          forget.live = null;
          // (and this change still reaches the phone: a fresh one is started now, if there's something to show)
          res = d.start && !quiet ? await startIt(d.start) : null;
          if (res && !res.ok && goneToken(res)) { dropped++; forget.start = null; }
        }
      } else if (d.start && !quiet) {
        res = await startIt(d.start);
        if (!res.ok && goneToken(res)) { dropped++; forget.start = null; }
      }
      if (res && res.ok) sent++;
      if (Object.keys(forget).length) {
        await behindTheAnswer(ctx, putFile(ctx.env, devicePath(d.did), JSON.stringify({ ...withoutSha(d), ...forget }, null, 2) + '\n', `Muse Feed: Muse Penguin's spent push tokens let go (${d.did})`, d.sha));
      }
    }
    await putFile(ctx.env, 'glance/sent.json', JSON.stringify({ at: new Date(ctx.now).toISOString(), sign: { waiting: s.waiting, working: s.working, top: s.top } }, null, 2) + '\n', 'Muse Feed: glance pushed', sentFile && sentFile.sha)
      .catch(() => {}); // another push got there first: either way the phones have it
    return json({ ok: true, same: false, sent, dropped });
  }
  saveToken.bearer = true;
  push.bearer = true;

  return {
    'POST glance/device': addDevice,
    'GET glance': getGlance,
    'POST glance/token': saveToken,
    'POST glance/push': push,
  };
}

const withoutSha = ({ sha, ...rest }) => rest;

// GitHub's signature on a webhook delivery: "sha256=" and the HMAC of the body's very bytes, with the shared secret.
async function signedBy(secret, bytes, header) {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header);
  if (!m) return false;
  const key = await crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
  return timingSafe([...mac].map((b) => b.toString(16).padStart(2, '0')).join(''), m[1].toLowerCase());
}

function timingSafe(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
