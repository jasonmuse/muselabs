// Tests for the Hub tab's headline branching (site/feed/hub.js), run in a pretend browser with a
// pretend DOM: just enough of the document for hub.js to build the page, so build()'s canonical
// list vs null branching is covered by a test and not only by node --check (PR #62 review
// follow-through, Dec 17, 2026). Run: node --test feed-api/test/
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
  append(...kids) { for (const k of kids.flat(Infinity)) { if (k == null || k === false) continue; const n = k instanceof FakeNode ? k : Object.assign(Object.create(FakeNode.prototype), { nodeType: 3, textContent: String(k) }); n.parent = this; this.children.push(n); } }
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

function browser() {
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
  const context = vm.createContext({
    Node: FakeNode,
    document,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    location: { hash: '' },
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (fn) => { fn(); return 0; },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    clearTimeout: () => {},
    addEventListener: () => {},
    URL,
    navigator: {},
  });
  context.window = context;
  vm.runInContext(SOURCE, context, { filename: 'hub.js' });
  return { context, view };
}

const NEEDS = [
  { id: 'reboot-muse-pro', group: 'taps', title: 'Sign in to muse-pro', unblocks: 'The queued jobs start', link: null, added: '2026-12-15' },
  { id: 'florabella-reply-send', group: 'decisions', title: 'Send the Florabella reply, or not', unblocks: 'The shop thread closes', link: 'https://example.com/florabella', added: '2026-12-15' },
];
const baseHub = { at: '2026-12-17T11:00:00Z', steps: [], questions: [], ship: [], prs: [], jobs: { running: [] } };

test('hub.js build(): with the canonical list, the headline is exactly its count and the cards are its items', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: NEEDS }, []);
  const text = view.textContent;
  assert.match(text, /2 things need you/, 'the headline counts the canonical list, nothing else');
  assert.match(text, /Sign in to muse-pro/);
  assert.match(text, /Send the Florabella reply, or not/);
  assert.match(text, /2 need you ·/, 'the count line agrees with the headline');
});

test('hub.js build(): with one canonical item, the headline reads One thing', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: [NEEDS[0]] }, []);
  assert.match(view.textContent, /One thing needs you/);
});

test('hub.js build(): with an empty canonical list, the headline says Nothing needs you', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: [] }, []);
  const text = view.textContent;
  assert.match(text, /Nothing needs you/);
  assert.ok(!/count not checked/.test(text), 'an empty list is a real answer, not an unchecked count');
});

test('hub.js build(): with needs null (the state file could not be read), the headline carries no number and the hub.json pool is the fallback', () => {
  const { context, view } = browser();
  context.window.MuseHub.apply({ ...baseHub, needs: null, steps: [{ id: 'muse-os~x', title: 'Pool step from hub.json', updated: '2026-12-17T10:00:00Z' }] }, []);
  const text = view.textContent;
  assert.match(text, /Things need you · count not checked/, 'no number is invented when the canonical list is missing');
  assert.ok(!/\d+ things need you/.test(text), 'the fallback never presents the pool count as the headline');
  assert.match(text, /Pool step from hub.json/, 'the fallback still shows the hub.json pool');
});
