// Tests for the Queue view (site/feed/queue.js), run in a pretend browser with a pretend DOM, the way hub.test.mjs runs
// the Hub: just enough of a document for the view to build its page, so what the Queue shows, and when it says LIVE,
// is covered by a test and not only by eye. Run: node --test feed-api/test/
// - The view is fed what the route really sends: the made-up sample queue (queue-sample.json, the one the route's own
//   tests use) passed through the route's allowlist, queueOf.
// - The pretend clock starts at the sample's own "now" and moves only when a test moves it.
// - The pretend browser says "Reduce Motion", so every change here is instant: the motion is checked by eye (the PR's GIF).
// - Clock times are drawn in the reader's own time zone, so these tests never pin one ("9:28 PM"); lengths of time
//   ("running for 20 min") are the same everywhere, and those are pinned.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { queueOf } from '../index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const HUB = readFileSync(join(ROOT, 'site/feed/hub.js'), 'utf8'); // gives window.MuseUI: the real helpers the view builds with
const VIEW = readFileSync(join(ROOT, 'site/feed/queue.js'), 'utf8');
const SAMPLE = JSON.parse(readFileSync(join(HERE, 'queue-sample.json'), 'utf8'));
const NOW = Date.parse(SAMPLE.now);
const MIN = 60e3;
const at = (minsAgo) => new Date(NOW - minsAgo * MIN).toISOString();
// What the route sends for the sample queue. `more` changes or adds fields before the allowlist.
const sample = (more = {}) => queueOf({ ...SAMPLE.snapshot, live: true, current: true, partial: false, ...more });
const ok = (queue, etag = 'W/"one"') => ({ status: 200, data: { queue }, etag });

// ---------- the pretend page ----------
class FakeNode {}
class El extends FakeNode {
  constructor(tag) {
    super();
    this.tagName = String(tag).toUpperCase();
    this.children = []; this.attributes = {}; this.listeners = {}; this.style = {};
    this.hidden = false; this.inert = false; this._text = '';
    const set = new Set();
    this.classList = {
      add: (...cs) => cs.forEach((c) => set.add(c)),
      remove: (...cs) => cs.forEach((c) => set.delete(c)),
      toggle: (c, on) => { if (on === undefined) on = !set.has(c); if (on) set.add(c); else set.delete(c); return on; },
      contains: (c) => set.has(c),
    };
    Object.defineProperty(this, 'className', { get: () => [...set].join(' '), set: (v) => { set.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => set.add(c)); } });
  }
  get firstElementChild() { return this.children.find((c) => c instanceof El) || null; }
  get textContent() { return this._text + this.children.map((c) => c.textContent || '').join(''); }
  set textContent(v) { this.children = []; this._text = String(v); }
  // Like the browser's own append(): anything that is not a node becomes text, so a stray null would print the word "null".
  append(...kids) { for (const k of kids) this.children.push(k instanceof FakeNode ? k : Object.assign(Object.create(FakeNode.prototype), { nodeType: 3, textContent: String(k) })); }
  replaceChildren(...kids) { this.children = []; this._text = ''; this.append(...kids); }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  all() { const out = []; const walk = (n) => { for (const c of n.children) if (c instanceof El) { out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    if (sel.startsWith('#')) return this.all().filter((n) => n.id === sel.slice(1));
    if (sel.startsWith('.')) { const cs = sel.slice(1).split('.'); return this.all().filter((n) => cs.every((c) => n.classList.contains(c))); }
    return this.all().filter((n) => n.tagName === sel.toUpperCase());
  }
}

// A pretend browser with the Hub's helpers and the Queue view loaded. `answers` is what the feed's API says, in order
// (the last one repeats); a function is called for its answer.
function browser(...answers) {
  const views = { '#view-hub': new El('div'), '#view-queue': new El('div') };
  const view = views['#view-queue'];
  const clock = { now: NOW };
  class PretendDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clock.now); }
    static now() { return clock.now; }
  }
  const timers = []; const onDocument = {}; const calls = [];
  const document = {
    createElement: (tag) => new El(tag),
    createTextNode: (t) => Object.assign(Object.create(FakeNode.prototype), { nodeType: 3, textContent: String(t) }),
    querySelector: (sel) => views[sel] || null,
    getElementById: () => null,
    addEventListener: (type, fn) => { (onDocument[type] ||= []).push(fn); },
    activeElement: null,
    hidden: false,
  };
  const store = new Map();
  const context = vm.createContext({
    Node: FakeNode, document, Date: PretendDate, URL, navigator: {},
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    location: { hash: '' },
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (fn) => { fn(); return 0; },
    setInterval: (fn, every) => { timers.push({ fn, every }); return timers.length; },
    clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {}, addEventListener: () => {},
  });
  context.window = context;
  context.window.MuseHost = {
    api: async (path, o) => {
      calls.push({ path, headers: (o && o.headers) || {} });
      const a = answers.length > 1 ? answers.shift() : answers[0];
      return typeof a === 'function' ? a() : a;
    },
    remember: () => {}, toast: () => {}, nextCheck: () => 'soon', sendError: () => '', prsReady: () => false, livePrs: () => null, liveBuilds: () => [], refreshPrs: () => {}, check: () => {},
  };
  vm.runInContext(HUB, context, { filename: 'hub.js' });
  const before = timers.length;
  vm.runInContext(VIEW, context, { filename: 'queue.js' });
  assert.equal(timers.length, before + 1, 'the view keeps one timer');
  const timer = timers[before];
  const settle = async () => { for (let i = 0; i < 4; i += 1) await new Promise((r) => setImmediate(r)); };
  return {
    context, view, document, calls, timer,
    tab: context.window.MuseTabs.queue,
    // He opens the view.
    open: async () => { context.window.MuseTabs.queue.shown(); await settle(); },
    // Time passes, then the view's own timer fires (as it does every 5 seconds in a browser).
    pass: async (msLater) => { clock.now += msLater; timer.fn(); await settle(); },
    back: async () => { for (const fn of onDocument.visibilitychange || []) fn(); await settle(); },
    next: (...more) => { answers.length = 0; answers.push(...more); },
  };
}
const chip = (view) => { const c = view.querySelector('.hx-live'); return c ? `${c.className} | ${c.querySelector('.hx-live-t').textContent}` : ''; };
const part = (view, id) => view.querySelector(`#queue-${id}`);
const titles = (rows) => rows.map((r) => r.querySelector('.hub-now-title').textContent);
const foldOf = (view, id) => view.all().find((n) => n.attributes['data-fold'] === id) || null;
const noStrays = (view) => assert.doesNotMatch(view.textContent, /\bnull\b|undefined|NaN|\[object/, 'no stray value is printed');

// ---------- the three parts ----------
test('queue view: one answer draws Running now, Next up and Finished recently, in that order, under a LIVE chip', async () => {
  const b = browser(ok(sample()));
  b.tab.shown();
  assert.ok(b.view.querySelector('.hub-skel'), 'until the first answer: the shimmer, and no words about a queue');
  await b.open();
  assert.deepEqual(b.view.querySelectorAll('.q-sec').map((s) => s.id), ['queue-running', 'queue-next', 'queue-done']);
  assert.deepEqual(b.view.querySelectorAll('.hub-h2').map((h) => h.textContent), ['🏃Running now', '⏭️Next up', '✅Finished recently']);
  assert.equal(b.view.querySelector('.hx-h1').textContent, '3 running', 'the headline counts the jobs that are really running');
  assert.equal(chip(b.view), 'hx-live ok | LIVE, data under a minute old');
  assert.match(b.view.querySelector('.hx-asof').textContent, /^Muse Runner·as of \d{1,2}:\d{2}:\d{2}/);
  assert.match(b.view.querySelector('.hx-asof').textContent, /8 next$/);
  assert.equal(b.calls[0].path, 'queue');
  assert.equal(b.calls[0].headers['if-none-match'], undefined, 'the first read asks for everything');
  const foot = b.view.querySelector('.foot').textContent;
  assert.match(foot, /on GitHub/, 'the last line says where this is read from');
  assert.match(foot, /not pushed yet is not here/, 'and what it cannot see: work a computer has not pushed');
  noStrays(b.view);
});

test('queue view: Running now is grouped by computer, busy ones first, and a file that is not running says so', async () => {
  const b = browser(ok(sample()));
  await b.open();
  const run = part(b.view, 'running');
  assert.match(run.querySelector('.hub-head').textContent, /3 on 2 computers$/);
  const groups = run.querySelectorAll('.q-machine');
  assert.deepEqual(groups.map((g) => g.querySelector('h4').textContent), [
    '🖥️ Mac · 1 running · 2 next',
    '🤖 Tampa PC (bot) · 2 running (max 3) · 5 next',
    '💻 muse-pro · idle · 1 next',
  ]);
  const live = run.querySelectorAll('.hub-job.running');
  assert.deepEqual(titles(live), ['Render the trailer', 'first-lane', 'second-lane']);
  for (const row of live) assert.ok(row.querySelector('.hub-pulse'), 'a running job pulses');
  assert.match(live[0].textContent, /running for 20 min · since \d/);
  assert.match(live[1].textContent, /running for 10 min · since \d/);
  // Two files sit in the running folder and are not running: neither is drawn as work in progress.
  const warn = run.querySelectorAll('.q-warn');
  assert.deepEqual(titles(warn), ['long-ago', 'swept-in'], 'each under its own computer');
  for (const row of warn) assert.equal(row.querySelector('.hub-pulse'), null, 'nothing pulses on a job that is not running');
  assert.match(warn[0].textContent, /Not running any more: it was taken 2 h ago, and a job is stopped after 60 min\./);
  assert.match(warn[1].textContent, /Not running: this file is in the running folder, but no runner took it\./);
  assert.match(groups[2].querySelector('.q-idle').textContent, /Nothing running\. Its runner has not been seen yet\./);
  // Each job's title opens its own file, in a new tab.
  const link = live[0].querySelector('a');
  assert.match(link.getAttribute('href'), /^https:\/\/github\.com\/.+\/Jobs\/running\/mac--render-trailer\.md$/);
  assert.equal(link.getAttribute('target'), '_blank');
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
});

test('queue view: an idle computer says when it last worked; one that leaves its own job waiting says that instead', async () => {
  const machines = [
    { id: 'mac', lanes: 1, seen: at(4 * 24 * 60), last_finished: at(4 * 24 * 60), quiet: true, waiting_since: at(185) },
    { id: 'muse-pro', lanes: 3, seen: at(12), last_finished: at(12) },
    { id: 'bot', lanes: 3, seen: at(1), last_finished: '' },
  ];
  const b = browser(ok(sample({ running: [], machines })));
  await b.open();
  assert.equal(b.view.querySelector('.hx-h1').textContent, 'Nothing running');
  const run = part(b.view, 'running');
  assert.match(run.querySelector('.hub-head').textContent, /nothing this minute$/);
  const idle = run.querySelectorAll('.q-idle');
  assert.equal(idle.length, 3);
  assert.match(idle[0].textContent, /^Not picking up its jobs: one has been ready since .+\. Last active .+\.$/);
  assert.ok(idle[0].classList.contains('quiet'));
  assert.match(idle[1].textContent, /^Nothing running\. Last finished .+ \(12m ago\)\.$/);
  assert.match(idle[2].textContent, /^Nothing running\. Last active .+\.$/);
  noStrays(b.view);
});

test('queue view: Next up is one numbered line in the route\'s order, and each row says its computer', async () => {
  const snap = SAMPLE.snapshot;
  const next = snap.next.map((r) => (r.id === 'night-review' ? { ...r, queued: at(25) } : r));
  const b = browser(ok(sample({ next })));
  await b.open();
  const sec = part(b.view, 'next');
  assert.match(sec.querySelector('.hub-head').textContent, /8 in line$/);
  const line = sec.querySelectorAll('.q-next').filter((r) => !r.classList.contains('q-out'));
  assert.deepEqual(titles(line), ['night-review', 'overflow-a', 'Paint six icons', 'overflow-b', 'anything-goes', 'backup-photos', 'later-today', 'merge-rehearsal'],
    'the order is the route\'s, untouched');
  assert.deepEqual(line.map((r) => r.querySelector('.q-n').textContent), ['1', '2', '3', '4', '5', '6', '7', '8']);
  // The first job each computer can start right now is marked as its next one.
  assert.deepEqual(sec.querySelectorAll('.q-up').map((n) => n.textContent), ['next for Tampa PC (bot)', 'next for Mac']);
  assert.deepEqual(line.map((r) => r.querySelector('.q-n').classList.contains('up')), [true, false, true, false, false, false, false, false]);
  assert.match(line[0].textContent, /next for Tampa PC \(bot\) · priority 90 · waiting 25 min$/);
  assert.match(line[1].textContent, /🤖 Tampa PC \(bot\) · priority 70 · set aside by its runner until there is room$/);
  assert.match(line[4].textContent, /any computer, probably 🤖 Tampa PC \(bot\) · priority 5$/, 'a job any computer may take is a guess, and says so');
  assert.match(line[5].textContent, /backup-photos🖥️ Mac$/);
  assert.match(line[6].textContent, /💻 muse-pro · priority 99 · not before /, 'a job that waits for its time is not marked as next');
  assert.match(line[7].textContent, /🤖 Tampa PC \(bot\) · priority 95 · runs after night-review$/);
  // In the folder, and not in the runners' line: said apart, with the reason, and with no place number. They are nobody's
  // tap, so they fold into one plain line (Dec 30, 2026: the open panel read as a list of problems for him).
  const others = sec.querySelector('.q-others');
  assert.match(foldOf(b.view, 'queue-others').querySelector('.hub-fold-head').textContent, /^↪️ Not for these computers · 21 can’t run until an agent fixes its file/);
  assert.doesNotMatch(sec.textContent, /In the folder, but not in the runners/);
  assert.equal(others.querySelectorAll('.q-n').length, 0);
  assert.deepEqual(others.querySelectorAll('.q-next').map((r) => r.textContent), [
    '↪️onyx-sweep🖥️ Onyx VM · Onyx runs this one itself.',
    '🚫robot-chore🖥️ Mac · no runner takes it: agent: gpt (use claude or codex)',
  ]);
  // The ready backlog is folded away, with what it is.
  const backlog = foldOf(b.view, 'queue-backlog');
  assert.match(backlog.querySelector('.hub-fold-head').textContent, /^💤 Ready backlog · 2parked and ready/);
  assert.deepEqual(titles(backlog.querySelectorAll('.q-next')), ['ready-old', 'ready-new']);
  assert.match(backlog.querySelector('.q-snap').textContent, /^8 jobs parked in all, counted just now\. Which ones are ready comes from the vault’s snapshot, and it matches the folders as they are now\.$/);
  noStrays(b.view);
});

test('queue view: a long line folds after eight, and a backlog from an older snapshot carries its age', async () => {
  const waiting = Array.from({ length: 11 }, (_, i) => ({ id: `job-${String(i + 1).padStart(2, '0')}`, title: `Job ${i + 1}`, machine: 'bot', lands: 'bot', from: 'waiting', priority: 50 - i }));
  const backlog = SAMPLE.snapshot.next.filter((r) => r.from === 'backlog');
  const b = browser(ok(sample({ next: [...waiting, ...backlog], current: false, as_of: at(12) })));
  await b.open();
  const sec = part(b.view, 'next');
  const rest = foldOf(b.view, 'queue-line');
  assert.match(rest.querySelector('.hub-fold-head').textContent, /^The rest of the line3 more/);
  assert.deepEqual(titles(rest.querySelectorAll('.q-next')), ['Job 9', 'Job 10', 'Job 11']);
  assert.deepEqual(rest.querySelectorAll('.q-n').map((n) => n.textContent), ['9', '10', '11'], 'the numbers carry on inside the fold');
  assert.equal(sec.querySelectorAll('.q-n').length, 11);
  assert.equal(sec.querySelectorAll('.q-up').length, 1, 'one computer, one next job');
  const note = foldOf(b.view, 'queue-backlog').querySelector('.q-snap');
  const tag = note.querySelector('.fresh-tag');
  assert.ok(tag && tag.classList.contains('aging'), 'the snapshot part wears the Hub\'s own age label');
  assert.match(note.textContent, /Which ones are ready comes from the vault’s snapshot: data 12 min old\.$/);
});

test('queue view: with nothing waiting it says so, and a part that could not be read says that too', async () => {
  const b = browser(ok(sample({ next: [], parked: { total: 0, overflow: 0, ready: 0 }, partial: true })));
  await b.open();
  const sec = part(b.view, 'next');
  assert.match(sec.textContent, /Nothing is waiting in line\. A job shows here the moment it is queued\./);
  assert.match(sec.textContent, /Some set-aside jobs could not be read just now/);
  assert.equal(foldOf(b.view, 'queue-backlog'), null, 'no backlog, no fold');
  assert.match(b.view.querySelector('.hx-asof').textContent, /nothing next$/);
});

test('queue view: Finished recently is newest first, ten rows then a fold, and a failure looks like one', async () => {
  const done = [
    ...SAMPLE.snapshot.done.slice(0, 17).reverse(), // handed over oldest first: the view puts them right
    { id: 'broke', title: 'A job that broke', machine: 'bot', finished: at(3), ok: false, status: 'failed (exit 1)', result: 'The build did not start.' },
    { id: 'by-hand', title: 'Closed by hand', machine: '', finished: at(50), ok: null },
  ];
  const b = browser(ok(sample({ done })));
  await b.open();
  const sec = part(b.view, 'done');
  const rows = sec.querySelectorAll('.hub-job.done');
  assert.equal(rows.length, 19);
  assert.deepEqual(titles(rows).slice(0, 4), ['A job that broke', 'Closed by hand', 'Finished thing 24', 'Finished thing 23']);
  assert.ok(rows[0].classList.contains('bad'));
  assert.match(rows[0].textContent, /^❌A job that broke🤖 Tampa PC \(bot\) · .+ \(3m ago\) · failed \(exit 1\)The build did not start\.$/);
  assert.match(rows[1].textContent, /^☑️Closed by handclosed by hand · .+ \(50m ago\)$/);
  assert.match(rows[2].textContent, /^✅Finished thing 24🖥️ Mac · .+ \(16h ago\)Result 24\.$/);
  const earlier = foldOf(b.view, 'queue-done');
  assert.match(earlier.querySelector('.hub-fold-head').textContent, /^Earlier9 more/);
  assert.equal(earlier.querySelectorAll('.hub-job.done').length, 9);
  noStrays(b.view);
});

// ---------- accurate when he looks ----------
test('queue view: the chip says LIVE only while answers keep coming: amber 5 minutes after the last one, grey after 30', async () => {
  const b = browser(ok(sample(), 'W/"first"'));
  await b.open();
  assert.equal(chip(b.view), 'hx-live ok | LIVE, data under a minute old');
  // Six minutes on, the queue has not moved and the route says so (304): that is a fresh answer, so it is still LIVE.
  b.next({ status: 304, data: null, etag: 'W/"first"' });
  await b.pass(6 * MIN);
  assert.equal(b.calls.at(-1).headers['if-none-match'], 'W/"first"', 'it asks "anything new?" with the last answer\'s tag');
  assert.equal(chip(b.view), 'hx-live ok | LIVE, data under a minute old');
  assert.equal(b.view.querySelector('.fresh-banner'), null);
  // Now the route stops answering. What was on screen stays, the chip counts up from the last answer, and a line says why.
  b.next({ status: 502, data: null });
  await b.pass(4 * MIN);
  assert.equal(chip(b.view), 'hx-live ok | LIVE, data 4 min old');
  assert.match(b.view.querySelector('.fresh-banner').textContent, /The queue didn’t answer just now\. It tries again by itself\./);
  assert.equal(b.view.querySelector('.hx-h1').textContent, '3 running', 'the last queue stays on screen beside the warning');
  await b.pass(2 * MIN);
  assert.equal(chip(b.view), 'hx-live warn | data 6 min old', 'amber after five minutes');
  await b.pass(25 * MIN);
  assert.equal(chip(b.view), 'hx-live old | STALE, data 31 min old', 'grey after thirty');
  assert.equal(b.view.querySelector('.hx-live').getAttribute('role'), 'status');
  // It answers again: LIVE, and the warning goes.
  b.next({ status: 304, data: null, etag: 'W/"first"' });
  await b.pass(2 * MIN);
  assert.equal(chip(b.view), 'hx-live ok | LIVE, data under a minute old');
  assert.equal(b.view.querySelector('.fresh-banner'), null);
});

test('queue view: it reads again every 30 seconds while on screen, slower after a miss, and at once when he comes back', async () => {
  const b = browser(ok(sample()), { status: 304, data: null, etag: 'W/"one"' });
  await b.open();
  assert.equal(b.calls.length, 1);
  await b.pass(10e3);
  assert.equal(b.calls.length, 1, 'ten seconds on: nothing to ask yet');
  await b.pass(20e3);
  assert.equal(b.calls.length, 2, 'thirty seconds on: it asks again');
  // Not on screen: it stays quiet, however long.
  b.view.hidden = true;
  await b.pass(5 * MIN);
  assert.equal(b.calls.length, 2, 'another view is open: no reads');
  b.view.hidden = false; b.document.hidden = true;
  await b.pass(5 * MIN);
  assert.equal(b.calls.length, 2, 'the page is in the background: no reads');
  // He comes back: it reads right then, not at the next 30-second mark.
  b.document.hidden = false;
  await b.back();
  assert.equal(b.calls.length, 3, 'back on the page: it reads at once');
  // After a miss it waits a minute, then two.
  b.next({ status: 502, data: null });
  await b.pass(30e3);
  assert.equal(b.calls.length, 4, 'this read fails');
  await b.pass(30e3);
  assert.equal(b.calls.length, 4, 'thirty seconds after a miss: it waits');
  await b.pass(30e3);
  assert.equal(b.calls.length, 5, 'a minute after a miss: it tries again');
  await b.pass(60e3);
  assert.equal(b.calls.length, 5, 'a minute after two misses: it waits');
  await b.pass(60e3);
  assert.equal(b.calls.length, 6, 'two minutes after two misses: it tries again');
});

test('queue view: the words that count up stay right between reads, with no redraw', async () => {
  const b = browser(ok(sample()), { status: 304, data: null, etag: 'W/"one"' });
  await b.open();
  const row = part(b.view, 'running').querySelector('.hub-job.running');
  assert.match(row.textContent, /running for 20 min/);
  await b.pass(3 * MIN);
  assert.equal(part(b.view, 'running').querySelector('.hub-job.running'), row, 'nothing changed, so nothing was drawn again');
  assert.match(row.textContent, /running for 23 min/);
  assert.match(part(b.view, 'done').querySelector('.hub-job.done').textContent, /\(16h ago\)/);
  // The page's own ticker (app.js) rewrites every [data-t] and [data-live] in the document, in its own words, from a
  // number. This view's counting words must not be caught by it (it once turned them into "NaN days ago").
  const counting = b.view.querySelectorAll('.q-t');
  assert.ok(counting.length > 20, 'the counting words are there');
  for (const n of b.view.all()) for (const name of ['data-t', 'data-live']) assert.equal(n.getAttribute(name), null, `${name} belongs to the page's ticker`);
  const APP = readFileSync(join(ROOT, 'site/feed/app.js'), 'utf8');
  const swept = [...APP.matchAll(/document\.querySelectorAll\('\[(data-[a-z-]+)\]'\)/g)].map((m) => m[1]).sort();
  assert.deepEqual(swept, ['data-live', 'data-t'], 'app.js sweeps the whole page for these names only; a new one must be checked against this view');
  for (const n of counting) for (const name of swept) assert.equal(n.getAttribute(name), null);
});

test('queue view: a new answer redraws the three parts, and a job keeps one glide name as it moves through them', async () => {
  const snap = SAMPLE.snapshot;
  const nameOf = (view, title) => view.querySelectorAll('.hub-job').find((r) => r.querySelector('.hub-now-title').textContent === title).getAttribute('style');
  const b = browser(ok(sample()));
  await b.open();
  const waiting = nameOf(b.view, 'night-review');
  assert.match(waiting, /^view-transition-name: q-[a-z0-9]+$/);
  // The bot takes night-review: it leaves the line and shows under Running now.
  const moved = snap.next.find((r) => r.id === 'night-review');
  b.next(ok(sample({
    running: [...snap.running, { id: moved.id, title: moved.title, machine: 'bot', started: at(0) }],
    next: snap.next.filter((r) => r.id !== 'night-review'),
  }), 'W/"two"'));
  await b.pass(30e3);
  assert.equal(b.view.querySelector('.hx-h1').textContent, '4 running');
  assert.deepEqual(titles(part(b.view, 'running').querySelectorAll('.hub-job.running')), ['Render the trailer', 'first-lane', 'second-lane', 'night-review']);
  assert.equal(titles(part(b.view, 'next').querySelectorAll('.q-next'))[0], 'overflow-a', 'the line moved up');
  assert.equal(nameOf(b.view, 'night-review'), waiting, 'one name in the line and under Running now, so the row glides across');
});

test('queue view: every glide name is given out once, even when a job is on screen twice', async () => {
  const snap = SAMPLE.snapshot;
  // "render-trailer" is running, was finished once before, and a copy waits in line again.
  const again = { id: 'render-trailer', title: 'Render the trailer', machine: 'mac', lands: 'mac', from: 'waiting' };
  const before = { id: 'render-trailer', title: 'Render the trailer', machine: 'mac', finished: at(300), ok: true };
  const b = browser(ok(sample({ next: [again, ...snap.next], done: [before, ...snap.done.slice(0, 5)] })));
  await b.open();
  const names = b.view.all().map((n) => n.getAttribute('style')).filter((s) => /view-transition-name/.test(s || ''));
  assert.ok(names.length >= 20, 'rows and computers are named');
  assert.equal(new Set(names).size, names.length, 'two things with one name would cancel the whole glide');
});

// ---------- when the queue cannot be read ----------
test('queue view: when only the vault\'s snapshot could be read, it says so and counts from the snapshot\'s own time', async () => {
  const b = browser(ok(sample({ live: false, current: false, as_of: at(40) })));
  await b.open();
  assert.equal(chip(b.view), 'hx-live old | STALE, data 40 min old', 'a snapshot is as old as the snapshot, not as this answer');
  const banners = b.view.querySelectorAll('.fresh-banner').map((n) => n.textContent);
  assert.match(banners[0], /The job folders could not be read just now, so this is the vault’s last snapshot, not the live queue\./);
  assert.equal(banners.length, 2, 'and the Hub\'s own stale line says how old that snapshot is');
  assert.match(banners[1], /40 min/);
  // A snapshot from two minutes ago: still not called live data from this minute.
  const young = browser(ok(sample({ live: false, current: false, as_of: at(2) })));
  await young.open();
  assert.equal(chip(young.view), 'hx-live ok | LIVE, data 2 min old');
  assert.equal(young.view.querySelectorAll('.fresh-banner').length, 1);
});

test('queue view: no queue, signed out, offline, or a route that fails: each says what is wrong, in words', async () => {
  const none = browser(ok(null));
  await none.open();
  assert.match(none.view.textContent, /No queue to show yet/);
  assert.equal(none.view.querySelector('.hub-skel'), null, 'an answer came, so the shimmer is gone');

  const out = browser({ status: 401, data: null });
  await out.open();
  assert.match(out.view.textContent, /Can’t load the queue right now.*Sign in again to see the queue\./);

  const off = browser({ status: 0, data: null, offline: true });
  await off.open();
  assert.match(off.view.textContent, /You look offline\. It tries again by itself\./);

  const down = browser({ status: 502, data: null });
  await down.open();
  assert.match(down.view.textContent, /The queue didn’t answer just now\. It tries again by itself\./);
  assert.equal(down.view.querySelector('.hx-live'), null, 'no chip claims anything when nothing was read');
  // And it gets better by itself.
  down.next(ok(sample()));
  await down.pass(60e3);
  assert.equal(down.view.querySelector('.hx-h1').textContent, '3 running');
  assert.equal(chip(down.view), 'hx-live ok | LIVE, data under a minute old');
});

test('queue view: a thrown read is a miss, not a crash, and odd rows are drawn as plain text', async () => {
  const odd = sample({
    running: [{ id: 'no-machine', title: 'A file with no computer in its name', machine: '', started: '' }],
    next: [{ id: 'plain', title: '<b>bold</b> & "quotes"', machine: 'any', lands: 'any', from: 'waiting' }],
    done: [],
  });
  const b = browser(() => { throw new Error('network'); }, ok(odd));
  await b.open();
  assert.match(b.view.textContent, /You look offline/);
  await b.pass(60e3);
  assert.equal(b.view.querySelector('.hx-h1').textContent, 'Nothing running');
  const loose = part(b.view, 'running').querySelectorAll('.q-machine').at(-1);
  assert.equal(loose.querySelector('h4').textContent, 'No computer named');
  assert.match(loose.textContent, /Not running: its file name does not say which computer has it\./);
  const row = part(b.view, 'next').querySelector('.q-next');
  assert.equal(row.querySelector('.hub-now-title').textContent, '<b>bold</b> & "quotes"', 'a title is text, never markup');
  assert.equal(row.querySelectorAll('b').length, 0);
  assert.match(row.textContent, /any computer$/, 'with no runner seen yet there is no guess to make');
  assert.match(part(b.view, 'done').textContent, /Nothing has finished lately\./);
  noStrays(b.view);
});
