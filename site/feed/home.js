// The 🏠 Home tab (Moo, Dec 11: "where can i see it all?", then "what if i want to see it at work i thought we were
// moving to make everything be on the feed page"): Muse Home, moved here from its claude.ai artifact. One calm page,
// five parts, in the Hub's look:
//   ▶️ Ready for you   what he can try right now, each with how to open it
//   🎮 Gameplay        each game's newest clip, as small screens; a tap opens one big (with sound where it has some)
//   💸 Money Lab       the scoreboard in plain words, what's ready to sell (grades, prices, music previews), ventures
//   💡 What we learned short lessons and where each one lives now
//   🙋 Your taps       only what truly waits on him, and a door to the Hub
// - Dec 20, 2026 (Hub live pull, Phase 2): Home is read from the vault when the tab opens (GET /feed/api/home, one blob
//   read of home.json with an ETag) and re-checked every minute while it is open, the Conductor's way. The copy that
//   rides in the feed payload (GET /feed/api/feed › home) is a first-paint fallback only, and it always carries its own
//   age label. A read that fails says so in a plain line and tries again by itself; content is never drawn without its age.
// - Pictures, clips and music previews are the vault's "done/<file>" media, from the signed-in picture route. A clip is
//   fetched as a blob when its screen scrolls into view and plays silently on a loop (Safari won't stream a video
//   without byte ranges, and a blob needs none); off screen it pauses. Reduce Motion: clips wait for a tap.
// - Every word is drawn as text (never as HTML); links are https only.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const src = (path) => `/feed/api/picture?path=${encodeURIComponent(path)}`;
  const isVid = (p) => /\.mp4$/.test(p || '');
  let home = null;
  let painted = '';
  let etag = '';
  let routed = false; // true once the route has answered: from then on the feed payload's copy is ignored
  let loadProblem = '';
  const host = () => window.MuseHost || null;

  async function load() {
    const h = host(); if (!h) return;
    const r = await h.api('home', { headers: etag ? { 'if-none-match': etag } : {} });
    if (r.status === 304) { loadProblem = ''; paint(); return; } // (nothing new, but its age label keeps counting)
    if (r.status === 200 && r.data) {
      etag = r.etag || ''; loadProblem = ''; routed = true;
      home = r.data.home && typeof r.data.home === 'object' ? r.data.home : {};
      paint(); return;
    }
    loadProblem = r.status === 401 ? 'Sign in again to see Home.' : r.offline ? 'You look offline. It tries again by itself.' : 'The vault didn’t answer. It tries again by itself.';
    paint();
  }

  // A title's leading emoji and the words after it ("🏀 Sports" → ["🏀", "Sports"]).
  const EMOJI = /^(\p{Extended_Pictographic}️?(?:‍\p{Extended_Pictographic}️?)*)\s+(.+)$/u;
  const split = (t) => { const m = EMOJI.exec(String(t || '')); return m ? [m[1], m[2]] : ['', String(t || '')]; };

  // ---------- media: one fetch per file, kept while the page is open ----------
  const blobs = new Map(); // path → a promise of its object URL
  function blob(path) {
    if (!blobs.has(path)) {
      blobs.set(path, fetch(src(path), { credentials: 'same-origin' })
        .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
        .then((b) => URL.createObjectURL(b))
        .catch((e) => { blobs.delete(path); throw e; }));
    }
    return blobs.get(path);
  }
  const seen = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const e of entries) { if (e.isIntersecting) wake(e.target); else if (!e.target.paused) e.target.pause(); }
  }, { rootMargin: '160px 0px' }) : null;
  async function wake(v) {
    const box = v.closest('.home-screen');
    if (!v.src) {
      if (v.dataset.loading) return;
      v.dataset.loading = '1';
      try { v.preload = 'auto'; v.src = await blob(v.dataset.path); } catch { if (box) { box.classList.remove('loading'); box.classList.add('broken'); const l = box.querySelector('.home-clip-load'); if (l) l.textContent = 'Clip failed to load'; } return; } finally { delete v.dataset.loading; }
    }
    if (!calm()) v.play().catch(() => {});
  }
  // A little lit screen: a picture, or a clip that plays by itself while it's on screen.
  function screen(path, { alt = '', fit = 'cover', sound = false } = {}) {
    const { el } = window.MuseUI;
    const box = el('span', { class: `home-screen ${fit}` });
    const ready = () => { box.classList.add('ready'); box.classList.remove('loading'); };
    if (isVid(path)) {
      // No poster/thumbnail field exists in the feed data for these clips (checked home.json Dec 15), so the
      // not-yet-loaded state is a labelled loading placeholder instead; it clears on the first frame.
      box.classList.add('loading');
      const v = el('video', { playsinline: true, loop: true, preload: 'metadata', 'data-path': path, 'aria-label': alt });
      v.muted = true; v.defaultMuted = true;
      v.addEventListener('loadeddata', ready); v.addEventListener('loadedmetadata', () => { if (calm()) ready(); });
      v.addEventListener('error', () => { box.classList.remove('loading'); box.classList.add('broken'); const l = box.querySelector('.home-clip-load'); if (l) l.textContent = 'Clip failed to load'; });
      box.append(v, el('span', { class: 'home-clip-load', 'aria-hidden': 'true', text: 'Loading clip…' }), el('span', { class: 'home-play', 'aria-hidden': 'true', text: '▶' }));
      if (seen) seen.observe(v); else wake(v);
    } else {
      const img = el('img', { src: src(path), alt, loading: 'lazy', decoding: 'async' });
      img.addEventListener('load', ready); img.addEventListener('error', () => box.classList.add('broken'));
      box.append(img);
      if (img.complete && img.naturalWidth) ready();
    }
    if (sound) box.append(el('span', { class: 'home-snd', text: '🔊 sound' }));
    return box;
  }

  // ---------- one thing, big: the clip with its controls (and sound), its words and its links ----------
  let big = null; let from = null;
  function closeBig() {
    if (!big) return;
    const box = big; big = null;
    box.classList.remove('show');
    const v = box.querySelector('video'); if (v) v.pause();
    setTimeout(() => box.remove(), calm() ? 0 : 320);
    if (from && from.isConnected) from.focus({ preventScroll: true });
  }
  function openBig(it, opener) {
    const { el } = window.MuseUI;
    closeBig(); from = opener;
    const path = it.clip || it.media;
    const fig = el('figure', { class: 'home-big-fig' });
    if (isVid(path)) {
      const v = el('video', { controls: true, playsinline: true, loop: true, preload: 'metadata', 'aria-label': it.title });
      v.muted = !it.sound;
      blob(path).then((u) => {
        if (!v.isConnected) return;
        v.src = u;
        // A clip with sound starts with it when the browser allows; else it starts silent and the controls have the sound.
        if (!calm()) v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
      }).catch(() => fig.classList.add('broken'));
      fig.append(v);
    } else fig.append(el('img', { src: src(path), alt: it.title }));
    const x = el('button', { type: 'button', class: 'home-big-x', 'aria-label': 'Close', text: '✕', onclick: closeBig });
    const words = el('figcaption', {},
      el('h3', { text: it.title }),
      it.line ? el('p', { text: it.line }) : null,
      it.how ? el('p', { class: 'how', text: it.how }) : null,
      linkRow(it.links, true));
    fig.append(words);
    big = el('div', { class: 'home-big', role: 'dialog', 'aria-modal': 'true', 'aria-label': it.title }, fig, x);
    big.addEventListener('click', (e) => { if (e.target === big) closeBig(); });
    for (const t of ['touchstart', 'touchmove']) big.addEventListener(t, (e) => e.stopPropagation(), { passive: true }); // the page under it stays put (no pull-to-check)
    document.body.append(big);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (big) big.classList.add('show'); }));
    x.focus({ preventScroll: true });
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && big) closeBig(); });

  // ---------- music previews: one at a time, fetched on the first tap ----------
  const audio = new Audio(); let playing = '';
  const fmt = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '');
  const trackBtn = (path) => [...document.querySelectorAll('.home-tr')].find((b) => b.dataset.path === path) || null;
  function showTrack(b, state) { // '' (resting), 'loading', 'on'
    if (!b) return;
    b.classList.toggle('on', state === 'on'); b.classList.toggle('loading', state === 'loading');
    b.setAttribute('aria-pressed', String(state === 'on'));
    $('.home-tr-i', b).textContent = state === 'on' ? '❚❚' : '▶';
    if (!state) { $('.home-tr-bar i', b).style.transform = 'scaleX(0)'; $('.home-tr-t', b).textContent = 'preview'; }
  }
  function stopAudio() { if (!playing) return; audio.pause(); showTrack(trackBtn(playing), ''); playing = ''; }
  async function toggleTrack(b) {
    const path = b.dataset.path;
    if (playing === path) { stopAudio(); return; }
    stopAudio(); playing = path; showTrack(b, 'loading');
    try {
      const u = await blob(path);
      if (playing !== path) return; // he tapped another one meanwhile
      audio.src = u; await audio.play(); showTrack(trackBtn(path), 'on');
    } catch { if (playing === path) { playing = ''; showTrack(trackBtn(path), ''); const h = window.MuseHost; if (h) h.toast('That preview didn’t load. Try again in a moment.'); } }
  }
  audio.addEventListener('timeupdate', () => {
    const b = playing && trackBtn(playing); if (!b || !audio.duration) return;
    $('.home-tr-bar i', b).style.transform = `scaleX(${Math.min(1, audio.currentTime / audio.duration)})`;
    $('.home-tr-t', b).textContent = fmt(audio.duration - audio.currentTime);
  });
  audio.addEventListener('ended', () => { showTrack(trackBtn(playing), ''); playing = ''; });

  // ---------- pieces ----------
  const goTab = (tab) => { const b = document.getElementById(`tab-${tab}`); if (b) b.click(); };
  const HUB = /^https:\/\/muselabs\.app\/feed\/?(#home)?$/;
  // A link is [label, url]. One that points back at this site's Hub is a door to the Hub tab instead of a new page.
  function go(link, primary = false) {
    const { el, safeUrl } = window.MuseUI;
    if (!link || !safeUrl(link[1])) return null;
    const cls = `btn small${primary ? ' primary' : ''}`;
    if (HUB.test(link[1])) return el('button', { type: 'button', class: cls, text: `${link[0]} ›`, onclick: () => goTab('hub') });
    return el('a', { class: cls, href: link[1], target: '_blank', rel: 'noopener noreferrer', text: `${link[0]} ↗` });
  }
  function linkRow(links, firstPrimary = false) {
    const { el, arr } = window.MuseUI;
    const kids = arr(links).map((l, i) => go(l, firstPrimary && i === 0)).filter(Boolean);
    return kids.length ? el('div', { class: 'hub-row' }, kids) : null;
  }
  const TONE = { ok: 'ok', wait: 'due', hold: 'hold', info: 'info' };
  const chip = (pair) => (pair ? window.MuseUI.el('span', { class: `chip ${TONE[pair[0]] || 'info'}`, text: pair[1] }) : null);
  const sec = (id, emoji, title, side, ...kids) => {
    const { el } = window.MuseUI;
    return el('section', { class: 'hub-sec home-sec', id: `home-${id}`, 'aria-label': title },
      el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2' }, el('span', { class: 'hub-h2-e', 'aria-hidden': 'true', text: emoji }), title), side ? el('span', { class: 'faint small', text: side }) : null),
      kids);
  };
  // The first few rows, and the rest behind one fold (never a wall).
  function firstFew(id, rows, few, label) {
    const { fold, el } = window.MuseUI;
    const out = rows.slice(0, few);
    if (rows.length > few) out.push(fold(`home-${id}`, [el('span', { class: 'hub-h', text: label }), el('span', { class: 'faint', text: `${rows.length - few} more` })], rows.slice(few)));
    return out;
  }
  const opener = (it, kids, cls = 'home-open') => {
    const { el } = window.MuseUI;
    const [, name] = split(it.title);
    return el('button', { type: 'button', class: cls, 'aria-label': `${isVid(it.clip || it.media) ? 'Watch' : 'See'} ${name} big`, onclick: (e) => openBig(it, e.currentTarget) }, kids);
  };

  // ---------- ▶️ Ready for you ----------
  function ready() {
    const { el, arr } = window.MuseUI;
    const list = arr(home.ready); if (!list.length) return null;
    return sec('ready', '▶️', 'Ready for you', `${list.length} to try`,
      el('div', { class: 'hub-cards' }, list.map((it) => {
        const [emoji, name] = split(it.title);
        return el('article', { class: 'hub-card home-ready' },
          el('div', { class: 'home-r' },
            it.media ? opener(it, screen(it.media, { alt: name })) : el('span', { class: 'home-screen home-glyph', 'aria-hidden': 'true', text: emoji || '▶️' }),
            el('div', { class: 'home-r-main' }, el('h3', { text: it.title }), chip(it.status), it.what ? el('p', { class: 'hub-line', text: it.what }) : null)),
          it.how ? el('div', { class: 'hub-md hub-how home-how' }, el('b', { text: 'How to open it' }), el('p', { text: it.how })) : null,
          linkRow(it.links, true));
      })));
  }

  // ---------- 🎮 Gameplay ----------
  function gameplay() {
    const { el, arr } = window.MuseUI;
    const list = arr(home.gameplay).filter((g) => g.media); if (!list.length) return null;
    return sec('gameplay', '🎮', 'Gameplay', 'tap one to watch it big',
      el('div', { class: 'home-clips' }, list.map((it) => opener(it, [
        screen(it.media, { alt: split(it.title)[1], fit: 'contain', sound: it.sound }),
        el('span', { class: 'home-clip-t', text: it.title }),
        it.when ? el('span', { class: 'home-clip-s', text: it.when }) : null,
      ], 'home-clip'))));
  }

  // ---------- 💸 Money Lab ----------
  function product(p) {
    const { el, arr } = window.MuseUI;
    const [emoji, name] = split(p.title);
    const tracks = arr(p.tracks);
    return el('div', { class: 'home-row home-product' },
      el('div', { class: 'home-thumb' }, p.media ? opener(p, screen(p.media, { alt: name })) : el('span', { class: 'home-screen home-glyph', 'aria-hidden': 'true', text: emoji || '📦' })),
      el('div', { class: 'perk-main' },
        el('div', { class: 'home-p-top' }, el('p', { class: 'perk-t', text: name }), el('span', { class: 'home-tag' }, p.grade ? el('b', { class: 'home-grade', title: 'Its grade', text: p.grade }) : null, el('span', { class: 'home-price', text: p.price }))),
        p.note ? el('p', { class: 'perk-s', text: p.note }) : null,
        p.call ? el('p', { class: 'home-call' }, chip(p.call)) : null,
        tracks.length ? el('div', { class: 'home-tracks' }, tracks.map(([label, path]) => el('button', { type: 'button', class: `home-tr${playing === path ? ' on' : ''}`, 'data-path': path, 'aria-pressed': String(playing === path), 'aria-label': `Play ${label}`, onclick: (e) => toggleTrack(e.currentTarget) },
          el('span', { class: 'home-tr-i', 'aria-hidden': 'true', text: playing === path ? '❚❚' : '▶' }),
          el('span', { class: 'home-tr-main' }, el('span', { text: label }), el('span', { class: 'home-tr-bar' }, el('i'))),
          el('span', { class: 'home-tr-t', text: 'preview' })))) : null));
  }
  function money() {
    const { el, arr, fold } = window.MuseUI;
    const m = home.money; if (!m) return null;
    const areas = arr(m.areas).map((a) => {
      const [emoji, name] = split(a.name);
      return el('div', { class: 'home-row' },
        el('span', { class: 'perk-e', 'aria-hidden': 'true', text: emoji || '•' }),
        el('div', { class: 'perk-main' }, el('p', { class: 'perk-t', text: name }), a.plain ? el('p', { class: 'perk-s', text: a.plain }) : null),
        el('b', { class: `home-num${/^[−-]/.test(a.result) ? ' neg' : ''}`, text: a.result }));
    });
    const leading = arr(m.leading);
    const products = arr(m.products).map(product);
    const ventures = arr(m.ventures).map((v) => {
      const [emoji, name] = split(v.title);
      return el('div', { class: 'home-row' },
        el('span', { class: 'perk-e', 'aria-hidden': 'true', text: emoji || '•' }),
        el('div', { class: 'perk-main' }, el('p', { class: 'perk-t', text: name }), el('p', { class: 'perk-s', text: v.next })),
        el('span', { class: `chip ${v.who === 'you' ? 'due' : 'info'}`, text: v.who === 'you' ? 'your move' : 'an agent has it' }));
    });
    return sec('money', '💸', 'Money Lab', '',
      el('div', { class: 'hub-panel home-panel' },
        m.headline ? el('p', { class: 'home-headline', text: m.headline }) : null,
        areas,
        leading.length || m.rule ? fold('home-leading', [el('span', { class: 'hub-h', text: 'What’s leading' }), el('span', { class: 'faint', text: m.asof || '' })],
          [leading.length ? el('ul', { class: 'hub-list home-dots' }, leading.map((l) => el('li', {}, el('span', { class: 'dot' }), l))) : null, m.rule ? el('p', { class: 'hub-sub home-rule', text: m.rule }) : null]) : null),
      products.length ? [el('h3', { class: 'proj-group', text: 'Ready to sell' }),
        el('div', { class: 'hub-panel home-panel' }, firstFew('shelf', products, 6, `All ${products.length}, with the ones on hold`)),
        m.launch ? el('p', { class: 'hub-sub', text: m.launch }) : null] : null,
      ventures.length ? [el('h3', { class: 'proj-group', text: 'Ventures and their next step' }),
        el('div', { class: 'hub-panel home-panel' }, firstFew('ventures', ventures, 4, `All ${ventures.length} ventures`))] : null);
  }

  // ---------- 💡 What we learned ----------
  function learned() {
    const { el, arr } = window.MuseUI;
    const rows = arr(home.lessons).map((l) => el('div', { class: 'home-row home-lesson' },
      el('div', { class: 'perk-main' }, el('p', { class: 'perk-t', text: l.title }), el('p', { class: 'perk-s', text: l.line }),
        l.lives ? el('p', { class: 'home-lives' }, el('b', { text: 'Lives in ' }), l.lives) : null)));
    if (!rows.length) return null;
    return sec('learned', '💡', 'What we learned', 'and where it lives now', el('div', { class: 'hub-panel home-panel' }, firstFew('lessons', rows, 4, `All ${rows.length} lessons`)));
  }

  // ---------- 🙋 Your taps ----------
  const WHERE = { phone: '📱 on your phone', anywhere: '✨ anywhere', 'muse-pro': '💻 at muse-pro', mac: '🖥️ at the Mac' };
  function taps() {
    const { el } = window.MuseUI;
    return sec('taps', '🙋', 'Your taps', 'one place now',
      el('p', { class: 'hub-sub', text: 'Everything waiting on you lives in one place: the Hub tab, grouped by how long it takes. Nothing waits here anymore, so there is only one list to check.' }),
      el('button', { type: 'button', class: 'btn small hub-door', text: 'Open the Hub ›', onclick: () => goTab('hub') }));
  }

  function build() {
    const ui = window.MuseUI; const { el } = ui;
    const box = el('div', { class: 'hub-in home-in' });
    if (!home) { box.append(ui.skeleton()); if (loadProblem) box.append(el('p', { class: 'faint proj-none', text: loadProblem })); return box; }
    const parts = [['ready', '▶️ Ready', ready()], ['gameplay', '🎮 Gameplay', gameplay()], ['money', '💸 Money', money()], ['learned', '💡 Learned', learned()], ['taps', '🙋 Taps', taps()]].filter((p) => p[2]);
    if (!parts.length) { box.append(el('p', { class: 'faint proj-none', text: loadProblem || 'Home is empty for now. Muse OS fills it from your vault.' })); return box; }
    const updatedDate = home.updated ? new Date(home.updated) : null;
    const updatedLabel = updatedDate && !isNaN(updatedDate) ? `Updated ${new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short' }).format(updatedDate)}` : '';
    box.append(el('div', { class: 'hub-calm home-calm' },
      el('span', { class: 'hub-calm-icon', 'aria-hidden': 'true', text: '🏠' }),
      el('p', {}, el('b', { text: 'Home' }), ' · everything in one calm place'),
      el('span', { class: 'small' }, updatedLabel ? el('b', { text: updatedLabel }) : null, updatedLabel ? ' · ' : null, ui.freshTag(home.updated), routed ? null : ' · from the feed’s copy')));
    if (loadProblem) box.append(el('p', { class: 'fresh-banner', role: 'alert', text: loadProblem }));
    const stale = ui.staleNote(home.updated, 'Home'); if (stale) box.append(stale);
    if (home.intro) box.append(el('p', { class: 'hub-sub home-intro', text: home.intro }));
    box.append(el('nav', { class: 'filters home-jump', 'aria-label': 'Jump to' }, parts.map(([id, label]) => el('button', {
      type: 'button', text: label,
      onclick: () => { const s = document.getElementById(`home-${id}`); if (s) s.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' }); },
    }))));
    for (const p of parts) box.append(p[2]);
    box.append(el('p', { class: 'foot', text: 'Read from one file in your vault each time you open this tab. Clips play as you scroll; tap one to watch it big. Grades and ship or hold calls come from the quality passes. Pictures, clips and numbers stay private to you.' }));
    return box;
  }

  function paint(morph = false) {
    const view = $('#view-home'); if (!view || !window.MuseUI) return;
    const sig = JSON.stringify([home, loadProblem, routed, window.MuseUI.freshness(home && home.updated).label]);
    if (sig === painted && view.firstElementChild) return;
    painted = sig;
    const swap = () => view.replaceChildren(build());
    if ((morph || view.firstElementChild) && !calm() && !view.hidden && document.startViewTransition) { try { document.startViewTransition(swap); return; } catch { /* plain */ } }
    swap();
  }

  window.MuseTabs = window.MuseTabs || {};
  window.MuseTabs.home = {
    apply(data) {
      if (routed) return; // the route has answered: its copy is the live one
      if (data && data.home && typeof data.home === 'object') home = data.home;
      else if (data && data.home === null && !home) home = {};
      if (!$('#view-home')?.hidden) requestAnimationFrame(() => paint());
    },
    shown() { paint(); load(); },
  };
  // While it is open: re-check every minute (an ETag, so usually nothing comes back).
  setInterval(() => { const v = $('#view-home'); if (v && !v.hidden && !document.hidden) load(); }, 60e3);
  // A preview stops when he leaves the tab (nothing plays where he can't see its button).
  document.addEventListener('DOMContentLoaded', () => {
    const tabs = $('#tabs'); if (tabs) tabs.addEventListener('click', () => requestAnimationFrame(() => { if ($('#view-home')?.hidden) stopAudio(); }));
  });
})();
