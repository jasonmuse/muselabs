// Guards for the deploy's versioning of Muse Feed's scripts and stylesheet (scripts/stamp-feed.mjs), which runs
// just before site/ is uploaded. muselabs.app lets a browser keep a .js or .css for 4 hours without asking, so the
// page names each one by a hash of its contents: a file that changed gets a new address. These run the script
// itself, on pretend site/ folders and on a copy of the real one, never on the files in git.
// Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'stamp-feed.mjs');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 10);

// A pretend site/ folder: feed/index.html with `page` in it, plus the other files given. `run()` is the deploy's step.
function pretend(page, files = {}) {
  const site = mkdtempSync(join(tmpdir(), 'stamp-feed-'));
  mkdirSync(join(site, 'feed'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(site, 'feed', name), body);
  writeFileSync(join(site, 'feed', 'index.html'), page);
  return {
    site,
    run: () => spawnSync(process.execPath, [SCRIPT, site], { encoding: 'utf8' }),
    page: () => readFileSync(join(site, 'feed', 'index.html'), 'utf8'),
    write: (name, body) => writeFileSync(join(site, 'feed', name), body),
    done: () => rmSync(site, { recursive: true, force: true }),
  };
}

const PAGE = [
  '<link rel="icon" href="/feed/favicon.png" />',
  '<link rel="stylesheet" href="/feed/feed.css" />',
  '<script src="/feed/hub.js" defer></script>',
  '<script src="/feed/app.js" defer blocking="render"></script>',
  '<script>inline();</script>',
  '<img src="/feed/penguin-16.png" />',
  '<link rel="preload" href="/assets/fonts/a.woff2" as="font" />',
].join('\n');
const FILES = { 'feed.css': 'body{}', 'hub.js': 'hub();', 'app.js': 'app();' };

test('each script and the stylesheet get a version made from their contents; every other address stays as it is', (t) => {
  const site = pretend(PAGE, FILES); t.after(site.done);
  const r = site.run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(site.page(), PAGE
    .replace('/feed/feed.css"', `/feed/feed.css?v=${hash('body{}')}"`)
    .replace('/feed/hub.js"', `/feed/hub.js?v=${hash('hub();')}"`)
    .replace('/feed/app.js"', `/feed/app.js?v=${hash('app();')}"`));
  assert.match(r.stdout, /versioned \/feed\/app\.js\?v=[0-9a-f]{10}/);
});

test('the version follows the file: a file that changed gets a new address, the others keep theirs', (t) => {
  const first = pretend(PAGE, FILES); t.after(first.done);
  const second = pretend(PAGE, FILES); t.after(second.done);
  second.write('hub.js', 'hub(2);');
  first.run(); second.run();
  const address = (page, name) => new RegExp(`/feed/${name}\\?v=([0-9a-f]{10})`).exec(page)[1];
  assert.notEqual(address(first.page(), 'hub.js'), address(second.page(), 'hub.js'));
  assert.equal(address(first.page(), 'app.js'), address(second.page(), 'app.js'));
  assert.equal(address(first.page(), 'feed.css'), address(second.page(), 'feed.css'));
});

test('running it again changes nothing, and an old version on an address is replaced, never stacked', (t) => {
  const site = pretend(PAGE.replace('/feed/app.js"', '/feed/app.js?v=0123456789"'), FILES); t.after(site.done);
  site.run();
  const once = site.page();
  assert.equal(once.match(/\/feed\/app\.js\?v=/g).length, 1);
  assert.ok(!once.includes('0123456789'));
  assert.equal(site.run().status, 0);
  assert.equal(site.page(), once);
});

test('the page keeps its own line endings and every other byte', (t) => {
  const windows = PAGE.replace(/\n/g, '\r\n');
  const site = pretend(windows, FILES); t.after(site.done);
  site.run();
  assert.equal(site.page().replace(/\?v=[0-9a-f]{10}/g, ''), windows);
});

test('a page that names a file that is not there stops the deploy, and is left as it was', (t) => {
  const site = pretend(PAGE, { 'feed.css': 'body{}', 'app.js': 'app();' }); t.after(site.done);
  const r = site.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\/feed\/hub\.js is on the page but not in/);
  assert.equal(site.page(), PAGE);
});

test('a script or style it cannot version stops the deploy, whichever way it is written', () => {
  const ways = [
    '<script src=\'/feed/app.js\' defer></script>',
    '<script src="https://muselabs.app/feed/app.js" defer></script>',
    '<script src="app.js" defer></script>',
    '<script src=/feed/app.js defer></script>',
    '<script src="https://example.com/other.js"></script>',
    '<script defer src="/feed/app.js.map"></script>',
    '<link href="/feed/feed.css" rel="stylesheet">',
    '<link rel=stylesheet href=feed.css>',
    '<link rel="stylesheet" href=\'/feed/feed.css\'>',
  ];
  for (const way of ways) {
    const site = pretend(`${PAGE}\n${way}`, { ...FILES, 'app.js.map': '{}' });
    try {
      const r = site.run();
      // The two that are in the exact shape get a version like the rest; the others stop the deploy.
      const exact = way.includes('href="/feed/feed.css" rel="stylesheet"');
      assert.equal(r.status, exact ? 0 : 1, `${way}: ${r.stderr}`);
      if (!exact) assert.match(r.stderr, /is loaded without a version/, way);
    } finally { site.done(); }
  }
});

test('a page with nothing to version stops the deploy', (t) => {
  const site = pretend('<p>no scripts here</p>'); t.after(site.done);
  const r = site.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /found no script or stylesheet to version/);
});

test('the real page: every script and style it loads gets the hash of the real file, and git is left plain', (t) => {
  const site = mkdtempSync(join(tmpdir(), 'stamp-feed-real-')); t.after(() => rmSync(site, { recursive: true, force: true }));
  cpSync(join(ROOT, 'site', 'feed'), join(site, 'feed'), { recursive: true });
  const plain = readFileSync(join(ROOT, 'site', 'feed', 'index.html'), 'utf8');
  const loads = [...plain.matchAll(/<script\b[^>]*\bsrc="([^"]+)"|<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)].map((m) => m[1] || m[2]);
  assert.ok(loads.length >= 7, 'the page loads its scripts and its stylesheet');
  assert.ok(loads.every((address) => /^\/feed\/[A-Za-z0-9._-]+\.(js|css)$/.test(address)), `every one is a plain /feed/name.js or /feed/name.css in git: ${loads}`);
  assert.ok(!plain.includes('?v='), 'the page in git carries no versions: the deploy adds them');
  const r = spawnSync(process.execPath, [SCRIPT, site], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const page = readFileSync(join(site, 'feed', 'index.html'), 'utf8');
  for (const address of loads) {
    const want = `${address}?v=${hash(readFileSync(join(ROOT, 'site', address)))}`;
    assert.ok(page.includes(`"${want}"`), `${want} is on the deployed page`);
  }
  assert.equal(page.replace(/\?v=[0-9a-f]{10}/g, ''), plain, 'nothing else on the page changed');
});
