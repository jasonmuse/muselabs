// 🧵 The Queue view (Hub › Queue). Moo, Dec 28, 2026: "where can i see whats being worked on and where realtime and
// whats next / finsihsed in the queue, and not just like updates from the computers but like realtime tracking that
// is acurrate when i look at it".
// - What it shows: Muse Runner's queue as it is this minute, in three parts:
//     🏃 Running now        by computer: each job with how long it has run; an idle computer says when it last worked
//     ⏭️ Next up            one numbered line, in the order the runners take jobs, each with its computer
//     ✅ Finished recently  newest first, each with its first result line
// - Where it comes from: GET /feed/api/queue, which reads the job folders themselves (Jobs/running, Jobs/, Jobs/later
//   and the runners' own commits) at the moment it is asked. Nothing here is a report a computer wrote a while ago.
//   The one exception is the ready backlog, the vault's own snapshot: it carries its own age label.
// - How it stays right: it is read when the view opens, every 30 seconds while it is open and on screen, and the
//   moment he comes back to the tab (an ETag, so usually nothing comes back). The chip is the Hub's, with the same
//   words and bands from the one freshness helper: it counts from the last answer that came back, so it says LIVE
//   only while answers keep coming, turns amber 5 minutes after the last one and grey after 30.
// - What it will not pretend: a file in Jobs/running that no runner took, or one older than the runners' own limit,
//   is said to be not running; a job any computer may take says "probably" before its computer; a computer that
//   leaves its own ready job waiting says so.
// - Read-only: nothing here sends, posts or changes anything. Every word is drawn as text (never as HTML); links are
//   https only.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const host = () => window.MuseHost || null;
  const EVERY = 30e3; // how often the queue is read while the view is open and on screen
  const FEW = { next: 8, done: 10 }; // rows before the rest folds away
  // The computers' names, as the Hub's Jobs fold says them.
  const MACHINE = { bot: ['🤖', 'Tampa PC (bot)'], mac: ['🖥️', 'Mac'], 'muse-pro': ['💻', 'muse-pro'], 'onyx-vm': ['🖥️', 'Onyx VM'] };
  const nameOf = (id) => { const [icon, name] = MACHINE[id] || ['🖥️', id]; return `${icon} ${name}`; };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  let queue = null; // the last answer's queue (null: none yet, or there is no queue to show)
  let answered = false; // has the route answered at all
  let etag = '';
  let okAt = 0; // when the last good answer came back (new data, or "nothing changed")
  let triedAt = 0; let misses = 0; let loading = false;
  let loadProblem = '';
  let painted = '';

  // ---------- time ----------
  const ms = (v) => (typeof v === 'string' && Date.parse(v)) || 0;
  // "12 min", "1 h 5 min": how long something has been going on.
  function long(v) {
    const t = ms(v); if (!t) return '';
    const m = Math.max(1, Math.round((Date.now() - t) / 60e3));
    return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : plural(Math.floor(m / 1440), 'day');
  }
  // "9:28 PM" today; "Dec 24, 9:08 AM" on another day.
  function clock(v) {
    const t = ms(v); if (!t) return '';
    const d = new Date(t); const today = new Date();
    const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (d.toDateString() === today.toDateString()) return time;
    return `${d.toLocaleDateString([], d.getFullYear() === today.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })}, ${time}`;
  }
  // The words that count up while the page is open are kept right in place (tick), with no redraw. Their time is kept
  // in data-q-at, a name of this view's own: the page's ticker (app.js) rewrites every [data-t] it finds as "5m ago".
  const LABEL = {
    run: (v) => `running for ${long(v)}`,
    wait: (v) => `waiting ${long(v)}`,
    ago: (v) => window.MuseUI.ago(v),
  };
  const ticking = (kind, v) => window.MuseUI.el('span', { class: 'q-t', 'data-k': kind, 'data-q-at': v, text: LABEL[kind](v) });

  // ---------- reading ----------
  async function load() {
    const h = host(); if (!h || loading) return;
    loading = true; triedAt = Date.now();
    let r;
    try { r = await h.api('queue', { headers: etag ? { 'if-none-match': etag } : {} }); } catch { r = { status: 0, offline: true, data: null }; }
    loading = false;
    if (r.status === 304) { okAt = Date.now(); misses = 0; loadProblem = ''; paint(); return; } // nothing moved, and that is news too: the chip counts from now
    if (r.status === 200 && r.data) {
      etag = r.etag || ''; okAt = Date.now(); misses = 0; loadProblem = ''; answered = true;
      queue = r.data.queue && typeof r.data.queue === 'object' ? r.data.queue : null;
      paint(); return;
    }
    // A read that fails says so. What was on screen stays, beside this line, and its chip keeps counting up.
    misses += 1;
    loadProblem = r.status === 401 ? 'Sign in again to see the queue.' : r.offline ? 'You look offline. It tries again by itself.' : 'The queue didn’t answer just now. It tries again by itself.';
    paint();
  }
  const onScreen = () => { const v = $('#view-queue'); return Boolean(v && !v.hidden && !document.hidden); };
  const pause = () => Math.min(EVERY * 2 ** Math.min(misses, 2), 120e3); // 30 s; after a miss 1 min, then 2

  // ---------- the chip: the Hub's own (hx-live), from the one freshness helper ----------
  // A live answer's data is as old as that answer, because the queue was read for it. So the chip counts from the
  // last answer that came back. When only the vault's snapshot could be read, it counts from the snapshot's own time.
  const stamp = () => (queue && queue.live === false ? ms(queue.as_of) : okAt);
  function checked() {
    const t = stamp();
    const f = window.MuseUI.freshness(t ? new Date(t).toISOString() : '');
    return { t, band: f.band === 'live' ? 'ok' : f.band === 'aging' ? 'warn' : 'old', text: f.label, clock: t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '' };
  }
  function tick() {
    const view = $('#view-queue'); if (!view || !view.firstElementChild || !window.MuseUI) return;
    const chip = view.querySelector('.hx-live');
    if (chip) {
      const c = checked();
      chip.className = `hx-live ${c.band}`; chip.setAttribute('data-at', String(c.t));
      const t = chip.querySelector('.hx-live-t'); if (t && t.textContent !== c.text) t.textContent = c.text;
      const asof = view.querySelector('.hx-asof-t'); const words = c.clock ? `as of ${c.clock}` : 'not read yet';
      if (asof && asof.textContent !== words) asof.textContent = words;
    }
    for (const n of view.querySelectorAll('.q-t')) {
      const say = LABEL[n.getAttribute('data-k')]; const words = say ? say(n.getAttribute('data-q-at')) : '';
      if (words && n.textContent !== words) n.textContent = words;
    }
  }

  // ---------- pieces ----------
  function sec(id, emoji, title, side, kids) {
    const { el } = window.MuseUI;
    return el('section', { class: 'hub-sec q-sec', id: `queue-${id}`, 'aria-label': title },
      el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2' }, el('span', { class: 'hub-h2-e', 'aria-hidden': 'true', text: emoji }), title), side ? el('span', { class: 'faint small', text: side }) : null),
      kids);
  }
  const titleOf = (r) => { const { el, str, safeUrl } = window.MuseUI; const text = str(r.title) || str(r.id); return safeUrl(r.url) ? el('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer', text }) : el('span', { text }); };
  // Parts of a line with a dot between them; the pieces of one part (an array) stay together.
  const dots = (parts) => {
    const out = [];
    for (const p of parts) {
      const bits = (Array.isArray(p) ? p : [p]).filter((x) => x != null && x !== '' && x !== false);
      if (!bits.length) continue;
      if (out.length) out.push(' · ');
      out.push(...bits);
    }
    return out;
  };
  const tries = (r) => (Number(r.interrupted) > 0 ? `try ${Number(r.interrupted) + 1}` : '');
  // A row's transition name is its job's id, so a job moving from Next up to Running now (and on to Finished) glides
  // as one row. An id that is on screen twice (finished once, and in line again) keeps its part in the name.
  // A name is never given out twice in one drawing (two rows with one name would cancel the whole glide).
  let twice = new Set(); let named = new Set();
  const glide = (part, id) => {
    let name = twice.has(id) ? `${part}${id}` : id;
    while (named.has(name)) name += '+';
    named.add(name);
    return `view-transition-name: q-${window.MuseUI.vt(name)}`;
  };
  const isLive = (r) => Boolean(r.machine) && !r.stalled && !r.unclaimed;

  // ---------- 🏃 Running now ----------
  function runRow(r, limits) {
    const { el, str } = window.MuseUI;
    if (isLive(r)) {
      return el('li', { class: 'hub-job running', style: glide('run', str(r.id)) },
        el('span', { class: 'hub-pulse', 'aria-hidden': 'true' }),
        el('div', { class: 'hub-now-main' },
          el('p', { class: 'hub-now-title' }, titleOf(r)),
          el('p', { class: 'hub-now-sub' }, dots([ms(r.started) ? ticking('run', r.started) : 'running', ms(r.started) ? `since ${clock(r.started)}` : '', str(r.project), tries(r)]))));
    }
    // In the running folder, and not running: said in plain words, never drawn as work in progress.
    const why = !r.machine ? 'Not running: its file name does not say which computer has it.'
      : r.unclaimed ? 'Not running: this file is in the running folder, but no runner took it. That computer’s runner clears it on its next pass.'
        : `Not running any more: it was taken ${long(r.started)} ago, and a job is stopped after ${Number(limits.timeout_min) || 60} min. That computer’s runner clears it on its next pass.`;
    return el('li', { class: 'hub-job q-warn', style: glide('run', str(r.id)) },
      el('span', { class: 'hub-job-e', 'aria-hidden': 'true', text: '⚠️' }),
      el('div', { class: 'hub-now-main' }, el('p', { class: 'hub-now-title' }, titleOf(r)), el('p', { class: 'hub-now-sub', text: why })));
  }
  function running(q, line) {
    const { el, arr, str } = window.MuseUI;
    const rows = arr(q.running); const limits = q.limits || {};
    const known = arr(q.machines).filter((m) => m && str(m.id));
    const ids = new Set(known.map((m) => m.id));
    const groups = known.map((m) => ({ m, rows: rows.filter((r) => r.machine === m.id) }));
    const loose = rows.filter((r) => !ids.has(r.machine));
    // Busy computers first, so the first screen is what is running; within each kind, always the same order.
    groups.sort((a, b) => Number(!a.rows.some(isLive)) - Number(!b.rows.some(isLive)));
    const boxes = groups.map(({ m, rows: mine }) => {
      const live = mine.filter(isLive).length;
      const next = line.filter((r) => r.lands === m.id).length;
      const head = dots([live ? `${live} running${Number(m.lanes) > 1 ? ` (max ${m.lanes})` : ''}` : 'idle', next ? `${next} next` : '']);
      let idle = null;
      if (!live) {
        idle = m.quiet ? el('p', { class: 'q-idle quiet' }, `Not picking up its jobs: one has been ready since ${clock(m.waiting_since)}.`, ms(m.seen) ? ` Last active ${clock(m.seen)}.` : '')
          : ms(m.last_finished) ? el('p', { class: 'q-idle' }, 'Nothing running. Last finished ', clock(m.last_finished), ' (', ticking('ago', m.last_finished), ').')
            : el('p', { class: 'q-idle', text: ms(m.seen) ? `Nothing running. Last active ${clock(m.seen)}.` : 'Nothing running. Its runner has not been seen yet.' });
      }
      return el('div', { class: `hub-group q-machine${live ? '' : ' idle'}`, style: `view-transition-name: q-m-${window.MuseUI.vt(m.id)}` },
        el('h4', {}, nameOf(m.id), el('span', { class: 'faint' }, ' · ', head)),
        mine.length ? el('ul', { class: 'hub-now-list flat hub-jobs', role: 'list' }, mine.map((r) => runRow(r, limits))) : null,
        idle);
    });
    if (loose.length) boxes.push(el('div', { class: 'hub-group q-machine' }, el('h4', { text: 'No computer named' }), el('ul', { class: 'hub-now-list flat hub-jobs', role: 'list' }, loose.map((r) => runRow(r, limits)))));
    const live = rows.filter(isLive);
    const on = new Set(live.map((r) => r.machine)).size;
    return sec('running', '🏃', 'Running now', live.length ? `${live.length} on ${plural(on, 'computer')}` : 'nothing this minute',
      boxes.length ? el('div', { class: 'hub-panel q-panel' }, boxes) : el('p', { class: 'hub-now-empty faint', text: 'Nothing is running this minute.' }));
  }

  // ---------- ⏭️ Next up ----------
  function whereOf(r) {
    if (MACHINE[r.machine]) return nameOf(r.machine);
    if (r.machine === 'any') return MACHINE[r.lands] ? `any computer, probably ${nameOf(r.lands)}` : 'any computer';
    return window.MuseUI.str(r.machine);
  }
  function stateOf(r) {
    const { str, arr } = window.MuseUI;
    if (str(r.held)) return str(r.held);
    const after = arr(r.after).filter((x) => typeof x === 'string' && x);
    if (after.length) return `runs after ${after[0]}${after.length > 1 ? ` and ${after.length - 1} more` : ''}`;
    if (ms(r.not_before) > Date.now()) return `not before ${clock(r.not_before)}`;
    if (r.from === 'overflow') return 'set aside by its runner until there is room';
    return ms(r.queued) ? ticking('wait', r.queued) : '';
  }
  function nextRow(r, n, up) {
    const { el, str } = window.MuseUI;
    return el('li', { class: `hub-job waiting q-next${n ? '' : ' q-out'}`, style: glide('next', str(r.id)) },
      n ? el('span', { class: `q-n${up ? ' up' : ''}`, 'aria-hidden': 'true', text: String(n) }) : el('span', { class: 'hub-job-e', 'aria-hidden': 'true', text: r.from === 'backlog' ? '💤' : r.skip ? '🚫' : '↪️' }),
      el('div', { class: 'hub-now-main' },
        el('p', { class: 'hub-now-title q-clamp' }, titleOf(r)),
        el('p', { class: 'hub-now-sub' }, dots([
          up ? el('b', { class: 'q-up', text: `next for ${(MACHINE[r.lands] || ['', r.lands])[1]}` }) : whereOf(r),
          Number(r.priority) > 0 ? `priority ${r.priority}` : '',
          str(r.skip) ? `no runner takes it: ${str(r.skip)}` : str(r.note) || stateOf(r),
          str(r.skip) ? '' : str(r.agent), tries(r)]))));
  }
  function nextUp(q, line, others, backlog) {
    const { el, fold, freshTag, str } = window.MuseUI;
    const parked = q.parked || {};
    // The first job each computer can start right now is marked: that is its next one.
    const first = new Set(); const ups = new Set();
    for (const r of line) { if (r.machine === r.lands && MACHINE[r.lands] && !first.has(r.lands) && !str(r.held) && !(r.after && r.after.length) && !(ms(r.not_before) > Date.now())) { first.add(r.lands); ups.add(r); } }
    const rows = line.map((r, i) => nextRow(r, i + 1, ups.has(r)));
    const kids = [];
    if (rows.length) {
      const list = (items) => el('ol', { class: 'hub-now-list flat hub-jobs', role: 'list' }, items);
      kids.push(el('div', { class: 'hub-panel q-panel' }, list(rows.slice(0, FEW.next)),
        rows.length > FEW.next ? fold('queue-line', [el('span', { class: 'hub-h', text: 'The rest of the line' }), el('span', { class: 'faint', text: `${rows.length - FEW.next} more` })], list(rows.slice(FEW.next))) : null));
    } else kids.push(el('p', { class: 'hub-now-empty faint', text: 'Nothing is waiting in line. A job shows here the moment it is queued.' }));
    if (q.partial) kids.push(el('p', { class: 'hub-sub', text: 'Some set-aside jobs could not be read just now, so part of this line is the vault’s last snapshot.' }));
    // Jobs that sit in the folder and no runner picks up: Onyx runs them itself, or their settings name a runner that does not
    // exist (an agent fixes the file). None of them is his to do, so they fold into one plain line (Dec 30, 2026: as an open
    // panel under "In the folder, but not in the runners' line" they read as a list of problems for him).
    if (others.length) {
      const stuck = others.filter((r) => str(r.skip)).length;
      kids.push(el('div', { class: 'q-others' }, fold('queue-others', [el('span', { class: 'hub-h', text: `↪️ Not for these computers · ${others.length}` }), el('span', { class: 'faint', text: stuck ? `${stuck} can’t run until an agent fixes ${stuck === 1 ? 'its' : 'their'} file` : 'run another way, nothing to do' })],
        el('ul', { class: 'hub-now-list flat hub-jobs', role: 'list' }, others.map((r) => nextRow(r, 0, false))))));
    }
    // The ready backlog: parked jobs a refill promotes as the line empties. It is the vault's own snapshot, so it carries its age.
    const ready = Math.max(Number(parked.ready) || 0, backlog.length); const total = Number(parked.total) || 0;
    if (ready || total) {
      const body = [];
      if (backlog.length) body.push(el('ul', { class: 'hub-now-list flat hub-jobs', role: 'list' }, backlog.map((r) => nextRow(r, 0, false))));
      if (ready > backlog.length) body.push(el('p', { class: 'hub-sub', text: backlog.length ? `And ${ready - backlog.length} more ready ones in the vault.` : `${plural(ready, 'parked job')} ${ready === 1 ? 'is' : 'are'} ready; the list comes with the vault’s next snapshot.` }));
      body.push(el('p', { class: 'hub-sub q-snap' }, `${plural(total, 'job')} parked in all, counted just now. `,
        str(q.as_of) ? ['Which ones are ready comes from the vault’s snapshot', q.current ? ', and it matches the folders as they are now.' : [': ', freshTag(q.as_of), '.']] : 'Which ones are ready shows once the vault writes its first snapshot.'));
      kids.push(fold('queue-backlog', [el('span', { class: 'hub-h', text: `💤 Ready backlog · ${ready}` }), el('span', { class: 'faint', text: 'parked and ready' })], body));
    }
    return sec('next', '⏭️', 'Next up', line.length ? `${line.length} in line` : 'nothing in line', kids);
  }

  // ---------- ✅ Finished recently ----------
  function doneRow(r) {
    const { el, str } = window.MuseUI;
    const bad = r.ok === false;
    return el('li', { class: `hub-job done${bad ? ' bad' : ''}`, style: glide('done', str(r.id)) },
      el('span', { class: 'hub-job-e', 'aria-hidden': 'true', text: bad ? '❌' : r.ok === true ? '✅' : '☑️' }),
      el('div', { class: 'hub-now-main' },
        el('p', { class: 'hub-now-title q-clamp' }, titleOf(r)),
        el('p', { class: 'hub-now-sub q-when' }, dots([MACHINE[r.machine] ? nameOf(r.machine) : r.ok == null ? 'closed by hand' : '', [clock(r.finished), ' (', ticking('ago', r.finished), ')'], str(r.status)])),
        str(r.result) ? el('p', { class: 'hub-now-sub q-result q-clamp', text: str(r.result) }) : null));
  }
  function finished(q) {
    const { el, arr, fold } = window.MuseUI;
    const done = arr(q.done).filter((r) => r && ms(r.finished)).sort((a, b) => ms(b.finished) - ms(a.finished));
    const rows = done.map(doneRow);
    const list = (items) => el('ul', { class: 'hub-now-list flat hub-jobs', role: 'list' }, items);
    return sec('done', '✅', 'Finished recently', rows.length ? `last ${clock(done[0].finished)}` : '',
      rows.length ? el('div', { class: 'hub-panel q-panel' }, list(rows.slice(0, FEW.done)),
        rows.length > FEW.done ? fold('queue-done', [el('span', { class: 'hub-h', text: 'Earlier' }), el('span', { class: 'faint', text: `${rows.length - FEW.done} more` })], list(rows.slice(FEW.done))) : null)
        : el('p', { class: 'hub-now-empty faint', text: 'Nothing has finished lately.' }));
  }

  // ---------- the page ----------
  function build() {
    const ui = window.MuseUI; const { el, arr, str } = ui;
    const box = el('div', { class: 'hub-in q-in' });
    if (!queue) {
      if (loadProblem) box.append(ui.empty('🔌', 'Can’t load the queue right now', loadProblem));
      else if (answered) box.append(ui.empty('🧵', 'No queue to show yet', 'The job folders could not be found. Nothing is wrong on this page; it checks again by itself.'));
      else box.append(ui.skeleton());
      return box;
    }
    const next = arr(queue.next).filter((r) => r && str(r.id));
    const line = next.filter((r) => r.from !== 'backlog' && !str(r.skip) && !str(r.note)); // what a runner will take, in order
    const others = next.filter((r) => r.from !== 'backlog' && (str(r.skip) || str(r.note)));
    const backlog = next.filter((r) => r.from === 'backlog');
    const seen = new Set(); twice = new Set(); named = new Set();
    for (const r of [...arr(queue.running), ...next, ...arr(queue.done)]) { const id = str(r && r.id); if (seen.has(id)) twice.add(id); seen.add(id); }
    const live = arr(queue.running).filter(isLive).length;
    const c = checked();
    box.append(el('div', { class: 'hx-top q-top' },
      el('div', { class: 'hx-toprow' },
        el('h1', { class: 'hx-h1', text: live ? `${live} running` : 'Nothing running' }),
        el('div', { class: `hx-live ${c.band}`, role: 'status', 'data-at': String(c.t) }, el('i', { class: 'hx-dot', 'aria-hidden': 'true' }), el('span', { class: 'hx-live-t', text: c.text }))),
      el('p', { class: 'hx-asof' }, el('span', { text: 'Muse Runner' }), el('span', { class: 'faint', 'aria-hidden': 'true', text: '·' }), el('span', { class: 'hx-asof-t', text: c.clock ? `as of ${c.clock}` : 'not read yet' }),
        el('span', { class: 'hx-date', text: line.length ? `${line.length} next` : 'nothing next' }))));
    if (loadProblem) box.append(el('p', { class: 'fresh-banner', role: 'alert', text: loadProblem }));
    if (queue.live === false) {
      box.append(el('p', { class: 'fresh-banner', role: 'alert', text: 'The job folders could not be read just now, so this is the vault’s last snapshot, not the live queue.' }));
      const stale = ui.staleNote(queue.as_of, 'That snapshot'); if (stale) box.append(stale);
    }
    box.append(running(queue, line), nextUp(queue, line, others, backlog), finished(queue));
    box.append(el('p', { class: 'foot', text: 'Read from the vault’s job folders on GitHub: when you open this view, every 30 seconds while it is on screen, and when you come back to it. What a computer has not pushed yet is not here. A computer can also pass over a ready job for a while (another job is using the same project or screen, or it is pacing the week’s usage); that does not show either. This page only reads: nothing here starts, stops or changes a job.' }));
    return box;
  }

  function paint() {
    const view = $('#view-queue'); if (!view || !window.MuseUI) return;
    const sig = JSON.stringify([queue, answered, loadProblem]);
    if (sig === painted && view.firstElementChild) { tick(); return; }
    painted = sig;
    const swap = () => { view.replaceChildren(build()); tick(); };
    if (view.firstElementChild && !calm() && !view.hidden && document.startViewTransition) { try { document.startViewTransition(swap); return; } catch { /* plain */ } }
    swap();
  }

  window.MuseTabs = window.MuseTabs || {};
  window.MuseTabs.queue = {
    apply() { /* the queue has its own route; the feed's payload is not its data */ },
    shown() { paint(); load(); },
  };
  // While it is open and on screen: read again every 30 seconds (slower after a miss), and keep the counting words right.
  setInterval(() => { if (!onScreen()) return; if (Date.now() - triedAt >= pause()) load(); else tick(); }, 5e3);
  // Back on the tab: read at once, so what he sees is right when he looks.
  document.addEventListener('visibilitychange', () => { if (onScreen() && Date.now() - triedAt > 5e3) load(); });
})();
