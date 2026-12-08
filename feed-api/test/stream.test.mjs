// Tests for the Stream's feed reader (feed-api/stream.js): RSS and Atom read as plain text and https links, only the
// fixed list fetched, slow or broken sites left behind, and each topic kept a few minutes. Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { FEEDS, LIMITS, TOPICS, httpsUrl, itemId, parseFeed, plainText, readTopic } from '../stream.js';

const NOW = Date.UTC(2026, 10, 29, 23, 0, 0);
const ago = (min) => new Date(NOW - min * 60e3).toUTCString();
const FEED = { id: 'polygon', name: 'Polygon', topic: 'games' };

const rss = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>A site</title><link>https://example.com/</link>${items.join('')}</channel></rss>`;
const item = ({ title = 'A story', link = 'https://example.com/a', date = ago(5), desc = '', guid = '' } = {}) =>
  `<item><title>${title}</title>${link == null ? '' : `<link>${link}</link>`}${date == null ? '' : `<pubDate>${date}</pubDate>`}${desc ? `<description>${desc}</description>` : ''}${guid}</item>`;

test('RSS: titles, links and dates, as plain text, newest first as the feed has them', () => {
  const xml = rss([
    item({ title: '<![CDATA[Silksong’s first update &amp; a date]]>', link: 'https://www.polygon.com/silksong', date: ago(3), desc: '<![CDATA[<p>Team Cherry says <b>soon</b>.</p><img src="https://x/y.png">]]>' }),
    item({ title: 'Second &#8217;one&#x2019;', link: 'http://www.polygon.com/two', date: ago(90), desc: '&lt;p&gt;Escaped &amp;amp; fine&lt;/p&gt;' }),
  ]);
  const got = parseFeed(xml, FEED, { now: NOW });
  assert.equal(got.length, 2);
  assert.equal(got[0].title, 'Silksong’s first update & a date');
  assert.equal(got[0].summary, 'Team Cherry says soon .');
  assert.equal(got[0].url, 'https://www.polygon.com/silksong');
  assert.equal(got[0].time, NOW - 3 * 60e3 - (NOW % 1000));
  assert.deepEqual([got[0].src, got[0].name, got[0].topic], ['polygon', 'Polygon', 'games']);
  assert.equal(got[1].title, 'Second ’one’');
  assert.equal(got[1].url, 'https://www.polygon.com/two', 'a plain http link is asked for over https');
  assert.equal(got[1].summary, 'Escaped & fine');
});

test('Atom: the alternate link, published or updated, summary or content', () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Blog</title><link href="https://simonwillison.net/" rel="alternate"/>
    <entry><title type="html">Hello &lt;em&gt;there&lt;/em&gt;</title><link rel="self" href="https://simonwillison.net/self"/><link rel="alternate" type="text/html" href="https://simonwillison.net/2026/Nov/29/hello/"/>
      <id>tag:simonwillison.net,2026:1</id><updated>${new Date(NOW - 60e3).toISOString()}</updated><summary type="html">&lt;p&gt;A post&lt;/p&gt;</summary></entry>
    <entry><title>Only content</title><link href="https://simonwillison.net/2026/Nov/28/b/"/><published>${new Date(NOW - 3600e3).toISOString()}</published><content type="html">Body &amp;amp; more</content></entry>
  </feed>`;
  const got = parseFeed(xml, { id: 'simonw', name: 'Simon Willison', topic: 'ai' }, { now: NOW });
  assert.deepEqual(got.map((g) => g.title), ['Hello there', 'Only content']);
  assert.equal(got[0].url, 'https://simonwillison.net/2026/Nov/29/hello/', 'the alternate link, never self');
  assert.equal(got[0].summary, 'A post');
  assert.equal(got[1].summary, 'Body & more');
});

test('RSS 1.0 (rdf) items and Dublin Core dates read too', () => {
  const xml = `<rdf:RDF><item rdf:about="https://example.org/x"><title>RDF story</title><link>https://example.org/x</link><dc:date>${new Date(NOW - 120e3).toISOString()}</dc:date></item></rdf:RDF>`;
  const got = parseFeed(xml, FEED, { now: NOW });
  assert.equal(got.length, 1);
  assert.equal(got[0].title, 'RDF story');
});

test('a link that is not a plain web address is left out, and so is its item', () => {
  const xml = rss([
    item({ title: 'Script', link: 'javascript:alert(1)' }),
    item({ title: 'Data', link: 'data:text/html,hi' }),
    item({ title: 'Login in it', link: 'https://user:pass@example.com/x' }),
    item({ title: 'No link', link: null }),
    item({ title: 'Fine', link: 'https://example.com/ok' }),
  ]);
  assert.deepEqual(parseFeed(xml, FEED, { now: NOW }).map((g) => g.title), ['Fine']);
  assert.equal(httpsUrl('ftp://example.com/x'), '');
  assert.equal(httpsUrl('https://example.com/a b'), 'https://example.com/ab');
});

test('a guid that is a permalink stands in for a missing link; one that is not, does not', () => {
  const xml = rss([
    item({ title: 'Perma', link: null, guid: '<guid isPermaLink="true">https://example.com/perma</guid>' }),
    item({ title: 'Not perma', link: null, guid: '<guid isPermaLink="false">12345</guid>' }),
  ]);
  assert.deepEqual(parseFeed(xml, FEED, { now: NOW }).map((g) => g.url), ['https://example.com/perma']);
});

test('no date, an old date or one from the far future: left out; a little ahead of the clock counts as now', () => {
  const xml = rss([
    item({ title: 'Undated', date: null }),
    item({ title: 'Old', date: ago(5 * 24 * 60) }),
    item({ title: 'Way ahead', date: new Date(NOW + 5 * 3600e3).toUTCString() }),
    item({ title: 'A bit ahead', date: new Date(NOW + 10 * 60e3).toUTCString() }),
  ]);
  const got = parseFeed(xml, FEED, { now: NOW });
  assert.deepEqual(got.map((g) => g.title), ['A bit ahead']);
  assert.equal(got[0].time, NOW);
  const slow = parseFeed(rss([item({ title: 'Old', date: ago(5 * 24 * 60) })]), { ...FEED, days: 21 }, { now: NOW });
  assert.equal(slow.length, 1, 'a feed with its own days keeps older posts');
});

test('text is plain: no tags, no scripts, no invisible or direction-changing characters, and long text is cut', () => {
  const ch = (n) => String.fromCharCode(n);
  assert.equal(plainText(`Hi${ch(0x200b)} there${ch(0x202e)} you${ch(0x2028)}!`), 'Hi there you !');
  assert.equal(plainText('<script>alert(1)</script>Safe<style>p{}</style>'), 'Safe');
  assert.equal(plainText('5 &lt; 6 and 7 &gt; 3'), '5 < 6 and 7 > 3', 'a less-than sign in words is kept');
  const long = parseFeed(rss([item({ title: 'word '.repeat(80), desc: 'x '.repeat(400) })]), FEED, { now: NOW })[0];
  assert.ok(long.title.length <= 200 && long.title.endsWith('…'));
  assert.ok(long.summary.length <= 220 && long.summary.endsWith('…'));
});

test('a summary that only repeats the title is dropped', () => {
  const got = parseFeed(rss([item({ title: 'Same words here', desc: 'Same words here' })]), FEED, { now: NOW });
  assert.equal(got[0].summary, '');
});

test('only the newest few of a feed, and junk is no feed at all', () => {
  const many = rss(Array.from({ length: 30 }, (_, i) => item({ title: `N${i}`, link: `https://example.com/${i}`, date: ago(i + 1) })));
  assert.equal(parseFeed(many, FEED, { now: NOW }).length, LIMITS.perFeed);
  assert.deepEqual(parseFeed('<html><body>Not a feed</body></html>', FEED, { now: NOW }), []);
  assert.deepEqual(parseFeed('', FEED, { now: NOW }), []);
  assert.deepEqual(parseFeed(null, FEED, { now: NOW }), []);
});

test('the same story always gets the same id, and different ones different ids', () => {
  assert.equal(itemId('polygon', 'https://x/1'), itemId('polygon', 'https://x/1'));
  assert.notEqual(itemId('polygon', 'https://x/1'), itemId('polygon', 'https://x/2'));
  assert.notEqual(itemId('polygon', 'https://x/1'), itemId('kotaku', 'https://x/1'));
  assert.match(itemId('polygon', 'https://x/1'), /^s[0-9a-z]{1,14}$/);
});

test('every feed is https, in a known topic, with a unique id; every topic has feeds', () => {
  const ids = new Set();
  for (const f of FEEDS) {
    assert.match(f.url, /^https:\/\//, f.id);
    assert.ok(TOPICS[f.topic], `${f.id}: ${f.topic}`);
    assert.ok(!ids.has(f.id), f.id); ids.add(f.id);
    assert.match(f.id, /^[a-z0-9]{1,20}$/, f.id);
  }
  for (const t of Object.keys(TOPICS)) {
    const n = FEEDS.filter((f) => f.topic === t).length;
    assert.ok(n >= 3 && n <= 7, `${t} has ${n} feeds (one call reads one topic: keep it to a handful)`);
  }
});

// ---------- reading a topic: a pretend web and a pretend Cloudflare cache ----------
function fakeWeb(pages) {
  const calls = [];
  const fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push({ url, init });
    const page = pages[url];
    if (page === undefined) throw new Error(`unexpected fetch ${url}`);
    if (page === 'hang') return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    if (page === 'down') throw new TypeError('fetch failed');
    if (typeof page === 'number') return new Response('nope', { status: page });
    const r = new Response(page, { status: 200, headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
    Object.defineProperty(r, 'url', { value: url });
    return r;
  };
  return { calls, fetch };
}
function fakeCache() {
  const store = new Map();
  return { store, default: { match: async (k) => (store.has(k) ? new Response(store.get(k)) : undefined), put: async (k, r) => { store.set(k, await r.text()); } } };
}
const games = FEEDS.filter((f) => f.topic === 'games');
let saved;
test.beforeEach(() => { saved = { fetch: globalThis.fetch, caches: globalThis.caches, seconds: LIMITS.seconds }; });
test.afterEach(() => { globalThis.fetch = saved.fetch; globalThis.caches = saved.caches; LIMITS.seconds = saved.seconds; });

test('a topic reads only its own feeds, all at once, newest first, without repeats', async () => {
  const pages = Object.fromEntries(games.map((f, i) => [f.url, rss([item({ title: `${f.name} news`, link: `https://example.com/${f.id}`, date: ago(i * 10 + 1) }), item({ title: 'Shared story', link: 'https://example.com/shared?utm=1', date: ago(100) })])]));
  const web = fakeWeb(pages); globalThis.fetch = web.fetch; globalThis.caches = undefined;
  const got = await readTopic('games', { now: NOW });
  assert.deepEqual(web.calls.map((c) => c.url).sort(), games.map((f) => f.url).sort(), 'only the topic’s own addresses');
  assert.equal(got.topic, 'games');
  assert.equal(got.items[0].title, `${games[0].name} news`);
  assert.equal(got.items.filter((it) => it.title === 'Shared story').length, 1, 'the same link from two feeds shows once');
  for (let i = 1; i < got.items.length; i += 1) assert.ok(got.items[i - 1].time >= got.items[i].time);
  assert.equal(web.calls[0].init.cf.cacheTtl, LIMITS.edgeSeconds, 'Cloudflare keeps each feed a little while');
  assert.match(web.calls[0].init.headers['user-agent'], /MuseFeed/);
});

test('a broken site, a missing one or one that never answers leaves the rest of the topic alone', async () => {
  LIMITS.seconds = 0.05;
  const pages = Object.fromEntries(games.map((f) => [f.url, rss([item({ title: `${f.name} ok`, link: `https://example.com/${f.id}` })])]));
  pages[games[0].url] = 'hang'; pages[games[1].url] = 'down'; pages[games[2].url] = 404; pages[games[3].url] = '<html>not a feed</html>';
  globalThis.fetch = fakeWeb(pages).fetch; globalThis.caches = undefined;
  const t0 = Date.now();
  // (Node's AbortSignal.timeout doesn't keep the process awake by itself; Cloudflare doesn't need this.)
  const awake = setInterval(() => {}, 20);
  const got = await readTopic('games', { now: NOW }).finally(() => clearInterval(awake));
  assert.ok(Date.now() - t0 < 2000, 'the site that never answers is given up on');
  assert.deepEqual(got.items.map((it) => it.title).sort(), games.slice(4).map((f) => `${f.name} ok`).sort());
  assert.equal(got.feeds[games[0].id], 'error');
  assert.equal(got.feeds[games[3].id], 0);
});

test('an unknown topic reads nothing', async () => {
  const web = fakeWeb({}); globalThis.fetch = web.fetch;
  assert.equal(await readTopic('../../etc', { now: NOW }), null);
  assert.equal(await readTopic('__proto__', { now: NOW }), null);
  assert.equal(web.calls.length, 0);
});

test('a topic is kept a little while; after that it is read again; when every site fails the last good one stays', async () => {
  const pages = Object.fromEntries(games.map((f) => [f.url, rss([item({ title: `${f.name} v1`, link: `https://example.com/${f.id}` })])]));
  const web = fakeWeb(pages); globalThis.fetch = web.fetch;
  const box = fakeCache(); globalThis.caches = box;
  const first = await readTopic('games', { now: NOW });
  const n = web.calls.length;
  const within = NOW + LIMITS.keepSeconds * 500; // half the keep time
  const again = await readTopic('games', { now: within });
  assert.equal(web.calls.length, n, 'within the keep time: nothing fetched');
  assert.deepEqual(again.items, first.items);
  const fresh = await readTopic('games', { now: within, fresh: true });
  assert.equal(web.calls.length, 2 * n, 'fresh: read again whatever the keep time says');
  assert.deepEqual(fresh.items.map((i) => i.id), first.items.map((i) => i.id));
  for (const f of games) pages[f.url] = 'down';
  const later = await readTopic('games', { now: NOW + LIMITS.keepSeconds * 1000 + 120e3 });
  assert.equal(web.calls.length, 3 * n, 'past the keep time: read again');
  assert.equal(later.stale, true, 'every site failed: the last good read');
  assert.deepEqual(later.items.map((i) => i.id), first.items.map((i) => i.id));
});

test('a story’s picture comes from the feed: media tags first, then the first picture in its text (https only)', () => {
  const rssM = (body) => `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><item><title>A story</title><link>https://example.com/a</link><pubDate>${ago(5)}</pubDate>${body}</item></channel></rss>`;
  assert.equal(parseFeed(rssM('<media:thumbnail url="https://img.example.com/t.jpg"/>'), FEED, { now: NOW })[0].image, 'https://img.example.com/t.jpg');
  assert.equal(parseFeed(rssM('<enclosure url="http://img.example.com/e.png" type="image/png"/>'), FEED, { now: NOW })[0].image, 'https://img.example.com/e.png');
  assert.equal(parseFeed(rssM('<description><![CDATA[<p><img src="https://img.example.com/in.webp"> words</p>]]></description>'), FEED, { now: NOW })[0].image, 'https://img.example.com/in.webp');
  assert.equal(parseFeed(rssM('<enclosure url="https://example.com/a.mp3" type="audio/mpeg"/>'), FEED, { now: NOW })[0].image, undefined);
  assert.equal(parseFeed(rssM('<media:thumbnail url="javascript:alert(1)"/>'), FEED, { now: NOW })[0].image, undefined);
});
