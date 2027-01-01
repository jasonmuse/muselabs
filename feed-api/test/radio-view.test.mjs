// Tests for the Radio view (site/feed/radio.js, Hub › Radio), run in a pretend browser with a pretend DOM, the way
// queue-view.test.mjs runs the Queue: just enough of a document for the view to build its page, so what the panel
// shows, and what one tap sends, is covered by a test and not only by eye. Run: node --test feed-api/test/
// - The view talks to the real routes (feed-api/radio-panel.js, through handle(), signed in) over a pretend vault on
//   GitHub, so it is fed exactly what the routes send, and what it sends is what they take. The songs are made up
//   (radio-sample.json, in the shape of the radio PC's radio.json); muse-pro's part (doing an ask, writing the list)
//   is played by the tests, by hand.
// - The pretend clock starts at the sample's own "now" and moves only when a test moves it. The view's own timers
//   (the 5-second undo, its 5-second check) run on that clock, in order.
// - The pretend browser says "Reduce Motion", so every change here is instant: the motion is checked by eye (the PR's
//   GIF of the tap and the undo).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../index.js';
import { deriveKey, seal } from '../lib.js';
import { PART } from '../radio-panel.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const HUB = readFileSync(join(ROOT, 'site/feed/hub.js'), 'utf8'); // gives window.MuseUI: the real helpers the view builds with
const VIEW = readFileSync(join(ROOT, 'site/feed/radio.js'), 'utf8');
const CSS = readFileSync(join(ROOT, 'site/feed/feed.css'), 'utf8');
const SAMPLE = JSON.parse(readFileSync(join(HERE, 'radio-sample.json'), 'utf8'));
const NOW = Date.parse(SAMPLE.now);
const MIN = 60e3;
const ORIGIN = 'https://muselabs.app';
const TOK = ['vault', 'key'].join('-');
const ENV = { FEED_GITHUB_TOKEN: TOK, FEED_GITHUB_CLIENT_ID: 'client-x' };
const FEED = 'Notes/Muse Feed';
const ASKS = `${FEED}/radio/requests`;
const LIST = `${FEED}/radio.json`;
const iso = (t) => new Date(t).toISOString();
const at = (minsAgo) => iso(NOW - minsAgo * MIN);

// ---------- the pretend vault: GitHub's GraphQL read and its contents API (GET, and PUT with its sha rule) ----------
function pretendVault({ snapshot = SAMPLE.snapshot, note = SAMPLE.note.join('\n') } = {}) {
  const files = new Map();
  if (snapshot) files.set(LIST, JSON.stringify(snapshot));
  if (note) files.set('Lists/Muse Radio songs.md', note);
  let n = 0;
  const shaOf = (path) => `sha-${path.length}-${files.get(path).length}`;
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = init.method || 'GET';
    if (url.pathname === '/graphql') {
      const v = JSON.parse(init.body).variables;
      const blob = (expr) => { const p = expr.replace(/^main:/, ''); return files.has(p) ? { text: files.get(p) } : null; };
      const dir = v.reqs.replace(/^main:/, '');
      const entries = [...files].filter(([p]) => p.startsWith(`${dir}/`)).map(([p, text]) => ({ name: p.slice(dir.length + 1), type: 'blob', object: { text } }));
      return Response.json({ data: { repository: { snap: blob(v.snap), note: blob(v.note), reqs: entries.length ? { entries } : null, last: { history: { nodes: [{ committedDate: '2026-12-23T14:32:53Z' }] } } } } });
    }
    const m = /^\/repos\/jasonmuse\/muse-os\/contents\/(.+)$/.exec(url.pathname);
    if (!m) throw new Error(`unexpected fetch ${url.href}`);
    const path = decodeURIComponent(m[1]);
    if (method === 'GET') {
      if (!files.has(path)) return new Response('{}', { status: 404 });
      return Response.json({ sha: shaOf(path), content: Buffer.from(files.get(path), 'utf8').toString('base64') });
    }
    const body = JSON.parse(init.body);
    if (files.has(path) && body.sha !== shaOf(path)) return new Response('{}', { status: 422 });
    files.set(path, path.endsWith('.part') ? `b64:${body.content}` : Buffer.from(body.content, 'base64').toString('utf8'));
    n += 1;
    return Response.json({ content: { sha: `new-${n}` } });
  };
  return { files, fetch };
}
// muse-pro's part, and other devices', by hand.
const asksIn = (vault) => [...vault.files].filter(([p]) => p.startsWith(`${ASKS}/`)).map(([, t]) => JSON.parse(t)).sort((a, b) => a.id.localeCompare(b.id));
const putAsk = (vault, req) => vault.files.set(`${ASKS}/${req.id}.json`, JSON.stringify({ from: 'muselabs.app/feed', title: '', note: '', updated: '', ...req }));
const doAsk = (vault, id, changes) => { const p = `${ASKS}/${id}.json`; vault.files.set(p, JSON.stringify({ ...JSON.parse(vault.files.get(p)), ...changes })); };
const rewriteList = (vault, fn) => vault.files.set(LIST, JSON.stringify(fn(JSON.parse(vault.files.get(LIST)))));
const bench = (id, why = 'removed') => (l) => ({ ...l, on_air: l.on_air.filter((s) => s.id !== id), off_air: [{ ...l.on_air.find((s) => s.id === id), why }, ...l.off_air] });

let cookie = null; // one sign-in, his, for every pretend browser
async function signedIn() {
  if (!cookie) {
    const key = await deriveKey(TOK, 'muse-feed session v1');
    const iat = Math.floor(NOW / 1000) - 3600;
    cookie = `mf_s=${await seal(key, { t: 's', id: 146852983, login: 'jasonmuse', iat, exp: iat + 90 * 86400 })}`;
  }
  return cookie;
}

// ---------- the pretend page ----------
class FakeNode {}
const textNode = (t) => Object.assign(Object.create(FakeNode.prototype), { nodeType: 3, textContent: String(t) });
class El extends FakeNode {
  constructor(tag, doc) {
    super();
    this.tagName = String(tag).toUpperCase(); this.doc = doc;
    this.children = []; this.attributes = {}; this.listeners = {}; this.style = {};
    this.hidden = false; this.inert = false; this.disabled = false; this.checked = false; this.files = null; this.clicks = 0;
    this._text = ''; this._value = null;
    const set = new Set();
    this.classList = {
      add: (...cs) => cs.forEach((c) => set.add(c)),
      remove: (...cs) => cs.forEach((c) => set.delete(c)),
      toggle: (c, on) => { if (on === undefined) on = !set.has(c); if (on) set.add(c); else set.delete(c); return on; },
      contains: (c) => set.has(c),
    };
    Object.defineProperty(this, 'className', { get: () => [...set].join(' '), set: (v) => { set.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => set.add(c)); } });
  }
  // An input's value is what was typed, or else its value attribute (the way a browser starts one).
  get value() { return this._value ?? this.attributes.value ?? ''; }
  set value(v) { this._value = String(v); }
  get firstElementChild() { return this.children.find((c) => c instanceof El) || null; }
  get textContent() { return this._text + this.children.map((c) => c.textContent || '').join(''); }
  set textContent(v) { this.children = []; this._text = String(v); }
  // Like the browser's own append(): anything that is not a node becomes text, so a stray null would print the word "null".
  append(...kids) { for (const k of kids) this.children.push(k instanceof FakeNode ? k : textNode(k)); }
  replaceChildren(...kids) { this.children = []; this._text = ''; this.append(...kids); }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); if (k === 'hidden') this.hidden = true; }
  getAttribute(k) { return this.attributes[k] ?? null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  fire(type, more = {}) {
    const ev = { type, target: this, key: '', isComposing: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...more };
    for (const fn of this.listeners[type] || []) fn(ev);
    return ev;
  }
  click() { this.clicks += 1; this.fire('click'); }
  focus() { this.doc.activeElement = this; }
  select() {}
  contains(n) { return n === this || this.all().includes(n); }
  all() { const out = []; const walk = (n) => { for (const c of n.children) if (c instanceof El) { out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    if (sel.startsWith('#')) return this.all().filter((n) => n.id === sel.slice(1));
    if (sel.startsWith('.')) { const cs = sel.slice(1).split('.'); return this.all().filter((n) => cs.every((c) => n.classList.contains(c))); }
    return this.all().filter((n) => n.tagName === sel.toUpperCase());
  }
}
// A browser's FileReader, as much as the view uses: readAsDataURL, then onload.
class PretendFileReader {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`;
      if (this.onload) this.onload();
    }, (e) => { this.error = e; if (this.onerror) this.onerror(); });
  }
}

// A pretend browser, signed in, with the Hub's helpers and the Radio view loaded, over `vault`. The page's API calls
// (MuseHost.api, as app.js makes them) go to the real routes; `host.down` makes them fail instead (a status, or
// 'offline'), `host.throws` makes the call itself throw, and `host.signedOut` sends no sign-in.
function browser({ vault = pretendVault() } = {}) {
  globalThis.fetch = vault.fetch;
  const clock = { now: NOW };
  class PretendDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clock.now); }
    static now() { return clock.now; }
  }
  const onDocument = {};
  const document = {
    activeElement: null, hidden: false,
    createElement: (tag) => new El(tag, document),
    createTextNode: textNode,
    querySelector: (sel) => views[sel] || Object.values(views).map((v) => v.querySelector(sel)).find(Boolean) || null,
    getElementById: (id) => document.querySelector(`#${id}`),
    addEventListener: (type, fn) => { (onDocument[type] ||= []).push(fn); },
  };
  const views = { '#view-hub': new El('div', document), '#view-radio': new El('div', document) };
  const view = views['#view-radio'];
  const intervals = []; const timeouts = new Map(); let lastId = 0;
  const store = new Map();
  const host = { calls: [], toasts: [], down: null, throws: false, signedOut: false, holds: [] };
  const pending = new Set();
  const track = (p) => { pending.add(p); p.then(() => pending.delete(p), () => pending.delete(p)); return p; };
  async function answer(path, o) {
    if (host.down === 'offline') return { status: 0, offline: true, data: null };
    if (typeof host.down === 'number') return { status: host.down, data: { error: 'github' }, etag: null };
    const headers = new Headers(o.headers || {});
    if (!host.signedOut) headers.set('cookie', await signedIn());
    const init = { method: o.method || 'GET', headers };
    if (o.body !== undefined) { headers.set('content-type', 'application/json'); headers.set('origin', ORIGIN); init.body = JSON.stringify(o.body); }
    const res = await handle(new Request(`${ORIGIN}/feed/api/${path}`, init), ENV, { now: clock.now });
    let data = null;
    if (res.status !== 304) { try { data = await res.json(); } catch { data = null; } }
    return { status: res.status, data, etag: res.headers.get('etag') };
  }
  const context = vm.createContext({
    Node: FakeNode, document, Date: PretendDate, URL, navigator: {}, crypto: globalThis.crypto, FileReader: PretendFileReader,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    location: { hash: '' },
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (fn) => { fn(); return 0; },
    setInterval: (fn, every) => { intervals.push({ fn, every }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn, ms = 0) => { lastId += 1; timeouts.set(lastId, { fn, due: clock.now + (Number(ms) || 0) }); return lastId; },
    clearTimeout: (id) => { timeouts.delete(id); },
    addEventListener: () => {},
  });
  context.window = context;
  context.window.MuseHost = {
    api: async (path, o = {}) => {
      host.calls.push({ path, method: o.method || 'GET', body: o.body === undefined ? undefined : JSON.parse(JSON.stringify(o.body)), keepalive: Boolean(o.keepalive), etag: (o.headers || {})['if-none-match'] });
      const hold = host.holds.find((h) => h.path === path);
      if (hold) { if (hold.skip > 0) hold.skip -= 1; else { host.holds.splice(host.holds.indexOf(hold), 1); await hold.gate; } }
      if (host.throws) throw new Error('network');
      return track(answer(path, o));
    },
    toast: (t) => { host.toasts.push(String(t)); },
    remember: () => {}, nextCheck: () => 'soon', sendError: () => '', prsReady: () => false, livePrs: () => null, liveBuilds: () => [], refreshPrs: () => {}, check: () => {},
  };
  vm.runInContext(HUB, context, { filename: 'hub.js' });
  const before = intervals.length;
  const quiet = new Set(timeouts.keys()); // hub.js's own, never run here
  vm.runInContext(VIEW, context, { filename: 'radio.js' });
  assert.equal(intervals.length, before + 1, 'the view keeps one timer');
  const tick = intervals[before];
  let ticked = clock.now;
  // Until every answer the view is waiting for has come, and what it does with them has run.
  const settle = async () => {
    for (let idle = 0; idle < 8;) {
      if (pending.size) { await Promise.allSettled([...pending]); idle = 0; continue; }
      await new Promise((r) => setImmediate(r)); idle += 1;
    }
  };
  // For what the view does off the API (reading a file, its hash): wait for it, a few real milliseconds at a time.
  const until = async (ok, what) => {
    const end = Date.now() + 5000;
    while (!ok()) { if (Date.now() > end) assert.fail(`waited for ${what}`); await new Promise((r) => setTimeout(r, 5)); await settle(); }
  };
  // Time passes: the view's 5-second check and any of its timeouts run on the pretend clock, in order.
  async function pass(ms) {
    const end = clock.now + ms;
    for (;;) {
      const next = [...timeouts].filter(([id, t]) => !quiet.has(id) && t.due <= end).sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
      const tickAt = ticked + tick.every;
      if (next && next[1].due <= tickAt) { timeouts.delete(next[0]); clock.now = Math.max(clock.now, next[1].due); next[1].fn(); }
      else if (tickAt <= end) { clock.now = tickAt; ticked = tickAt; tick.fn(); }
      else break;
      await settle();
    }
    clock.now = end;
  }
  return {
    view, document, host, vault, clock, settle, until, pass,
    tab: context.window.MuseTabs.radio,
    find: (sel) => view.querySelector(sel),
    // He opens the view.
    open: async () => { context.window.MuseTabs.radio.shown(); await settle(); },
    // He comes back to the page.
    back: async () => { for (const fn of onDocument.visibilitychange || []) fn(); await settle(); },
    // The nth call to `path` from now waits until the returned function is called.
    hold: (path, nth = 1) => {
      let release; const gate = new Promise((r) => { release = r; });
      host.holds.push({ path, skip: nth - 1, gate });
      return async () => { release(); await settle(); };
    },
    gets: () => host.calls.filter((c) => c.method === 'GET').length,
    posts: () => host.calls.filter((c) => c.method === 'POST'),
  };
}
const chip = (b) => { const c = b.find('.hx-live'); return c ? `${c.className} | ${c.querySelector('.hx-live-t').textContent}` : ''; };
const foldOf = (b, id) => b.view.all().find((n) => n.attributes['data-fold'] === id) || null;
const songRows = (root) => (root ? root.querySelectorAll('.r-song') : []);
const nameOf = (row) => row.querySelector('.r-song-t').textContent;
const onAir = (b) => songRows(b.find('#radio-on')).map(nameOf);
const offAir = (b) => songRows(foldOf(b, 'radio-off') || b.find('#radio-off')).map(nameOf);
const song = (b, name) => b.view.querySelectorAll('.r-song').find((r) => nameOf(r) === name) || null;
const askRows = (b, part = 'asks') => { const s = b.find(`#radio-${part}`); return s ? s.querySelectorAll('.r-req') : []; };
const askText = (row) => [row.querySelector('.hub-job-e').textContent, row.querySelector('.hub-now-title').textContent, row.querySelector('.hub-now-sub').textContent];
const tap = async (b, node, what = 'a button') => { assert.ok(node, `there is ${what} to tap`); node.click(); await b.settle(); };
const type = async (b, sel, text) => { const box = b.find(sel); box.value = text; box.fire('input'); await b.settle(); return box; };
const choose = (b, file) => { const input = b.find('#radio-file'); input.files = [file]; input.fire('change'); };
const button = (b, text) => b.view.querySelectorAll('button').find((n) => n.textContent === text) || null;
const noStrays = (b) => assert.doesNotMatch(b.view.textContent, /\bnull\b|undefined|NaN|\[object/, 'no stray value is printed');

// ---------- what it shows ----------
test('radio view: one answer draws the count, a LIVE chip, the add box and On air in the list’s order; the bench is folded away', async () => {
  const b = browser();
  b.tab.shown();
  assert.ok(b.find('.hub-skel'), 'until the first answer: the shimmer, and no songs');
  assert.equal(b.view.querySelectorAll('.r-song').length, 0);
  assert.equal(chip(b), 'hx-live old | freshness unknown', 'nothing read yet, so nothing is called live');
  await b.settle();
  assert.equal(b.find('.hub-skel'), null);
  assert.equal(b.find('.hx-h1').textContent, '8 on air');
  assert.equal(chip(b), 'hx-live ok | LIVE, data under a minute old');
  assert.match(b.find('.hx-asof').textContent, /^Muse Radio·22m of music/);
  assert.equal(b.find('.hx-date').textContent, 'list from 2m ago', 'and how old the radio PC’s own list is');
  assert.deepEqual(onAir(b), ['Sample Sunrise', 'Pocket Synth', 'Lemon Shop · Tiny Band', 'Cloud Bossa', 'Rainy Arcade · Made Up Trio', 'Boss Theme 2 · Pretend Composer', 'Niño Lindo · Café Señorita', 'Snow Tiles']);
  const on = b.find('#radio-on');
  assert.equal(on.querySelector('.hub-head').textContent, '🟢On air8 songs');
  const rows = songRows(on);
  assert.deepEqual(rows.slice(0, 4).map((r) => r.querySelector('.r-song-m').textContent), ['2:10 · 🎹', '1:52 · 🎹', '3:04 · 📁', '2:41 · 🤖']);
  for (const r of rows) assert.equal(r.querySelector('button').className, 'r-off', 'every song on air has its one-tap −');
  assert.equal(rows[2].querySelector('button').getAttribute('aria-label'), 'Take Lemon Shop off air');
  // The bench is one closed fold, with its count, and each song on it can come back.
  const benchFold = foldOf(b, 'radio-off');
  assert.match(benchFold.querySelector('.hub-fold-head').textContent, /^⚪ Off air · 3on the bench/);
  assert.equal(benchFold.classList.contains('on'), false);
  assert.equal(benchFold.querySelector('.hub-fold-in').inert, true);
  assert.deepEqual(offAir(b), ['Old Demo', 'Loud Song · Somebody Else', 'Benched Tune · Sample Artist']);
  assert.deepEqual(songRows(benchFold).map((r) => r.querySelector('button').textContent), ['Bring back', 'Bring back', 'Bring back']);
  // No asks yet: that part is not drawn at all.
  assert.equal(b.find('#radio-asklist').children.length, 0);
  assert.ok(b.find('#radio-link') && b.find('#radio-pick') && b.find('#radio-find'), 'the add box and the search are there');
  assert.equal(b.find('#radio-go').disabled, true, 'Add waits for a link');
  assert.deepEqual(b.host.calls.map((c) => [c.method, c.path, c.etag]), [['GET', 'radio', undefined]], 'one read, and it asks for everything');
  assert.match(b.find('.foot').textContent, /^Read from the vault on GitHub\..+nothing is ever deleted\.$/);
  noStrays(b);
});

// ---------- one tap, and its undo ----------
test('radio view: one tap marks a song as leaving and sends nothing for 5 seconds; Undo inside them sends nothing, ever', async () => {
  const b = browser();
  await b.open();
  const glide = song(b, 'Pocket Synth').getAttribute('style');
  assert.match(glide, /^view-transition-name: r-[a-z0-9]+$/);
  await tap(b, song(b, 'Pocket Synth').querySelector('.r-off'), 'a −');
  let row = song(b, 'Pocket Synth');
  assert.ok(row.classList.contains('leaving'));
  assert.equal(row.querySelector('.r-song-m').textContent, 'Taking it off in a moment…');
  assert.equal(row.querySelector('button').textContent, 'Undo');
  assert.equal(row.getAttribute('style'), glide, 'the same glide name, so the row changes in place instead of popping');
  assert.equal(b.posts().length, 0, 'nothing is sent yet');
  await b.pass(4500);
  assert.equal(b.posts().length, 0, '4.5 seconds on: still nothing sent');
  await tap(b, song(b, 'Pocket Synth').querySelector('.r-undo'), 'Undo');
  row = song(b, 'Pocket Synth');
  assert.equal(row.classList.contains('leaving'), false);
  assert.equal(row.querySelector('.r-song-m').textContent, '1:52 · 🎹');
  assert.equal(row.querySelector('button').textContent, '−');
  assert.equal(row.getAttribute('style'), glide);
  await b.pass(2 * MIN);
  assert.equal(b.posts().length, 0, 'undone: nothing goes, however long he waits');
  assert.equal(asksIn(b.vault).length, 0, 'and nothing reached the vault');
  assert.equal(b.find('.hx-h1').textContent, '8 on air');
  assert.deepEqual(b.host.toasts, []);
});

test('radio view: left alone, the tap goes after 5 seconds, and the song says "coming off…" until muse-pro has benched it', async () => {
  const b = browser();
  await b.open();
  const glide = song(b, 'Lemon Shop · Tiny Band').getAttribute('style');
  await tap(b, song(b, 'Lemon Shop · Tiny Band').querySelector('.r-off'));
  const release = b.hold('radio/remove');
  await b.pass(5000);
  // On its way: no button left to tap twice.
  let row = song(b, 'Lemon Shop · Tiny Band');
  assert.equal(row.querySelector('button'), null);
  assert.equal(row.querySelector('.r-busy').textContent, 'coming off…');
  assert.deepEqual(b.posts().map((c) => [c.path, c.body, c.keepalive]), [['radio/remove', { song: 'aaaa0003' }, true]], 'one ask, sent so it survives the page closing');
  await release();
  assert.deepEqual(b.host.toasts, ['“Lemon Shop” comes off air at muse-pro’s next pass.']);
  const [saved] = asksIn(b.vault);
  assert.deepEqual([saved.kind, saved.song, saved.title, saved.state], ['remove', 'aaaa0003', 'Tiny Band - Lemon Shop', 'queued'], 'the title is the list’s, never the page’s');
  // The list is read again at once, in full, and the ask shows, with the song waiting on it.
  assert.deepEqual([b.host.calls.at(-1).path, b.host.calls.at(-1).etag], ['radio', undefined]);
  assert.equal(song(b, 'Lemon Shop · Tiny Band').querySelector('.r-busy').textContent, 'coming off…');
  assert.equal(b.find('#radio-asks').querySelector('.hub-head').textContent, '📨Your asks1 moving');
  assert.deepEqual(askText(askRows(b)[0]), ['⏳', 'Take off air: Tiny Band - Lemon Shop', 'Waiting for muse-pro · just now · muse-pro checks every 2 minutes.']);
  // muse-pro's next pass: the song goes to the bench, and the ask is done, with its line.
  rewriteList(b.vault, (l) => ({ ...bench('aaaa0003')(l), at: iso(b.clock.now) }));
  doAsk(b.vault, saved.id, { state: 'done', note: 'Off air. It’s on the bench: bring it back any time.', updated: iso(b.clock.now) });
  await b.pass(20e3); // while an ask is moving, the view reads every 20 seconds
  assert.equal(b.find('.hx-h1').textContent, '7 on air');
  assert.equal(onAir(b).includes('Lemon Shop · Tiny Band'), false);
  row = song(b, 'Lemon Shop · Tiny Band');
  assert.equal(row.querySelector('button').textContent, 'Bring back');
  assert.equal(row.getAttribute('style'), glide, 'one glide name on air and on the bench, so with the bench open the row slides from one to the other');
  assert.deepEqual(askText(askRows(b)[0]), ['✅', 'Take off air: Tiny Band - Lemon Shop', 'Done · just now · Off air. It’s on the bench: bring it back any time.']);
  assert.match(b.find('#radio-asks').querySelector('.hub-head').textContent, /0 moving$/);
  noStrays(b);
});

test('radio view: Bring back on the bench sends at once, and the song says "coming back…" until it is on air', async () => {
  const b = browser();
  await b.open();
  await tap(b, foldOf(b, 'radio-off').querySelector('.hub-fold-head'), 'the bench');
  assert.equal(foldOf(b, 'radio-off').querySelector('.hub-fold-in').inert, false, 'opened');
  await tap(b, song(b, 'Loud Song · Somebody Else').querySelector('.r-on'), 'Bring back');
  assert.deepEqual(b.posts().map((c) => [c.path, c.body, c.keepalive]), [['radio/restore', { song: 'bbbb0002' }, false]]);
  assert.deepEqual(b.host.toasts, ['“Loud Song” is coming back on air.']);
  assert.equal(song(b, 'Loud Song · Somebody Else').querySelector('.r-busy').textContent, 'coming back…');
  assert.ok(foldOf(b, 'radio-off').classList.contains('on'), 'the bench he opened stays open through the redraw');
  assert.deepEqual(askText(askRows(b)[0]).slice(0, 2), ['⏳', 'Bring back: Somebody Else - Loud Song']);
  assert.equal(asksIn(b.vault)[0].kind, 'restore');
});

test('radio view: a tap that does not go through says why, and one the list already did says that and reads the list again', async () => {
  const b = browser();
  await b.open();
  // A tick in the note took this one off while the page still showed it: tapping again would only fail again.
  rewriteList(b.vault, bench('aaaa0004'));
  await tap(b, song(b, 'Cloud Bossa').querySelector('.r-off'));
  await b.pass(5000);
  assert.deepEqual(b.host.toasts, ['“Cloud Bossa” is already off air.']);
  assert.equal(b.host.calls.at(-1).path, 'radio', 'it reads the list again at once');
  assert.equal(song(b, 'Cloud Bossa').querySelector('button').textContent, 'Bring back', 'and the song shows where it really is');
  assert.equal(asksIn(b.vault).length, 0);
  // Offline: the song stays on air, with its − to tap again.
  b.host.down = 'offline';
  await tap(b, song(b, 'Snow Tiles').querySelector('.r-off'));
  await b.pass(5000);
  assert.equal(b.host.toasts.at(-1), 'You look offline. Try again when you’re back.');
  assert.equal(song(b, 'Snow Tiles').classList.contains('leaving'), false);
  assert.equal(song(b, 'Snow Tiles').querySelector('button').textContent, '−');
  // Forty asks in ten minutes: the route's limit, in words.
  b.host.down = null;
  for (let i = 0; i < 40; i += 1) putAsk(b.vault, { id: `20261230-2159${String(i).padStart(2, '0')}-abcd${String(i).padStart(2, '0')}`, at: iso(b.clock.now - (i + 1) * 1000), kind: 'add', state: 'done', link: `https://example.com/${i}.mp3` });
  await tap(b, song(b, 'Snow Tiles').querySelector('.r-off'));
  await b.pass(5000);
  assert.equal(b.host.toasts.at(-1), 'That’s a lot at once. Try again in a few minutes.');
  assert.equal(song(b, 'Snow Tiles').querySelector('button').textContent, '−');
  assert.equal(asksIn(b.vault).filter((q) => q.kind === 'remove').length, 0);
});

// ---------- his asks ----------
test('radio view: every ask shows its state in words, newest first; one muse-pro has not picked up says so; Wanted has its own part', async () => {
  const vault = pretendVault();
  const file = (name, size) => ({ name, size, parts: Math.ceil(size / PART), sha256: 'a'.repeat(64), mine: false });
  for (const q of [
    { id: '20261230-212000-aa0006', at: at(40), kind: 'add', state: 'uploading', title: 'half a song', file: file('half a song.mp3', 9e6) },
    { id: '20261230-213000-aa0001', at: at(30), kind: 'add', state: 'wanted', link: 'https://youtu.be/sample1', title: 'Sample Artist - A Song From YouTube', note: 'YouTube links aren’t ripped. Add the mp3 and it goes on air.', updated: at(29) },
    { id: '20261230-213500-aa0005', at: at(25), kind: 'remove', state: 'done', song: 'bbbb0002', title: 'Somebody Else - Loud Song', note: 'Off air. It’s on the bench: bring it back any time.', updated: at(24) },
    { id: '20261230-214000-aa0002', at: at(15), kind: 'add', state: 'queued', link: 'https://example.com/tune.mp3' },
    { id: '20261230-214500-aa0007', at: at(12), kind: 'add', state: 'cancelled', title: '<b>bold</b> & "quotes"' },
    { id: '20261230-215000-aa0003', at: at(10), kind: 'add', state: 'working', title: 'Tiny Band - New One', file: file('Tiny Band - New One.mp3', 5e6), note: 'In the songs folder; on air from the next song change.', updated: at(1) },
    { id: '20261230-215500-aa0004', at: at(5), kind: 'add', state: 'failed', title: 'voice memo', file: file('voice memo.mp3', 9e5), note: 'muse-pro couldn’t read that file as music. Try another copy.', updated: at(4) },
  ]) putAsk(vault, q);
  const b = browser({ vault });
  await b.open();
  assert.equal(b.find('#radio-asks').querySelector('.hub-head').textContent, '📨Your asks3 moving');
  const rows = askRows(b);
  assert.deepEqual(rows.map(askText), [
    ['❌', 'Add: voice memo', 'Didn’t work · 4m ago · muse-pro couldn’t read that file as music. Try another copy.'],
    ['🔧', 'Add: Tiny Band - New One', 'muse-pro is on it · 1m ago · In the songs folder; on air from the next song change.'],
    ['↩️', 'Add: <b>bold</b> & "quotes"', 'Cancelled · 12m ago'],
    ['⏳', 'Add: an mp3 link', 'Waiting for muse-pro · an mp3 link · 15m ago · muse-pro hasn’t picked this up yet. It will when it’s back; nothing is lost.'],
    ['✅', 'Take off air: Somebody Else - Loud Song', 'Done · 24m ago · Off air. It’s on the bench: bring it back any time.'],
    ['⬆️', 'Add: half a song', 'Uploading · 40m ago · The upload stopped part way. Add it again.'],
  ]);
  assert.ok(rows[0].classList.contains('failed'), 'a failure looks like one');
  assert.deepEqual(rows[2].querySelectorAll('b').map((n) => n.textContent), ['Add: '], 'a title is text, never markup');
  const link = rows[3].querySelector('a');
  assert.deepEqual([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')], ['https://example.com/tune.mp3', '_blank', 'noopener noreferrer']);
  // A link that can't be ripped waits in its own part, with the one thing to do about it.
  const wanted = b.find('#radio-wanted');
  assert.equal(wanted.querySelector('.hub-head').textContent, '⭐Wanted1 song');
  assert.match(wanted.querySelector('.hub-sub').textContent, /^Links that can’t be ripped\. Add the mp3 for one and it goes on air\.$/);
  const [w] = askRows(b, 'wanted');
  assert.deepEqual(askText(w), ['⭐', 'Add: Sample Artist - A Song From YouTube', 'Wanted · YouTube · 29m ago · YouTube links aren’t ripped. Add the mp3 and it goes on air.']);
  assert.equal(w.querySelector('a').getAttribute('href'), 'https://youtu.be/sample1');
  await tap(b, w.querySelector('.r-want'), 'Add the mp3');
  assert.equal(b.find('#radio-file').clicks, 1, 'it opens the file picker for that song');
  noStrays(b);
});

test('radio view: a pasted link goes as one ask, the same link again says so, and one the route refuses says why under the box', async () => {
  const b = browser();
  await b.open();
  const add = b.find('#radio-go');
  await type(b, '#radio-link', 'listen to this https://open.spotify.com/track/abc123?si=x, so good');
  assert.equal(add.disabled, false, 'something to add: Add is ready');
  await tap(b, add, 'Add');
  assert.deepEqual(b.posts().map((c) => [c.path, c.body]), [['radio/add', { link: 'listen to this https://open.spotify.com/track/abc123?si=x, so good' }]], 'what he pasted goes as it is: the route finds the link in it');
  assert.equal(b.find('#radio-link').value, '', 'the box empties');
  assert.equal(add.disabled, true);
  assert.deepEqual(b.host.toasts, ['Got it. muse-pro looks at it within a couple of minutes.']);
  const [row] = askRows(b);
  assert.deepEqual(askText(row), ['⏳', 'Add: a Spotify link', 'Waiting for muse-pro · Spotify · just now · muse-pro checks every 2 minutes.']);
  assert.equal(row.querySelector('a').getAttribute('href'), 'https://open.spotify.com/track/abc123?si=x');
  // The same link again, with Enter this time: the same ask, and it says so.
  await type(b, '#radio-link', 'https://open.spotify.com/track/abc123?si=x');
  const enter = b.find('#radio-link').fire('keydown', { key: 'Enter' });
  await b.settle();
  assert.equal(enter.defaultPrevented, true);
  assert.equal(b.host.toasts.at(-1), 'That link is already on the list.');
  assert.equal(asksIn(b.vault).length, 1);
  // Not an https link: the route's reason, under the box, and what he typed stays.
  await type(b, '#radio-link', 'http://example.com/song.mp3');
  await tap(b, add);
  const err = b.find('#radio-err');
  assert.deepEqual([err.hidden, err.getAttribute('role'), err.textContent], [false, 'alert', 'That isn’t an https link']);
  assert.equal(b.find('#radio-link').value, 'http://example.com/song.mp3');
  assert.equal(asksIn(b.vault).length, 1);
  // A good one clears the line.
  await type(b, '#radio-link', 'https://youtu.be/xyz');
  await tap(b, add);
  assert.equal(err.hidden, true);
  assert.equal(asksIn(b.vault).length, 2);
});

test('radio view: an mp3 goes up in 4 MB pieces, with its row and a progress bar from the start, then waits for muse-pro', async () => {
  const b = browser();
  await b.open();
  await tap(b, b.find('#radio-pick'), 'Pick an mp3');
  assert.equal(b.find('#radio-file').clicks, 1, 'the file picker opens');
  const bytes = Buffer.alloc(PART + 1000, 1); bytes.write('ID3', 0, 'latin1');
  choose(b, new File([bytes], 'My Song.mp3', { type: 'audio/mpeg' }));
  await b.until(() => b.find('#radio-name'), 'the name box');
  assert.equal(b.find('#radio-name').value, 'My Song');
  assert.equal(b.document.activeElement, b.find('#radio-name'), 'ready to rename');
  b.find('#radio-mine').checked = true;
  const release = b.hold('radio/part', 2);
  await tap(b, button(b, 'Put it on air'), 'Put it on air');
  await b.until(() => b.host.calls.filter((c) => c.path === 'radio/part').length === 2, 'the second piece');
  assert.deepEqual(b.posts()[0].body, { file: { name: 'My Song', size: PART + 1000, parts: 2, sha256: createHash('sha256').update(bytes).digest('hex'), mine: true } });
  // Half way: its row, with how far it is (before the list has read it back).
  const [row] = askRows(b);
  assert.deepEqual(askText(row), ['⬆️', 'Add: My Song', 'Uploading · piece 1 of 2']);
  const bar = row.querySelector('.r-bar');
  assert.deepEqual([bar.getAttribute('role'), bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')], ['progressbar', '1', '2']);
  assert.equal(bar.querySelector('i').getAttribute('style'), 'width: 50%');
  await release();
  await b.until(() => b.host.toasts.length, 'the toast');
  assert.deepEqual(b.host.toasts, ['“My Song” is uploaded. muse-pro puts it on air within a couple of minutes.']);
  const [saved] = asksIn(b.vault);
  assert.deepEqual([saved.state, saved.file.name, saved.file.parts, saved.file.mine], ['queued', 'My Song.mp3', 2, true]);
  const parts = [...b.vault.files.keys()].filter((p) => p.includes('/radio/uploads/')).sort();
  assert.deepEqual(parts.map((p) => p.split('/').pop()), [`${saved.id}-1.part`, `${saved.id}-2.part`]);
  assert.equal(b.vault.files.get(parts[0]), `b64:${bytes.subarray(0, PART).toString('base64')}`);
  assert.equal(b.vault.files.get(parts[1]), `b64:${bytes.subarray(PART).toString('base64')}`);
  assert.deepEqual(askText(askRows(b)[0]), ['⏳', 'Add: My Song', 'Waiting for muse-pro · just now · muse-pro checks every 2 minutes.']);
  noStrays(b);
});

test('radio view: a file that is not an mp3, or is too big, is turned away under the box before anything is sent', async () => {
  const b = browser();
  await b.open();
  const err = b.find('#radio-err');
  choose(b, new File([Buffer.from('RIFF----WAVEfmt ')], 'memo.wav', { type: 'audio/wav' }));
  await b.until(() => !err.hidden, 'the line');
  assert.equal(err.textContent, 'Pick an mp3 file.');
  choose(b, new File([Buffer.from('not really music at all')], 'fake.mp3', { type: 'audio/mpeg' }));
  await b.until(() => err.textContent !== 'Pick an mp3 file.', 'the next line');
  assert.equal(err.textContent, 'That file doesn’t look like an mp3.');
  choose(b, { name: 'long.mp3', type: 'audio/mpeg', size: 31 * 1024 * 1024 });
  await b.until(() => /30 MB/.test(err.textContent), 'the size line');
  assert.equal(err.textContent, 'That mp3 is over 30 MB. Drop it in the songs folder on the PC instead.');
  assert.equal(b.find('#radio-name'), null, 'no name box for a file it won’t take');
  assert.equal(b.posts().length, 0);
});

// ---------- finding a song ----------
test('radio view: Find a song looks through both lists, with or without accents, and the boxes keep what he typed through every redraw', async () => {
  const b = browser();
  await b.open();
  const box = b.find('#radio-find'); const link = b.find('#radio-link');
  link.value = 'half typed';
  await type(b, '#radio-find', 'NINO');
  assert.deepEqual(onAir(b), ['Niño Lindo · Café Señorita']);
  assert.match(b.find('#radio-on').querySelector('.hub-head').textContent, /1 found$/);
  assert.equal(b.find('#radio-off'), null, 'nothing on the bench matches, so no bench part');
  assert.equal(foldOf(b, 'radio-off'), null);
  await type(b, '#radio-find', 'somebody');
  assert.deepEqual(onAir(b), []);
  assert.equal(b.find('#radio-on').querySelector('.hub-now-empty').textContent, 'No song on air matches.');
  assert.deepEqual(offAir(b), ['Loud Song · Somebody Else']);
  assert.equal(b.find('#radio-off').querySelector('.hub-head').textContent, '⚪Off air1 found', 'while he searches, the bench is open');
  assert.equal(b.find('#radio-find'), box, 'the same search box, never rebuilt');
  assert.equal(b.find('#radio-link'), link);
  assert.equal(link.value, 'half typed', 'and the link box keeps what he typed');
  await type(b, '#radio-find', '');
  assert.equal(onAir(b).length, 8);
  assert.ok(foldOf(b, 'radio-off'), 'back to the folded bench');
  assert.equal(b.host.calls.length, 1, 'searching never asks the API');
});

test('radio view: past 40 songs the rest of On air folds away, and a search still finds any of them', async () => {
  const many = Array.from({ length: 45 }, (_, i) => ({ id: (0xcc000000 + i).toString(16), title: `Song ${i + 1}`, length: '2:00', made: 'mine' }));
  const b = browser({ vault: pretendVault({ snapshot: { ...SAMPLE.snapshot, on_air: many } }) });
  await b.open();
  assert.equal(b.find('.hx-h1').textContent, '45 on air');
  assert.match(b.find('.hx-asof').textContent, /·1h 30m of music/);
  const on = b.find('#radio-on');
  assert.match(on.querySelector('.hub-head').textContent, /45 songs$/);
  const rest = foldOf(b, 'radio-more');
  assert.match(rest.querySelector('.hub-fold-head').textContent, /^The rest on air5 more/);
  assert.deepEqual(songRows(rest).map(nameOf), ['Song 41', 'Song 42', 'Song 43', 'Song 44', 'Song 45']);
  assert.equal(songRows(on).length, 45, 'every one of them is on the page');
  await type(b, '#radio-find', 'song 44');
  assert.deepEqual(onAir(b), ['Song 44']);
  assert.equal(foldOf(b, 'radio-more'), null);
});

// ---------- accurate when he looks ----------
test('radio view: with only the song-list note’s old copy, it says so, and the chip counts from the note, not from this answer', async () => {
  const b = browser({ vault: pretendVault({ snapshot: null }) });
  await b.open();
  assert.match(b.find('.r-old').textContent, /^This list is the song-list note’s last copy on GitHub, so it can be a few days old\./);
  assert.match(chip(b), /^hx-live old \| STALE, data (?:10527 min|7 days) old$/, 'a week-old copy is never called live');
  assert.equal(b.find('.hx-date').textContent, 'list from 7d ago');
  assert.deepEqual(onAir(b), ['Sample Sunrise', 'Pocket Synth']);
  assert.deepEqual(offAir(b), ['Old Demo']);
});

test('radio view: the chip says LIVE while answers come; when they stop the list stays, with a line why, amber after 5 minutes, grey after 30', async () => {
  const b = browser();
  await b.open();
  await b.pass(60e3);
  assert.equal(chip(b), 'hx-live ok | LIVE, data under a minute old', 'a 304 ("nothing new") is a fresh answer too');
  b.host.down = 502;
  await b.pass(60e3);
  assert.equal(chip(b), 'hx-live ok | LIVE, data 1 min old');
  assert.equal(b.find('.fresh-banner').textContent, 'The radio’s list didn’t answer just now. It tries again by itself.');
  assert.equal(b.find('.hx-h1').textContent, '8 on air', 'the last list stays on screen beside the warning');
  await b.pass(5 * MIN);
  assert.equal(chip(b), 'hx-live warn | data 6 min old', 'amber after five minutes');
  await b.pass(27 * MIN);
  assert.equal(chip(b), 'hx-live old | STALE, data 33 min old', 'grey after thirty');
  assert.equal(b.find('.hx-live').getAttribute('role'), 'status');
  b.host.down = null;
  await b.pass(3 * MIN);
  assert.equal(chip(b), 'hx-live ok | LIVE, data under a minute old');
  assert.equal(b.find('.fresh-banner'), null);
});

test('radio view: it reads every minute when nothing is moving, every 20 seconds while something is, never off screen, and at once when he comes back', async () => {
  const b = browser();
  await b.open();
  assert.equal(b.gets(), 1);
  await b.pass(55e3);
  assert.equal(b.gets(), 1, 'nothing moving: no read for a minute');
  await b.pass(5e3);
  assert.equal(b.gets(), 2, 'a minute on: it asks "anything new?"');
  assert.ok(b.host.calls.at(-1).etag, 'with the last answer’s tag');
  // An ask from another device: once the view has seen it, it reads every 20 seconds, and the song shows it.
  putAsk(b.vault, { id: '20261230-220100-ab0001', at: iso(b.clock.now), kind: 'remove', state: 'queued', song: 'aaaa0001', title: 'Sample Sunrise' });
  await b.pass(60e3);
  assert.equal(b.gets(), 3);
  assert.equal(song(b, 'Sample Sunrise').querySelector('.r-busy').textContent, 'coming off…');
  await b.pass(20e3);
  assert.equal(b.gets(), 4, 'twenty seconds on: again');
  // Another view is open, or the page is in the background: no reads, however long.
  b.view.hidden = true;
  await b.pass(5 * MIN);
  assert.equal(b.gets(), 4, 'another view is open');
  b.view.hidden = false; b.document.hidden = true;
  await b.pass(5 * MIN);
  assert.equal(b.gets(), 4, 'the page is in the background');
  b.document.hidden = false;
  await b.back();
  assert.equal(b.gets(), 5, 'back on the page: it reads at once');
  // After a miss it waits twice as long, then four times (here 40, then 80 seconds).
  b.host.down = 502;
  await b.pass(20e3);
  assert.equal(b.gets(), 6, 'this read fails');
  await b.pass(35e3);
  assert.equal(b.gets(), 6, '35 seconds after a miss: it waits');
  await b.pass(5e3);
  assert.equal(b.gets(), 7, '40 seconds after a miss: it tries again');
  await b.pass(75e3);
  assert.equal(b.gets(), 7);
  await b.pass(5e3);
  assert.equal(b.gets(), 8, '80 seconds after two misses');
});

test('radio view: signed out, offline, a route that fails, or no list at all: each says what is wrong, in words, and it gets better by itself', async () => {
  const out = browser(); out.host.signedOut = true;
  await out.open();
  assert.equal(out.find('.empty-card').textContent, '🔌Can’t load the radio right nowSign in again to see the radio.', 'the real route said 401');
  assert.equal(out.find('.hub-skel'), null, 'an answer came, so the shimmer is gone');
  const off = browser(); off.host.down = 'offline';
  await off.open();
  assert.match(off.find('.empty-card').textContent, /You look offline\. It tries again by itself\.$/);
  const thrown = browser(); thrown.host.throws = true;
  await thrown.open();
  assert.match(thrown.find('.empty-card').textContent, /You look offline/, 'a read that throws is a miss, not a crash');
  const down = browser(); down.host.down = 502;
  await down.open();
  assert.match(down.find('.empty-card').textContent, /The radio’s list didn’t answer just now\. It tries again by itself\.$/);
  assert.equal(down.find('.hx-h1').textContent, 'Muse Radio');
  assert.match(down.find('.hx-asof').textContent, /not read yet$/);
  down.host.down = null;
  await down.pass(2 * MIN);
  assert.equal(down.find('.hx-h1').textContent, '8 on air', 'and it gets better by itself');
  const none = browser({ vault: pretendVault({ snapshot: null, note: null }) });
  await none.open();
  assert.equal(none.find('.empty-card').textContent, '📻No song list yetThe radio’s list could not be found. It checks again by itself.');
  for (const b of [out, off, thrown, down, none]) noStrays(b);
});

test('radio view: every id on the page is used once and every glide name once, with asks, a leaving song and both lists on screen', async () => {
  const vault = pretendVault();
  putAsk(vault, { id: '20261230-215000-ab0001', at: at(10), kind: 'remove', state: 'queued', song: 'aaaa0002', title: 'Pocket Synth' });
  putAsk(vault, { id: '20261230-213000-ab0002', at: at(30), kind: 'add', state: 'wanted', link: 'https://youtu.be/sample2', title: 'A Wanted Song', updated: at(29) });
  const b = browser({ vault });
  await b.open();
  await tap(b, song(b, 'Cloud Bossa').querySelector('.r-off'));
  const ids = b.view.all().map((n) => n.id).filter(Boolean);
  assert.ok(ids.length >= 12);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'two things with one id: the second is never found (Add once never greyed out)');
  const names = b.view.all().map((n) => n.getAttribute('style')).filter((s) => /view-transition-name/.test(s || ''));
  assert.equal(names.length, 8 + 3 + 2, 'every song and every ask is named');
  assert.equal(new Set(names).size, names.length, 'two things with one name would cancel the whole glide');
  // Rows in a closed fold keep their names for when it opens, but the style takes them out of a tap's glide (Chrome
  // snapshots every named element: the real list's 330 folded rows made each tap take 0.9 s instead of 0.2).
  assert.match(CSS, /#view-radio \.hub-fold:not\(\.on\) \.r-song \{ view-transition-name: none !important; \}/);
  assert.match(CSS, /\.r-songs \{[^}]*grid-template-columns: minmax\(0, 1fr\);/, 'and one long title never widens every row past the screen');
  // The page's own ticker (app.js) rewrites every [data-t] and [data-live] in the document; nothing here may be caught by it.
  for (const n of b.view.all()) for (const name of ['data-t', 'data-live']) assert.equal(n.getAttribute(name), null);
});

test('radio view: a song with markup in its name is drawn as text', async () => {
  const odd = { id: 'aaaa0009', title: '<img src=x onerror=alert(1)> Song', length: '1:00', made: 'mine' };
  const b = browser({ vault: pretendVault({ snapshot: { ...SAMPLE.snapshot, on_air: [odd, ...SAMPLE.snapshot.on_air] } }) });
  await b.open();
  assert.equal(onAir(b)[0], '<img src=x onerror=alert(1)> Song');
  assert.equal(b.view.querySelectorAll('img').length, 0);
  assert.equal(song(b, '<img src=x onerror=alert(1)> Song').querySelector('button').getAttribute('aria-label'), 'Take <img src=x onerror=alert(1)> Song off air');
  noStrays(b);
});
