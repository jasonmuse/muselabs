// Muse Hub on muselabs.app (Moo, Dec 9: "whats the point of muse hub and muse feed. merge them on the site so i can
// access them from here and from work and from anywhere and can work remotely even without having access to claude").
//
// The Hub tab: Needs you (steps, questions with their options, PRs to look at), In motion (jobs on his computers,
// chats working, stuck asks, open PRs) and Your notes (a "tell Muse OS anything" box and the answers).
// - What it shows comes with the feed (GET /feed/api/feed › hub): hub.json in the vault, Muse OS's mirror of the
//   claude.ai Muse Hub, written by scripts/hub_sync.py site after every Muse Hub change.
// - What he taps goes out the way everything on this site does (POST /feed/api/send): a reply file in the vault and
//   a ping to Muse OS, which does it the Muse Hub way and answers in that file. A step's ✓ is item
//   "hub:step:<id>", a question's pick "hub:q:<id>", a note "hub:note".
// - No Claude session for what a script can do (Moo, Dec 9: "i dont want unneccasasary sessions"): Merge goes straight
//   to GitHub with the PRs panel's passkey (checks green, no conflicts, or an honest no), with GitHub as the fallback;
//   the open PRs in In motion come live from GitHub; and while a tap of his waits for its answer the page checks
//   every few seconds (a cheap "anything new?" call, no Muse OS turn), so the answer shows moments after it's written.
// - Every word is drawn as text (never as HTML); links are https only.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const arr = (v) => (Array.isArray(v) ? v : []);
  const safeUrl = (u) => (/^https:\/\/[^\s]+$/i.test(str(u)) ? str(u) : null);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return n;
  };
  const host = () => window.MuseHost || null;
  const toast = (t) => { const h = host(); if (h) h.toast(t); };
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* fine */ } },
  };

  let hub = null; // the mirror, as the API passed it
  let replies = []; // everything he sent from this site (the hub:* ones matter here)
  const sentHere = new Map(); // item → a reply sent a moment ago, until the vault has it
  const open = new Set(JSON.parse(store.get('musehub.open') || '[]')); // folds he opened (kept on this device)
  let painted = '';
  let queued = false;
  let homed = false;

  // ---------- a few words of markdown: **bold**, [label](https://…), plain https links, "- " lines ----------
  function inline(text) {
    const out = []; const s = str(text); let last = 0; let m;
    const re = /\*\*([^*]+)\*\*|\[([^\]]{1,80})\]\((https:\/\/[^\s)]+)\)|(https:\/\/[^\s<>"')]+)|`([^`]+)`/g;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      if (m[1]) out.push(el('b', { text: m[1] }));
      else if (m[2]) out.push(el('a', { href: m[3], target: '_blank', rel: 'noopener noreferrer', text: m[2] }));
      else if (m[4]) { const u = m[4].replace(/[.,;:!?]+$/, ''); out.push(el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: linkName(u) })); re.lastIndex = m.index + u.length; }
      else if (m[5]) out.push(copyable(m[5]));
      last = re.lastIndex;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }
  // A command or value in `backticks` gets a Copy button (🏠 Home mode: "the exact steps or one-line command with a Copy button").
  function copyable(text) {
    const btn = el('button', { type: 'button', class: 'hub-copy', 'aria-label': `Copy ${text}`, text: 'Copy' });
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied ✓'; btn.classList.add('ok'); }
      catch { btn.textContent = 'Select it'; }
      setTimeout(() => { if (btn.isConnected) { btn.textContent = 'Copy'; btn.classList.remove('ok'); } }, 1600);
    });
    return el('span', { class: 'hub-code' }, el('code', { text }), btn);
  }
  function linkName(u) {
    const pr = /github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/.exec(u); if (pr) return `${pr[1]} #${pr[2]} ↗`;
    if (/claude\.ai\/code\//.test(u)) return 'the chat ↗';
    try { return `${new URL(u).hostname.replace(/^www\./, '')} ↗`; } catch { return 'link ↗'; }
  }
  function md(text, cls = 'hub-md') {
    const box = el('div', { class: cls }); let list = null;
    for (const line of str(text).split('\n')) {
      const t = line.trim(); if (!t) { list = null; continue; }
      if (/^[-•·] /.test(t)) { if (!list) { list = el('ul'); box.append(list); } list.append(el('li', {}, inline(t.slice(2)))); }
      else { list = null; box.append(el('p', {}, inline(t))); }
    }
    return box;
  }

  // ---------- time ----------
  const ms = (v) => Date.parse(str(v)) || 0;
  function ago(v) {
    const t = ms(v); if (!t) return '';
    const m = Math.round((Date.now() - t) / 60e3);
    if (m < 1) return 'just now'; if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60); if (h < 24) return `${h}h ago`;
    return `${Math.round(h / 24)}d ago`;
  }
  function dueText(d) {
    const t = Date.parse(`${str(d)}T12:00:00`); if (!t) return '';
    const days = Math.round((t - Date.parse(`${new Date().toLocaleDateString('en-CA')}T12:00:00`)) / 864e5);
    if (days === 0) return 'today'; if (days === 1) return 'tomorrow'; if (days < 0) return 'overdue';
    return `by ${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  }

  // ---------- 🏠 Home mode: where he'll be and how long it takes ----------
  // Moo, Dec 9 12:25pm: "Everytime I get home I'm like all of a sudden overwhelmed and don't even know what to do where to
  // start". Each step says `where` (muse-pro / Mac / phone / anywhere) and `minutes`; older steps get a guess from their words.
  const WHERE = { phone: ['📱', 'on your phone', 0], anywhere: ['✨', 'anywhere', 1], 'muse-pro': ['💻', 'at muse-pro', 2], mac: ['🖥️', 'at the Mac', 3] };
  function whereOf(x) {
    const w = str(x.where).toLowerCase().replace(/^the /, '');
    if (WHERE[w]) return w;
    const t = `${str(x.title)} ${str(x.line)}`;
    if (/muse-pro/i.test(t)) return 'muse-pro';
    if (/\bMac\b/.test(t)) return 'mac';
    if (/phone|\bapp\b|text back/i.test(t)) return 'phone';
    return 'anywhere';
  }
  function minutesOf(x) {
    const n = Number(x.minutes); if (Number.isFinite(n) && n > 0) return Math.round(n);
    const m = /(\d+)\s*(?:–|-|to)?\s*(?:\d+\s*)?min/i.exec(str(x.title)); return m ? Number(m[1]) : 0;
  }

  // ---------- what he already tapped ----------
  function tapFor(item) {
    const fromVault = replies.filter((r) => r.item === item).sort((a, b) => ms(b.at) - ms(a.at))[0];
    const here = sentHere.get(item);
    if (here && (!fromVault || ms(here.at) > ms(fromVault.at))) return here;
    return fromVault || null;
  }

  // ---------- sending ----------
  async function send(item, about, text, btn, okText) {
    const h = host(); if (!h) return null;
    if (btn) { btn.disabled = true; btn.dataset.was = btn.textContent; btn.textContent = 'Sending…'; }
    const r = await h.api('send', { method: 'POST', body: { item, about: about.slice(0, 400), text } });
    if (r.status === 200 && r.data && r.data.reply) {
      sentHere.set(item, { ...r.data.reply, item, text });
      h.remember(r.data.reply);
      toast(r.data.pinged ? okText : `Saved. Muse OS sees it at the next check (${h.nextCheck()}).`);
      paint(true);
      return r.data.reply;
    }
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = btn.dataset.was || 'Try again'; }
    const msg = h.sendError(r); if (msg) toast(msg);
    return null;
  }

  // ---------- pieces ----------
  function fold(id, head, body, { startOpen = false } = {}) {
    const isOpen = open.has(id) || (startOpen && !open.has(`-${id}`));
    const box = el('section', { class: `hub-fold${isOpen ? ' on' : ''}`, 'data-fold': id });
    const btn = el('button', { type: 'button', class: 'hub-fold-head', 'aria-expanded': String(isOpen) }, head, el('span', { class: 'chev', 'aria-hidden': 'true', text: '›' }));
    const inner = el('div', { class: 'hub-fold-body' }, el('div', { class: 'hub-fold-in' }, body));
    inner.firstElementChild.inert = !isOpen;
    btn.addEventListener('click', () => {
      const on = !box.classList.contains('on');
      box.classList.toggle('on', on); btn.setAttribute('aria-expanded', String(on)); inner.firstElementChild.inert = !on;
      open.delete(id); open.delete(`-${id}`);
      if (on && !startOpen) open.add(id); if (!on && startOpen) open.add(`-${id}`);
      store.set('musehub.open', JSON.stringify([...open]));
    });
    box.append(btn, inner);
    return box;
  }
  function noteBox(item, about, placeholder) {
    const wrap = el('div', { class: 'hub-note-box' });
    const ta = el('textarea', { rows: '1', maxlength: '4000', placeholder, 'aria-label': placeholder });
    const go = el('button', { type: 'button', class: 'btn primary small', text: 'Send' });
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`; });
    go.addEventListener('click', async () => {
      const words = ta.value.trim(); if (!words) { ta.focus(); return; }
      ta.readOnly = true;
      const ok = await send(item, about, words, go, 'Sent. Muse OS answers right here.');
      ta.readOnly = false; if (ok) ta.value = '';
    });
    wrap.append(ta, go);
    return wrap;
  }
  // Where a tap or note is, with times, so he knows he's been heard: Sent 8:21 → Working → Done 8:24.
  const clock = (v) => { const t = ms(v); return t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''; };
  function progress(n) {
    const steps = [['Sent', clock(n.at), true], ['Working', '', n.state === 'working' || n.state === 'done'], ['Done', clock(n.answeredAt), n.state === 'done']];
    return el('p', { class: 'hub-steps' }, steps.map(([label, t, on], i) => el('span', { class: on ? 'on' : '' }, i ? ' → ' : '', `${label}${t ? ` ${t}` : ''}`)));
  }
  function answerLine(tap) {
    if (!tap) return null;
    const answered = tap.state === 'done' && tap.note;
    return el('div', { class: `hub-answer${answered ? ' done' : ''}` },
      el('p', { class: 'hub-you' }, el('b', { text: 'You ' }), str(tap.text)),
      progress(tap),
      answered ? md(tap.note, 'hub-md hub-reply') : null);
  }

  function stepCard(s) {
    const item = `hub:step:${s.id}`; const tap = tapFor(item);
    const ticked = tap && /^✓/.test(str(tap.text));
    const how = arr(s.how);
    const card = el('article', { class: `hub-card${ticked ? ' ticked' : ''}`, style: `view-transition-name: h-${vt(item)}` },
      el('div', { class: 'hub-top' },
        el('span', { class: 'hub-kind', text: '📥' }),
        el('h3', { text: str(s.title) }),
        s.due ? el('span', { class: `chip${soon(s) ? ' due' : ''}`, text: dueText(s.due) }) : null),
      el('p', { class: 'hub-where' }, `${WHERE[whereOf(s)][0]} ${WHERE[whereOf(s)][1]}`, minutesOf(s) ? ` · ${minutesOf(s)} min` : ''),
      s.line ? el('p', { class: 'hub-line' }, inline(s.line)) : null,
      how.length ? md(how.join('\n'), 'hub-md hub-how') : null,
      el('div', { class: 'hub-row' },
        ticked ? el('span', { class: 'chip ok', text: '✓ Off your list · Muse OS clears it' })
          : el('button', { type: 'button', class: 'btn primary small', text: '✓ Off my list', onclick: (e) => send(item, `Muse Hub step: ${str(s.title)}`, '✓ Off my list', e.currentTarget, 'Off your list. Muse OS takes it from here.') }),
        safeUrl(s.url) ? el('a', { class: 'btn small', href: s.url, target: '_blank', rel: 'noopener noreferrer', text: 'Open ↗' }) : null,
        el('button', { type: 'button', class: 'btn small ghost', text: '💬 Note', onclick: (e) => toggleNote(e.currentTarget, card, item, `Muse Hub step: ${str(s.title)}`) })),
      tap && !ticked ? answerLine(tap) : null,
      s.by ? el('p', { class: 'hub-by', text: `${str(s.by)}${s.updated ? ` · ${ago(s.updated)}` : ''}` }) : null);
    return card;
  }
  function toggleNote(btn, card, item, about) {
    const had = card.querySelector('.hub-note-box');
    if (had) { had.remove(); return; }
    const box = noteBox(item, about, 'A note on this…');
    btn.closest('.hub-row').after(box); box.querySelector('textarea').focus();
  }
  function questionCard(q) {
    const item = `hub:q:${q.id}`; const tap = tapFor(item);
    const picked = tap && /^🙋/.test(str(tap.text));
    const card = el('article', { class: 'hub-card q', style: `view-transition-name: h-${vt(item)}` },
      el('div', { class: 'hub-top' }, el('span', { class: 'hub-kind', text: '🙋' }), el('h3', { text: str(q.title) }), q.due ? el('span', { class: `chip${soon(q) ? ' due' : ''}`, text: dueText(q.due) }) : null),
      q.line ? el('p', { class: 'hub-line' }, inline(q.line)) : null,
      arr(q.how).length ? md(arr(q.how).join('\n'), 'hub-md hub-how') : null,
      el('div', { class: 'hub-opts' }, arr(q.options).map((o) => {
        const label = `${str(o.key)} · ${str(o.label)}${o.star ? ' ⭐' : ''}`;
        const mine = picked && str(tap.text).includes(`question: ${str(o.key)} `);
        return el('button', { type: 'button', class: `opt${o.star ? ' star' : ''}${mine ? ' picked' : ''}`, disabled: picked || null, text: label,
          onclick: (e) => send(item, `Muse Hub question: ${str(q.title)}`, `🙋 question: ${str(o.key)} (${str(o.label)})`, e.currentTarget, `Sent ${str(o.key)}. Muse OS acts on it.`) });
      })),
      q.other === false ? null : el('div', { class: 'hub-row' },
        safeUrl(q.url) ? el('a', { class: 'btn small', href: q.url, target: '_blank', rel: 'noopener noreferrer', text: 'More ↗' }) : null,
        el('button', { type: 'button', class: 'btn small ghost', text: '💬 My own words', onclick: (e) => toggleNote(e.currentTarget, card, item, `Muse Hub question: ${str(q.title)}`) })),
      answerLine(tap),
      q.by ? el('p', { class: 'hub-by', text: `${str(q.by)}${q.updated ? ` · ${ago(q.updated)}` : ''}` }) : null);
    return card;
  }
  function prCard(p) {
    const [, name] = str(p.repo).split('/');
    const item = `hub:pr:${name}~${p.n}`; const tap = tapFor(item);
    const h = host();
    const mergeBtn = el('button', { type: 'button', class: 'btn primary small', text: '✅ Merge' });
    mergeBtn.addEventListener('click', async () => {
      if (h && h.prsReady()) { h.prAction({ repo: name, number: Number(p.n) }, 'merge', mergeBtn); return; }
      // The site's PR key isn't set up: say so and open it on GitHub, where one tap merges it (no Claude session).
      toast('Merge isn’t set up on this site yet. Opening it on GitHub.');
      if (safeUrl(p.url)) window.open(p.url, '_blank', 'noopener');
    });
    return el('article', { class: 'hub-card pr', style: `view-transition-name: h-${vt(item)}` },
      el('div', { class: 'hub-top' }, el('span', { class: 'hub-kind', text: '🔀' }), el('h3', { text: `${name} #${p.n}${p.title ? ` · ${str(p.title)}` : ''}` })),
      p.needsYou ? el('p', { class: 'hub-line' }, inline(p.needsYou)) : null,
      p.summary ? md(p.summary, 'hub-md hub-how') : null,
      el('div', { class: 'hub-row' },
        mergeBtn,
        safeUrl(p.url) ? el('a', { class: 'btn small', href: p.url, target: '_blank', rel: 'noopener noreferrer', text: 'Open on GitHub ↗' }) : null),
      answerLine(tap && tap.note ? tap : null));
  }
  function shipCard(s) {
    return el('article', { class: 'hub-card ship' },
      el('div', { class: 'hub-top' }, el('span', { class: 'hub-kind', text: '🚀' }), el('h3', { text: `${str(s.repo).split('/').pop()}: ${str(s.status || 'ready to ship')}` })),
      arr(s.points).length ? md(arr(s.points).map((x) => `- ${x}`).join('\n'), 'hub-md hub-how') : null,
      el('div', { class: 'hub-row' }, el('button', { type: 'button', class: 'btn primary small', text: '🚀 Ship', onclick: (e) => send(`hub:ship:${str(s.repo).split('/').pop()}`, `Muse Hub ship: ${str(s.repo)}`, `Ship ${str(s.repo)}`, e.currentTarget, 'Queued. Dispatch ships it and answers here.') })));
  }

  // ---------- Working now (Dec 9: "Why can't I see what's actively workin on the hub ... pls be automated") ----------
  // Sessions say they started and finished themselves (working.json, one script call each, no tokens); jobs are the
  // files Muse Runner holds in Jobs/running; builds come live from GitHub with the PR list. A finished session
  // stays a few minutes with a ✓, then fades out.
  const GONE_MS = 4 * 60e3;
  function long(v) {
    const t = ms(v); if (!t) return '';
    const m = Math.max(1, Math.round((Date.now() - t) / 60e3));
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  }
  function nowItems() {
    const w = (hub && hub.working) || {};
    const sessions = arr(w.sessions).filter((x) => x.state !== 'done' || Date.now() - ms(x.finished) < GONE_MS);
    const known = new Map(arr(hub && hub.jobs && hub.jobs.running).map((r) => [str(r.id), r]));
    const jobs = (w.jobs ? arr(w.jobs) : arr(hub && hub.jobs && hub.jobs.running)).map((j) => ({ ...known.get(str(j.id)), ...j, started: (known.get(str(j.id)) || {}).started || j.started }));
    const builds = host() && host().liveBuilds ? arr(host().liveBuilds()) : [];
    return { sessions, jobs, builds, count: sessions.filter((x) => x.state !== 'done').length + jobs.length + builds.length };
  }
  function workingNow() {
    const { sessions, jobs, builds, count } = nowItems();
    const row = (key, icon, title, sub, url, done = false) => el('li', { class: `hub-now-row${done ? ' gone' : ''}`, style: `view-transition-name: w-${vt(key)}` },
      el('span', { class: `hub-pulse${done ? ' ok' : ''}`, 'aria-hidden': 'true', text: done ? '✓' : '' }),
      el('div', { class: 'hub-now-main' },
        el('p', { class: 'hub-now-title' }, icon ? el('span', { 'aria-hidden': 'true', text: `${icon} ` }) : null, linkOr(url, title)),
        sub ? el('p', { class: 'hub-now-sub', text: sub }) : null));
    const rows = [
      ...sessions.map((x) => row(`s${x.id}`, /^\p{Extended_Pictographic}/u.test(str(x.title)) ? '' : '💬', str(x.title) || 'A Muse OS chat',
        x.state === 'done' ? `done${x.note ? ` · ${str(x.note)}` : ''}` : [str(x.task), x.started ? `for ${long(x.started)}` : ''].filter(Boolean).join(' · '), x.url, x.state === 'done')),
      ...jobs.map((j) => row(`j${j.id}`, '🖥️', str(j.title), [str(j.machine) || 'your computer', j.started ? `for ${long(j.started)}` : 'running'].join(' · '), j.url)),
      ...builds.map((b) => row(`b${b.url}`, '🛠️', `${str(b.repo)}: ${str(b.title)}`, [str(b.what), b.started ? `for ${long(b.started)}` : 'building'].filter(Boolean).join(' · '), b.url)),
    ];
    return el('section', { class: 'hub-now', 'aria-label': 'Working now' },
      el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2', text: 'Working now' }), el('span', { class: 'faint small', text: count ? `${count} for you` : '' })),
      rows.length ? el('ul', { class: 'hub-now-list' }, rows) : el('p', { class: 'faint hub-now-empty', text: 'All quiet. Things show here the moment they start.' }));
  }
  // Everything else that's moving, folded away: open PRs, waiting and finished jobs, stuck asks.
  function motion() {
    const j = hub.jobs || {}; const st = hub.stuck || {};
    const waiting = arr(j.waiting); const done = arr(j.done).slice(0, 5);
    const live = host() && host().livePrs(); // straight from GitHub (the PRs panel's list), so never stale
    const openPrs = live ? live.map((p) => ({ repo: p.repo, n: p.number, title: p.title, draft: p.draft, url: p.url })) : arr(hub.open);
    const parts = [];
    if (waiting.length || done.length) parts.push(el('div', { class: 'hub-group' },
      el('h4', { text: '🖥️ Jobs' }),
      el('ul', { class: 'hub-list' },
        waiting.map((r) => el('li', {}, el('span', { class: 'dot' }), linkOr(r.url, r.title), el('span', { class: 'faint', text: ' · waiting' }))),
        done.map((r) => el('li', {}, el('span', { text: r.ok === false ? '❌ ' : '✅ ' }), linkOr(r.url, r.title), el('span', { class: 'faint', text: ` · ${ago(r.finished)}` }))))));
    if (openPrs.length) parts.push(el('div', { class: 'hub-group' }, el('h4', { text: `🔀 Open PRs (${openPrs.length})` }),
      el('ul', { class: 'hub-list' }, openPrs.map((p) => el('li', {}, linkOr(p.url, `${str(p.repo).split('/').pop()} #${p.n} · ${str(p.title)}`), p.draft ? el('span', { class: 'faint', text: ' · draft' }) : null)))));
    if (st.count) parts.push(el('div', { class: 'hub-group' }, el('h4', { text: `🧩 Asks still open (${st.count})` }),
      el('ul', { class: 'hub-list' }, arr(st.items).map((s) => el('li', {}, el('span', { class: 'faint', text: `${s.days}d · ` }), linkOr(s.url, s.title), s.note ? el('div', { class: 'faint small', text: str(s.note) }) : null)))));
    if (!parts.length) return null;
    const bits = [openPrs.length && `${openPrs.length} PR${openPrs.length > 1 ? 's' : ''}`, waiting.length && `${waiting.length} job${waiting.length > 1 ? 's' : ''} waiting`, st.count && `${st.count} open ask${st.count > 1 ? 's' : ''}`].filter(Boolean);
    return fold('motion', [el('span', { class: 'hub-h', text: 'Also moving' }), el('span', { class: 'faint', text: bits.join(' · ') })], parts);
  }
  const linkOr = (url, text) => (safeUrl(url) ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: str(text) }) : el('span', { text: str(text) }));

  function notes() {
    // His notes from the claude.ai Muse Hub (hub.notes) and from this site (hub:note replies), newest first.
    const here = replies.filter((r) => r.item === 'hub:note').map((r) => ({ id: r.id, at: r.at, text: r.text, state: r.state, answer: r.note, answeredAt: r.answeredAt, chat: '' }));
    for (const r of sentHere.values()) if (r.item === 'hub:note' && !here.some((x) => x.id === r.id)) here.push({ id: r.id, at: r.at, text: r.text, state: 'sent', answer: '' });
    const all = [...here, ...arr(hub && hub.notes)].sort((a, b) => ms(b.at) - ms(a.at)).slice(0, 12);
    return el('section', { class: 'hub-notes' },
      el('h2', { class: 'hub-h2', text: 'Your notes' }),
      noteBox('hub:note', 'Tell Muse OS anything (Muse Hub at muselabs.app)', 'Tell Muse OS anything…'),
      el('ol', { class: 'hub-note-list' }, all.map((n) => el('li', { class: `hub-note ${n.state === 'done' ? 'done' : ''}` },
        el('p', { class: 'hub-you' }, str(n.text), el('span', { class: 'faint', text: ` · ${ago(n.at)}` })),
        progress(n),
        n.answer ? md(n.answer, 'hub-md hub-reply') : null,
        safeUrl(n.chat) ? el('a', { class: 'hub-chat', href: n.chat, target: '_blank', rel: 'noopener noreferrer', text: 'Open the chat ↗' }) : null))));
  }

  const vt = (id) => { let h = 5381; for (const ch of str(id)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0; return h.toString(36); };

  function skeleton() {
    return el('div', { class: 'hub-skel', 'aria-hidden': 'true' }, [0, 1, 2].map(() => el('div', { class: 'hub-card shimmer' }, el('i'), el('i'), el('i'))));
  }

  // ---------- Needs you, calm (Dec 9: "everything says it needs me and overwhelming me ouch") ----------
  // At most 3 up top: a 🚀 Ship that's ready, a PR that needs his look, anything due within ~48 hours, or a card
  // marked `blocking` (it holds up something running now). Soonest first. Everything else is one quiet "Later" row,
  // folded, every card kept.
  const NOW_MAX = 3;
  const dueMs = (d) => Date.parse(`${str(d)}T23:59:00`) || 0;
  const soon = (x) => (x.due && dueMs(x.due) - Date.now() < 48 * 3600e3) || x.blocking === true;
  function sortedNeeds() {
    const steps = arr(hub.steps); const qs = arr(hub.questions);
    const all = [
      ...arr(hub.ship).filter((s) => s.ready).map((x) => ({ x, card: shipCard, now: true, key: 0 })),
      ...arr(hub.prs).filter((p) => p.needsYou).map((x) => ({ x, card: prCard, now: true, key: 1 })),
      ...qs.map((x) => ({ x, card: questionCard, now: soon(x), key: dueMs(x.due) || 9e15 })),
      ...steps.map((x) => ({ x, card: stepCard, now: soon(x), key: dueMs(x.due) || 9e15 })),
    ];
    // In the order to do them: what's due first, then grouped by where he'll be (phone, anywhere, muse-pro, the Mac).
    const now = all.filter((a) => a.now).sort((a, b) => a.key - b.key)
      .slice(0, NOW_MAX).sort((a, b) => (a.card === stepCard || a.card === questionCard ? WHERE[whereOf(a.x)][2] : -1) - (b.card === stepCard || b.card === questionCard ? WHERE[whereOf(b.x)][2] : -1))
      .concat(all.filter((a) => a.now).sort((a, b) => a.key - b.key).slice(NOW_MAX));
    const later = [...now.slice(NOW_MAX), ...all.filter((a) => !a.now).sort((a, b) => a.key - b.key)];
    return { now: now.slice(0, NOW_MAX), later };
  }

  function build() {
    const box = el('div', { class: 'hub-in' });
    if (!hub) { box.append(skeleton()); return box; }
    const { now, later } = sortedNeeds();
    const working = nowItems().count;
    const helping = `${working} thing${working === 1 ? '' : 's'} working for you`;
    box.append(el('div', { class: 'hub-calm', style: 'view-transition-name: hub-calm' },
      el('span', { class: 'hub-calm-icon', 'aria-hidden': 'true', text: now.length ? '👋' : '🌿' }),
      el('p', {}, el('b', { text: now.length ? `${now.length === 1 ? 'One thing needs' : `${now.length} things need`} you` : 'Nothing needs you today' }), ` · ${helping}`),
      el('span', { class: 'faint small', text: hub.at ? ago(hub.at) : '' })));
    if (now.length) {
      const mins = now.reduce((t, a) => t + minutesOf(a.x), 0);
      box.append(el('section', { class: 'hub-home', id: 'home', 'aria-label': 'Unblock' },
        el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2', text: `🏠 Unblock${mins ? ` in ~${mins} min` : ''}` }), el('span', { class: 'faint small', text: 'top to bottom' })),
        el('div', { class: 'hub-cards' }, now.map((a) => a.card(a.x)))));
    }
    box.append(workingNow());
    if (later.length) box.append(fold('later', [el('span', { class: 'hub-h', text: `Later · ${later.length}` }), el('span', { class: 'faint', text: 'whenever you feel like it' })], el('div', { class: 'hub-cards' }, later.map((a) => a.card(a.x)))));
    const more = motion(); if (more) box.append(more);
    box.append(notes());
    box.append(el('p', { class: 'foot', text: 'The same list as Muse Hub on claude.ai, so it works from your work PC too. Taps go to Muse OS through your vault; Merge happens right here with your passkey.' }));
    return box;
  }

  // Draws the Hub. Only when something changed; a change morphs (View Transitions), never a jump.
  function paint(force = false, still = false) {
    const view = $('#view-hub'); if (!view) return;
    const sig = JSON.stringify([hub, host() && host().liveBuilds ? host().liveBuilds() : [], replies.filter((r) => str(r.item).startsWith('hub:')).map((r) => [r.id, r.state, r.note]), [...sentHere.keys()]]);
    if (!force && sig === painted && view.firstElementChild) return;
    const typing = view.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA' && document.activeElement.value.trim();
    if (typing && !force) return; // never pull a half-written note out from under him
    painted = sig;
    const swap = () => {
      view.replaceChildren(build());
      if (location.hash === '#home' && !homed && hub) { // opened from the 🏠 heads-up text: glide to Unblock once
        homed = true; const h = view.querySelector('#home') || view.querySelector('.hub-calm');
        if (h) requestAnimationFrame(() => h.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }));
      }
    };
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!calm && !still && !view.hidden && document.startViewTransition && view.firstElementChild) { try { document.startViewTransition(swap); return; } catch { /* fall through */ } }
    swap();
  }

  // The pieces other tabs share (Projects, Done, Social), so every tab looks and moves the same.
  window.MuseUI = { el, str, arr, safeUrl, inline, md, ago, fold, vt, skeleton };

  window.MuseHub = {
    apply(data, allReplies) {
      if (data && typeof data === 'object') hub = data;
      replies = arr(allReplies);
      for (const [item, r] of sentHere) if (replies.some((x) => x.id === r.id)) sentHere.delete(item);
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; paint(); }); // after the page that called this has finished setting up
    },
    shown() { paint(); const h = host(); if (h && h.refreshPrs) h.refreshPrs(); },
    buildsChanged() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; paint(); }); } },
  };
  // Working now stays live while the Hub is on screen: every 30 s one cheap "anything new?" call (304 when nothing
  // changed) and the builds with the PR list. Neither wakes Muse OS.
  setInterval(() => {
    const h = host(); const v = $('#view-hub');
    if (!h || document.hidden || !v || v.hidden) return;
    if (h.check) h.check();
    if (h.refreshPrs) h.refreshPrs();
  }, 30e3);
  // While a tap of his waits for its answer (the last half hour), check every 6 seconds: one small call that usually
  // comes back "nothing new" (304). It never wakes Muse OS.
  const waiting = () => replies.some((r) => str(r.item).startsWith('hub:') && r.state !== 'done' && Date.now() - ms(r.at) < 30 * 60e3) || sentHere.size > 0;
  setInterval(() => { const h = host(); if (h && h.check && !document.hidden && waiting()) h.check(); }, 6e3);
  // Times like "5m ago" stay right while it's open.
  // A finished session's row fades out (a morph) once its few minutes are up; otherwise just the times change, quietly.
  let nowKeys = '';
  setInterval(() => {
    if (document.hidden || $('#view-hub').hidden || !hub) return;
    const n = nowItems(); const keys = JSON.stringify([n.sessions.map((x) => x.id), n.jobs.map((x) => x.id)]);
    const moved = keys !== nowKeys; nowKeys = keys;
    painted = ''; paint(false, !moved);
  }, 60e3);
  document.addEventListener('DOMContentLoaded', () => paint());
  addEventListener('hashchange', () => { if (location.hash === '#home') { homed = false; painted = ''; paint(true); } });
})();

