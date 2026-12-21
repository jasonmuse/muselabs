// The 🗂️ Projects tab (Moo, Dec 9: "I want to diversify and scale up and not forget about anything").
//
// Every project on his Projects board at a glance: where it stands, when it last moved, what's in flight, what it
// needs from him, what's next, and its links. It comes with the feed (GET /feed/api/feed › projects), read from
// `Projects board.md` in the vault on every load (feed-api/projects.js), so it's as fresh as the board and costs no
// Claude turn. A project that hasn't moved in a week while it's being built is marked quiet, so nothing slips.
// Every word is drawn as text (never as HTML); links are https only.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* fine */ } },
  };
  const QUIET_DAYS = 7;
  let board = null; // as the API passed it
  let filter = store.get('museprojects.filter') || 'all';
  let query = '';
  let painted = '';

  const daysSince = (day) => { const t = Date.parse(`${day}T12:00:00`); return t ? Math.floor((Date.now() - t) / 864e5) : null; };
  const building = (p) => /build/i.test(p.group);
  const quiet = (p) => { const d = daysSince(p.lastDay); return building(p) && d != null && d >= QUIET_DAYS; };
  const needs = (p) => Boolean(p.needsYou);
  function moved(p) {
    const d = daysSince(p.lastDay);
    if (d == null) return '';
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d}d ago`;
  }
  const FILTERS = [
    ['all', 'All'],
    ['needs', '🙋 Needs you'],
    ['quiet', '💤 Quiet'],
  ];
  const matches = (p) => {
    if (filter === 'needs' && !needs(p)) return false;
    if (filter === 'quiet' && !quiet(p)) return false;
    if (filter.startsWith('g:') && p.group !== filter.slice(2)) return false;
    if (!query) return true;
    const hay = `${p.name} ${p.aka} ${p.status} ${p.last} ${p.inFlight} ${p.needsYou} ${p.next}`.toLowerCase();
    return query.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
  };

  function card(p) {
    const ui = window.MuseUI; const { el, inline, md } = ui;
    const when = moved(p);
    const head = [
      el('span', { class: 'proj-name' }, el('b', { text: p.name }), p.aka ? el('span', { class: 'faint', text: p.aka }) : null),
      needs(p) ? el('span', { class: 'chip need', text: 'needs you' }) : null,
      quiet(p) ? el('span', { class: 'chip quiet', text: `quiet ${daysSince(p.lastDay)}d` }) : when ? el('span', { class: 'proj-when', text: when }) : null,
    ];
    const row = (label, text) => (text ? el('div', { class: 'proj-row' }, el('span', { class: 'proj-k', text: label }), md(text, 'hub-md proj-v')) : null);
    const body = el('div', { class: 'proj-body' },
      row('Status', p.status),
      row(`Last${p.lastDay ? ` · ${p.lastDay}` : ''}`, p.last),
      row('In flight', p.inFlight),
      row('Needs you', p.needsYou),
      row('Next', p.next),
      p.links.length ? el('div', { class: 'proj-links' }, p.links.map((l) => (ui.safeUrl(l.url) ? el('a', { class: 'chipbtn small', href: l.url, target: '_blank', rel: 'noopener noreferrer', text: `${l.label} ↗` }) : null))) : null);
    const box = ui.fold(`p:${p.id}`, head, body);
    box.classList.add('proj');
    box.style.viewTransitionName = `pj-${ui.vt(p.id)}`;
    if (p.status) box.querySelector('.hub-fold-head').after(el('p', { class: 'proj-status' }, inline(firstBit(p.status))));
    return box;
  }
  // The status line under a project's name: its first sentence or clause, so the list stays short.
  function firstBit(s) {
    const t = String(s).split(/ · |(?<=[.!?])\s/)[0];
    return t.length > 160 ? `${t.slice(0, 159)}…` : t;
  }

  function todoFold(todo) {
    const { el, inline } = window.MuseUI;
    if (!todo.length) return null;
    const now = todo.filter((t) => /now/i.test(t.tier));
    const items = el('ol', { class: 'proj-todo' }, todo.map((t) => el('li', { class: /now/i.test(t.tier) ? 'now' : '' },
      el('span', { class: 'faint small', text: `${t.project}${t.tier ? ` · ${t.tier}` : ''}` }),
      el('b', {}, inline(t.item)),
      t.detail ? el('span', { class: 'proj-todo-d' }, inline(t.detail)) : null,
      t.link && window.MuseUI.safeUrl(t.link.url) ? el('a', { href: t.link.url, target: '_blank', rel: 'noopener noreferrer', text: `${t.link.label} ↗` }) : null)));
    return window.MuseUI.fold('p:todo', [el('span', { class: 'hub-h', text: '🙋 On your list' }), el('span', { class: 'faint', text: `${now.length} now · ${todo.length - now.length} can wait` })], items);
  }

  function build() {
    const ui = window.MuseUI; const { el } = ui;
    const box = el('div', { class: 'hub-in proj-in' });
    if (!board) { box.append(ui.skeleton()); return box; }
    const all = ui.arr(board.projects);
    const groups = [...new Map(all.map((p) => [p.group, p])).values()].sort((a, b) => a.groupOrder - b.groupOrder);
    const counts = { all: all.length, needs: all.filter(needs).length, quiet: all.filter(quiet).length };
    const chips = [...FILTERS.map(([k, label]) => [k, label, counts[k]]), ...groups.map((g) => [`g:${g.group}`, `${g.groupEmoji} ${g.group}`.trim(), all.filter((p) => p.group === g.group).length])]
      .filter(([k, , n]) => k === 'all' || n);
    if (!chips.some(([k]) => k === filter)) filter = 'all';
    const shown = all.filter(matches);

    box.append(el('div', { class: 'hub-head' },
      el('h2', { class: 'hub-h2', text: `Projects · ${all.length}` }),
      ui.freshTag(board.at)));
    const boardStale = ui.staleNote(board.at, 'The board');
    if (boardStale) box.append(boardStale);
    box.append(todoFold(ui.arr(board.todo)));
    const search = el('input', { type: 'search', class: 'proj-search', placeholder: 'Find a project…', 'aria-label': 'Find a project', value: query, enterkeyhint: 'search' });
    search.addEventListener('input', () => { query = search.value.trim(); paintList(); });
    box.append(el('div', { class: 'proj-tools' }, search,
      el('div', { class: 'filters proj-filters', role: 'group', 'aria-label': 'Show' }, chips.map(([k, label, n]) => el('button', {
        type: 'button', 'aria-pressed': String(filter === k), 'data-k': k, text: `${label} ${n}`,
        onclick: () => { filter = k; store.set('museprojects.filter', k); paintList(true); },
      })))));
    box.append(el('div', { class: 'proj-list' }, list(shown, groups)));
    box.append(el('p', { class: 'foot', text: 'Straight from your Projects board in the vault, fresh every time you look. Agents keep it current; tap a project for everything.' }));
    return box;
  }
  function list(shown, groups) {
    const { el } = window.MuseUI;
    if (!shown.length) return [el('p', { class: 'faint proj-none', text: query ? 'No project matches that.' : 'Nothing here right now.' })];
    const out = [];
    for (const g of groups) {
      const mine = shown.filter((p) => p.group === g.group);
      if (!mine.length) continue;
      out.push(el('h3', { class: 'proj-group', text: `${g.groupEmoji} ${g.group}`.trim() }), el('div', { class: 'proj-cards' }, mine.map(card)));
    }
    return out;
  }
  // A filter or a search redraws only the list (the search box keeps its focus), with the cards gliding into place.
  function paintList(morph = false) {
    const box = $('#view-projects .proj-list'); if (!box || !board) return;
    const ui = window.MuseUI;
    const groups = [...new Map(ui.arr(board.projects).map((p) => [p.group, p])).values()].sort((a, b) => a.groupOrder - b.groupOrder);
    const swap = () => {
      box.replaceChildren(...list(ui.arr(board.projects).filter(matches), groups));
      for (const b of document.querySelectorAll('#view-projects .proj-filters button')) b.setAttribute('aria-pressed', String(b.dataset.k === filter));
    };
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (morph && !calm && document.startViewTransition) { try { document.startViewTransition(swap); return; } catch { /* plain */ } }
    swap();
  }

  function paint(force = false) {
    const view = $('#view-projects'); if (!view || !window.MuseUI) return;
    const sig = JSON.stringify([board, filter, new Date().toDateString()]);
    if (!force && sig === painted && view.firstElementChild) return;
    if (view.contains(document.activeElement) && document.activeElement.classList.contains('proj-search')) return; // never redraw under his typing
    painted = sig;
    const swap = () => view.replaceChildren(build());
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!calm && !view.hidden && document.startViewTransition && view.firstElementChild) { try { document.startViewTransition(swap); return; } catch { /* plain */ } }
    swap();
  }
  window.MuseTabs = window.MuseTabs || {};
  window.MuseTabs.projects = {
    apply(data) {
      if (data && data.projects && typeof data.projects === 'object') board = data.projects;
      else if (data && data.projects === null && !board) board = { projects: [], todo: [], at: '' };
      requestAnimationFrame(() => paint());
    },
    shown() { paint(); },
  };
  setInterval(() => { if (!document.hidden && !$('#view-projects')?.hidden) { painted = ''; paint(); } }, 60e3); // the freshness label stays right
})();
