// Muse Feed (muselabs.app/feed): the page. It only talks to its own API (/feed/api/*), which signs Moo in
// with GitHub, reads the feed Muse OS keeps in his vault, and hands anything he sends to Muse OS.
// On the page the agent goes by Muse OS (Moo, Nov 25: "instead of claude, can u call urself muse os for all this
// stuff pls"); only the words changed, the API's fields and the data keep their names.
(() => {
  'use strict';

  // iPhone Safari only shows a button's pressed look (:active) on a page that listens for touches. The grey
  // tap flash is switched off here, so without this line a press on an iPhone would get no answer at all.
  document.addEventListener('touchstart', () => {}, { passive: true });

  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return n;
  };
  const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const arr = (v) => (Array.isArray(v) ? v : []);
  const safeUrl = (u) => (/^https:\/\/[^\s]+$/i.test(str(u)) ? str(u) : null);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Work mode: the same feed with a calmer, news-desk look (Moo, Dec 8: "a work mode that still looks cool just
  // more professional as a news feed or something like cut the penguin from the top"). No penguin, the aurora
  // stands still and fades back, plain type instead of the pixel font. Set here, before the page is first drawn,
  // so it never flashes the other look; the choice stays on this device.
  let work = false;
  try { work = localStorage.getItem('musefeed.mode') === 'work'; } catch { /* fine */ }
  document.documentElement.classList.toggle('work', work);
  let auroraWake = () => {};
  const toast = (t) => {
    if (morphing) { morphing.finished.then(() => toast(t), () => toast(t)); return; } // after the cards land, on top of them
    const b = $('#toast');
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    clearTimeout(toast.h); clearTimeout(toast.out); clearTimeout(toast.s);
    if (toast.over) b.removeEventListener('animationend', toast.over);
    const put = () => { b.textContent = t; b.classList.remove('closing', 'swap'); };
    if (!calm && !b.hidden && !b.classList.contains('closing') && b.textContent !== t) {
      // One is already up: its words fade out, then the new ones fade in, so the box changes size out of sight.
      toast.over = (e) => {
        if (e && e.animationName !== 'toastDim') return;
        b.removeEventListener('animationend', toast.over); clearTimeout(toast.s);
        put(); b.classList.add('back');
      };
      b.addEventListener('animationend', toast.over);
      toast.s = setTimeout(() => toast.over(), 400); // (in case the fade never ran)
      b.classList.remove('back'); b.classList.add('swap');
    } else {
      put(); b.classList.remove('back');
      b.hidden = false;
    }
    toast.h = setTimeout(() => {
      if (calm) { b.hidden = true; return; }
      b.classList.remove('swap', 'back'); b.classList.add('closing');
      toast.out = setTimeout(() => { b.classList.remove('closing'); b.hidden = true; }, 190);
    }, 3600);
  };

  // ---------- aurora (dark, or light when the device is) ----------
  (() => {
    const c = $('#aurora'); const ctx = c.getContext('2d'); let w = 0; let h = 0; const S = 0.25;
    const light = matchMedia('(prefers-color-scheme: light)');
    const blobs = [
      { col: [167, 123, 255], r: 0.55, ax: 0.28, ay: 0.18, sx: 0.00011, sy: 0.00017, px: 0.2, py: 0.15 },
      { col: [63, 224, 197], r: 0.45, ax: 0.32, ay: 0.22, sx: 0.00008, sy: 0.00012, px: 0.8, py: 0.35 },
      { col: [255, 111, 174], r: 0.40, ax: 0.25, ay: 0.25, sx: 0.00013, sy: 0.00009, px: 0.5, py: 0.85 },
      { col: [106, 162, 255], r: 0.35, ax: 0.30, ay: 0.20, sx: 0.00010, sy: 0.00014, px: 0.15, py: 0.7 },
    ];
    let stamp = 4000;
    // When the page has just reloaded itself for a new version (see the end of this file), the glow carries on
    // from where it was instead of starting over, so nothing behind the cards moves either.
    let skew = 0;
    try { const last = JSON.parse(sessionStorage.getItem('musefeed.reload') || 'null'); if (last && Date.now() - last.at < 15000) skew = +last.glow || 0; } catch { /* fine */ }
    const size = () => { w = Math.max(1, Math.round(innerWidth * S)); h = Math.max(1, Math.round(innerHeight * S)); c.width = w; c.height = h; };
    const draw = (at) => {
      const t = at + skew; c.glowAt = t;
      const lit = light.matches;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = lit ? '#f5f2fd' : '#0a0913'; ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = lit ? 'source-over' : 'lighter';
      for (const b of blobs) {
        const x = (b.px + Math.sin(t * b.sx) * b.ax) * w; const y = (b.py + Math.cos(t * b.sy) * b.ay) * h;
        const rad = b.r * Math.max(w, h);
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
        g.addColorStop(0, `rgba(${b.col},${lit ? 0.2 : 0.3})`); g.addColorStop(1, `rgba(${b.col},0)`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      ctx.globalCompositeOperation = 'source-over';
    };
    size(); draw(stamp);
    c.classList.add('on'); // drawn: it fades in (feed.css)
    addEventListener('resize', () => { size(); draw(stamp); });
    if (light.addEventListener) light.addEventListener('change', () => draw(stamp));
    if (reduced) return;
    // It drifts in ten small steps a second (about a pixel and a half each, on shapes hundreds of pixels wide),
    // and between steps the page is left alone. It used to ask for every single frame and skip most of them,
    // which kept the whole page drawing 60 times a second with nothing to show for it.
    // In Work mode it doesn't drift at all (it sits faded out behind a plain background), so it asks for nothing.
    let drifting = false;
    const step = () => {
      if (work) { drifting = false; return; }
      drifting = true;
      setTimeout(() => requestAnimationFrame((t) => { stamp = t + 4000; if (!work) draw(stamp); step(); }), 100);
    };
    auroraWake = () => { if (!drifting) step(); };
    step(); // (a hidden page gets no frames, so the drift waits there until it's back)
  })();

  // ---------- the penguin, pixel-perfect ----------
  // Muse Penguin is 16x16 pixel art, drawn only at a whole number of screen pixels per sprite pixel (2, 3, 4…,
  // picked for this screen's density and zoom, for about 32px), so every pixel is square. At a set 40px it came
  // out 2.5 screen pixels each on a plain screen, so some were wider than others (Moo, Dec 1: "left eye pixel
  // stretched, pixesl done stretch"). A page is laid out in fractions of a pixel, though, and on a screen between
  // densities (1.25x, 1.75x) no size in page pixels comes out exact, so the page draws the penguin itself: into a
  // canvas exactly as many screen pixels big as the browser shows it, so nothing rescales it, frame by frame like
  // the GIF it replaces (its head bobs). The plain picture stands in until the canvas has drawn.
  (() => {
    const img = $('.penguin');
    if (!img) return;
    const root = document.documentElement;
    const cv = document.createElement('canvas');
    cv.className = 'penguin'; cv.setAttribute('aria-hidden', 'true');
    const ctx = cv.getContext('2d');
    const frames = ['/feed/penguin-16.png', '/feed/penguin-16-b.png'].map((src) => { const f = new Image(); f.src = src; return f; });
    let frame = 0; let ready = false; let watch = null; let timer = null;
    const draw = () => {
      if (!ready || !ctx || !cv.width) return;
      const w = cv.width; const h = cv.height; const k = Math.max(1, Math.floor(Math.min(w, h) / 16));
      ctx.clearRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(frames[frame], 0, 0, 16, 16, Math.floor((w - 16 * k) / 2), Math.floor((h - 16 * k) / 2), 16 * k, 16 * k);
    };
    // Its edges on whole screen pixels too: centred in the header it can land half a pixel off, and a browser
    // that doesn't say how many screen pixels a canvas covers would then smear it. A nudge of less than one
    // screen pixel (relative, so nothing around it moves) settles it.
    const snap = () => {
      const node = ready ? cv : img;
      const dpr = window.devicePixelRatio || 1;
      const r = node.getBoundingClientRect();
      const x = (r.left - (parseFloat(node.style.left) || 0) + scrollX) * dpr; const y = (r.top - (parseFloat(node.style.top) || 0) + scrollY) * dpr;
      node.style.left = `${(Math.round(x) - x) / dpr}px`; node.style.top = `${(Math.round(y) - y) / dpr}px`;
    };
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      const k = Math.max(1, Math.round((32 * dpr) / 16 - 0.01));
      root.style.setProperty('--peng', `${(16 * k) / dpr}px`); // the picture: exact wherever the density allows it
      root.style.setProperty('--peng-box', `${(16 * k + 0.5) / dpr}px`); // the canvas: never a screen pixel short of the drawing
      if (watch && watch.removeEventListener) watch.removeEventListener('change', fit);
      watch = matchMedia(`(resolution: ${dpr}dppx)`); // the next change of density: a zoom, or another screen
      if (watch.addEventListener) watch.addEventListener('change', fit);
      requestAnimationFrame(snap);
    };
    // It faces you: frame 0 is the normal face, and the head tips up only for a quick double bob every few
    // seconds while the page is in front (Moo, Dec 10: "the one used is always the face down like normal not
    // looking up"). Reduce Motion, a hidden page or a still-loading one: the normal face, held.
    const BOB = [[1, 200], [0, 200], [1, 200], [0, 2600]]; // [frame, ms]: up, down, up, then rest facing you
    let beat = BOB.length - 1;
    const tick = () => {
      clearTimeout(timer); timer = null;
      if (reduced || document.hidden || !ready) { if (frame) { frame = 0; draw(); } beat = BOB.length - 1; return; }
      const step = () => {
        beat = (beat + 1) % BOB.length;
        frame = BOB[beat][0]; draw();
        timer = setTimeout(step, BOB[beat][1]);
      };
      timer = setTimeout(step, BOB[beat][1]);
    };
    fit();
    addEventListener('resize', fit);
    if ('ResizeObserver' in window) new ResizeObserver(() => snap()).observe($('#top')); // the header's own height can change (fonts, words)
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(snap);
    document.addEventListener('visibilitychange', tick);
    if (!ctx || !('ResizeObserver' in window)) return; // (the picture stays)
    Promise.all(frames.map((f) => (f.decode ? f.decode() : new Promise((ok, no) => { f.onload = ok; f.onerror = no; })))).then(() => {
      const sized = new ResizeObserver(([e]) => {
        const box = e.devicePixelContentBoxSize && e.devicePixelContentBoxSize[0];
        const dpr = window.devicePixelRatio || 1;
        const w = box ? box.inlineSize : Math.round(e.contentRect.width * dpr);
        const h = box ? box.blockSize : Math.round(e.contentRect.height * dpr);
        if (w && h && (cv.width !== w || cv.height !== h)) { cv.width = w; cv.height = h; draw(); }
      });
      ready = true;
      img.replaceWith(cv);
      try { sized.observe(cv, { box: 'device-pixel-content-box' }); } catch { sized.observe(cv); }
      snap(); tick();
    }, () => { /* the picture stays */ });
  })();

  // ---------- time ----------
  const HOUR = 36e5;
  const now = () => Date.now();
  const ago = (t) => {
    const s = Math.round((now() - t) / 1000);
    if (s < -60) { const m = Math.round(-s / 60); if (m < 60) return `in ${m} min`; const hh = Math.round(m / 60); return hh < 24 ? `in ${hh}h` : `in ${Math.round(hh / 24)} days`; }
    if (s < 60) return 'just now'; const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
    const hh = Math.floor(m / 60); if (hh < 24) return `${hh}h ago`; const d = Math.round(hh / 24); return d === 1 ? 'yesterday' : `${d} days ago`;
  };
  const agoLive = (t) => {
    const s = Math.max(0, Math.floor((now() - t) / 1000));
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s ago`;
    return ago(t);
  };
  // One formatter each, made at its first use and kept. (toLocaleTimeString with options builds a new one at
  // every call, and one draw of the page asks for dozens of times of day: on a phone that was a third of a
  // draw's script time.)
  const fmts = {};
  const told = (name, opts, t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? '' : (fmts[name] || (fmts[name] = new Intl.DateTimeFormat([], opts))).format(d); };
  const clock = (t) => told('time', { hour: 'numeric', minute: '2-digit' }, t).replace(/\s/g, '').toLowerCase();
  const dayName = (t) => told('day', { weekday: 'short' }, t);
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const when = (t) => (sameDay(t, now()) ? clock(t) : `${dayName(t)} ${clock(t)}`);
  const parseTime = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
    return m ? new Date(+m[1], +m[2] - 1, +m[3], 0, 0).getTime() : Date.parse(str(s)) || 0;
  };
  // Muse OS's checks: 4:43am, 12:39pm and 8:39pm (Eastern, like Moo).
  const nextCheck = () => {
    const d = new Date();
    for (const [hh, mm] of [[4, 43], [12, 39], [20, 39]]) {
      const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm).getTime();
      if (t > now()) return clock(t);
    }
    return clock(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 4, 43).getTime());
  };

  // ---------- sources and kinds ----------
  const SOURCES = {
    muse: { label: 'Muse Shelf', dot: 'var(--violet)' },
    feedback: { label: 'Feedback', dot: 'var(--pink)' },
    shelf: { label: 'Your shelf', dot: 'var(--amber)' },
    world: { label: 'World', dot: 'var(--orchid)' },
    cal: { label: 'Calendar', dot: 'var(--sky)' },
    mail: { label: 'Mail', dot: 'var(--coral)' },
    agents: { label: 'Your agents', dot: 'var(--aqua)' },
    social: { label: 'Social Hub', dot: 'var(--pink)' },
    vault: { label: 'Muse OS', dot: 'var(--violet)' },
  };
  const KINDS = {
    'new-user': { base: 6, label: 'new people on Muse Shelf' },
    users: { base: 4, label: 'Muse Shelf numbers' },
    gift: { base: 3, label: 'Muse Pro gifts ending' },
    feedback: { base: 7, label: 'new feedback' },
    reply: { base: 4, label: 'feedback waiting on you' },
    'shelf-done': { base: 4, label: 'things you finished' },
    'shelf-start': { base: 3, label: 'things you started' },
    'shelf-progress': { base: 2, label: 'progress on your shelf' },
    'shelf-added': { base: 2, label: 'things you added' },
    'shelf-soon': { base: 4, label: 'releases coming to your shelf' },
    'mail-app': { base: 3, label: 'App Store and TestFlight mail' },
    'mail-dev': { base: 2, label: 'GitHub and dev mail' },
    'mail-social': { base: 2, label: 'ads and social mail' },
    'mail-events': { base: 2, label: 'event invites' },
    'agent-needs': { base: 5, label: 'agents that need you' },
    agent: { base: 2, label: 'what your agents did' },
    'social-ok': { base: 6, label: 'posts waiting on your OK' },
    'social-post': { base: 5, label: 'posts for you to put up' },
    'social-done': { base: 2, label: 'posts that are set or up' },
    today: { base: 5, label: 'reminders for today' },
    event: { base: 3, label: 'calendar things' },
  };
  const kindInfo = (k) => KINDS[k] || (k.startsWith('world-') ? { base: 3, label: `${k.slice(6).replace(/-/g, ' ')} news` } : { base: 2, label: 'this' });

  // ---------- state ----------
  let signedIn = false; let login = '';
  let live = false; let etag = null; let loading = false; let timer = null; let everLoaded = false;
  const items = new Map();
  let shelfNow = []; let events = []; let matters = ''; let updatedAt = 0;
  let replies = [];
  const mine = new Map(); // replies sent from this page that the vault hasn't shown yet
  let prefs = { weights: {} }; let prefsDirty = false; let prefsTimer = null;
  let filter = 'all';
  try { filter = localStorage.getItem('musefeed.filter') || 'all'; } catch { /* fine */ }
  // The Stream and the inbox (Moo, Nov 29). Topics match the API's (feed-api/stream.js) and the World tags, so a 👍 or
  // 👎 on "world-games" means more or fewer games in the Stream too.
  const TOPICS = {
    games: { label: 'Games', emoji: '🎮', color: 'var(--violet)' },
    anime: { label: 'Anime', emoji: '🍥', color: 'var(--pink)' },
    movies: { label: 'Movies & TV', emoji: '🎬', color: 'var(--amber)' },
    boston: { label: 'Boston', emoji: '🦞', color: 'var(--coral)' },
    dev: { label: 'Apple & dev', emoji: '🍎', color: 'var(--sky)' },
    ai: { label: 'AI', emoji: '🤖', color: 'var(--aqua)' },
    music: { label: 'Music making', emoji: '🎛️', color: 'var(--orchid)' },
  };
  const TOPIC_KEYS = Object.keys(TOPICS);
  const store = {
    get: (k, d = null) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* fine */ } },
  };
  // Hub comes first (Dec 9: Muse Hub and Muse Feed merged on this site); Feed and Stream are the next tabs, then the
  // tabs that carry his other pages over (Dec 9: "I want everything consolidated on a site I can use anywhere"). The
  // tabs are whatever the bar in index.html holds: a tab's script registers itself in window.MuseTabs[name] with
  // apply(data, replies, instant) (each load) and shown() (each time he opens it).
  // Dec 20 (overhaul round 2): the bar holds four tabs, and the nine pages it used to hold are views inside them: the
  // Hub (Today, Agents, Done, Home), Social (Posts, Queue), Projects, and Feed (For you, News). `tab` is still the page
  // he's on, by its old name, so every old link (#tab-done, #tab-conductor…) and every saved place still opens it.
  // Dec 28: the Hub has a fifth view, Queue (Muse Runner's queue, read live: queue.js); #tab-queue opens it.
  // Dec 30: and a sixth, Radio (Muse Radio's songs: add one by link or mp3, take one off, bring one back: radio.js).
  const TABS = ['hub', 'conductor', 'done', 'home', 'queue', 'radio', 'social', 'poster', 'projects', 'feed', 'stream']; // (their order is the glide's direction)
  const PARENT = { hub: 'hub', conductor: 'hub', done: 'hub', home: 'hub', queue: 'hub', radio: 'hub', social: 'social', poster: 'social', projects: 'projects', feed: 'feed', stream: 'feed' };
  const BAR = [...document.querySelectorAll('#tabs .seg-tab')].map((b) => b.id.replace(/^tab-/, ''));
  const seg = $('#tabs .seg'); // the bar the tabs sit in (placeThumb)
  let pillSet = false; // has the pill been put under its tab yet (placeThumb)
  let goingTo = ''; // the tab a switch is heading for (`tab` itself only changes once the page has turned)
  let barGlide = 0; // the frame the bar's own scroll is waiting for (glideBar)
  const spring = (() => { // the page's --spring curve as a function, so a scroll can keep pace with a CSS transition
    const [x1, y1, x2, y2] = [0.2, 0.9, 0.25, 1.08];
    const at = (a, b, t) => 3 * a * (1 - t) * (1 - t) * t + 3 * b * (1 - t) * t * t + t * t * t;
    return (p) => { let lo = 0; let hi = 1; for (let i = 0; i < 22; i++) { const t = (lo + hi) / 2; if (at(x1, x2, t) < p) lo = t; else hi = t; } return at(y1, y2, (lo + hi) / 2); };
  })();
  let tab = TABS.includes(store.get('musefeed.tab')) ? store.get('musefeed.tab') : 'hub';
  // A link can name a tab: muselabs.app/feed/#tab-home opens 🏠 Home (the old Muse Home artifact points here).
  const hashTab = () => { const m = /^#tab-([a-z]+)$/.exec(location.hash); return m && TABS.includes(m[1]) ? m[1] : null; };
  let topic = store.get('musefeed.topic', 'all');
  if (topic !== 'all' && topic !== 'saved' && !Object.hasOwn(TOPICS, topic)) topic = 'all';
  const stream = new Map(); // story id → story, from every topic
  const streamTag = {}; // topic → the API's stamp for the stories this page has
  let streamAt = 0; let streamLoading = null;
  let savedList = []; const savedPending = new Map(); // story id → true (being saved) or false (being unsaved)
  let interests = []; let interestRe = null;
  let streamOpened = Number(store.get('musefeed.streamOpened', '0')) || 0;
  let streamSeen = new Set();
  try { streamSeen = new Set(JSON.parse(store.get('musefeed.streamSeen', '[]'))); } catch { streamSeen = new Set(); }
  // What came back since he last opened the inbox lights its badge. The first time on a device, that starts now.
  let inboxSeen = Number(store.get('musefeed.inboxSeen', '0')) || 0;
  if (!inboxSeen) { inboxSeen = Date.now(); store.set('musefeed.inboxSeen', String(inboxSeen)); }
  // When the page last heard from its API, whether it's asking right now, and how many new things the last answer brought.
  let syncedAt = 0; let syncing = false; let newSince = { n: 0, at: 0 }; let lastNew = 0;
  let seenBefore = null; const newIds = new Set();
  try { const raw = localStorage.getItem('musefeed.seen'); if (raw) seenBefore = new Set(JSON.parse(raw)); } catch { seenBefore = null; }
  // Shelf titles open in Muse Shelf: the app on an iPhone or iPad, the web app anywhere else.
  const SHELF_ID = /^[A-Za-z0-9_-]{1,80}$/;
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const shelfHref = (id) => (IOS ? `jasonmuse-mediatracker://item/${encodeURIComponent(id)}` : `https://muse-media-tracker.jasonmuse.workers.dev/item/${encodeURIComponent(id)}`);
  const shelfId = (v) => (SHELF_ID.test(str(v)) ? str(v) : '');
  // "What matters right now" folds away and stays folded on this device.
  let gistFolded = false;
  try { gistFolded = localStorage.getItem('musefeed.gistFolded') === '1'; } catch { /* fine */ }
  const setGistFold = (on) => { $('#gist').classList.toggle('folded', on); $('#gist-fold').setAttribute('aria-expanded', String(!on)); };
  setGistFold(gistFolded);
  const openFolds = new Set(); // "earlier" folds Moo opened; they stay open until he folds them again
  const shown = new Set();
  const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
  const weight = (kind) => Number(prefs.weights[kind] || 0);
  // The order on screen is made from his taste as it was when this feed came in (orderBy), not as it is this
  // second. A 👍 lights its button and is saved at once, but no card moves under his finger for it (Moo, Nov 27:
  // "why is everything changing around the card after saying you want more ?"). The next feed, or the next
  // open, is sorted by the new taste.
  let orderBy = {}; let feedStamp = null;
  const muted = (kind) => weight(kind) <= -3;

  // Liquid, never pops (Moo, Nov 24: "buttery smooth sleek liquid everything always"): every change of what's on
  // screen morphs (View Transitions where the browser has them, so cards glide to their new places), the last feed
  // shows at once while a fresh one loads, and a first visit gets shimmering placeholders instead of an empty box.
  const canMorph = typeof document.startViewTransition === 'function' && !reduced;
  let morphing = null; // the view transition that's running, if any
  let streamNamed = []; // Stream stories named for a morph of their own (see nameStream)
  // While there are words in a box the page doesn't freeze for a morph, so typing never lags.
  const typing = () => { const a = document.activeElement; return !!a && a.tagName === 'TEXTAREA' && a.value.trim() !== ''; };
  const canSmooth = (sending = false) => canMorph && !document.hidden && (sending || !typing()) && $('#sheet').hidden && $('#ask').hidden && $('#lightbox').hidden && $('#inbox').hidden && $('#prs').hidden && $('#confirm').hidden;
  function smooth(fn, sending = false, quick = false) {
    if (!canSmooth(sending)) { fn(); return; }
    nameStream(false); // (names a Stream morph gave its stories are done with)
    const root = document.documentElement;
    let vt;
    try { vt = document.startViewTransition(fn); } catch { fn(); return; }
    morphing = vt;
    if (quick) root.classList.add('vt-quick'); // a switch of view: about 300ms (feed.css)
    const done = () => { if (morphing === vt) { morphing = null; root.classList.remove('vt-quick'); } };
    vt.finished.then(done, done);
    if (vt.ready) vt.ready.catch(() => {});
  }
  const smoothPaint = () => smooth(paint);
  const vtName = (id) => { let h = 5381; for (const ch of str(id)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0; return `c${h.toString(36)}`; };
  // A morph holds the screen for a moment, and a tap in that moment lands on the page itself instead of the
  // button under the finger, so it used to be lost. Now such a tap ends the morph and is passed on to what's
  // really there. (Only a tap: a finger that comes down to scroll doesn't cut a morph short.)
  let downInMorph = 0;
  addEventListener('pointerdown', () => { if (morphing) downInMorph = now(); }, true);
  addEventListener('click', (e) => {
    if (!e.isTrusted || e.target !== document.documentElement) return;
    const late = now() - downInMorph < 1500; downInMorph = 0;
    if (!morphing && !late) return;
    const { clientX: x, clientY: y } = e;
    const pass = () => {
      const under = document.elementFromPoint(x, y);
      const hit = under && under.closest('button, a, textarea, input, label, summary');
      if (!hit) return;
      if (hit.tagName === 'TEXTAREA') hit.focus(); else hit.click();
    };
    if (morphing) { const vt = morphing; vt.skipTransition(); vt.finished.then(pass, pass); } else pass();
  }, true);
  // The last feed, kept on this device for a day so the page opens full, never empty. Signing out clears it.
  const CACHE = 'musefeed.last';
  // It's saved with the API's stamp for it (etag), so the next open can ask "anything newer than this?".
  const saveCache = (data) => { try { localStorage.setItem(CACHE, JSON.stringify({ at: now(), etag, data })); } catch { /* fine */ } };
  const dropCache = () => { try { localStorage.removeItem(CACHE); } catch { /* fine */ } };
  const readCache = () => {
    try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); return c && c.data && now() - c.at < 864e5 ? c : null; } catch { return null; }
  };
  // A 👍 goes into the saved feed too, so the next open is sorted by it.
  const savedPrefs = (weights) => {
    try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); if (!c || !c.data) return; c.data.prefs = { ...c.data.prefs, weights: { ...weights } }; c.etag = null; localStorage.setItem(CACHE, JSON.stringify(c)); } catch { /* fine */ }
  };
  // Leaving the screen gets a short exit too, not a blink.
  function hideSoftly(node, after) {
    clearTimeout(node.hideTimer);
    if (reduced || node.hidden) { node.hidden = true; if (after) after(); return; }
    node.classList.add('closing');
    node.hideTimer = setTimeout(() => { node.classList.remove('closing'); node.hidden = true; if (after) after(); }, 190);
  }
  function showSoftly(node) { clearTimeout(node.hideTimer); node.classList.remove('closing'); node.hidden = false; }
  // A line that comes and goes (an error, the offline note, pictures waiting to send) opens and closes its own
  // space, so nothing below it jumps.
  const reveal = (wrap, on) => { wrap.classList.toggle('on', on); wrap.firstElementChild.inert = !on; };
  // A label that changes (live → "from 2:04pm · 4h ago") rolls into the new words and eases to its new width.
  function morphText(box, text, instant = false) {
    const cur = box.querySelector(':scope > .mt');
    if (!cur) { box.replaceChildren(el('span', { class: 'mt', text })); return; }
    if (cur.textContent === text) return;
    for (const old of box.querySelectorAll(':scope > .mt-out')) old.remove();
    if (instant || reduced || document.hidden || !box.getClientRects().length) { cur.textContent = text; return; }
    const w0 = box.getBoundingClientRect().width;
    cur.className = 'mt-out'; cur.setAttribute('aria-hidden', 'true');
    const next = el('span', { class: 'mt mt-in', text });
    box.append(next);
    const w1 = box.getBoundingClientRect().width;
    if (Math.abs(w1 - w0) > 0.5 && box.animate) box.animate([{ width: `${w0}px` }, { width: `${w1}px` }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
    setTimeout(() => { cur.remove(); next.classList.remove('mt-in'); }, 400);
  }

  let csrf = ''; // from the API (GET prs), made from this sign-in; every POST sends it back
  async function api(path, { method = 'GET', body, headers = {}, keepalive = false } = {}) {
    const init = { method, credentials: 'same-origin', cache: 'no-store', headers: { ...headers }, keepalive };
    if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    if (method === 'POST' && csrf) init.headers['x-feed-csrf'] = csrf;
    let r;
    try { r = await fetch(`/feed/api/${path}`, init); } catch { return { status: 0, offline: true, data: null }; }
    let data = null;
    if (r.status !== 304) { try { data = await r.json(); } catch { data = null; } }
    return { status: r.status, data, etag: r.headers.get('etag') };
  }

  // ---------- screens ----------
  function screen(name, instant) {
    const go = () => {
      $('#gate').hidden = name !== 'gate';
      $('#setup').hidden = name !== 'setup';
      $('#app').hidden = name !== 'app';
      setStatus();
    };
    if (instant || !$(`#${name}`).hidden) go(); else smooth(go);
  }
  function showGate(message) {
    signedIn = false; live = false; clearTimeout(timer); dropCache(); statusNote = 'Signed out';
    const reset = () => {
      $('#signin').hidden = false; $('#signin').disabled = false; morphText($('#signin-t'), 'Sign in with GitHub', true);
      $('#codebox').hidden = true;
      gateMessage(message || '');
    };
    // Coming from the feed, the card is made ready out of sight and the screens morph. Already on the card
    // (the code ran out, GitHub said no), the card itself morphs to its new shape instead of jumping.
    if ($('#gate').hidden) { reset(); screen('gate'); } else smooth(() => { reset(); setStatus(); });
  }
  function gateMessage(text) { $('#gate-err').textContent = text; $('#gate-err').hidden = !text; }
  // A preview copy (every pull request gets one, at something.muselabs.pages.dev) never holds the feed's keys:
  // it runs code that isn't on the live site yet. So there it says so, instead of asking for a setup.
  const PREVIEW = /^[^.]+\.[^.]+\.pages\.dev$/.test(location.hostname);
  function showSetup(missing) {
    signedIn = false; live = false; clearTimeout(timer); statusNote = PREVIEW ? 'A preview' : 'Not set up yet';
    if (PREVIEW) {
      $('#setup-title').textContent = 'This is a preview';
      $('#setup-text').textContent = 'A preview copy of Muse Feed never gets its keys, on purpose: it runs changes that aren’t on the live site yet. So there’s nothing to sign in to here.';
      $('#setup-more').replaceChildren('Your feed is at ', el('a', { href: 'https://muselabs.app/feed/', text: 'muselabs.app/feed' }), '.');
    }
    screen('setup');
    $('#setup-missing').textContent = !PREVIEW && arr(missing).length ? `Missing: ${arr(missing).join(', ')}.` : '';
  }
  function enter(user) {
    signedIn = true; statusNote = ''; login = str(user && user.login) || login;
    $('#who').textContent = login ? `Signed in as @${login}` : 'Signed in';
    screen('app');
    if (!items.size) skeleton();
    load(true).then(() => loadStream());
    loadPrs();
    if (sessionStorage.getItem('musefeed.passkeyNext')) { sessionStorage.removeItem('musefeed.passkeyNext'); setTimeout(() => { openPrs(); toast('Signed in. Tap Merge to set up this device’s passkey.'); }, 600); }
  }

  // Opens full: the last feed right away (or shimmering placeholders the first time), then one call that both
  // checks the sign-in and brings the fresh feed, which morphs in (or says the saved one is still the latest).
  // A retry (nothing saved, and the feed couldn't be reached) leaves the screen as it is until an answer comes.
  let again = null;
  async function boot(retry = false) {
    const saved = readCache(); const cached = saved && saved.data;
    again = null;
    if (!retry) {
      // The top of the page eases in together with the cards, once (feed.css › #app.first). Not when the page
      // has just loaded a new version of itself (the worker's doing, marked "quiet"): it was live a moment ago,
      // so everything, the greeting and the status line too, is simply there again.
      const quiet = document.documentElement.classList.contains('quiet');
      $('#app').classList.add('first'); setTimeout(() => $('#app').classList.remove('first'), 1200);
      greet(quiet);
      restoreStream(); // the Stream and Live now open full too, from the last time
      if (cached) {
        // It opens live: the last feed at once, and the line up top says it's checking (Moo, Nov 29: "an instant
        // update and refresh everytime I come back here").
        signedIn = true; login = str(cached.user && cached.user.login);
        $('#who').textContent = login ? `Signed in as @${login}` : 'Signed in';
        statusNote = ''; live = true; syncing = !quiet;
        const nav = performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
        if (!quiet && nav && nav.type === 'navigate') upTo = FIRST; // a fresh open starts at the top: see upTo
        screen('app', true); apply(cached, true);
      } else {
        statusNote = 'Opening your feed';
        screen('app', true); skeleton();
      }
      setTab(location.hash === '#home' ? 'hub' : hashTab() || tab, { instant: true, opening: true }); // the tab he was on last (or the one a link names)
    }
    const r = await api('feed', { headers: cached && saved.etag ? { 'if-none-match': saved.etag } : {} });
    if (r.status === 304 && cached) { // the saved feed is still the latest: nothing to draw again
      statusNote = ''; etag = saved.etag; live = true; everLoaded = true; banner(''); syncedAt = now(); syncing = false;
      saveCache(cached); setStatus(); schedule(); loadStream(); loadPrs();
      return;
    }
    if (r.status === 200 && r.data) {
      signedIn = true; statusNote = ''; login = str(r.data.user && r.data.user.login) || login;
      $('#who').textContent = login ? `Signed in as @${login}` : 'Signed in';
      etag = r.etag; live = true; everLoaded = true; banner(''); syncedAt = now(); syncing = false;
      apply(r.data); saveCache(r.data); setStatus(); schedule(); loadStream(); loadPrs();
      return;
    }
    syncing = false;
    if (r.status === 401) return showGate();
    if (r.status === 503 && r.data && r.data.error === 'setup') return showSetup(r.data.missing);
    if (cached) {
      live = false; statusNote = ''; setStatus();
      banner(r.offline ? 'Offline: this is your last feed. It updates by itself when you’re back.' : 'The feed didn’t update. This is your last one; it tries again by itself.');
      schedule();
      return;
    }
    // Nothing saved and no answer. He isn't signed out, the feed just can't be reached: the placeholders stay
    // up with a plain note (no sign-in card, no blinking), and it tries again by itself.
    live = false; statusNote = 'Reconnecting'; setStatus();
    banner(r.status === 503 && r.data && r.data.error === 'vault_key' ? VAULT_KEY_NOTE
      : r.offline ? 'Can’t reach Muse Feed right now. It tries again by itself.' : 'Muse Feed didn’t answer. It tries again by itself.');
    again = setTimeout(() => boot(true), 20000);
  }
  addEventListener('online', () => { if (again) { clearTimeout(again); boot(true); } }); // back on the network: try at once

  function skeleton() {
    painted = ''; upTo = FIRST;
    paintFilters();
    $('#gist').hidden = false; $('#gist-k').textContent = 'What matters right now';
    $('#gist-text').replaceChildren(el('span', { class: 'sk sk-line' }), el('span', { class: 'sk sk-line short' }));
    $('#gist-talk').replaceChildren();
    $('#river').replaceChildren(...[0, 1, 2, 3].map((i) => el('li', { class: 'm node skel', 'aria-hidden': 'true', style: `--i:${i}` },
      el('div', { class: 'sk sk-tag' }), el('div', { class: 'sk sk-title' }), el('div', { class: 'sk sk-line' }), el('div', { class: 'sk sk-line short' }))));
  }

  // ---------- signing in ----------
  let signTimer = null;
  // A line on the sign-in card comes and goes with a morph, so the card eases to its new height.
  const gateSay = (text) => { if ($('#gate-err').hidden === !text && $('#gate-err').textContent === text) return; smooth(() => gateMessage(text)); };
  $('#signin').addEventListener('click', async () => {
    gateSay(''); clearTimeout(signTimer);
    const btn = $('#signin'); btn.disabled = true; morphText($('#signin-t'), 'Getting a code…');
    const r = await api('auth/start', { method: 'POST', body: {} });
    btn.disabled = false;
    if (r.status !== 200 || !r.data || !r.data.code) {
      morphText($('#signin-t'), 'Sign in with GitHub');
      if (r.status === 503 && r.data && r.data.error === 'setup') return showSetup(r.data.missing);
      return gateSay(r.offline ? 'Can’t reach Muse Feed. Check the connection and try again.' : 'GitHub didn’t give a code this time. Try again in a moment.');
    }
    // The button gives way to the code, and the card morphs to its new shape.
    smooth(() => { btn.hidden = true; $('#code').textContent = r.data.code; $('#codebox').hidden = false; });
    pollSignIn(r.data.interval || 5);
  });
  function pollSignIn(interval) {
    clearTimeout(signTimer);
    signTimer = setTimeout(async () => {
      const r = await api('auth/poll', { method: 'POST', body: {} });
      const s = r.data && r.data.state;
      if (s === 'pending') return pollSignIn(r.data.interval || interval);
      if (s === 'done') { toast(`Signed in as @${r.data.login}`); return enter({ login: r.data.login }); }
      if (r.offline) return pollSignIn(Math.min(interval * 2, 30));
      const why = s === 'denied' ? 'You tapped Cancel on GitHub. Sign in again whenever you like.'
        : s === 'expired' ? 'That code ran out. Sign in again for a new one.'
          : s === 'not-you' ? `@${str(r.data.login)} can’t open this feed. It’s only for Moo’s GitHub account.`
            : 'Signing in didn’t work this time. Try again.';
      showGate(why);
    }, Math.max(5, interval) * 1000);
  }
  $('#copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#code').textContent); toast('Code copied'); } catch { toast('Select the code to copy it'); }
  });
  $('#signout').addEventListener('click', async () => {
    await flushPrefs();
    await api('auth/out', { method: 'POST', body: {} });
    items.clear(); replies = []; mine.clear(); etag = null; dropCache();
    stream.clear(); savedList = []; try { localStorage.removeItem('musefeed.stream'); } catch { /* fine */ }
    showGate('Signed out. This device won’t open your feed until you sign in again.');
  });

  // ---------- loading ----------
  // Every 20 seconds while it's open (every 8 while Muse OS owes an answer), every time he comes back to it, when he
  // pulls down, and when he taps the live line: the saved feed is read again (a 304 when nothing changed, so it's
  // nearly free), and the Stream every half minute, so Live now keeps moving too (Moo, Dec 8: "make sure muse feed
  // actually updates automatically and swiftly … like a living rss feed"). None of it wakes Muse OS, so none of it
  // costs any usage; only Fresh feed does.
  function schedule() {
    clearTimeout(timer);
    if (!signedIn || document.hidden) return;
    const waiting = replies.some((r) => r.state !== 'done' && r.atMs > now() - 45 * 60e3);
    timer = setTimeout(() => { load(); if (now() - streamAt > 28e3) loadStream(); }, waiting ? 8000 : 20000);
  }
  // Coming back: at once, every time (and from the browser's back-forward memory, and to a window that's in front again).
  let backAt = 0;
  function cameBack() {
    if (!signedIn || document.hidden || now() - backAt < 1500) return;
    backAt = now();
    syncNow();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(timer); flushPrefs(true); } else cameBack();
  });
  addEventListener('pageshow', (e) => { if (e.persisted) cameBack(); });
  addEventListener('focus', () => { if (now() - syncedAt > 30e3) cameBack(); });

  // Both at once: the saved feed and the Stream. Says how many new things they brought.
  async function syncNow(force = false) {
    if (!signedIn) return 0;
    syncing = true; setStatus();
    const [a, b] = await Promise.all([load(force), loadStream(force)]);
    syncing = false; setStatus();
    return (a || 0) + (b || 0);
  }

  async function load(force) {
    if (!signedIn) return 0;
    if (loading) return loading;
    loading = (async () => {
      const r = await api('feed', { headers: !force && etag ? { 'if-none-match': etag } : {} });
      let n = 0;
      if (r.status === 304) { live = true; banner(''); syncedAt = now(); }
      else if (r.status === 200 && r.data) { etag = r.etag; live = true; everLoaded = true; banner(''); syncedAt = now(); apply(r.data); saveCache(r.data); n = lastNew; }
      else if (r.status === 401) { showGate('Your sign-in ran out. Sign in again.'); return 0; }
      else if (r.status === 503 && r.data && r.data.error === 'setup') { showSetup(r.data.missing); return 0; }
      else if (r.status === 503 && r.data && r.data.error === 'vault_key') { live = false; banner(VAULT_KEY_NOTE); }
      else { live = false; banner(r.offline ? 'Offline. The feed comes back by itself.' : 'The feed didn’t load. It tries again by itself.'); }
      statusNote = ''; setStatus(); schedule();
      return n;
    })();
    try { return await loading; } finally { loading = false; }
  }
  function banner(text) { if (text) $('#banner').textContent = text; reveal($('#banner-wrap'), !!text); }
  const VAULT_KEY_NOTE = 'Muse Feed can’t open your vault right now: GitHub refused its key (it may have run out). Tell Muse OS in your Inbox.';

  const TYPE_ICON = { movie: '🎬', show: '📺', tv: '📺', anime: '🍥', game: '🎮', book: '📖', music: '🎵', album: '🎵', podcast: '🎧', comic: '📚', manga: '📚' };
  const icon = (d) => TYPE_ICON[str(d && d.type).toLowerCase()] || '✦';
  const unitFor = (d) => { const t = str(d.type).toLowerCase(); return t === 'book' ? 'page' : (t === 'show' || t === 'tv' || t === 'anime') ? 'ep' : ''; };

  // Everything the page draws from, as one string. When a fresh answer from the API would draw the very same
  // page, it's left alone: no rebuild, no morph, no tap lost to one, nothing scrolled back to its start.
  let painted = '';
  const replySig = (r) => [r.id, r.item, r.about, r.text, r.pictures, r.atMs, r.state, r.note, r.notePictures, r.answeredAt, r.pinged === false];
  const signature = () => JSON.stringify([[...items.values()], shelfNow, events, matters, updatedAt, filter, [...newIds], live || items.size > 0,
    Object.entries(orderBy).filter(([, v]) => v).sort(), Object.entries(prefs.weights).filter(([, v]) => v).map(([k, v]) => [k, Math.sign(v), v <= -3]).sort(),
    replies.map(replySig), livePicks().map((s) => [s.id, s.title, s.forYou])]);

  function apply(data, instant) {
    const f = data.feed && typeof data.feed === 'object' ? data.feed : {};
    const had = new Set(items.keys()); const first = !had.size;
    items.clear();
    for (const it of arr(f.items)) {
      if (!it || !it.title) continue;
      const source = SOURCES[it.source] ? it.source : 'vault';
      const kind = /^[a-z0-9][a-z0-9-]{0,60}$/.test(str(it.kind)) ? str(it.kind) : source;
      const id = str(it.id) || `${source}:${str(it.title)}`;
      items.set(id, {
        id, source, kind, tag: str(it.tag), title: str(it.title), detail: str(it.detail), time: parseTime(it.time) || now(),
        link: safeUrl(it.url) || (shelfId(it.shelf) ? shelfHref(shelfId(it.shelf)) : ''),
        linkText: str(it.linkText) || (!safeUrl(it.url) && shelfId(it.shelf) ? 'Open in Muse Shelf ↗' : ''), hot: !!it.hot, by: str(it.by),
        links: arr(it.links).filter((l) => l && safeUrl(l.url)).slice(0, 4).map((l) => ({ url: l.url, label: str(l.label).slice(0, 30) || null })),
        pictures: arr(it.pictures).filter((p) => PIC.test(p)).slice(0, 8),
        actions: arr(it.actions).map(knownAction).filter(Boolean).slice(0, 3),
      });
    }
    shelfNow = arr(f.shelf).filter((d) => d && d.title).map((d) => {
      const prog = +d.progress || 0; const total = +d.total || 0; const unit = unitFor(d);
      const label = total && prog ? (unit === 'ep' ? `${icon(d)} ep ${prog} of ${total}` : unit === 'page' ? `${icon(d)} p. ${prog} of ${total}` : `${icon(d)} ${Math.round((prog / total) * 100)}%`) : `${icon(d)} on it`;
      return { title: str(d.title), label, pct: total ? (prog / total) * 100 : null, id: shelfId(d.id) };
    });
    events = arr(f.soon).map((e) => {
      const start = parseTime(e && e.start);
      return { title: str(e && e.title), start, end: parseTime(e && e.end) || start + 36e5, allDay: !!(e && e.allDay) };
    }).filter((e) => e.title && e.start).sort((a, b) => a.start - b.start);
    matters = str(f.matters); updatedAt = parseTime(f.updated);
    if (!prefsDirty && data.prefs && data.prefs.weights && typeof data.prefs.weights === 'object') prefs.weights = { ...data.prefs.weights };
    const fromVault = arr(data.replies).map((r) => ({ ...r, atMs: Date.parse(r.at) || 0 }));
    for (const r of fromVault) mine.delete(r.id);
    replies = [...fromVault, ...mine.values()];
    // What he saved from the Stream (on any device), and the words Muse OS marks as his there.
    if (Array.isArray(data.saved)) savedList = data.saved.map(storyOf).filter(Boolean);
    setInterests(data.stream && Array.isArray(data.stream.interests) ? data.stream.interests : interests);
    if (window.MuseHub) window.MuseHub.apply(data.hub || data.working ? { ...(data.hub || {}), working: data.working || null, doneCards: data.done && Array.isArray(data.done.cards) ? data.done.cards.slice(0, 40).map((c) => ({ id: c.id, emoji: c.emoji, title: c.title, project: c.project, at: c.at })) : [] } : null, replies, instant);
    for (const t of Object.values(window.MuseTabs || {})) if (t && t.apply) t.apply(data, replies, instant);
    stateAt = str(data.hub && data.hub.activity && data.hub.activity.generated_at); paintFresh(); setStatus();
    setLookPrs(data.hub); paintPrsBadge(); if (!$('#prs').hidden) paintPrs();
    const arrived = first ? [] : [...items.keys()].filter((id) => !had.has(id));
    lastNew = arrived.length;
    if (lastNew) newSince = { n: lastNew, at: now() };
    for (const id of arrived) justIn.set(id, now());
    for (const [id, at] of justIn) if (!items.has(id) || now() - at > JUST_IN) justIn.delete(id);
    if (lastNew && tab === 'feed' && !riverNearTop()) feedAbove += lastNew;
    if (seenBefore === null) seenBefore = new Set(items.keys()); // the very first visit: nothing is "new" yet
    for (const id of items.keys()) if (!seenBefore.has(id)) newIds.add(id);
    try { localStorage.setItem('musefeed.seen', JSON.stringify([...new Set([...seenBefore, ...items.keys()])].slice(-800))); } catch { /* fine */ }
    const stamp = JSON.stringify([str(f.updated), [...items.keys()]]);
    if (feedStamp === null && back && back.order && typeof back.order === 'object') orderBy = Object.fromEntries(Object.entries(back.order).filter(([, v]) => typeof v === 'number')); // the page loaded a new version of itself: the same order as a moment ago
    else if (stamp !== feedStamp) orderBy = { ...prefs.weights }; // a new feed, or a fresh open: sorted by his taste as it is now
    feedStamp = stamp;
    if (instant) paint();
    else if (signature() === painted) setStatus(); // the same page: only the status line may have changed
    else if (tab !== 'feed') paint(); // the Feed is out of sight: drawn without a morph, so no tap waits on one
    else smooth(holdRiver(paint));
    paintNewPill();
  }
  // What just came in sits on top of the Feed for a while (ten minutes), however the taste order would rank it, so a
  // new card glides in at the top instead of landing somewhere in the middle where nobody sees it arrive.
  const justIn = new Map(); const JUST_IN = 10 * 60e3;
  let feedAbove = 0; // new cards that came in above him while he was scrolled down: "↑ N new"
  const riverNearTop = () => $('#river').getBoundingClientRect().top > -60;
  // A redraw while he's reading further down never moves what he's reading: the card at the top of the screen stays
  // exactly where it was, and whatever came in above it waits there for him.
  function holdRiver(fn) {
    return () => {
      if (tab !== 'feed' || riverNearTop()) { fn(); return; }
      const anchor = [...$('#river').children].find((n) => n.getBoundingClientRect().bottom > 0); // (cards are kept across redraws, so it's still there after)
      const y0 = anchor ? anchor.getBoundingClientRect().top : 0;
      fn();
      if (anchor && anchor.isConnected) scrollBy({ top: anchor.getBoundingClientRect().top - y0, behavior: 'instant' });
    };
  }

  // ---------- the live label ----------
  // Live whenever the page is in touch with its API, which is every time he comes back, every minute while it's
  // open, and whenever he pulls down: it never says "from 1:12pm · 4h ago" any more (Moo, Nov 29: "I hate seeing it
  // say 3h ago like what, it's an rss feed it should be always live and flowing"). It says when it last checked and
  // what that brought. When Muse OS last freshened the picks shows up in "What matters right now", and Fresh feed
  // is the one button that asks Muse OS for a new set.
  let statusNote = ''; let wordTimer = null;
  const refreshing = () => replies.some((r) => r.item === 'refresh' && r.state !== 'done' && r.atMs > now() - 15 * 60e3 && r.atMs > updatedAt);
  const inApp = () => signedIn && !$('#app').hidden;
  // Honest freshness (Dec 20, 2026): the header says how old the DATA is (the Conductor state's own generated_at), in bands:
  // LIVE under 5 min, "data N min old" to 30, STALE over 30 with a visible banner. No stamp reads "freshness unknown", never LIVE.
  let stateAt = '';
  function paintFresh() {
    const ui = window.MuseUI; const line = $('#fresh-line'); const wrap = $('#stale-wrap');
    if (!ui || !ui.freshness || !line || !wrap) return;
    // This stamp is the needs-you list's, so it is judged by that list's own beat (hub.js LIST_STALE_MIN), not the 30 minutes
    // of a snapshot rewritten every few minutes: by that line the banner sat on every tab for most of every day.
    const f = ui.freshness(everLoaded ? stateAt : '', Date.now(), ui.LIST_STALE_MIN);
    const bad = everLoaded && (f.band === 'stale' || f.band === 'unknown');
    line.textContent = everLoaded ? f.label : '';
    line.dataset.band = everLoaded ? f.band : 'none';
    // Today and Agents print this same age, from this same stamp, right under the header (the Hub's chip or its one late
    // sentence, the agents' tag and note), and Queue prints the age of its own, different data. So on those views this line
    // and this banner both stand down: one statement of age per screen, never two that disagree (Dec 30, 2026: the banner
    // said "52 minutes old" over a Queue chip that said LIVE and an agents' tag that said 5 minutes).
    const own = ['hub', 'conductor', 'queue'].includes($('#tabs').dataset.tab);
    line.hidden = own;
    if (bad) $('#stale-banner').textContent = f.band === 'unknown' ? 'The Muse OS data has no update time, so it may be old.' : `The Muse OS data is ${ui.span(f.ageMin)} old, so some of this may have moved.`;
    reveal(wrap, bad && !own);
  }
  setInterval(() => { paintFresh(); setStatus(); }, 20e3);
  function setStatus() {
    if (morphing) { const vt = morphing; vt.finished.then(() => setStatus(), () => setStatus()); return; } // after the cards land
    let mode = 'off'; let label = statusNote;
    if (!label) {
      if (!signedIn) label = 'Waking up';
      else if (!live) label = navigator.onLine === false ? 'Offline · your last feed' : everLoaded ? 'Reconnecting…' : 'Opening your feed';
      else {
        mode = 'live';
        const brought = newSince.n && now() - newSince.at < 90e3;
        // "Live" is the data's claim, not the connection's: when the state behind the page isn't under 5 minutes old the
        // line says "Synced" (the page did reach the API), so it never says LIVE above a STALE label (Dec 20, 2026).
        const lead = window.MuseUI && window.MuseUI.freshness && window.MuseUI.freshness(stateAt).band === 'live' ? 'Live' : 'Synced';
        // The views that print the age of their own data (the Hub's chip, the agents' tag, the Queue's line) keep only the
        // word up here: "just now" beside "data 4 min old" read as two ages for one page (Dec 30, 2026).
        const ownAge = ['hub', 'conductor', 'queue'].includes($('#tabs').dataset.tab);
        label = syncing ? `${lead} · checking…` : refreshing() ? `${lead} · fresh one coming` : brought ? `${lead} · ${newSince.n} new` : ownAge ? lead : !syncedAt || now() - syncedAt < 60e3 ? `${lead} · just now` : `${lead} · ${ago(syncedAt)}`;
      }
    }
    $('#statusline').dataset.mode = mode;
    $('#pulse').classList.toggle('off', mode !== 'live');
    label = fitWords($('#statusline'), $('#statusline').parentElement.clientWidth - 14, shortForms(label)); // (its room is the greeting's width; the dot and its gap take 14px)
    morphText($('#status'), label);
    const btn = $('#refresh'); const coming = signedIn && refreshing();
    for (const n of [btn, $('#inbox-btn'), $('#prs-btn')]) { if (inApp()) showSoftly(n); else hideSoftly(n); } // they leave with a small exit too
    if (inApp()) { if ($('#tabs').hidden) { showSoftly($('#tabs')); requestAnimationFrame(() => placeThumb()); } } else hideSoftly($('#tabs'));
    btn.classList.toggle('coming', coming);
    btn.disabled = coming;
    btn.setAttribute('aria-label', coming ? 'A fresh feed is on its way' : 'Fresh feed');
    // While "On its way…" folds back into the sparkle its words stay put; they change once they're out of sight.
    clearTimeout(wordTimer);
    if (coming) morphText($('#refresh-t'), 'On its way…');
    else wordTimer = setTimeout(() => morphText($('#refresh-t'), 'Fresh feed', true), 460);
    paintBadge();
  }
  $('#statusline').addEventListener('click', () => { if (signedIn) syncNow(); }); // a tap checks again, at once (no Muse OS)

  // ---------- render ----------
  const FILTERS = [['all', 'Everything'], ['apps', 'Muse apps'], ['shelf', 'My shelf'], ['world', 'World'], ['day', 'My day'], ['agents', 'Agents'], ['mail', 'Mail']];
  function inFilter(it) {
    if (filter === 'all') return true;
    if (filter === 'apps') return it.source === 'muse' || it.source === 'feedback' || it.kind === 'mail-app';
    if (filter === 'day') return it.source === 'cal' || it.source === 'vault';
    return it.source === filter;
  }
  function score(it) {
    const hours = Math.max(0, (now() - it.time) / 36e5);
    const fresh = justIn.has(it.id) ? 6 * (1 - (now() - justIn.get(it.id)) / JUST_IN) : 0; // (fades out over the ten minutes)
    return kindInfo(it.kind).base + Number(orderBy[it.kind] || 0) * 1.5 + (it.hot ? 3 : 0) + (newIds.has(it.id) ? 1 : 0) - hours / 10 + Math.max(0, fresh);
  }
  // A skinny window shows whole words up top instead of cut ones (Moo, Dec 1: "all i even see is M... and LI..."):
  // the longest form that fits, so "Morning, Moo" becomes "Morning" and "Live · just now" becomes "Live" only
  // when there isn't room. Measured in the line's own font, again whenever its room changes.
  function fitWords(holder, room, options) {
    if (!(room > 0)) return options[0]; // (not on screen yet: the long form, checked again once it is)
    const probe = el('span', { class: 'probe', 'aria-hidden': 'true' });
    holder.append(probe);
    let pick = options[options.length - 1];
    for (const t of options) { probe.textContent = t; if (probe.getBoundingClientRect().width <= room + 0.5) { pick = t; break; } }
    probe.remove();
    return pick;
  }
  let hello = ''; let helloFull = '';
  function greet(instant = false) {
    const h = new Date().getHours();
    const part = h < 5 ? 'Up late' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening';
    helloFull = `${part}, Moo`;
    const h1 = $('#greet').parentElement;
    hello = fitWords(h1, h1.clientWidth, [helloFull, part]);
    morphText($('#greet'), hello, instant); // rolls in (boot() says the first hello), and rolls over when the time of day changes
  }
  setInterval(() => greet(), 600000);
  // The live line's shorter forms, longest first: "Live · 3 new", then "3 new" (what happened beats "Live"), then
  // "Live". A plain time ("Live · 2 min ago") goes straight to "Live".
  const shortForms = (label) => {
    const [head, ...rest] = label.split(' · '); const tail = rest.join(' · ');
    const out = [label];
    if (tail && (head === 'Live' || head === 'Synced') && !/^just now$|ago$|^yesterday$/.test(tail)) out.push(tail.charAt(0).toUpperCase() + tail.slice(1));
    if (tail) out.push(head);
    if (label === 'Opening your feed') out.push('Opening');
    return out;
  };
  if ('ResizeObserver' in window) {
    let roomWas = 0;
    new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      if (!w || w === roomWas) return;
      roomWas = w;
      if (hello) greet();
      setStatus();
    }).observe($('.hello'));
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (hello) greet(); setStatus(); });
  // The Say box's hint, shorter where its long one would wrap out of sight.
  const narrowSay = matchMedia('(max-width: 400px)');
  const sayHint = () => { $('#say-text').placeholder = narrowSay.matches ? 'Say something…' : 'Say something to Muse OS…'; };
  sayHint();
  if (narrowSay.addEventListener) narrowSay.addEventListener('change', sayHint);

  // Links in Muse OS's answers become small buttons with plain names (Moo, Nov 24: "make the buttons look nice").
  const LINK_NAMES = [
    [/^https:\/\/claude\.ai\/artifact\/Ec7qxUtGKUXcsnWjycF6G6/, () => '📱 PR Hub'],
    [/^https:\/\/claude\.ai\/artifact\/9NXgcmqDfNv1JH8hDWhdzT/, () => '📱 PRs page'],
    [/^https:\/\/claude\.ai\/artifact\//, () => '📱 Open page'],
    [/^https:\/\/claude\.ai\/code\//, () => '💬 Open chat'],
    [/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)/, (m) => `GitHub #${m[1]}`],
    [/^https:\/\/github\.com\//, () => 'GitHub'],
    [/^https:\/\/muselabs\.app\/feed/, () => 'Muse Feed'],
  ];
  const linkName = (u) => {
    for (const [re, name] of LINK_NAMES) { const m = re.exec(u); if (m) return name(m); }
    try { return `${new URL(u).hostname.replace(/^www\./, '')} ↗`; } catch { return 'Open ↗'; }
  };
  const pill = (u, name) => el('a', { class: 'pill', href: u, target: '_blank', rel: 'noopener noreferrer', text: name || linkName(u) });
  function rich(text) {
    const out = []; const s = str(text); let last = 0; let m;
    const re = /(?:https:\/\/|\b(?=(?:claude\.ai|github\.com|muselabs\.app)\/))[^\s<>"']+/g;
    while ((m = re.exec(s))) {
      const raw = m[0].replace(/[.,;:!?)\]]+$/, '');
      const u = raw.startsWith('https://') ? raw : `https://${raw}`;
      // "PR Hub https://…" would say it twice once the link is a button, so the word in front goes.
      const before = s.slice(last, m.index).replace(/(?:📱\s*)?\b(?:PR Hub|PRs page|GitHub(?: PR)?)\s*:?\s*$/i, '');
      if (before) out.push(before);
      out.push(pill(u));
      last = m.index + raw.length; re.lastIndex = last;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }
  // A card's own buttons send words to Muse OS as Moo's own, and a card's text can come from anywhere (a headline,
  // a mail subject, someone's feedback). So the page only shows a button whose words are exactly a shape it
  // knows, and the button's name and the question it asks are the page's own, never the card's.
  // A new kind of button gets added here and in the vault's scripts/feed.py, which writes the cards and checks
  // the very same shape. Merge is only ever for one of Moo's own repos: "Merge jasonmuse/<repo>#<number>".
  // A Social Hub card's two (Moo, Nov 30: "There should be a link to it so I can ok it and mark it as done on this
  // card !"): "OK post <id>" OKs that post, so the 📣 chat puts it in Buffer, and "Done post <id>" marks it done
  // (a post of his own goes up as posted). Either way the 📣 chat answers on the card.
  const ACTIONS = [
    // (Nov 30: Merge no longer sends words to Muse OS. It merges straight from here, like the PRs panel, so a merge
    // costs no usage: the same confirm sheet and the same passkey.)
    { re: /^Merge jasonmuse\/([A-Za-z0-9._-]{1,100})#([0-9]{1,6})$/, label: '✅ Merge', title: (m) => `Merge ${m[1]} #${m[2]}?`, direct: (m) => ({ repo: m[1], number: Number(m[2]) }) },
    { re: /^OK post ([a-z0-9][a-z0-9-]{1,39})$/, label: '✅ OK it', title: () => 'OK this post?' },
    { re: /^Done post ([a-z0-9][a-z0-9-]{1,39})$/, label: '✓ Done', title: () => 'Mark this post done?' },
  ];
  function knownAction(a) {
    const text = str(a && a.text);
    for (const shape of ACTIONS) { const m = shape.re.exec(text); if (m) return { text, label: shape.label, title: shape.title(m), direct: shape.direct ? shape.direct(m) : null }; }
    return null;
  }
  const acting = new Set(); // cards with a button's words on their way

  // Pictures live in the vault (Notes/Muse Feed/pictures/); the API hands them over only to Moo.
  const PIC = /^pictures\/[A-Za-z0-9._-]{1,120}\.(jpe?g|png|webp|gif)$/;
  const picUrl = (p) => (str(p).startsWith('/feed/api/') ? p : `/feed/api/picture?path=${encodeURIComponent(p)}`);
  // A picture's frame shimmers until the picture has arrived, then it fades in. The cards are drawn again at
  // every update, so a picture that has arrived once shows at once after that (no fading in over and over).
  const arrived = new Set();
  // A Social Hub card's picture is the post itself, so it shows wide enough to read (Moo, Nov 30: "And a thumbnail
  // so I can see it !"); a tap still opens it big.
  function thumbs(paths, wide) {
    const list = arr(paths).filter((p) => PIC.test(p));
    if (!list.length) return null;
    return el('div', { class: `thumbs${wide ? ' wide' : ''}` }, list.map((p, i) => {
      const here = arrived.has(p);
      const frame = el('button', { type: 'button', class: `thumb${here ? '' : ' wait'}`, 'aria-label': 'Open the picture', onclick: () => openLightbox(list, i) },
        el('img', {
          src: picUrl(p), alt: '', loading: 'lazy', decoding: 'async', class: here ? 'in' : null,
          onload: (e) => { arrived.add(p); e.currentTarget.classList.add('in'); frame.classList.remove('wait'); },
          onerror: () => frame.classList.remove('wait'),
        }));
      return frame;
    }));
  }

  // ---------- talk: your words and Muse OS's answers ----------
  const byTime = (a, b) => a.atMs - b.atMs;
  const answeredMs = (r) => Date.parse(r.answeredAt) || 0;
  const lastActive = (r) => Math.max(r.atMs, answeredMs(r));
  // A back-and-forth stays open while it's going and for 12 hours after its answer; older ones fold behind
  // "earlier (N)" (Moo, Nov 25: "when do the old msgs get sorted and moved on like im kinda just adding on to one
  // long thread when i just want a spot to ptut a comment atm").
  const current = (r) => (r.state !== 'done' && now() - r.atMs < 3 * 864e5) || now() - lastActive(r) < 12 * HOUR;
  // A line that hasn't been on screen yet eases in by itself: the page's morph is skipped while there are words
  // in a box, and an answer that lands just then shouldn't pop.
  const said = new Set();
  const landing = (key) => { if (said.has(key)) return ''; said.add(key); return ' land'; };
  const youNode = (r) => el('li', { class: `you${landing(`you:${r.id}`)}` },
    el('span', { class: 'sr', text: 'You: ' }), r.text ? el('span', { class: 'words', text: r.text }) : null, thumbs(r.pictures),
    el('span', { class: 'when', text: when(r.atMs) }));
  const waitWords = (r) => (r.state === 'working' ? 'Muse OS is on it…'
    : r.state === 'done' ? 'Done.'
      : r.pinged === false ? `Saved. Muse OS sees it at the next check (${nextCheck()}).`
        : `Sent to Muse OS ${ago(r.atMs)} · the answer is on its way`);
  function answerNode(r) {
    if (r.state === 'done' && (r.note || arr(r.notePictures).length)) {
      const t = answeredMs(r);
      return el('li', { class: `os${landing(`os:${r.id}`)}` },
        el('span', { class: 'os-k' }, el('b', { text: 'Muse OS' }), t ? el('span', { class: 'when', text: when(t) }) : null),
        r.note ? el('span', { class: 'words' }, ...rich(r.note)) : null, thumbs(r.notePictures));
    }
    // The words sit in a span of their own so the waiting glow (on the span) and the line's entrance (on the
    // line) are on different elements: two animations of opacity on one element can't be handed to the
    // compositor, and the page then animated the glow itself, frame by frame, for as long as an answer took.
    return el('li', { class: `wait-li${r.state === 'working' ? ' working' : ''}${r.state !== 'done' ? ' waiting' : ''}${landing(`wait:${r.id}:${r.state}`)}` }, el('span', { class: 'glow', text: waitWords(r) }));
  }
  const exchange = (r) => [youNode(r), answerNode(r)];
  const replyBtn = (target, prev) => el('div', { class: 'thread-act' },
    el('button', { type: 'button', class: 'replybtn', onclick: () => openReply(target, prev || null), text: '↩ reply' }));
  // A fold that opens its own space (and stays open across repaints until Moo closes it).
  let foldN = 0;
  function fold(key, label, content, kind = 'earlier') {
    const id = `fold-${++foldN}`; const on = openFolds.has(key);
    const inner = el('div', { class: 'fold-in', inert: !on }, content);
    const body = el('div', { class: `fold${on ? ' open' : ''}`, id }, inner);
    const btn = el('button', {
      type: 'button', class: kind, 'aria-expanded': String(on), 'aria-controls': id,
      onclick: () => {
        const open = !openFolds.has(key);
        if (open) openFolds.add(key); else openFolds.delete(key);
        body.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open)); inner.inert = !open;
      },
    }, el('span', { class: 'chev-s', 'aria-hidden': 'true' }), el('span', { text: label }));
    return [btn, body];
  }
  // A thread on a card or on "What matters": only the latest exchange stays open (Moo, Nov 25: "this is like
  // incredibly long now and like a walll of text hard to read").
  function threadNode(list, { key, target, gate = false }) {
    const last = list[list.length - 1];
    const open = last && (!gate || current(last)) ? last : null;
    const earlier = open ? list.slice(0, -1) : list;
    return el('div', { class: 'thread' },
      earlier.length ? fold(key, `earlier (${earlier.length})`, el('ul', { class: 'talk' }, earlier.flatMap(exchange))) : null,
      open ? el('ul', { class: 'talk' }, exchange(open)) : null,
      target ? replyBtn(target, open) : null);
  }
  const aboutBase = (r) => str(r.about).replace(/ · follow-up to:[\s\S]*$/, '');
  const aboutLabel = (r) => (r.item === 'feed' ? 'To Muse OS' : r.item === 'refresh' ? 'Fresh feed' : aboutBase(r).replace(/^\[[^\]]*\]\s*/, ''));
  const talkTarget = (r) => ({ id: r.item, title: aboutLabel(r), about: aboutBase(r) });
  const gistTarget = () => ({ id: 'gist', title: `What matters right now: ${matters}`, tag: 'The gist' });
  function paintGist() {
    // Read it to me sits in this panel's head, so the panel stays up whenever there's something to read,
    // even on a feed with no summary (Codex's note on #7).
    $('#gist').hidden = !(matters || (synth && items.size));
    $('#gist-text').replaceChildren(...(matters ? rich(matters) : ['Nothing pressing right now.']));
    $('#gist-k').textContent = updatedAt ? `What matters right now · ${when(updatedAt)}` : 'What matters right now';
    const list = replies.filter((r) => r.item === 'gist').sort(byTime);
    $('#gist-talk').replaceChildren(threadNode(list, { key: 'gist', target: gistTarget(), gate: true }));
  }

  // ---------- the river ----------
  // A card's node is kept for as long as what it shows stays the same, and the next draw puts the very same
  // node back: nothing is built again, its pictures stay loaded, an open "earlier" stays open, a button keeps
  // its focus. Every draw used to throw all the cards away and build each one anew, so a 👍 (which
  // only moves a few cards) froze the page for a moment before anything moved.
  const kept = new Map(); // key → { key, sig, node, … }
  const keep = (key, sig, build) => {
    let c = kept.get(key);
    if (!c || c.sig !== sig) { c = { key, sig, ...build() }; kept.set(key, c); }
    return c;
  };
  function itemNode(it, talk) {
    const more = el('button', { type: 'button', title: `More ${kindInfo(it.kind).label}`, onclick: (e) => teach(it.kind, +1, e.currentTarget), text: '👍 more' });
    const less = el('button', { type: 'button', title: `Less ${kindInfo(it.kind).label}`, onclick: (e) => teach(it.kind, -1, e.currentTarget), text: '👎 less' });
    const node = el('li', { class: `m node${it.hot ? ' hot' : ''}`, 'data-id': it.id, 'data-vt': vtName(it.id), style: `--dot:${(SOURCES[it.source] || SOURCES.vault).dot}` },
      el('div', { class: 'm-head' },
        el('span', { class: 'tag', text: it.tag || (SOURCES[it.source] || SOURCES.vault).label }),
        newIds.has(it.id) ? el('span', { class: 'new', text: 'new' }) : null,
        el('span', { 'data-t': String(it.time), text: ago(it.time) }),
        it.by ? el('span', { text: `· ${it.by}` }) : null),
      el('p', { class: 'm-title', text: it.title }),
      it.detail || it.link ? el('p', { class: 'm-detail' }, it.detail || '', it.link ? [it.detail ? ' ' : '', el('a', { href: it.link, target: it.link.startsWith('https://') ? '_blank' : null, rel: it.link.startsWith('https://') ? 'noopener noreferrer' : null, text: it.linkText || 'Open ↗' })] : null) : null,
      it.links.length ? el('div', { class: 'pills' }, it.links.map((l) => pill(l.url, l.label))) : null,
      thumbs(it.pictures, it.source === 'social'),
      it.actions.length ? el('div', { class: 'acts' }, it.actions.map((a) => el('button', { type: 'button', class: 'actbtn', disabled: acting.has(it.id), onclick: (e) => runAction(it, a, e.currentTarget), text: a.label }))) : null,
      el('div', { class: 'm-act' },
        more, less,
        el('button', { type: 'button', onclick: () => openReply(it), text: '↩ reply' })),
      talk.length ? threadNode(talk, { key: `item:${it.id}`, target: it }) : null);
    return { node, more, less, kind: it.kind };
  }
  // 👍 is lit while he wants more of a kind, 👎 while he wants less.
  const lit = (c) => { c.more.setAttribute('aria-pressed', String(weight(c.kind) > 0)); c.less.setAttribute('aria-pressed', String(weight(c.kind) < 0)); };
  // "On your shelf" and "Coming up" ride in the river now, a few cards down, so the feed comes first
  // (Moo, Nov 25: "look how much shi in the way before we can even get to the feed ?").
  const stripAt = new Map(); // how far each sideways strip has been scrolled
  const stripNode = (name, label, dot, data, kid) => keep(`strip:${name}`, JSON.stringify(data), () => ({
    node: el('li', { class: 'node strip-node', 'data-vt': name, style: `--dot:${dot}` },
      el('div', { class: 'm-head' }, el('span', { class: 'tag', text: label })),
      el('div', { class: 'strip', 'aria-label': label, onscroll: (e) => stripAt.set(label, e.currentTarget.scrollLeft) }, data.map(kid))),
  }));
  function nextStrip() {
    const soon = events.filter((e) => e.end > now()).slice(0, 6);
    if (!soon.length) return null;
    const day = (e) => (sameDay(e.start, now()) ? 'today' : dayName(e.start).toLowerCase());
    return stripNode('next-strip', 'Coming up', 'var(--sky)', soon.map((e) => [`${day(e)} · ${e.allDay ? 'all day' : clock(e.start)}`, e.title]),
      ([t, title]) => el('div', { class: 'ev' }, el('div', { class: 't', text: t }), el('div', { class: 'n', text: title, title })));
  }
  function shelfStrip() {
    if (!shelfNow.length) return null;
    return stripNode('shelf-strip', 'On your shelf', 'var(--amber)', shelfNow.slice(0, 12), (s) => el(s.id ? 'a' : 'div', s.id
      ? { class: 'ev shelf', href: shelfHref(s.id), target: IOS ? null : '_blank', rel: IOS ? null : 'noopener noreferrer', title: `Open ${s.title} in Muse Shelf`, 'aria-label': `${s.title}, open in Muse Shelf` }
      : { class: 'ev shelf', title: s.title },
      el('div', { class: 't', text: s.label }), el('div', { class: 'n', text: s.title }),
      s.pct != null ? el('div', { class: 'bar' }, el('span', { style: `width:${Math.max(3, Math.min(100, s.pct))}%` })) : null));
  }
  // Only what's on or near the screen gets its own morph layer (its name is kept in data-vt); cards far away
  // simply cross-fade with the page. So a long feed morphs as quickly as a short one: with every card a layer,
  // 80 cards took more than twice as long as 8, and taps wait for a morph.
  const nearby = canMorph && 'IntersectionObserver' in window ? new IntersectionObserver((seen) => {
    for (const e of seen) e.target.style.viewTransitionName = e.isIntersecting ? e.target.dataset.vt : '';
  }, { rootMargin: '100% 0px' }) : null;
  const watched = new Set();
  function nameNear(nodes, boxes) {
    if (!canMorph) return;
    const tall = innerHeight; const here = new Set(nodes);
    for (const n of watched) if (!here.has(n)) { watched.delete(n); nearby.unobserve(n); }
    nodes.forEach((n, i) => {
      if (!n.dataset.vt) return;
      const name = !nearby || (boxes[i].bottom > -tall && boxes[i].top < 2 * tall) ? n.dataset.vt : '';
      if (n.style.viewTransitionName !== name) n.style.viewTransitionName = name;
      if (nearby && !watched.has(n)) { watched.add(n); nearby.observe(n); } // and it keeps up as he scrolls
    });
  }
  // Which of these can stay where they are? The longest run that's already in the right order (the places are
  // each node's place now, -1 for one that isn't in the list yet); only the others have to be moved.
  function inOrder(places) {
    const tails = []; const before = places.map(() => -1);
    places.forEach((v, i) => {
      if (v < 0) return;
      let lo = 0; let hi = tails.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (places[tails[mid]] < v) lo = mid + 1; else hi = mid; }
      before[i] = lo ? tails[lo - 1] : -1; tails[lo] = i;
    });
    const stay = new Set();
    for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = before[i]) stay.add(i);
    return stay;
  }
  // Puts the river in this order and touches only what has to move. A node that's moved keeps what it was
  // doing where the browser can do that (moveBefore); elsewhere its entrance is taken off first, so being
  // put back in doesn't play it a second time.
  function arrange(river, want) {
    const wanted = new Set(want);
    for (const n of [...river.children]) if (!wanted.has(n)) n.remove();
    const place = new Map([...river.children].map((n, i) => [n, i]));
    const stay = inOrder(want.map((n) => (place.has(n) ? place.get(n) : -1)));
    let next = null;
    for (let i = want.length - 1; i >= 0; i -= 1) {
      const n = want[i];
      if (!stay.has(i)) {
        let moved = false;
        if (n.parentNode === river && river.moveBefore) { try { river.moveBefore(n, next); moved = true; } catch { /* the plain way, then */ } }
        if (!moved) {
          if (been.has(n)) { n.classList.remove('arrive'); n.style.animationDelay = ''; for (const l of n.querySelectorAll('.land')) l.classList.remove('land'); }
          river.insertBefore(n, next);
        }
      }
      next = n;
    }
  }
  const been = new WeakSet(); // nodes that have been in the river before
  // On a fresh open the cards he can see come first and the rest follow in the next moments, a handful at a
  // time: the feed is on screen sooner, and the page is never held up building a long feed in one go. (Not
  // after a reload, or when the page loads a new version of itself: then it goes back to where it was
  // scrolled to, and needs its whole length for that.)
  const FIRST = 12; const MOST = 80;
  let upTo = MOST; let filling = 0;
  function paintRiver() {
    const all = [...items.values()].filter((it) => !muted(it.kind) && inFilter(it)).sort((a, b) => score(b) - score(a)).slice(0, MOST);
    const list = all.slice(0, upTo);
    const today = new Date(now()).toDateString(); // (a time reads "2:04pm" on its day and "Tue 2:04pm" after)
    const talkOf = new Map();
    for (const r of replies) { if (!talkOf.has(r.item)) talkOf.set(r.item, []); talkOf.get(r.item).push(r); }
    const card = (it) => {
      const talk = (talkOf.get(it.id) || []).sort(byTime);
      // everything a card is drawn from: when this is the same as last time, so is the card
      const c = keep(`item:${it.id}`, JSON.stringify([it, newIds.has(it.id), acting.has(it.id), talk.length ? today : 0, talk.map((r) => [replySig(r), r.state === 'done' ? 0 : waitWords(r)])]), () => itemNode(it, talk));
      lit(c); // (a 👍 changes this on every card of its kind: set here, so none of them is built again for it)
      return c;
    };
    // Each strip sits after that many cards: the matching view puts its own strip first.
    // Live now (the freshest headlines from the Stream) leads Everything and World, so the feed is never just the
    // last check's (Moo, Nov 29: "it should be always live and flowing").
    const spots = filter === 'day' ? [[0, nextStrip()], [3, shelfStrip()]] : filter === 'shelf' ? [[0, shelfStrip()], [3, nextStrip()]]
      : filter === 'world' ? [[0, liveStrip()]] : filter === 'all' ? [[0, liveStrip()], [2, nextStrip()], [5, shelfStrip()]] : [[2, nextStrip()], [5, shelfStrip()]];
    const waiting = spots.filter(([, c]) => c);
    const out = [];
    const place = (n) => { while (waiting.length && waiting[0][0] <= n) out.push(waiting.shift()[1]); };
    list.forEach((it, i) => { place(i); out.push(card(it)); });
    place(Infinity);
    for (const key of kept.keys()) if (key.startsWith('item:') && !items.has(key.slice(5))) kept.delete(key); // (cards of things that are gone)
    if (!list.length) {
      const empty = items.size === 0;
      out.push({ node: el('li', { class: 'empty' },
        el('b', { text: empty ? (live ? 'Nothing here yet' : 'Your feed is waking up') : 'All quiet here' }),
        empty ? 'Muse OS fills this at its next check, or tap Fresh feed to ask for one now.' : 'Nothing in this view right now. Try Everything.') });
    }
    const river = $('#river'); const nodes = out.map((c) => c.node);
    const back = nodes.filter((n) => been.has(n) && n.parentNode !== river); // kept from an earlier view, and back now
    const held = document.activeElement;
    arrange(river, nodes);
    if (held && held !== document.activeElement && river.contains(held)) held.focus({ preventScroll: true }); // (a card moved the plain way drops the focus: handed back)
    for (const n of back) for (const t of n.querySelectorAll('[data-t]')) t.textContent = ago(+t.dataset.t);
    // Things that are new rise in, one after the other, but only the ones he can see: a card far below the
    // screen has nobody to arrive for. And every place is read first, in one go, before anything is changed,
    // so the page is laid out once (it used to be laid out again for each card).
    const arriving = reduced ? [] : out.filter((c) => c.key && !shown.has(c.key));
    for (const c of out) if (c.key) shown.add(c.key);
    const boxes = canMorph || arriving.length ? nodes.map((n) => n.getBoundingClientRect()) : null;
    // The sideways strips keep their place across a redraw: a 👍 on some card shouldn't throw the shelf back to its start.
    const strips = [...river.querySelectorAll('.strip')].map((strip) => [strip, stripAt.get(strip.getAttribute('aria-label')) || 0]).filter(([strip, x]) => x && strip.scrollLeft !== x);
    for (const [strip, x] of strips) strip.scrollLeft = x;
    nameNear(nodes, boxes);
    let nth = 0;
    for (const c of arriving) {
      const box = boxes[out.indexOf(c)];
      if (box.bottom <= 0 || box.top >= innerHeight) continue;
      c.node.style.animationDelay = `${Math.min(nth, 10) * 60}ms`; c.node.classList.add('arrive'); nth += 1;
    }
    for (const n of nodes) been.add(n);
    if (list.length === all.length) upTo = MOST;
    else if (!filling) filling = requestAnimationFrame(() => setTimeout(() => { filling = 0; upTo += 16; paintRiver(); }, 0));
  }
  function paintFilters() {
    $('#filters').replaceChildren(...FILTERS.map(([k, label]) => el('button', {
      type: 'button', 'aria-pressed': String(filter === k), text: label,
      onclick: () => {
        filter = k; try { localStorage.setItem('musefeed.filter', k); } catch { /* fine */ }
        if (scrollY < innerHeight) upTo = FIRST; // (the chips are at the top, so a long view comes in the same way a fresh open does)
        smooth(paint, false, true);
      },
    })));
  }
  function paint() {
    painted = signature();
    paintFilters();
    paintGist();
    paintRiver();
    paintPeek(); paintBadge();
    if (!$('#inbox').hidden) { paintInbox(); seeSoon(); }
    paintTopics(); if (tab === 'stream') streamSync();
    const mutedKinds = Object.keys(prefs.weights).filter(muted);
    $('#muted').hidden = !mutedKinds.length;
    $('#muted').replaceChildren(...(mutedKinds.length ? ['Hidden for you:', ...mutedKinds.map((k) => el('button', {
      type: 'button', text: `${kindInfo(k).label} · show again`,
      onclick: () => { prefs.weights[k] = 0; savePrefs(); smoothPaint(); toast(`${kindInfo(k).label} are back`); },
    }))] : []));
    $('#read').hidden = !(synth && (items.size || matters));
    setStatus();
  }
  // The Stream's times count by the second (Moo, Dec 1: "can I not get things like by the second … the times could
  // be code so they're legit rolling up"): "42s ago", "4m 12s ago", then "2h ago". Only the digits that change roll
  // up, and only for what's on screen; nothing ticks while the page is hidden.
  function rollTo(node, text) {
    const old = node.textContent;
    if (old === text) return;
    if (reduced || document.hidden || !node.isConnected) { node.textContent = text; return; }
    const pad = text.length - old.length; // right-aligned: "9s" → "10s" rolls the digits that moved
    node.replaceChildren(...[...text].map((ch, i) => {
      const was = old[i - pad];
      return ch === was ? ch : el('span', { class: 'tick-ch roll', text: ch });
    }));
  }
  const onScreen = new IntersectionObserver((list) => { for (const e of list) e.target.classList.toggle('onscreen', e.isIntersecting); });
  setInterval(() => {
    if (document.hidden) return;
    for (const s of document.querySelectorAll('[data-live]')) {
      if (!s.dataset.watched) { s.dataset.watched = '1'; onScreen.observe(s); }
      const text = agoLive(+s.dataset.live);
      if (s.classList.contains('onscreen')) rollTo(s, text); else if (s.textContent !== text) s.textContent = text;
    }
  }, 1000);
  setInterval(() => {
    for (const s of document.querySelectorAll('[data-t]')) s.textContent = ago(+s.dataset.t);
    if (signedIn) { setStatus(); paintPeek(); }
  }, 30000);

  // ---------- 👍 / 👎 ----------
  // The cards stay where they are: the button lights (on every card of that kind), a word or two rises from it,
  // and the taste is saved. Only when a kind is turned all the way down do its cards leave, right away.
  function teach(kind, delta, btn) {
    const hidden = muted(kind);
    prefs.weights[kind] = Math.max(-3, Math.min(5, weight(kind) + delta));
    savePrefs();
    if (muted(kind) !== hidden) { smoothPaint(); toast(`${muted(kind) ? 'Hidden' : 'Back'}: ${kindInfo(kind).label}`); return; }
    for (const c of kept.values()) if (c.kind === kind) lit(c);
    painted = signature(); // (what's on screen is up to date: the next answer from the API has nothing to redraw)
    const w = weight(kind);
    if (btn) tapWord(btn, w === 0 ? 'Back to usual' : delta > 0 ? (w > 0 ? 'More like this' : 'A little more') : (w < 0 ? 'Fewer like this' : 'A little fewer'));
  }
  // A word or two rises from the button that was pressed, and fades: the answer is where the finger is.
  function tapWord(btn, words) {
    for (const old of btn.querySelectorAll('.tapword')) old.remove();
    const note = el('span', { class: 'tapword', 'aria-hidden': 'true', text: words });
    btn.append(note);
    const gone = () => note.remove();
    note.addEventListener('animationend', gone); setTimeout(gone, 2000); // (with Reduce Motion nothing plays, so the timer takes it away)
  }
  function savePrefs() {
    prefsDirty = true; savedPrefs(prefs.weights);
    clearTimeout(prefsTimer); prefsTimer = setTimeout(() => flushPrefs(), 4000);
  }
  async function flushPrefs(keepalive = false) {
    clearTimeout(prefsTimer);
    if (!prefsDirty || !signedIn) return;
    const r = await api('prefs', { method: 'POST', body: { weights: prefs.weights }, keepalive });
    if (r.status === 200) prefsDirty = false;
  }
  addEventListener('pagehide', () => { flushPrefs(true); });

  // ---------- pictures to send: 📎, paste, or drop; shrunk to 1600 px as a JPEG before they go ----------
  const MAX_PICS = 4;
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round(img.naturalWidth * scale)); const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
      if (!blob) throw new Error('no picture');
      const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
      return { data, preview: URL.createObjectURL(blob) };
    } finally { URL.revokeObjectURL(url); }
  }
  function picker({ wrap, list, button, input, zone, field, onChange }) {
    const p = { items: [] };
    // Each preview keeps its own node: a new one rises in, one taken away folds out of the row, the rest stay put.
    const leave = (a, softly) => {
      const node = a.node; a.node = null;
      const gone = () => { if (node) node.remove(); URL.revokeObjectURL(a.preview); };
      if (!node || !softly || reduced) return gone();
      node.classList.add('leaving'); node.inert = true; setTimeout(gone, 210);
    };
    p.paint = () => {
      reveal(wrap, p.items.length > 0);
      for (const a of p.items) {
        if (a.node) continue;
        a.node = el('div', { class: 'att-item' },
          el('img', { src: a.preview, alt: '' }),
          el('button', { type: 'button', 'aria-label': 'Remove this picture', text: '✕', onclick: () => { p.items = p.items.filter((x) => x !== a); leave(a, true); p.paint(); } }));
        list.append(a.node);
      }
      button.disabled = p.items.length >= MAX_PICS;
      if (onChange) onChange();
    };
    p.clear = () => { for (const a of p.items) leave(a, false); p.items = []; p.paint(); };
    p.add = async (files) => {
      const imgs = [...(files || [])].filter((f) => f && /^image\//.test(f.type));
      if (!imgs.length) return;
      for (const f of imgs) {
        if (p.items.length >= MAX_PICS) { toast(`Up to ${MAX_PICS} pictures at a time`); break; }
        try { p.items.push(await shrink(f)); } catch { toast('That picture couldn’t be read'); }
        p.paint();
      }
    };
    button.addEventListener('click', () => input.click());
    input.addEventListener('change', async (e) => { await p.add(e.target.files); e.target.value = ''; });
    field.addEventListener('paste', async (e) => {
      const files = e.clipboardData ? [...e.clipboardData.files] : [];
      if (files.some((f) => /^image\//.test(f.type))) { e.preventDefault(); await p.add(files); }
    });
    zone.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.items].some((i) => i.kind === 'file')) { e.preventDefault(); zone.classList.add('drop'); } });
    zone.addEventListener('dragleave', () => zone.classList.remove('drop'));
    zone.addEventListener('drop', async (e) => { zone.classList.remove('drop'); if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); await p.add(e.dataTransfer.files); } });
    return p;
  }

  function sendError(r) {
    if (r.status === 401) { closeSheet(); showGate('Your sign-in ran out. Sign in again, then send it.'); return ''; }
    if (r.status === 503 && r.data && r.data.error === 'vault_key') return 'Not sent: GitHub refused Muse Feed’s key, so it can’t save to your vault. Tell Muse OS in your Inbox.';
    if (r.status === 413 || (r.status === 400 && r.data && r.data.error === 'pictures')) return 'Not sent: a picture is too big or isn’t a picture. Try a smaller one.';
    if (r.status === 429) {
      const min = Math.max(1, Math.ceil((Number(r.data && r.data.wait) || 60) / 60));
      return `Not sent: that’s a lot in a short time, so Muse Feed is holding off. Try again in ${min < 2 ? 'a minute' : min < 90 ? `${min} minutes` : `about ${Math.round(min / 60)} hours`}.`;
    }
    return r.offline ? 'Not sent: you look offline. Try again in a moment.' : 'Not sent. Tap Send to try once more.';
  }
  function remember(reply) {
    if (!reply || !reply.id) return;
    const r = { ...reply, atMs: Date.parse(reply.at) || now() };
    mine.set(r.id, r);
    replies = [...replies.filter((x) => x.id !== r.id), r];
  }
  const SAY_ABOUT = 'Say something (the box at the top of Muse Feed)';
  const aboutFor = (it) => it.about || (it.id === 'feed' ? SAY_ABOUT
    : it.id === 'gist' ? `What matters right now: ${matters}`
      : `[${it.tag || (SOURCES[it.source] || SOURCES.vault).label}] ${it.title}${it.detail ? ` (${it.detail})` : ''}`);

  // ---------- Say something: its own spot for a new message (Moo, Nov 25: "i just want a spot to ptut a comment") ----------
  const sayText = $('#say-text'); let saying = false;
  // The box grows with the words (and eases back); inside a morph it takes its new height at once, so the
  // morph itself carries the change and nothing below lands late.
  function growSay(instant = false) {
    const from = sayText.offsetHeight;
    sayText.style.height = 'auto';
    const full = sayText.scrollHeight; const to = Math.min(Math.max(full, 36), 184);
    if (instant) sayText.style.transition = 'none';
    else { sayText.style.height = `${from}px`; void sayText.offsetHeight; }
    sayText.style.height = `${to}px`;
    sayText.style.overflowY = full > 184 ? 'auto' : 'hidden';
    if (instant) { void sayText.offsetHeight; sayText.style.transition = ''; }
  }
  function syncSay() {
    const has = !!sayText.value.trim() || sayPics.items.length > 0;
    $('#say-send').disabled = !has || saying;
    $('#say').classList.toggle('busy', saying);
  }
  const sayPics = picker({ wrap: $('#say-att-wrap'), list: $('#say-att'), button: $('#say-pic'), input: $('#say-file'), zone: $('#say-box'), field: sayText, onChange: syncSay });
  const enterSends = matchMedia('(hover: hover) and (pointer: fine)');
  sayText.addEventListener('input', () => { growSay(); syncSay(); reveal($('#say-err-wrap'), false); });
  sayText.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    if (e.metaKey || e.ctrlKey || (enterSends.matches && !e.shiftKey)) { e.preventDefault(); sendSay(); }
  });
  $('#say-send').addEventListener('click', () => sendSay());
  async function sendSay() {
    const words = sayText.value.trim();
    if (saying || (!words && !sayPics.items.length)) return;
    saying = true; syncSay(); sayText.readOnly = true; reveal($('#say-err-wrap'), false);
    const body = { item: 'feed', about: SAY_ABOUT, text: words };
    if (sayPics.items.length) body.pictures = sayPics.items.map((a) => ({ type: 'image/jpeg', data: a.data }));
    const r = await api('send', { method: 'POST', body });
    saying = false; sayText.readOnly = false;
    if (r.status === 200 && r.data && r.data.reply) {
      remember(r.data.reply);
      // The words fade out of the box as they land underneath it, and the box eases back to one line.
      smooth(() => { sayText.value = ''; sayPics.clear(); growSay(canMorph && !document.hidden); syncSay(); paint(); }, true);
      schedule();
      toast(r.data.pinged ? 'Sent. The answer lands in your inbox.' : `Saved. Muse OS sees it at the next check (${nextCheck()}).`);
      return;
    }
    syncSay();
    const msg = sendError(r);
    if (msg) { $('#say-err').textContent = msg; reveal($('#say-err-wrap'), true); }
  }

  // ---------- replies to Muse OS (the sheet) ----------
  let replyTarget = null; let followUp = null;
  const sheetPics = picker({ wrap: $('#sheet-att-wrap'), list: $('#sheet-att'), button: $('#sheet-pic'), input: $('#sheet-file'), zone: $('#sheet .sheet'), field: $('#sheet-text') });
  const sheetError = (text) => { if (text) $('#sheet-err').textContent = text; reveal($('#sheet-err-wrap'), !!text); };
  function openReply(it, prev) {
    replyTarget = it; followUp = prev || null;
    const tell = it.id === 'feed' && !prev;
    $('#sheet-title').textContent = tell ? 'Tell Muse OS' : it.ask ? 'Ask Muse OS about this' : 'Reply to Muse OS';
    $('#sheet-text').placeholder = it.ask ? 'What do you want to know? · is it worth reading · sum it up…' : 'I did this · this is wrong · more like this · remind me Friday…';
    $('#sheet-about').textContent = tell ? 'Anything at all: a task, a question, something for your feed, something that looks wrong. Pictures too.' : `About: ${it.title}`;
    $('#sheet-prev').hidden = !(prev && (prev.note || prev.text));
    if (prev) $('#sheet-prev').replaceChildren(el('b', { text: prev.note ? 'Muse OS' : 'You' }), ' ', ...(prev.note ? rich(prev.note) : [prev.text]));
    $('#sheet-text').value = ''; sheetError(''); sheetPics.clear();
    $('#sheet-send').disabled = false; morphText($('#sheet-send-t'), 'Send to Muse OS', true);
    showSoftly($('#sheet')); $('#sheet-text').focus();
  }
  const closeSheet = (then) => { hideSoftly($('#sheet'), () => { replyTarget = null; followUp = null; sheetPics.clear(); if (typeof then === 'function') then(); }); };
  $('#sheet-cancel').addEventListener('click', closeSheet);
  $('#sheet').addEventListener('click', (e) => { if (e.target === $('#sheet')) closeSheet(); });
  document.addEventListener('keydown', (e) => {
    if (!$('#confirm').hidden) { if (e.key === 'Escape') closeConfirm(); return; }
    if (!$('#prs').hidden && $('#sheet').hidden) { if (e.key === 'Escape') closePrs(); return; }
    if (!$('#ask').hidden) { if (e.key === 'Escape') answer(false); return; }
    if (!$('#lightbox').hidden) {
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') stepLightbox(-1);
      if (e.key === 'ArrowRight') stepLightbox(1);
      return;
    }
    if ($('#sheet').hidden) { if (!$('#inbox').hidden && e.key === 'Escape') closeInbox(); return; }
    if (e.key === 'Escape') closeSheet();
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('#sheet-send').click();
  });
  $('#sheet-send').addEventListener('click', async () => {
    const words = $('#sheet-text').value.trim(); const it = replyTarget;
    if (!it) return;
    if (!words && !sheetPics.items.length) { sheetError('Write something or add a picture first.'); return; }
    const btn = $('#sheet-send'); btn.disabled = true;
    const n = sheetPics.items.length;
    morphText($('#sheet-send-t'), n ? `Sending ${n > 1 ? `${n} pictures` : 'the picture'}…` : 'Sending…');
    let about = aboutFor(it);
    if (followUp && followUp.note) about = `${about.slice(0, 200)} · follow-up to: ${followUp.note.slice(0, 190)}`;
    const body = { item: it.id, about: about.slice(0, 400), text: words };
    if (n) body.pictures = sheetPics.items.map((a) => ({ type: 'image/jpeg', data: a.data }));
    const r = await api('send', { method: 'POST', body });
    if (r.status === 200 && r.data && r.data.reply) {
      remember(r.data.reply); closeSheet(smoothPaint); schedule(); // the sheet sinks away, then your words glide onto the card
      const onCard = it.id !== 'feed' && it.id !== 'gist' && !it.ask;
      toast(!r.data.pinged ? `Saved. Muse OS sees it at the next check (${nextCheck()}).` : onCard ? 'Sent. Muse OS answers on that card, and in your inbox.' : 'Sent. The answer lands in your inbox.');
      return;
    }
    const msg = sendError(r);
    if (msg) { sheetError(msg); btn.disabled = false; morphText($('#sheet-send-t'), 'Send to Muse OS'); }
  });

  // A card's own buttons, like Merge on a PR card: a tap sends those words to Muse OS (Moo, Nov 24: "a merge
  // button from there"). First a sheet shows the exact words that will go, so nothing is ever sent as his
  // that he didn't see; Cancel is where the focus starts.
  let asked = null; // what to do with the answer to the question that's up
  function ask(it, a) {
    return new Promise((done) => {
      asked = done;
      $('#ask-title').textContent = a.title;
      $('#ask-about').textContent = `On the card: ${it.title}`;
      $('#ask-words').textContent = a.text;
      $('#ask-go').textContent = a.label;
      showSoftly($('#ask')); $('#ask-cancel').focus();
    });
  }
  function answer(yes) {
    if (!asked) return;
    const done = asked; asked = null;
    hideSoftly($('#ask'), () => done(yes)); // the sheet sinks away first, then the words go
  }
  $('#ask-cancel').addEventListener('click', () => answer(false));
  $('#ask-go').addEventListener('click', () => answer(true));
  $('#ask').addEventListener('click', (e) => { if (e.target === $('#ask')) answer(false); });
  async function runAction(it, a, btn) {
    if (a.direct) { prAction(a.direct, 'merge', btn); return; }
    if (asked || !$('#ask').hidden || acting.has(it.id)) return;
    if (!(await ask(it, a))) { if (btn.isConnected) btn.focus(); return; }
    acting.add(it.id); btn.disabled = true;
    const r = await api('send', { method: 'POST', body: { item: it.id, about: aboutFor(it).slice(0, 400), text: a.text } });
    acting.delete(it.id); btn.disabled = false;
    const redrawn = !btn.isConnected; // the card was drawn again meanwhile, so its button is a new one
    if (r.status === 200 && r.data && r.data.reply) {
      remember(r.data.reply); smoothPaint(); schedule();
      toast(r.data.pinged ? 'Sent. Muse OS answers on this card.' : `Saved. Muse OS sees it at the next check (${nextCheck()}).`); // (the words themselves are on the card now)
      return;
    }
    const msg = sendError(r);
    if (msg) toast(msg);
    if (redrawn && signedIn) smoothPaint(); // so that one is live again too
  }

  // ---------- PRs: ready and merge, straight from here (Moo, Nov 30: "use web requests instead of every button being
  // another prompt back to Claude") ----------
  // His open pull requests come live from GitHub through the API (GET prs). Ready for review and Merge go straight
  // to GitHub too, so neither costs a Muse OS turn. Each opens a confirm sheet that says exactly what happens; Merge
  // also needs his passkey (or one from the last five minutes). Every one is logged in the feed's folder in the vault.
  const PR_KEEP = 'musefeed.prs';
  let builds = []; let prs = null; let prMeta = { passkeys: [], unlocked: 0, canAddPasskey: false }; let prState = ''; let prTimer = null; let prBusy = false; let prsAt = 0;
  let prTotal = 0; // how many are open in all: GitHub lists the 40 changed most recently, and there can be more
  try { const c = JSON.parse(store.get(PR_KEEP, 'null')); if (c && Array.isArray(c.prs) && now() - c.at < 864e5) { prs = c.prs; prsAt = c.at; prTotal = Number(c.total) || 0; } } catch { /* fine */ }
  const prKey = (p) => `${p.repo}#${p.number}`;
  // Merges, smooth (Moo, Dec 10: "Merging them is weird they like disappear and it rechecks and it jumps around and I
  // feel like sometimes it doesn't show… fix it smooth it"). A card being merged keeps its place and its node while
  // the list refreshes around it; once merged it says so, then folds away so the cards below glide up; GitHub can
  // list a merged PR as open for a little while, so for two minutes a merged one stays out of every refresh; and a
  // merge that didn't land stays on its card with the reason, until the next try.
  const merging = new Set(); const mergedAt = new Map(); const prWhy = new Map();
  const justMerged = (p) => (mergedAt.get(prKey(p)) || 0) > now() - 120e3;
  function cardOf(p) { const had = prNodes.get(prKey(p)); return had && had.node.isConnected ? had.node : null; }
  function mergeStarted(p) { merging.add(prKey(p)); setWhy(p, ''); }
  function mergeLanded(p, btn) {
    merging.delete(prKey(p)); mergedAt.set(prKey(p), now());
    const card = cardOf(p);
    if (card) { card.classList.add('merged'); const b = card.querySelector('.actbtn'); if (b && b !== btn) press(b, 'Merged ✓'); }
    // A moment to read "Merged ✓", then it folds away; the fresh list comes after the fold, never under it.
    setTimeout(() => { prs = (prs || []).filter((x) => prKey(x) !== prKey(p)); prTotal = Math.max(0, prTotal - 1); paintPrs(); paintPrsBadge(); setTimeout(() => loadPrs(true), 500); }, card && !reduced ? 700 : 0);
  }
  function mergeMissed(p, why) { merging.delete(prKey(p)); setWhy(p, why); }
  function mergeLetGo(p) { merging.delete(prKey(p)); } // (the passkey was cancelled: nothing was tried, the card is free again)
  // The reason a merge didn't land, as a line on the card (it eases open, and closes on the next try).
  function setWhy(p, text) {
    if (text) prWhy.set(prKey(p), text); else prWhy.delete(prKey(p));
    const card = cardOf(p); if (!card) return;
    let line = card.querySelector('.pr-why');
    if (!text) { if (line) foldLine(line); return; }
    if (line) { line.querySelector('span').textContent = text; line.classList.remove('opening'); return; }
    line = whyLine(text); line.classList.add('opening');
    card.insertBefore(line, card.querySelector('.pr-acts'));
    requestAnimationFrame(() => requestAnimationFrame(() => line.classList.remove('opening')));
  }
  const whyLine = (text) => el('div', { class: 'pr-why', role: 'status' }, el('div', {}, el('span', { text })));
  function foldLine(line) { if (reduced) { line.remove(); return; } line.classList.add('opening'); setTimeout(() => line.remove(), 380); }
  const METHOD = { squash: 'squash and merge', merge: 'a merge commit', rebase: 'rebase and merge' };
  const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = (s) => Uint8Array.from(atob(str(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str(s).length + 3) % 4)), (c) => c.charCodeAt(0));
  const canPasskey = () => !!(window.PublicKeyCredential && navigator.credentials);

  async function loadPrs(fresh = false) {
    if (!signedIn) return;
    const r = await api(`prs${fresh ? '?fresh=1' : ''}`);
    if (r.status === 200 && r.data && Array.isArray(r.data.prs)) {
      csrf = str(r.data.csrf);
      prMeta = { passkeys: arr(r.data.passkeys).map(str), unlocked: Number(r.data.unlocked) || 0, canAddPasskey: !!r.data.canAddPasskey };
      prs = r.data.prs.filter((p) => !justMerged(p)); builds = arr(r.data.builds); prsAt = now(); prState = '';
      prTotal = Math.max(prs.length, (Number(r.data.total) || 0) - (r.data.prs.length - prs.length)); // one he just merged is not open any more
      if (window.MuseHub && window.MuseHub.buildsChanged) window.MuseHub.buildsChanged();
      store.set(PR_KEEP, JSON.stringify({ at: prsAt, prs, total: prTotal }));
      freshQuick();
    } else if (r.status === 401) { showGate('Your sign-in ran out. Sign in again.'); return; }
    else if (r.status === 503 && r.data && r.data.error === 'pr_setup') prState = 'setup';
    else if (r.status === 503 && r.data && r.data.error === 'pr_key') prState = 'key';
    else prState = r.offline ? 'offline' : 'trouble';
    paintPrsBadge();
    if (!$('#prs').hidden) paintPrs();
  }
  // The badge counts the pull requests that need his look, the ones Muse OS put on the Hub for him (Dec 30, 2026: it counted
  // every open PR and read 40, nearly all of them agents' drafts still being worked on). The sheet says both numbers in
  // words, lists his first, and marks them. That 40 was not even the count: GitHub hands over the 40 changed most recently,
  // and 72 were open. So the words count them all (the API's total), and say so when the list under them is a part.
  let lookPrs = new Set();
  const lookKey = (repo, n) => `${str(repo).split('/').pop()}#${Number(n)}`;
  function setLookPrs(hub) {
    const next = new Set();
    for (const p of arr(hub && hub.prs)) if (p && p.needsYou) next.add(lookKey(p.repo || str(p.id).split('~')[0], p.n));
    for (const n of arr(hub && hub.needs)) { const ap = n && n.approval; if (ap && ap.kind === 'merge' && ap.repo && ap.pr) next.add(lookKey(ap.repo, ap.pr)); }
    lookPrs = next;
  }
  const needsLook = (p) => lookPrs.has(lookKey(p.repo, p.number));
  function paintPrsBadge() {
    const listed = prs ? prs.length : 0; const all = prs ? Math.max(listed, prTotal) : 0; const n = prs ? prs.filter(needsLook).length : 0; const b = $('#prs-badge');
    const rest = all - n;
    const part = all > listed ? `Listed here: the ${listed} changed most recently.` : '';
    // The rest are not all drafts: some are finished and an agent merges them itself (they only reach him). Either way, not his.
    const yours = n ? `${n} ${n === 1 ? 'needs' : 'need'} your look` : 'None needs your look';
    const theirs = !rest ? '' : n ? `The other ${rest} ${rest === 1 ? 'is' : 'are'} the agents’ to finish and merge.` : `${rest === 1 ? 'The one open is' : `All ${rest} are`} the agents’ to finish and merge.`;
    $('#prs-btn').setAttribute('aria-label', all ? `Pull requests: ${yours}${rest ? `, ${rest} more ${rest === 1 ? 'is' : 'are'} the agents’ to finish` : ''}` : 'Pull requests');
    $('#prs-sub').textContent = all ? [`${yours}.`, theirs, part, 'Ready and Merge happen right here.'].filter(Boolean).join(' ') : 'Your open PRs, live from GitHub. Ready and Merge happen right here, with no Muse OS turn.';
    if (n) { b.textContent = n > 99 ? '99+' : String(n); if (b.hidden) showSoftly(b); } else if (!b.hidden) hideSoftly(b);
  }
  const prNotes = {
    setup: 'One step left: the PR key goes live with the next deploy (any merge, or Re-run on the last deploy in GitHub › Actions). Not made yet? It’s on Muse Hub (Steps), about two minutes.',
    key: 'GitHub refused the PR key, or it can’t see that repo. Muse Hub has the step to make a new one.',
    offline: 'Offline. This is the last list; it updates by itself when you’re back.',
    trouble: 'GitHub didn’t answer this time. It tries again by itself.',
  };
  // A PR's pictures, GIFs and videos, straight from its description (Dec 1: "Need the gifs and pics and even videos
  // for the PRs"). Pictures open big on a tap; videos play by themselves, muted and looping, like GIFs (a tap
  // shows their controls). Each frame shimmers until its picture is in, then it fades in.
  function prMedia(p) {
    const kinds = arr(p.media).slice(0, 8);
    if (!kinds.length) return null;
    const src = (i) => `/feed/api/pr-media?repo=${encodeURIComponent(p.repo)}&n=${p.number}&i=${i}`;
    const pics = kinds.map((k, i) => (k === 'video' ? null : src(i))).filter(Boolean);
    // A picture that won't load (gone, or over the size the feed hands over) becomes a small "View on GitHub" link
    // in its place, never an empty box.
    const missing = (node) => {
      if (!node.isConnected) return;
      node.replaceWith(el('a', { class: 'pr-m miss', href: safeUrl(p.url) || 'https://github.com/', target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'This picture can’t be previewed here. View it on GitHub' },
        el('span', { text: 'Too big to preview' }), el('b', {}, 'View on GitHub ', el('span', { 'aria-hidden': 'true', text: '↗' }))));
    };
    return el('div', { class: 'pr-media' }, kinds.map((kind, i) => {
      if (kind === 'video') {
        const v = el('video', { class: 'pr-m wait', src: src(i), loop: true, playsinline: true, autoplay: true, preload: 'metadata', 'aria-label': 'A video from the PR' });
        v.muted = true; v.defaultMuted = true;
        v.addEventListener('loadeddata', () => v.classList.remove('wait'));
        v.addEventListener('error', () => missing(v));
        v.addEventListener('click', () => { v.controls = !v.controls; });
        return v;
      }
      const frame = el('button', { type: 'button', class: 'pr-m wait', 'aria-label': 'Open the picture', onclick: () => openLightbox(pics, pics.indexOf(src(i))) },
        el('img', { src: src(i), alt: '', loading: 'lazy', decoding: 'async', onload: (e) => { e.currentTarget.classList.add('in'); frame.classList.remove('wait'); }, onerror: () => missing(frame) }));
      return frame;
    }));
  }
  const prNodes = new Map();
  function prNode(p) {
    const sig = JSON.stringify([p, prWhy.get(prKey(p)) || '', needsLook(p)]);
    const had = prNodes.get(prKey(p));
    if (had && (had.sig === sig || merging.has(prKey(p)) || justMerged(p))) return had.node; // (mid-merge: the card stays as it is)
    const ci = { passing: ['ok', 'CI passing'], failing: ['bad', 'CI failing'], running: ['wait', 'CI running'], none: ['', 'No CI'] }[p.ci] || ['', 'No CI'];
    const mg = { yes: ['ok', 'Can merge'], conflicts: ['bad', 'Conflicts'], checking: ['wait', 'Checking…'] }[p.mergeable] || ['wait', 'Checking…'];
    const node = el('li', { class: 'pr', 'data-key': prKey(p) },
      el('div', { class: 'pr-top' },
        el('span', { class: 'pr-repo', text: `${p.repo} #${p.number}` }),
        el('a', { class: 'pr-gh', href: safeUrl(p.url) || 'https://github.com/', target: '_blank', rel: 'noopener noreferrer' }, 'GitHub ', el('span', { 'aria-hidden': 'true', text: '↗' }))),
      el('div', { class: 'pr-title', text: p.title }),
      prMedia(p),
      el('div', { class: 'pr-chips' },
        needsLook(p) ? el('span', { class: 'chip you', text: '👀 Needs your look' }) : null,
        el('span', { class: `chip ${p.draft ? 'wait' : 'ok'}`, text: p.draft ? 'Draft' : 'Ready' }),
        el('span', { class: `chip ${ci[0]}`, text: ci[1] }),
        el('span', { class: `chip ${mg[0]}`, text: mg[1] })),
      prWhy.has(prKey(p)) ? whyLine(prWhy.get(prKey(p))) : null,
      el('div', { class: 'pr-acts' },
        p.draft ? el('button', { type: 'button', class: 'chipbtn', onclick: (e) => quickReady(p, e.currentTarget) }, el('span', { class: 'morph' }, el('span', { class: 'mt', text: 'Ready for review' }))) : null,
        !p.draft ? el('button', { type: 'button', class: 'actbtn', disabled: p.mergeable === 'conflicts', onclick: (e) => (oneTap(p) ? quickMerge(p, e.currentTarget) : openConfirm(p, 'merge')) }, el('span', { class: 'morph' }, el('span', { class: 'mt', text: '✅ Merge' }))) : null));
    prNodes.set(prKey(p), { sig, node });
    return node;
  }
  // The list changes in place: rows that stay keep their spot, new ones ease in, gone ones fold away.
  function paintPrs() {
    const list = $('#prs-list');
    const note = prNotes[prState] || '';
    $('#prs-err').textContent = note || $('#prs-err').textContent; reveal($('#prs-err-wrap'), !!note);
    morphText($('#prs-reload-t'), prBusy ? 'Checking…' : prsAt ? `Live · ${ago(prsAt)}` : 'Live');
    if (!prs) {
      if (prState) { list.replaceChildren(); return; }
      list.replaceChildren(...[0, 1, 2].map((i) => el('li', { class: 'pr skel', 'aria-hidden': 'true', style: `--i:${i}` }, el('div', { class: 'sk sk-tag' }), el('div', { class: 'sk sk-title' }), el('div', { class: 'sk sk-line short' }))));
      return;
    }
    const want = [...prs].sort((a, b) => Number(needsLook(b)) - Number(needsLook(a))).map(prNode); const keep = new Set(want); // his first, the rest in GitHub's order
    const before = reduced ? null : new Map([...list.querySelectorAll('.pr[data-key]:not(.leaving)')].map((n) => [n, n.getBoundingClientRect().top]));
    for (const n of [...list.children]) {
      if (keep.has(n)) continue;
      if (!n.dataset.key || reduced) { n.remove(); continue; }
      if (n.classList.contains('leaving')) continue;
      foldAway(n, list);
    }
    let at = null;
    for (const n of [...want].reverse()) {
      if (!n.isConnected) { if (!reduced && list.querySelector('.pr[data-key]')) n.classList.add('land'); list.insertBefore(n, at); } else if (n.nextSibling !== at && at) list.insertBefore(n, at);
      at = n;
    }
    // A card that moved (the list changed order) glides from where it was instead of jumping.
    if (before) {
      for (const [n, top] of before) {
        if (!n.isConnected || !n.animate) continue;
        const dy = top - n.getBoundingClientRect().top;
        if (Math.abs(dy) > 1) n.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    }
    if (!prs.length && !list.querySelector('.inbox-empty')) list.append(el('li', { class: 'inbox-empty' }, el('b', { text: 'No open PRs' }), 'When an agent opens one in your repos, it shows up here by itself.'));
    else if (prs.length) for (const n of list.querySelectorAll('.inbox-empty')) n.remove();
  }
  // A card leaving the list folds shut (its height and the gap under it), fading as it goes, so the cards below glide
  // up into its place; only then is it taken out.
  function foldAway(n, list) {
    n.classList.add('leaving');
    if (!n.animate) { n.remove(); return; }
    const h = n.offsetHeight; const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
    n.style.overflow = 'hidden';
    const a = n.animate([
      { height: `${h}px`, opacity: 1, marginBottom: '0px', paddingTop: '', paddingBottom: '' },
      { opacity: 0, offset: 0.45 },
      { height: '0px', opacity: 0, marginBottom: `${-gap}px`, paddingTop: '0px', paddingBottom: '0px', borderWidth: '0px' },
    ], { duration: 380, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    const gone = () => n.remove();
    a.finished.then(gone, gone);
  }
  function openPrs() {
    if (!$('#prs').hidden) return;
    paintPrs(); showSoftly($('#prs')); $('#prs-close').focus({ preventScroll: true });
    if (!reduced) for (const v of $('#prs-list').querySelectorAll('video')) v.play().catch(() => {});
    loadPrs(true);
    clearInterval(prTimer);
    prTimer = setInterval(() => { if (!document.hidden && $('#confirm').hidden) loadPrs(); else paintPrs(); }, 20e3);
  }
  function closePrs() { clearInterval(prTimer); hideSoftly($('#prs'), () => { for (const v of $('#prs-list').querySelectorAll('video')) v.pause(); }); }
  $('#prs-btn').addEventListener('click', openPrs);
  $('#prs-close').addEventListener('click', closePrs);
  $('#prs').addEventListener('click', (e) => { if (e.target === $('#prs')) closePrs(); });
  $('#prs-reload').addEventListener('click', async () => { prBusy = true; paintPrs(); await loadPrs(true); prBusy = false; paintPrs(); });

  // From a card's ✅ Merge: the PR from the live list, then the same confirm sheet.
  async function prAction(t, kind, btn) {
    let p = prs && prs.find((x) => x.repo === t.repo && x.number === t.number);
    const fresh = !!p; // (found without waiting: the tap can still go straight to Face ID)
    if (!p) { await loadPrs(true); p = prs && prs.find((x) => x.repo === t.repo && x.number === t.number); }
    if (!p) { toast(prState === 'setup' ? prNotes.setup : `${t.repo} #${t.number} isn’t open any more.`); return; }
    if (kind === 'merge' && btn && oneTap(p) && fresh) { quickMerge(p, btn); return; }
    openConfirm(p, kind);
  }

  // ---------- one tap (Moo, Dec 1: "once ur good it should just be a straight to merge button") ----------
  // Once this device has its passkey, ✅ Merge is one tap: Face ID itself is the confirmation (every merge asks for
  // it, and the phone names muselabs.app), so there's no sheet in between. The sheet still comes up the first time
  // (to make the passkey), when CI isn't passing (failed, running or no checks yet), and on a browser without passkeys. Ready for review is
  // one tap too (nothing is merged, and GitHub can turn it back into a draft).
  // Only with CI passing: a PR pushed a moment ago has no checks yet and reads as "no CI", so that one gets the sheet.
  const oneTap = (p) => canPasskey() && !!store.get('musefeed.passkey') && prMeta.passkeys.length > 0 && p.ci === 'passing' && p.mergeable !== 'conflicts';
  // The passkey's question is fetched ahead of time and kept fresh, so a tap goes straight to Face ID (Safari only
  // allows a passkey right after a tap, with nothing awaited in between).
  let quickCh = null;
  async function freshQuick(force = false) {
    if (!signedIn || !store.get('musefeed.passkey') || !prMeta.passkeys.length || document.hidden) return;
    if (!force && quickCh && now() - quickCh.at < 120e3) return;
    const r = await api('passkey/challenge', { method: 'POST', body: { purpose: 'merge' } });
    quickCh = r.status === 200 && r.data ? { ...r.data, at: now() } : null;
    if (r.status === 403 && r.data && r.data.error === 'csrf') { await loadPrs(); }
  }
  setInterval(() => freshQuick(), 30e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) freshQuick(); });
  const press = (btn, text) => { const m = btn && btn.querySelector('.morph'); if (m) morphText(m, text); };
  async function quickMerge(p, btn) {
    if (prBusy) return;
    const ch = quickCh;
    if (!ch || now() - ch.at > 150e3) { freshQuick(true); openConfirm(p, 'merge'); return; } // (no question ready: the sheet's way)
    quickCh = null; prBusy = true; btn.disabled = true;
    press(btn, '🔑 Face ID…'); mergeStarted(p); // (held from Face ID on, so a refresh under the prompt can't swap the card)
    try {
      let cred;
      try {
        cred = await navigator.credentials.get({ publicKey: { challenge: unb64u(ch.challenge), rpId: ch.rpId, allowCredentials: arr(ch.allow).map((id) => ({ type: 'public-key', id: unb64u(id) })), userVerification: 'required', timeout: 60000 } });
      } catch { press(btn, '✅ Merge'); mergeLetGo(p); toast('Not merged: the passkey was cancelled.'); return; }
      const a = cred.response;
      press(btn, 'Merging…');
      const r = await api('pr/merge', { method: 'POST', body: { repo: p.repo, number: p.number, sha: p.sha, passkey: { id: cred.id, clientDataJSON: b64u(a.clientDataJSON), authenticatorData: b64u(a.authenticatorData), signature: b64u(a.signature) } } });
      if (r.status === 200) {
        press(btn, 'Merged ✓');
        prMeta.unlocked = now() + 5 * 60e3 - 10e3;
        toast(`Merged ${p.repo} #${p.number} ✓`);
        mergeLanded(p, btn);
        return;
      }
      press(btn, '✅ Merge');
      mergeMissed(p, prError(r, 'Merge'));
      if (r.data && r.data.error === 'moved') loadPrs(true);
      if (!cardOf(p)) toast(prError(r, 'Merge')); // (from the Hub, with the sheet shut: the reason still shows)
    } finally {
      prBusy = false; btn.disabled = false; freshQuick(true); mergeLetGo(p); // (whatever happened, nothing stays held)
    }
  }
  async function quickReady(p, btn) {
    if (prBusy) return;
    prBusy = true; btn.disabled = true; press(btn, 'Marking it ready…');
    const r = await api('pr/ready', { method: 'POST', body: { repo: p.repo, number: p.number } });
    prBusy = false; btn.disabled = false;
    if (r.status === 200) { toast(`${p.repo} #${p.number} is ready for review`); prs = prs.map((x) => (prKey(x) === prKey(p) ? { ...x, draft: false } : x)); paintPrs(); loadPrs(true); return; }
    press(btn, 'Ready for review');
    toast(prError(r, 'Ready for review'));
  }

  // ---------- the confirm sheet (and the passkey) ----------
  let confirming = null; // { p, kind, step: 'go' | 'add' | 'signin', challenge }
  const confirmError = (text) => { if (text) $('#confirm-err').textContent = text; reveal($('#confirm-err-wrap'), !!text); };
  const unlocked = () => prMeta.unlocked > now() + 5e3;
  function mergeStep() {
    if (unlocked()) return 'go';
    if (!canPasskey()) return 'nopasskey';
    if (prMeta.passkeys.length) return 'go'; // (a device without one finds out at the passkey, and is offered one)
    return prMeta.canAddPasskey ? 'add' : 'signin';
  }
  function confirmLines(p, kind, step) {
    const title = `“${p.title}”`;
    if (kind === 'ready') return [title, 'It stops being a draft on GitHub, so it can be merged.', 'Nothing is merged yet. No Muse OS turn, and it’s logged in your vault.'];
    const ci = { passing: 'CI passed.', failing: 'CI failed on this one. You can still merge.', running: 'CI is still running.', none: 'There’s no CI on it.' }[p.ci] || '';
    const out = [title, `Merges it into its main branch on GitHub (${METHOD[p.methods && p.methods[0]] || METHOD.squash}).`, ci];
    if (p.repo === 'muselabs') out.push('muselabs.app goes live with it about a minute later.');
    if (step === 'add') out.push('First, this device makes a passkey for merges (once). Then tap Merge.');
    else if (step === 'signin') out.push('Merges need a passkey on this device. Adding one needs a fresh GitHub sign-in (it keeps a stolen sign-in from adding its own).');
    else if (step === 'nopasskey') out.push('This browser can’t do passkeys, so it can’t merge from here. GitHub can.');
    else out.push(unlocked() ? 'Your passkey checked it’s you a moment ago. No Muse OS turn, and it’s logged in your vault.' : 'Your passkey checks it’s you. No Muse OS turn, and it’s logged in your vault.');
    return out.filter(Boolean);
  }
  const goWord = (kind, step) => (kind === 'ready' ? 'Ready for review'
    : step === 'add' ? '🔑 Make a passkey' : step === 'signin' ? 'Sign in again' : step === 'nopasskey' ? 'Open on GitHub ↗'
      : unlocked() ? '✅ Merge' : '🔑 Merge');
  async function openConfirm(p, kind) {
    if (prBusy) return;
    const step = kind === 'merge' ? mergeStep() : 'go';
    confirming = { p, kind, step, challenge: null };
    $('#confirm-title').textContent = kind === 'ready' ? `Mark ${p.repo} #${p.number} ready for review?` : `Merge ${p.repo} #${p.number}?`;
    $('#confirm-lines').replaceChildren(...confirmLines(p, kind, confirming.step).map((t) => el('li', { text: t })));
    confirmError(''); $('#confirm-go').disabled = false;
    morphText($('#confirm-go-t'), goWord(kind, confirming.step), true);
    showSoftly($('#confirm')); $('#confirm-cancel').focus({ preventScroll: true });
    // The passkey's question is fetched now, so the tap on Merge goes straight to the passkey (Safari wants that).
    if (kind === 'merge' && (confirming.step === 'go' || confirming.step === 'add') && !unlocked()) prefetchChallenge(confirming.step === 'add' ? 'register' : 'merge');
  }
  async function prefetchChallenge(purpose) {
    const mine = confirming;
    const r = await api('passkey/challenge', { method: 'POST', body: { purpose } });
    if (mine !== confirming) return;
    if (r.status === 200 && r.data) { mine.challenge = { ...r.data, purpose, at: now() }; return; }
    if (r.status === 403 && r.data && r.data.error === 'csrf') { await loadPrs(); if (mine === confirming) prefetchChallenge(purpose); return; }
    if (r.status === 403 && r.data && r.data.error === 'fresh_signin') { mine.step = 'signin'; refreshConfirm(); return; }
    confirmError(r.offline ? 'You look offline.' : 'Couldn’t start the passkey check. Try again.');
  }
  function refreshConfirm() {
    if (!confirming) return;
    const { p, kind, step } = confirming;
    $('#confirm-lines').replaceChildren(...confirmLines(p, kind, step).map((t) => el('li', { text: t })));
    morphText($('#confirm-go-t'), goWord(kind, step));
  }
  function closeConfirm() { confirming = null; hideSoftly($('#confirm')); }
  $('#confirm-cancel').addEventListener('click', closeConfirm);
  $('#confirm').addEventListener('click', (e) => { if (e.target === $('#confirm')) closeConfirm(); });
  const prError = (r, what) => {
    const d = r.data || {};
    if (r.offline) return 'You look offline. Nothing happened.';
    if (r.status === 429) return `That’s a lot at once. Try again in ${Math.ceil((Number(d.wait) || 60) / 60)} min.`;
    if (d.error === 'moved') return 'It changed since you looked. The list is fresh now: check it and tap again.';
    if (d.error === 'not_mergeable') return `GitHub won’t merge it yet: ${str(d.detail) || 'it isn’t mergeable'}.`;
    if (d.error === 'not_open') return 'It isn’t open any more.';
    if (d.error === 'draft') return 'It’s still a draft. Mark it ready first.';
    if (d.error === 'passkey' || d.error === 'passkey_needed') return `The passkey check didn’t pass${d.detail ? `: ${str(d.detail)}` : ''}. Nothing was merged.`;
    if (d.error === 'pr_setup') return prNotes.setup;
    if (d.error === 'pr_key') return prNotes.key;
    return `${what} didn’t work this time. Nothing changed; try again.`;
  };
  $('#confirm-go').addEventListener('click', async () => {
    const c = confirming; if (!c || prBusy) return;
    const btn = $('#confirm-go');
    const { p, kind } = c;
    if (c.step === 'nopasskey') { window.open(safeUrl(p.url) || 'https://github.com/', '_blank', 'noopener'); closeConfirm(); return; }
    if (c.step === 'signin') {
      sessionStorage.setItem('musefeed.passkeyNext', '1');
      closeConfirm(); closePrs();
      await api('auth/out', { method: 'POST', body: {} });
      showGate('Sign in again to make this device’s passkey for merges. Your feed comes right back.');
      return;
    }
    confirmError(''); btn.disabled = true; prBusy = true;
    try {
      if (c.step === 'add') { await addPasskey(c); return; }
      if (kind === 'ready') {
        morphText($('#confirm-go-t'), 'Marking it ready…');
        const r = await api('pr/ready', { method: 'POST', body: { repo: p.repo, number: p.number } });
        if (r.status === 200) { closeConfirm(); toast(`${p.repo} #${p.number} is ready for review`); prs = prs.map((x) => (prKey(x) === prKey(p) ? { ...x, draft: false } : x)); paintPrs(); loadPrs(true); return; }
        confirmError(prError(r, 'Ready for review'));
        return;
      }
      let passkey;
      if (!unlocked()) {
        const ch = c.challenge;
        if (!ch || ch.purpose !== 'merge' || now() - ch.at > 150e3) { confirmError('One moment: getting the passkey ready. Tap again.'); prefetchChallenge('merge'); return; }
        morphText($('#confirm-go-t'), 'Checking your passkey…'); mergeStarted(p);
        let cred;
        try {
          cred = await navigator.credentials.get({ publicKey: { challenge: unb64u(ch.challenge), rpId: ch.rpId, allowCredentials: arr(ch.allow).map((id) => ({ type: 'public-key', id: unb64u(id) })), userVerification: 'required', timeout: 60000 } });
        } catch {
          mergeLetGo(p); c.challenge = null; prefetchChallenge('merge');
          if (prMeta.canAddPasskey) { c.step = 'add'; refreshConfirm(); prefetchChallenge('register'); confirmError('No passkey here for merges yet (or you cancelled). Make one on this device?'); return; }
          c.step = 'signin'; refreshConfirm();
          confirmError('Nothing was merged: the passkey was cancelled, or this device has no passkey for merges yet. Sign in again to make one here, or Cancel and tap Merge to retry.');
          return;
        }
        const a = cred.response;
        passkey = { id: cred.id, clientDataJSON: b64u(a.clientDataJSON), authenticatorData: b64u(a.authenticatorData), signature: b64u(a.signature) };
        store.set('musefeed.passkey', cred.id);
      }
      morphText($('#confirm-go-t'), 'Merging…'); mergeStarted(p);
      const card = cardOf(p); if (card) press(card.querySelector('.actbtn'), 'Merging…');
      const r = await api('pr/merge', { method: 'POST', body: { repo: p.repo, number: p.number, sha: p.sha, ...(passkey ? { passkey } : {}) } });
      c.challenge = null;
      if (r.status === 200) {
        prMeta.unlocked = now() + 5 * 60e3 - 10e3;
        closeConfirm(); toast(`Merged ${p.repo} #${p.number} ✓`);
        if (card) press(card.querySelector('.actbtn'), 'Merged ✓');
        mergeLanded(p);
        return;
      }
      if (card) press(card.querySelector('.actbtn'), '✅ Merge');
      mergeMissed(p, prError(r, 'Merge'));
      if (r.data && r.data.error === 'moved') loadPrs(true);
      if (r.status === 403 && (!r.data || r.data.error !== 'csrf')) { prMeta.unlocked = 0; prefetchChallenge('merge'); }
      if (r.data && r.data.error === 'csrf') loadPrs();
      confirmError(prError(r, 'Merge'));
    } finally {
      prBusy = false; btn.disabled = false; mergeLetGo(p);
      if (confirming === c) morphText($('#confirm-go-t'), goWord(kind, c.step));
    }
  });
  // Once per device: a passkey just for Muse Feed merges (the API keeps only its public half, in the vault).
  async function addPasskey(c) {
    const ch = c.challenge;
    if (!ch || ch.purpose !== 'register' || now() - ch.at > 150e3) { confirmError('One moment: getting it ready. Tap again.'); prefetchChallenge('register'); return; }
    morphText($('#confirm-go-t'), 'Making the passkey…');
    let cred;
    try {
      cred = await navigator.credentials.create({ publicKey: {
        challenge: unb64u(ch.challenge), rp: { id: ch.rpId, name: 'Muse Feed' },
        user: { id: unb64u(ch.user.id), name: str(ch.user.name), displayName: str(ch.user.displayName) },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        excludeCredentials: arr(ch.allow).map((id) => ({ type: 'public-key', id: unb64u(id) })),
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' }, attestation: 'none', timeout: 60000,
      } });
    } catch (e) {
      c.challenge = null; prefetchChallenge('register');
      confirmError(e && e.name === 'InvalidStateError' ? 'This device already has one. Tap Merge.' : 'No passkey was made (cancelled?). Try again whenever you like.');
      if (e && e.name === 'InvalidStateError') { store.set('musefeed.passkey', '1'); c.step = 'go'; refreshConfirm(); prefetchChallenge('merge'); }
      return;
    }
    const a = cred.response;
    const key = typeof a.getPublicKey === 'function' ? a.getPublicKey() : null;
    if (!key) { confirmError('This browser can’t hand over the passkey’s public key. Try Safari or Chrome.'); return; }
    const r = await api('passkey/register', { method: 'POST', body: { id: cred.id, alg: a.getPublicKeyAlgorithm(), publicKey: b64u(key), clientDataJSON: b64u(a.clientDataJSON) } });
    c.challenge = null;
    if (r.status !== 200) {
      if (r.data && r.data.error === 'fresh_signin') { c.step = 'signin'; refreshConfirm(); return; }
      confirmError(r.data && r.data.detail ? `The passkey wasn’t saved: ${str(r.data.detail)}.` : 'The passkey wasn’t saved. Try again.');
      prefetchChallenge('register');
      return;
    }
    store.set('musefeed.passkey', cred.id);
    prMeta.passkeys = [...prMeta.passkeys, cred.id];
    c.step = 'go'; refreshConfirm(); prefetchChallenge('merge');
    toast('Passkey saved. Now tap Merge.');
  }

  // ---------- pictures, big ----------
  let lightbox = { list: [], i: 0 };
  // A picture fades in once it has arrived (its place shimmers if that takes a while), and going on to the
  // next one is a quick cross-fade: the one on screen fades out, then the next fades in.
  let lbTimer = null;
  function showLightbox(step) {
    const { list, i } = lightbox; const img = $('#lb-img'); const box = $('#lightbox');
    const bring = () => { img.src = picUrl(list[i]); if (img.complete && img.naturalWidth) { img.classList.add('in'); box.classList.remove('wait'); } };
    clearTimeout(lbTimer);
    img.classList.remove('in'); box.classList.add('wait');
    if (step && !reduced) lbTimer = setTimeout(bring, 150); else bring();
    morphText($('#lb-count'), list.length > 1 ? `${i + 1} of ${list.length}` : '');
    $('#lb-prev').hidden = list.length < 2; $('#lb-next').hidden = list.length < 2;
  }
  for (const what of ['load', 'error']) $('#lb-img').addEventListener(what, () => { $('#lb-img').classList.add('in'); $('#lightbox').classList.remove('wait'); });
  function openLightbox(list, i) { lightbox = { list, i }; showLightbox(false); showSoftly($('#lightbox')); $('#lb-close').focus(); }
  function stepLightbox(d) { if (lightbox.list.length > 1) { lightbox.i = (lightbox.i + d + lightbox.list.length) % lightbox.list.length; showLightbox(true); } }
  function closeLightbox() { clearTimeout(lbTimer); hideSoftly($('#lightbox'), () => { $('#lb-img').removeAttribute('src'); $('#lb-img').classList.remove('in'); }); }
  $('#lb-close').addEventListener('click', closeLightbox);
  $('#lb-prev').addEventListener('click', () => stepLightbox(-1));
  $('#lb-next').addEventListener('click', () => stepLightbox(1));
  $('#lightbox').addEventListener('click', (e) => { if (e.target === $('#lightbox')) closeLightbox(); });

  $('#gist-fold').addEventListener('click', () => {
    gistFolded = !gistFolded; setGistFold(gistFolded);
    try { localStorage.setItem('musefeed.gistFolded', gistFolded ? '1' : '0'); } catch { /* fine */ }
  });
  $('#refresh').addEventListener('click', async () => {
    const btn = $('#refresh');
    if (btn.disabled) return;
    btn.disabled = true;
    const r = await api('send', { method: 'POST', body: { item: 'refresh', about: 'A fresh feed', text: 'Make me a fresh feed, please.' } });
    btn.disabled = false;
    if (r.status === 200 && r.data && r.data.reply) {
      remember(r.data.reply); smoothPaint(); schedule();
      toast(r.data.already ? 'Muse OS is already making a fresh one.' : r.data.pinged ? 'Asked Muse OS for a fresh feed. It shows up here in a few minutes.' : `Saved. Muse OS makes a fresh one at the next check (${nextCheck()}).`);
      return;
    }
    setStatus();
    const msg = sendError(r);
    if (msg) toast(msg);
  });

  // ---------- read it to me ----------
  const plain = (s) => str(s).replace(/https?:\S+/g, '').replace(/[^\p{L}\p{N}\s.,:;!?'’@&()-]/gu, '').trim();
  $('#read').addEventListener('click', () => {
    if (!synth) return;
    const btn = $('#read');
    const done = () => { btn.classList.remove('on'); btn.title = 'Read it to me'; btn.setAttribute('aria-label', 'Read it to me'); };
    if (synth.speaking) { synth.cancel(); done(); return; }
    const top = [...items.values()].filter((it) => !muted(it.kind)).sort((a, b) => score(b) - score(a)).slice(0, 7);
    const lines = [`${helloFull || hello}.`, matters ? plain(matters) : '', ...top.map((it) => `${plain(it.title)}. ${plain(it.detail)}`)].filter(Boolean);
    lines.forEach((t, i) => {
      const u = new SpeechSynthesisUtterance(t); u.rate = 1.03;
      if (i === lines.length - 1) u.onend = done;
      synth.speak(u);
    });
    btn.classList.add('on'); btn.title = 'Stop reading'; btn.setAttribute('aria-label', 'Stop reading');
  });

  // ---------- install ----------
  let installEvent = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; showSoftly($('#install')); });
  $('#install').addEventListener('click', async () => {
    if (!installEvent) return;
    installEvent.prompt();
    try { await installEvent.userChoice; } catch { /* fine */ }
    installEvent = null; $('#install').hidden = true;
  });

  // ---------- Muse Penguin ----------
  // On his iPhone, one tap gives Muse Penguin a key of its own for the penguin's sign and its Live Activity
  // (feed-api/glance.js): the app opens with it (musepenguin://hub?key=…), so there's nothing to copy or paste.
  // Each phone is noted in the feed's folder, and FEED_SESSION_EPOCH ends every phone's key, like the sign-ins.
  const onIPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (onIPhone) showSoftly($('#penguin'));
  $('#penguin').addEventListener('click', async () => {
    const b = $('#penguin');
    if (b.dataset.busy) return;
    b.dataset.busy = '1';
    const r = await api('glance/device', { method: 'POST', body: {} });
    delete b.dataset.busy;
    const link = r.status === 200 && r.data ? str(r.data.link) : '';
    if (link.startsWith('musepenguin://hub?key=')) { toast('Opening Muse Penguin…'); location.href = link; return; }
    toast(r.offline ? 'You look offline.' : r.data && r.data.error === 'too_many_devices' ? 'That’s as many phones as it takes.' : 'Couldn’t add it just now. Try again.');
  });

  // ---------- the inbox ----------
  // Moo, Nov 29: "Opening the feed into this huge block of text wasn't cool, maybe make an inbox button on the header
  // or somewhere so I can read it and it can show there's a notification w a lil badge so I know I got something
  // back". Everything he sent and every answer lives behind 📥 in the header; the feed opens straight on the feed.
  // Under the Say box there's one line at most: the send that's on its way, or the answer that just came back.
  const answered = (r) => r.state === 'done' && !!(r.note || arr(r.notePictures).length);
  const unseen = () => replies.filter((r) => answered(r) && answeredMs(r) > inboxSeen);
  const waitingNow = () => replies.filter((r) => r.state !== 'done' && now() - r.atMs < 3 * 864e5);
  function paintBadge() {
    const n = unseen().length; const waiting = waitingNow().length > 0;
    for (const sel of ['#inbox-badge', '#mini-badge']) {
      const b = $(sel); const was = Number(b.dataset.n) || 0;
      b.dataset.n = String(n);
      if (!n) { if (!b.hidden) hideSoftly(b); continue; }
      b.textContent = n > 9 ? '9+' : String(n);
      if (b.hidden) showSoftly(b);
      else if (n > was && !reduced) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); } // one more: it hops
    }
    const label = n ? `Inbox: ${n} new ${n === 1 ? 'answer' : 'answers'}` : waiting ? 'Inbox: Muse OS is on it' : 'Inbox';
    for (const sel of ['#inbox-btn', '#mini-inbox']) { $(sel).classList.toggle('waiting', waiting && !n); $(sel).setAttribute('aria-label', label); }
  }
  function paintPeek() {
    const back = unseen().sort((a, b) => answeredMs(b) - answeredMs(a))[0];
    const wait = waitingNow().filter((r) => r.item !== 'refresh').sort(byTime).pop();
    let icon = ''; let text = '';
    if (back) { icon = '💬'; text = `Muse OS answered: ${str(back.note).replace(/\s+/g, ' ').trim().slice(0, 160) || 'a picture'}`; }
    else if (wait) { icon = wait.state === 'working' ? '✳️' : '⏳'; text = waitWords(wait); }
    if (text) { $('#peek-i').textContent = icon; $('#peek-t').textContent = text; $('#peek').classList.toggle('back', !!back); }
    reveal($('#peek-wrap'), !!text);
  }
  function paintInbox() {
    const groups = new Map();
    for (const r of [...replies].sort(byTime)) { if (!groups.has(r.item)) groups.set(r.item, []); groups.get(r.item).push(r); }
    const list = [...groups.values()].sort((a, b) => lastActive(b[b.length - 1]) - lastActive(a[a.length - 1])).slice(0, 30);
    const box = $('#inbox-list');
    if (!list.length) {
      box.replaceChildren(el('p', { class: 'inbox-empty' }, el('b', { text: 'Nothing here yet' }), 'Say something to Muse OS, or ↩ reply on any card, and the answers land here.'));
      return;
    }
    box.replaceChildren(...list.map((rs) => {
      const last = rs[rs.length - 1];
      const fresh = rs.some((r) => answered(r) && answeredMs(r) > inboxSeen);
      return el('section', { class: `convo-group${fresh ? ' unread' : ''}` },
        el('div', { class: 'about' }, fresh ? el('span', { class: 'new', text: 'new' }) : null, `${aboutLabel(last)} · ${ago(lastActive(last))}`),
        threadNode(rs, { key: `inbox:${last.item}`, target: talkTarget(last) }));
    }));
  }
  // Seen once it has been on screen a moment (its "new" marks stay up while the inbox is open).
  let seenTimer = null;
  function markSeen() {
    clearTimeout(seenTimer);
    const latest = Math.max(inboxSeen, ...replies.filter(answered).map(answeredMs));
    if (latest > inboxSeen) { inboxSeen = latest; store.set('musefeed.inboxSeen', String(inboxSeen)); }
    paintBadge(); paintPeek();
  }
  const seeSoon = () => { clearTimeout(seenTimer); seenTimer = setTimeout(markSeen, 900); };
  function openInbox() {
    if (!$('#inbox').hidden) return;
    // The badge is answers he has not read yet (it stops at "9+"); the sheet says the real number and where they are.
    const fresh = unseen().length;
    $('#inbox-sub').textContent = fresh ? `${fresh} new ${fresh === 1 ? 'answer' : 'answers'} since you last looked, marked “new” below. Everything you sent Muse OS is here too.` : 'Everything you sent Muse OS, and what came back.';
    paintInbox();
    $('#inbox-list').scrollTop = 0;
    showSoftly($('#inbox')); $('#inbox-close').focus({ preventScroll: true });
    seeSoon();
  }
  function closeInbox() { markSeen(); hideSoftly($('#inbox')); }
  for (const sel of ['#inbox-btn', '#mini-inbox', '#peek']) $(sel).addEventListener('click', openInbox);
  $('#inbox-close').addEventListener('click', closeInbox);
  $('#inbox').addEventListener('click', (e) => { if (e.target === $('#inbox')) closeInbox(); });
  $('#inbox-new').addEventListener('click', () => openReply({ id: 'feed', title: 'Muse OS' })); // the reply sheet rises over the inbox

  // ---------- Feed and Stream ----------
  // Two tabs under the header, on a bar that stays put as he scrolls. The Feed keeps its place; the Stream opens at
  // its newest, at the top (Moo, Nov 30: "I want the newest things in the stream to be at the top").
  let feedY = 0;
  function setTab(next, { instant = false, opening = false } = {}) {
    if (next === tab && !instant) { // the tab he's on: to its newest, and back into view in the bar
      toTop(); placeThumb();
      return;
    }
    goingTo = next;
    const go = () => {
      if (!opening && tab === 'feed') feedY = scrollY;
      tab = next; store.set('musefeed.tab', tab);
      for (const t of TABS) $(`#view-${t}`).hidden = tab !== t;
      $('#tabs').dataset.tab = tab;
      for (const t of BAR) { const on = PARENT[tab] === t; $(`#tab-${t}`).setAttribute('aria-selected', String(on)); $(`#tab-${t}`).tabIndex = on ? 0 : -1; }
      for (const g of document.querySelectorAll('#subnav .subseg')) g.hidden = g.dataset.parent !== PARENT[tab];
      for (const b of document.querySelectorAll('#subnav .sub-tab')) { const on = b.dataset.view === tab; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
      $('#subnav').hidden = !document.querySelector(`#subnav .subseg[data-parent="${PARENT[tab]}"]`);
      if (tab === 'stream') { paintTopics(); openStream(); } else { stopDrip(); if (!opening) scrollTo({ top: tab === 'feed' ? feedY : 0, behavior: 'instant' }); }
      if (tab === 'hub' && window.MuseHub) window.MuseHub.shown();
      const extra = window.MuseTabs && window.MuseTabs[tab]; if (extra && extra.shown) extra.shown();
      placeThumb(); paintNewPill(); paintStreamDot(); paintFresh(); setStatus();
    };
    if (instant) { go(); return; }
    const root = document.documentElement;
    root.dataset.vt = TABS.indexOf(next) > TABS.indexOf(tab) ? 'left' : 'right'; root.classList.add('vt-tab');
    smooth(go);
    const done = () => { delete root.dataset.vt; root.classList.remove('vt-tab'); };
    if (morphing) morphing.finished.then(done, done); else done();
  }
  // The Work mode button: the whole page crossfades into the other look (one morph, about 300ms).
  function setWork(on) {
    work = on;
    try { localStorage.setItem('musefeed.mode', on ? 'work' : 'play'); } catch { /* fine */ }
    const b = $('#mode-btn');
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? 'Work mode is on: back to the usual look' : 'Work mode');
    b.title = on ? 'Work mode is on. Tap for the usual look' : 'Work mode: a calmer, news-desk look (stays on this device)';
  }
  setWork(work);
  $('#mode-btn').addEventListener('click', () => {
    const on = !work;
    setWork(on);
    smooth(() => document.documentElement.classList.toggle('work', on), false, true);
    if (!on) auroraWake();
    toast(on ? 'Work mode: calmer, same feed' : 'Back to the usual look');
  });
  // A press must not focus the tab by itself: the browser scrolls a half-hidden tab into view the instant it's focused,
  // and that jump pops the bar before its glide (placeThumb) starts. The tab takes focus on the tap instead, without
  // scrolling and without a keyboard ring (so the arrow keys still work from it).
  for (const t of BAR) { // (a tab on the bar opens its first view; the views inside it have their own little bar, #subnav)
    const b = $(`#tab-${t}`);
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { setTab(t); b.focus({ preventScroll: true, focusVisible: false }); });
  }
  for (const b of document.querySelectorAll('#subnav .sub-tab')) {
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { setTab(b.dataset.view); b.focus({ preventScroll: true, focusVisible: false }); });
  }
  $('#subnav').addEventListener('keydown', (e) => { // arrow keys move between the views inside a tab
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const mine = [...document.querySelectorAll(`#subnav .subseg[data-parent="${PARENT[tab]}"] .sub-tab`)];
    const i = (mine.findIndex((b) => b.dataset.view === (goingTo || tab)) + (e.key === 'ArrowRight' ? 1 : mine.length - 1)) % mine.length;
    e.preventDefault(); setTab(mine[i].dataset.view); mine[i].focus({ preventScroll: true });
  });
  // The bar's pill sits exactly behind the tab he's on and glides to the next one. It's read from the tabs' layout
  // (their widths to a fraction of a pixel, never where an animation has them painted) and read again whenever the bar
  // or a tab changes size (a late font, a turn of the phone, a zoom): it was measured once, so a change after that left
  // the pill where its tab had been (Dec 10, Moo: "Look at how the tab is messed up visually"). Its first placement
  // jumps there. The tab he's on is kept in view: centered when he picks it, only brought in when something else
  // moved it (`how`: 'center' or 'near').
  function placeThumb(how = 'center') {
    const b = $(`#tab-${PARENT[tab]}`); if (!b || !seg.clientWidth) return; // (a hidden bar has no size yet: the observer calls again when it has)
    let x = parseFloat(getComputedStyle(seg).paddingLeft) || 0;
    for (const t of seg.querySelectorAll('.seg-tab')) { if (t === b) break; x += parseFloat(getComputedStyle(t).width); } // the tabs sit side by side
    const w = parseFloat(getComputedStyle(b).width);
    const jump = !pillSet; pillSet = true;
    if (jump) seg.classList.add('still');
    seg.style.setProperty('--thumb-x', `${x}px`);
    seg.style.setProperty('--thumb-w', `${w}px`);
    if (jump) { void seg.offsetWidth; seg.classList.remove('still'); } // (it lands there without a glide)
    const room = seg.clientWidth;
    if (seg.scrollWidth <= room + 1) return; // they all fit
    const inView = x - 12 >= seg.scrollLeft && x + w + 12 <= seg.scrollLeft + room;
    if (how === 'center' || !inView) glideBar(Math.max(0, Math.min(seg.scrollWidth - room, x - (room - w) / 2)), !jump);
  }
  // The bar scrolls on the pill's own curve and time (the page's --spring, .42s), so the two move as one: a browser's
  // smooth scroll runs on its own curve, and the pill seemed to stall or drift while the labels streamed past it.
  function glideBar(left, animate) {
    cancelAnimationFrame(barGlide);
    const from = seg.scrollLeft; const by = left - from;
    if (Math.abs(by) < 1) return;
    if (!animate || reduced) { seg.scrollLeft = left; return; }
    let t0 = 0; // (the clock starts on the first frame that's painted, as the pill's transition does: a view transition holds frames back)
    const step = (t) => { if (!t0) t0 = t; const p = Math.min(1, (t - t0) / 420); seg.scrollLeft = from + by * spring(p); if (p < 1) barGlide = requestAnimationFrame(step); };
    barGlide = requestAnimationFrame(step);
  }
  seg.addEventListener('pointerdown', () => cancelAnimationFrame(barGlide), { passive: true }); // (a finger on the bar is in charge)
  const replaceThumb = () => placeThumb('near');
  if ('ResizeObserver' in window) { const ro = new ResizeObserver(replaceThumb); ro.observe(seg); for (const t of seg.querySelectorAll('.seg-tab')) ro.observe(t); } else addEventListener('resize', replaceThumb);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(replaceThumb, () => {});
  $('#tabs').addEventListener('keydown', (e) => { // arrow keys move between the tabs
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = (BAR.indexOf(PARENT[goingTo || tab]) + (e.key === 'ArrowRight' ? 1 : BAR.length - 1)) % BAR.length;
    setTab(BAR[i]); $(`#tab-${BAR[i]}`).focus({ preventScroll: true }); // (the focus goes with the pill, not a step behind it)
  });
  // Once the header has scrolled away, a small 📥 rides on the tab bar so the inbox is always one tap away.
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => { const away = !e.isIntersecting; $('#tabs').classList.toggle('away', away); $('#mini-inbox').tabIndex = away ? 0 : -1; }).observe($('#top'));
  }

  // ---------- the Stream ----------
  // Moo, Nov 29: "a super flowing tab with lots of stuff like a chat, of just a whoooole bunch of rss feeds with
  // things you think I might find interesting I can just pick something that catches my eye out of like a running
  // stream of feed and I can snag one that looks interesting". Real RSS from sites picked for his taste (the API
  // reads them: feed-api/stream.js), newest at the top, new ones gliding in one at a time (Nov 30). A tap opens a
  // story in place: Read takes him to the article, Ask sends Muse OS his question about it ("click on things in the
  // stream to expand them and then read the article if I want with a button after expanding or ask a question about
  // it"). ☆ saves it (to the vault, so every device and Muse OS see it). Topics he's turned all the way down stay out.
  const STREAM_KEEP = 'musefeed.stream';
  const STORY = /^s[0-9a-z]{1,14}$/;
  const kindOfTopic = (t) => `world-${t}`;
  const topicOn = (t) => !muted(kindOfTopic(t));
  const isSaved = (id) => (savedPending.has(id) ? savedPending.get(id) : savedList.some((s) => s.id === id));
  function storyOf(s) {
    if (!s || !STORY.test(str(s.id)) || !Object.hasOwn(TOPICS, s.topic) || !safeUrl(s.url) || !str(s.title)) return null;
    const title = str(s.title).slice(0, 240); const summary = str(s.summary).slice(0, 260);
    return { id: s.id, src: str(s.src).slice(0, 30), name: str(s.name).slice(0, 60) || 'A site', topic: s.topic, title, summary, url: s.url,
      time: Number(s.time) || now(), at: Date.parse(s.at) || 0, got: Number(s.got) || 0, forYou: !!interestRe && interestRe.test(`${title} ${summary}`),
      img: !!(s.image || s.img), ...boxOf(s) };
  }
  // The little box under a story's gist (Dec 9): the game it's about, and for a release, when it comes out. Both come
  // from the API, worked out from the story's own words and tags (no AI); the page only checks their shape.
  function boxOf(s) {
    const games = arr(s.games).map(str).map((g) => g.slice(0, 48)).filter(Boolean).slice(0, 2);
    const at = s.when && Number(s.when.at);
    return { ...(games.length ? { games } : {}), ...(at > 0 ? { when: { at, time: !!s.when.time } } : {}) };
  }
  // In Eastern, whatever the device says (Dec 9: "the release date in my timezone"): Thu Dec 11, 1:00pm ET · in 2 days.
  const ET = 'America/New_York';
  const etKeys = new Intl.DateTimeFormat('en-CA', { timeZone: ET, year: 'numeric', month: '2-digit', day: '2-digit' });
  const etDay = (t) => Date.parse(`${etKeys.format(new Date(t))}T00:00:00Z`); // that day in Eastern, as a whole number of days
  function releaseWords(w) {
    const day = told('et-date', { timeZone: ET, weekday: 'short', month: 'short', day: 'numeric' }, w.at).replace(',', '');
    const time = w.time ? `, ${told('et-clock', { timeZone: ET, hour: 'numeric', minute: '2-digit' }, w.at).replace(/\s/g, '').toLowerCase()} ET` : '';
    const days = Math.round((etDay(w.at) - etDay(now())) / 864e5);
    const soon = w.at <= now() ? (w.time ? 'out now' : days < 0 ? 'out now' : 'today') : days <= 0 ? 'today' : days === 1 ? 'tomorrow' : days < 60 ? `in ${days} days` : '';
    return `${day}${time}${soon ? ` · ${soon}` : ''}`;
  }
  function storyBox(s) {
    const bits = [];
    if (s.when) bits.push(el('span', { class: 's-fact when' }, el('span', { 'aria-hidden': 'true', text: '🕐 ' }), s.games ? el('b', { text: `${s.games[0]} · ` }) : null, releaseWords(s.when)));
    else if (s.games) bits.push(...s.games.map((g) => el('span', { class: 's-fact game' }, el('span', { 'aria-hidden': 'true', text: '🎮 ' }), g)));
    return bits.length ? el('span', { class: 's-box' }, bits) : null;
  }
  // A story whose feed gave no words (or, for a game, no box) asks the API once, the first time it's opened: the API
  // reads the article's own preview line and tags (no AI, kept a day). What comes back eases in.
  const gistAsked = new Set();
  async function moreGist(s) {
    if (gistAsked.has(s.id) || (s.summary && (s.topic !== 'games' || s.games || s.when))) return;
    gistAsked.add(s.id);
    const r = await api(`story?t=${encodeURIComponent(s.topic)}&id=${encodeURIComponent(s.id)}`);
    if (r.status !== 200 || !r.data) return;
    const more = { ...(!s.summary && str(r.data.summary) ? { summary: str(r.data.summary).slice(0, 260) } : {}), ...boxOf({ games: s.games || r.data.games, when: s.when || r.data.when }) };
    const had = stream.get(s.id) || s;
    const next = { ...had, ...more };
    if (JSON.stringify([next.summary, next.games, next.when]) === JSON.stringify([had.summary, had.games, had.when])) return;
    Object.assign(had, more); if (had !== s) Object.assign(s, more);
    keepStream();
    const cur = streamNodes.get(s.id);
    if (!cur || !cur.node.isConnected) return;
    const link = cur.node.querySelector('.s-link');
    easeHeight(cur.node.querySelector('.s-bub'), () => {
      if (more.summary && !link.querySelector('.s-sum')) link.append(el('span', { class: 's-sum arrived', text: had.summary }));
      const old = link.querySelector('.s-box'); const box = storyBox(had);
      if (box) { box.classList.add('arrived'); if (old) old.replaceWith(box); else link.append(box); }
    });
    cur.sig = storySig(had);
  }
  // The words Muse OS marks as his (stream.json in the vault): a story that names one gets "✦ for you".
  function setInterests(list) {
    const words = arr(list).map(str).filter((w) => w.length >= 2).slice(0, 80);
    if (JSON.stringify(words) === JSON.stringify(interests)) return;
    interests = words;
    const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try { interestRe = words.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'iu') : null; } catch { interestRe = null; }
    for (const s of stream.values()) s.forYou = !!interestRe && interestRe.test(`${s.title} ${s.summary}`);
  }
  function restoreStream() {
    try {
      const c = JSON.parse(store.get(STREAM_KEEP, 'null'));
      if (!c || now() - c.at > 2 * 864e5) return;
      for (const raw of arr(c.items)) { const s = storyOf(raw); if (s) stream.set(s.id, s); }
    } catch { /* fine */ }
  }
  let keepTimer = null;
  const keepStream = () => {
    clearTimeout(keepTimer);
    keepTimer = setTimeout(() => {
      const list = [...stream.values()].sort((a, b) => b.time - a.time).slice(0, 200).map(({ forYou, at, ...s }) => s);
      store.set(STREAM_KEEP, JSON.stringify({ at: now(), items: list }));
      store.set('musefeed.streamSeen', JSON.stringify([...streamSeen].slice(-2500)));
    }, 400);
  };
  // Every topic at once; each one's new stories join as soon as it answers. Says how many new ones came.
  async function loadStream(force = false) {
    if (!signedIn) return 0;
    if (streamLoading) return streamLoading;
    streamLoading = (async () => {
      let added = 0;
      await Promise.all(TOPIC_KEYS.filter(topicOn).map(async (t) => {
        const r = await api(`stream?t=${t}`, { headers: !force && streamTag[t] ? { 'if-none-match': streamTag[t] } : {} });
        if (r.status === 304) topicReady.add(t);
        if (r.status !== 200 || !r.data || !Array.isArray(r.data.items)) return;
        streamTag[t] = r.etag; topicReady.add(t);
        let fresh = 0;
        for (const raw of r.data.items) {
          const s = storyOf(raw);
          if (!s) continue;
          const had = stream.get(s.id);
          s.got = had ? had.got : now(); // when this page first had it
          if (!had) fresh += 1;
          stream.set(s.id, s);
        }
        added += fresh;
        if (fresh) streamChanged();
      }));
      // Stories older than four days leave (the API stops sending them by then).
      for (const [id, s] of stream) if (s.time < now() - 4 * 864e5 && !isSaved(id)) stream.delete(id);
      streamAt = now();
      if (!streamOpened) { streamOpened = now(); store.set('musefeed.streamOpened', String(streamOpened)); } // a first visit: what's there now isn't "new"
      keepStream(); streamChanged();
      return added;
    })();
    try { return await streamLoading; } finally { streamLoading = null; }
  }
  // New stories: Live now in the Feed gets them (only when its picks changed), and the open Stream lets them flow in.
  let changedTimer = null;
  function streamChanged() {
    clearTimeout(changedTimer);
    changedTimer = setTimeout(() => {
      if (signedIn && !$('#app').hidden && signature() !== painted) { if (tab !== 'feed') paint(); else smooth(holdRiver(paint)); }
      else if (tab === 'stream') streamSync();
      paintStreamDot();
    }, 120);
  }

  const streamNodes = new Map(); // story id → its node, kept while the story is the same
  let streamQueue = []; let dripTimer = null; let newAbove = 0;
  const openStories = new Set(); // stories he tapped open: they stay open across redraws
  const picOpen = new Set(); // stories whose picture he tapped big: they stay big across redraws
  const topicReady = new Set(); // topics the API has answered for since the page opened
  let streamGen = 0; let switching = false; // a switch of topic counts up, so anything still on its way for the last one is dropped
  const STREAM_MAX = 150;
  const shownIds = () => [...$('#stream').children].filter((n) => n.dataset.id).map((n) => n.dataset.id);
  function wanted() {
    if (topic === 'saved') {
      const pending = [...savedPending].filter(([, on]) => on).map(([id]) => stream.get(id)).filter(Boolean).map((s) => ({ ...s, at: now() }));
      const list = [...pending, ...savedList.filter((s) => isSaved(s.id) && !savedPending.get(s.id))];
      return list.sort((a, b) => (b.at || b.time) - (a.at || a.time)).slice(0, STREAM_MAX);
    }
    return [...stream.values()].filter((s) => topicOn(s.topic) && (topic === 'all' || s.topic === topic))
      .sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : -1)).slice(0, STREAM_MAX);
  }
  const dayOf = (t) => new Date(t).toDateString();
  const dayWord = (t) => (sameDay(t, now()) ? 'Today' : sameDay(t, now() - 864e5) ? 'Yesterday' : told('long-day', { weekday: 'long', month: 'short', day: 'numeric' }, t));
  // Each story gets its own look, the same one every time (Moo, Dec 1: "thumbnails on the stream with varied
  // formatting to make it feel nice and fresh"): a big picture across the top (for about one in four with a picture,
  // and for anything "for you"), a small square beside the words, or for words alone, a bigger headline now and then.
  const looks = (s) => {
    const h = parseInt(vtName(s.id).slice(1), 36);
    if (s.img) return s.forYou || h % 4 === 0 ? 'hero' : 'side';
    return !s.summary || h % 5 === 0 ? 'big' : 'plain';
  };
  // A height change inside a bubble (a picture that never came) eases instead of jumping.
  function easeHeight(box, fn) {
    const h0 = box.offsetHeight; fn();
    if (reduced || !box.animate || !box.isConnected) return;
    const h1 = box.offsetHeight;
    if (Math.abs(h1 - h0) < 1) return;
    box.classList.add('sizing');
    const a = box.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
    const done = () => box.classList.remove('sizing');
    a.finished.then(done, done);
  }
  const brokenPics = new Set(); // stories whose picture didn't load: drawn without one from then on
  // Its own shape once it has arrived, kept between a tall 4:5 and a wide 2:1, for when it grows.
  const shapeOf = (pic, im) => { const r = im.naturalWidth / im.naturalHeight; if (r > 0) pic.style.setProperty('--ar', String(Math.min(2, Math.max(0.8, r)).toFixed(3))); };
  const storySig = (s) => JSON.stringify([s.title, s.summary, s.url, s.name, s.forYou, s.time, s.img, s.games, s.when]);
  function storyNode(s) {
    const t = TOPICS[s.topic];
    const sig = storySig(s);
    const had = streamNodes.get(s.id);
    if (had && had.sig === sig) { syncSave(had.node, s.id); return had.node; }
    const save = el('button', { type: 'button', class: 's-save', onclick: (e) => toggleSave(s, e.currentTarget) }, el('span', { class: 'star', 'aria-hidden': 'true' }));
    const open = openStories.has(s.id);
    const look = looks({ ...s, img: s.img && !brokenPics.has(s.id) });
    let pic = null;
    if (look === 'hero' || look === 'side') {
      pic = el('span', { class: 's-pic wait', 'aria-hidden': 'true' }, el('img', {
        src: `/feed/api/thumb?t=${encodeURIComponent(s.topic)}&id=${encodeURIComponent(s.id)}`, alt: '', loading: 'lazy', decoding: 'async',
        onload: (e) => { const im = e.currentTarget; im.classList.add('in'); pic.classList.remove('wait'); shapeOf(pic, im); },
        onerror: () => { brokenPics.add(s.id); picOpen.delete(s.id); easeHeight(node.querySelector('.s-bub'), () => { pic.remove(); node.classList.remove('hero', 'side', 'pic-open'); node.classList.add(s.summary ? 'plain' : 'big'); }); },
      }));
    }
    // A tap on a small picture grows it (and a big one shrinks back); a tap anywhere else opens the story, as before.
    // A picture that's already across the top (where there's room) opens the story too.
    const tap = (e) => {
      if (pic && pic.isConnected && pic.contains(e.target) && (node.classList.contains('pic-open') || getComputedStyle(pic).float !== 'none')) togglePic(s, node);
      else toggleStory(s, node);
    };
    const node = el('li', { class: `s-item ${look}${open ? ' open' : ''}${pic && picOpen.has(s.id) ? ' pic-open' : ''}`, 'data-id': s.id, 'data-day': dayOf(s.time), style: `--tc:${t.color}` },
      el('span', { class: 's-ava', 'aria-hidden': 'true', text: t.emoji }),
      el('div', { class: 's-bub' },
        gripNode(s, () => node),
        el('button', { type: 'button', class: 's-link', 'aria-expanded': String(open), onclick: tap },
          el('span', { class: 's-meta' }, el('span', { class: 's-emo', 'aria-hidden': 'true', text: t.emoji }), el('b', { text: s.name }), el('span', { class: 's-when', 'data-live': String(s.time), text: agoLive(s.time) }), s.forYou ? el('span', { class: 's-you', text: '✦ for you' }) : null),
          pic,
          el('span', { class: 's-title', text: s.title }),
          s.summary ? el('span', { class: 's-sum', text: s.summary }) : null,
          storyBox(s)),
        el('div', { class: 's-acts' },
          el('a', { class: 's-read', href: s.url, target: '_blank', rel: 'noopener noreferrer', onclick: () => tapped(s) }, `Read on ${s.name} `, el('span', { 'aria-hidden': 'true', text: '↗' })),
          el('button', { type: 'button', class: 's-ask', onclick: () => askStory(s) }, el('span', { 'aria-hidden': 'true', text: '💬' }), ' Ask about it')),
        save));
    streamNodes.set(s.id, { sig, node });
    syncSave(node, s.id);
    return node;
  }
  function syncSave(node, id) {
    const btn = node.querySelector('.s-save'); if (!btn) return;
    const on = isSaved(id);
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', on ? 'Saved. Tap to unsave' : 'Save for later');
    btn.title = on ? 'Saved: tap to unsave' : 'Save it for later';
    btn.querySelector('.star').textContent = on ? '★' : '☆';
  }
  const dayNode = (t) => el('li', { class: `s-day${sameDay(t, now()) ? ' today' : ''}`, 'data-day': dayOf(t) }, el('span', { text: dayWord(t) }));
  // The whole list, in order (with a line for each day), reusing every node it can.
  function renderStream(list) {
    const out = []; let day = '';
    for (const s of list) { const d = dayOf(s.time); if (topic !== 'saved' && d !== day) { out.push(dayNode(s.time)); day = d; } out.push(storyNode(s)); }
    if (!list.length) out.push(streamEmpty());
    $('#stream').replaceChildren(...out);
    for (const id of [...streamNodes.keys()]) if (!stream.has(id) && !savedList.some((s) => s.id === id)) streamNodes.delete(id);
    paintStreamFoot();
  }
  function streamEmpty() {
    if (topic === 'saved') return el('li', { class: 'empty s-empty' }, el('b', { text: 'Nothing saved yet' }), 'Tap ☆ on anything in the Stream and it waits here, on every device.');
    const waiting = topic === 'all' ? !stream.size && !topicReady.size : !topicReady.has(topic) && ![...stream.values()].some((s) => s.topic === topic);
    if (waiting) { // a first open, or a topic that hasn't answered yet: shimmering bubbles, never an empty box
      return el('li', { class: 's-skel', 'aria-hidden': 'true' }, [0, 1, 2, 3].map((i) => el('div', { class: 's-item skel', style: `--i:${i}` },
        el('span', { class: 's-ava sk' }), el('div', { class: 's-bub' }, el('div', { class: 'sk sk-tag' }), el('div', { class: 'sk sk-title' }), el('div', { class: 'sk sk-line short' })))));
    }
    return el('li', { class: 'empty s-empty' }, el('b', { text: 'All quiet here' }), 'Nothing new in this topic right now. It fills up by itself.');
  }
  // Opening the Stream: everything at once except the newest few he hasn't seen, which flow in one at a time. Only
  // ones newer than everything he has seen flow in on top; an older one he hasn't seen simply sits in its place,
  // so nothing old ever lands on top (Moo, Dec 1: "sometimes old entries pop up on top"). A switch of topic shows
  // the whole topic at once, from what the page already has: nothing loads in a second later.
  function openStream({ switched = false } = {}) {
    clearTimeout(dripTimer); streamQueue = [];
    const list = wanted();
    const hold = [];
    if (!reduced && !switched && topic !== 'saved') for (const s of list) { if (streamSeen.has(s.id) || hold.length >= 4) break; hold.push(s); }
    const held = new Set(hold.map((s) => s.id));
    const fromShimmer = !!$('#stream > .s-skel');
    renderStream(list.filter((s) => !held.has(s.id)));
    if (fromShimmer && !reduced) { // the first stories take the shimmer's place softly, one after another
      let i = 0;
      for (const n of $('#stream').children) { if (!n.dataset.id) continue; n.classList.add('rise'); n.style.setProperty('--i', String(i)); i += 1; if (i >= 8) break; }
    }
    streamQueue = hold.reverse(); newAbove = 0; // oldest first, so the newest lands on top last
    toTop(true);
    for (const s of list) if (!held.has(s.id)) streamSeen.add(s.id);
    streamOpened = now(); store.set('musefeed.streamOpened', String(streamOpened));
    keepStream(); drip();
  }
  // Something changed while it's open (new stories, a topic hidden or back): new ones at the top join the queue,
  // anything that belongs further down slips into its place, and what's gone goes. Nothing moves under his eyes.
  function streamSync() {
    if (tab !== 'stream' || $('#view-stream').hidden || switching) return;
    const list = wanted(); const want = new Set(list.map((s) => s.id));
    const shown = shownIds(); const shownSet = new Set(shown);
    if (!shown.length && !streamQueue.length) { openStream(); return; }
    streamQueue = streamQueue.filter((s) => want.has(s.id));
    const first = shown.length ? (stream.get(shown[0]) || {}).time || 0 : 0;
    const queued = new Set(streamQueue.map((s) => s.id));
    keepPlace(() => {
      let changed = false;
      for (const n of [...$('#stream').children]) if (n.dataset.id && !want.has(n.dataset.id)) { n.remove(); changed = true; }
      for (const n of [...$('#stream').children]) if (n.classList.contains('empty') || n.classList.contains('s-skel')) n.remove();
      for (const s of list) {
        if (shownSet.has(s.id) || queued.has(s.id)) continue;
        if (s.time >= first) streamQueue.push(s);
        else { insertInPlace(s); changed = true; }
      }
      if (changed) tidyDays();
      if (!$('#stream').children.length) $('#stream').append(streamEmpty());
    });
    streamQueue.sort((a, b) => a.time - b.time);
    if (streamQueue.length > 30) prependStories(streamQueue.splice(0, streamQueue.length - 24)); // only a huge pile (a long time away) lands partly at once
    paintStreamFoot(); drip();
  }
  function insertInPlace(s) {
    const node = storyNode(s); node.classList.add('soft');
    const after = [...$('#stream').children].find((n) => n.dataset.id && (stream.get(n.dataset.id) || {}).time < s.time);
    $('#stream').insertBefore(node, after || null);
    streamSeen.add(s.id);
  }
  // Day lines only where the day changes (after stories were added or taken away).
  function tidyDays() {
    if (topic === 'saved') return;
    const kids = [...$('#stream').children]; let day = '';
    for (const n of kids) {
      if (n.classList.contains('s-day')) { n.remove(); continue; }
      if (!n.dataset.id) continue;
      if (n.dataset.day !== day) { $('#stream').insertBefore(dayNode((stream.get(n.dataset.id) || {}).time || now()), n); day = n.dataset.day; }
    }
  }
  // The newest are at the top: he's "following" while the top of the list is on screen.
  const nearTop = () => $('#stream').getBoundingClientRect().top > -60;
  function toTop(instant = false) {
    scrollTo({ top: 0, behavior: instant || reduced ? 'instant' : 'smooth' });
    if (tab === 'stream') newAbove = 0; else feedAbove = 0;
    paintNewPill();
  }
  // Changes above where he's reading never push what he's reading: the story at the top of the screen stays exactly
  // where it was (browsers that anchor scrolling themselves are told not to here, so it's done once, the same way).
  function keepPlace(fn) {
    const anchor = [...$('#stream').children].find((n) => n.dataset.id && n.getBoundingClientRect().bottom > 0);
    const y0 = anchor ? anchor.getBoundingClientRect().top : 0;
    fn();
    if (anchor && anchor.isConnected && !nearTop()) scrollBy({ top: anchor.getBoundingClientRect().top - y0, behavior: 'instant' });
  }
  // New stories join at the top. If he's looking at the top, each one opens its own space and glides in (the ones
  // below ease down to make room); if he has scrolled down to read, nothing moves under him and "↑ N new" waits.
  function prependStories(list) {
    if (!list.length) return;
    if (topic !== 'saved') { // only what's newer than the top story goes on top; anything older slips into its own place
      const top = [...$('#stream').children].find((n) => n.dataset.id);
      const topTime = top ? (stream.get(top.dataset.id) || {}).time || 0 : 0;
      const older = list.filter((s) => s.time < topTime);
      if (older.length) {
        keepPlace(() => { for (const s of older) insertInPlace(s); tidyDays(); });
        list = list.filter((s) => s.time >= topTime);
        if (!list.length) { paintStreamFoot(); keepStream(); return; }
      }
    }
    const follow = nearTop() && !document.hidden;
    const box = $('#stream'); const added = [];
    const put = () => {
      for (const n of [...box.children]) if (n.classList.contains('empty') || n.classList.contains('s-skel')) n.remove();
      for (const s of list) { // oldest first, so the newest ends on top
        const node = storyNode(s); node.classList.remove('soft', 'in');
        box.insertBefore(node, [...box.children].find((n) => n.dataset.id) || null);
        streamSeen.add(s.id); added.push(node);
      }
      tidyDays();
      const extra = [...box.children].filter((n) => n.dataset.id).length - STREAM_MAX;
      if (extra > 0) { let k = extra; for (const n of [...box.children].reverse()) { if (k <= 0) break; if (n.dataset.id) k -= 1; n.remove(); } tidyDays(); }
    };
    if (follow) { put(); if (!reduced) added.forEach(grow); } else { keepPlace(put); newAbove += list.length; paintNewPill(); }
    paintStreamFoot(); keepStream();
  }
  // Opens from nothing to its full height while it fades and settles, so nothing below jumps.
  function grow(node) {
    if (!node.animate) return;
    const h = node.offsetHeight;
    node.classList.add('growing');
    const a = node.animate([
      { height: '0px', marginBottom: '-10px', opacity: 0, transform: 'translateY(-10px) scale(.97)' },
      { height: `${h}px`, marginBottom: '0px', opacity: 1, transform: 'none' },
    ], { duration: 460, easing: 'cubic-bezier(.2,.8,.2,1)' });
    const done = () => node.classList.remove('growing');
    a.finished.then(done, done);
  }
  // One at a time: a beat, the story, a breath, the next. The more are waiting the shorter the breath (about two
  // seconds for one or two, under half a second for a pile), so a pile flows in steadily instead of popping in at
  // once or trickling for a minute (Moo, Dec 8: "posts pop in like they load in in batches").
  const breath = () => Math.max(380, Math.min(1500, Math.round(9000 / (streamQueue.length + 4)))) + Math.round(Math.random() * 260);
  function drip() {
    clearTimeout(dripTimer);
    if (!streamQueue.length || tab !== 'stream' || document.hidden) return;
    if (reduced || !nearTop()) { prependStories(streamQueue.splice(0)); return; }
    dripTimer = setTimeout(() => {
      const s = streamQueue.shift();
      if (s) prependStories([s]);
      if (streamQueue.length) drip();
    }, breath());
  }
  function stopDrip() { clearTimeout(dripTimer); if (streamQueue.length) prependStories(streamQueue.splice(0)); }
  // Always fresh while he's looking at it: every 10 seconds the Stream asks again (the API reads each site at most
  // every half minute, so this costs the sites little), and new stories glide in by themselves. Never while hidden.
  setInterval(() => { if (signedIn && tab === 'stream' && !document.hidden && now() - streamAt > 9e3) loadStream(); }, 3e3);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(dripTimer); else if (tab === 'stream') drip(); });
  function paintNewPill() {
    const p = $('#newpill');
    const n = tab === 'stream' ? (nearTop() ? 0 : newAbove) : tab === 'feed' ? (riverNearTop() ? 0 : feedAbove) : 0;
    if (n && inApp()) { $('#newpill-t').textContent = `${n} new`; showSoftly(p); } else if (!p.hidden) hideSoftly(p);
  }
  $('#newpill').addEventListener('click', () => toTop());
  addEventListener('scroll', () => {
    if (tab === 'stream' && newAbove && nearTop()) { newAbove = 0; paintNewPill(); }
    if (tab === 'feed' && feedAbove && riverNearTop()) { feedAbove = 0; paintNewPill(); }
  }, { passive: true });
  // While he's on the Feed, a small number on the Stream tab says how many new stories are waiting there.
  function paintStreamDot() { // (the count shows on the News view, and on the Feed tab that holds it while he's elsewhere)
    const n = tab === 'stream' || !streamOpened ? 0 : [...stream.values()].filter((s) => topicOn(s.topic) && !streamSeen.has(s.id) && (s.got || 0) > streamOpened).length;
    for (const d of [$('#stream-new'), $('#feed-new')]) {
      if (!d) continue;
      if (n) { d.textContent = n > 9 ? '9+' : String(n); if (d.hidden) showSoftly(d); } else if (!d.hidden) hideSoftly(d);
    }
  }
  function paintStreamFoot() {
    const sites = new Set([...stream.values()].map((s) => s.src)).size;
    $('#stream-foot-t').textContent = topic === 'saved' ? 'What you saved, on every device. Muse OS sees it too.'
      : sites ? `Live from ${sites} sites picked for you · newest on top, new ones glide in by themselves` : 'Reaching the sites picked for you…';
  }
  function paintTopics() {
    const savedN = savedList.filter((s) => isSaved(s.id)).length + [...savedPending.values()].filter(Boolean).length;
    const list = [['all', 'Everything', ''], ...TOPIC_KEYS.filter(topicOn).map((k) => [k, TOPICS[k].label, TOPICS[k].emoji]), ['saved', savedN ? `Saved · ${savedN}` : 'Saved', '★']];
    if (!list.some(([k]) => k === topic)) { topic = 'all'; store.set('musefeed.topic', topic); }
    const sig = JSON.stringify([list, topic]);
    if ($('#topics').dataset.sig === sig) return;
    $('#topics').dataset.sig = sig;
    $('#topics').replaceChildren(...list.map(([k, label, emoji]) => el('button', {
      type: 'button', 'aria-pressed': String(topic === k),
      onclick: () => { if (topic === k) toTop(); else switchTopic(k); },
    }, emoji ? el('span', { 'aria-hidden': 'true', text: emoji }) : null, label)));
  }
  // Another topic: at once, from the stories the page already has (or shimmering bubbles if that topic hasn't
  // answered yet), and the list morphs into it in about 300ms: stories in both glide to their new places, the rest
  // fade (Moo, Dec 1: "switching filters between streams is not smooth and things load in after a second").
  // Whatever was still on its way for the topic he left (stories waiting to flow in, a redraw) is dropped.
  function switchTopic(k) {
    topic = k; store.set('musefeed.topic', k);
    const gen = ++streamGen;
    clearTimeout(dripTimer); streamQueue = []; newAbove = 0; paintNewPill();
    switching = true;
    streamMorph(() => {
      if (gen !== streamGen) return; // he has already tapped another one: that one draws
      switching = false;
      paintTopics(); openStream({ switched: true });
    });
    if (now() - streamAt > 14e3) loadStream(); // and asks the sites again if it's been a while (new ones then flow in on top)
  }
  // The Stream's own morphs (another topic, a picture growing): each story near the screen gets a name for the
  // moment, so it glides from where it was to where it is now while the rest fades, in about 300ms (feed.css ›
  // html.vt-stream). Where the browser can't morph, a growing picture's bubble still eases to its new height.
  function nameStream(on, pic) {
    for (const n of streamNamed) n.style.viewTransitionName = '';
    streamNamed = [];
    if (!on || $('#view-stream').hidden) return;
    const tall = innerHeight;
    const kids = [...$('#stream').children].filter((n) => n.dataset.id || n.classList.contains('s-day'));
    const boxes = kids.map((n) => n.getBoundingClientRect()); // every place first, then the names: one layout
    kids.forEach((n, i) => {
      if (boxes[i].bottom < -tall / 2 || boxes[i].top > tall * 1.5) return;
      n.style.viewTransitionName = n.dataset.id ? `st-${vtName(n.dataset.id)}` : `sd-${vtName(n.dataset.day)}`;
      streamNamed.push(n);
    });
    if (pic && pic.isConnected) { pic.style.viewTransitionName = 'st-pic'; streamNamed.push(pic); }
  }
  function streamMorph(fn, { pic = null, bub = null } = {}) {
    if (!canSmooth()) {
      if (!bub || reduced || !bub.animate) { fn(); return; }
      const h0 = bub.offsetHeight; fn(); const h1 = bub.offsetHeight;
      if (Math.abs(h1 - h0) < 1) return;
      bub.classList.add('sizing');
      const a = bub.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
      const done = () => bub.classList.remove('sizing');
      a.finished.then(done, done);
      return;
    }
    const root = document.documentElement;
    nameStream(true, pic);
    let vt;
    try { vt = document.startViewTransition(() => { fn(); nameStream(true, pic); }); } catch { nameStream(false); fn(); return; }
    morphing = vt; root.classList.add('vt-stream');
    const done = () => { if (morphing === vt) { morphing = null; nameStream(false); root.classList.remove('vt-stream'); } };
    vt.finished.then(done, done);
    if (vt.ready) vt.ready.catch(() => {});
  }
  // A tap on a story's small picture grows it to the card's whole width, the words moving under it, and a second
  // tap shrinks it back (Moo, Dec 1: "ifi slick on the thumbnail, it should expand the thumbnail smoothly like that
  // as well"). The picture itself zooms between its two shapes, cropped, never stretched.
  function togglePic(s, node) {
    const grow = !node.classList.contains('pic-open');
    if (grow) picOpen.add(s.id); else picOpen.delete(s.id);
    tapped(s);
    streamMorph(() => node.classList.toggle('pic-open', grow), { pic: node.querySelector('.s-pic'), bub: node.querySelector('.s-bub') });
  }
  // Opening a story counts as seeing it; Muse OS learns from what he saves.
  function tapped(s) { streamSeen.add(s.id); keepStream(); }
  // A tap opens a story in place: the whole summary, its picture grown to the card's width (the game itself, not a
  // thumbnail: Moo, Dec 3: "i should be able to click to expand it and see the game"), and Read and Ask. A second
  // tap, or a swipe down on the grip at the top of the open card, folds it. Everything moves together in one morph
  // (View Transitions where the browser has them, else the bubble eases between its heights).
  function toggleStory(s, node) {
    const open = !node.classList.contains('open');
    if (open) openStories.add(s.id); else openStories.delete(s.id);
    const pic = node.querySelector('.s-pic');
    const big = !!pic && pic.isConnected && !node.classList.contains('broken');
    if (big) { if (open) picOpen.add(s.id); else picOpen.delete(s.id); }
    tapped(s);
    if (open) moreGist(s);
    streamMorph(() => {
      node.classList.toggle('open', open);
      if (big) node.classList.toggle('pic-open', open);
      node.querySelector('.s-link').setAttribute('aria-expanded', String(open));
    }, { pic: big ? pic : null, bub: node.querySelector('.s-bub') });
  }
  // The grip on an open card: a swipe down on it (or a tap, or Enter) folds the story, the card following the finger.
  function gripNode(s, nodeOf) {
    const grip = el('button', { type: 'button', class: 's-grip', 'aria-label': 'Close the story', onclick: () => toggleStory(s, nodeOf()) }, el('span', { 'aria-hidden': 'true' }));
    let y0 = null; let dy = 0;
    const bub = () => nodeOf().querySelector('.s-bub');
    grip.addEventListener('touchstart', (e) => { y0 = e.touches[0].clientY; dy = 0; bub().style.transition = 'none'; }, { passive: true });
    grip.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      bub().style.transform = `translateY(${Math.min(dy, 120) * 0.5}px)`; bub().style.opacity = String(1 - Math.min(dy, 160) / 400);
    }, { passive: true });
    const end = () => {
      if (y0 === null) return; const go = dy > 48; y0 = null;
      const b = bub(); b.style.transition = ''; b.style.transform = ''; b.style.opacity = '';
      if (go) { toggleStory(s, nodeOf()); }
    };
    grip.addEventListener('touchend', end); grip.addEventListener('touchcancel', end);
    return grip;
  }
  // Ask is real work for Muse OS, so it goes the usual way: the reply sheet, with the story as what it's about.
  function askStory(s) {
    tapped(s);
    openReply({ id: `stream-${s.id}`, title: s.title, ask: true, about: `[Stream · ${s.name}] ${s.title} (${s.url})` });
  }
  async function toggleSave(s, btn) {
    if (savedPending.has(s.id)) return;
    const on = !isSaved(s.id);
    savedPending.set(s.id, on);
    reflectSave(s.id, true);
    tapWord(btn, on ? 'Saved for later' : 'Unsaved');
    const r = await api('saved', { method: 'POST', body: on ? { id: s.id, topic: s.topic } : { id: s.id, remove: true } });
    savedPending.delete(s.id);
    if (r.status === 200 && r.data && Array.isArray(r.data.saved)) savedList = r.data.saved.map(storyOf).filter(Boolean);
    else if (r.status === 401) { showGate('Your sign-in ran out. Sign in again.'); return; }
    else toast(r.status === 404 ? 'That one just left the Stream, so it couldn’t be saved.' : r.status === 429 ? 'That’s a lot of saving at once. Try again in a few minutes.' : r.offline ? 'Not saved: you look offline.' : 'Not saved. Try once more.');
    reflectSave(s.id, false);
    paintTopics();
    if (topic === 'saved' && tab === 'stream') smooth(() => renderStream(wanted()));
    if (signature() !== painted) smoothPaint();
  }
  function reflectSave(id, pop) {
    for (const n of document.querySelectorAll(`[data-id="${CSS.escape(id)}"]`)) {
      syncSave(n, id);
      const b = n.querySelector('.s-save');
      if (pop && b && !reduced) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    }
  }

  // Live now: the freshest few from the Stream, at the top of the Feed. Stories with his words first, then the newest
  // (a topic he likes counts as a few hours newer), at most two from one topic so it stays a mix.
  function livePicks() {
    const pool = [...stream.values()].filter((s) => topicOn(s.topic) && s.time > now() - 12 * HOUR);
    const picks = []; const per = {};
    const take = (s) => { if (picks.length >= 8 || picks.includes(s) || (per[s.topic] || 0) >= 2) return; picks.push(s); per[s.topic] = (per[s.topic] || 0) + 1; };
    pool.filter((s) => s.forYou).sort((a, b) => b.time - a.time).forEach(take);
    const lean = (s) => s.time + Math.max(-2, Math.min(3, weight(kindOfTopic(s.topic)))) * 2 * HOUR;
    pool.sort((a, b) => lean(b) - lean(a)).forEach(take);
    return picks;
  }
  function liveStrip() {
    const picks = livePicks();
    if (!picks.length) return null;
    return keep('strip:live', JSON.stringify(picks.map((s) => [s.id, s.title, s.forYou])), () => ({
      node: el('li', { class: 'node strip-node live-node', 'data-vt': 'live-strip', style: '--dot:var(--aqua)' },
        el('div', { class: 'm-head' }, el('span', { class: 'tag', text: 'Live now' }), el('span', { class: 'live-dot', 'aria-hidden': 'true' }),
          el('button', { type: 'button', class: 'strip-more', onclick: () => setTab('stream'), text: 'The Stream ›' })),
        el('div', { class: 'strip', 'aria-label': 'Live now', onscroll: (e) => stripAt.set('Live now', e.currentTarget.scrollLeft) }, picks.map((s) => el('a', {
          class: 'ev live', href: s.url, target: '_blank', rel: 'noopener noreferrer', style: `--tc:${TOPICS[s.topic].color}`, onclick: () => tapped(s),
        }, el('div', { class: 't' }, `${TOPICS[s.topic].emoji} ${s.name} · `, el('span', { 'data-t': String(s.time), text: ago(s.time) }), s.forYou ? ' · ✦' : ''),
        el('div', { class: 'n2', text: s.title }))))),
    }));
  }

  // ---------- pull down to check again (never wakes Muse OS) ----------
  // On a phone: pull the top of the page down and let go. It re-reads the saved feed and the Stream, then says what
  // that brought. The page follows the finger with a soft rubber band, and springs back.
  const PULL = 72;
  let pullY = null; let pullX = 0; let pulled = 0; let pullBusy = false;
  const pulling = () => pullY != null || pullBusy;
  const coarse = matchMedia('(pointer: coarse)');
  const canPull = () => coarse.matches && inApp() && scrollY <= 0 && $('#sheet').hidden && $('#ask').hidden && $('#lightbox').hidden && $('#inbox').hidden && $('#prs').hidden && $('#confirm').hidden;
  function setPull(px) {
    pulled = px;
    const root = document.documentElement;
    root.style.setProperty('--pull', `${px.toFixed(1)}px`);
    $('#ptr').style.setProperty('--p', Math.min(1, px / PULL).toFixed(3));
    const ready = px >= PULL;
    if ($('#ptr').classList.contains('ready') !== ready && !pullBusy) { $('#ptr').classList.toggle('ready', ready); morphText($('#ptr-t'), ready ? 'Let go to check' : 'Pull to check'); }
  }
  addEventListener('touchstart', (e) => {
    if (pullBusy || e.touches.length !== 1 || !canPull()) { pullY = null; return; }
    pullY = e.touches[0].clientY; pullX = e.touches[0].clientX;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (pullY == null) return;
    const dy = e.touches[0].clientY - pullY; const dx = Math.abs(e.touches[0].clientX - pullX);
    if (!pulled && dx > 10 && dx > dy) { pullY = null; return; } // sideways: a strip being swiped, not a pull
    if (dy <= 0 || scrollY > 0) { if (pulled) setPull(0); document.documentElement.classList.remove('pulling'); return; }
    document.documentElement.classList.add('pulling');
    setPull(reduced ? Math.min(dy, PULL + 10) : 110 * (1 - Math.exp(-dy / 170)));
  }, { passive: true });
  async function letGo() {
    if (pullY == null) return;
    pullY = null;
    const root = document.documentElement;
    root.classList.remove('pulling');
    if (pulled < PULL) { setPull(0); return; }
    pullBusy = true; root.classList.add('pull-busy'); $('#ptr').classList.add('busy');
    setPull(reduced ? 0 : 54); morphText($('#ptr-t'), 'Checking…');
    const t0 = now();
    const n = await syncNow();
    if (now() - t0 < 500) await new Promise((done) => { setTimeout(done, 500 - (now() - t0)); }); // long enough to read
    $('#ptr').classList.remove('busy'); $('#ptr').classList.add('done');
    morphText($('#ptr-t'), n ? `${n} new` : 'You’re up to date');
    setTimeout(() => {
      root.classList.remove('pull-busy'); setPull(0);
      setTimeout(() => { $('#ptr').classList.remove('done', 'ready'); morphText($('#ptr-t'), 'Pull to check', true); pullBusy = false; }, 450);
    }, 900);
  }
  addEventListener('touchend', letGo, { passive: true });
  addEventListener('touchcancel', letGo, { passive: true });

  // ---------- a new version of the page ----------
  // The service worker opens the page from the copy saved on this device, asks the server, and says when the
  // page's files changed. The page then loads the new ones by itself at a quiet moment (nothing half written,
  // nothing open, no finger on the screen) and comes back just as it was: the same place, the same words up
  // top, the glow where it was. So a fix arrives within moments and nothing jumps. (A plain swap, on purpose:
  // a cross-fade between the two pages flickered in testing and held taps back for its length.)
  // Never twice in a minute; where the browser can't note the time, the new files show at the next open.
  const RELOAD = 'musefeed.reload';
  let back = null; // set when this load is one of those
  try { const last = JSON.parse(sessionStorage.getItem(RELOAD) || 'null'); if (last && now() - last.at < 15000) back = last; } catch { /* fine */ }
  if (back) { document.documentElement.classList.add('quiet'); setTimeout(() => document.documentElement.classList.remove('quiet'), 1500); }
  let newer = false; let touched = 0; let checkedAt = now();
  const calm = () => !saying && !acting.size && !sayText.value.trim() && !sayPics.items.length && $('#sheet').hidden && $('#ask').hidden && $('#lightbox').hidden
    && $('#inbox').hidden && $('#prs').hidden && $('#confirm').hidden && !prBusy && !pulling() && !streamQueue.length && ($('#gate').hidden || $('#codebox').hidden) && !(synth && synth.speaking) && !(document.activeElement && document.activeElement.tagName === 'TEXTAREA')
    && (document.hidden || now() - touched > 1500);
  function renew() {
    if (!newer || !calm()) return;
    newer = false;
    try {
      const last = JSON.parse(sessionStorage.getItem(RELOAD) || 'null');
      if (last && now() - last.at < 60000) return;
      sessionStorage.setItem(RELOAD, JSON.stringify({ at: now(), y: Math.round(scrollY), glow: Math.round(($('#aurora').glowAt || 4000) - 4000), order: orderBy }));
    } catch { return; }
    location.replace(location.href); // (a 👍 not saved yet goes out as the page leaves, like any other time)
  }
  for (const what of ['pointerdown', 'touchmove', 'wheel', 'scroll', 'keydown']) addEventListener(what, () => { touched = now(); }, { capture: true, passive: true });
  if ('serviceWorker' in navigator) {
    const sw = navigator.serviceWorker;
    sw.addEventListener('message', (e) => { if (e.data && e.data.type === 'muse-feed-updated') { newer = true; renew(); } });
    setInterval(renew, 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { renew(); return; }
      // Back at the front after a while (an installed app can stay open for days): ask for a check.
      if (now() - checkedAt > 600000 && sw.controller) { checkedAt = now(); sw.controller.postMessage({ type: 'muse-feed-check' }); }
    });
    addEventListener('load', () => { sw.register('/feed/sw.js', { scope: '/feed/', updateViaCache: 'none' }).catch(() => {}); });
  }

  // What the Hub tab (hub.js) borrows from here: the API, the toast, the inbox and the PRs panel's passkey merge.
  // muselabs.app/feed#home (🏠 Home mode, the heads-up text links here): the Hub, scrolled to Unblock.
  addEventListener('hashchange', () => { if (!signedIn) return; if (location.hash === '#home') setTab('hub'); else if (hashTab() && hashTab() !== tab) setTab(hashTab()); });
  window.MuseNav = { go: (name) => { if (TABS.includes(name)) setTab(name); } }; // (what the pages use to open another: a door button, never a tab's own button)
  window.MuseHost = { api, toast, remember, sendError, nextCheck, prAction, zoom: (list, i) => { if (Array.isArray(list) && list.length) openLightbox(list, Math.min(Math.max(0, Number(i) || 0), list.length - 1)); }, prsReady: () => prState !== 'setup', livePrs: () => (Array.isArray(prs) ? prs : null), liveBuilds: () => builds, refreshPrs: () => loadPrs(), check: () => load() };
  setStatus(); boot();
  if (back) { // boot() has put the saved feed on screen by now: back to the same place, with the same words up top
    if (back.y > 0) scrollTo({ top: back.y, behavior: 'instant' });
    if (signedIn) { // it was live a moment ago: the status line says so from the first frame, with no roll
      statusNote = ''; live = true;
      const line = $('#status'); line.replaceChildren(); for (const a of line.getAnimations()) a.cancel();
      setStatus();
    }
  }
})();
