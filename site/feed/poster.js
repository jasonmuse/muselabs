// The 📮 Poster tab (Moo, Dec 19, 2026: "is there a nice ui to see muse poster's posts easily yet?").
// - What it shows: Muse Poster's posts at a glance, per account: what goes out in the next seven days,
//   what is held, and what already landed, with the real link for each platform. Queue depth is counted
//   from the data on screen, so a thin account is obvious instead of hiding behind a quiet week.
// - Where it comes from: GET /feed/api/poster, which reads the very files the Poster runs on
//   (Notes/Poster/queue.json and Notes/Poster/posted.jsonl in the vault), read when the tab opens and
//   re-checked every minute while it is open (an ETag, so usually nothing comes back).
// - Read-only: nothing here queues, holds or sends. The queue is written by Muse OS; this page only
//   ever draws it. Every word is drawn as text (never as HTML); links are https only.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let data = null;
  let etag = '';
  let loadProblem = '';
  let loaded = false;
  let painted = '';

  const host = () => window.MuseHost || null;

  const PLATFORM_NAMES = { instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube', tiktok: 'TikTok' };
  const PLATFORM_ORDER = ['instagram', 'facebook', 'youtube', 'tiktok'];
  const WEEK = 7 * 864e5;

  // Times are the Poster's own (Eastern), drawn the same way Home and Conductor draw theirs.
  const etDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const whenOf = (iso) => {
    const d = iso ? new Date(iso) : null;
    if (!d || isNaN(d)) return '';
    const day = etDay(d);
    const now = new Date();
    const label = day === etDay(now) ? 'Today' : day === etDay(new Date(now.getTime() + 864e5)) ? 'Tomorrow'
      : new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' }).format(d);
    const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(d);
    return `${label} · ${time}`;
  };
  const landedOf = (iso) => {
    const d = iso ? new Date(iso) : null;
    if (!d || isNaN(d)) return '';
    const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }).format(d);
    const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(d);
    return `${day} · ${time}`;
  };

  async function load() {
    const h = host(); if (!h) return;
    const r = await h.api('poster', { headers: etag ? { 'if-none-match': etag } : {} });
    if (r.status === 304) return;
    if (r.status === 200 && r.data) {
      etag = r.etag || '';
      loadProblem = '';
      loaded = true;
      data = r.data.poster || null;
      paint();
      return;
    }
    if (!data) {
      loadProblem = r.status === 401 ? 'Sign in again to see the Poster board.' : r.offline ? 'You look offline. It tries again by itself.' : 'The vault didn’t answer. It tries again by itself.';
      paint();
    }
  }

  function paint() {
    const view = $('#view-poster'); if (!view || !window.MuseUI) return;
    const sig = JSON.stringify([data, loadProblem, etag]);
    if (sig === painted && view.firstElementChild) return;
    painted = sig;
    const swap = () => view.replaceChildren(build());
    if (view.firstElementChild && !calm() && !view.hidden && document.startViewTransition) { try { document.startViewTransition(swap); return; } catch { /* plain */ } }
    swap();
  }

  // ---------- pieces (the Hub's shapes, the same ones Conductor uses) ----------
  function sec(id, title, side, kids) {
    const { el } = window.MuseUI;
    const body = (Array.isArray(kids) ? kids : [kids]).filter((k) => k != null && k !== '');
    if (!body.length) return null;
    return el('section', { class: 'hub-sec cond-sec', id: `post-${id}`, 'aria-label': title },
      el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2', text: title }), side ? el('span', { class: 'faint small', text: side }) : null),
      body);
  }
  const panel = (rows) => {
    const { el } = window.MuseUI;
    const list = (Array.isArray(rows) ? rows : [rows]).filter((r) => r != null);
    return list.length ? el('div', { class: 'hub-panel' }, list) : null;
  };
  const row = (main, side) => {
    const { el } = window.MuseUI;
    return el('div', { class: 'cond-row' }, el('div', { class: 'cond-main' }, main), side ? el('div', { class: 'cond-side' }, side) : null);
  };
  const chip = (tone, text) => (text ? window.MuseUI.el('span', { class: `chip ${tone}`, text }) : null);
  const groupHead = (text) => window.MuseUI.el('h3', { class: 'proj-group cond-group', text });

  // Queue rows sharing a card are one post going out platform by platform: one row, its platforms named.
  function cardGroups(items) {
    const byCard = new Map();
    for (const it of items) {
      if (!byCard.has(it.card)) byCard.set(it.card, []);
      byCard.get(it.card).push(it);
    }
    return [...byCard.values()].map((group) => {
      const sorted = group.slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      return {
        card: sorted[0].card,
        at: sorted[0].at,
        title: sorted.map((i) => i.title).find(Boolean) || '',
        held: sorted.every((i) => i.status === 'held'),
        ok: sorted.some((i) => i.ok),
        platforms: PLATFORM_ORDER.filter((p) => sorted.some((i) => i.platform === p))
          .map((p) => ({ platform: p, held: sorted.filter((i) => i.platform === p).every((i) => i.status === 'held') })),
      };
    }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  function upcomingRow(g) {
    const { el } = window.MuseUI;
    const names = g.platforms.map((p) => `${PLATFORM_NAMES[p.platform] || p.platform}${p.held && !g.held ? ' (held)' : ''}`).join(' · ');
    return row([
      el('p', { class: 'hub-line' }, el('b', { text: g.title || g.card })),
      el('p', { class: 'hub-sub', text: names }),
    ], el('span', { class: 'cond-side-stack' },
      el('span', { class: 'cond-when', text: whenOf(g.at) }),
      g.held ? chip('hold', 'Held') : chip('wait', 'Queued'),
      !g.held && !g.ok ? chip('', 'No OK yet') : null));
  }

  function landedRow(g) {
    const { el, safeUrl } = window.MuseUI;
    const links = g.records.slice()
      .sort((a, b) => PLATFORM_ORDER.indexOf(a.platform) - PLATFORM_ORDER.indexOf(b.platform))
      .map((r) => {
        const href = safeUrl(r.url);
        return href ? el('a', { class: 'chipbtn small', href, target: '_blank', rel: 'noreferrer' }, `${PLATFORM_NAMES[r.platform] || r.platform} `, el('span', { 'aria-hidden': 'true', text: '↗' })) : null;
      }).filter(Boolean);
    return row([
      el('p', { class: 'hub-line' }, el('b', { text: g.title || g.card })),
      links.length ? el('p', { class: 'post-links' }, links) : null,
    ], el('span', { class: 'cond-side-stack' },
      el('span', { class: 'cond-when', text: landedOf(g.at) }),
      chip('ok', 'Landed')));
  }

  function landedGroups(records) {
    const byCard = new Map();
    for (const r of records) {
      if (!byCard.has(r.card)) byCard.set(r.card, []);
      byCard.get(r.card).push(r);
    }
    return [...byCard.values()].map((group) => ({
      card: group[0].card,
      at: group.map((r) => r.postedAt).sort()[group.length - 1],
      title: group.map((r) => r.title).find(Boolean) || '',
      records: group,
    })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }

  function accountSection(acct) {
    const { el, arr } = window.MuseUI;
    const now = Date.now();
    const mine = arr(data.queue).filter((i) => i.page === acct.page);
    const week = cardGroups(mine.filter((i) => i.status !== 'held' && Date.parse(i.at) <= now + WEEK));
    const later = cardGroups(mine.filter((i) => i.status !== 'held' && Date.parse(i.at) > now + WEEK)).length;
    const held = cardGroups(mine.filter((i) => i.status === 'held'));
    const landed = landedGroups(arr(data.posted).filter((r) => r.page === acct.page)).slice(0, 6);
    const depth = [
      week.length ? `${week.length} this week` : 'nothing queued',
      held.length ? `${held.length} held` : '',
      later ? `${later} more after` : '',
    ].filter(Boolean).join(' · ');
    const kids = [];
    if (week.length) kids.push(groupHead('Coming up'), panel(week.map(upcomingRow)));
    if (held.length) kids.push(groupHead('Held'), panel(held.map(upcomingRow)));
    if (!week.length && !held.length && landed.length) kids.push(el('p', { class: 'faint small', text: 'Nothing queued right now.' }));
    if (landed.length) kids.push(groupHead('Landed lately'), panel(landed.map(landedRow)));
    if (!kids.length) kids.push(el('p', { class: 'faint proj-none', text: 'Nothing queued, nothing landed yet.' }));
    return sec(acct.page, acct.handle, depth, kids);
  }

  function build() {
    const ui = window.MuseUI; const { el, arr } = ui;
    const box = el('div', { class: 'hub-in cond-in' });
    if (!data) {
      box.append(ui.skeleton());
      if (loadProblem) box.append(el('p', { class: 'faint proj-none', text: loadProblem }));
      else if (loaded) box.append(el('p', { class: 'faint proj-none', text: 'The vault has no Poster queue right now. If the queue is really empty, Muse OS has gone quiet, and that is worth a look in chat.' }));
      return box;
    }
    const now = Date.now();
    const queuedWeek = arr(data.queue).filter((i) => i.status !== 'held' && Date.parse(i.at) <= now + WEEK).length;
    const heldCount = arr(data.queue).filter((i) => i.status === 'held').length;
    const counts = [
      `${queuedWeek} queued in the next 7 days`,
      heldCount ? `${heldCount} held` : '',
      `${arr(data.posted).length} landed on the log`,
    ].filter(Boolean).join(' · ');
    box.append(el('div', { class: 'hub-calm' },
      el('span', { class: 'hub-calm-icon', 'aria-hidden': 'true', text: '📮' }),
      el('p', {}, el('b', { text: 'Poster' }), ' · every post Muse Poster has coming, held, and landed, per account'),
      el('span', { class: 'small', text: counts })));
    const sections = arr(data.accounts).map(accountSection).filter(Boolean);
    if (!sections.length) box.append(el('p', { class: 'faint proj-none', text: 'The queue is there, but it names no accounts right now.' }));
    for (const s of sections) box.append(s);
    box.append(el('p', { class: 'foot', text: 'Read live from Notes/Poster/queue.json and Notes/Poster/posted.jsonl in your vault: the same files Muse Poster itself runs on, so this board cannot drift from what really goes out. This page only reads: queueing, holding and OKs happen in Muse OS.' }));
    return box;
  }

  window.MuseTabs = window.MuseTabs || {};
  window.MuseTabs.poster = {
    apply() { /* the Poster board has its own route; the feed's payload is not its data */ },
    shown() { load(); paint(); },
  };
  // While it is open: re-check every minute (an ETag, so usually nothing comes back).
  setInterval(() => { const v = $('#view-poster'); if (v && !v.hidden && !document.hidden) load(); }, 60e3);
})();
