// Guards for Muse Feed's tab bar (site/feed: index.html, feed.css, app.js). The pill is measured from the tabs, so a
// tab must be its label and nothing else in the flow: a count or a dot beside the label changed the tab's width after
// the pill had been placed, and left the pill off its tab (Dec 10). These read the page's own files; the bar itself is
// checked in a real browser (see the pull request). Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const HTML = read('site/feed/index.html');
const CSS = read('site/feed/feed.css');
const APP = read('site/feed/app.js');

const bar = /<div class="seg"[^>]*>([\s\S]*?)<\/div>\s*<button[^>]*id="mode-btn"/.exec(HTML);
const tabs = bar ? [...bar[1].matchAll(/<button\b[^>]*\bclass="seg-tab"[^>]*\bid="tab-([a-z]+)"[^>]*>([\s\S]*?)<\/button>/g)].map(([, id, inner]) => ({ id, inner })) : [];
const rule = (selector) => { const m = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(CSS); return m ? m[1] : ''; };

test('the bar has a tab for every view, each in the same shape', () => {
  assert.ok(bar, 'the tab bar was not found in index.html');
  const views = [...HTML.matchAll(/\bid="view-([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabs.map((t) => t.id).sort(), views.sort(), 'every view has exactly one tab');
  for (const t of tabs) {
    // The label, and at most one count hanging off it; nothing else (no dot, no icon) takes room in the tab.
    assert.match(t.inner.trim(), /^<span class="seg-l">[A-Za-z]+(<span class="seg-new" id="[a-z-]+" hidden><\/span>)?<\/span>$/, `tab ${t.id} holds more than its label`);
  }
});

test('counts are the Social and Stream tabs only, and sit on the label', () => {
  assert.deepEqual(tabs.filter((t) => t.inner.includes('seg-new')).map((t) => t.id), ['social', 'stream']);
  assert.ok(!/class="live-dot"/.test(bar[1]), 'no live dot inside the bar');
});

test('a count takes no room: it hangs off the label, so it never moves a tab or the pill', () => {
  const count = rule('.seg-new');
  assert.match(count, /position:\s*absolute/, '.seg-new must be absolutely placed');
  assert.match(rule('.seg-l'), /position:\s*relative/, 'the label is what the count hangs from');
  assert.ok(!/\bgap\b/.test(rule('.seg-tab')), 'a tab has no gap (only its label is in the flow)');
  // It stays inside its own tab's room (the tab's padding), so it can't end up under a neighbour's pill.
  assert.match(count, /right:\s*calc\(1px - var\(--seg-pad\)\)/, 'the count ends inside the tab padding');
});

test('the pill is read again when the bar or a tab changes size, and never from painted positions', () => {
  assert.match(APP, /new ResizeObserver\(replaceThumb\)/, 'a ResizeObserver feeds placeThumb');
  assert.match(APP, /ro\.observe\(seg\)[^\n]*querySelectorAll\('\.seg-tab'\)[^\n]*ro\.observe\(t\)/, 'it watches the bar and every tab');
  const place = /function placeThumb\([^)]*\) \{([\s\S]*?)\n  \}\n/.exec(APP);
  assert.ok(place, 'placeThumb was not found');
  assert.ok(!/getBoundingClientRect|offsetLeft/.test(place[1]), 'placeThumb reads layout widths: a running animation moves painted positions');
});

test("the bar's old picture is not cross-faded while the page turns (it left a ghost of the pill)", () => {
  assert.match(CSS, /html\.vt-tab::view-transition-old\(tabs\)\s*\{\s*display:\s*none;\s*\}/);
  assert.match(CSS, /html\.vt-tab::view-transition-new\(tabs\)\s*\{\s*animation:\s*none;\s*\}/);
});

test('the pill glides in 200–450 ms and is not animated at all with Reduce Motion', () => {
  const ms = [...rule('.seg-thumb').matchAll(/(?:transform|width)\s+\.(\d+)s/g)].map((m) => Number(`.${m[1]}`) * 1000);
  assert.ok(ms.length >= 2 && ms.every((d) => d >= 200 && d <= 450), `thumb transitions are ${ms.join(', ')} ms`);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{[^@]*\*, \*::before, \*::after \{ transition: none !important; \}/, 'Reduce Motion turns transitions off');
  assert.match(APP, /if \(!animate \|\| reduced\) \{ seg\.scrollLeft = left; return; \}/, "the bar's own scroll honours Reduce Motion");
});
