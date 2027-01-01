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
    Date, // Share the test clock with the pretend browser.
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

test('the top says how old the list is by the list’s own beat: LIVE under 5 min, then just its age, and late only after a missed rebuild', () => {
  // (Dec 20, 2026, Hub live pull Phase 2: the label is the Conductor state's own generated_at, never the page's.)
  // (Dec 30, 2026: that list is rebuilt about every 3 h 20 min, so the 30-minute line called it STALE most of every day.
  // Its own line is 5 hours, one rebuild missed; until then the chip is quiet and says the age, and after it one sentence does.)
  const view = (minsAgo, extra = {}) => { const b = browser(); b.context.window.MuseHub.apply({ ...baseHub, needs: [], activity: { generated_at: iso(minsAgo) }, as_of: iso(1), ...extra }, []); return b.view; };
  const chip = (v) => { const n = v.querySelector('.hx-live-t'); return n ? n.textContent : null; };
  assert.equal(chip(view(2)), 'LIVE, data 2 min old');
  assert.ok(view(2).querySelector('.hx-live.ok'));
  assert.equal(chip(view(12)), 'data 12 min old');
  assert.ok(!/LIVE/.test(chip(view(12))));
  assert.ok(view(12).querySelector('.hx-live.old'), 'quiet grey: nothing is wrong at 12 minutes');
  assert.equal(view(12).querySelector('.hx-live.warn'), null, 'and no amber');
  assert.equal(chip(view(45)), 'data 45 min old');
  assert.equal(chip(view(158)), 'data 2 h 38 min old', 'between rebuilds: the age, in hours and minutes, and nothing else');
  assert.equal(chip(view(300)), 'data 5 h old');
  for (const m of [12, 45, 158, 300]) { const v = view(m); assert.equal(v.querySelector('.hx-late'), null); assert.doesNotMatch(v.textContent, /STALE|later than usual/); }
  // Late: one rebuild missed. The chip stands down and one sentence under the count says it, so the age is said once.
  const late = view(372);
  assert.equal(late.querySelector('.hx-live'), null);
  assert.equal(late.querySelector('.hx-late').textContent, 'Muse OS last rebuilt this list 6 h 12 min ago, later than usual, so newer asks may be missing.');
  assert.equal(late.querySelector('.hx-late').getAttribute('role'), 'alert');
  assert.equal(late.querySelectorAll('.fresh-banner').length, 1);
  assert.match(view(3 * 1440 + 5).querySelector('.hx-late').textContent, /rebuilt this list 3 days ago/);
  // The data's generated_at wins over the page's own as_of: a fresh as_of never makes old state read LIVE.
  assert.equal(chip(view(45, { as_of: iso(0) })), 'data 45 min old');
  assert.equal(view(372, { as_of: iso(0) }).querySelector('.hx-live'), null);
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

test('Done today lists what the vault closed today, newest first, and the count is the length of the list', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-28T19:30:00-05:00') });
  const { context, view } = browser();
  const closed = [{ id: 'a', title: 'Capsule art', why: 'you said OK', at: iso(90), source: 'tap' }, { id: 'b', title: 'Reel staged', why: 'done', at: iso(20), source: 'tap' }];
  context.window.MuseHub.apply({ ...baseHub, needs: [], asks: { closed } }, []);
  const text = view.textContent;
  assert.match(text, /Done today2/);
  assert.ok(text.indexOf('Reel staged') < text.indexOf('Capsule art'), 'newest first');
});

for (const [date, tomorrow, offset] of [['2026-12-28', '2026-12-29', '-05:00'], ['2026-07-28', '2026-07-29', '-04:00']]) {
  for (const time of ['18:59', '19:30', '20:30', '23:59', '00:01']) {
    const afterMidnight = time === '00:01';
    const today = afterMidnight ? tomorrow : date;
    test(`Done today at ${today} ${time} Boston time`, (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${today}T${time}:00${offset}`) });
      const { context, view } = browser();
      const doneCards = [
        { id: 'evening', title: 'Evening build', at: `${date}T18:00:00${offset}` },
        { id: 'latest', title: 'Latest build', at: iso(0) },
      ];
      context.window.MuseHub.apply({ ...baseHub, needs: [], doneCards }, []);
      assert.match(view.textContent, afterMidnight ? /Done today1/ : /Done today2/);
      assert.equal(view.textContent.includes('Evening build'), !afterMidnight);
      assert.match(view.textContent, /Latest build/);
    });
  }
}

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

// ---------- 🖼️ every ask shows the thing, and says what the tap does (Dec 30, 2026) ----------
// Moo: "There's still no pictures in any of the entries so I can't easily see what I'm approving / looking at / going to need
// to do." These pin what a card draws: its own pictures first, the PR's own pictures for a merge, the first steps when there
// is no picture, the kind of ask in words, and one line under the buttons that says what the tap does.
const shotsOf = (card) => card.querySelectorAll('.hx-shot');
const srcOf = (n) => { const im = n.querySelectorAll('img')[0]; return im ? im.attributes.src : ''; };
const PIC = (p) => `/feed/api/picture?path=${encodeURIComponent(p)}`;

test('a card leads with the ask’s own pictures, all of them in order, each in a frame that has its shape before it loads', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: [], startHere: [], steps: [
    { id: 's~pics', title: 'Look at the two screens', due: day(0), poster: 'done/a.webp', media: [{ src: 'done/a.webp', kind: 'image', w: 390, h: 844 }, { src: 'done/b.webp', kind: 'image', w: 1200, h: 675 }] },
  ] }, []);
  const [card] = asks(view);
  const shots = shotsOf(card);
  assert.deepEqual(shots.map(srcOf), [PIC('done/a.webp'), PIC('done/b.webp')], 'both pictures, once each (the poster is the first of them, not a third)');
  assert.deepEqual(shots.map((n) => n.attributes.style), ['--ar: 390 / 844; --w: 22.35%', '--ar: 1200 / 675; --w: 86%'], 'each frame carries its picture’s shape, so nothing jumps when it loads, and the width that gives both one height (22.35% of the row at 390:844 is as tall as 86% at 16:9)');
  assert.equal(shots[0].classList.contains('tall'), true); assert.equal(shots[1].classList.contains('tall'), false);
  assert.equal(shots.every((n) => n.tagName === 'BUTTON'), true, 'a picture opens big on a tap');
  assert.equal(card.querySelectorAll('.hx-strip').length, 1); assert.equal(card.querySelectorAll('.hx-strip.one').length, 0);
  assert.equal(card.querySelectorAll('.hx-strip.talls').length, 0, 'a row with a wide picture in it keeps the usual height');
  assert.equal(card.querySelectorAll('.hx-strip.even').length, 1, 'pictures of different shapes share one height, so a wide one never sits between two dark bars');
  assert.equal(card.querySelectorAll('.hx-route').length, 0, 'with a picture, the steps stay under Steps');
  // a tap on a picture hands the page's own lightbox the pictures and which one
  let zoomed = null; context.window.MuseHost.zoom = (list, i) => { zoomed = [list, i]; };
  shots[1].listeners.click[0]({ currentTarget: shots[1] });
  assert.deepEqual(JSON.parse(JSON.stringify(zoomed)), [[PIC('done/a.webp'), PIC('done/b.webp')], 1]);
});

test('a clip and its first frame are one thing: the frame shows the still with a play button, beside the words', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: [], startHere: [], questions: [
    { id: 'q~reel', title: 'OK the reel?', due: day(0), poster: 'done/still.webp', clip: 'done/reel.mp4', media: [{ src: 'done/reel.mp4', kind: 'video', poster: 'done/still.webp', w: 1080, h: 1920 }], tap: 'Post it queues it for 9pm.', options: [{ key: 'A', label: 'Post it', star: true }, { key: 'B', label: 'Hold it' }] },
  ] }, []);
  const [card] = asks(view); const shots = shotsOf(card);
  assert.equal(shots.length, 1, 'one frame: the clip, with the still as its face');
  assert.equal(srcOf(shots[0]), PIC('done/still.webp'));
  assert.equal(shots[0].classList.contains('vid'), true);
  assert.equal(shots[0].querySelectorAll('.hx-play').length, 1, 'it plays on a tap, never by itself');
  assert.equal(card.querySelectorAll('video').length, 0);
  assert.equal(card.querySelectorAll('.hx-vid').length, 1, 'a tall clip sits beside its words');
  assert.match(card.querySelector('.hx-tap').textContent, /^Your tapPost it queues it for 9pm\.$/, 'the ask’s own words say what the tap does');
});

test('an ask on the Conductor list gets its picture from the pictures map, by id, or from its own preview; an outside link is never drawn', () => {
  const { context, view } = browser();
  const needs = [
    { ...NEEDS[0], preview: null },
    { ...NEEDS[1], preview: 'done/own.webp' },
    { id: 'outside-one', group: 'judging', title: 'Judge the outside thing', unblocks: 'x', link: null, added: '2026-12-15', preview: 'https://example.com/p.png' },
  ];
  context.window.MuseHub.apply({ ...baseHub, needs, startHere: [...START, { ids: ['outside-one'], rank: 3 }],
    pictures: { 'reboot-muse-pro': { poster: 'done/x.webp', clip: '', media: [{ src: 'done/x.webp', kind: 'image', w: 1200, h: 675 }], tap: 'Done says you signed in.' } } }, []);
  const [a, b, c] = asks(view);
  assert.deepEqual(shotsOf(a).map(srcOf), [PIC('done/x.webp')]);
  assert.equal(a.querySelectorAll('.hx-strip.one').length, 1, 'one picture fills the row');
  assert.match(a.querySelector('.hx-tap').textContent, /Done says you signed in\./);
  assert.deepEqual(shotsOf(b).map(srcOf), [PIC('done/own.webp')]);
  assert.equal(shotsOf(c).length, 0, 'a picture this page may not load is not drawn as a broken box');
});

test('a pull request’s card shows the pictures in its description, the ones the PRs panel shows, and where its checks stand', () => {
  const { context, view } = browser();
  context.window.MuseHost.livePrs = () => [{ repo: 'tiny-game', number: 7, media: ['image', 'video'], ci: 'passing', mergeable: 'yes', draft: true }, { repo: 'other', number: 7, media: ['image'] }];
  context.window.MuseHub.apply({ ...baseHub, needs: [], startHere: [], prs: [{ id: 'tiny-game~7', repo: 'you/tiny-game', n: 7, title: 'A level select', needsYou: 'Watch the GIF, then merge.', url: 'https://github.com/you/tiny-game/pull/7' }] }, []);
  const [card] = asks(view); const shots = shotsOf(card);
  assert.equal(shots.length, 2);
  assert.equal(srcOf(shots[0]), '/feed/api/pr-media?repo=tiny-game&n=7&i=0');
  assert.equal(shots[1].classList.contains('vid'), true); assert.equal(shots[1].querySelectorAll('.hx-play').length, 1);
  assert.match(card.textContent, /🔀 tiny-game #7draft✓ checks pass/);
  assert.match(card.querySelector('.hx-kind').textContent, /Merge$/);
  assert.match(card.querySelector('.hx-tap').textContent, /^Your tapMerge adds tiny-game #7 to the project right here, with your passkey\. Look ↗ shows it on GitHub first\.$/);
});

test('a step that is about a pull request (its link, or the check that closes it) borrows that PR’s pictures and stays a step', () => {
  const { context, view } = browser();
  context.window.MuseHost.livePrs = () => [{ repo: 'tiny-game', number: 7, media: ['image', 'image'], ci: 'passing', mergeable: 'yes' }];
  context.window.MuseHub.apply({ ...baseHub, needs: [], startHere: [], steps: [
    { id: 's~link', title: 'Merge the level select', due: day(0), where: 'phone', minutes: 2, url: 'https://github.com/you/tiny-game/pull/7' },
    { id: 's~check', title: 'Say when the level select is in', due: day(0), where: 'phone', minutes: 1, done_when: ['pr:you/tiny-game#7:merged'] },
    { id: 's~other', title: 'Read the other one', due: day(0), where: 'phone', minutes: 1, url: 'https://github.com/you/other-game/pull/7' },
  ] }, []);
  const [a, b, c] = asks(view);
  assert.deepEqual(shotsOf(a).map(srcOf), ['/feed/api/pr-media?repo=tiny-game&n=7&i=0', '/feed/api/pr-media?repo=tiny-game&n=7&i=1']);
  assert.equal(shotsOf(b).length, 2);
  assert.equal(shotsOf(c).length, 0, 'a PR this page has no pictures for draws none');
  assert.doesNotMatch(a.textContent, /passkey|checks pass/); assert.equal(count(a, '✓ Done'), 1);
});

test('with no picture, an ask to do something draws its first steps; every card says its kind in words and what the tap does', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: [{ ...NEEDS[0] }, { id: 'ok-the-cards', group: 'judging', class: 'approval', approval: { kind: 'decision' }, title: 'OK the three cards', unblocks: 'They post', link: null, added: '2026-12-15' }],
    startHere: [{ ids: ['reboot-muse-pro'], rank: 1 }, { ids: ['ok-the-cards'], rank: 2 }],
    steps: [{ id: 's~route', title: 'Set up the number', due: day(0), where: 'phone', minutes: 5, url: 'https://example.com/voice', how: ['Open the site and sign in', 'Pick any number', 'Turn on forwarding', 'Call it once', 'Tell Muse OS the number'] }] }, []);
  const cards = asks(view);
  assert.equal(cards.length, 3);
  const step = cards.find((c) => /Set up the number/.test(c.textContent));
  const rows = step.querySelector('.hx-route').querySelectorAll('li');
  assert.deepEqual(rows.map((r) => r.textContent), ['1Open the site and sign in', '2Pick any number', '3Turn on forwarding', '…and 2 more steps, under Steps'], 'three steps, one line each, and how many more');
  assert.match(step.querySelector('.hx-eyebrow').textContent, /^👉Do this5 min · phoneDue today$/);
  assert.match(step.querySelector('.hx-tap').textContent, /^Your tapOpen ↗ takes you there\. Tap Done once you have done it, and it leaves your list\.$/);
  const tap = cards.find((c) => /Sign in to muse-pro/.test(c.textContent));
  assert.match(tap.querySelector('.hx-kind').textContent, /Quick tap$/);
  assert.match(tap.querySelector('.hx-tap').textContent, /Done means you did it\. It leaves your list and Muse OS carries on\.$/);
  assert.equal(tap.querySelectorAll('.hx-route').length, 0, 'an ask with no steps of its own draws none');
  const ok = cards.find((c) => /OK the three cards/.test(c.textContent));
  assert.match(ok.querySelector('.hx-kind').textContent, /Approve$/);
  assert.match(ok.querySelector('.hx-tap').textContent, /Approve lets Muse OS go ahead\. Deny stops it\.$/);
  for (const c of cards) { assert.equal(c.querySelectorAll('.hx-eyebrow').length, 1); assert.equal(c.querySelectorAll('.hx-tap').length, 1); }
  // each kind has its own small mark (every ask from the Conductor list used to get the same star)
  assert.deepEqual([step, tap, ok].map((c) => c.querySelector('.hx-kind-e').textContent), ['👉', '👆', '👍']);
});

test('one door to a place: a link the buttons already hold is not drawn a second time as a chip above them', () => {
  // (Dec 30, 2026: "📄 Read the plan" sat over "Open ↗" on 18 of his asks, and "Open ↗" over "Open ↗" or "Look ↗" on 4: two controls, one page.)
  const { context, view } = browser();
  const NOTE = 'https://github.com/jasonmuse/muse-os/blob/main/Notes/A%20sample%20plan.md';
  context.window.MuseHub.apply({ ...baseHub, startHere: [{ ids: ['do-the-thing'], rank: 1 }, { ids: ['ok-the-cards'], rank: 2 }],
    needs: [
      { id: 'do-the-thing', group: 'taps', title: 'Do the sample thing', unblocks: 'It ships', link: NOTE, preview_link: 'https://example.com/preview', added: day(0) },
      { id: 'ok-the-cards', group: 'judging', class: 'approval', approval: { kind: 'decision' }, title: 'OK the three cards', unblocks: 'They post', link: NOTE, added: day(0) }],
    steps: [{ id: 's~site', title: 'Set up the number', due: day(0), where: 'phone', minutes: 5, url: 'https://example.com/voice' }] }, []);
  const cards = asks(view); assert.equal(cards.length, 3);
  const doors = (card) => card.querySelectorAll('a').map((a) => [a.classList.contains('hx-btn') ? 'button' : 'chip', a.textContent, a.getAttribute('href')]);
  const step = cards.find((c) => /Set up the number/.test(c.textContent)); const plain = cards.find((c) => /Do the sample thing/.test(c.textContent)); const ok = cards.find((c) => /OK the three cards/.test(c.textContent));
  assert.deepEqual(doors(step), [['button', 'Open ↗', 'https://example.com/voice']], 'a step: the button, and no chip that says it again');
  // a plain ask whose link is a note of the vault: its other link keeps its chip, the note has one door, and the line under the buttons says what it opens
  assert.deepEqual(doors(plain), [['chip', '👀 Preview ↗', 'https://example.com/preview'], ['button', 'Open ↗', NOTE]]);
  assert.match(plain.querySelector('.hx-tap').textContent, /^Your tapOpen ↗ is the plan\. Tap Done once you have done it, and it leaves your list\.$/);
  // an approval has no link among its buttons, so the chip is still the door
  assert.deepEqual(doors(ok), [['chip', '📄 Read the plan', NOTE]]);
});

test('a pick folds its notes under More: they are what it found, and only an ask to do something has Steps', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: [], startHere: [],
    questions: [{ id: 'q~merge', title: 'Merge the sample page?', line: 'Built and waiting.', due: day(0), options: [{ key: 'A', label: 'Merge it', star: true }, { key: 'B', label: 'Not yet' }], how: ['**Merge it:** it goes live.', '**Not yet:** nothing changes.'] }],
    steps: [{ id: 's~site', title: 'Set up the number', due: day(0), where: 'phone', minutes: 5, how: ['Open the site and sign in', 'Pick any number'] }] }, []);
  const cards = asks(view); assert.equal(cards.length, 2);
  const pick = cards.find((c) => /Merge the sample page/.test(c.textContent)); const step = cards.find((c) => /Set up the number/.test(c.textContent));
  assert.equal(count(pick, 'More›'), 1); assert.equal(count(pick, 'Steps›'), 0);
  assert.equal(count(step, 'Steps›'), 1); assert.equal(count(step, 'More›'), 0);
});

test('an ask that wants his call but came with no choices says where the call goes: Done alone closes it with no answer', () => {
  // (Dec 30, 2026: "Judge the reel: approve, deny, or ask for changes" showed one button, Done, over "Done means you did it".)
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, startHere: [{ ids: ['judge-the-reel'], rank: 1 }, { ids: ['pick-the-price'], rank: 2 }, { ids: ['ok-the-cards'], rank: 3 }], steps: [], needs: [
    { id: 'judge-the-reel', group: 'judging', title: 'Judge the sample reel: approve, deny, or ask for changes', unblocks: 'It renders when you say yes', link: 'https://example.com/reel', added: day(0) },
    { id: 'pick-the-price', group: 'decisions', title: 'Choose the pack price', unblocks: 'The listing goes up', link: null, added: day(0) },
    { id: 'ok-the-cards', group: 'judging', class: 'approval', approval: { kind: 'decision' }, title: 'OK the three cards', unblocks: 'They post', link: null, added: day(0) }] }, []);
  const cards = asks(view); assert.equal(cards.length, 3);
  const judge = cards.find((c) => /Judge the sample reel/.test(c.textContent)); const pick = cards.find((c) => /Choose the pack price/.test(c.textContent)); const ok = cards.find((c) => /OK the three cards/.test(c.textContent));
  assert.match(judge.querySelector('.hx-kind').textContent, /Look and judge$/);
  assert.match(judge.querySelector('.hx-tap').textContent, /^Your tapOpen ↗ shows it\. Answer › is where you say your call, in a note\. Done alone closes it with no answer\.$/);
  assert.match(pick.querySelector('.hx-kind').textContent, /Decide$/);
  assert.match(pick.querySelector('.hx-tap').textContent, /^Your tapAnswer › is where you say your call, in a note\. Done alone closes it with no answer\.$/);
  for (const c of [judge, pick]) { assert.equal(count(c, 'Answer›'), 1, 'the door to the note box is named for it'); assert.equal(count(c, 'More›'), 0); assert.equal(count(c, '✓ Done'), 1, 'the button and its words are the ones the vault acts on'); }
  // one that came with its own buttons keeps them, and its plain "More"
  assert.match(ok.querySelector('.hx-tap').textContent, /Approve lets Muse OS go ahead\. Deny stops it\.$/);
  assert.equal(count(ok, 'Answer›'), 0); assert.equal(count(ok, 'More›'), 1);
});

test('Later says "still need these?" once, above the rows it is true of, and every row says what it is', () => {
  // (Dec 30, 2026: his list had sat a while, and 35 rows in a row said only "Still need this?" in amber.)
  const { context, view } = browser();
  const old = ['old-a', 'old-b'];
  context.window.MuseHub.apply({ ...baseHub, startHere: [], steps: [{ id: 'l~wait', title: 'Read the notes', noRush: true, where: 'phone', minutes: 4 }, { id: 'l~due', title: 'Renew the sample domain', noRush: true, due: day(20), minutes: 2 }],
    needs: [{ id: 'old-a', group: 'taps', title: 'Paste the sample key', unblocks: 'x', link: null, added: '2026-12-15' }, { id: 'old-b', group: 'sitting', title: 'Finish the sample sign-up', unblocks: 'x', link: null, added: '2026-12-15' }],
    asks: { ...baseHub.asks, canonical_old: old } }, []);
  view.querySelectorAll('.hx-later')[0].listeners.click[0]();
  const rows = view.querySelector('.hx-lrows').children;
  assert.deepEqual(rows.map((r) => (r.className.includes('hx-lgroup') ? `# ${r.textContent}` : r.querySelector('.hx-ltitle').textContent)), [
    '# Still need these 2? Nobody has touched them for two days. Open one to keep it or drop it.', 'Paste the sample key', 'Finish the sample sign-up',
    '# Can wait · 2', 'Renew the sample domain', 'Read the notes']);
  const subs = view.querySelectorAll('.hx-lsub').map((n) => n.textContent);
  assert.deepEqual([subs[0], subs[1], subs[3]], ['Quick tap', 'Sit down for this', 'Do this · 4 min · phone'], 'its kind, its minutes, where');
  assert.match(subs[2], /^Due .+ · Do this · 2 min$/, 'a date leads when it has one');
  assert.equal(count(view.querySelector('.hx-lrows'), 'Still need this?'), 0, 'no row repeats it');
  // one such row: the line is about that one
  const one = browser();
  one.context.window.MuseHub.apply({ ...baseHub, startHere: [], steps: [], needs: [{ id: 'old-a', group: 'taps', title: 'Paste the sample key', unblocks: 'x', link: null, added: '2026-12-15' }], asks: { ...baseHub.asks, canonical_old: ['old-a'] } }, []);
  one.view.querySelectorAll('.hx-later')[0].listeners.click[0]();
  assert.deepEqual(one.view.querySelectorAll('.hx-lgroup').map((n) => n.textContent), ['Still need this one? Nobody has touched it for two days. Open one to keep it or drop it.'], 'and with nothing else in Later, no second heading');
});

test('in Later, a row shows the ask’s own picture small (a clip shows its first frame), else the mark of its kind', () => {
  const { context, view } = browser();
  const later = (id, title, extra = {}) => ({ id, title, noRush: true, ...extra });
  context.window.MuseHub.apply({ ...baseHub, needs: [], startHere: [], steps: [
    later('l~pic', 'Try the build', { poster: 'done/p.webp' }),
    later('l~clip', 'Watch the clip', { clip: 'done/c.mp4', poster: 'done/c-still.webp' }),
    later('l~none', 'Sign in at the laptop'),
  ] }, []);
  view.querySelectorAll('.hx-later')[0].listeners.click[0]();
  const rows = view.querySelectorAll('.hx-lhead');
  assert.equal(rows.length, 3);
  const thumbOf = (r) => r.querySelectorAll('.hx-thumb')[0];
  assert.equal(srcOf(thumbOf(rows[0])), PIC('done/p.webp'));
  assert.equal(srcOf(thumbOf(rows[1])), PIC('done/c-still.webp')); assert.equal(thumbOf(rows[1]).querySelectorAll('.hx-thumb-play').length, 1);
  assert.equal(thumbOf(rows[2]), undefined); assert.equal(rows[2].querySelectorAll('.hx-tile')[0].textContent, '👉');
});

test('the Hub says how old its list is once, on the chip, from the Conductor’s own stamp; hub.json’s older copy of that stamp says nothing', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS, startHere: START, as_of: iso(2), activity: { generated_at: iso(3) }, asks: { as_of: iso(2), canonical_at: iso(7 * 60), canonical_old: [], checking: [], later: [], closed: [] } }, []);
  assert.equal(view.querySelector('.hx-live-t').textContent, 'LIVE, data 3 min old');
  assert.doesNotMatch(view.textContent, /old, so some/, 'no second line counted from the wrong stamp (it read "6 h 52 min old" beside a 12 min chip)');
  assert.doesNotMatch(view.textContent, /as of /, 'and no third clock');
});

test('Today has one door to the Queue view and no Jobs fold of its own (the fold repeated the queue from an older copy)', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS, startHere: START, jobs: { running: [{ id: 'j1', title: 'Render it', machine: 'mac' }], waiting: [{ id: 'j2', title: 'Next one', machine: 'mac' }], parked: [], done: [] } }, []);
  assert.equal(view.querySelectorAll('section').filter((n) => n.attributes['data-fold'] === 'jobs').length, 0);
  const door = view.querySelectorAll('.hx-door');
  assert.equal(door.length, 1);
  assert.equal(door[0].textContent, '🖥️Queuewhat the computers are running›');
  let went = ''; context.window.MuseNav = { go: (t) => { went = t; } };
  door[0].querySelectorAll('button')[0].listeners.click[0]({});
  assert.equal(went, 'queue', 'it opens the Queue view');
});
