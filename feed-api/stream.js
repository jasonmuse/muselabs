// Muse Feed's Stream: real RSS and Atom feeds picked for Moo's taste (Moo, Nov 29: "a super flowing tab with lots
// of stuff like a chat, of just a whoooole bunch of rss feeds with things you think I might find interesting").
//
// The feeds are fetched and read here, on the server, so the page still only ever talks to its own API: its
// Content-Security-Policy stays as strict as it was (it loads nothing from anywhere else, pictures included), and
// a phone gets a few kilobytes of plain JSON instead of megabytes of XML. Only the fixed list below is ever
// fetched (nothing the page sends can name a URL), every answer is capped in size and time, and what comes back is
// plain text and https links only: no HTML, no pictures, nothing that could run.
//
// It's asked for one topic at a time (GET /feed/api/stream?t=games), so one call reads only a handful of feeds:
// well inside Cloudflare's limits for a single request, and a slow site only holds up its own topic. Each topic is
// kept for about a minute (Cloudflare's own cache, where there is one), so opening the feed often costs the sites
// nothing, and Muse OS (Claude) is never involved: no usage at all.

import { gamesOf, gistOf, releaseOf } from './gist.js';

// The topics, named like the World tags Muse OS already uses (a 👍 on "world-games" means more games here too).
export const TOPICS = {
  games: { label: 'Games', emoji: '🎮' },
  anime: { label: 'Anime', emoji: '🍥' },
  movies: { label: 'Movies & TV', emoji: '🎬' },
  boston: { label: 'Boston', emoji: '🦞' },
  dev: { label: 'Apple & indie dev', emoji: '🍎' },
  ai: { label: 'AI', emoji: '🤖' },
  music: { label: 'Music making', emoji: '🎛️' },
};

// The feeds. To add one: a short id, its name as people know it, the topic, and its https feed address (and `days`
// for a site that posts less than daily, so its last few posts still count). Each topic keeps to about four to six,
// so one topic is never more than a few fetches. Every one of these was read and checked on Nov 29, 2026.
export const FEEDS = [
  // games: the news, the indie side, Godot, and new games to snag
  { id: 'polygon', name: 'Polygon', topic: 'games', url: 'https://www.polygon.com/rss/index.xml' },
  { id: 'kotaku', name: 'Kotaku', topic: 'games', url: 'https://kotaku.com/rss' },
  { id: 'rps', name: 'Rock Paper Shotgun', topic: 'games', url: 'https://www.rockpapershotgun.com/feed' },
  { id: 'nintendolife', name: 'Nintendo Life', topic: 'games', url: 'https://www.nintendolife.com/feeds/latest' },
  { id: 'itch', name: 'itch.io', topic: 'games', url: 'https://itch.io/games/new-and-popular.xml' },
  { id: 'godot', name: 'Godot', topic: 'games', url: 'https://godotengine.org/rss.xml', days: 21 },
  // anime
  { id: 'ann', name: 'Anime News Network', topic: 'anime', url: 'https://www.animenewsnetwork.com/all/rss.xml?ann-edition=us' },
  { id: 'crunchyroll', name: 'Crunchyroll', topic: 'anime', url: 'https://cr-news-api-service.prd.crunchyrollsvc.com/v1/en-US/rss' },
  { id: 'mal', name: 'MyAnimeList', topic: 'anime', url: 'https://myanimelist.net/rss/news.xml' },
  { id: 'animecorner', name: 'Anime Corner', topic: 'anime', url: 'https://animecorner.me/feed/' },
  // movies and TV
  { id: 'slashfilm', name: '/Film', topic: 'movies', url: 'https://www.slashfilm.com/feed/' },
  { id: 'collider', name: 'Collider', topic: 'movies', url: 'https://collider.com/feed/' },
  { id: 'deadline', name: 'Deadline', topic: 'movies', url: 'https://deadline.com/feed/' },
  { id: 'indiewire', name: 'IndieWire', topic: 'movies', url: 'https://www.indiewire.com/feed/' },
  // Boston
  { id: 'universalhub', name: 'Universal Hub', topic: 'boston', url: 'https://www.universalhub.com/rss.xml' },
  { id: 'bostoncom', name: 'Boston.com', topic: 'boston', url: 'https://www.boston.com/feed/' },
  { id: 'wcvb', name: 'WCVB', topic: 'boston', url: 'https://www.wcvb.com/topstories-rss' },
  { id: 'globe', name: 'Boston Globe', topic: 'boston', url: 'https://www.bostonglobe.com/arc/outboundfeeds/rss/?outputType=xml' },
  { id: 'eaterboston', name: 'Eater Boston', topic: 'boston', url: 'https://boston.eater.com/rss/index.xml', days: 21 },
  // Apple and indie dev
  { id: '9to5mac', name: '9to5Mac', topic: 'dev', url: 'https://9to5mac.com/feed/' },
  { id: 'macrumors', name: 'MacRumors', topic: 'dev', url: 'https://feeds.macrumors.com/MacRumors-All' },
  { id: 'appledev', name: 'Apple Developer', topic: 'dev', url: 'https://developer.apple.com/news/rss/news.rss', days: 21 },
  { id: 'hn', name: 'Hacker News', topic: 'dev', url: 'https://hnrss.org/frontpage?points=150' },
  // AI
  { id: 'simonw', name: 'Simon Willison', topic: 'ai', url: 'https://simonwillison.net/atom/everything/' },
  { id: 'decoder', name: 'The Decoder', topic: 'ai', url: 'https://the-decoder.com/feed/' },
  { id: 'vergeai', name: 'The Verge', topic: 'ai', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml' },
  { id: 'techcrunchai', name: 'TechCrunch', topic: 'ai', url: 'https://techcrunch.com/category/artificial-intelligence/feed/' },
  { id: 'huggingface', name: 'Hugging Face', topic: 'ai', url: 'https://huggingface.co/blog/feed.xml', days: 14 },
  // music making (free plugins and deals too)
  { id: 'bpb', name: 'Bedroom Producers Blog', topic: 'music', url: 'https://bedroomproducersblog.com/feed/' },
  { id: 'musicradar', name: 'MusicRadar', topic: 'music', url: 'https://www.musicradar.com/feeds/all' },
  { id: 'gearnews', name: 'Gearnews', topic: 'music', url: 'https://www.gearnews.com/feed/' },
  { id: 'cdm', name: 'CDM', topic: 'music', url: 'https://cdm.link/feed/', days: 14 },
  { id: 'attack', name: 'Attack Magazine', topic: 'music', url: 'https://www.attackmagazine.com/feed/', days: 14 },
];

export const LIMITS = {
  perFeed: 10, // the newest this many from each feed
  perTopic: 40,
  maxAgeDays: 4, // older than this isn't news any more (unless the feed has its own `days`)
  bytes: 900_000, // read at most this much of a feed (they put the newest first)
  seconds: 6, // a feed gets this long to answer; then its topic goes on without it
  keepSeconds: 30, // a topic is read again at most this often (per Cloudflare location): news within about half a minute (Dec 8; a minute since Nov 30)
  edgeSeconds: 25, // and Cloudflare keeps each feed itself this long: under keepSeconds, so a fresh read is really fresh (at 90 a story could be 2½ minutes late and land in a batch)
};

const UA = 'Mozilla/5.0 (compatible; MuseFeed/1.0; +https://muselabs.app/feed)';
const ACCEPT = 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5';

// ---------- reading a feed ----------

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', deg: '°', times: '×',
  eacute: 'é', egrave: 'è', aacute: 'á', agrave: 'à', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', ccedil: 'ç', uuml: 'ü',
  ouml: 'ö', auml: 'ä', szlig: 'ß', euro: '€', pound: '£', yen: '¥', shy: '',
};
const decode = (s) => s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,8});/gi, (all, e) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  }
  const v = NAMED[e.toLowerCase()];
  return v === undefined ? all : v;
});

// Control characters and the invisible ones that can reorder or hide text (bidi marks, zero-width spaces).
const ch = (n) => String.fromCharCode(n);
const INVISIBLE = new RegExp(`[\\x00-\\x1f\\x7f${ch(0x200b)}-${ch(0x200f)}${ch(0x2028)}-${ch(0x202e)}${ch(0x2066)}-${ch(0x2069)}${ch(0xfeff)}]`, 'g');

// Text as a person reads it: CDATA unwrapped, entities read (twice: feeds often escape their HTML), tags dropped,
// control characters out, spaces folded.
export function plainText(raw) {
  if (!raw) return '';
  let s = String(raw);
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  s = decode(s);
  s = s.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<\/?[a-z][^<>]{0,2000}>/gi, ' ');
  s = decode(s);
  return s.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
}

const cut = (s, max) => {
  if (s.length <= max) return s;
  const head = s.slice(0, max - 1);
  const sp = head.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? head.slice(0, sp) : head).replace(/[\s,;:.–—-]+$/, '')}…`;
};

const tagRe = new Map();
function inner(chunk, name) {
  let re = tagRe.get(name);
  if (!re) { re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}\\s*>`, 'i'); tagRe.set(name, re); }
  const m = re.exec(chunk);
  return m ? m[1] : '';
}
const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decode(m[1] ?? m[2] ?? '') : '';
};

// An https link, or nothing. A plain http link from a feed is asked for over https (every site here has it).
export function httpsUrl(raw) {
  const s = plainText(raw).replace(/\s/g, '');
  if (!/^https?:\/\/[^/\s?#]+/i.test(s) || s.length > 600) return '';
  try {
    const u = new URL(s.replace(/^http:/i, 'https:'));
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return '';
    return u.href;
  } catch {
    return '';
  }
}

function linkOf(chunk, atom) {
  if (atom) {
    let best = '';
    for (const m of chunk.matchAll(/<link\b([^>]*)>/gi)) {
      const rel = attr(m[1], 'rel').toLowerCase();
      const href = attr(m[1], 'href');
      if (!href) continue;
      if (!rel || rel === 'alternate') return href;
      if (!best && rel !== 'self' && rel !== 'replies' && rel !== 'edit' && rel !== 'enclosure') best = href;
    }
    return best;
  }
  const orig = inner(chunk, 'feedburner:origLink');
  if (orig) return orig;
  const link = inner(chunk, 'link');
  if (link.trim()) return link;
  const guid = /<guid\b([^>]*)>([\s\S]*?)<\/guid\s*>/i.exec(chunk);
  if (guid && !/isPermaLink\s*=\s*["']false["']/i.test(guid[1])) return guid[2];
  return '';
}

function timeOf(chunk) {
  for (const name of ['pubDate', 'published', 'updated', 'dc:date', 'a10:updated']) {
    const v = plainText(inner(chunk, name));
    if (!v) continue;
    const t = Date.parse(v);
    if (Number.isFinite(t)) return t;
  }
  return 0;
}

// A short, steady name for an item (the same story always gets the same one, so the page knows what it has shown).
export function itemId(src, key) {
  let h1 = 0xdeadbeef ^ 0; let h2 = 0x41c6ce57 ^ 0;
  const s = `${src}|${key}`;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `s${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

// A story's picture, from the feed itself: media:thumbnail, media:content or an image enclosure, else the first
// picture in its text. An https address or nothing; the page never loads it directly (GET /feed/api/thumb does).
function imageOf(chunk) {
  const tags = [];
  for (const m of chunk.matchAll(/<(media:thumbnail|media:content|enclosure|itunes:image)\b([^>]*)>/gi)) tags.push([m[1].toLowerCase(), m[2]]);
  for (const [name, t] of tags) {
    const type = attr(t, 'type').toLowerCase(); const medium = attr(t, 'medium').toLowerCase();
    if (name === 'media:thumbnail' || name === 'itunes:image' || type.startsWith('image/') || medium === 'image') {
      const u = httpsUrl(attr(t, 'url') || attr(t, 'href'));
      if (u) return u;
    }
  }
  const html = decode((inner(chunk, 'content:encoded') || inner(chunk, 'description') || inner(chunk, 'content') || inner(chunk, 'summary')).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
  const img = /<img\b([^>]*)>/i.exec(html);
  const u = img ? httpsUrl(attr(img[1], 'src')) : '';
  return u && !/(?:pixel|tracking|feedburner|\/1x1|spacer|\.gif(?:$|\?))/i.test(u) ? u : '';
}

// A story's own tags: RSS <category>text</category>, Atom <category term="…"/>.
function tagsOf(chunk) {
  const out = [];
  for (const m of chunk.matchAll(/<category\b([^>]*?)(?:\/>|>([\s\S]*?)<\/category\s*>)/gi)) {
    const t = plainText(m[2] || attr(m[1], 'label') || attr(m[1], 'term'));
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 20) break;
  }
  return out;
}

// The newest items of one feed (RSS 2.0, RSS 1.0 or Atom), as plain text and https links. Anything it can't read
// is left out; a feed that isn't a feed gives nothing.
export function parseFeed(xml, feed, { now = Date.now(), max = LIMITS.perFeed } = {}) {
  const text = typeof xml === 'string' ? xml.slice(0, LIMITS.bytes * 2) : '';
  const out = [];
  if (!text) return out;
  const atom = !/<item[\s>]/i.test(text) && /<entry[\s>]/i.test(text);
  const open = atom ? /<entry[\s>]/gi : /<item[\s>]/gi;
  const close = atom ? '</entry' : '</item';
  const lower = text.toLowerCase();
  const oldest = now - (Number(feed.days) > 0 ? Number(feed.days) : LIMITS.maxAgeDays) * 864e5;
  let m;
  let looked = 0;
  while ((m = open.exec(text)) && looked < max * 3 && out.length < max) {
    looked += 1;
    const start = m.index;
    const end = lower.indexOf(close, start);
    if (end < 0) break;
    const chunk = text.slice(start, end);
    open.lastIndex = end;
    const title = cut(plainText(inner(chunk, 'title')), 200);
    const url = httpsUrl(linkOf(chunk, atom));
    let time = timeOf(chunk);
    if (!title || !url || !time) continue;
    if (time > now + 3600e3 || time < oldest) continue; // from the future, or too old
    if (time > now) time = now;
    // The gist: the story's own words, its first sentence or two (Dec 9: "tell me the gist rq… no usage"). A feed that
    // only teases ("Comments", a repeat of the title) falls through to its full text, and then to nothing.
    let summary = '';
    for (const raw of [inner(chunk, 'description'), inner(chunk, 'summary'), atom ? inner(chunk, 'content') : '', inner(chunk, 'content:encoded'), inner(chunk, 'media:description')]) {
      const words = gistOf(plainText(raw));
      if (words && !(words === title || title.startsWith(words.replace(/…$/, '')) || /^(comments|article url|read more)\b/i.test(words))) { summary = words; break; }
    }
    const guid = plainText(inner(chunk, atom ? 'id' : 'guid'));
    const image = imageOf(chunk);
    // The little box under it: the game it's about (from its own tags, when the title doesn't say), and for a release,
    // when it comes out (Dec 9: "the release date in my timezone in the box").
    const games = feed.topic === 'games' ? gamesOf(tagsOf(chunk), title) : [];
    const when = releaseOf({ title, summary, time });
    out.push({ id: itemId(feed.id, guid || url), src: feed.id, name: feed.name, topic: feed.topic, title, summary, url, time,
      ...(image ? { image } : {}), ...(games.length ? { games } : {}), ...(when ? { when } : {}) });
  }
  return out;
}

// ---------- fetching ----------

function charset(r, head) {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(r.headers.get('content-type') || '');
  const fromXml = /<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i.exec(head);
  return ((fromXml && fromXml[1]) || (fromHeader && fromHeader[1]) || 'utf-8').toLowerCase();
}

// One feed's text, at most LIMITS.bytes of it, within LIMITS.seconds. Throws when it can't (the topic goes on).
async function readFeed(feed, signal) {
  const r = await fetch(feed.url, {
    headers: { 'user-agent': UA, accept: ACCEPT },
    redirect: 'follow',
    signal,
    cf: { cacheTtl: LIMITS.edgeSeconds, cacheEverything: true }, // (Cloudflare keeps the feed itself a little while)
  });
  if (!r.ok || !r.body) throw new Error(`${feed.id} ${r.status}`);
  if (!/^https:/i.test(r.url || feed.url)) throw new Error(`${feed.id} left https`);
  const reader = r.body.getReader();
  const parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); size += value.byteLength;
    if (size >= LIMITS.bytes) { reader.cancel().catch(() => {}); break; }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { const take = Math.min(p.byteLength, size - at); bytes.set(p.subarray(0, take), at); at += take; }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 300));
  let dec;
  try { dec = new TextDecoder(charset(r, head)); } catch { dec = new TextDecoder('utf-8'); }
  return dec.decode(bytes);
}

const CACHE_KEY = (topic) => `https://muselabs.app/feed/api/_stream/${topic}?v=3`;
const cacheBox = () => {
  try {
    return typeof caches !== 'undefined' && caches.default ? caches.default : null;
  } catch {
    return null;
  }
};

// One topic: { topic, at, items, feeds: { id: count or "error" } }, newest first. From Cloudflare's cache when it was
// read in the last few minutes; otherwise every feed of the topic at once, each with its own time limit.
export async function readTopic(topic, { now = Date.now(), later = null, fresh = false } = {}) {
  if (typeof topic !== 'string' || !Object.hasOwn(TOPICS, topic)) return null;
  const box = cacheBox();
  let kept = null;
  if (box) {
    try {
      const hit = await box.match(CACHE_KEY(topic));
      kept = hit ? await hit.json() : null;
    } catch {
      kept = null;
    }
    if (!fresh && kept && typeof kept.at === 'number' && now - kept.at < LIMITS.keepSeconds * 1000 && Array.isArray(kept.items)) return kept;
  }
  const feeds = FEEDS.filter((f) => f.topic === topic);
  const got = await Promise.all(feeds.map(async (feed) => {
    try {
      const xml = await readFeed(feed, AbortSignal.timeout(LIMITS.seconds * 1000));
      return { feed, items: parseFeed(xml, feed, { now }) };
    } catch {
      return { feed, items: null };
    }
  }));
  const status = Object.fromEntries(got.map((g) => [g.feed.id, g.items ? g.items.length : 'error']));
  if (got.every((g) => !g.items) && kept && Array.isArray(kept.items)) return { ...kept, stale: true }; // every site failed: the last good read
  const seen = new Set();
  const items = got.flatMap((g) => g.items || [])
    .filter((it) => { const k = it.url.replace(/[?#].*$/, ''); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.time - a.time)
    .slice(0, LIMITS.perTopic);
  const result = { topic, at: now, items, feeds: status };
  if (box) {
    const save = box.put(CACHE_KEY(topic), new Response(JSON.stringify(result), {
      headers: { 'content-type': 'application/json', 'cache-control': 'max-age=86400' },
    })).catch(() => {});
    if (later) { try { later(save); } catch { await save; } } else await save;
  }
  return result;
}
