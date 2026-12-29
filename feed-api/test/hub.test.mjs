// Tests for the Hub tab (site/feed/hub.js), run in a pretend browser with a pretend DOM: just enough of the document for
// hub.js to build the page, so what the Hub shows is covered by a test and not only by node --check (PR #62 review
// follow-through, Dec 17, 2026; the Dec 20, 2026 look: Stack and One at a time). Run: node --test feed-api/test/
// The pretend browser says "Reduce Motion", so every change here is instant: the motion itself is checked by eye (the PR's GIF).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE = readFileSync(join(ROOT, 'site/feed/hub.js'), 'utf8');

class FakeNode {}
class El extends FakeNode {
  constructor(tag) {
    super();
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parent = null;
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.dataset = {};
    this.hidden = false;
    this.inert = false;
    this.disabled = false;
    this._text = '';
    const set = new Set();
    this.classList = {
      add: (...cs) => cs.forEach((c) => set.add(c)),
      remove: (...cs) => cs.forEach((c) => set.delete(c)),
      toggle: (c, on) => { if (on === undefined) on = !set.has(c); if (on) set.add(c); else set.delete(c); return on; },
      contains: (c) => set.has(c),
    };
    Object.defineProperty(this, 'className', { get: () => [...set].join(' '), set: (v) => { set.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => set.add(c)); } });
  }
  get isConnected() { return true; }
  get firstElementChild() { return this.children.find((c) => c instanceof El) || null; }
  get textContent() { return this._text + this.children.map((c) => c.textContent || '').join(''); }
  set textContent(v) { this.children = []; this._text = String(v); }
  // Like the browser's own append(): anything that is not a node becomes text, so a stray null prints the word "null" (and the tests below catch it).
  append(...kids) { for (const k of kids) { const n = k instanceof FakeNode ? k : Object.assign(Object.create(FakeNode.prototype), { nodeType: 3, textContent: String(k) }); n.parent = this; this.children.push(n); } }
  appendChild(k) { this.append(k); return k; }
  replaceChildren(...kids) { this.children = []; this._text = ''; this.append(...kids); }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  click() {}
  contains(node) { if (!node) return false; if (node === this) return true; return this.children.some((c) => c instanceof El && c.contains(node)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const out = [];
    const match = (n) => {
      if (sel.startsWith('#')) return n.id === sel.slice(1);
      if (sel.startsWith('.')) { const cs = sel.slice(1).split('.'); return cs.every((c) => n.classList.contains(c)); }
      return n.tagName === sel.toUpperCase();
    };
    const walk = (n) => { for (const c of n.children) { if (c instanceof El) { if (match(c)) out.push(c); walk(c); } } };
    walk(this);
    return out;
  }
  scrollIntoView() {}
}

function browser({ look } = {}) {
  const view = new El('div');
  view.id = 'view-hub';
  const document = {
    createElement: (tag) => new El(tag),
    createTextNode: (t) => Object.assign(Object.create(FakeNode.prototype), { nodeType: 3, textContent: String(t) }),
    querySelector: (sel) => (sel === '#view-hub' ? view : null),
    getElementById: () => null,
    addEventListener: () => {},
    activeElement: null,
    hidden: false,
  };
  const store = new Map();
  if (look) store.set('musehub.look', look);
  const toasts = [];
  const sent = [];
  const context = vm.createContext({
    Node: FakeNode,
    document,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    location: { hash: '' },
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (fn) => { fn(); return 0; },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    addEventListener: () => {},
    URL,
    navigator: {},
  });
  context.window = context;
  // What the page host (app.js) gives the Hub: enough for a tap to go out and come back.
  context.window.MuseHost = {
    api: async (path, o) => { sent.push({ path, body: o && o.body }); return { status: 200, data: { reply: { id: `r${sent.length}`, at: new Date().toISOString(), state: 'sent', text: o.body.text }, pinged: true } }; },
    remember: () => {}, toast: (t) => toasts.push(t), nextCheck: () => 'soon', sendError: () => '', prsReady: () => false, livePrs: () => null, liveBuilds: () => [], refreshPrs: () => {}, check: () => {},
  };
  vm.runInContext(SOURCE, context, { filename: 'hub.js' });
  return { context, view, store, toasts, sent };
}

const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60e3).toISOString();
const day = (daysAhead) => new Date(Date.now() + daysAhead * 864e5).toLocaleDateString('en-CA');
const NEEDS = [
  { id: 'reboot-muse-pro', group: 'taps', title: 'Sign in to muse-pro', unblocks: 'The queued jobs start', link: null, added: '2026-12-15' },
  { id: 'florabella-reply-send', group: 'decisions', title: 'Send the Florabella reply, or not', unblocks: 'The shop thread closes', link: 'https://example.com/florabella', added: '2026-12-15' },
];
const START = [{ ids: ['reboot-muse-pro'], rank: 1 }, { ids: ['florabella-reply-send'], rank: 2 }];
const baseHub = { at: '2026-12-17T11:00:00Z', steps: [], questions: [], ship: [], prs: [], jobs: { running: [] } };
const asks = (view) => view.querySelectorAll('.hx-ask');
const count = (view, text) => view.querySelectorAll('button').filter((b) => b.textContent === text).length;
const press = (view, text) => { const b = view.querySelectorAll('button').find((x) => x.textContent === text); assert.ok(b, `a "${text}" button`); b.listeners.click[0]({ currentTarget: b }); return b; };
const later = async () => { await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); };

test('hub.js build(): with the canonical list, the headline is exactly the list under it and the cards are its items', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS, startHere: START }, []);
  const text = view.textContent;
  assert.match(text, /2 need you/, 'the headline counts the asks under it, nothing else');
  assert.equal(asks(view).length, 2);
  assert.match(text, /Sign in to muse-pro/);
  assert.match(text, /Send the Florabella reply, or not/);
});

test('hub.js build(): with one ask, the headline reads 1 needs you and there is nothing to unstack', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: [NEEDS[0]], startHere: [START[0]] }, []);
  assert.match(view.textContent, /1 needs you/);
  assert.equal(view.querySelectorAll('.hx-seg').length, 0, 'one ask has nothing to unstack');
});

test('hub.js build(): with an empty canonical list, the headline says Nothing needs you, calmly', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: [] }, []);
  const text = view.textContent;
  assert.match(text, /Nothing needs you/);
  assert.match(text, /Rest counts too/);
  assert.ok(!/count not checked/.test(text), 'an empty list is a real answer, not an unchecked count');
  assert.equal(asks(view).length, 0);
});

test('hub.js build(): with needs null (the state file could not be read), the headline carries no number and the hub.json pool is the fallback', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: null, steps: [{ id: 'muse-os~x', title: 'Pool step from hub.json', updated: '2026-12-17T10:00:00Z' }] }, []);
  const text = view.textContent;
  assert.match(text, /Things need you · count not checked/, 'no number is invented when the canonical list is missing');
  assert.ok(!/\d+ need you/.test(text), 'the fallback never presents the pool count as the headline');
  assert.match(text, /Pool step from hub.json/, 'the fallback still shows the hub.json pool');
});

test('Needs you holds three at most; the rest wait in Later, and the headline is the length of the list', () => {
  const { context, view } = browser();
  const steps = [1, 2, 3, 4, 5].map((n) => ({ id: `muse-os~due-${n}`, title: `Due soon ${n}`, due: day(1), updated: iso(30 - n) }));
  context.window.MuseHub.apply({ ...baseHub, needs: [], steps }, []);
  assert.equal(asks(view).length, 3);
  assert.match(view.textContent, /3 need you/);
  assert.match(view.textContent, /Later: 2 more/);
});

test('an ask only hub.json holds shows up beside the Conductor list, and an id on both places shows once', () => {
  const { context, view } = browser();
  const questions = [{ id: 'muse-roblox~first-two-minutes', title: 'Approve the first two minutes?', due: day(1), options: [{ key: 'A', label: 'Approve both', star: true }, { key: 'B', label: 'Ask for changes' }, { key: 'C', label: 'Deny' }] }];
  const steps = [{ id: 'reboot-muse-pro', title: 'Sign in to muse-pro', due: day(1) }];
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS, startHere: START, questions, steps }, []);
  const text = view.textContent;
  assert.match(text, /Approve the first two minutes\?/, 'the hub-only question is on the page');
  assert.equal(text.split('Sign in to muse-pro').length - 1, 1, 'one card for an id that lives in both places');
  assert.equal(count(view, '⭐ Approve both'), 1, 'its real answers are buttons');
});

test('asks nobody touched for 48 hours wait in Later and ask "still need this?", never at the top', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS, startHere: START, asks: { canonical_old: ['reboot-muse-pro'] } }, []);
  assert.equal(asks(view).length, 1, 'only the fresh one is up top');
  assert.match(view.textContent, /1 needs you/);
  assert.match(view.textContent, /Later: 1 more/);
});

// Dec 28, 2026: his Still needed, Drop it and Done taps act in the vault by themselves (muse-os scripts/hub_taps.py), so the
// page has to stop counting a tap when the vault does.
test('"still needed" holds for the 48 hours it starts over, then the ask may ask again', () => {
  const hub = { ...baseHub, needs: NEEDS, startHere: START, asks: { canonical_old: ['reboot-muse-pro'] } };
  const tapped = (hoursAgo) => [{ id: 'r1', item: 'hub:need:reboot-muse-pro', text: '👍 Still needed', at: iso(hoursAgo * 60), state: 'done', note: 'Kept. It stays on your list.' }];
  const a = browser(); a.context.window.MuseHub.apply(hub, tapped(47));
  assert.equal(asks(a.view).length, 2, 'he said keep it: back up top');
  const b = browser(); b.context.window.MuseHub.apply(hub, tapped(49));
  assert.equal(asks(b.view).length, 1, 'two days on, the vault says it is untouched again');
  assert.match(b.view.textContent, /Later: 1 more/);
});

test('a card he closed comes back when the vault puts it back, or asks it again on a later day', () => {
  const shown = (need, reply) => { const b = browser(); b.context.window.MuseHub.apply({ ...baseHub, needs: [{ ...NEEDS[0], ...need }], startHere: [START[0]] }, [{ id: 'r1', item: 'hub:need:reboot-muse-pro', text: '✕ Drop it', state: 'done', note: 'Dropped.', ...reply }]); return asks(b.view).length; };
  assert.equal(shown({}, { at: iso(30) }), 0, 'dropped: gone, whatever the list says');
  assert.equal(shown({ asked: iso(10) }, { at: iso(30) }), 1, 'put back after that tap: here again');
  assert.equal(shown({ asked: iso(10) }, { at: iso(5) }), 0, 'and he can drop it again');
  assert.equal(shown({ added: day(0) }, { at: iso(30 * 60) }), 1, 'asked again today, tapped yesterday: a new ask');
});

test('a card he closed on this very page comes back too, with no reload', async () => {
  const { context, view, sent } = browser();
  const hub = { ...baseHub, needs: [NEEDS[0]], startHere: [START[0]] };
  context.window.MuseHub.apply(hub, []);
  press(view, '✓ Done');
  await later();
  assert.equal(sent[0].body.item, 'hub:need:reboot-muse-pro');
  assert.equal(sent[0].body.text, '✓ Done', 'word for word what scripts/hub_taps.py reads');
  assert.equal(asks(view).length, 0);
  context.window.MuseHub.apply(hub, []);
  assert.equal(asks(view).length, 0, 'the next reload of the data does not bring it back by itself');
  context.window.MuseHub.apply({ ...hub, needs: [{ ...NEEDS[0], asked: iso(-2) }] }, []);
  assert.equal(asks(view).length, 1, 'put back: here again');
});

test('the top says how old the DATA is in bands: LIVE under 5 min, "data N min old" to 30, STALE over 30', () => {
  // (Dec 20, 2026, Hub live pull Phase 2.) The label is the band label for the Conductor state's own generated_at.
  const view = (minsAgo, extra = {}) => { const b = browser(); b.context.window.MuseHub.apply({ ...baseHub, needs: [], activity: { generated_at: iso(minsAgo) }, as_of: iso(1), ...extra }, []); return b.view; };
  const chip = (v) => v.querySelector('.hx-live-t').textContent;
  assert.equal(chip(view(2)), 'LIVE, data 2 min old');
  assert.ok(view(2).querySelector('.hx-live.ok'));
  assert.equal(chip(view(12)), 'data 12 min old');
  assert.ok(!/LIVE/.test(chip(view(12))));
  assert.ok(view(12).querySelector('.hx-live.warn'));
  assert.equal(chip(view(45)), 'STALE, data 45 min old');
  assert.ok(view(45).querySelector('.hx-live.old'));
  // The data's generated_at wins over the page's own as_of: a fresh as_of never makes old state read LIVE.
  assert.equal(chip(view(45, { as_of: iso(0) })), 'STALE, data 45 min old');
  // With no generated_at, hub.json's own stamps never stand in for it: unknown, not LIVE.
  assert.equal(chip(view(2, { activity: null })), 'freshness unknown');
  const b = browser(); b.context.window.MuseHub.apply({ steps: [], questions: [], needs: [] }, []);
  assert.equal(b.view.querySelector('.hx-live-t').textContent, 'freshness unknown', 'no stamp at all: said so, never LIVE');
});

test('Stack is the default look; the one word DEFAULT_LOOK decides it and a saved choice wins', () => {
  assert.match(SOURCE, /const DEFAULT_LOOK = 'stack'/);
  const hub = { ...baseHub, needs: NEEDS, startHere: START };
  const a = browser(); a.context.window.MuseHub.apply(hub, []);
  assert.ok(a.view.querySelector('.hx-stack') && !a.view.querySelector('.hx-deck'), 'a first visit shows the stack');
  const b = browser({ look: 'one' }); b.context.window.MuseHub.apply(hub, []);
  assert.ok(b.view.querySelector('.hx-deck') && !b.view.querySelector('.hx-stack'), 'a saved "one at a time" shows the deck');
  assert.match(b.view.textContent, /1 of 2/);
  const c = browser({ look: 'nonsense' }); c.context.window.MuseHub.apply(hub, []);
  assert.ok(c.view.querySelector('.hx-stack'), 'a stray saved word falls back to the default');
});

test('the unstack control flips the same asks to One at a time and back, and remembers it', () => {
  const { context, view, store } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS, startHere: START }, []);
  press(view, 'One at a time');
  assert.equal(store.get('musehub.look'), 'one');
  assert.ok(view.querySelector('.hx-deck'), 'now a deck');
  assert.equal(asks(view).length, 1, 'one big ask on top');
  assert.equal(view.querySelectorAll('.hx-peek').length, 1, 'the next one peeks behind');
  assert.match(view.textContent, /Working now/); assert.match(view.textContent, /Done today/, 'both small tiles are there');
  press(view, 'Stack');
  assert.equal(store.get('musehub.look'), 'stack');
  assert.equal(asks(view).length, 2, 'and back to every ask, stacked');
});

test('One at a time: a tap on the next dot or peek brings that ask to the top', () => {
  const { context, view } = browser({ look: 'one' });
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS, startHere: START }, []);
  assert.match(asks(view)[0].textContent, /Sign in to muse-pro/);
  const peek = view.querySelector('.hx-peek'); peek.listeners.click[0]();
  assert.match(asks(view)[0].textContent, /Send the Florabella reply/);
  assert.match(view.textContent, /2 of 2/);
});

test('answering an ask sends the tap the way it always went, takes the ask off the top and lists it in Done today', async () => {
  const { context, view, sent } = browser();
  const steps = [{ id: 'muse-os~a', title: 'Send the reply', due: day(1) }, { id: 'muse-os~b', title: 'Pick the colour', due: day(1) }];
  context.window.MuseHub.apply({ ...baseHub, needs: [], steps }, []);
  assert.match(view.textContent, /2 need you/);
  press(view, '✓ Done');
  await later();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, 'send', 'the existing write path');
  assert.match(sent[0].body.item, /^hub:step:muse-os~/);
  assert.equal(sent[0].body.text, '✓ Off my list');
  assert.match(view.textContent, /1 needs you/, 'the header number went down by one');
  assert.match(view.textContent, /Done today1/);
  assert.match(view.textContent, /you said OK/);
});

test('an ask he already answered in the vault does not come back, and "still needed" is not an answer', () => {
  const { context, view } = browser();
  const steps = [{ id: 'muse-os~a', title: 'Send the reply', due: day(1) }, { id: 'muse-os~b', title: 'Pick the colour', due: day(1) }];
  const replies = [{ id: 'r1', item: 'hub:step:muse-os~a', text: '✓ Off my list', at: iso(5), state: 'done' }, { id: 'r2', item: 'hub:step:muse-os~b', text: '👍 Still needed', at: iso(4), state: 'done' }];
  context.window.MuseHub.apply({ ...baseHub, needs: [], steps }, replies);
  assert.equal(asks(view).length, 1);
  assert.match(view.textContent, /Pick the colour/);
  assert.ok(!/Send the reply/.test(asks(view)[0].textContent));
});

test('Done today lists what the vault closed today, newest first, and the count is the length of the list', () => {
  const { context, view } = browser();
  const closed = [{ id: 'a', title: 'Capsule art', why: 'you said OK', at: iso(90), source: 'tap' }, { id: 'b', title: 'Reel staged', why: 'done', at: iso(20), source: 'tap' }];
  context.window.MuseHub.apply({ ...baseHub, needs: [], asks: { closed } }, []);
  const text = view.textContent;
  assert.match(text, /Done today2/);
  assert.ok(text.indexOf('Reel staged') < text.indexOf('Capsule art'), 'newest first');
});

test('a hub.json from before the overhaul still draws: no as_of, no asks block, no startHere', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS }, []);
  assert.match(view.textContent, /Nothing needs you/);
  assert.match(view.textContent, /Later: 2 more/);
});

test('no state ever prints a stray null, undefined or NaN (a missing field just leaves its piece out)', () => {
  const full = { id: 'muse-os~full', title: 'A step with everything', line: 'One plain line.', due: day(1), minutes: 3, where: 'phone', updated: iso(20), by: 'Claude', how: ['`cmd` one'], poster: 'pictures/x.jpg', clip: 'done/x.mp4' };
  const bare = { id: 'muse-os~bare' }; // nothing but an id
  const q = { id: 'pond~pick', title: 'Pick one', options: [{ key: 'A', label: 'First' }, { key: 'B' }, 'Third'], updated: iso(15), due: day(1) };
  const states = {
    'three asks': { ...baseHub, needs: [...NEEDS, { id: 'third', group: 'sitting', title: 'A third', unblocks: '', link: null, added: null }], startHere: START, as_of: iso(2) },
    'one ask': { ...baseHub, needs: [NEEDS[0]], startHere: [START[0]], as_of: iso(2) },
    'no asks': { ...baseHub, needs: [], as_of: iso(2) },
    'needs null': { ...baseHub, needs: null },
    'no as_of': { ...baseHub, needs: NEEDS, startHere: START },
    'bare and odd rows': { ...baseHub, needs: null, steps: [bare, full], questions: [q, { id: 'q2', options: null }], prs: [{ repo: 'x', n: undefined }], as_of: iso(2), asks: { later: [{ id: 'z' }], closed: [{ id: 'c' }, { id: 'd', title: 'Done thing', at: 'not a date' }] } },
  };
  for (const look of ['stack', 'one']) {
    for (const [name, hub] of Object.entries(states)) {
      const { context, view } = browser({ look });
      context.window.MuseHub.apply({ ...hub, working: { sessions: [{ id: 's' }], jobs: [{}] }, doneCards: [{ id: 'dc', title: undefined, at: undefined }] }, []);
      const stray = /\b(null|undefined|NaN|Invalid Date|\[object)\b/.exec(view.textContent);
      assert.equal(stray, null, `${look} / ${name}: printed "${stray && stray[0]}"`);
    }
  }
});

const titlesOf = (view) => asks(view).map((c) => (c.querySelectorAll('h3')[0] || {}).textContent);

test('hub.js Needs you: Stack starts in priority order, Skip moves a card to the back, and One at a time serves that order', () => {
  const { context, view, store } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS, startHere: START }, []);
  assert.deepEqual(titlesOf(view), ['Sign in to muse-pro', 'Send the Florabella reply, or not'], 'Stack starts in priority order');
  assert.equal(count(view, 'Skip ↓ move to back'), 2, 'every Stack card has a Skip');
  press(view, 'Skip ↓ move to back');
  assert.deepEqual(titlesOf(view), ['Send the Florabella reply, or not', 'Sign in to muse-pro'], 'the skipped card went to the back');
  assert.match(view.textContent, /2 need you/, 'Skip is a defer: both asks still need him');
  press(view, 'One at a time');
  assert.equal(store.get('musehub.look'), 'one');
  assert.equal(titlesOf(view)[0], 'Send the Florabella reply, or not', 'One at a time serves the same order');
  assert.match(view.textContent, /1 of 2/, 'with a position indicator');
  assert.equal(count(view, 'Skip ↓ move to back'), 0, 'Skip lives in Stack only');
});

test('hub.js Needs you: the Stack and One at a time labels match their looks, and the choice is remembered', () => {
  const { context, view, store } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS, startHere: START }, []);
  assert.ok(view.querySelectorAll('.hx-stack').length, 'Stack draws the list');
  press(view, 'One at a time');
  assert.equal(view.querySelectorAll('.hx-stack').length, 0);
  assert.ok(view.querySelectorAll('.hx-deck').length, 'One at a time draws the deck');
  assert.equal(store.get('musehub.look'), 'one');
});
