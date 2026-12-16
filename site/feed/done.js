// The ✅ Done tab (Dec 9: "I want everything consolidated on a site I can use anywhere"): Muse Done's cards, what
// agents finished for Moo, newest first, grouped by day, with their pictures, clips and links.
// - It comes with the feed (GET /feed/api/feed › done): done.json in the vault, Muse Done mirrored by muse-os
//   scripts/done_sync.py. No Claude turn to look at it.
// - Pictures load from the signed-in picture route as they scroll into view; a clip (a GIF made small) is fetched as
//   a blob when it's on screen and plays silently on a loop, like a GIF (Safari won't stream a video without byte
//   ranges, and a blob needs none). Off screen, clips pause.
// - Every word is drawn as text (never as HTML); links are https only.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* fine */ } },
  };
  const PAGE = 24; // cards drawn at first; "Show more" adds the next ones
  let done = null;
  let project = store.get('musedone.project') || 'all';
  let shown = PAGE;
  let painted = '';
  const src = (path) => `/feed/api/picture?path=${encodeURIComponent(path)}`;
  const blobs = new Map(); // path → object URL, kept while the page is open

  const ms = (v) => Date.parse(String(v || '')) || 0;
  const dayKey = (t) => new Date(t).toDateString();
  function dayLabel(t) {
    const today = new Date(); const d = new Date(t);
    const diff = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 864e5);
    if (diff <= 0) return 'Today';
    if (diff === 1) return 'Yesterday';
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const projName = (p) => String(p || 'other').replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

  // ---------- media, lazily ----------
  const seen = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = e.target;
      if (v.tagName !== 'VIDEO') continue;
      if (e.isIntersecting) { wake(v); } else if (!v.paused) v.pause();
    }
  }, { rootMargin: '200px 0px' }) : null;
  async function wake(v) {
    const path = v.dataset.path;
    if (!v.src) {
      if (v.dataset.loading) return;
      v.dataset.loading = '1';
      try {
        let url = blobs.get(path);
        if (!url) {
          const r = await fetch(src(path), { credentials: 'same-origin' });
          if (!r.ok) throw new Error(String(r.status));
          url = URL.createObjectURL(await r.blob()); blobs.set(path, url);
        }
        v.src = url;
      } catch { v.closest('.done-m')?.classList.add('broken'); return; } finally { delete v.dataset.loading; }
    }
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches || !v.loop) v.play().catch(() => {});
  }
  function mediaEl(m) {
    const { el } = window.MuseUI;
    const ratio = m.w && m.h ? `${m.w} / ${m.h}` : '4 / 3';
    let inner;
    if (m.kind === 'video' || /\.mp4$/.test(m.src)) {
      inner = el('video', { muted: true, playsinline: true, loop: m.loop || null, controls: m.loop ? null : true, preload: 'none', 'data-path': m.src, 'aria-label': m.alt || m.caption || 'A clip' });
      inner.muted = true;
      inner.addEventListener('loadeddata', () => inner.closest('.done-m')?.classList.add('ready'));
      if (seen) seen.observe(inner); else wake(inner);
      if (m.loop) inner.addEventListener('click', () => (inner.paused ? inner.play().catch(() => {}) : inner.pause()));
    } else {
      inner = el('img', { src: src(m.src), alt: m.alt || m.caption || '', loading: 'lazy', decoding: 'async' });
      const ready = () => inner.closest('.done-m')?.classList.add('ready');
      inner.addEventListener('load', ready); inner.addEventListener('error', () => inner.closest('.done-m')?.classList.add('broken'));
      inner.addEventListener('click', (e) => { const f = e.currentTarget.closest('.done-m'); f.classList.toggle('big'); });
    }
    const fig = el('figure', { class: 'done-m', style: `aspect-ratio: ${ratio}` }, inner, m.caption ? el('figcaption', { text: m.caption }) : null);
    if (inner.tagName === 'IMG' && inner.complete && inner.naturalWidth) fig.classList.add('ready');
    return fig;
  }

  function card(c) {
    const ui = window.MuseUI; const { el } = ui;
    const t = ms(c.at);
    const media = ui.arr(c.media);
    return el('article', { class: 'hub-card done-card', style: `view-transition-name: d-${ui.vt(c.id)}` },
      el('div', { class: 'hub-top' },
        el('span', { class: 'hub-kind', text: c.emoji || '✅' }),
        el('h3', { text: c.title }),
        t ? el('span', { class: 'done-t', text: clock(t) }) : null),
      c.detail ? el('p', { class: 'hub-line' }, ui.inline(c.detail)) : null,
      media.length ? el('div', { class: `done-media n${Math.min(media.length, 3)}` }, media.map(mediaEl)) : null,
      ui.arr(c.links).length ? el('div', { class: 'proj-links' }, c.links.map((l) => (ui.safeUrl(l.url) ? el('a', { class: 'chipbtn small', href: l.url, target: '_blank', rel: 'noopener noreferrer', text: `${l.label} ↗` }) : null))) : null,
      el('p', { class: 'hub-by', text: [projName(c.project), c.by].filter(Boolean).join(' · ') }));
  }

  function build() {
    const ui = window.MuseUI; const { el } = ui;
    const box = el('div', { class: 'hub-in done-in' });
    if (!done) { box.append(ui.skeleton()); return box; }
    const all = ui.arr(done.cards).slice().sort((a, b) => ms(b.at) - ms(a.at));
    // One project, one chip, however its cards capitalise it ("Muse penguin" and "Muse Penguin" are one project).
    const byKey = new Map();
    for (const c of all) { const raw = String(c.project || 'other'); const k = raw.toLowerCase(); if (!byKey.has(k)) byKey.set(k, new Map()); const m = byKey.get(k); m.set(raw, (m.get(raw) || 0) + 1); }
    const projects = [...byKey.entries()].map(([k, m]) => ({ k, name: [...m.entries()].sort((a, b) => b[1] - a[1])[0][0], n: [...m.values()].reduce((a, b) => a + b, 0) })).sort((a, b) => b.n - a.n);
    if (project !== 'all' && !byKey.has(project)) project = 'all';
    const list = all.filter((c) => project === 'all' || String(c.project || 'other').toLowerCase() === project);
    const week = all.filter((c) => Date.now() - ms(c.at) < 7 * 864e5).length;

    box.append(el('div', { class: 'hub-head' },
      el('h2', { class: 'hub-h2', text: `Done · ${all.length}` }),
      el('span', { class: 'faint small', text: week ? `${week} this week` : '' })));
    if (projects.length > 1) {
      box.append(el('div', { class: 'filters', role: 'group', 'aria-label': 'Project' },
        [['all', 'All', all.length], ...projects.map((p) => [p.k, projName(p.name), p.n])].map(([k, label, n]) => el('button', {
          type: 'button', 'aria-pressed': String(project === k), text: `${label} ${n}`,
          onclick: () => { project = k; shown = PAGE; store.set('musedone.project', k); paint(true); },
        }))));
    }
    if (!list.length) { box.append(el('p', { class: 'faint proj-none', text: 'Nothing finished here yet.' })); return box; }
    let lastDay = '';
    const cards = el('div', { class: 'hub-cards' });
    for (const c of list.slice(0, shown)) {
      const t = ms(c.at); const k = t ? dayKey(t) : 'undated';
      if (k !== lastDay) { cards.append(el('h3', { class: 'proj-group', text: t ? dayLabel(t) : 'Earlier' })); lastDay = k; }
      cards.append(card(c));
    }
    box.append(cards);
    if (list.length > shown) {
      box.append(el('button', { type: 'button', class: 'chip-fold done-more', text: `Show ${Math.min(PAGE, list.length - shown)} more`, onclick: () => { shown += PAGE; paint(true); } }));
    }
    box.append(el('p', { class: 'foot', text: 'What agents finished for you, the same cards as Muse Done on claude.ai. Pictures and clips stay private to you.' }));
    return box;
  }

  function paint(morph = false) {
    const view = $('#view-done'); if (!view || !window.MuseUI) return;
    const sig = JSON.stringify([done && done.at, done && done.cards && done.cards.length, project, shown, new Date().toDateString()]);
    if (sig === painted && view.firstElementChild) return;
    painted = sig;
    const swap = () => view.replaceChildren(build());
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if ((morph || view.firstElementChild) && !calm && !view.hidden && document.startViewTransition) { try { document.startViewTransition(swap); return; } catch { /* plain */ } }
    swap();
  }

  window.MuseTabs = window.MuseTabs || {};
  window.MuseTabs.done = {
    apply(data) {
      if (data && data.done && typeof data.done === 'object') done = data.done;
      else if (data && data.done === null && !done) done = { cards: [], at: '' };
      if (!$('#view-done')?.hidden) requestAnimationFrame(() => paint());
    },
    shown() { paint(); },
  };
})();
