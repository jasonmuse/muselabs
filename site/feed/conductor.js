// The 🎛️ Conductor tab (Moo, Dec 16: Conductor's home is this site, not a space or an artifact — "fuck the
// spaces, fuck the artifacts"; he wants to see everything in one place, and one day sell it).
// - What it shows: Muse Conductor's state, whole: what waits on him (the one canonical list), today's
//   posting, every machine and agent with its evidence, the queues, what landed today, and what changed
//   lately. It comes from GET /feed/api/conductor (the vault's Notes/Muse OS/Conductor state.json, which
//   the Onyx lane rebuilds about every 20 minutes), read when the tab opens and re-checked every minute
//   while it is open (an ETag, so usually nothing comes back).
// - Read-only: there is nothing to tap that pretends to work. His verdicts and OKs happen in chat, and the
//   lane writes the state; this page only ever draws it.
// - Every count is counted from the data on screen, never written into the page. Every word is drawn as
//   text (never as HTML); links are https only.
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

  // The stamp, the same full-date shape as Home's (PR #60): a fresh page and a stale one never look alike.
  const stampOf = (iso) => {
    const d = iso ? new Date(iso) : null;
    return d && !isNaN(d) ? `Updated ${new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short' }).format(d)}` : '';
  };
  // Honest freshness (Dec 20, 2026, tap infra seq 20711): the header shows the data's own age, from
  // generated_at, never the page's sync time. LIVE only under 5 minutes; the age in words from 5 to 30;
  // a STALE banner over 30 (in build()). The bands, labels and banner come from the one shared helper on
  // window.MuseUI (hub.js freshness/freshTag/staleNote), so every surface says it the same way. The label's
  // text is part of paint()'s signature and the minute re-check calls paint() too, so it ages even when the
  // data itself does not change.
  const timeOf = (iso) => {
    const d = iso ? new Date(iso) : null;
    return d && !isNaN(d) ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(d) : '';
  };
  const dayOf = (ymd) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
    return m ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))) : '';
  };

  async function load() {
    const h = host(); if (!h) return;
    const r = await h.api('conductor', { headers: etag ? { 'if-none-match': etag } : {} });
    if (r.status === 304) { if (loadProblem) { loadProblem = ''; } paint(); return; } // (nothing new, but its age label keeps counting)
    if (r.status === 200 && r.data) {
      etag = r.etag || '';
      loadProblem = '';
      loaded = true;
      data = r.data.conductor || null;
      paint();
      return;
    }
    // A failed read always says so; last-good content stays only beside this line and its own age label.
    loadProblem = r.status === 401 ? 'Sign in again to see your agents.' : r.offline ? 'You look offline. It tries again by itself.' : 'Your data didn’t answer just now. It tries again by itself.';
    paint();
  }

  function paint() {
    const view = $('#view-conductor'); if (!view || !window.MuseUI) return;
    const sig = JSON.stringify([data && data.generated_at, loadProblem, etag, window.MuseUI.freshness(data && data.generated_at).label]);
    if (sig === painted && view.firstElementChild) return;
    painted = sig;
    const swap = () => view.replaceChildren(build());
    if (view.firstElementChild && !calm() && !view.hidden && document.startViewTransition) { try { document.startViewTransition(swap); return; } catch { /* plain */ } }
    swap();
  }

  // ---------- pieces ----------
  function sec(id, emoji, title, side, kids) {
    const { el } = window.MuseUI;
    const body = (Array.isArray(kids) ? kids : [kids]).filter((k) => k != null && k !== '');
    if (!body.length) return null;
    return el('section', { class: 'hub-sec cond-sec', id: `cond-${id}`, 'aria-label': title },
      el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2' }, el('span', { class: 'hub-h2-e', 'aria-hidden': 'true', text: emoji }), title), side ? el('span', { class: 'faint small', text: side }) : null),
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
  // A long list: the first few rows, the rest behind a fold, the Hub's way.
  const folded = (id, label, rows, few) => {
    const { el, fold } = window.MuseUI;
    if (rows.length <= few) return rows;
    return [...rows.slice(0, few), fold(id, [el('span', { class: 'hub-h', text: label }), el('span', { class: 'faint', text: `${rows.length - few} more` })], rows.slice(few))];
  };

  // ---------- sections ----------
  function posting() {
    const { el } = window.MuseUI;
    const ph = data.posting_health; if (!ph) return null;
    const tones = { landed: ['ok', 'Landed'], posted: ['ok', 'Landed'], queued: ['wait', 'Queued'], scheduled: ['wait', 'Queued'], missed: ['bad', 'Missed'] };
    const rows = (ph.today || []).map((p) => row([
      el('p', { class: 'hub-line' }, el('b', { text: p.item }), p.account ? el('span', { class: 'faint', text: ` · ${p.account}` }) : null),
      p.detail ? el('p', { class: 'hub-sub', text: p.detail }) : null,
    ], el('span', { class: 'cond-side-stack' },
      p.slot ? el('span', { class: 'cond-when', text: timeOf(p.slot) }) : null,
      chip(...(tones[p.state] || ['', p.state || ''])))));
    return sec('posting', '📮', 'Poster queue', '', [
      panel(folded("poster-next","Upcoming",rows,3)),
      ph.last_48h ? el('p', { class: 'hub-sub', text: ph.last_48h }) : null,
      ph.source ? el('p', { class: 'faint small', text: ph.source }) : null,
    ]);
  }

  function machines() {
    const { el, arr, ago } = window.MuseUI;
    const list = arr(data.machines); if (!list.length) return null;
    const tones = { active: 'ok', working: 'ok', idle: 'quiet', down: 'bad', offline: 'bad' };
    const rows = list.map((m) => row([
      el('p', { class: 'hub-line' }, el('b', { text: m.name }), m.last_activity ? el('span', { class: 'faint', text: ` · last active ${ago(m.last_activity)}` }) : null),
      m.evidence ? el('p', { class: 'hub-sub', text: m.evidence }) : null,
    ], chip(tones[m.status] || 'wait', m.status)));
    return sec('machines', '🖥️', 'Machines', '', panel(rows));
  }

  function agents() {
    const { el, arr } = window.MuseUI;
    const list = arr(data.agents); if (!list.length) return null;
    const tones = { working: 'ok', active: 'ok', 'stood down': 'quiet', down: 'bad' };
    const rows = list.map((a) => row([
      el('p', { class: 'hub-line' }, el('b', { text: a.name }), a.role ? el('span', { class: 'faint', text: ` · ${a.role}` }) : null),
      a.detail ? el('p', { class: 'hub-sub', text: a.detail }) : null,
      a.usage
        ? el('p', { class: 'hub-sub' }, el('b', { text: `Usage: ${a.usage}` }), el('span', { class: 'faint', text: ` · ${a.usage_source}${a.usage_date ? `, ${dayOf(a.usage_date)}` : ''}` }))
        : el('p', { class: 'faint small', text: 'Usage not tracked' }),
    ], chip(tones[a.status] || 'wait', a.status)));
    return sec('agents', '🤖', 'Agents', '', panel(rows));
  }

  function queues() {
    const { el, arr } = window.MuseUI;
    const qs = data.queues || {};
    const order = arr(data.machines).map((m) => m.id).filter((id) => qs[id]);
    for (const id of Object.keys(qs)) if (!order.includes(id)) order.push(id);
    const running = arr(data.running_now);
    if (!order.length && !running.length) return null;
    const nameOf = (id) => { const m = arr(data.machines).find((x) => x.id === id); return m ? m.name : id; };
    const kids = [];
    for (const id of order) {
      const q = qs[id];
      const counts = [`${q.waiting} waiting`, `${q.running} running`];
      if (q.parked_later != null) counts.push(`${q.parked_later} parked for later`);
      kids.push(el('h3', { class: 'proj-group cond-group', text: nameOf(id) }),
        el('p', { class: 'hub-sub', text: counts.join(' · ') }),
        q.waiting_titles && q.waiting_titles.length ? el('ul', { class: 'hub-list' }, q.waiting_titles.map((t) => el('li', {}, el('span', { class: 'dot' }), t))) : null);
    }
    if (running.length) {
      kids.push(el('h3', { class: 'proj-group cond-group', text: 'Running now' }),
        panel(running.map((r) => row([el('p', { class: 'hub-line', text: r.title })], el('span', { class: 'faint small', text: nameOf(r.machine) })))));
    }
    return sec('queues', '🎛️', 'Queues', '', kids);
  }

  function doneToday() {
    const { el, arr, ago } = window.MuseUI;
    const list = arr(data.done_today); if (!list.length) return null;
    const nameOf = (id) => { const m = arr(data.machines).find((x) => x.id === id); return m ? m.name : id; };
    const rows = list.map((d) => row([
      el('p', { class: 'hub-line', text: d.title }),
    ], el('span', { class: 'faint small', text: `${d.machine ? `${nameOf(d.machine)} · ` : ''}${d.time ? ago(d.time) : ''}` })));
    return sec('done', '✅', 'Done today', `${list.length} landed`, panel(folded('cond-done', 'Done today', rows, 8)));
  }

  function changes() {
    const { el, arr } = window.MuseUI;
    const list = arr(data.live_changes); if (!list.length) return null;
    const tones = { live: 'ok', queued: 'wait', changed: '', decided: 'quiet', draft: '', fact: 'quiet' };
    const rows = list.map((c) => row([
      el('p', { class: 'hub-line', text: c.what }),
      c.where ? el('p', { class: 'hub-sub', text: c.where }) : null,
    ], el('span', { class: 'cond-side-stack' },
      c.date ? el('span', { class: 'cond-when', text: dayOf(c.date) }) : null,
      chip(tones[c.state] ?? '', c.state))));
    return sec('changes', '✨', 'Live changes', 'newest first', panel(folded('cond-changes', 'Live changes', rows, 12)));
  }

  function usage() {
    const { el, arr } = window.MuseUI;
    const list = arr(data.usage); if (!list.length) return null;
    const rows = list.map((u) => row([
      el('p', { class: 'hub-line' }, el('b', { text: u.name }), u.value ? el('span', { text: ` · ${u.value}` }) : null),
      u.note ? el('p', { class: 'hub-sub', text: u.note }) : null,
      u.source ? el('p', { class: 'faint small', text: `${u.source}${u.date ? ` · ${dayOf(u.date)}` : ''}` }) : null,
    ]));
    return sec('usage', '🔋', 'Usage', '', panel(rows));
  }

  function scoreboard() {
    const { el } = window.MuseUI;
    const b = data.scoreboard; if (!b) return null;
    const lines = [
      b.jobs_done_total != null ? ['Jobs done, all time', String(b.jobs_done_total)] : null,
      b.muse_shelf ? ['Muse Shelf', b.muse_shelf] : null,
      b.muse_commute ? ['Muse Commute', b.muse_commute] : null,
      b.frog_quest_plus ? ['Frog Quest+', b.frog_quest_plus] : null,
      b.money_lifetime ? ['Money, lifetime', b.money_lifetime] : null,
    ].filter(Boolean);
    if (!lines.length) return null;
    return sec('scoreboard', '🏁', 'Scoreboard', b.source || '', panel(lines.map(([k, v]) => row([
      el('p', { class: 'hub-line' }, el('b', { text: k }), el('span', { text: ` · ${v}` })),
    ]))));
  }

  function build() {
    const ui = window.MuseUI; const { el } = ui;
    const box = el('div', { class: 'hub-in cond-in' });
    if (!data) {
      if (loadProblem) box.append(ui.empty('🔌', 'Can’t load the agents right now', loadProblem));
      else if (loaded) box.append(ui.empty('🎛️', 'No agent report yet', 'The first one lands within about 20 minutes. Check back soon.'));
      else box.append(ui.skeleton());
      return box;
    }
    const missed = (data.posting_health && data.posting_health.today || []).filter((p) => p.state === 'missed');
    const stamp = stampOf(data.generated_at);
    box.append(el('div', { class: 'hub-calm home-calm' },
      el('span', { class: 'hub-calm-icon', 'aria-hidden': 'true', text: '🎛️' }),
      el('p', {}, el('b', { text: 'Agents' }), ' · what every machine and assistant is doing'),
      el('span', { class: 'small' }, stamp ? el('b', { text: stamp }) : null, stamp ? ' · ' : null, ui.freshTag(data.generated_at))));
    if (loadProblem) box.append(el('p', { class: 'fresh-banner', role: 'alert', text: loadProblem }));
    // The stale banner is the shared one; #79's Conductor-specific line (what a lingering banner means) rides along on it.
    const stale = ui.staleNote(data.generated_at, 'The Conductor state');
    if (stale) { stale.append(' The lane rebuilds it about every 20 minutes; if this banner stays, the refresh itself is stuck, not the page.'); box.append(stale); }
    if (missed.length) box.append(el('p', { class: 'cond-miss', role: 'alert', text: `⚠️ ${missed.length} of today’s posts missed their slot: ${missed.map((p) => p.item).join(', ')}.` }));
    const parts = [queues(), doneToday(), posting(), machines(), agents(), changes(), usage(), scoreboard()].filter(Boolean);
    if (!parts.length) box.append(el('p', { class: 'faint proj-none', text: 'The state file is there, but it is empty right now.' }));
    for (const p of parts) box.append(p);
    box.append(el('p', { class: 'foot', text: 'Read live from your data each time you open this view; it refreshes about every 20 minutes. This page only reads: nothing here sends, posts or changes anything. What needs you is on Today.' }));
    return box;
  }

  window.MuseTabs = window.MuseTabs || {};
  window.MuseTabs.conductor = {
    apply() { /* the Conductor has its own route; the feed's payload is not its data */ },
    shown() { load(); paint(); },
  };
  // While it is open: re-check every minute (an ETag, so usually nothing comes back).
  setInterval(() => { const v = $('#view-conductor'); if (v && !v.hidden && !document.hidden) { load(); paint(); } }, 60e3);
})();
