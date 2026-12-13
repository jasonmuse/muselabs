// Gives Muse Feed's scripts and stylesheet a version, in the copy of the page that gets deployed (the file in git
// stays plain): /feed/app.js becomes /feed/app.js?v=<10 characters from a hash of that file's contents>.
//
// Why: muselabs.app's Cloudflare settings let a browser keep every .js, .css and .png for 4 hours without asking
// the server, and they replace the Cache-Control a file asks for, so a rule in site/_headers can't change that.
// A device that opened the feed in the hours before a deploy kept running the old scripts until a hard reload.
// The page itself is always asked for again, so with a version on each address a file that changed gets a new
// address and every device fetches it on its next load, while a file that didn't change keeps its address and
// stays cached. The service worker (site/feed/sw.js) files everything by path alone, so it takes these as they are.
//
// The deploy runs this just before it uploads site/:   node scripts/stamp-feed.mjs [site-folder]
// It stops (and so does the deploy) when the page names a file that isn't there, or loads a script or style
// that can't be versioned this way.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const site = process.argv[2] || 'site';
const page = join(site, 'feed', 'index.html');
const stop = (why) => { console.error(`stamp-feed: ${why}`); process.exit(1); };

// What the page loads: src="/feed/name.js" and href="/feed/name.css" (a version that's already there is replaced).
const ADDRESS = /(?<![\w-])(src|href)="(\/feed\/[A-Za-z0-9._-]+\.(?:js|css))(?:\?[^"#]*)?"/g;
const VERSIONED = /^\/feed\/[A-Za-z0-9._-]+\.(?:js|css)\?v=[0-9a-f]{10}$/;

const stamped = [];
const out = readFileSync(page, 'utf8').replace(ADDRESS, (_all, attribute, path) => {
  const file = join(site, path);
  if (!existsSync(file)) stop(`${path} is on the page but not in ${site}/`);
  const address = `${path}?v=${createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 10)}`;
  stamped.push(address);
  return `${attribute}="${address}"`;
});
if (!stamped.length) stop('found no script or stylesheet to version in feed/index.html: did its markup change?');

// Every script and stylesheet the page loads has to carry a version now, however it was written.
for (const [tag] of out.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
  const attribute = /^<script\b/i.test(tag) ? 'src' : /(?<![\w-])rel\s*=\s*["']?stylesheet\b/i.test(tag) ? 'href' : null;
  const found = attribute && new RegExp(`(?<![\\w-])${attribute}\\s*=\\s*["']?([^"'\\s>]+)`, 'i').exec(tag);
  if (found && !VERSIONED.test(found[1])) stop(`${found[1]} is loaded without a version: write it as src="/feed/name.js" or href="/feed/name.css"`);
}

writeFileSync(page, out);
for (const address of stamped) console.log(`versioned ${address}`);
