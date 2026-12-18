// Muse Hub on muselabs.app (Moo, Dec 9: "whats the point of muse hub and muse feed. merge them on the site so i can
// access them from here and from work and from anywhere and can work remotely even without having access to claude").
//
// The Hub tab, redone calm (Moo, Dec 11: "a little bit overwhelming… needs to be redone smoother, easier… cluttered…
// doesn't seem smartly organized anymore"). Four parts, top to bottom, and each thing lives in exactly one of them:
//   ⭐ Today     at most 3 things that need him (short cards; the steps open on a tap) and what's working now
//   💸 Money     💳 Perks (what to use before it resets), the money one-liners, money to-dos folded
//   🎮 Projects  folded: what waits, by project; what else is moving; old things gone quiet
//   ✅ Done      the last three finished things, and a door to the Done tab
// then one box to tell Muse OS anything, his notes folded under it. Stale things hide themselves (a date that went by,
// an answered note after 3 days).
// - What it shows comes with the feed (GET /feed/api/feed › hub): hub.json in the vault, Muse OS's mirror of the
//   claude.ai Muse Hub, written by scripts/hub_sync.py site after every Muse Hub change.
// - ⭐ Needs you and its headline count come from the ONE canonical list (Dec 16, 2026): Conductor
//   state.json's needs_jason, which the API passes inside the hub payload as `needs` (Notes/Muse OS/
//   One needs-Jason list.md). When `needs` is there, the section lists exactly those items and the
//   headline is exactly their count: hub.json's own pool and the Social count no longer add to it.
//   When `needs` is missing (the state file could not be read), the headline shows no number at all
//   and the section falls back to the hub.json pool, unverified. Cancelled items never re-enter.
// - 🟢 Working now tells the truth (Dec 16, 2026): the API also passes `activity`, computed from the
//   same Conductor state (what finished in the last hour, when the last run was, the queues, the
//   standing cadence), because working.json only holds chat sessions that report themselves and
//   Jobs/running is empty between jobs — together they read "0 working · All quiet" over a system
//   that had run minutes before (Moo's paste, Dec 16, 2026, ~2:30 PM ET). The headline never shows
//   0 working while the system ran within the hour, and an idle minute says when the last work ran
//   and what runs next. ⭐ Start here (hub.startHere) ranks the top of the canonical list by
//   (value × time sensitivity) ÷ his effort; the effort groups below hold the rest. The 🧭 Sessions
//   dump is off this page (Dec 16, 2026): 116 rows of past days' token counts were noise here; the
//   sessions data itself still lives behind its API, and its triage is vault work, not a deletion.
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
    const re = /\*\*([^*]+)\*\*|\[([^\]]{1,80})\]\((https:\/\/[^\s)]+)\)|(https:\/\/[^\s<>"')]+)|`([^`]+)`|\[\[([^\]|#\n]{1,120})(?:#([^\]|\n]{1,120}))?(?:\|([^\]\n]{1,80}))?\]\]/g;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      if (m[1]) out.push(el('b', { text: m[1] }));
      else if (m[2]) out.push(el('a', { href: m[3], target: '_blank', rel: 'noopener noreferrer', text: m[2] }));
      else if (m[4]) { const u = m[4].replace(/[.,;:!?]+$/, ''); out.push(el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: linkName(u) })); re.lastIndex = m.index + u.length; }
      else if (m[5]) out.push(copyable(m[5]));
      else if (m[6]) out.push(noteLink(m[6], m[7], m[8]));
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
  // A vault link, [[Notes/Drafts#Day off|draft]], opens that note on GitHub right at its heading (Moo, Dec 9: "draft
  // links should link to the header for the draft that it is too"), never at the top. GitHub names a heading's spot
  // the way it always does: lower case, punctuation and emoji out, spaces as dashes. A bare name it can't place (no
  // folder, not a root note) stays its label, plain.
  const VAULT = 'https://github.com/jasonmuse/muse-os/blob/main/';
  const ROOT_NOTES = new Set(['2day', 'Pool', 'Deferred', 'History', 'Inbox', 'Requests', 'KCC-workday', 'Agent Log', 'Projects board', 'For any AI', 'How to live here', 'Life hub', 'AGENTS']);
  const headingSpot = (h) => str(h).trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
  function noteLink(path, heading, label) {
    const p = str(path).trim().replace(/\.md$/i, '');
    const words = str(label).trim() || (heading ? str(heading).trim() : p.split('/').pop());
    const known = p.includes('/') ? !/(^|\/)\.\.?(\/|$)/.test(p) : ROOT_NOTES.has(p);
    if (!known) return words;
    const href = `${VAULT}${p.split('/').map(encodeURIComponent).join('/')}.md${heading && headingSpot(heading) ? `#${headingSpot(heading)}` : ''}`;
    return el('a', { href, target: '_blank', rel: 'noopener noreferrer', class: 'hub-note-link', title: heading ? `${p} › ${heading.trim()}` : p, text: `${words} ↗` });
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
    const t = Date.parse(`${str(d).slice(0, 10)}T12:00:00`); if (!t) return ''; // a day, or a full time: the day is what shows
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
  async function send(item, about, text, btn, okText, pictures = []) {
    const h = host(); if (!h) return null;
    if (btn) { btn.disabled = true; btn.dataset.was = btn.textContent; btn.textContent = pictures.length ? `Sending ${pictures.length > 1 ? `${pictures.length} pictures` : 'the picture'}…` : 'Sending…'; }
    const r = await h.api('send', { method: 'POST', body: { item, about: about.slice(0, 400), text, ...(pictures.length ? { pictures } : {}) } });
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
  // ---------- pictures in any box: Ctrl+V / ⌘V (or Paste on a phone), or drop one on it ----------
  // Moo, Dec 9: "Ctrl+V a picture into any box (Tell Muse OS, step notes, replies)". Like the Say box: shrunk to
  // 1600 px as a JPEG before it goes, up to 4, each one rises in under the box and folds away when it's taken out.
  const PIC_MAX = 4;
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  async function shrinkPic(file) {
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
  // A box's pictures: `row` goes under the box; `take()` is what to send; `clear()` empties it after a send.
  function pictureField(ta, zone, onChange) {
    const items = []; let coming = 0; let warned = 0; // (pictures still being shrunk: they hold their place under the cap)
    const list = el('div', { class: 'att' });
    const row = el('div', { class: 'hub-att' }, el('div', { class: 'hub-att-in' }, list));
    const show = () => { row.classList.toggle('on', items.length > 0); if (onChange) onChange(items.length); };
    const remove = (a, softly) => {
      const i = items.indexOf(a); if (i >= 0) items.splice(i, 1);
      const node = a.node; a.node = null;
      const gone = () => { if (node) node.remove(); URL.revokeObjectURL(a.preview); };
      if (node && softly && !calm()) { node.classList.add('leaving'); node.inert = true; setTimeout(gone, 210); } else gone();
      show();
    };
    const add = async (files) => {
      const imgs = [...(files || [])].filter((f) => f && /^image\//.test(f.type));
      for (const f of imgs) {
        if (items.length + coming >= PIC_MAX) { if (Date.now() - warned > 2000) { warned = Date.now(); toast(`Up to ${PIC_MAX} pictures at a time`); } break; }
        coming += 1;
        try {
          const a = await shrinkPic(f); items.push(a);
          a.node = el('div', { class: 'att-item' }, el('img', { src: a.preview, alt: '' }),
            el('button', { type: 'button', 'aria-label': 'Remove this picture', text: '✕', onclick: () => remove(a, true) }));
          list.append(a.node); show();
        } catch { toast('That picture couldn’t be read'); } finally { coming -= 1; }
      }
    };
    ta.addEventListener('paste', (e) => {
      const files = e.clipboardData ? [...e.clipboardData.files] : [];
      if (files.some((f) => /^image\//.test(f.type))) { e.preventDefault(); add(files); }
    });
    zone.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.items].some((i) => i.kind === 'file')) { e.preventDefault(); zone.classList.add('drop'); } });
    zone.addEventListener('dragleave', (e) => { if (!e.relatedTarget || !zone.contains(e.relatedTarget)) zone.classList.remove('drop'); }); // (not when it only moves onto Send)
    zone.addEventListener('drop', (e) => { zone.classList.remove('drop'); if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); add(e.dataTransfer.files); } });
    return {
      row,
      count: () => items.length,
      take: () => items.map((a) => ({ type: 'image/jpeg', data: a.data })),
      clear: () => { for (const a of [...items]) remove(a, true); },
    };
  }
  function noteBox(item, about, placeholder) {
    const wrap = el('div', { class: 'hub-note-box' });
    const ta = el('textarea', { rows: '1', maxlength: '4000', placeholder, 'aria-label': placeholder });
    const go = el('button', { type: 'button', class: 'btn primary small', text: 'Send' });
    const pics = pictureField(ta, wrap);
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`; });
    go.addEventListener('click', async () => {
      const words = ta.value.trim(); if (!words && !pics.count()) { ta.focus(); return; }
      ta.readOnly = true;
      const ok = await send(item, about, words, go, pics.count() ? 'Sent, pictures too. Muse OS answers right here.' : 'Sent. Muse OS answers right here.', pics.take());
      ta.readOnly = false; if (ok) { ta.value = ''; pics.clear(); }
    });
    wrap.append(ta, go);
    return el('div', { class: 'hub-note-field' }, wrap, pics.row);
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

  // A card says what it is in two lines; the how-to, the note box and who asked open on a tap (never a wall of text).
  const openCards = new Set(); // cards he opened, kept while the page is up (so a redraw doesn't shut them)
  function more(item, kids, label = 'Steps') {
    const body = kids.flat(Infinity).filter(Boolean);
    if (!body.length) return [null, null];
    const on = openCards.has(item);
    const box = el('div', { class: `hub-more${on ? ' on' : ''}` }, el('div', { class: 'hub-more-in' }, body));
    box.firstElementChild.inert = !on;
    const btn = el('button', { type: 'button', class: 'btn small ghost hub-more-btn', 'aria-expanded': String(on) }, label, el('span', { class: 'chev', 'aria-hidden': 'true', text: '›' }));
    btn.addEventListener('click', () => {
      const now = !box.classList.contains('on');
      box.classList.toggle('on', now); btn.setAttribute('aria-expanded', String(now)); box.firstElementChild.inert = !now;
      if (now) openCards.add(item); else openCards.delete(item);
    });
    return [btn, box];
  }
  const meta = (x) => { const w = WHERE[whereOf(x)]; const m = minutesOf(x); return `${w[0]} ${w[1]}${m ? ` · ${m} min` : ''}`; };
  const byLine = (x) => (x.by ? el('p', { class: 'hub-by', text: `${str(x.by)}${x.updated ? ` · ${ago(x.updated)}` : ''}` }) : null);

  // Two shapes of the same card. In ⭐ Today it's open: title, one line, the button, and "Steps ›" for the how-to.
  // Inside a fold it's a row (title and where); a tap opens the same things under it. Never a wall.
  function shell(item, { cls = '', title, chip, where, line, opts, actions, details, detailsLabel, tail }, compact) {
    const name = `view-transition-name: h-${vt(item)}`;
    if (compact) {
      const on = openCards.has(item);
      const body = el('div', { class: `hub-more${on ? ' on' : ''}` }, el('div', { class: 'hub-more-in' }, line, opts, actions.length ? el('div', { class: 'hub-row' }, actions) : null, details, tail));
      body.firstElementChild.inert = !on;
      const head = el('button', { type: 'button', class: 'hub-rowhead', 'aria-expanded': String(on) },
        el('span', { class: 'hub-rowmain' }, el('span', { class: 'hub-rowtitle', text: title }), where ? el('span', { class: 'hub-rowsub', text: where }) : null),
        chip, el('span', { class: 'chev', 'aria-hidden': 'true', text: '›' }));
      head.addEventListener('click', () => {
        const now = !body.classList.contains('on');
        body.classList.toggle('on', now); head.setAttribute('aria-expanded', String(now)); body.firstElementChild.inert = !now;
        if (now) openCards.add(item); else openCards.delete(item);
      });
      return el('article', { class: `hub-card hub-rowcard ${cls}`, style: name }, head, body);
    }
    const [moreBtn, moreBox] = more(item, [details], detailsLabel);
    return el('article', { class: `hub-card ${cls}`, style: name },
      el('div', { class: 'hub-top' }, el('h3', { text: title }), chip),
      where ? el('p', { class: 'hub-where', text: where }) : null,
      line, opts,
      el('div', { class: 'hub-row' }, actions, moreBtn),
      moreBox, tail);
  }
  function stepCard(s, compact = false) {
    const item = `hub:step:${s.id}`; const tap = tapFor(item);
    const ticked = tap && /^✓/.test(str(tap.text));
    const how = arr(s.how);
    const about = `Muse Hub step: ${str(s.title)}`;
    return shell(item, {
      cls: ticked ? 'ticked' : '', title: str(s.title), where: meta(s),
      chip: s.due ? el('span', { class: `chip${soon(s) ? ' due' : ''}`, text: dueText(s.due) }) : null,
      line: s.line ? el('p', { class: 'hub-line' }, inline(s.line)) : null,
      actions: [
        ticked ? el('span', { class: 'chip ok', text: '✓ Off your list' })
          : el('button', { type: 'button', class: 'btn primary small', text: '✓ Done', 'aria-label': 'Off my list', onclick: (e) => send(item, about, '✓ Off my list', e.currentTarget, 'Off your list. Muse OS takes it from here.') }),
        safeUrl(s.url) ? el('a', { class: 'btn small', href: s.url, target: '_blank', rel: 'noopener noreferrer', text: 'Open ↗' }) : null],
      details: [how.length ? md(how.join('\n'), 'hub-md hub-how') : null, noteBox(item, about, 'A note on this…'), byLine(s)],
      detailsLabel: how.length ? 'Steps' : 'Note',
      tail: tap && !ticked ? answerLine(tap) : null,
    }, compact);
  }
  function questionCard(q, compact = false) {
    const item = `hub:q:${q.id}`; const tap = tapFor(item);
    const picked = tap && /^🙋/.test(str(tap.text));
    const about = `Muse Hub question: ${str(q.title)}`;
    return shell(item, {
      cls: 'q', title: str(q.title), where: compact ? `🙋 ${arr(q.options).length} choices${minutesOf(q) ? ` · ${minutesOf(q)} min` : ''}` : '',
      chip: q.due ? el('span', { class: `chip${soon(q) ? ' due' : ''}`, text: dueText(q.due) }) : null,
      line: q.line ? el('p', { class: 'hub-line' }, inline(q.line)) : null,
      opts: el('div', { class: 'hub-opts' }, arr(q.options).map((o) => {
        const label = `${str(o.key)} · ${str(o.label)}${o.star ? ' ⭐' : ''}`;
        const mine = picked && str(tap.text).includes(`question: ${str(o.key)} `);
        return el('button', { type: 'button', class: `opt${o.star ? ' star' : ''}${mine ? ' picked' : ''}`, disabled: picked || null, text: label,
          onclick: (e) => send(item, about, `🙋 question: ${str(o.key)} (${str(o.label)})`, e.currentTarget, `Sent ${str(o.key)}. Muse OS acts on it.`) });
      })),
      actions: [safeUrl(q.url) ? el('a', { class: 'btn small', href: q.url, target: '_blank', rel: 'noopener noreferrer', text: 'More ↗' }) : null],
      details: [arr(q.how).length ? md(arr(q.how).join('\n'), 'hub-md hub-how') : null, q.other === false ? null : noteBox(item, about, 'In my own words…'), byLine(q)],
      detailsLabel: arr(q.how).length ? 'More' : 'My own words',
      tail: answerLine(tap),
    }, compact);
  }
  const repoOf = (p) => str(p.repo).split('/').pop() || str(p.id).split('~')[0];
  function prCard(p, compact = false) {
    const name = repoOf(p);
    const item = `hub:pr:${name}~${p.n}`; const tap = tapFor(item);
    const h = host();
    const mergeBtn = el('button', { type: 'button', class: 'btn primary small', text: '✅ Merge' });
    mergeBtn.addEventListener('click', async () => {
      if (h && h.prsReady()) { h.prAction({ repo: name, number: Number(p.n) }, 'merge', mergeBtn); return; }
      // The site's PR key isn't set up: say so and open it on GitHub, where one tap merges it (no Claude session).
      toast('Merge isn’t set up on this site yet. Opening it on GitHub.');
      if (safeUrl(p.url)) window.open(p.url, '_blank', 'noopener');
    });
    return shell(item, {
      cls: 'pr', title: p.title ? str(p.title) : `${name} #${p.n}`, where: `🔀 ${name} #${p.n}`,
      line: p.needsYou ? el('p', { class: 'hub-line' }, inline(p.needsYou)) : null,
      actions: [mergeBtn, safeUrl(p.url) ? el('a', { class: 'btn small', href: p.url, target: '_blank', rel: 'noopener noreferrer', text: 'Look ↗' }) : null],
      details: [p.summary ? md(p.summary, 'hub-md hub-how') : null], detailsLabel: 'What changed',
      tail: answerLine(tap && tap.note ? tap : null),
    }, compact);
  }
  function shipCard(s) {
    return el('article', { class: 'hub-card ship' },
      el('div', { class: 'hub-top' }, el('h3', { text: `🚀 ${str(s.repo).split('/').pop()}: ${str(s.status || 'ready to ship')}` })),
      arr(s.points).length ? md(arr(s.points).map((x) => `- ${x}`).join('\n'), 'hub-md hub-how') : null,
      el('div', { class: 'hub-row' }, el('button', { type: 'button', class: 'btn primary small', text: '🚀 Ship', onclick: (e) => send(`hub:ship:${str(s.repo).split('/').pop()}`, `Muse Hub ship: ${str(s.repo)}`, `Ship ${str(s.repo)}`, e.currentTarget, 'Queued. Dispatch ships it and answers here.') })));
  }

  const linkOr = (url, text) => (safeUrl(url) ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: str(text) }) : el('span', { text: str(text) }));
  const vt = (id) => { let h = 5381; for (const ch of str(id)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0; return h.toString(36); };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const sec = (emoji, title, side, ...kids) => el('section', { class: 'hub-sec', 'aria-label': title },
    el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2' }, el('span', { class: 'hub-h2-e', 'aria-hidden': 'true', text: emoji }), title), side ? el('span', { class: 'faint small', text: side }) : null),
    kids);
  const goTab = (tab) => { const b = document.getElementById(`tab-${tab}`); if (b) b.click(); };

  // ---------- what goes where: each thing in exactly one place ----------
  // Today takes at most 3: a 🚀 Ship that's ready, a card marked `blocking`, anything due within ~48 hours, then a PR
  // that needs his look. Money things (ids "money…~", or group "money") go to 💸 Money; the rest wait under
  // 🎮 Projects, by project. A date that went by more than 2 days ago, or a card nobody touched in 3 weeks, has gone
  // quiet: it folds away at the bottom (Muse OS's sweep re-asks or clears it), so old asks never crowd new ones.
  const NOW_MAX = 3;
  const QUIET_DUE_MS = 2 * 864e5; const QUIET_IDLE_MS = 21 * 864e5;
  const dueMs = (d) => Date.parse(`${str(d).slice(0, 10)}T23:59:00`) || 0;
  const soon = (x) => (x.due && dueMs(x.due) - Date.now() < 48 * 3600e3) || x.blocking === true;
  const quietOne = (x) => x.blocking !== true && (x.due ? Date.now() - dueMs(x.due) > QUIET_DUE_MS : (ms(x.updated) > 0 && Date.now() - ms(x.updated) > QUIET_IDLE_MS));
  const isMoney = (x) => str(x.group).toLowerCase() === 'money' || /^money[a-z-]*~/i.test(str(x.id));
  const projectOf = (x) => { const id = str(x.id); return id.includes('~') ? id.split('~')[0] : 'muse-os'; };
  const projName = (p) => str(p).replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  function sorted() {
    const all = [
      ...arr(hub.ship).filter((s) => s.ready).map((x) => ({ x, card: shipCard, rank: 0, key: 0 })),
      ...arr(hub.questions).map((x) => ({ x, card: questionCard, rank: x.blocking === true ? 1 : 2, key: dueMs(x.due) || 9e15, ask: true })),
      ...arr(hub.steps).map((x) => ({ x, card: stepCard, rank: x.blocking === true ? 1 : 2, key: dueMs(x.due) || 9e15, ask: true })),
      ...arr(hub.prs).filter((p) => p.needsYou).map((x) => ({ x, card: prCard, rank: 3, key: -ms(x.updated), pr: true })),
    ];
    const quiet = all.filter((a) => a.ask && quietOne(a.x));
    const live = all.filter((a) => !quiet.includes(a));
    const byUrgency = (a, b) => a.rank - b.rank || a.key - b.key;
    const today = live.filter((a) => !a.ask || soon(a.x)).sort(byUrgency).slice(0, NOW_MAX);
    const rest = live.filter((a) => !today.includes(a)).sort(byUrgency);
    return { today, all: live, money: rest.filter((a) => a.ask && isMoney(a.x)), projects: rest.filter((a) => !(a.ask && isMoney(a.x))), quiet };
  }

  // ---------- ⭐ Today: Working now ----------
  // Sessions say they started and finished themselves (working.json, one script call each, no tokens); jobs are the
  // files Muse Runner holds in Jobs/running; builds come live from GitHub with the PR list. A finished session
  // stays a few minutes with a ✓, then fades out. Three rows show; more fold under "and N more".
  // The standing machinery (the Onyx lanes, the queue keeper, the runners) never writes working.json and only
  // passes through Jobs/running, so Conductor state's own record rides along in hub.activity: jobs it counts
  // as running, and what it finished in the last hour. Without it this section read empty all day (Dec 16, 2026).
  const GONE_MS = 4 * 60e3; const NOW_ROWS = 3;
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
    const act = (hub && hub.activity) || null;
    const jobTitles = new Set(jobs.map((j) => str(j.title)));
    const stateJobs = act ? arr(act.running_now).filter((r) => r.title && !jobTitles.has(str(r.title))).map((r) => ({ id: `state-${r.title}`, title: r.title, machine: r.machine, started: '' })) : [];
    const allJobs = [...jobs, ...stateJobs];
    const recent = act ? arr(act.recent).filter((r) => r.title && !jobTitles.has(str(r.title))) : [];
    return { sessions, jobs: allJobs, builds, recent, act, count: sessions.filter((x) => x.state !== 'done').length + allJobs.length + builds.length };
  }
  function workingNow() {
    const { sessions, jobs, builds, recent, act, count } = nowItems();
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
      ...recent.map((r) => row(`r${r.time}${r.title}`, '✅', str(r.title), [str(r.machine), `finished ${ago(r.time)}`].filter(Boolean).join(' · '), null, true)),
    ];
    const extra = rows.length > NOW_ROWS + 1 ? rows.splice(NOW_ROWS) : [];
    // An idle minute is stated honestly, never as "all quiet" (Dec 16, 2026): when the last work ran,
    // and what runs next on its own. The cadence line rides under live rows too, so the standing
    // machinery is visible even when a lane happens to be between runs.
    const idle = () => {
      const bits = [];
      if (act && act.last_run_at) bits.push(`Last work${act.last_run_title ? `: ${act.last_run_title}` : ''} · ${ago(act.last_run_at)}`);
      bits.push('the Onyx lanes and the queue keeper check for work every 20 minutes, and the Mac and muse-pro runners take jobs the moment they land');
      if (act && ms(act.next_check_at)>Date.now()) bits.push(`next check by ${new Date(ms(act.next_check_at)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
      return el('p', { class: 'faint hub-now-empty', text: `No live claim reported. ${bits.join(' · ')}.` });
    };
    const cadence = act ? el('p', { class: 'faint small hub-now-cadence', text: `Around the clock: the Onyx lanes and the queue keeper run every 20 min · the Mac and muse-pro runners take jobs as they land${act.generated_at ? ` · state checked ${ago(act.generated_at)}` : ''}` }) : null;
    const head = count ? ` · ${count} for you` : (act && act.runs_last_hour ? ` · ${act.runs_last_hour} finished in the last hour` : '');
    return el('div', { class: 'hub-now', role: 'group', 'aria-label': 'Working now' },
      el('p', { class: 'hub-sub' }, el('b', { text: 'Working now' }), head),
      act ? el('p', {class:'hub-sub',text:act.runs_last_hour+' recent finishes · '+act.waiting_total+' waiting'}) : null,
      rows.length ? el('ul', { class: 'hub-now-list' }, rows) : idle(),
      extra.length ? fold('now-more', [el('span', { class: 'hub-h', text: `and ${extra.length} more` })], el('ul', { class: 'hub-now-list flat' }, extra)) : null,
      cadence);
  }

  // ---------- 💸 Money ----------
  // 💳 Perks come from the vault (Notes/Money/Perks.md → scripts/perks.py → hub.json › money.perks): each has the day
  // its window closes (`by`). One within 14 days that isn't used shows up top, soonest first; the rest wait in
  // "All perks". A window that already closed shows nothing until the next morning's check writes the new one.
  const PERK_SOON = 14; const PERK_HOT = 3;
  const daysTo = (d) => { const t = Date.parse(`${str(d).slice(0, 10)}T12:00:00`); if (!t) return null; return Math.round((t - Date.parse(`${new Date().toLocaleDateString('en-CA')}T12:00:00`)) / 864e5); };
  const dayName = (d) => new Date(`${str(d).slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const left = (n) => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `${n} days`);
  function perkRow(p, withChip) {
    const item = `hub:perk:${p.id}`; const tap = tapFor(item);
    const used = p.used === true || (tap && /^✓/.test(str(tap.text)));
    const n = daysTo(p.by);
    return el('li', { class: `perk${used ? ' used' : ''}`, style: `view-transition-name: pk-${vt(item)}` },
      withChip ? el('span', { class: `perk-days${n != null && n <= PERK_HOT ? ' hot' : ''}`, text: left(n) }) : el('span', { class: 'perk-e', 'aria-hidden': 'true', text: used ? '✓' : str(p.emoji) || '💳' }),
      el('div', { class: 'perk-main' },
        el('p', { class: 'perk-t', text: str(p.perk) }),
        el('p', { class: 'perk-s', text: [str(p.card), str(p.worth), used ? 'used' : n != null && n >= 0 ? dayName(p.by) : str(p.cadence)].filter(Boolean).join(' · ') }),
        withChip && p.how && n != null && n <= PERK_HOT ? el('p', { class: 'perk-s' }, inline(p.how)) : null),
      used || !withChip ? null : el('button', { type: 'button', class: 'perk-used', text: '✓', title: 'I used it', 'aria-label': `Used: ${str(p.perk)}`, onclick: (e) => { const b = e.currentTarget; b.disabled = true; send(item, `Perk: ${str(p.card)} · ${str(p.perk)}`, '✓ Used', null, 'Marked used. It comes back when it resets.').then((ok) => { if (!ok && b.isConnected) b.disabled = false; }); } }));
  }
  function money(todo) {
    const m = (hub && hub.money) || {};
    const perks = arr(m.perks); const lines = arr(m.lines);
    if (!perks.length && !lines.length) return null;
    const isUsed = (p) => p.used === true || /^✓/.test(str((tapFor(`hub:perk:${p.id}`) || {}).text));
    const open = perks.filter((p) => { const n = daysTo(p.by); return !isUsed(p) && n != null && n >= 0 && n <= PERK_SOON; }).sort((a, b) => daysTo(a.by) - daysTo(b.by));
    const others = perks.filter((p) => !open.includes(p));
    const kids = [];
    if (perks.length) {
      kids.push(el('div', { class: 'hub-panel perks' },
        el('div', { class: 'perk-head' },
          el('p', { class: 'hub-sub' }, el('b', { text: '💳 Perks' }), ` · ${open.length ? `${open.length} to use soon` : 'nothing expiring soon 🌿'}`),
          m.at ? el('span', { class: 'faint small', text: `checked ${ago(m.at)}` }) : null),
        open.length ? el('ul', { class: 'perk-list' }, open.map((p) => perkRow(p, true))) : null,
        others.length ? fold('perks-all', [el('span', { class: 'hub-h', text: `All perks · ${perks.length}` })], el('ul', { class: 'perk-list' }, others.map((p) => perkRow(p, false)))) : null));
    }
    if (lines.length) {
      kids.push(el('ul', { class: 'hub-panel money-lines' }, lines.map((l) => el('li', {},
        el('span', { class: 'perk-e', 'aria-hidden': 'true', text: str(l.emoji) || '💸' }),
        el('div', { class: 'perk-main' }, el('p', { class: 'perk-t' }, linkOr(l.url, str(l.title))), el('p', { class: 'perk-s' }, inline(l.line)))))));
    }
    return sec('💸', 'Money', '', kids);
  }

  // ---------- 🎮 Projects: one fold. What waits, by project; what else is moving; what's gone quiet ----------
  // 🎮 Projects: a fold with what's moving (live PRs, stuck asks) and a door to the board. The asks themselves
  // live up top in Needs you now, so nothing shows twice.
  function projects() {
    const st = hub.stuck || {};
    const live = host() && host().livePrs(); // straight from GitHub (the PRs panel's list), so never stale
    const cardPrs = new Set(arr(hub.prs).filter((p) => p.needsYou).map((p) => `${repoOf(p)}#${p.n}`)); // already a card up top: never twice
    const openPrs = (live ? live.map((p) => ({ repo: p.repo, n: p.number, title: p.title, draft: p.draft, url: p.url })) : arr(hub.open)).filter((p) => !cardPrs.has(`${repoOf(p)}#${p.n}`));
    const parts = [];
    const moving = [];
    if (openPrs.length) moving.push(el('ul', { class: 'hub-list' }, openPrs.slice(0, 12).map((p) => el('li', {}, el('span', { 'aria-hidden': 'true', text: '🔀 ' }), linkOr(p.url, `${repoOf(p)} #${p.n} · ${str(p.title)}`), p.draft ? el('span', { class: 'faint', text: ' · draft' }) : null))));
    if (st.count) moving.push(el('ul', { class: 'hub-list' }, arr(st.items).slice(0, 8).map((s) => el('li', {}, el('span', { class: 'faint', text: `${s.days}d · ` }), linkOr(s.url, s.title)))));
    if (moving.length) parts.push(el('div', { class: 'hub-group' }, el('h4', {}, 'Also moving'), moving));
    parts.push(el('button', { type: 'button', class: 'btn small hub-door', text: 'Open the Projects board ›', onclick: () => goTab('projects') }));
    const movingBits = [openPrs.length && plural(openPrs.length, 'open PR'), st.count && plural(st.count, 'open ask')].filter(Boolean);
    return fold('projects', [el('span', { class: 'hub-h big' }, el('span', { class: 'hub-h2-e', 'aria-hidden': 'true', text: '🎮' }), 'Projects'), el('span', { class: 'faint', text: movingBits.length ? movingBits.join(' · ') : 'the board has the rest' })], parts);
  }

  // ---------- 🖥️ Jobs: what Muse Runner is doing on the Mac and muse-pro (Moo, Dec 9: "a Jobs panel") ----------
  // One fold, one row per job, grouped by computer: what's running now (live from Jobs/running, with how long), what's
  // next in line (Jobs/*.md, with a "not before" time when it has one), then what's parked and the last few finished
  // (✅ or ❌ with its first result line). Every row opens its job file. Nothing here needs a tap, so it stays folded.
  const MACHINE = { mac: ['🖥️', 'Mac'], 'muse-pro': ['💻', 'muse-pro'], 'onyx-vm': ['🖥️', 'Onyx VM'], any: ['✨', 'Whichever is free'] };
  const machineOf = (j) => str(j.machine).toLowerCase().trim() || 'any';
  const notBefore = (v) => { const t = ms(v); return t && t > Date.now() ? `not before ${new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''; };
  // A row's transition name is its job's id alone, so a job moving from in line to running glides as one row. If
  // the same id shows twice at once (finished, and queued again), those two keep their kind in the name instead.
  function jobRow(j, kind, twice) {
    const done = kind === 'done';
    const sub = kind === 'running' ? [j.started ? `running for ${long(j.started)}` : 'running', str(j.by)]
      : kind === 'waiting' ? [notBefore(j.notBefore) || 'next in line', str(j.by)]
        : kind === 'parked' ? [j.byRunner ? 'parked by the runner' : 'parked', str(j.by)]
          : [ago(j.finished), str(j.result).split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '']; // (the result's first line)
    const id = str(j.id) || `${str(j.machine)}${str(j.title)}`;
    const name = twice && twice.has(id) ? `${kind}${id}` : id;
    return el('li', { class: `hub-job ${kind}${done && j.ok === false ? ' bad' : ''}`, style: `view-transition-name: jb-${vt(name)}` },
      kind === 'running' ? el('span', { class: 'hub-pulse', 'aria-hidden': 'true' })
        : el('span', { class: 'hub-job-e', 'aria-hidden': 'true', text: done ? (j.ok === false ? '❌' : '✅') : kind === 'parked' ? '💤' : '⏳' }),
      el('div', { class: 'hub-now-main' },
        el('p', { class: 'hub-now-title' }, linkOr(j.url, str(j.title) || str(j.id))),
        el('p', { class: 'hub-now-sub', text: sub.filter(Boolean).join(' · ') })));
  }
  function jobsPanel() {
    const j = (hub && hub.jobs) || {};
    const act = (hub && hub.activity) || null;
    const running = nowItems().jobs;
    // Waiting and the parked count prefer Conductor state (the lane's refresh, about every 20 min)
    // over hub.json's jobs snapshot: that snapshot is written by a different sync and ran a day
    // stale on Dec 16, 2026, showing "none running · nothing in line" while jobs were actually
    // waiting (G-22). hub.json's own rows are the fallback when there is no state.
    const stateWaiting = act ? Object.entries(act.queues || {}).flatMap(([m, q]) => arr(q.waiting_titles).map((t) => ({ id: `state-${m}-${t}`, title: t, machine: m }))) : [];
    const waiting = stateWaiting.length ? stateWaiting : arr(j.waiting);
    const parked = arr(j.parked);
    const parkedCount = act && act.parked_total != null ? Math.max(act.parked_total, parked.length) : parked.length;
    // Finished lately: the state's last-hour finishes first (fresh), then hub.json's own done rows.
    const doneFresh = act ? arr(act.recent).map((r) => ({ id: `done-${r.time}-${r.title}`, title: r.title, machine: r.machine, finished: r.time, result: '', ok: true })) : [];
    const doneTitles = new Set(doneFresh.map((x) => str(x.title)));
    const done = [...doneFresh, ...arr(j.done).filter((x) => !doneTitles.has(str(x.title)))].slice(0, 5);
    if (!running.length && !waiting.length && !parkedCount && !done.length) return null;
    const seen = new Set(); const twice = new Set();
    for (const x of [...running, ...waiting, ...parked, ...done]) { const id = str(x.id) || `${str(x.machine)}${str(x.title)}`; if (seen.has(id)) twice.add(id); seen.add(id); }
    const row = (x, kind) => jobRow(x, kind, twice);
    const order = [...new Set(['mac', 'muse-pro', ...running.map(machineOf), ...waiting.map(machineOf), 'any'])];
    const machines = order.map((m) => {
      const run = running.filter((x) => machineOf(x) === m); const wait = waiting.filter((x) => machineOf(x) === m);
      if (!run.length && !wait.length) return null;
      const [icon, name] = MACHINE[m] || ['🖥️', m];
      return el('div', { class: 'hub-group' },
        el('h4', {}, `${icon} ${name}`, el('span', { class: 'faint', text: ` · ${[run.length && `${run.length} running`, wait.length && `${wait.length} in line`].filter(Boolean).join(' · ')}` })),
        el('ul', { class: 'hub-now-list flat hub-jobs' }, run.map((x) => row(x, 'running')), wait.map((x) => row(x, 'waiting'))));
    }).filter(Boolean);
    const parts = [...machines];
    if (!machines.length) parts.push(el('p', { class: 'faint hub-jobs-quiet', text: 'Nothing running or in line this minute. The runners take jobs the moment they land; a job shows here as soon as it is queued.' }));
    if (parked.length || parkedCount) parts.push(fold('jobs-parked', [el('span', { class: 'hub-h', text: `💤 Parked · ${parkedCount}` }), el('span', { class: 'faint', text: parkedCount > parked.length ? `${parked.length} listed here · the full list lives in the vault` : 'waiting for a day or a go' })], parked.length ? el('ul', { class: 'hub-now-list flat hub-jobs' }, parked.map((x) => row(x, 'parked'))) : el('p', { class: 'faint', text: 'Parked jobs wait in Jobs/later for their day or a go.' })));
    if (done.length) parts.push(fold('jobs-done', [el('span', { class: 'hub-h', text: 'Finished lately' }), el('span', { class: 'faint', text: done[0].finished ? `last ${ago(done[0].finished)}` : '' })], el('ul', { class: 'hub-now-list flat hub-jobs' }, done.map((x) => row(x, 'done')))));
    const bits = [running.length ? `${running.length} running` : 'none running', waiting.length && `${waiting.length} in line`, parkedCount && `${parkedCount} parked`].filter(Boolean);
    return fold('jobs', [el('span', { class: 'hub-h big' }, el('span', { class: 'hub-h2-e', 'aria-hidden': 'true', text: '🖥️' }), 'Jobs'), el('span', { class: 'faint', text: bits.join(' · ') })], parts);
  }

  // ---------- ✅ Done: the last three, and a door to the rest ----------
  function doneSec() {
    const cards = arr(hub.doneCards).slice().sort((a, b) => ms(b.at) - ms(a.at));
    if (!cards.length) return null;
    const today = cards.filter((c) => new Date(ms(c.at)).toDateString() === new Date().toDateString()).length;
    return sec('✅', 'Done', today ? `${today} today` : '',
      el('ul', { class: 'hub-panel done-mini' }, cards.slice(0, 3).map((c) => el('li', {},
        el('span', { class: 'perk-e', 'aria-hidden': 'true', text: str(c.emoji) || '✅' }),
        el('div', { class: 'perk-main' }, el('p', { class: 'perk-t', text: str(c.title) }), el('p', { class: 'perk-s', text: [projName(c.project || 'other'), ago(c.at)].filter(Boolean).join(' · ') }))))),
      el('button', { type: 'button', class: 'btn small hub-door', text: 'See the Done tab ›', onclick: () => goTab('done') }));
  }

  // ---------- 💬 one box; his notes fold under it (in flight first); answered ones leave after 3 days ----------
  const NOTE_KEEP_MS = 3 * 864e5;
  const NOTE_STATE = { sent: ['Sent', 'wait'], working: ['Working on it', 'wait'], done: ['Answered', 'ok'], declined: ['Not doing', 'bad'] };
  function notes() {
    const here = replies.filter((r) => r.item === 'hub:note').map((r) => ({ id: r.id, at: r.at, text: r.text, state: r.state, answer: r.note, answeredAt: r.answeredAt, chat: '' }));
    for (const r of sentHere.values()) if (r.item === 'hub:note' && !here.some((x) => x.id === r.id)) here.push({ id: r.id, at: r.at, text: r.text, state: 'sent', answer: '' });
    const seen = new Set();
    const all = [...here, ...arr(hub && hub.notes)].filter((n) => (seen.has(n.id) ? false : seen.add(n.id))).sort((a, b) => ms(b.at) - ms(a.at));
    const closed = (n) => n.state === 'done' || n.state === 'declined';
    const open = all.filter((n) => !closed(n) && Date.now() - ms(n.at) < 7 * 864e5).slice(0, 4);
    const answered = all.filter((n) => closed(n) && Date.now() - ms(n.answeredAt || n.at) < NOTE_KEEP_MS).slice(0, 8);
    // One card each (Moo, Dec 9: "very hard to read all just blends together"): where it stands up top, his words in
    // bold, then Muse OS's answer in its own bubble under them (with when it answered, so a late answer reads as fresh).
    // A card that's still on its way shows Sent → Working.
    const one = (n) => {
      const [label, tone] = NOTE_STATE[n.state] || NOTE_STATE.sent;
      return el('li', { class: `hub-note${closed(n) ? ' done' : ''}`, style: `view-transition-name: nt-${vt(n.id)}` },
        el('div', { class: 'hub-note-top' }, el('span', { class: `chip ${tone}`, text: label }), el('span', { class: 'faint', text: ago(n.at) })),
        el('p', { class: 'hub-note-words', text: str(n.text) }),
        n.answer ? el('div', { class: 'hub-note-ans' },
          el('p', { class: 'hub-note-who', text: `Muse OS${n.answeredAt ? ` · ${ago(n.answeredAt)}` : ''}` }),
          md(n.answer, 'hub-md hub-reply'))
          // (closed with no words: still say what happened and when, so a "Not doing" card isn't just a chip)
          : closed(n) ? el('p', { class: 'hub-note-who', text: `Muse OS · ${n.state === 'declined' ? 'closed it without doing it' : 'did it'}${n.answeredAt ? ` · ${ago(n.answeredAt)}` : ''}` })
            : progress(n),
        safeUrl(n.chat) ? el('a', { class: 'hub-chat', href: n.chat, target: '_blank', rel: 'noopener noreferrer', text: 'Open the chat ↗' }) : null);
    };
    const bits = [open.length && `${open.length} in flight`, answered.length && `${answered.length} answered`].filter(Boolean);
    return el('section', { class: 'hub-notes', 'aria-label': 'Tell Muse OS' },
      noteBox('hub:note', 'Tell Muse OS anything (Muse Hub at muselabs.app)', 'Tell Muse OS anything…'),
      open.length || answered.length ? fold('notes', [el('span', { class: 'hub-h', text: 'Your notes' }), el('span', { class: 'faint', text: bits.join(' · ') })], el('ol', { class: 'hub-note-list' }, [...open, ...answered].map(one))) : null);
  }

  function skeleton() {
    return el('div', { class: 'hub-skel', 'aria-hidden': 'true' }, [0, 1, 2].map(() => el('div', { class: 'hub-card shimmer' }, el('i'), el('i'), el('i'))));
  }

  // ---------- ⭐ Needs you, canonical: the Conductor list, drawn plainly ----------
  // Canonical items are not hub steps: there is no ✓ to send for them. A card shows what Jason must
  // do, what it unblocks, and its link when it has one. Grouped by the list's own groups.
  // Dec 18, 2026 fixes (Jason's screenshot + ask):
  // - DUPLICATED DESCRIPTION, root cause: feed-api/live.js (readLive) builds a start_here entry's
  //   `why` and the same item's `unblocks` from the SAME Decisions rule text (why = rules.why,
  //   unblocks = rules.why || state unblocks), and startHereCards below printed BOTH fields as two
  //   hub-line paragraphs, so the same paragraph appeared twice in a row on every Start here card.
  //   Fix: never print two identical lines on one card (sameWords guard, here and for any pair of
  //   fields), whatever the state builder put in them.
  // - APPROVE IN PLACE: items with class "approval" (state field `class`, payload in `approval`)
  //   get Approve / Deny buttons on the card itself (approvalKids below), not only an Open link.
  // - PREVIEWS: `preview` (an https image) renders as an image and `preview_link` (an https live
  //   preview) as a labeled preview block, prominent on approval cards so he can see the thing.
  const NEED_GROUPS = [['taps', '⚡ Quick taps'], ['decisions', '🗳️ Your call'], ['sitting', '🪑 One sitting'], ['judging', '👀 Your look']];
  const normWords = (v) => str(v).trim().replace(/\s+/g, ' ').toLowerCase();
  const sameWords = (a, b) => !!normWords(a) && normWords(a) === normWords(b);
  const isApproval = (x) => !!x && (x.class === 'approval' || (x.approval && typeof x.approval === 'object'));
  const approvalOf = (x) => (x && x.approval && typeof x.approval === 'object' ? x.approval : {});
  // A card's preview: an image when `preview` is an https image URL, else a labeled visual block
  // for `preview_link`. Never a bare text link. `prominent` is for approval cards (a PR's preview
  // is the thing he is approving, so it leads).
  function previewKids(x, prominent = false) {
    if (!x) return [];
    const img = safeUrl(x.preview); const link = safeUrl(x.preview_link);
    if (img) return [el('a', { class: `hub-preview${prominent ? ' prominent' : ''}`, href: link || img, target: '_blank', rel: 'noopener' },
      el('img', { class: 'hub-preview-img', src: img, alt: '', loading: 'lazy' }),
      link ? el('span', { class: 'hub-preview-label', text: '👀 Preview ›' }) : null)];
    if (link) {
      let hostName = link; try { hostName = new URL(link).hostname.replace(/^www\./, ''); } catch { /* keep the URL */ }
      return [el('a', { class: `hub-preview hub-preview-block${prominent ? ' prominent' : ''}`, href: link, target: '_blank', rel: 'noopener' },
        el('span', { class: 'hub-preview-label', text: `👀 Preview · ${hostName} ›` }))];
    }
    return [];
  }
  // The approve tap: POST hub/approve on the feed API with { tap, id, ...approval fields }. The API
  // re-reads the current Conductor state and only records a tap for an item id that is on it with
  // class "approval", using the state's own approval payload (a client's repo/pr that does not
  // match the state's is refused), so this button can never aim a merge or a decision at something
  // the state did not carry. A MERGE approval merges in place first when it can: host.prAction is
  // the PR panel's passkey flow (POST pr/merge: sign-in + CSRF + passkey, the PR's live sha checked
  // server-side), which is the "Merge happens right here with your passkey" the footer promises.
  // When that flow is not ready, the tap is recorded instead (a queued merge for Muse OS) and the
  // card says so. If the tap itself fails, the exact payload is printed on the card, so what he
  // tried to approve is never lost.
  async function approveTap(x, action, choice, btn) {
    const a = approvalOf(x);
    const isMerge = a.kind === 'merge' || a.type === 'merge';
    const repo = isMerge ? str(a.repo).split('/').pop() : '';
    const num = isMerge ? Number(a.pr ?? a.number) : 0;
    const payload = { tap: action, id: x.id, ...(isMerge && repo && num ? { repo, pr: num } : {}), ...(choice ? { choice } : {}) };
    const h = host();
    const showPayload = () => {
      if (!btn || !btn.isConnected) return;
      const card = btn.closest('.hub-card');
      if (card && !card.querySelector('.hub-approval-shown')) card.append(el('p', { class: 'faint small hub-approval-payload hub-approval-shown', text: `That tap did not go through. Payload: ${JSON.stringify(payload)}` }));
    };
    if (!h || typeof h.api !== 'function') { showPayload(); toast('Approve is not wired on this page yet. The payload is on the card.'); return null; }
    if (btn) { btn.disabled = true; btn.dataset.was = btn.textContent; btn.textContent = 'Sending…'; }
    const r = await h.api('hub/approve', { method: 'POST', body: payload });
    if (r.status === 200 && r.data && r.data.reply) {
      const item = `hub:approve:${x.id}`;
      sentHere.set(item, { ...r.data.reply, item, text: r.data.reply.text || '' });
      if (h.remember) h.remember(r.data.reply);
      toast(action === 'deny' ? 'Denied. Muse OS has it.' : 'Approved. Muse OS has it.');
      paint(true);
      return r.data.reply;
    }
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = btn.dataset.was || 'Try again'; }
    const msg = h.sendError ? h.sendError(r) : null; if (msg) toast(msg);
    showPayload();
    return null;
  }
  // Approve / Deny, in place, for an approval-class item. Decision approvals with options render
  // one Approve button per option (the choice rides in the tap); merge approvals render one
  // Approve · Merge button. Deny always records a deny tap the same way. A tap already sent shows
  // as a chip with its answer line, like every other Hub card.
  function approvalKids(x) {
    if (!isApproval(x)) return [];
    const a = approvalOf(x);
    const isMerge = a.kind === 'merge' || a.type === 'merge';
    const repo = isMerge ? str(a.repo).split('/').pop() : '';
    const num = isMerge ? Number(a.pr ?? a.number) : 0;
    const tap = tapFor(`hub:approve:${x.id}`);
    const kids = [];
    if (isMerge && repo && num) kids.push(el('p', { class: 'faint small hub-approval-payload', text: `Merge ${repo} #${num} · merging happens right here with your passkey` }));
    if (tap && /^(✓|✕)/.test(str(tap.text))) {
      kids.push(el('div', { class: 'hub-row' }, el('span', { class: 'chip ok', text: str(tap.text).startsWith('✕') ? '✕ Denied' : '✓ Approved' })));
      kids.push(answerLine(tap));
      return kids;
    }
    const row = [];
    if (isMerge && repo && num) {
      const btn = el('button', { type: 'button', class: 'btn primary small', text: '✓ Approve · Merge' });
      btn.addEventListener('click', async () => {
        const h = host();
        if (h && h.prsReady && h.prsReady() && h.prAction) { h.prAction({ repo, number: num }, 'merge', btn); return; }
        await approveTap(x, 'approve', '', btn); // passkey merge not ready here: record the tap (queued merge) instead
      });
      row.push(btn);
    } else {
      const options = arr(a.options).map((o) => (typeof o === 'string' ? { key: o, label: o } : { key: str(o && (o.key || o.label)), label: str(o && (o.label || o.key)) })).filter((o) => o.label);
      if (options.length) for (const o of options) row.push(el('button', { type: 'button', class: 'btn primary small', text: `✓ ${o.label}`, onclick: (e) => approveTap(x, 'approve', o.key, e.currentTarget) }));
      else row.push(el('button', { type: 'button', class: 'btn primary small', text: '✓ Approve', onclick: (e) => approveTap(x, 'approve', '', e.currentTarget) }));
    }
    row.push(el('button', { type: 'button', class: 'btn small', text: '✕ Deny', onclick: (e) => approveTap(x, 'deny', '', e.currentTarget) }));
    kids.push(el('div', { class: 'hub-row hub-approval-row' }, row));
    if (tap) kids.push(answerLine(tap));
    return kids;
  }
  function canonCard(x) {
    const kids = [el('span', { class: 'hub-rowtitle' }, inline(x.title))];
    if (x.unblocks) kids.push(el('p', { class: 'hub-line' }, inline(x.unblocks)));
    kids.push(...previewKids(x, isApproval(x)));
    kids.push(...approvalKids(x));
    const foot = [];
    if (x.added) foot.push(el('span', { class: 'faint small', text: `since ${x.added}` }));
    // Open is only a secondary link now, and only where a real destination exists.
    if (x.link && safeUrl(x.link)) foot.push(el('a', { class: 'btn small ghost', href: x.link, target: '_blank', rel: 'noopener', text: 'Open ›' }));
    if (foot.length) kids.push(el('div', { class: 'hub-row' }, foot));
    return el('div', { class: 'hub-card' }, kids);
  }
  // ⭐ Start here: the ranked top of the canonical list (state.start_here; ranked by (value × time
  // sensitivity) ÷ his effort, the inputs carried in state and drawn on the card). An entry can
  // group several items that are one sitting in his life; its own title leads and the members are
  // named under it. Ranked items show once, here; the effort groups below hold the rest, so the
  // wall of needs becomes a ranked few and four folds (Dec 16, 2026).
  function startHereCards() {
    const start = arr(hub.startHere).filter((x) => x && arr(x.ids).length && x.ids.every((id) => hub.needs.some((n) => n.id === id))).sort((a, b) => a.rank - b.rank).slice(0, 3);
    if (!start.length) return { cards: [], ids: new Set() };
    const byId = new Map(hub.needs.map((n) => [n.id, n]));
    const one = (x) => {
      const members = x.ids.map((id) => byId.get(id));
      const first = members[0];
      const kids = [el('span', { class: 'hub-rowtitle' }, el('b', { text: `#${x.rank} ` }), inline(x.title || first.title))];
      if (members.length > 1) kids.push(el('p', { class: 'hub-line', text: members.map((m) => m.title).join(' · ') }));
      else if (first.unblocks) kids.push(el('p', { class: 'hub-line' }, inline(first.unblocks)));
      // The duplicate-description fix: `why` is the same words as the item's `unblocks` whenever
      // live.js built both from one Decisions rule, so the second copy is dropped. A `why` that
      // says something different still shows.
      if (x.why && !(members.length === 1 && sameWords(x.why, first.unblocks))) kids.push(el('p', { class: 'hub-line' }, inline(x.why)));
      const inputs = [x.value, x.sensitivity, x.effort].filter(Boolean).join(' · ');
      if (inputs) kids.push(el('p', { class: 'faint small', text: inputs }));
      // Preview and Approve/Deny come from the member item that carries them (a grouped entry
      // approves the approval-class member; the preview shown is the first member that has one).
      const act = members.find((m) => isApproval(m)) || null;
      const pv = members.find((m) => m.preview || m.preview_link) || null;
      if (pv) kids.push(...previewKids(pv, !!act));
      if (act) kids.push(...approvalKids(act));
      const foot = [];
      if (first.added) foot.push(el('span', { class: 'faint small', text: `since ${first.added}` }));
      if (first.link && safeUrl(first.link)) foot.push(el('a', { class: 'btn small ghost', href: first.link, target: '_blank', rel: 'noopener', text: 'Open ›' }));
      if (foot.length) kids.push(el('div', { class: 'hub-row' }, foot));
      return el('div', { class: 'hub-card' }, kids);
    };
    return { cards: [el('h3', { class: 'hub-need-group', text: '⭐ Start here · ranked by what it unlocks ÷ what it asks of you' }), el('div', { class: 'hub-cards' }, start.map(one))], ids: new Set(start.flatMap((x) => x.ids)) };
  }
  function canonNeeds() {
    const kids = [];
    const start = startHereCards();
    kids.push(...start.cards);

    for (const [g, label] of NEED_GROUPS) {
      const list = hub.needs.filter((x) => x.group === g && !start.ids.has(x.id));
      if (!list.length) continue;
      kids.push(fold(`need-${g}`, [el('span', { class: 'hub-h', text: `${label} · ${list.length}` }), el('span', { class: 'faint', text: 'one tap away' })], el('div', { class: 'hub-cards' }, list.map(canonCard))));
    }
    return kids.length ? kids : el('p', { class: 'faint hub-now-empty', text: 'Nothing here. 🌿' });
  }

  function build() {
    const box = el('div', { class: 'hub-in' });
    if (!hub) { box.append(skeleton()); return box; }
    const canonical = Array.isArray(hub.needs) ? hub.needs : null; // null = the state file could not be read
    const { all, money: moneyTodo, quiet } = sorted();
    let front = null;
    try { front = window.MuseSocial && window.MuseSocial.front ? window.MuseSocial.front() : null; } catch { front = null; }
    const now = nowItems();
    const working = now.count;
    // Never "0 working for you" over a system that ran within the hour (Dec 16, 2026): when nothing
    // is live this minute, the headline carries the last hour's finishes, or the last run's time.
    const workingText = working > 0 ? `${working} working for you`
      : now.act && now.act.runs_last_hour > 0 ? `working for you · ${now.act.runs_last_hour} finished in the last hour`
        : now.act && now.act.last_run_at ? `last run ${ago(now.act.last_run_at)}`
          : 'no current claim reported';
    // The headline is the canonical count, the same count, or no number (One needs-Jason list rule).
    const totalNeeds = canonical ? canonical.length : all.length + (front ? front.needsCount + (front.replyN ? 1 : 0) : 0);
    const headline = canonical
      ? (totalNeeds ? `${totalNeeds === 1 ? 'One thing needs' : `${totalNeeds} things need`} you` : 'Nothing needs you')
      : 'Things need you · count not checked';
    box.append(el('div', { class: 'hub-calm', style: 'view-transition-name: hub-calm' },
      el('span', { class: 'hub-calm-icon', 'aria-hidden': 'true', text: canonical && !totalNeeds ? '🌿' : '👋' }),
      el('p', {}, el('b', { text: headline }), ` · ${workingText}`),
      el('span', { class: 'faint small', text: hub.at ? ago(hub.at) : '' })));
    // The count line (Dec 16, 2026 calm pass): how many need him, how many are new since yesterday, and how
    // many sit folded below, all counted from the same lists this page draws, so the calm is a number he can
    // check rather than a promise. Folded never means gone: one tap opens any of it.
    const yday = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const newCount = canonical ? canonical.filter((x) => str(x.added) >= yday).length : all.filter((a) => a.ask && ms(a.x.updated) > Date.now() - 864e5).length;
    const startIds = canonical ? new Set(arr(hub.startHere).flatMap((x) => arr(x && x.ids)).filter((id) => canonical.some((n) => n.id === id))) : new Set();
    const foldedCount = (canonical ? canonical.length - startIds.size : quiet.length) + (front && front.landed ? front.landed.length : 0);
    box.append(el('p', { class: 'hub-countline', text: `${canonical && !totalNeeds ? 'Nothing needs you' : `${totalNeeds} need you`} · ${newCount} new since yesterday · ${foldedCount} folded below, one tap away` }));
    // ⭐ Needs you: every open ask in one place, grouped by the effort it takes. Nothing is capped or tucked away.
    const isShip = (a) => !a.ask && !a.pr;
    const quick = all.filter((a) => isShip(a) || (a.ask && minutesOf(a.x) > 0 && minutesOf(a.x) <= 5));
    const calls = all.filter((a) => !quick.includes(a) && a.card === questionCard);
    const sitting = all.filter((a) => !quick.includes(a) && !calls.includes(a));
    const groups = [['⚡ Quick taps', quick], ['🗳️ Your call', calls], ['🪑 One sitting', sitting]].filter(([, l]) => l.length);
    const needsKids = canonical ? canonNeeds() : [];
    if (!canonical) for (const [label, list] of groups) needsKids.push(fold('fallback-'+label, [el('span',{text:label+' · '+list.length})],el('div',{class:'hub-cards'},list.map(a=>a.card(a.x)))));
    // Posts waiting on Jason are canonical items too (the lane mirrors post OKs into needs_jason and
    // drops them when they queue), so with the canonical list these lines are doors to the Social tab
    // and carry no count of their own; without it they keep the Social count, as before.
    if (front && front.needsLines.length) needsKids.push(el('h3', { class: 'hub-need-group', text: canonical ? '📣 Posts' : `📣 Posts · ${front.needsCount}` }),
      el('div', { class: 'hub-cards' }, front.needsLines.slice(0, 6).map((l) => el('button', { type: 'button', class: 'hub-card hub-doorcard', onclick: () => goTab('social') },
        el('span', { class: 'hub-rowtitle', text: l.label }), el('span', { class: 'hub-rowsub', text: l.sub })))));
    if (front && front.replyN) needsKids.push(el('button', { type: 'button', class: 'btn small hub-door', text: `💬 ${front.replyN} ${front.replyN === 1 ? 'comment' : 'comments'} to answer · in the Social tab ›`, onclick: () => goTab('social') }));
    if (!canonical && quiet.length) needsKids.push(fold('quiet', [el('span', { class: 'hub-h', text: `💤 Gone quiet · ${quiet.length}` }), el('span', { class: 'faint', text: 'their date went by' })], el('div', { class: 'hub-cards rows' }, quiet.map((a) => a.card(a.x, true)))));
    box.append(sec('⭐', 'Needs you', 'everything, grouped by effort', needsKids.length ? needsKids : el('p', { class: 'faint hub-now-empty', text: 'Nothing here. 🌿' })));
    const lines = (items) => el('ul', { class: 'front-lines' }, items.map((l) => el('li', {}, el('b', { text: l.label }), el('span', { text: l.sub }))));
    if (front && front.upcoming.length) box.append(sec('📅', 'Coming up', 'posts, next first', el('div', { class: 'hub-panel' }, lines(front.upcoming))));
    if (front && front.landed.length) box.append(fold('landed', [el('span', { class: 'hub-h', text: '✅ Landed lately' }), el('span', { class: 'faint', text: `${front.landed.length} in the last 7 days` })], el('div', { class: 'hub-panel' }, lines(front.landed))));
    if (front && front.broken.length) box.append(sec('⚠️', 'Broken', 'in plain words', el('div', { class: 'hub-panel' }, lines(front.broken))));
    box.append(el('section', { class: 'hub-sec', 'aria-label': 'Working now' }, workingNow()));
    const m = money(moneyTodo); if (m) box.append(m);
    box.append(projects());
    const jb = jobsPanel(); if (jb) box.append(jb);
    const d = doneSec(); if (d) box.append(d);
    box.append(notes());
    box.append(el('p', { class: 'foot', text: 'One front door: what needs you is at the top, grouped by effort, and every count on this page is counted from the list under it. Taps go to Muse OS through your vault; Merge happens right here with your passkey.' }));
    return box;
  }

  // Draws the Hub. Only when something changed; a change morphs (View Transitions), never a jump.
  function paint(force = false, still = false) {
    const view = $('#view-hub'); if (!view) return;
    let frontSig = '';
    try { frontSig = window.MuseSocial && window.MuseSocial.front ? JSON.stringify(window.MuseSocial.front()) : ''; } catch { frontSig = ''; }
    const sig = JSON.stringify([hub, frontSig, host() && host().liveBuilds ? host().liveBuilds() : [], replies.filter((r) => str(r.item).startsWith('hub:')).map((r) => [r.id, r.state, r.note]), [...sentHere.keys()]]);
    if (!force && sig === painted && view.firstElementChild) return;
    const typing = (view.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA' && document.activeElement.value.trim()) || view.querySelector('.hub-att.on');
    if (typing && !force) return; // never pull a half-written note (or a picture waiting to go) out from under him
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
  window.MuseUI = { el, str, arr, safeUrl, inline, md, ago, fold, vt, skeleton, pictureField };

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


