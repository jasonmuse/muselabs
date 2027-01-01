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
const SOCIAL = read('site/feed/social.js');

const bar = /<div class="seg"[^>]*>([\s\S]*?)<\/div>\s*<button[^>]*id="mode-btn"/.exec(HTML);
const tabs = bar ? [...bar[1].matchAll(/<button\b[^>]*\bclass="seg-tab"[^>]*\bid="tab-([a-z]+)"[^>]*>([\s\S]*?)<\/button>/g)].map(([, id, inner]) => ({ id, inner })) : [];
const rule = (selector) => { const m = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(CSS); return m ? m[1] : ''; };

test('the bar holds four tabs, each in the same shape, and every view sits under one of them (Dec 20)', () => {
  assert.ok(bar, 'the tab bar was not found in index.html');
  assert.deepEqual(tabs.map((t) => t.id), ['hub', 'social', 'projects', 'feed']);
  for (const t of tabs) {
    // The label, and at most one count hanging off it; nothing else (no dot, no icon) takes room in the tab.
    assert.match(t.inner.trim(), /^<span class="seg-l">[A-Za-z]+(<span class="seg-new" id="[a-z-]+" hidden><\/span>)?<\/span>$/, `tab ${t.id} holds more than its label`);
  }
  // Every page keeps its view, and every view is reachable: a bar tab, or a button in the little bar under it. Nothing is a dead tab.
  const views = [...HTML.matchAll(/\bid="view-([a-z]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(views, ['conductor', 'done', 'feed', 'home', 'hub', 'poster', 'projects', 'queue', 'radio', 'social', 'stream']);
  const subs = [...HTML.matchAll(/class="sub-tab"[^>]*data-view="([a-z]+)"/g)].map((m) => m[1]);
  const reach = new Set([...tabs.map((t) => t.id), ...subs]);
  for (const v of views) assert.ok(reach.has(v), `view ${v} has no way in`);
});

test('the app opens every old name: #tab-done, #tab-conductor, #tab-poster, #tab-home, #tab-stream still land on their page', () => {
  const m = /const TABS = \[([^\]]+)\]/.exec(APP);
  assert.ok(m, 'app.js lists the views');
  const names = [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]).sort();
  assert.deepEqual(names, ['conductor', 'done', 'feed', 'home', 'hub', 'poster', 'projects', 'queue', 'radio', 'social', 'stream']);
  assert.match(APP, /const hashTab = \(\) => \{ const m = \/\^#tab-\(\[a-z\]\+\)\$\/\.exec\(location\.hash\); return m && TABS\.includes\(m\[1\]\)/, 'a link can still name any of them');
  assert.match(APP, /window\.MuseNav = /, 'the pages open each other through MuseNav, not through a tab button');
});

test('counts sit on the Social and Feed tabs only, and News carries the stream count', () => {
  assert.deepEqual(tabs.filter((t) => t.inner.includes('seg-new')).map((t) => t.id), ['social', 'feed']);
  assert.ok(!/class="live-dot"/.test(bar[1]), 'no live dot inside the bar');
  assert.match(HTML, /id="sub-stream"[^>]*>News<span class="seg-new" id="stream-new" hidden><\/span>/);
});

test('a count takes no room: it hangs off the label, so it never moves a tab or the pill', () => {
  const count = rule('.seg-new');
  assert.match(count, /position:\s*absolute/, '.seg-new must be absolutely placed');
  assert.match(rule('.seg-l'), /position:\s*relative/, 'the label is what the count hangs from');
  assert.ok(!/\bgap\b/.test(rule('.seg-tab')), 'a tab has no gap (only its label is in the flow)');
  // It starts where the label ends and grows outward into its own tab's room, so it never covers its label (a wider
  // count anchored by its right edge grew back over the last letters) and can't end up under a neighbour's pill.
  assert.match(count, /left:\s*calc\(100% - 1px\)/, 'the count starts at the end of the label');
  assert.ok(!/(^|[;\s])right:/.test(count), 'the count is not anchored by its right edge');
});

test('a count over 9 reads 9+ (Social and Stream), so it always fits in its own tab', () => {
  assert.match(SOCIAL, /const text = n > 9 \? '9\+' : String\(n\)/, "Social's count caps at 9+");
  assert.match(APP, /d\.textContent = n > 9 \? '9\+' : String\(n\)/, "the Stream's count caps at 9+");
});

test("Social's count shrinks away instead of popping out", () => {
  const paint = /function paintBadge\(\) \{([\s\S]*?)\r?\n  \}\r?\n/.exec(SOCIAL);
  assert.ok(paint, 'Social paintBadge was not found');
  assert.match(paint[1], /classList\.add\('closing'\)/, 'it gets the closing animation first');
  assert.match(paint[1], /hideTimer = setTimeout\([\s\S]*?hidden = true[\s\S]*?\}, 190\)/, 'and is hidden once that has played (190 ms)');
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

// Dec 30, 2026: on Moo's phone the page sits in a column narrower than the screen (a strip of system buttons beside it), so
// rules that asked the screen's width were wrong: the fifth Hub view wrapped onto a second row and the greeting was cut short.
test('the sub-tabs stay on one row and size by the column they sit in, not the screen; so does the header', () => {
  assert.match(rule('.subnav'), /container:\s*subnav\s*\/\s*inline-size/);
  assert.match(rule('.subseg'), /flex-wrap:\s*nowrap/, 'a row of views never wraps onto a second row');
  assert.match(rule('.subseg'), /overflow-x:\s*auto/, 'if they truly cannot fit, the row slides');
  const hub = rule('.subseg[data-parent="hub"] .sub-tab');
  assert.match(hub, /padding:\s*0 10px;\s*padding:\s*0 clamp\([^)]*cqi[^)]*\)/, 'the pills tighten with the column (a plain size first, for a browser without cqi)');
  assert.match(rule('.top'), /container:\s*top\s*\/\s*inline-size/);
  assert.match(CSS, /@container top \(min-width: 440px\) \{ \.fresh \{/, 'the Fresh feed label shows by the header’s own width');
  assert.doesNotMatch(CSS, /@media \(min-width: 440px\) \{ \.fresh \{/);
});
