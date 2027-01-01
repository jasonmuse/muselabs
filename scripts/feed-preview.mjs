// Muse Feed on this computer, with sample data: the real page (site/feed/) under the real headers (site/_headers,
// so the same Content-Security-Policy), and a stand-in for its API that never touches GitHub, the vault, the ⚡ task
// or any real site. For trying the page and for PR pictures (which always use sample data).
//
//   node scripts/feed-preview.mjs            then open http://localhost:8788/feed/
//   PORT=9000 node scripts/feed-preview.mjs
//
// What the stand-in does: you're signed in; the feed has a few cards of every kind; the Stream has stories in every
// topic, and a new one arrives every 15 seconds (so it flows); anything you send is answered 12 seconds later (so
// the inbox badge lights up); saving works until you stop it; the PRs panel has three made-up PRs. Add ?empty=1 to the page's address for a first visit.
// The Hub shows the Dec 20, 2026 look (Stack, or One at a time) with made-up asks. For its other states: ?hub=none (nothing needs you),
// ?hub=one (a single ask), ?hub=unchecked (the Conductor list could not be read), ?hub=old (the list is 52 minutes old, between
// two of its rebuilds: nothing is wrong), ?hub=late (it is 6 hours old: a rebuild was missed),
// ?hub=plain (three asks that came with no picture), ?hub=many (32 more pull requests are open than the PRs sheet lists). The sample asks carry pictures the way muse-os scripts/hub.py files them
// (--media): scripts/preview/sample-ask-*.jpg, drawings of made-up things.
// The Queue (Hub › Queue, or /feed/#tab-queue) is a made-up queue that moves by itself: a job takes about a minute, so
// something starts or finishes every few checks. Its other states: ?queue=stuck (a claim with nothing behind it, a file no
// runner took, a computer that stopped taking jobs), ?queue=quiet (nothing running), ?queue=down (the route fails),
// ?queue=none (no queue to show), and ?queue=main to go back.
// The Radio (Hub › Radio, or /feed/#tab-radio) is a made-up station whose asks are done about 8 seconds after they are
// sent. Its other states: ?radio=busy, ?radio=old, ?radio=down. RADIO_JSON=<path to a radio.json> starts it from that
// list instead (its songs on air and off air, no asks), for a GIF against the radio's own list; the file is only read.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBoard } from '../feed-api/projects.js';
import { conductorOf } from '../feed-api/conductor.js';
import { posterOf } from '../feed-api/poster.js';
import { createHash } from 'node:crypto';
import { liveQueue, learn } from '../feed-api/queue.js';
import { queueOf } from '../feed-api/index.js';
import { fromSnapshot } from '../feed-api/radio-panel.js';

const ROOT = fileURLToPath(new URL('../site/', import.meta.url));
const PORT = Number(process.env.PORT) || 8788;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.gif': 'image/gif', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json' };

// The headers site/_headers gives /feed/* on Cloudflare.
async function feedHeaders() {
  const text = await readFile(join(ROOT, '_headers'), 'utf8');
  const out = {}; let on = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (!/^\s/.test(line)) { on = line.trim() === '/feed/*'; continue; }
    if (on) { const i = line.indexOf(':'); out[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  }
  return out;
}

const START = Date.now();
const min = (m) => new Date(Date.now() - m * 60e3).toISOString();
const iso = (t) => new Date(t).toISOString();

// ---------- sample data (made up: nothing here is anyone's) ----------

// A made-up Hub: one thing due tonight, a pile that can wait, and things working now. A session finishes after
// 40 seconds (so its row shows ✓ and fades out) and a new one starts at 20.
const ahead = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
// The Conductor list (the one "needs you" list), made up: a merge, a pick, and a few things that can wait. `startHere` is its ranked top.
const SAMPLE_NEEDS = () => [
  { id: 'sample-merge-tiny-game-7', group: 'taps', title: '🔀 Merge Tiny Game #7: the new level select', unblocks: 'Level 3 goes out to the sample testers.', link: 'https://example.com/tiny-game/pull/7', added: ahead(-1), class: 'approval', approval: { kind: 'merge', repo: 'tiny-game', pr: 7 }, preview: null, preview_link: 'https://example.com/tiny-game/preview' },
  { id: 'sample-name-pick', group: 'decisions', title: '🏷️ Pick a name for the pretend radio station', unblocks: 'The station page and its first two posts.', link: null, added: ahead(-2), class: 'approval', approval: { kind: 'decision', options: [{ key: 'A', label: 'Pond FM' }, { key: 'B', label: 'Lantern Radio' }, { key: 'C', label: 'Slow Hour' }] }, preview: null, preview_link: null },
  { id: 'sample-sign-in', group: 'sitting', title: 'Sign the sample uploader in on the laptop (~2 min)', unblocks: 'Three queued sample uploads start by themselves.', link: null, added: ahead(-3), class: 'his', preview: null, preview_link: null },
  { id: 'sample-try-build', group: 'taps', title: '📱 Try the new Sample App build on your phone (~3 min)', unblocks: 'It is in TestFlight. Tell me if the widget looks right.', link: 'https://example.com/testflight', added: ahead(-1), class: 'his', preview: null, preview_link: null },
  { id: 'sample-old-terms', group: 'sitting', title: 'Look over the pretend terms page (~6 min)', unblocks: 'The sample shop page can go live.', link: 'https://example.com/terms', added: ahead(-9), class: 'his', preview: null, preview_link: null },
  { id: 'sample-old-handle', group: 'judging', title: 'Pick a made-up handle for the new account', unblocks: 'The account page can be set up.', link: null, added: ahead(-12), class: 'his', preview: null, preview_link: null },
];
const SAMPLE_START = () => [{ ids: ['sample-merge-tiny-game-7'], rank: 1, title: 'Merge Tiny Game #7', value: 'Level 3 reaches the testers', sensitivity: 'None yet', effort: 'one tap', effort_min: 1, why: 'The only thing Level 3 waits on.' }];
// A made-up Conductor state and Poster queue (the real parsers cut them down, as they do the vault's).
const SAMPLE_CONDUCTOR = () => ({
  generated_at: min(5), generated_by: 'the sample lane',
  machines: [{ id: 'mac', name: 'Mac', status: 'active', last_activity: min(3), evidence: 'Two made-up jobs waiting.' }, { id: 'studio-pc', name: 'Studio PC', status: 'active', last_activity: min(12), evidence: 'One made-up render running.' }],
  agents: [{ id: 'claude', name: 'Claude', role: 'Builder', status: 'working', detail: 'Drawing six pretend icons.' }, { id: 'helper', name: 'Helper', role: 'Checker', status: 'idle', detail: 'Nothing queued.' }],
  queues: { mac: { waiting: 2, running: 1, parked_later: 4, waiting_titles: ['Pretend icon pack', 'Sample trailer cut'] }, 'studio-pc': { waiting: 0, running: 1, parked_later: null, waiting_titles: [] } },
  running_now: [{ job: 'Jobs/running/mac--icons.md', machine: 'mac', title: 'Sample app: new icons' }, { job: 'Jobs/running/studio-pc--render.md', machine: 'studio-pc', title: 'Render the pretend trailer' }],
  needs_jason: SAMPLE_NEEDS().map(({ id, group, title, unblocks, link, added, approval }) => ({ id, group, title, unblocks, link, added, approval })),
  posting_health: { today: [{ account: '@sample.pixels', item: 'A pixel critter', slot: min(-90), state: 'queued', detail: 'Goes out by itself.' }, { account: '@sample.shelf', item: 'Week post 1', slot: min(300), state: 'posted', detail: 'Posted on time.' }], last_48h: 'Nothing missed in the last two days.', source: 'the sample queue' },
  live_changes: [{ date: ahead(0), what: 'Sample App 1.4 went to TestFlight', where: 'TestFlight', state: 'live' }],
  done_today: [{ machine: 'mac', time: min(40), title: 'Sticker art for the pretend shop' }],
  scoreboard: { jobs_done_total: 128, muse_shelf: '1.0 live', source: 'the sample lane' },
});
const SAMPLE_POSTER = () => [{ items: [
  { id: 'q1', card: 'c1', page: '8bitbestiary', platform: 'instagram', at: min(-120), status: 'queued', caption: 'No.001 A pixel critter\nmade up', ok: { by: 'you' } },
  { id: 'q2', card: 'c1', page: '8bitbestiary', platform: 'tiktok', at: min(-125), status: 'queued', caption: 'No.001 A pixel critter\nmade up', ok: { by: 'you' } },
  { id: 'q3', card: 'c2', page: 'musepenguin', platform: 'instagram', at: min(-1500), status: 'held', caption: 'A pretend penguin clip', ok: { by: 'you' } },
  { id: 'q4', card: 'c3', page: 'zodiacderby', platform: 'youtube', at: min(-2900), status: 'queued', caption: 'Race 2 final (sample)' },
] }, JSON.stringify({ id: 'p1', card: 'c0', page: '8bitaquarium', platform: 'instagram', url: 'https://example.com/p/1', postedAt: min(300) }) + '\n'];
// What the "checked" stamp, the aging lists and Done today are made of (scripts/hub_asks.py writes the real ones).
const SAMPLE_ASKS = () => ({
  as_of: min(2), count: 0, canonical_at: min(4),
  hub_only: ['pond-quest~blurb', 'reel~no007'], canonical_old: ['sample-old-terms', 'sample-old-handle'], checking: ['pond-radio~paste-key'], later: [],
  no_thing: { no_link: [], paperwork: [] },
  closed: [
    { id: 'sample-sticker-art', title: 'Sticker art for the pretend shop', why: 'you said OK', at: min(35), source: 'tap' },
    { id: 'sample-banner-pick', title: 'The sample banner colour', why: 'you picked B', at: min(95), source: 'tap' },
    { id: 'sample-old-key', title: 'Paste the pretend stream key', why: 'done', at: min(190), source: 'tap' },
  ],
});
// ?hub=… trims the sample to one of the Hub's other states, for looking at them.
// The feed sends no referrer, so the page address itself decides: loading /feed/?hub=none sets the state the API shows from then on
// (until the next load with a ?hub=, such as ?hub=main).
let hubNow = '';
const hubMode = (referer) => { const m = /[?&]hub=(\w+)/.exec(referer || ''); return m ? m[1] : hubNow; };
const HUB = (mode = '') => {
  const t = (Date.now() - START) / 1000;
  const sessions = [
    { id: 'session_demo1', title: '🎨 Sample app: new icons', task: 'draw 6 icons and open a draft PR', state: 'working', started: min(26), step: 5, steps: 7, url: 'https://claude.ai/code/session_demo1' },
    { id: 'session_demo2', title: '🐛 Tiny game: fix the jump', task: 'the jump sticks on slopes', state: t > 40 ? 'done' : 'working', started: min(9), finished: t > 40 ? iso(START + 40e3) : '', note: t > 40 ? 'merged #8' : '', url: 'https://claude.ai/code/session_demo2' },
  ];
  if (t > 20) sessions.push({ id: 'session_demo3', title: '📣 Posts for the week', task: 'write 5 captions', state: 'working', started: iso(START + 20e3), url: 'https://claude.ai/code/session_demo3' });
  const out = {
    hub: {
      at: min(3), by: 'preview', as_of: min(2), needs: SAMPLE_NEEDS(), startHere: SAMPLE_START(), asks: SAMPLE_ASKS(),
      activity: { generated_at: min(4), next_check_at: iso(Date.now() + 16 * 60e3), running_now: [], recent: [], runs_last_hour: 0, last_run_at: min(14), last_run_title: 'Resize sample pictures', queues: { mac: { waiting: 1, running: 0, parked_later: 1, waiting_titles: ['Back up sample files'] } }, waiting_total: 1, running_total: 0, parked_total: 1 },
      steps: [
        { id: 'demo~tonight', title: 'Make the sample channel (~5 min, your login)', line: 'A made-up step with a date a few days out.', how: ['Open the site', 'Pick a name', 'Tap ✓'], due: ahead(5), where: 'phone', minutes: 5, by: 'a sample chat' },
        { id: 'demo~pro', title: 'Sign the sample tool in on the laptop', line: 'A made-up step a running job waits on.', how: ['In the sample folder run `python sample/auth.py --page demo`', 'Pick the account'], where: 'muse-pro', minutes: 2, by: 'a sample chat' },
        { id: 'money~sample-match', title: '📈 Set the pretend savings match (~5 min)', line: 'A made-up money step with a date.', due: ahead(6), where: 'phone', minutes: 5, by: 'a sample chat' },
        { id: 'money~sample-shop', title: '🛍️ Put 3 made-up things up for sale (~20 min)', line: 'A made-up money step that can wait.', noRush: true, where: 'anywhere', minutes: 20, by: 'a sample chat' },
        { id: 'money~sample-survey', title: '🧾 Answer a pretend paid survey (~10 min)', line: 'A made-up money step that can wait.', noRush: true, where: 'phone', minutes: 10, by: 'a sample chat' },
        ...[['sample-app', 'Set up the made-up poster (15 min)'], ['sample-app', 'Look over a pretend form (10 min)'], ['tiny-game', 'Try the sample installer (5 min)'], ['tiny-game', 'Pick a made-up handle (2 min)'], ['tiny-game', 'Record a pretend play-test (8 min)'], ['pond-radio', 'Sign in again on a test device (3 min)'], ['pond-radio', 'Paste a pretend stream key (4 min)'], ['sample-site', 'Read a made-up terms page (6 min)']].map(([repo, title], i) => ({ id: `${repo}~later${i}`, title, line: 'A made-up step that can wait.', noRush: true, by: 'a sample chat', updated: min(60 * (i + 2)) })),
        { id: 'sample-app~old', title: 'A made-up step from last month that never happened', line: 'Its date went by.', due: ahead(-9), by: 'a sample chat', updated: min(60 * 24 * 12) },
        { id: 'pond-radio~old', title: 'Another pretend step whose night has passed', line: 'Its date went by.', due: ahead(-4), by: 'a sample chat', updated: min(60 * 24 * 6) },
      ],
      questions: [
        { id: 'pond-quest~blurb', title: '🛒 Pick the store-page words for Pond Quest', line: 'Three made-up blurbs. B is my pick: it says what you do in its first line.', due: ahead(1), where: 'phone', minutes: 1, by: 'a sample chat', updated: min(50),
          poster: 'done/sample-ask-store.jpg', media: [{ src: 'done/sample-ask-store.jpg', kind: 'image', w: 640, h: 360 }],
          options: [{ key: 'A', label: 'A cozy pond-hopping puzzle. Free, no ads, no rush.' }, { key: 'B', label: 'Hop between lily pads and solve tiny puzzles. Free, no ads.', star: true }, { key: 'C', label: 'Frogs, lanterns and one very small flood.' }] },
        { id: 'reel~no007', title: '🎬 OK the sample reel No.007?', line: 'A 24-second made-up reel about a glowing pixel critter. It posts tomorrow at 9pm if you say OK.', due: ahead(1), where: 'phone', minutes: 2, by: 'a sample chat', updated: min(20),
          poster: 'done/sample-ask-reel.jpg', clip: 'done/sample-ask-reel.mp4', media: [{ src: 'done/sample-ask-reel.mp4', kind: 'video', poster: 'done/sample-ask-reel.jpg', w: 360, h: 640 }], tap: 'Post it queues the reel for tomorrow at 9pm. The other two stop it.',
          options: [{ key: 'A', label: 'Post it', star: true }, { key: 'B', label: 'Ask for changes' }, { key: 'C', label: 'Hold it' }] },
        { id: 'demo-q', title: 'Which sample color?', line: 'No rush.', options: [{ key: 'A', label: 'Teal', star: true }, { key: 'B', label: 'Violet' }], noRush: true, by: 'a sample chat', updated: min(60 * 30) },
      ],
      prs: [
        { id: 'sample-app~42', repo: 'you/sample-app', n: 42, title: 'A made-up fix for a made-up bug', url: 'https://github.com/' },
        { id: 'tiny-game~7', repo: 'you/tiny-game', n: 7, title: 'A pretend level select screen', needsYou: 'Watch the GIF, then merge.', url: 'https://github.com/' },
        { id: 'pond-radio~3', repo: 'you/pond-radio', n: 3, title: 'A made-up second channel', url: 'https://github.com/' },
        { id: 'sample-site~12', repo: 'you/sample-site', n: 12, title: 'Pretend shop page', url: 'https://github.com/' },
      ],
      ship: [], open: [],
      pictures: { 'sample-try-build': { poster: 'done/sample-ask-phone-2.jpg', clip: '', tap: 'Done tells Muse OS the widget looks right. A note says what is off.', media: [{ src: 'done/sample-ask-phone-1.jpg', kind: 'image', w: 390, h: 844 }, { src: 'done/sample-ask-phone-2.jpg', kind: 'image', w: 390, h: 844 }] } },
      notes: [
        { id: 'n1', at: min(18), kind: 'thought', text: 'a made-up note: can the sample list be shorter?', state: 'working' },
        { id: 'n3', at: min(200), kind: 'thought', text: 'a pretend idea that was passed on', state: 'declined', answeredAt: min(150) },
        { id: 'n2', at: min(95), kind: 'thought', text: 'another pretend note about the sample colors', state: 'done', answer: '**Done.** The sample colors are calmer now.', answeredAt: min(80) },
        ...Array.from({ length: 9 }, (_, i) => ({ id: `n-old${i}`, at: min(60 * 24 * (2 + i)), kind: i % 3 ? 'thought' : 'answer', text: `an older made-up note, number ${i + 1}`, state: 'done', answer: 'A made-up answer from days ago.', answeredAt: min(60 * 24 * (2 + i) - 20) })),
      ],
      // 💸 Money (made up): perks with their dates, and two one-liners.
      money: {
        at: min(240),
        perks: [
          { id: 'flex-q', card: 'Sample Flex card', emoji: '💳', perk: 'Turn on this quarter’s 5% places', worth: 'up to $75', by: ahead(3), cadence: 'each quarter', how: 'One tap in the card’s app.' },
          { id: 'gold-food', card: 'Sample Gold card', emoji: '🍔', perk: 'This month’s $10 food credit', worth: '$10', by: ahead(12), cadence: 'monthly', how: 'Order once; it comes off by itself.' },
          { id: 'gold-hotel', card: 'Sample Gold card', emoji: '🏨', perk: '$50 hotel credit', worth: '$50', by: ahead(52), cadence: 'yearly' },
          { id: 'phone-tue', card: 'Sample phone plan', emoji: '🎁', perk: 'Tuesday freebies', worth: 'varies', by: '', cadence: 'Tuesdays' },
          { id: 'movies', card: 'Sample movie club', emoji: '🎬', perk: '4 movies this week', worth: '$60+', by: ahead(5), cadence: 'weekly', used: true },
          { id: 'gold-rides', card: 'Sample Gold card', emoji: '🚕', perk: 'This month’s ride credit', worth: '$5', by: ahead(12), cadence: 'monthly', used: true },
        ],
        lines: [
          { id: 'shop', emoji: '🛍️', title: 'Launch kit', line: '3 made-up things are ready to sell · ~20 min of your taps', step: 'money~sample-shop' },
          { id: 'lab', emoji: '🧪', title: 'Money Lab', line: '12 pretend strategies on paper · +$41 this week (fake money)', url: 'https://example.com/' },
        ],
      },
      jobs: {
        running: [{ id: 'demo-job', title: 'Render the sample trailer', machine: 'muse-pro', by: 'a sample chat', started: min(4) }],
        waiting: [{ id: 'demo-wait', title: 'Back up sample files', machine: 'mac', by: 'a sample chat' }, { id: 'demo-later', title: 'Post the pretend reel', machine: 'any', by: 'a sample chat', notBefore: iso(Date.now() + 5 * 3600e3) }],
        parked: [{ id: 'demo-parked', title: 'A made-up job waiting for its day', machine: 'muse-pro', by: 'a sample chat', byRunner: true }],
        done: [{ id: 'demo-done', title: 'Resize sample pictures', ok: true, finished: min(50), result: 'Resized 12 pictures.' }, { id: 'demo-fail', title: 'Upload a pretend clip', ok: false, finished: min(130), result: 'The sample site said no.' }],
      },
      sessions: null, stuck: { count: 1, items: [{ days: 4, title: 'A made-up ask from last week' }] },
    },
    working: { sessions, jobs: [{ id: 'demo-job', title: 'Render the sample trailer', machine: 'muse-pro', started: min(4), eta: '~4 min', progress: 0.3 }] },
  };
  // The Hub's other states (the page's address says which: ?hub=none | one | unchecked | old | plain).
  const h = out.hub;
  if (mode === 'none') { h.needs = []; h.startHere = []; h.steps = []; h.questions = []; h.prs = []; h.asks = { ...h.asks, hub_only: [], canonical_old: [], checking: [] }; }
  if (mode === 'one') { h.needs = []; h.startHere = []; h.steps = []; h.questions = h.questions.filter((q) => q.id === 'reel~no007'); h.prs = []; h.asks = { ...h.asks, hub_only: ['reel~no007'], canonical_old: [], checking: [] }; }
  if (mode === 'unchecked') { h.needs = null; h.startHere = null; h.activity = null; h.asks = null; }
  if (mode === 'old') { h.as_of = min(52); h.activity = { ...h.activity, generated_at: min(52) }; h.asks = { ...h.asks, as_of: min(52), canonical_at: min(70) }; } // the list is 52 min old, between rebuilds: a quiet chip says the age
  if (mode === 'late') { h.as_of = min(372); h.activity = { ...h.activity, generated_at: min(372) }; h.asks = { ...h.asks, as_of: min(372), canonical_at: min(372) }; } // 6 h 12 min: a rebuild was missed, and one sentence says so
  // ?hub=plain: three asks that came with no picture at all (a step with its steps, a quick pick, a sit-down), to see what a card says by itself.
  if (mode === 'plain') {
    h.pictures = null; h.prs = [];
    h.needs = h.needs.filter((n) => n.id === 'sample-sign-in' || n.id.startsWith('sample-old')); h.startHere = [{ ids: ['sample-sign-in'], rank: 1 }];
    h.steps = h.steps.filter((x) => x.id === 'demo~tonight' || /~later/.test(x.id)).map((x) => (x.id === 'demo~tonight' ? { ...x, due: ahead(0), how: ['Open the sample site and sign in', 'Pick a name for the channel (anything, it can change)', 'Upload the round picture from your camera roll', 'Tap Create, then ✓ here'] } : x));
    h.questions = h.questions.filter((q) => q.id === 'demo-q').map((q) => ({ ...q, due: ahead(1), noRush: false, line: 'For the made-up buttons. Teal is my pick: it reads best on the dark page.' }));
    h.asks = { ...h.asks, canonical_old: [], checking: [] };
  }
  return out;
};
const BUILDS = [{ repo: 'sample-app', title: 'Deploy: new icons', what: 'Deploy', started: min(2), url: 'https://github.com/' }];

// Made-up ✅ Done cards, with the sample pictures and the sample clip (scripts/preview/).
const DONE = () => ({ at: min(5), cards: [
  { id: 'd1', project: 'sample-app', emoji: '🚀', title: 'Sample App 1.4 is live', detail: 'The new widget and a **faster search**, made up for this preview.', at: min(40), by: 'Claude (sample)', links: [{ label: 'sample #42', url: 'https://example.com/' }], media: [{ src: 'done/sample-story-1.jpg', kind: 'img', w: 1200, h: 800, caption: 'The widget' }, { src: 'done/sample-pr.mp4', kind: 'img', loop: true, w: 640, h: 360, caption: 'A loop' }] },
  { id: 'd2', project: 'tiny-game', emoji: '🎮', title: 'Tiny Game: level 3 built', detail: 'Three pretend puzzles and a calmer soundtrack.', at: min(200), by: 'Claude (sample)', links: [], media: [{ src: 'done/sample-story-2.jpg', kind: 'img', w: 1200, h: 800 }] },
  { id: 'd3', project: 'sample-app', emoji: '🧹', title: 'Old test files cleared', detail: 'Nothing to look at, just tidier.', at: min(60 * 26), by: 'Muse Runner (sample)', links: [], media: [] },
  { id: 'd4', project: 'pixel-pets', emoji: '🐾', title: 'Pixel Pets sprites drawn', detail: 'Four made-up pets in 16 colors.', at: min(60 * 50), by: 'Claude (sample)', links: [{ label: 'example.com', url: 'https://example.com/' }], media: [{ src: 'done/sample-story-3.jpg', kind: 'img', w: 1200, h: 800 }, { src: 'done/sample-story-4.jpg', kind: 'img', w: 1200, h: 800 }, { src: 'done/sample-story-5.jpg', kind: 'img', w: 1200, h: 800 }] },
] });

// A made-up 🏠 Home: things to try, clips, a pretend money lab, lessons and taps (the sample pictures, clip and sound).
const HOME = () => ({
  updated: min(95), by: 'Claude (sample)', intro: 'One calm place for all of it: what you can try right now, the newest gameplay, the money lab, what we learned, and the few things that wait on you.',
  ready: [
    { title: '🚀 Sample App', status: ['ok', 'On TestFlight · 1.4 (42)'], what: 'The new widget and a faster search, side by side.', how: 'Open TestFlight on your phone, tap Sample App, then Update.', media: 'done/sample-story-1.jpg', clip: 'done/sample-pr.mp4', links: [] },
    { title: '🎮 Tiny Game', status: ['ok', 'Live'], what: 'Three pretend puzzles and a calmer soundtrack.', how: 'Tap Play. It runs right in the browser.', media: 'done/sample-pr.mp4', clip: '', links: [['Play it', 'https://example.com/']] },
    { title: '🐾 Pixel Pets', status: ['wait', 'One Merge away'], what: 'Four made-up pets in 16 colors. The demo gets built as soon as its PR merges.', how: 'Watch the clip, then tap Merge on #7.', media: 'done/sample-story-3.jpg', clip: '', links: [['Open #7', 'https://example.com/']] },
    { title: '📻 Pretend Radio', status: ['hold', 'On hold: not streaming yet'], what: 'A made-up station with two hosts.', how: 'Nothing to open yet.', media: '', clip: '', links: [] },
  ],
  gameplay: [
    { title: '🎮 Tiny Game: level 3', when: 'today · first clip', line: 'A made-up level: three switches, a moving bridge and a door that sulks.', how: 'Play it: open the sample project and press F5.', media: 'done/sample-pr.mp4', clip: '', sound: true, links: [] },
    { title: '🐾 Pixel Pets', when: 'yesterday', line: 'Four pets walk, sit and nap.', how: 'Merged. On the shelf.', media: 'done/sample-story-2.jpg', clip: '', sound: false, links: [] },
    { title: '🚀 Sample App: the widget', when: 'yesterday', line: 'The widget, before and after.', how: '', media: 'done/sample-story-4.jpg', clip: 'done/sample-pr.mp4', sound: false, links: [['Open it', 'https://example.com/']] },
    { title: '🌌 A pretend night sky', when: '2 days ago', line: 'One tap on world.', how: 'Live.', media: 'done/sample-pr.mp4', clip: '', sound: false, links: [] },
    { title: '📻 Pretend Radio, alive', when: '2 days ago', line: 'The hosts live their own day.', how: 'Not streaming yet.', media: 'done/sample-story-5.jpg', clip: '', sound: false, links: [] },
    { title: '🐠 A sample tank', when: '3 days ago', line: 'Tap the moon and it glows.', how: 'Live.', media: 'done/sample-story-6.jpg', clip: '', sound: false, links: [] },
  ],
  money: {
    asof: 'written this morning', headline: 'It’s all pretend money here. 12 made-up strategies are running on paper and nothing real is on the line.',
    rule: 'Going real, the sample rule: 100 settled tries with a profit earns one strategy a small cap, and only on your yes.', launch: 'Putting the ready ones up for sale is about 30 minutes of your logins. The sample launch kit has every field to paste.',
    areas: [
      { name: '🎲 Coin flips', result: '−$12.40', plain: '6 strategies, 20 flips settled, 9 wins and 11 losses.' },
      { name: '📈 Pretend stocks', result: '+$48.10', plain: '4 pretend portfolios, 3 days in. Too early to mean much.' },
      { name: '🪙 Tokens', result: '−$1.05', plain: '2 strategies, just started.' },
    ],
    leading: ['Nothing has enough settled tries to call a leader. It takes 10 or more.', 'Pretend stocks: the sample picks are ahead by 0.3%.'],
    products: [
      { title: '🧱 Sample tile pack', grade: 'B+', price: '$4.99', call: ['ok', 'Ship'], note: '120 made-up tiles: slopes, water, a waterfall.', media: 'done/sample-story-2.jpg', tracks: [] },
      { title: '🎛️ Sample shader kit', grade: 'B', price: '$6.99', call: ['wait', 'Ship after you try it 5 min'], note: '8 pretend shaders.', media: 'done/sample-pr.mp4', tracks: [] },
      { title: '🎵 Sample loops', grade: '', price: '$9', call: ['hold', 'On hold until you listen'], note: '2 loops made in code. The music grade is yours.', media: 'done/sample-story-5.jpg', tracks: [['Sneak', 'done/sample-loop.mp3'], ['Town', 'done/sample-loop.mp3']] },
      { title: '👕 Sample tee', grade: 'B-', price: '$28', call: ['hold', 'On hold: your call on the wordmark'], note: 'The drawing is good. The words under it are the weak part.', media: '', tracks: [] },
      { title: '🖼️ Sample prints', grade: 'B+', price: '$5 each', call: ['ok', 'Ship'], note: '8 made-up posters.', media: 'done/sample-story-4.jpg', tracks: [] },
      { title: '💜 Sample starter', grade: 'B', price: 'free', call: ['ok', 'Ship'], note: 'A free starter, made up.', media: 'done/sample-story-1.jpg', tracks: [] },
      { title: '🌈 Sample wallpapers', grade: 'B-', price: 'free', call: ['hold', 'On hold as paid'], note: 'Better as a free follow magnet.', media: 'done/sample-story-6.jpg', tracks: [] },
    ],
    ventures: [
      { title: '🏝️ A sample island', next: 'Join the pretend creator program, 15 min.', who: 'you' },
      { title: '🎬 Sample reels', next: 'Build one test reel, 30 to 45 seconds. Nothing gets posted.', who: 'agent' },
      { title: '🔗 Sample links page', next: 'Apply to two made-up programs.', who: 'you' },
      { title: '🧩 Sample store models', next: 'List 5 candidate parts.', who: 'agent' },
      { title: '📦 Sample shipping', next: 'Verdict: skip it. Say okay or push back.', who: 'you' },
    ],
  },
  lessons: [
    { title: 'Creative work gets the big models', line: 'Anything people watch or buy gets the careful pass before it ships. (A made-up lesson.)', lives: 'RULES.md › Lean usage' },
    { title: 'The second post of the day needs the stronger hook', line: 'The late slot only works with the best idea, not the leftover.', lives: 'Notes/Sample/Audience.md' },
    { title: 'An edge means beating the price', line: 'A try is only good if the real chance is higher than what it costs.', lives: 'Notes/Sample/Scoreboard.md' },
    { title: 'Perks get watched now', line: 'Each one with what it’s worth and when it ends.', lives: 'Notes/Sample/Perks.md' },
    { title: 'The penguin faces you', line: 'The icon rests on the normal face now.', lives: 'Assets/sample.gif' },
    { title: 'Handing over needs a chat you open', line: 'A made-up lesson about hand-overs.', lives: 'Notes/Sample now.md' },
  ],
  taps: [
    { title: '🐾 Pixel Pets batch 2: OK these 5?', line: 'Five pets to fill next week. One tap says make them.', minutes: '1 min', where: 'phone', due: 'by Sat noon', link: ['Answer in the Hub', 'https://muselabs.app/feed/'] },
    { title: '🎮 Merge Tiny Game #7', line: 'Your comments are fixed. Watch the clip, then Merge.', minutes: '2 min', where: 'anywhere', due: '', link: ['Open #7', 'https://example.com/'] },
    { title: '🚀 Send Sample App to review', line: 'Everything to paste is in the kit.', minutes: '20 min', where: 'mac', due: 'by Tue', link: ['Review kit', 'https://example.com/'] },
  ],
  tapsMore: { line: 'About 12 more no-rush steps are parked in the Hub. None of them block anything.', link: ['Open the Hub', 'https://muselabs.app/feed/'] },
});

// A made-up Projects board, read by the real parser (feed-api/projects.js).
const day = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
const BOARD = () => `Updated: ${day(0)} 08:25 ET · Claude (sample)
## 🙋 Waiting on Moo
### 🔥 Now
1. **Sample App** · **Try the new build on your phone** · It's in TestFlight, about 2 minutes. · [Build](https://example.com/)
2. **Tiny Game** · **Pick a name** · Three made-up ideas wait for your pick.
### 🧊 Can wait
3. **Pixel Pets** · **Save a key** · Whenever you like.
## 🏗️ Projects
### 🔨 Building now
#### Sample App · a made-up app
- **Status:** Live: **1.4** since Monday · ads running
- **Last:** ${day(0)} · 9:12am: a new widget [#42](https://example.com/)
- **In flight:** [#43](https://example.com/) a faster search
- **Needs you:** Try the new build on your phone (2 min).
- **Next:** more people coming back each week
- **Links:** [Chat](https://example.com/) · [Repo](https://example.com/)
#### Tiny Game · a pretend puzzle game
- **Status:** Level 3 of 10 built
- **Last:** ${day(2)} · the level select screen
- **Needs you:** Pick a name.
- **Next:** levels 4 and 5
#### Pixel Pets · a sample idle game
- **Status:** first sketch only
- **Last:** ${day(12)} · sprites drawn
- **Next:** the feeding loop
### ✅ Live, runs itself
#### Daily Digest · made-up morning summary
- **Status:** runs every morning at 7
- **Last:** ${day(1)} · a calmer layout
- **Links:** [Site](https://example.com/)
### 💤 Parked
#### Old Experiment
- **Status:** paused
- **Last:** ${day(40)} · parked
`;

const feed = () => ({
  v: 1, updated: min(95), by: 'Muse OS',
  matters: 'Nothing needs you right now. The new Stream tab is filling up, and the Fresh feed button asks Muse OS for new picks.',
  shelf: [{ title: 'A Long Adventure Game', type: 'game', progress: 12, total: 40, id: 'demo1' }, { title: 'A Cozy Anime', type: 'anime', progress: 5, total: 12, id: 'demo2' }],
  soon: [{ title: 'Dinner with friends', start: iso(Date.now() + 3 * 3600e3) }, { title: 'Game night', start: iso(Date.now() + 27 * 3600e3) }],
  items: [
    { id: 'social:demo-th-1', source: 'social', kind: 'social-ok', tag: 'Social · Threads', title: 'OK: a short thread for tonight at 6:30pm', detail: 'a made-up post: your shelf, your year, one app. Waiting on your OK.', time: min(20), hot: true, url: 'https://example.com/social-hub', linkText: 'Open Social Hub ↗', pictures: ['pictures/sample-social.jpg'], actions: [{ label: 'OK', text: 'OK post demo-th-1' }, { label: 'Done', text: 'Done post demo-th-1' }] },
    { id: 'a1', source: 'agents', kind: 'agent-needs', tag: 'Your agents', title: 'A draft PR is ready for your look', detail: 'Pictures on the PR; merge when you like it.', time: min(40), hot: true },
    { id: 'm1', source: 'muse', kind: 'new-user', tag: 'Muse Shelf', title: 'Someone new joined Muse Shelf', detail: 'That makes 7 people.', time: min(70) },
    { id: 'w1', source: 'world', kind: 'world-games', tag: 'World · games', title: 'A big indie game gets a surprise update', detail: 'Free for everyone who owns it.', time: min(120), url: 'https://example.com/indie-update' },
    { id: 's1', source: 'shelf', kind: 'shelf-done', tag: 'Your shelf', title: 'You finished A Short Mystery Show', detail: 'Rated it 4 stars.', time: min(180) },
    { id: 'c1', source: 'mail', kind: 'mail-dev', tag: 'Mail', title: 'Your build finished processing', detail: 'From the app store.', time: min(200) },
    { id: 'a2', source: 'agents', kind: 'agent', tag: 'Your agents', title: 'The morning check ran', detail: 'Nothing new today.', time: min(260) },
  ],
});
const replies = [
  { id: '20261129-180000-aaaaaa', at: min(300), item: 'feed', about: 'Say something (the box at the top of Muse Feed)', text: 'Can the feed feel more live?', state: 'done', note: 'Yes! It checks every time you come back now, and the Stream tab flows.', answeredAt: min(290), pictures: [], notePictures: [] },
  { id: '20261129-181500-bbbbbb', at: min(150), item: 'w1', about: '[World · games] A big indie game gets a surprise update', text: 'more like this', state: 'done', note: 'Got it: more indie game news.', answeredAt: min(148), pictures: [], notePictures: [] },
];
const saved = [];
const sha = (c) => c.repeat(40);
// A sample PR's own pictures (the ones in its description), where they are drawings of the thing and not a color wash.
const PR_PICS = { 'tiny-game#7': ['sample-ask-level-1.jpg', 'sample-ask-level-2.jpg'] };
const prs = [
  { repo: 'muselabs', number: 19, title: 'Muse Feed: a PRs panel, Merge with a passkey, and a Stream with the newest on top', url: 'https://github.com/', draft: false, ci: 'passing', mergeable: 'yes', sha: sha('a'), methods: ['squash'], updated: min(5), media: ['video', 'image', 'image', 'image'] },
  { repo: 'sample-app', number: 42, title: 'A made-up fix for a made-up bug', url: 'https://github.com/', draft: true, ci: 'running', mergeable: 'checking', sha: sha('b'), methods: ['squash', 'merge'], updated: min(30), media: ['image', 'image'] },
  { repo: 'tiny-game', number: 7, title: 'A pretend level select screen', url: 'https://github.com/', draft: false, ci: 'passing', mergeable: 'yes', sha: sha('c'), methods: ['merge'], updated: min(120), media: ['image', 'image'] },
  { repo: 'pond-radio', number: 3, title: 'A pretend fix that GitHub turns down (to see a merge that didn’t land)', url: 'https://github.com/', draft: false, ci: 'running', mergeable: 'yes', sha: sha('d'), methods: ['squash'], updated: min(200), refuse: true },
  { repo: 'sample-site', number: 12, title: 'A made-up page tweak below the others', url: 'https://github.com/', draft: false, ci: 'passing', mergeable: 'yes', sha: sha('e'), methods: ['squash'], updated: min(240) },
];
// Like GitHub, a merged PR still shows as open for a little while (the page keeps it out of the list anyway).
const lingering = new Map();
const TOPICS = { games: 'Games', anime: 'Anime', movies: 'Movies & TV', boston: 'Boston', dev: 'Apple & indie dev', ai: 'AI', music: 'Music making' };
const SITES = { games: [['polygon', 'Polygon'], ['itch', 'itch.io'], ['godot', 'Godot']], anime: [['ann', 'Anime News Network'], ['crunchyroll', 'Crunchyroll']], movies: [['slashfilm', '/Film'], ['deadline', 'Deadline']], boston: [['universalhub', 'Universal Hub'], ['wcvb', 'WCVB']], dev: [['9to5mac', '9to5Mac'], ['hn', 'Hacker News']], ai: [['simonw', 'Simon Willison'], ['decoder', 'The Decoder']], music: [['bpb', 'Bedroom Producers Blog'], ['gearnews', 'Gearnews']] };
const HEADLINES = {
  games: ['A tiny farming game hits a million players', 'Godot gets a new release candidate', 'A cozy puzzle game is free this week', 'Speedrunners find a new shortcut in an old classic', 'A pixel-art platformer gets a sequel', 'Five small games to play this weekend'],
  anime: ['A beloved series announces its final season', 'A new trailer drops for a spring anime', 'An anime film breaks a box office record', 'A classic gets a 4K restoration'],
  movies: ['A sci-fi sequel sets its release date', 'The best new shows to stream this week', 'A director talks about their next film', 'A surprise hit tops the box office'],
  boston: ['A new noodle spot opens downtown', 'Weekend events around the city', 'Heavy rain expected Monday', 'A new mural goes up near the Common'],
  dev: ['A new beta for the next phone software is out', 'A tiny tool makes app screenshots easy', 'How one indie developer shipped in a weekend', 'A popular framework gets faster builds'],
  ai: ['A new open model tops the leaderboards', 'How people use AI to write code faster', 'A lab shares new research on reasoning', 'Notes on a new coding agent'],
  music: ['A free synth plugin you can grab today', 'A drum machine gets a big update', 'Mixing tips for a punchier low end', 'A classic sampler returns'],
};
const story = (topic, n, ageMin) => {
  const [src, name] = SITES[topic][n % SITES[topic].length];
  const title = HEADLINES[topic][n % HEADLINES[topic].length];
  // Two in three have a picture (made-up gradients in scripts/preview/), so every look shows up.
  return { id: `s${topic.slice(0, 3)}${n.toString(36)}`, src, name, topic, title, summary: n % 5 === 3 ? '' : `A made-up summary for "${title}", for trying the page.`, url: `https://example.com/${topic}/${n}`, time: Date.now() - ageMin * 60e3, ...(n % 3 !== 2 ? { image: `sample-story-${(n % 6) + 1}.jpg` } : {}) };
};
const stories = Object.fromEntries(Object.keys(TOPICS).map((t, ti) => [t, HEADLINES[t].map((_, i) => story(t, i, 20 + i * 47 + ti * 13))]));
// The gist's little box (made up): a release time (in Eastern on the page), a game name, and one story whose feed
// gave no words, so opening it asks the story route below for its page's line.
stories.games[0].when = { at: Date.now() + 2 * 864e5 + 3 * 3600e3, time: true };
stories.games[0].games = ['A Pretend Sequel'];
stories.games[1].games = ['Made-Up Quest'];
stories.games[3].summary = '';
// A new story every 15 seconds, round the topics, so the Stream visibly flows.
let born = 0;
setInterval(() => {
  const keys = Object.keys(TOPICS); const t = keys[born % keys.length];
  const s = story(t, 100 + born, 0); s.title = `Just in: ${HEADLINES[t][born % HEADLINES[t].length].toLowerCase()}`;
  stories[t].unshift(s); born += 1;
}, 15000).unref();


// 📣 Social: made-up posts for made-up pages (never real posts), with the sample pictures and the sample video.
const dayOff = (n) => { const d = new Date(Date.now() + n * 864e5); return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d); };
// Fictional session totals for phone previews.
function sampleSessions() {
  const day = new Date(START).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const monday = new Date(day + 'T12:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const usage = (n, share) => ({ read: n * 9, written: n, trackingRead: Math.round(n * 9 * share), trackingWritten: Math.round(n * share) });
  const items = ['tiny-game', 'sample-studio', 'garden', 'tiny-game', 'garden', 'sample-studio'].map((project, i) => {
    const age = [2, 8, 42, 93, 1650, 2910][i];
    const share = [.2, .08, .04, .25, .12, .1][i];
    return { id: (i % 2 ? 'codex-' : 'claude-') + (100000000000 + i * 7183123), project, last: min(age),
      state: i < 2 ? 'working' : i < 4 ? 'idle' : 'quiet',
      today: usage(i < 4 ? [8430, 2910, 1280, 430][i] : 0, share), week: usage([84000, 42000, 20000, 11000, 9000, 4000][i], share) };
  });
  return { day, weekStart: monday.toISOString().slice(0, 10), items };
}

// Fictional accounts only, including a shared setup step and a stopped job.
const accounts = () => {
  const page = (id, emoji, name, group, rank, states) => ({
    id, emoji, name, group, rank,
    platforms: ['instagram', 'facebook', 'youtube', 'tiktok'].map((platform, i) => ({
      platform, light: states[i], ...{
        error: { alert: 'Upload timed out', line: 'The clip is saved.', next: 'Retry the upload', who: 'agent', step: 'sample~retry' },
        waiting: platform === 'youtube' ? { who: 'agent', line: 'Trailer queued', next: 'Add subtitles' }
          : { who: 'moo', line: 'Ready to connect', next: platform === 'tiktok' ? 'Choose a username' : 'Link the new pages', step: 'sample~setup' },
        running: { line: 'Preparing the next clip' }, live: { line: 'Posting every Friday' }, later: { line: 'No plans yet' },
      }[states[i]],
    })),
  });
  return {
    at: min(3),
    pages: [
      page('moss', '🌿', 'Moss Club', 'Nature', 2, ['waiting', 'waiting', 'running', 'later']),
      page('trail', '🥾', 'Trail Notes', 'Nature', 1, ['live', 'waiting', 'waiting', 'waiting']),
      page('dawn', '🌅', 'Dawn Patrol', 'Outdoors', 3, ['error', 'live', 'running', 'later']),
      page('wave', '🌊', 'Wave Watch', 'Outdoors', 4, ['running', 'live', 'live', 'later']),
      page('moon', '🌙', 'Lunar Loop', 'Studio', 5, ['live', 'live', 'later', 'live']),
      page('paint', '🎨', 'Ink Garden', 'Studio', 6, ['later', 'later', 'later', 'later']),
    ],
    running: [
      { id: 'daily', emoji: '📮', name: 'Daily posts', light: 'live', line: 'Checked an hour ago' },
      { id: 'night', emoji: '🌙', name: 'Overnight clips', light: 'running', line: 'Two clips left' },
    ],
  };
};
const social = () => ({
  at: min(6), by: 'social_sync', source: 'https://example.com/social-hub',
  posts: [
    { id: 'demo-reel-1', platform: 'instagram', format: 'reel', status: 'needs_ok', title: 'No.001 A pixel critter: how does it glow?', caption: 'A made-up reel caption for trying the page.\n\nIt explains a made-up creature in three made-up facts.', tags: '#pixelart #sample #8bit', account: '@sample.pixels', avatar: '🐉', by: 'Buffer', project: 'pixels', projectName: 'Sample Pixels', date: dayOff(1), time: '9:00pm', length: '0:24', poster: 'social/media/sample-story-2.jpg', video: 'social/media/sample-pr.mp4', group: 'g1', groupTitle: 'No.001 A pixel critter', alt: 'A made-up pixel critter glowing in a cave.', notes: ['Checked: every fact is made up for this preview.'], tiktok: { caption: 'how does a pixel critter glow?', tags: '#pixelart #sample' }, shorts: { title: 'How does a pixel critter glow?', description: 'A sample Short.', tags: 'pixel, sample', playlist: 'Samples' } },
    { id: 'demo-reel-1-tt', platform: 'tiktok', format: 'reel', status: 'needs_ok', title: 'No.001 A pixel critter (TikTok)', caption: 'how does a pixel critter glow? #pixelart', account: '@sample.pixels', avatar: '🐉', by: 'Buffer', project: 'pixels', projectName: 'Sample Pixels', date: dayOff(1), time: '9:05pm', poster: 'social/media/sample-story-2.jpg', video: 'social/media/sample-pr.mp4', group: 'g1', groupTitle: 'No.001 A pixel critter' },
    ...[0, 1, 2, 3, 4].map((i) => ({ id: `demo-week-${i}`, platform: i % 2 ? 'threads' : 'instagram', format: i % 2 ? 'text' : 'carousel', status: 'needs_ok', title: `Week post ${i + 1}: a made-up idea`, caption: i % 2 ? 'a short made-up thread for trying the page. one app for your whole shelf, a made-up line.' : 'A made-up carousel caption.', topic: i % 2 ? 'Sample Topic' : '', tags: i % 2 ? '' : '#sample #shelf', account: '@sample.studio', avatar: '📚', by: 'Buffer', project: 'shelf', projectName: 'Sample Shelf', date: dayOff(i + 1), time: '12:30pm', batch: 'week-demo', batchTitle: 'Your week of sample posts', order: i, slides: i % 2 ? [] : ['social/media/sample-story-1.jpg', 'social/media/sample-story-3.jpg', 'social/media/sample-story-4.jpg'], alt: i % 2 ? '' : ['Slide one, made up.', 'Slide two, made up.', 'Slide three, made up.'] })),
    { id: 'demo-reddit', platform: 'reddit', format: 'reddit', status: 'needs_ok', title: 'A made-up Reddit post', redditTitle: 'I made a tiny sample app (made up for a preview)', redditBody: 'Hi all! This is **made up**.\n\n- one list\n- no account\n\nThanks for reading.', sub: 'sampleapps', flair: 'Showcase', account: 'Your Reddit account', by: 'Jason', project: 'shelf', projectName: 'Sample Shelf', date: dayOff(2), time: '10:00am' },
    { id: 'demo-posted', platform: 'instagram', format: 'carousel', status: 'posted', title: 'A posted sample carousel', caption: 'Already up (made up).', account: '@sample.studio', avatar: '📚', by: 'Buffer', project: 'shelf', projectName: 'Sample Shelf', date: dayOff(-2), time: '12:30pm', postedAt: iso(Date.now() - 2 * 864e5), postedUrl: 'https://example.com/p/1', results: '1.2k views · 80 likes (made up)', slides: ['social/media/sample-story-5.jpg', 'social/media/sample-story-6.jpg'] },
    { id: 'demo-sched', platform: 'instagram', format: 'reel', status: 'scheduled', title: 'A scheduled sample reel', caption: 'Goes out by itself (made up).', account: '@sample.pixels', avatar: '🐉', by: 'Buffer', project: 'pixels', projectName: 'Sample Pixels', date: dayOff(0), time: '9:00pm', poster: 'social/media/sample-story-6.jpg', video: 'social/media/sample-pr.mp4', okAt: min(600), note: 'Checked and scheduled (made up).' },
  ],
  replies: [
    { id: 'demo-r1', post: 'demo-posted', platform: 'instagram', account: '@sample.studio', from: 'sample_friend', comment: 'this looks so nice (a made-up comment)', draft: 'thank you!! more soon 🐧', url: 'https://example.com/c/1', at: min(90), state: 'new', project: 'shelf' },
    { id: 'demo-r2', post: 'demo-posted', platform: 'instagram', from: 'another_sample', comment: 'what app is this? (made up)', draft: 'it’s a sample app, free on the store', url: 'https://example.com/c/2', at: min(400), state: 'replied', reply: 'it’s a sample app!', repliedAt: min(300), project: 'shelf' },
  ],
  sent: [{ id: 'demo-s1', at: min(800), kind: 'changes', post: 'demo-sched', state: 'done', text: 'can the title be shorter? (made up)', note: 'Done: shorter title (a made-up answer).', doneAt: min(780) }],
  live: { state: 'idle', what: '' },
});

// ---------- 🧵 Queue: a made-up queue that moves by itself ----------
// Pretend job files and pretend runner commits, read by the real route's own code (liveQueue, learn, queueOf), so the
// view is drawn from exactly what the live site would send. Every job, name and result here is invented.
let queueNow = '';
const queueMode = (referer) => { const m = /[?&]queue=(\w+)/.exec(referer || ''); return m ? m[1] : queueNow; };
const QUEUE_POOL = [ // title, computer, priority, project
  ['Review the open pull requests', 'bot', 75, 'sample-app'], ['Render the trailer', 'mac', 40, 'tiny-game'], ['Check the nightly build', 'muse-pro', 60, 'tiny-game'],
  ['Run the tests on Windows', 'bot', 55, 'sample-app'], ['Tidy the sample notes', 'any', 5, ''], ['Paint six icons', 'bot', 20, 'sample-app'],
  ['Export the made-up report', 'muse-pro', 30, ''], ['Rehearse the merge', 'bot', 45, 'tiny-game'], ['Sort the pretend screenshots', 'any', 0, ''],
  ['Write the release notes', 'bot', 35, 'sample-app'], ['Record a sample clip', 'muse-pro', 50, 'tiny-game'], ['Count the pixels', 'bot', 25, ''],
  ['Try the build on a clean copy', 'bot', 65, 'tiny-game'], ['Resize the store pictures', 'mac', 30, 'sample-app'], ['Read the pretend crash log', 'muse-pro', 70, 'sample-app'],
  ['Check every link on the sample site', 'bot', 15, ''], ['Back up the made-up saves', 'any', 10, ''], ['Trim the sample video', 'muse-pro', 10, 'tiny-game'],
  ['Compare two pretend builds', 'muse-pro', 20, 'tiny-game'], ['Refresh the sample data', 'bot', 85, ''], ['Spell-check the store page', 'any', 0, 'sample-app'],
  ['Pack the demo levels', 'bot', 50, 'tiny-game'], ['Draw a placeholder icon', 'any', 0, ''], ['Measure the load time', 'muse-pro', 40, 'sample-app'],
];
const QUEUE_LANES = { mac: 1, 'muse-pro': 2, bot: 3 };
const QUEUE_SAID = ['All checks passed; **nothing** needed a second look.', 'Done: 6 files changed, the made-up tests are green.', '- Found two small things and fixed both.', 'Finished, with a short note in the sample log.'];
const queueSims = new Map(); // mode → its pretend vault
function queueSim(mode) {
  if (queueSims.has(mode)) return queueSims.get(mode);
  const now = Date.now();
  const sim = { mode, files: new Map(), commits: [], queued: new Map(), ends: new Map(), n: 0, at: now, snapAt: now - 12 * 60e3, known: { heads: new Map(), done: new Map() } };
  const head = (o) => `---\n${Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\nA made-up job for the preview.\n`;
  sim.add = (folder, at, extra = {}) => {
    const [title, machine, priority, project] = QUEUE_POOL[sim.n % QUEUE_POOL.length]; sim.n += 1;
    const id = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${sim.n}`;
    sim.files.set(`Jobs/${folder}${id}.md`, head({ title: `"${title}"`, machine, priority: priority || '', project, by: 'A made-up chat', ...extra }));
    sim.queued.set(id, at);
    return { id, machine };
  };
  sim.say = (at, line) => sim.commits.push({ committedDate: new Date(at).toISOString(), messageHeadline: line });
  sim.finish = (path, at, ok = true) => {
    const [, machine, id] = /^Jobs\/running\/(mac|muse-pro|bot)--(.+)\.md$/.exec(path);
    const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short', timeStyle: 'short' }).format(new Date(at));
    sim.files.set(`Jobs/done/${id}.md`, `${sim.files.get(path)}\n## Result · ${machine} · ${stamp} · ${ok ? '✅ done' : '⚠️ failed (exit 1)'}\n\n${ok ? QUEUE_SAID[sim.n % QUEUE_SAID.length] : 'Stopped: the made-up build did not start.'}\n`);
    sim.files.delete(path); sim.ends.delete(path);
    sim.say(at, `runner: ${machine} finished ${id} (${ok ? 'ok' : 'failed'})`);
  };
  sim.take = (id, machine, at, length) => {
    const path = `Jobs/running/${machine}--${id}.md`;
    sim.files.set(path, sim.files.get(`Jobs/${id}.md`)); sim.files.delete(`Jobs/${id}.md`);
    sim.ends.set(path, at + length); sim.say(at, `runner: ${machine} took ${id}`);
    return path;
  };
  // A little history: eleven finished jobs over the last two hours, one of them failed.
  for (let i = 11; i >= 1; i -= 1) { const j = sim.add('', now - i * 11 * 60e3 - 9 * 60e3); const m = j.machine === 'any' ? 'bot' : j.machine; sim.finish(sim.take(j.id, m, now - i * 11 * 60e3 - 6 * 60e3, 0), now - i * 11 * 60e3, i !== 4); }
  for (let i = 0; i < 9; i += 1) sim.add('', now - (40 - i * 4) * 60e3);
  sim.files.set('Jobs/later-this-week.md', head({ title: '"Start the weekly export"', machine: 'muse-pro', priority: 90, not_before: new Date(now + 26 * 3600e3).toISOString() }));
  sim.files.set('Jobs/onyx-sample-sweep.md', head({ title: '"Sweep the sample outbox"', machine: 'onyx-vm' }));
  sim.files.set('Jobs/a-job-for-nobody.md', head({ title: '"Try the pretend model"', machine: 'bot', agent: 'bench' }));
  for (const [i, t] of ['Archive last month’s sample clips', 'Redo the pretend thumbnails', 'Clean the made-up cache', 'Draft a sample changelog'].entries()) sim.files.set(`Jobs/later/backlog-${i + 1}.md`, head({ title: `"${t}"`, machine: i % 2 ? 'any' : 'muse-pro' }));
  sim.files.set('Jobs/later/held-sample.md', head({ title: '"A parked job that is on hold"', machine: 'mac', hold: 'waiting for a go' }));
  if (mode === 'stuck') {
    sim.files.set('Jobs/running/bot--a-claim-from-long-ago.md', head({ title: '"A job whose computer restarted"', machine: 'bot' })); sim.say(now - 82 * 60e3, 'runner: bot took a-claim-from-long-ago');
    sim.files.set('Jobs/running/muse-pro--swept-in-by-a-sync.md', head({ title: '"A file a sync moved here"', machine: 'muse-pro', interrupted: 1 }));
    sim.files.set('Jobs/running/odd-one.md', head({ title: '"A file with no computer in its name"' }));
    sim.files.set('Jobs/a-job-the-mac-left.md', head({ title: '"A job the Mac has not picked up"', machine: 'mac', priority: 95 })); sim.queued.set('a-job-the-mac-left', now - 3 * 3600e3);
  }
  queueSims.set(mode, sim);
  return sim;
}
// Move the pretend queue on to `now`: jobs end, free computers take the next one in the runners' own order, new ones are filed.
function queueStep(sim, now) {
  const rank = (text) => -(Number((/^priority: (\d+)/m.exec(text) || [])[1]) || 0);
  for (let t = Math.max(sim.at, now - 600e3); t <= now; t += 5000) {
    for (const [path, end] of [...sim.ends]) if (end <= t) sim.finish(path, end, sim.n % 9 !== 0);
    if (sim.mode === 'quiet') continue;
    for (const m of Object.keys(QUEUE_LANES)) {
      if (sim.mode === 'stuck' && m === 'mac') continue; // the Mac stopped taking jobs
      const busy = [...sim.ends.keys()].filter((p) => p.startsWith(`Jobs/running/${m}--`)).length;
      if (busy >= QUEUE_LANES[m]) continue;
      const mine = [...sim.files].filter(([p, text]) => /^Jobs\/[^/]+\.md$/.test(p) && new RegExp(`^machine: (${m}|any)$`, 'm').test(text) && !/^(not_before|agent): /m.test(text))
        .sort((a, b) => rank(a[1]) - rank(b[1]) || (a[0] < b[0] ? -1 : 1));
      if (mine.length) { sim.k = (sim.k || 0) + 1; sim.take(mine[0][0].slice(5, -3), m, t, 45e3 + ((sim.k * 23) % 50) * 1000); } // 45 to 95 seconds each, never two ending together
    }
    while ([...sim.files.keys()].filter((p) => /^Jobs\/[^/]+\.md$/.test(p)).length < 9) sim.add('', t);
  }
  sim.at = now + 1;
}
const oidOf = (text) => createHash('sha1').update(text).digest('hex');
function sampleQueue(mode) {
  const sim = queueSim(mode); const now = Date.now();
  queueStep(sim, now);
  const entries = (dir, more) => [...sim.files].filter(([p]) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).map(([p, text]) => ({ name: p.slice(dir.length + 1), type: 'blob', ...more(text) }));
  const repo = {
    root: { oid: oidOf([...sim.files.keys()].join()), entries: entries('Jobs', (text) => ({ object: { text } })) },
    running: { entries: entries('Jobs/running', (text) => ({ object: { text } })) },
    later: { entries: entries('Jobs/later', (text) => ({ oid: oidOf(text) })) },
    tip: { history: { nodes: sim.commits.slice().sort((a, b) => (a.committedDate < b.committedDate ? 1 : -1)).slice(0, 100) } },
  };
  // The vault's snapshot, twelve minutes old: when each waiting job was queued, and which parked jobs are ready.
  const backlog = [...sim.files].filter(([p]) => /^Jobs\/later\/backlog-/.test(p)).map(([p, text]) => ({ id: p.slice(11, -3), title: /^title: "(.*)"$/m.exec(text)[1], machine: /^machine: (.+)$/m.exec(text)[1], lands: QUEUE_LANES[/^machine: (.+)$/m.exec(text)[1]] ? /^machine: (.+)$/m.exec(text)[1] : '', from: 'backlog', url: `https://github.com/example/sample-vault/blob/main/${p}` }));
  const snap = {
    v: 1, as_of: new Date(sim.snapAt).toISOString(), by: 'a made-up snapshot', jobs_tree: 'not-this-one',
    next: [...[...sim.queued].map(([id, at]) => ({ id, from: 'waiting', queued: new Date(at).toISOString() })), ...backlog],
    done: [], machines: Object.entries(QUEUE_LANES).map(([id, lanes]) => ({ id, lanes, seen: id === 'mac' && mode === 'stuck' ? new Date(now - 4 * 864e5).toISOString() : '', last_finished: '' })),
    parked: { total: 5, overflow: 0, ready: 4 },
  };
  const base = 'https://github.com/example/sample-vault/blob/main/Jobs/';
  const read = () => liveQueue(snap, repo, now, base, sim.known);
  let { doc, missing } = read();
  for (let round = 0; round < 2 && (missing.later.length || missing.done.length || missing.after.length); round += 1) { // the route's later reads, from the pretend files
    const files = {};
    missing.later.forEach((oid, i) => { const hit = [...sim.files].find(([p, text]) => p.startsWith('Jobs/later/') && oidOf(text) === oid); files[`l${i}`] = hit ? { text: hit[1] } : null; });
    missing.done.forEach((id, i) => { files[`d${i}`] = sim.files.has(`Jobs/done/${id}.md`) ? { text: sim.files.get(`Jobs/done/${id}.md`) } : null; });
    missing.after.forEach((n, i) => { files[`a${i}`] = sim.files.has(`Jobs/done/${n}.md`) ? { oid: 'x' } : null; });
    learn(sim.known, missing, files, doc, repo.root.oid);
    ({ doc, missing } = read());
  }
  return queueOf(doc);
}

// ---------- the stand-in API ----------
function json(res, status, body, extra = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra });
  res.end(body == null ? '' : JSON.stringify(body));
}
async function bodyOf(req) { let s = ''; for await (const c of req) s += c; try { return JSON.parse(s || '{}'); } catch { return {}; } }
const tag = (v) => `W/"${Buffer.from(JSON.stringify(v)).toString('base64').slice(-24)}"`;

async function api(req, res, path, url) {
  const empty = /empty=1/.test(req.headers.referer || '');
  if (req.method === 'GET' && path === 'me') return json(res, 200, { login: 'you' });
  if (req.method === 'GET' && path === 'feed') {
    await new Promise((done) => { setTimeout(done, 700); }); // about as long as the real one takes to ask GitHub
    for (const r of replies) if (r.state !== 'done' && r.dueAt && Date.now() >= r.dueAt) Object.assign(r, { state: 'done', note: r.item === 'refresh' ? 'Your fresh feed is in: 4 old cards pruned, 6 new ones. (A made-up answer.)' : 'Yes: it checks every time you come back now. (A made-up answer, so the inbox badge has something to show.)', answeredAt: iso(Date.now()) });
    const out = { user: { login: 'you' }, feed: empty ? null : feed(), prefs: { weights: {} }, replies: replies.map(({ dueAt, ...r }) => r).sort((a, b) => b.at.localeCompare(a.at)), saved, stream: { interests: ['Godot', 'synth', 'Boston'] }, projects: empty ? null : parseBoard(BOARD()), done: empty ? null : DONE(), home: empty ? null : HOME(), ...(empty ? {} : HUB(hubMode(req.headers.referer))) };
    const etag = tag([out.replies, out.saved, out.feed && out.feed.items.length, out.working, hubMode(req.headers.referer)]);
    if (req.headers['if-none-match'] === etag) return json(res, 304, null, { etag });
    return json(res, 200, out, { etag });
  }
  if (req.method === 'GET' && path === 'stream') {
    const t = url.searchParams.get('t');
    if (!Object.hasOwn(TOPICS, t)) return json(res, 400, { error: 'bad_topic' });
    const items = empty ? [] : stories[t].slice(0, 40);
    const etag = tag(items.map((s) => s.id));
    if (req.headers['if-none-match'] === etag) return json(res, 304, null, { etag });
    await new Promise((done) => { setTimeout(done, 150 + Math.random() * 500); }); // sites answer at their own pace
    return json(res, 200, { topic: t, label: TOPICS[t], at: Date.now(), items }, { etag });
  }
  if (req.method === 'GET' && path === 'story') {
    const st = Object.values(stories).flat().find((x) => x.id === url.searchParams.get('id'));
    if (!st) return json(res, 404, { error: 'not_in_stream' });
    await new Promise((done) => { setTimeout(done, 400); }); // the article's page takes a moment
    return json(res, 200, { id: st.id, ...(st.summary ? {} : { summary: 'A made-up line from the article’s own page. It eases in under the title.' }), ...(st.topic === 'games' && !st.games ? { games: ['Pretend Island'] } : {}) });
  }
  if (req.method === 'POST' && path === 'saved') {
    const b = await bodyOf(req);
    const i = saved.findIndex((s) => s.id === b.id);
    if (b.remove) { if (i >= 0) saved.splice(i, 1); return json(res, 200, { ok: true, saved }); }
    const s = Object.values(stories).flat().find((x) => x.id === b.id);
    if (!s) return json(res, 404, { error: 'not_in_stream' });
    if (i < 0) saved.unshift({ ...s, at: iso(Date.now()) });
    return json(res, 200, { ok: true, saved });
  }
  if (req.method === 'POST' && path === 'send') {
    const b = await bodyOf(req);
    const d = new Date();
    const r = { id: `${d.toISOString().slice(0, 10).replace(/-/g, '')}-${d.toISOString().slice(11, 19).replace(/:/g, '')}-${Math.random().toString(16).slice(2, 8)}`, at: d.toISOString(), item: String(b.item || 'feed'), about: String(b.about || ''), text: String(b.text || ''), state: 'sent', note: '', answeredAt: '', pictures: [], notePictures: [], dueAt: Date.now() + 12000 };
    replies.push(r);
    const { dueAt, ...pub } = r;
    return json(res, 200, { reply: { ...pub, pinged: true }, pinged: true });
  }
  // The PRs panel: made-up PRs in made-up repos. Ready and Merge work until you stop it (no passkey is checked here).
  if (req.method === 'GET' && path === 'prs') {
    await new Promise((done) => { setTimeout(done, 400); });
    const late = [...lingering].filter(([, t]) => t > Date.now() - 20e3).map(([p]) => p);
    const shown = empty ? [] : [...prs, ...late].map(({ refuse, ...p }) => p);
    // ?hub=many: 32 more are open than the list holds (GitHub hands over the 40 changed most recently), so the sheet says the real number
    return json(res, 200, { prs: shown, total: shown.length + (hubMode(req.headers.referer) === 'many' && shown.length ? 32 : 0), builds: empty ? [] : BUILDS, at: Date.now(), csrf: 'preview', passkeys: ['preview-passkey'], unlocked: 0, canAddPasskey: false });
  }
  if (req.method === 'POST' && path === 'passkey/challenge') return json(res, 200, { challenge: 'cHJldmlldy1jaGFsbGVuZ2U', rpId: 'localhost', user: { id: 'cHJldmlldw', name: 'you', displayName: 'You' }, allow: ['cHJldmlldy1wYXNza2V5'] });
  if (req.method === 'POST' && (path === 'pr/ready' || path === 'pr/merge')) {
    const b = await bodyOf(req);
    const i = prs.findIndex((p) => p.repo === b.repo && p.number === b.number);
    if (i < 0) return json(res, 409, { error: 'not_open' });
    if (path === 'pr/merge' && prs[i].refuse) return json(res, 405, { error: 'not_mergeable', detail: 'a required check is still running' });
    if (path === 'pr/ready') prs[i] = { ...prs[i], draft: false }; else { const [{ refuse, ...gone }] = prs.splice(i, 1); lingering.set(gone, Date.now()); }
    return json(res, 200, { ok: true, method: 'squash', logged: true });
  }
  // Sample pictures stand in for a story's picture and a PR's pictures; a tiny sample video for a PR's video.
  if (req.method === 'GET' && (path === 'thumb' || path === 'pr-media')) {
    let file = null;
    if (path === 'thumb') { const st = Object.values(stories).flat().find((x) => x.id === url.searchParams.get('id')); file = st && st.image; }
    else { const pr = prs.find((x) => x.repo === url.searchParams.get('repo') && x.number === Number(url.searchParams.get('n'))); const i = Number(url.searchParams.get('i')); const k = pr && pr.media && pr.media[i]; file = k === 'video' ? 'sample-pr.mp4' : k ? (PR_PICS[`${pr.repo}#${pr.number}`] || [])[i] || `sample-story-${(i % 6) + 1}.jpg` : null; }
    if (!file) return json(res, 404, { error: 'not_found' });
    await new Promise((done) => { setTimeout(done, 200 + Math.random() * 600); }); // pictures arrive at their own pace
    const data = await readFile(fileURLToPath(new URL(`./preview/${file}`, import.meta.url)));
    res.writeHead(200, { 'content-type': file.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', 'cache-control': 'no-cache', 'accept-ranges': 'none' });
    return res.end(data);
  }
  if (req.method === 'GET' && path === 'picture') {
    // Sample pictures only (scripts/preview/), never the vault's.
    const name = /^(?:pictures|done)\/(sample-[a-z0-9-]{1,40}\.(jpg|mp4|mp3))$/.exec(url.searchParams.get('path') || '');
    if (!name) return json(res, 404, { error: 'not_found' });
    await new Promise((done) => { setTimeout(done, 150 + Math.random() * 500); });
    try { const data = await readFile(fileURLToPath(new URL(`./preview/${name[1]}`, import.meta.url))); res.writeHead(200, { 'content-type': { mp4: 'video/mp4', mp3: 'audio/mpeg' }[name[2]] || 'image/jpeg', 'cache-control': 'no-cache' }); return res.end(data); } catch { return json(res, 404, { error: 'not_found' }); }
  }
  if (req.method === 'GET' && path === 'sessions') {
    const etag = tag(['sessions', START, empty]);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag }); return res.end(); }
    return json(res, 200, { sessions: empty ? null : sampleSessions() }, { etag });
  }
  if (req.method === 'GET' && path === 'accounts') {
    await new Promise((done) => { setTimeout(done, 400); });
    const etag = tag(['accounts', empty]);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag }); return res.end(); }
    return json(res, 200, { accounts: empty ? null : accounts() }, { etag });
  }
  if (req.method === 'GET' && path === 'social') {
    await new Promise((done) => { setTimeout(done, 400); });
    const out = { social: empty ? null : social() };
    return json(res, 200, out, { etag: tag(out.social && out.social.posts.length) });
  }
  if (req.method === 'GET' && path === 'media') {
    // Sample files only (scripts/preview/), never the vault's.
    const name = /^social\/media\/(sample-[a-z0-9-]{1,40}\.(jpg|mp4))$/.exec(url.searchParams.get('path') || '');
    if (!name) return json(res, 404, { error: 'not_found' });
    const data = await readFile(fileURLToPath(new URL(`./preview/${name[1]}`, import.meta.url)));
    res.writeHead(200, { 'content-type': name[2] === 'mp4' ? 'video/mp4' : 'image/jpeg', 'cache-control': 'no-cache' });
    return res.end(data);
  }
  // The Conductor and Poster lists, and Home at request time, made up and read by the real parsers (so the tabs have something to draw).
  if (req.method === 'GET' && (path === 'conductor' || path === 'poster' || path === 'home')) {
    await new Promise((done) => { setTimeout(done, 250); });
    const out = path === 'home' ? { home: empty ? null : { ...HOME(), updated: min(4) } } : path === 'conductor' ? { conductor: empty ? null : conductorOf(SAMPLE_CONDUCTOR()) } : { poster: empty ? null : posterOf(...SAMPLE_POSTER()) };
    const etag = tag([path, START, empty, Math.floor(Date.now() / 60e3)]);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag }); return res.end(); }
    return json(res, 200, out, { etag });
  }
  // The Queue: the made-up queue as it stands this second (it moves between checks), or one of its other states.
  if (req.method === 'GET' && path === 'queue') {
    await new Promise((done) => { setTimeout(done, 400); });
    const mode = queueMode(req.headers.referer);
    if (mode === 'down') return json(res, 502, { error: 'vault_down' });
    const out = { queue: empty || mode === 'none' ? null : sampleQueue(mode) };
    const etag = tag([createHash('sha1').update(JSON.stringify(out)).digest('hex')]);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag }); return res.end(); }
    return json(res, 200, out, { etag });
  }
  // 📻 Radio: made-up songs and asks that move by themselves (an ask is done about 8 seconds after it is sent; a
  // YouTube or Spotify link lands on Wanted instead). ?radio=old shows the note's old copy, ?radio=down a failed read.
  if (path === 'radio' || path.startsWith('radio/')) return radioPreview(req, res, path);
  if (req.method === 'POST' && path === 'prefs') return json(res, 200, { ok: true });
  if (req.method === 'POST' && path === 'auth/out') return json(res, 200, { ok: true });
  return json(res, 404, { error: 'not_found' });
}

// ---------- 📻 the Radio's made-up station ----------
const RADIO = {
  on: [['a1b2c3d4', 'Sample Sunrise', '2:10', 'mine'], ['b2c3d4e5', 'Pocket Synth', '1:52', 'mine'], ['c3d4e5f6', 'Tiny Band - Lemon Shop', '3:04', 'dropped'], ['d4e5f6a7', 'Cloud Bossa', '2:41', 'suno'],
    ['e5f6a7b8', 'Made Up Trio - Rainy Arcade', '4:12', 'dropped'], ['f6a7b8c9', 'Night Market Loop', '1:33', 'mine'], ['a7b8c9d0', 'Pretend Composer - Boss Theme 2', '2:58', 'other'], ['b8c9d0e1', 'Snow Tiles', '1:47', 'mine']]
    .map(([id, title, length, made]) => ({ id, title, length, made })),
  off: [['c9d0e1f2', 'Old Demo', '1:01', 'mine', 'mine'], ['d0e1f2a3', 'Somebody Else - Loud Song', '3:30', 'other', 'removed'], ['e1f2a3b4', 'Sample Artist - Benched Tune', '2:20', 'other', 'benched']]
    .map(([id, title, length, made, why]) => ({ id, title, length, made, why })),
  requests: [{ id: '20261230-201500-aa11bb', at: min(45), kind: 'add', state: 'wanted', link: 'https://youtu.be/sample', source: 'YouTube', title: 'Sample Artist - A Song From YouTube', note: 'YouTube links aren’t ripped. Add the mp3 and it goes on air.', updated: min(44) }],
};
if (process.env.RADIO_JSON) { // a real list (the radio PC's radio.json), read once; its songs pass the route's own allowlist
  const real = JSON.parse(readFileSync(process.env.RADIO_JSON, 'utf8'));
  RADIO.on = (Array.isArray(real.on_air) ? real.on_air : []).map(({ id, title, length, made }) => ({ id, title, length, made }));
  RADIO.off = (Array.isArray(real.off_air) ? real.off_air : []).map(({ id, title, length, made, why }) => ({ id, title, length, made, why }));
  RADIO.requests = [];
}
let radioNow = ''; // the page's ?radio= (busy, old, down), kept from its last load like ?queue=
const radioId = () => { const d = new Date(); return `${d.toISOString().slice(0, 10).replace(/-/g, '')}-${d.toISOString().slice(11, 19).replace(/:/g, '')}-${Math.random().toString(16).slice(2, 8)}`; };
function radioTick() {
  for (const q of RADIO.requests) {
    if (!['queued', 'working'].includes(q.state) || Date.now() - Date.parse(q.at) < 8000) continue;
    q.updated = iso(Date.now());
    if (q.kind === 'remove') { const i = RADIO.on.findIndex((s) => s.id === q.song); if (i >= 0) RADIO.off.unshift({ ...RADIO.on.splice(i, 1)[0], why: 'removed' }); Object.assign(q, { state: 'done', note: 'Off air. It’s on the bench: bring it back any time.' }); }
    else if (q.kind === 'restore') { const i = RADIO.off.findIndex((s) => s.id === q.song); if (i >= 0) { const { why, ...s } = RADIO.off.splice(i, 1)[0]; RADIO.on.push(s); } Object.assign(q, { state: 'done', note: 'Back on air from the next song change.' }); }
    else if (q.link && /youtu|spotify/.test(q.link)) Object.assign(q, { state: 'wanted', title: q.title || 'A song from that link', note: `${q.source} links aren’t ripped. Add the mp3 and it goes on air.` });
    else { RADIO.on.push({ id: Math.random().toString(16).slice(2, 10).padEnd(8, '0'), title: q.title || 'New song', length: '2:30', made: q.file && q.file.mine ? 'mine' : 'dropped' }); Object.assign(q, { state: 'done', note: 'On air from the next song change.' }); if (q.file && q.file.wants) { const w = RADIO.requests.find((x) => x.id === q.file.wants); if (w) Object.assign(w, { state: 'done', note: 'You added the mp3.' }); } }
  }
}
async function radioPreview(req, res, path) {
  const mode = radioNow;
  await new Promise((done) => { setTimeout(done, 300); });
  if (mode === 'down') return json(res, 502, { error: 'github' });
  radioTick();
  if (req.method === 'GET' && path === 'radio') {
    const extra = mode === 'busy' ? [{ id: radioId(), at: iso(Date.now()), kind: 'remove', state: 'queued', song: 'b8c9d0e1', title: 'Snow Tiles', note: '', updated: '' }, { id: '20261230-203000-cc22dd', at: min(3), kind: 'add', state: 'working', title: 'Tiny Band - New One', file: { size: 5e6, parts: 2, mine: false }, note: 'In the songs folder; on air from the next song change.', updated: min(1) }, { id: '20261230-202000-dd33ee', at: min(12), kind: 'add', state: 'failed', title: 'voice memo', file: { size: 9e5, parts: 1, mine: false }, note: 'muse-pro couldn’t read that file as music. Try another copy.', updated: min(11) }] : [];
    const out = { radio: { live: mode !== 'old', as_of: mode === 'old' ? iso(Date.now() - 7 * 864e5) : min(1), count: RADIO.on.length, ...(({ on, off }) => ({ on, off }))(fromSnapshot({ on_air: RADIO.on, off_air: RADIO.off })), requests: [...extra, ...RADIO.requests].sort((a, b) => b.id.localeCompare(a.id)), limits: { part: 4 * 1024 * 1024, file: 30 * 1024 * 1024 } } };
    const etag = tag([createHash('sha1').update(JSON.stringify(out)).digest('hex')]);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag }); return res.end(); }
    return json(res, 200, out, { etag });
  }
  const b = await bodyOf(req);
  if (path === 'radio/add') {
    if (b.link) { const q = { id: radioId(), at: iso(Date.now()), kind: 'add', state: 'queued', link: String(b.link).trim(), source: /youtu/.test(b.link) ? 'YouTube' : /spotify/.test(b.link) ? 'Spotify' : 'an mp3 link', title: '', note: '', updated: '' }; RADIO.requests.push(q); return json(res, 200, { request: q }); }
    if (b.file) { const q = { id: radioId(), at: iso(Date.now()), kind: 'add', state: 'uploading', title: String(b.file.name || 'song').replace(/\.mp3$/i, ''), file: { size: b.file.size, parts: b.file.parts, mine: b.file.mine === true, ...(b.file.wants ? { wants: b.file.wants } : {}) }, note: '', updated: '' }; RADIO.requests.push(q); return json(res, 200, { request: q }); }
    return json(res, 400, { error: 'empty' });
  }
  if (path === 'radio/part') { const q = RADIO.requests.find((x) => x.id === b.id); if (!q) return json(res, 404, { error: 'not_found' }); if (b.n >= q.file.parts) Object.assign(q, { state: 'queued', at: iso(Date.now()) }); return json(res, 200, { ok: true, n: b.n, ...(b.n >= q.file.parts ? { request: q } : {}) }); }
  if (path === 'radio/remove' || path === 'radio/restore') {
    const kind = path.slice(6); const song = (kind === 'remove' ? RADIO.on : RADIO.off).find((s) => s.id === b.song);
    if (!song) return json(res, 404, { error: kind === 'remove' ? 'not_on_air' : 'not_off_air' });
    const q = { id: radioId(), at: iso(Date.now()), kind, state: 'queued', song: song.id, title: song.title, note: '', updated: '' }; RADIO.requests.push(q); return json(res, 200, { request: q });
  }
  return json(res, 404, { error: 'not_found' });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/feed/api/')) return api(req, res, url.pathname.slice('/feed/api/'.length).replace(/\/+$/, ''), url);
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith('/')) path += 'index.html';
  if (/^\/feed\/(index\.html)?$/.test(url.pathname) && url.searchParams.has('queue')) queueNow = /^\w+$/.test(url.searchParams.get('queue')) && url.searchParams.get('queue') !== 'main' ? url.searchParams.get('queue') : '';
  if (/^\/feed\/(index\.html)?$/.test(url.pathname) && url.searchParams.has('radio')) radioNow = /^\w+$/.test(url.searchParams.get('radio')) && url.searchParams.get('radio') !== 'main' ? url.searchParams.get('radio') : '';
  if (/^\/feed\/(index\.html)?$/.test(url.pathname) && url.searchParams.has('hub')) hubNow = /^\w+$/.test(url.searchParams.get('hub')) && url.searchParams.get('hub') !== 'main' ? url.searchParams.get('hub') : ''; // (?hub=main goes back to the full sample)
  const file = normalize(join(ROOT, path));
  if (!file.startsWith(normalize(ROOT))) { res.writeHead(403); return res.end(); }
  try {
    const data = await readFile(file);
    const headers = { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' };
    if (url.pathname.startsWith('/feed/')) Object.assign(headers, await feedHeaders());
    res.writeHead(200, headers); res.end(data);
  } catch {
    res.writeHead(404); res.end('Not found');
  }
});
server.listen(PORT, () => console.log(`Muse Feed with sample data: http://localhost:${PORT}/feed/ (started ${new Date(START).toLocaleTimeString()})`));
