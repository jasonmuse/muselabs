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

  // ---------- honest freshness (Dec 20, 2026: Hub live pull, Phase 2) ----------
  // One helper for every place the page says how fresh its data is, judged by the DATA's own stamp (its generated_at /
  // updated / at), never by when this page last asked. Bands: live under 5 min, aging 5 to 30 min, stale over 30 min,
  // unknown when there is no readable stamp (treated as stale, never LIVE). N is floored; 0 reads "under a minute".
  // freshness:start
  function freshness(iso, now = Date.now()) {
    const t = ms(iso);
    if (!t) return { ageMin: null, band: 'unknown', label: 'freshness unknown' };
    const ageMin = Math.max(0, Math.floor((now - t) / 60e3));
    const old = ageMin < 1 ? 'data under a minute old' : `data ${ageMin} min old`;
    if (ageMin < 5) return { ageMin, band: 'live', label: `LIVE, ${old}` };
    if (ageMin <= 30) return { ageMin, band: 'aging', label: old };
    return { ageMin, band: 'stale', label: `STALE, ${old}` };
  }
  // freshness:end
  const isStale = (f) => f.band === 'stale' || f.band === 'unknown';
  // The small label every surface prints (the band is its class, so the colour is the same everywhere).
  const freshTag = (iso, now) => { const f = freshness(iso, now); return el('span', { class: `fresh-tag ${f.band}`, 'data-at': str(iso), text: f.label }); };
  // The visible banner a surface shows over data that is stale or has no stamp: plain words, never a silent render.
  const staleNote = (iso, what, now) => { const f = freshness(iso, now); return isStale(f) ? el('p', { class: 'fresh-banner', role: 'alert', text: f.band === 'unknown' ? `${what} has no update time, so it may be old.` : `${what} is ${f.ageMin} minutes old, so some of it may have moved.` }) : null; };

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
  // The tap itself: POST send. Returns the reply (or null, with the toast saying why). It does not redraw: the caller does.
  async function post(item, about, text, okText, pictures = []) {
    const h = host(); if (!h) return null;
    const r = await h.api('send', { method: 'POST', body: { item, about: about.slice(0, 400), text, ...(pictures.length ? { pictures } : {}) } });
    if (r.status === 200 && r.data && r.data.reply) {
      sentHere.set(item, { ...r.data.reply, item, text });
      h.remember(r.data.reply);
      toast(r.data.pinged ? okText : `Saved. Muse OS sees it at the next check (${h.nextCheck()}).`);
      return r.data.reply;
    }
    const msg = h.sendError(r); if (msg) toast(msg);
    return null;
  }
  async function send(item, about, text, btn, okText, pictures = []) {
    const h = host(); if (!h) return null;
    if (btn) { btn.disabled = true; btn.dataset.was = btn.textContent; btn.textContent = pictures.length ? `Sending ${pictures.length > 1 ? `${pictures.length} pictures` : 'the picture'}…` : 'Sending…'; }
    const reply = await post(item, about, text, okText, pictures);
    if (reply) { paint(true); return reply; }
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = btn.dataset.was || 'Try again'; }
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
  const linkOr = (url, text) => (safeUrl(url) ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: str(text) }) : el('span', { text: str(text) }));
  const vt = (id) => { let h = 5381; for (const ch of str(id)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0; return h.toString(36); };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const sec = (emoji, title, side, ...kids) => el('section', { class: 'hub-sec', 'aria-label': title },
    el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2' }, el('span', { class: 'hub-h2-e', 'aria-hidden': 'true', text: emoji }), title), side ? el('span', { class: 'faint small', text: side }) : null),
    kids);
  const goTab = (tab) => { if (window.MuseNav) window.MuseNav.go(tab); };

  // A date that went by more than 2 days ago, or an ask nobody touched in 3 weeks, has gone quiet: it waits in Later, never at the top.
  const QUIET_DUE_MS = 2 * 864e5; const QUIET_IDLE_MS = 21 * 864e5;
  const dueMs = (d) => Date.parse(`${str(d).slice(0, 10)}T23:59:00`) || 0;
  const quietOne = (x) => x.blocking !== true && (x.due ? Date.now() - dueMs(x.due) > QUIET_DUE_MS : (ms(x.updated) > 0 && Date.now() - ms(x.updated) > QUIET_IDLE_MS));

  // ---------- ⭐ Today: Working now ----------
  // Sessions say they started and finished themselves (working.json, one script call each, no tokens); jobs are the
  // files Muse Runner holds in Jobs/running; builds come live from GitHub with the PR list. A finished session
  // stays a few minutes with a ✓, then fades out. Three rows show; more fold under "and N more".
  // The standing machinery (the Onyx lanes, the queue keeper, the runners) never writes working.json and only
  // passes through Jobs/running, so Conductor state's own record rides along in hub.activity: jobs it counts
  // as running, and what it finished in the last hour. Without it this section read empty all day (Dec 16, 2026).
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
    const act = (hub && hub.activity) || null;
    const jobTitles = new Set(jobs.map((j) => str(j.title)));
    const stateJobs = act ? arr(act.running_now).filter((r) => r.title && !jobTitles.has(str(r.title))).map((r) => ({ id: `state-${r.title}`, title: r.title, machine: r.machine, started: '' })) : [];
    const allJobs = [...jobs, ...stateJobs];
    const recent = act ? arr(act.recent).filter((r) => r.title && !jobTitles.has(str(r.title))) : [];
    return { sessions, jobs: allJobs, builds, recent, act, count: sessions.filter((x) => x.state !== 'done').length + allJobs.length + builds.length };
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
  const MACHINE = { bot: ['🤖', 'Tampa PC (bot)'], mac: ['🖥️', 'Mac'], 'muse-pro': ['💻', 'muse-pro'], 'onyx-vm': ['🖥️', 'Onyx VM'], any: ['✨', 'Whichever is free'] };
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
    const order = [...new Set(['bot', 'mac', 'muse-pro', ...running.map(machineOf), ...waiting.map(machineOf), 'any'])];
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
    // This fold is the agents' last report (about every 20 minutes). The Queue view reads the job folders themselves, live.
    parts.push(el('button', { type: 'button', class: 'btn small hub-door', text: 'Open the live queue ›', onclick: () => goTab('queue') }));
    return fold('jobs', [el('span', { class: 'hub-h big' }, el('span', { class: 'hub-h2-e', 'aria-hidden': 'true', text: '🖥️' }), 'Jobs'), el('span', { class: 'faint', text: bits.join(' · ') })], parts);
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

  // ======================================================================================================
  // The look Moo picked (Dec 20, 2026), from his own words: "stacked but can unstack yk to see em all one at a time".
  //   Stack          the asks that need him, stacked: each one shows the thing itself and its real buttons.
  //   One at a time  the same asks as a deck: the top one big, the next two peeking behind, swipe or tap for the next.
  // Both keep Working now, Done today and Later. DEFAULT_LOOK is the one word that decides what a first visit shows
  // (his last choice is remembered on his device after that). Everything moves liquid: 200-450 ms, eased, nothing pops,
  // and with Reduce Motion every change is instant.
  // What the page draws (Dec 20, 2026 overhaul, muse-os Notes/Muse OS/Muse Hub overhaul 2026-12-20.md):
  //   - the asks come from BOTH places, de-duplicated by id: the Conductor list (hub.needs) and hub.json's own steps and
  //     questions (the Roblox question lived only in hub.json and never showed), minus anything already answered;
  //   - Needs you holds at most 3: a ready 🚀 Ship, then blocking, then due within ~48 h, then a PR that needs him, then the
  //     Conductor's own top picks (start here). Anything else waits in Later, and an ask nobody touched for 48 h asks
  //     "Still need this?" there, so nothing stale ever sits at the top;
  //   - the header count is the length of the list under it; the top says when it was checked, and its dot breathes
  //     (aqua, amber past 5 min, grey "not checked lately" past 30);
  //   - every button that worked before still works the same way: POST send (hub:* taps), POST hub/approve, the passkey merge.
  // ======================================================================================================
  const DEFAULT_LOOK = 'stack'; // 'stack' or 'one'. Flip this one word to change what a first visit shows.
  const LOOK_KEY = 'musehub.look';
  const lookNow = () => { const v = store.get(LOOK_KEY); return v === 'stack' || v === 'one' ? v : DEFAULT_LOOK; };
  const SLOTS = 3;
  const SOON_MS = 48 * 3600e3;
  const KEPT_MS = 48 * 3600e3; // how long a 👍 Still needed holds: the vault asks again after the same 48 hours
  const PENGUIN = '/feed/penguin-16.png'; // the feed's own sprite (the Muse Penguin is one design: never redrawn)
  const KIND_EMOJI = { q: '🙋', step: '✅', need: '⭐', pr: '🔀', ship: '🚀' };
  const FIRST_EMOJI = /^((?:\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*)\s*)/u;
  const MIN_TAIL = /\s*·\s*~(\d+)\s*min\s*$/i;
  const WHERE_SHORT = { phone: 'phone', anywhere: '', 'muse-pro': 'muse-pro', mac: 'Mac' };
  const vtn = (name) => `view-transition-name: hx-${name}`;
  // Like el()'s children: a null or false is nothing (the browser's own append() would print the word "null").
  const put = (node, ...kids) => { for (const k of kids.flat(Infinity)) if (k != null && k !== false) node.append(k); return node; };
  const day10 = (v) => str(v).slice(0, 10);
  const dayText = (d) => { const t = Date.parse(`${day10(d)}T12:00:00`); return t ? new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '') : ''; };
  const weekdayOf = (d) => { const t = Date.parse(`${day10(d)}T12:00:00`); return t ? new Date(t).toLocaleDateString(undefined, { weekday: 'short' }) : ''; };
  const isToday = (v) => { const t = ms(v); return !!t && new Date(t).toLocaleDateString('en-CA') === new Date().toLocaleDateString('en-CA'); };
  const hm = (v) => { const t = ms(v); return t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '') : ''; };
  const repoOf = (p) => str(p.repo).split('/').pop() || str(p.id).split('~')[0];

  const titleById = new Map(); // id → its words, kept while the page is up so a row he answered still has a name
  const away = new Map(); // asks he answered on this page: key → { id, at, title, text } (hidden at once; the vault confirms later)
  const pending = new Set(); // asks whose tap is on its way
  let deckId = ''; // the ask on top in One at a time
  const skipped = []; // ids he sent to the back with Skip, oldest first (this page only: a refresh starts over in priority order)
  let dockOpen = ''; // 'work' | 'done' | '' (which small tile is opened out in One at a time)
  let busy = 0; let deferred = false; // while a morph runs, a data repaint waits its turn

  // What he already did about an ask. A ✓, 🙋 or ✕ answers it; a 👍 says "still needed" for the 48 hours it starts over, and
  // then the ask may ask again. A tap from before the ask was (re)opened doesn't count, so a card he dropped by a slip comes
  // back when Muse OS puts it back (hub.py reopen). A Conductor card has only the day it was added, unless it was put back.
  const tapOf = (a) => { let best = null; for (const it of a.items) { const t = tapFor(it); if (t && (!best || ms(t.at) > ms(best.at))) best = t; } return best; };
  function verdict(a) {
    const since = ms(a.raw.asked) || (a.raw.added ? ms(`${day10(a.raw.added)}T00:00:00`) : 0);
    const counts = (t) => !!t && !(since && ms(t.at) < since - 60e3);
    if (counts(away.get(a.key))) return 'answered';
    const t = tapOf(a); if (!counts(t)) return '';
    const said = str(t.text).trim();
    if (/^👍/u.test(said)) return Date.now() - ms(t.at) < KEPT_MS ? 'kept' : '';
    return /^[✓✕🙋]/u.test(said) ? 'answered' : '';
  }
  const sayTap = (text) => { const s = str(text).trim(); const q = /^🙋 question: \S+ \((.+)\)$/u.exec(s); return q ? `you picked ${q[1]}` : /^✕ Drop/u.test(s) ? 'dropped' : /^✕/u.test(s) ? 'you said no' : 'you said OK'; };

  function ask(kind, x, o = {}) {
    const id = str(o.id || x.id);
    const base = (kind === 'ship' ? `${str(x.repo).split('/').pop()}: ${str(x.status) || 'ready to ship'}` : kind === 'pr' ? str(x.title) || `${repoOf(x)} #${x.n}` : str(x.title)).trim();
    let title = base; let mins = 0; let emoji = '';
    const tail = MIN_TAIL.exec(title); if (tail) { mins = Number(tail[1]); title = title.replace(MIN_TAIL, ''); }
    const lead = FIRST_EMOJI.exec(title); if (lead) { emoji = lead[1].trim(); title = title.slice(lead[0].length); }
    const dueDay = /^\d{4}-\d{2}-\d{2}/.test(str(x.due)) ? day10(x.due) : '';
    return { kind, id, key: `${kind}:${id}`, raw: x, canon: o.canon || null, item: o.item, items: o.items || [o.item], title: title.trim() || base || 'Something needs you', emoji, mins: minutesOf(x) || mins,
      where: kind === 'step' ? whereOf(x) : '', dueDay, dueAt: dueDay ? dueMs(dueDay) : 0, blocking: x.blocking === true, start: o.start || 0, aging: o.aging || 'ok', quiet: false, group: str(x.group), at: ms(x.updated) || ms(x.added) || 0 };
  }
  // Both places, one list. hub.json's version of an ask wins (it has the real option buttons) and borrows the Conductor's
  // picture and link when the same id is on both.
  function collect() {
    const A = hub.asks || {};
    const checking = new Set(arr(A.checking)); const laterIds = new Set(arr(A.later)); const oldNeed = new Set(arr(A.canonical_old));
    const start = new Map();
    for (const s of arr(hub.startHere)) for (const id of arr(s && s.ids)) start.set(id, Math.min(start.get(id) || 9, Number(s.rank) || 9));
    const mergeKeys = new Set(arr(hub.needs).map((n) => { const ap = n && n.approval; return ap && ap.kind === 'merge' && ap.repo && ap.pr ? `${ap.repo}#${ap.pr}` : ''; }).filter(Boolean));
    const byId = new Map(); const list = [];
    const put = (a) => {
      titleById.set(a.id, a.title);
      const hit = byId.get(a.id);
      if (hit) { if (!hit.canon && a.canon) { hit.canon = a.canon; hit.start = hit.start || a.start; } return; }
      byId.set(a.id, a); list.push(a);
    };
    const aged = (x) => (x.aging === 'later' || laterIds.has(str(x.id)) ? 'later' : x.aging === 'check' || checking.has(str(x.id)) ? 'check' : 'ok');
    for (const x of arr(hub.ship)) if (x && x.ready) { const n = str(x.repo).split('/').pop(); put(ask('ship', x, { id: `ship~${n}`, item: `hub:ship:${n}` })); }
    for (const x of arr(hub.questions)) if (x && x.id) put(ask('q', x, { item: `hub:q:${x.id}`, aging: aged(x) }));
    for (const x of arr(hub.steps)) if (x && x.id) put(ask('step', x, { item: `hub:step:${x.id}`, aging: aged(x) }));
    for (const p of arr(hub.prs)) if (p && p.needsYou && !mergeKeys.has(`${repoOf(p)}#${p.n}`)) put(ask('pr', p, { id: `pr~${repoOf(p)}~${p.n}`, item: `hub:pr:${repoOf(p)}~${p.n}` }));
    for (const x of arr(hub.needs)) if (x && x.id) put(ask('need', x, { item: `hub:need:${x.id}`, items: [`hub:need:${x.id}`, `hub:approve:${x.id}`], canon: x, start: start.get(x.id) || 0, aging: oldNeed.has(x.id) ? 'check' : 'ok' }));
    for (const a of list) if ((a.kind === 'q' || a.kind === 'step') && quietOne(a.raw)) a.quiet = true; // a date that went by long ago: Later, not the top
    return list;
  }

  // When the data was last checked: the dot breathes aqua, goes amber past 5 minutes, grey ("not checked lately") past 30.
  function checkedInfo() {
    // The Conductor state's own generated_at, the data the Hub draws. hub.json's as_of / at say when the page's copy was
    // made, not how old the state is, so they never stand in for it: with no generated_at the label says "freshness unknown".
    const t = ms(hub.activity && hub.activity.generated_at);
    const f = freshness(t ? new Date(t).toISOString() : '');
    const band = f.band === 'live' ? 'ok' : f.band === 'aging' ? 'warn' : 'old';
    return { t, band, fresh: f.band, text: f.label, clock: t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '' };
  }

  // Working now: what is live (his chats, the runners' jobs, builds), then the next jobs in line.
  function workRows(now) {
    const rows = [];
    const pct = (x) => { const n = Number(x.progress); if (Number.isFinite(n) && n > 0) return Math.min(100, n <= 1 ? n * 100 : n); return x.step && x.steps ? Math.min(100, (Number(x.step) / Number(x.steps)) * 100) : 0; };
    for (const x of now.sessions) if (x.state !== 'done') rows.push({ key: `s${str(x.id)}`, title: str(x.title) || 'A Muse OS chat', chip: 'Claude', sub: [str(x.machine) || str(x.task), x.started ? `${long(x.started)} in` : ''].filter(Boolean).join(' · '), right: x.step && x.steps ? `step ${x.step} of ${x.steps}` : '', pct: pct(x), url: x.url, live: true });
    for (const j of now.jobs) rows.push({ key: `j${str(j.id)}`, title: str(j.title), chip: 'Runner', sub: [str(j.machine) || 'your computer', j.started ? `started ${hm(j.started)}` : 'running'].join(' · '), right: j.eta ? str(j.eta) : j.step && j.steps ? `step ${j.step} of ${j.steps}` : '', pct: pct(j), url: j.url, live: true });
    for (const b of now.builds) rows.push({ key: `b${str(b.url)}`, title: `${str(b.repo)}: ${str(b.title)}`, chip: 'Build', sub: [str(b.what), b.started ? `for ${long(b.started)}` : 'building'].filter(Boolean).join(' · '), right: '', pct: 0, url: b.url, live: true });
    const act = now.act;
    if (act && rows.length < 3) for (const [m, q] of Object.entries(act.queues || {})) for (const t of arr(q.waiting_titles)) if (rows.length < 3) rows.push({ key: `q${m}${t}`, title: str(t), chip: 'Runner', sub: `${(MACHINE[m] || ['', m])[1]} · next in line`, right: 'queued', pct: 0, url: '', live: false });
    return rows;
  }
  // Done today: what he answered here, what the vault closed today, and the Done tab's cards, newest first.
  function doneRows() {
    const A = hub.asks || {}; const rows = new Map();
    const put = (id, title, why, at, sent) => { if (!title || !isToday(at)) return; const prev = rows.get(id); if (!prev || ms(at) > ms(prev.at)) rows.set(id, { id, title, why, at, sent }); };
    for (const c of arr(A.closed)) put(str(c.id), str(c.title) || titleById.get(str(c.id)) || '', str(c.why), c.at, false);
    for (const [, w] of away) put(w.id, w.title, sayTap(w.text), w.at, true);
    const taps = [...replies, ...sentHere.values()];
    for (const r of taps) {
      const m = /^hub:(?:step|q|need|approve):(.+)$/.exec(str(r.item)); if (!m || !/^[✓✕🙋]/u.test(str(r.text).trim())) continue;
      const id = m[1]; if (rows.has(id) && !rows.get(id).sent) continue;
      put(id, titleById.get(id) || str(r.about).replace(/^Muse Hub \w+: /, ''), sayTap(r.text), r.at, r.state !== 'done');
    }
    for (const c of arr(hub.doneCards)) put(`card~${str(c.id)}`, str(c.title), '', c.at, false);
    return [...rows.values()].sort((a, b) => ms(b.at) - ms(a.at));
  }

  // Everything the top of the page draws, worked out once per draw.
  function model() {
    const canonical = Array.isArray(hub.needs) ? hub.needs : null; // null = the Conductor list could not be read
    const live = collect().filter((a) => verdict(a) !== 'answered');
    const rank = (a) => (a.kind === 'ship' ? 0 : a.blocking ? 1 : a.dueAt && a.dueAt - Date.now() < SOON_MS ? 2 : a.kind === 'pr' ? 3 : a.start ? 4 : 9);
    const fresh = (a) => !a.quiet && (a.aging === 'ok' || verdict(a) === 'kept');
    const order = (a, b) => rank(a) - rank(b) || (rank(a) === 4 ? a.start - b.start : rank(a) === 3 ? b.at - a.at : (a.dueAt || 9e15) - (b.dueAt || 9e15) || b.at - a.at);
    // With no Conductor list at all (the state file could not be read) the hub.json pool is all there is, so its top asks show, unverified.
    // One priority order feeds both looks. Skip (his own tap) is the only thing that moves a card after it: skipped asks go to the back, the rest keep their order.
    const top = live.filter((a) => fresh(a) && (rank(a) < 9 || !canonical)).sort(order).slice(0, SLOTS);
    const today = [...top.filter((a) => !skipped.includes(a.id)), ...skipped.map((id) => top.find((a) => a.id === id)).filter(Boolean)];
    const groups = ['taps', 'decisions', 'sitting', 'judging'];
    const gi = (a) => { const i = groups.indexOf(a.group); return i < 0 ? 9 : i; };
    const lr = (a) => (a.aging === 'check' && verdict(a) !== 'kept' ? 0 : a.dueAt ? 1 : 2);
    const later = live.filter((a) => !today.includes(a)).sort((a, b) => lr(a) - lr(b) || (a.dueAt || 9e15) - (b.dueAt || 9e15) || gi(a) - gi(b) || b.at - a.at);
    const nextDue = later.map((a) => a.dueDay).filter((d) => d && d >= new Date().toLocaleDateString('en-CA')).sort()[0] || '';
    const when = str(hub.asks && hub.asks.canonical_at) || str(hub.activity && hub.activity.generated_at);
    const stale = ms(when) && Date.now() - ms(when) > 30 * 60e3 ? `The Conductor list is ${long(when)} old, so some of this may have moved.` : '';
    colorAsks(today);
    let at = today.findIndex((a) => a.id === deckId);
    if (at < 0) { at = 0; deckId = today[0] ? today[0].id : ''; }
    return { canonical, today, later, nextDue, checked: checkedInfo(), stale, deckAt: at, now: nowItems(), done: doneRows() };
  }
  // The count is the length of the list under it. With no Conductor list at all, no number is invented.
  const headline = (m) => (m.canonical ? (m.today.length ? (m.today.length === 1 ? '1 needs you' : `${m.today.length} need you`) : 'Nothing needs you') : 'Things need you');
  // The number is its own piece so it can roll down by one when an ask is answered, and the words stay still.
  const headNodes = (m) => { const t = headline(m); const d = /^(\d+)( .*)$/.exec(t); return d ? [el('span', { class: 'hx-num', style: vtn('num'), text: d[1] }), d[2]] : [t]; };

  // ---------- one ask: the thing itself, then its real buttons ----------
  // Each ask on top keeps its colour (the bar on its left edge) for as long as it is there, and the asks showing never share one:
  // when one is answered its colour frees up for the next ask to come up, so nothing changes colour while it moves.
  const ACCENTS = ['', 'amber', 'aqua']; // '' is violet
  const slotColor = new Map();
  function colorAsks(today) {
    const keep = new Set(today.map((a) => a.id));
    for (const id of [...slotColor.keys()]) if (!keep.has(id)) slotColor.delete(id);
    const used = new Set(slotColor.values());
    for (const a of today) { if (slotColor.has(a.id)) continue; const free = ACCENTS.find((c) => !used.has(c)); const c = free === undefined ? ACCENTS[slotColor.size % 3] : free; slotColor.set(a.id, c); used.add(c); }
  }
  const accentOf = (a) => slotColor.get(a.id) || '';
  const vaultLink = (u) => /^https:\/\/github\.com\/jasonmuse\/muse-os\/(blob|tree)\//.test(str(u));
  const OWN_MEDIA = /^(done|pictures)\/[A-Za-z0-9._-]{1,120}\.(jpe?g|png|webp|gif|mp4)$/;
  const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;
  // A picture or a clip with the ask. His own (done/ or pictures/) come through the feed's picture route; an outside https one
  // is drawn only if the page's rules let it load, and a clip from outside opens as a link (this page plays only its own).
  function mediaOf(a) {
    const x = a.raw; const c = a.canon || {};
    const src = (v) => { const s = str(v).trim(); return OWN_MEDIA.test(s) ? { url: `/feed/api/picture?path=${encodeURIComponent(s)}`, own: true, video: /\.mp4$/i.test(s) } : safeUrl(s) ? { url: s, own: false, video: VIDEO_EXT.test(s) } : null; };
    const vid = [x.clip, x.video, x.preview, x.image, c.preview].map(src).find((m) => m && m.video) || null;
    const img = [x.poster, x.preview, x.image, c.preview].map(src).find((m) => m && !m.video) || null;
    return vid || img ? { vid, img } : null;
  }
  function poster(m) {
    const box = el('div', { class: `hx-poster${m.vid ? ' vid' : ''}` });
    if (m.img) {
      const im = el('img', { class: 'hx-poster-img', src: m.img.url, alt: '', loading: 'lazy', decoding: 'async' });
      im.addEventListener('error', () => { im.remove(); box.classList.add('miss'); }); // blocked or gone: the plain poster stays, never a broken box
      box.append(im);
    }
    if (m.vid) {
      const play = el('button', { type: 'button', class: 'hx-play', 'aria-label': 'Play the clip', text: '▶' });
      play.addEventListener('click', async () => {
        if (!m.vid.own) { window.open(m.vid.url, '_blank', 'noopener'); return; }
        play.disabled = true; box.classList.add('loading');
        try {
          const r = await fetch(m.vid.url, { credentials: 'same-origin' }); if (!r.ok) throw new Error('clip');
          const v = el('video', { class: 'hx-video', playsinline: true, controls: true, 'aria-label': 'The clip', src: URL.createObjectURL(await r.blob()) });
          box.append(v); box.classList.add('playing'); v.play().catch(() => {});
        } catch { play.disabled = false; box.classList.remove('loading'); toast('That clip couldn’t load. Try Open ↗.'); }
      });
      box.append(play);
    }
    return box;
  }
  // Answers shown as lines (A, B, C) when the sentences are too long for a button.
  const optsOf = (a) => {
    const raw = a.kind === 'q' ? arr(a.raw.options) : a.canon && a.canon.approval ? arr(a.canon.approval.options) : [];
    return raw.map((o) => (typeof o === 'string' ? { key: o, label: o } : { key: str(o && (o.key || o.label)), label: str(o && (o.label || o.key)), star: !!(o && o.star) })).filter((o) => o.label);
  };
  const longOpts = (opts) => opts.length > 1 && opts.some((o) => o.label.length > 30) && opts.every((o) => o.key.length <= 4);
  function chipsOf(a, accent) {
    const out = [];
    const days = a.dueDay ? Math.round((Date.parse(`${a.dueDay}T12:00:00`) - Date.parse(`${new Date().toLocaleDateString('en-CA')}T12:00:00`)) / 864e5) : null;
    if (a.dueDay) out.push(el('span', { class: `hx-chip ${accent || 'violet'}`, text: days < 0 ? `Was due ${dayText(a.dueDay)}` : days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due ${dayText(a.dueDay)}` }));
    else if (a.blocking) out.push(el('span', { class: 'hx-chip amber', text: 'Blocking' }));
    const short = a.where ? WHERE_SHORT[a.where] : '';
    if (a.mins || short) out.push(el('span', { class: 'hx-chip', text: [a.mins ? `${a.mins} min` : '', short].filter(Boolean).join(' · ') }));
    return out;
  }
  function linkChips(a) {
    const x = a.raw; const c = a.canon || {}; const seen = new Set(); const out = [];
    const add = (u, label) => { const s = safeUrl(u); if (!s || seen.has(s)) return; seen.add(s); out.push(el('a', { class: 'hx-chip aqua', href: s, target: '_blank', rel: 'noopener noreferrer', text: label })); };
    add(c.preview_link, '👀 Preview ↗');
    const u = x.url || x.link || c.link;
    add(u, vaultLink(u) ? '📄 Read the plan' : 'Open ↗');
    return out;
  }
  function thingOf(a, hero, meta) {
    const x = a.raw; const c = a.canon || {};
    const lead = a.kind === 'pr' ? str(x.needsYou) : a.kind === 'ship' ? '' : a.kind === 'need' && !x.line ? str(c.unblocks) : str(x.line) || str(c.unblocks);
    const opts = optsOf(a); const lines = longOpts(opts);
    const med = mediaOf(a);
    const kids = [];
    const words = [];
    if (lead) words.push(el('p', { class: 'hx-lead' }, inline(lead)));
    if (a.kind === 'ship' && arr(x.points).length) words.push(el('ul', { class: 'hx-points' }, arr(x.points).map((p) => el('li', {}, inline(str(p))))));
    if (lines) words.push(el('div', { class: 'hx-lines' }, opts.map((o) => el('div', { class: `hx-line${o.star ? ' star' : ''}` }, el('i', { text: o.key }), el('span', {}, o.label, o.star ? el('span', { class: 'hx-chip aqua', text: '⭐ my pick' }) : null)))));
    const ap = c.approval;
    if (ap && ap.kind === 'merge' && ap.repo && ap.pr) words.push(el('p', { class: 'hx-fine hub-approval-payload', text: `Merge ${ap.repo} #${ap.pr} · merging happens right here with your passkey` }));
    const chips = linkChips(a);
    if (a.kind === 'pr') chips.unshift(el('span', { class: 'hx-chip', text: `🔀 ${repoOf(x)} #${x.n}` }));
    if (med && med.vid) { kids.push(el('div', { class: 'hx-vid' }, poster(med), el('div', { class: 'hx-vtext' }, meta ? el('div', { class: 'hx-vmeta' }, meta) : null, words, chips.length ? el('div', { class: 'hx-chips' }, chips) : null))); }
    else {
      if (med) kids.push(poster(med));
      kids.push(words, chips.length ? el('div', { class: 'hx-chips' }, chips) : null);
    }
    const body = kids.flat(Infinity).filter(Boolean);
    return body.length ? el('div', { class: `hx-thing${hero && med && med.vid ? ' stage' : ''}` }, body) : null;
  }
  // The buttons. Each is { text, main, tap | approve, first }; a tap goes the way it always did (POST send, POST hub/approve).
  function specsOf(a) {
    const x = a.raw; const c = a.canon || {}; const ap = c.approval;
    const about = (what) => `Muse Hub ${what}: ${a.title}`.slice(0, 380);
    if (a.kind === 'ship') { const n = str(x.repo).split('/').pop(); return [{ text: '🚀 Ship', main: true, tap: { item: `hub:ship:${n}`, about: `Muse Hub ship: ${str(x.repo)}`, text: `Ship ${str(x.repo)}`, ok: 'Queued. Dispatch ships it and answers here.' } }]; }
    if (a.kind === 'pr') {
      const n = repoOf(x);
      return [{ text: '✅ Merge', main: true, first: (btn) => { const h = host(); if (h && h.prsReady && h.prsReady()) { h.prAction({ repo: n, number: Number(x.n) }, 'merge', btn); return true; } toast('Merge isn’t set up on this site yet. Opening it on GitHub.'); if (safeUrl(x.url)) window.open(x.url, '_blank', 'noopener'); return true; } },
        ...(safeUrl(x.url) ? [{ text: 'Look ↗', href: x.url }] : [])];
    }
    if (a.kind === 'q') {
      const opts = optsOf(a); const lines = longOpts(opts); const star = opts.findIndex((o) => o.star);
      const out = opts.map((o, i) => ({ text: lines ? `${o.star ? '⭐ ' : ''}${o.key}` : `${o.star ? '⭐ ' : ''}${o.label}`, main: star >= 0 ? i === star : i === 0, tap: { item: a.item, about: about('question'), text: `🙋 question: ${o.key} (${o.label})`, ok: `Sent ${lines ? o.key : `“${o.label}”`}. Muse OS acts on it.` } }));
      return out.length ? out : [{ text: '✓ Done', main: true, tap: { item: a.item, about: about('question'), text: '✓ Off my list', ok: 'Off your list. Muse OS takes it from here.' } }];
    }
    if (a.kind === 'step') return [{ text: '✓ Done', main: true, tap: { item: a.item, about: about('step'), text: '✓ Off my list', ok: 'Off your list. Muse OS takes it from here.' } }, ...(safeUrl(x.url) ? [{ text: 'Open ↗', href: x.url }] : [])];
    // the Conductor list
    if (c.class === 'approval' || ap) {
      const merge = ap && ap.kind === 'merge' && ap.repo && ap.pr;
      if (merge) {
        return [{ text: '✓ Approve · Merge', main: true, approve: { action: 'approve', choice: '' }, first: (btn) => { const h = host(); if (h && h.prsReady && h.prsReady() && h.prAction) { h.prAction({ repo: ap.repo, number: ap.pr }, 'merge', btn); return true; } return false; } },
          { text: '✕ Deny', approve: { action: 'deny', choice: '' } }];
      }
      const opts = optsOf(a); const lines = longOpts(opts);
      const out = opts.length ? opts.map((o, i) => ({ text: lines ? `${i === 0 ? '⭐ ' : ''}${o.key}` : `✓ ${o.label}`, main: i === 0, approve: { action: 'approve', choice: o.key } })) : [{ text: '✓ Approve', main: true, approve: { action: 'approve', choice: '' } }];
      return [...out, { text: '✕ Deny', approve: { action: 'deny', choice: '' } }];
    }
    return [{ text: '✓ Done', main: true, tap: { item: a.item, about: about('ask'), text: '✓ Done', ok: 'Marked done. Muse OS takes it from here.' } }, ...(safeUrl(c.link) ? [{ text: 'Open ↗', href: c.link }] : [])];
  }
  // The approval tap, without redrawing the page (the card plays its own motion first).
  async function approvePost(x, action, choice, card) {
    const ap = x && x.approval && typeof x.approval === 'object' ? x.approval : {};
    const isMerge = ap.kind === 'merge' || ap.type === 'merge';
    const repo = isMerge ? str(ap.repo).split('/').pop() : ''; const num = isMerge ? Number(ap.pr ?? ap.number) : 0;
    const payload = { tap: action, id: x.id, ...(isMerge && repo && num ? { repo, pr: num } : {}), ...(choice ? { choice } : {}) };
    const h = host();
    const showPayload = () => { if (card && card.isConnected && !card.querySelector('.hub-approval-shown')) card.append(el('p', { class: 'hx-fine hub-approval-payload hub-approval-shown', text: `That tap did not go through. Payload: ${JSON.stringify(payload)}` })); };
    if (!h || typeof h.api !== 'function') { showPayload(); toast('Approve is not wired on this page yet. The payload is on the card.'); return null; }
    const r = await h.api('hub/approve', { method: 'POST', body: payload });
    if (r.status === 200 && r.data && r.data.reply) {
      sentHere.set(`hub:approve:${x.id}`, { ...r.data.reply, item: `hub:approve:${x.id}`, text: r.data.reply.text || '' });
      if (h.remember) h.remember(r.data.reply);
      toast(action === 'deny' ? 'Denied. Muse OS has it.' : 'Approved. Muse OS has it.');
      return r.data.reply;
    }
    const msg = h.sendError ? h.sendError(r) : null; if (msg) toast(msg);
    showPayload();
    return null;
  }
  // A tap: the buttons turn into a check at once (200 ms), the tap goes out, and when it lands the card folds away, the next
  // ask rises into its place, the header number rolls down and the answer slides into Done today. If the tap fails, the
  // buttons come back and the toast says why.
  async function run(a, spec, acts, card, btn) {
    if (spec.href || pending.has(a.key)) return;
    if (spec.first && spec.first(btn)) return;
    pending.add(a.key);
    const t0 = Date.now();
    acts.classList.add('sent');
    const reply = spec.approve ? await approvePost(a.canon || a.raw, spec.approve.action, spec.approve.choice, card) : await post(spec.tap.item, spec.tap.about, spec.tap.text, spec.tap.ok);
    pending.delete(a.key);
    if (!reply) { if (acts.isConnected) acts.classList.remove('sent'); return; }
    const text = spec.approve ? (spec.approve.action === 'deny' ? '✕ Deny' : '✓ Approve') : spec.tap.text;
    if (!/^👍/u.test(str(text))) away.set(a.key, { id: a.id, at: new Date().toISOString(), title: a.title, text });
    if (!calm()) await new Promise((r) => setTimeout(r, Math.max(0, 480 - (Date.now() - t0)))); // the check stays a beat
    swapTop('answer');
  }
  // How the buttons sit: short ones side by side, long ones stacked; with three, the first (the main one) takes the full width.
  const labelLen = (s) => str(s.text).replace(FIRST_EMOJI, '').replace(/^[✓✕⭐]\s*/u, '').length;
  function actsRow(a, specs, card, cls = '') {
    const n = specs.length; const longest = Math.max(...specs.map(labelLen)); const rest = Math.max(0, ...specs.slice(1).map(labelLen));
    const layout = n === 1 ? 'one' : n === 2 ? (longest <= 13 ? 'two' : 'one') : n === 3 ? (longest <= 8 ? 'three' : rest <= 15 ? 'two' : 'one') : 'two';
    const row = el('div', { class: `hx-acts ${layout} ${cls}` });
    const firstFull = n === 3 && layout === 'two';
    const buttons = specs.map((s, i) => (s.href
      ? el('a', { class: `hx-btn${s.main ? ' main' : ''}`, href: s.href, target: '_blank', rel: 'noopener noreferrer', text: s.text })
      : el('button', { type: 'button', class: `hx-btn${s.main ? ' main' : ''}${firstFull && i === 0 ? ' full' : ''}`, text: s.text, onclick: (e) => run(a, s, row, card, e.currentTarget) })));
    row.append(el('div', { class: 'hx-btns' }, buttons), el('div', { class: 'hx-sent', 'aria-live': 'polite', 'aria-hidden': 'true' }, el('span', { class: 'hx-check', text: '✓' }), el('span', { text: 'Sent. Muse OS has it.' })));
    return row;
  }
  // "Still need this?": an ask nobody touched for 48 h asks before it goes to Later by itself.
  function stillBanner(a) {
    if (a.aging !== 'check' || verdict(a) === 'kept') return null;
    const card = el('div', { class: 'hx-still' });
    const specs = [{ text: 'Yes, still', main: true, tap: { item: a.item, about: `Muse Hub: ${a.title}`.slice(0, 380), text: '👍 Still needed', ok: 'Got it. It stays.' } }, { text: 'Drop it', tap: { item: a.item, about: `Muse Hub: ${a.title}`.slice(0, 380), text: '✕ Drop it', ok: 'Dropped. Muse OS takes it off the list.' } }];
    card.append(el('p', {}, el('b', { text: 'Still need this?' }), el('span', { text: ' Nobody has touched it for a while.' })), actsRow(a, specs, card, 'still'));
    return card;
  }
  // The how-to, the note box and the rest sit under "More ›" (never a wall of text).
  function moreOf(a) {
    const x = a.raw; const c = a.canon || {}; const about = `Muse Hub: ${a.title}`.slice(0, 380);
    const how = arr(x.how);
    const kids = [how.length ? md(how.join('\n'), 'hub-md hub-how') : null, a.kind === 'pr' && x.summary ? md(x.summary, 'hub-md hub-how') : null,
      a.kind === 'ship' || (a.kind === 'q' && x.other === false) ? null : noteBox(a.item, about, a.kind === 'q' ? 'In my own words…' : 'A note on this…'),
      c.added || x.by ? el('p', { class: 'hub-by', text: [c.added ? `since ${c.added}` : '', x.by ? `${str(x.by)}${x.updated ? ` · ${ago(x.updated)}` : ''}` : ''].filter(Boolean).join(' · ') }) : null];
    const label = how.length ? 'Steps' : a.kind === 'pr' ? 'What changed' : 'More';
    return more(a.item, kids, label);
  }
  // He told Muse OS something about it: where it stands, so he knows he's been heard (Sent → Working → Done).
  function heardLine(a) { const t = tapOf(a); return t && !/^👍/u.test(str(t.text)) ? answerLine(t) : null; }

  function tile(a, small) {
    const e = a.emoji || KIND_EMOJI[a.kind];
    return el('div', { class: `hx-tile${small ? ' hx-small' : ''}`, 'aria-hidden': 'true' }, e === '🐧' ? el('img', { src: PENGUIN, alt: '', width: '28', height: '28' }) : e);
  }
  // Skip (Stack only): not now. The ask goes to the back of the list, stays due, and is not answered or dropped.
  function skipBtn(a) {
    return el('button', { type: 'button', class: 'hx-textbtn hx-skip', 'aria-label': `Skip for now, move to the back: ${a.title}`, text: 'Skip ↓ move to back', onclick: () => { const i = skipped.indexOf(a.id); if (i >= 0) skipped.splice(i, 1); skipped.push(a.id); swapTop('flip'); } });
  }
  function askCard(a, hero, skippable) {
    const acc = accentOf(a);
    const card = el('article', { class: `hx-ask${acc ? ` ${acc}` : ''}${hero ? ' hero' : ''}`, style: `${vtn(`a-${vt(a.id)}`)}; view-transition-class: hx-card`, 'data-id': a.id });
    const chips = chipsOf(a, acc || 'violet');
    const due = hero && a.dueDay && chips.length ? chips.shift() : null; // (in the deck the due date sits at the right of the title)
    const acts = actsRow(a, specsOf(a), card);
    const [moreBtn, moreBox] = moreOf(a);
    // "More ›" sits at the right of the chips; a card with no chips keeps it small, under the buttons, so no row stands alone.
    const meta = chips.length ? el('div', { class: 'hx-meta' }, chips, moreBtn) : null;
    // On the top card with a picture or clip, the chips go in the free corner of the text beside it (one row less to scroll past).
    const med = mediaOf(a); const corner = hero && meta && med && med.vid ? meta : null;
    put(card,
      el('div', { class: 'hx-head' }, tile(a), el('div', { class: 'hx-htext' }, el('h3', { class: 'hx-title' }, inline(a.title)), hero ? null : meta), due ? el('span', { class: 'hx-due' }, due) : null),
      hero && !corner ? meta : null,
      stillBanner(a), thingOf(a, hero, corner), acts, skippable ? skipBtn(a) : null, !chips.length && moreBtn ? el('div', { class: 'hx-foot-more' }, moreBtn) : null, moreBox, heardLine(a));
    return card;
  }

  // ---------- the top of the page: header, Needs you, Working now, Done today, Later ----------
  function header(m) {
    const c = m.checked;
    return el('div', { class: 'hx-top' },
      el('div', { class: 'hx-toprow' },
        el('h1', { class: 'hx-h1' }, el('span', { class: 'hx-count' }, headNodes(m)), m.canonical ? null : el('span', { class: 'hx-unsure', text: ' · count not checked' })),
        c ? el('div', { class: `hx-live ${c.band}`, role: 'status', 'data-at': String(c.t) }, el('i', { class: 'hx-dot', 'aria-hidden': 'true' }), el('span', { class: 'hx-live-t', text: c.text })) : null),
      el('p', { class: 'hx-asof' }, el('span', { text: 'Muse Hub' }), c && c.clock ? el('span', { class: 'faint', 'aria-hidden': 'true', text: '·' }) : null, c && c.clock ? el('span', { class: 'hx-asof-t', text: `as of ${c.clock}` }) : null,
        el('span', { class: 'hx-date', text: new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '') })),
      m.stale ? el('p', { class: 'hx-note', text: m.stale }) : null);
  }
  function seg(m, L) {
    if (m.today.length < 2) return null; // one ask has nothing to unstack
    const pick = (v) => { if (v === lookNow()) return; store.set(LOOK_KEY, v); dockOpen = ''; deckId = ''; swapTop('flip'); }; // each look starts on the top of the same order
    return el('div', { class: 'hx-seg', role: 'radiogroup', 'aria-label': 'Stacked, or one at a time', style: `--i:${L === 'one' ? 1 : 0}` },
      el('i', { class: 'hx-seg-pill', 'aria-hidden': 'true' }),
      el('button', { type: 'button', role: 'radio', 'aria-checked': String(L === 'stack'), text: 'Stack', onclick: () => pick('stack') }),
      el('button', { type: 'button', role: 'radio', 'aria-checked': String(L === 'one'), text: 'One at a time', onclick: () => pick('one') }));
  }
  function calmCard(m) {
    const blind = !m.canonical;
    return el('div', { class: 'hx-calm', style: vtn('calm') }, el('div', { class: 'hx-tile' }, el('img', { src: PENGUIN, alt: '', width: '28', height: '28' })),
      el('div', {}, el('h3', { text: 'All clear' }), el('p', { text: blind ? 'Nothing here, but the Conductor list could not be read, so this may not be everything.' : 'Nothing needs you right now. Rest counts too.' })));
  }
  function deckGo(k, dir) {
    const m = model(); const a = m.today[k]; if (!a || a.id === deckId) return;
    deckId = a.id; swapTop((dir != null ? dir > 0 : k > m.deckAt) ? 'next' : 'prev');
  }
  function swipe(hero, m) {
    const n = m.today.length; if (n < 2) return;
    let x0 = 0; let dx = 0; let live = false;
    hero.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || (e.target.closest && e.target.closest('button, a, input, textarea, video, label, summary'))) return;
      live = true; x0 = e.clientX; dx = 0; try { hero.setPointerCapture(e.pointerId); } catch { /* fine */ }
    });
    hero.addEventListener('pointermove', (e) => {
      if (!live) return; dx = e.clientX - x0;
      if (Math.abs(dx) > 6) { hero.classList.add('drag'); hero.style.transform = `translateX(${dx}px) rotate(${dx / 36}deg)`; hero.style.opacity = String(1 - Math.min(.45, Math.abs(dx) / 480)); }
    });
    const end = () => {
      if (!live) return; live = false; hero.classList.remove('drag');
      if (Math.abs(dx) > 56) { const dir = dx < 0 ? 1 : -1; deckGo((m.deckAt + dir + n) % n, dir); } else { hero.style.transform = ''; hero.style.opacity = ''; }
    };
    hero.addEventListener('pointerup', end); hero.addEventListener('pointercancel', end);
    hero.addEventListener('keydown', (e) => { if (e.target !== hero) return; if (e.key === 'ArrowRight') deckGo((m.deckAt + 1) % n, 1); else if (e.key === 'ArrowLeft') deckGo((m.deckAt - 1 + n) % n, -1); });
  }
  function pager(m) {
    const n = m.today.length; if (n < 2) return null;
    return el('div', { class: 'hx-pager', style: vtn('pager') },
      el('div', { class: 'hx-dots', role: 'tablist', 'aria-label': 'Which ask' }, m.today.map((a, k) => el('button', { type: 'button', role: 'tab', class: k === m.deckAt ? 'on' : '', 'aria-selected': String(k === m.deckAt), 'aria-label': `Ask ${k + 1} of ${n}: ${a.title}`, onclick: () => deckGo(k) }))),
      el('span', { class: 'pix', text: `${m.deckAt + 1} of ${n} · swipe` }));
  }
  function deck(m) {
    const n = m.today.length; const i = m.deckAt;
    const hero = askCard(m.today[i], true); hero.tabIndex = 0;
    const peeks = [1, 2].slice(0, n - 1).map((d) => { const a = m.today[(i + d) % n]; return el('button', { type: 'button', class: `hx-peek p${d}`, style: `${vtn(`a-${vt(a.id)}`)}; view-transition-class: hx-card`, 'aria-label': `Next: ${a.title}`, onclick: () => deckGo((i + d) % n, 1) }, el('span', { text: a.title })); });
    swipe(hero, m);
    return el('div', { class: `hx-deck n${n}` }, hero, peeks);
  }
  function needs(m, L) {
    const sec_ = el('section', { class: 'hx-sec hx-needs', 'aria-label': 'Needs you' }, el('h2', { class: 'hx-h2', style: vtn('needs-h') }, el('span', { class: 'pix', text: 'Needs you' }), seg(m, L)));
    if (!m.today.length) sec_.append(calmCard(m));
    else if (L === 'stack') sec_.append(el('div', { class: 'hx-stack' }, m.today.map((a) => askCard(a, false, m.today.length > 1))));
    else put(sec_, pager(m), deck(m));
    return sec_;
  }

  function workRow(r) {
    const body = [el('span', { class: 't' }, linkOr(r.url, r.title)), el('span', { class: 'hx-chip aqua', text: r.chip }), el('span', { class: 'hx-sub', text: r.sub }), el('span', { class: 'hx-sub r', text: r.right }),
      r.pct ? el('div', { class: 'hx-bar' }, el('i', { style: `width:${Math.round(r.pct)}%` })) : null];
    return el('div', { class: `hx-wrow${r.live ? '' : ' queued'}`, style: vtn(`w-${vt(r.key)}`) }, body);
  }
  const idleText = (now) => { const act = now.act; const bits = []; if (act && act.last_run_at) bits.push(`Last work${act.last_run_title ? `: ${act.last_run_title}` : ''} · ${ago(act.last_run_at)}`); if (act && ms(act.next_check_at) > Date.now()) bits.push(`next check by ${hm(act.next_check_at)}`); return ['Nothing live this minute.', ...bits].join(' ').replace(/\. ·/, '.'); };
  function workSection(m) {
    const rows = workRows(m.now); const liveN = rows.filter((r) => r.live).length; const queued = rows.length - liveN;
    const all = open.has('hx-work-more');
    const side = liveN ? `${liveN} running${queued ? ` · ${queued} next` : ''}` : queued ? `${queued} next in line` : 'quiet';
    const sec_ = el('section', { class: 'hx-sec hx-work', 'aria-label': 'Working now', style: vtn('work') }, el('h2', { class: 'hx-h2' }, el('span', { class: 'pix', text: 'Working now' }), el('b', { text: side })));
    if (!rows.length) { sec_.append(el('p', { class: 'hx-quiet', text: idleText(m.now) })); return sec_; }
    sec_.append(el('div', { class: 'hx-rows' }, (all ? rows : rows.slice(0, 3)).map(workRow)));
    if (rows.length > 3) sec_.append(el('button', { type: 'button', class: 'hx-textbtn', text: all ? 'Show fewer' : `and ${rows.length - 3} more ›`, onclick: () => { if (all) open.delete('hx-work-more'); else open.add('hx-work-more'); store.set('musehub.open', JSON.stringify([...open])); swapTop('flip'); } }));
    return sec_;
  }
  function doneSection(m, shown) {
    const rows = m.done.filter((r) => !shown.has(r.id));
    const all = open.has('hx-done-more');
    const sec_ = el('section', { class: 'hx-sec hx-done', 'aria-label': 'Done today', style: vtn('done') }, el('h2', { class: 'hx-h2' }, el('span', { class: 'pix', text: 'Done today' }), el('b', { text: String(rows.length) })));
    const row = (r) => el('div', { class: 'hx-drow', style: `${vtn(`d-${vt(r.id)}`)}; view-transition-class: hx-row` }, el('span', { class: 'tick', 'aria-hidden': 'true', text: '✓' }),
      el('span', { class: 't' }, str(r.title), r.why ? el('span', { class: 'why', text: `: ${r.why}` }) : null), el('span', { class: 'when', text: hm(r.at) }));
    const shownRows = all ? rows : rows.slice(0, 3);
    const door = el('button', { type: 'button', class: 'hx-textbtn', text: 'See everything done ›', onclick: () => goTab('done') });
    sec_.append(el('div', { class: 'hx-panel' }, rows.length ? shownRows.map(row) : el('p', { class: 'hx-quiet pad', text: 'Nothing finished yet today. It lands here when you answer something.' }),
      rows.length > 3 ? el('button', { type: 'button', class: 'hx-more-rows', text: all ? 'Show fewer' : `+ ${rows.length - 3} more`, onclick: () => { if (all) open.delete('hx-done-more'); else open.add('hx-done-more'); store.set('musehub.open', JSON.stringify([...open])); swapTop('flip'); } }) : null), door);
    return sec_;
  }
  // One at a time: Working now and Done today shrink to two small tiles; a tap opens one out below.
  function dock(m, shown) {
    const rows = workRows(m.now); const live = rows.filter((r) => r.live);
    const first = rows[0]; const done = m.done.filter((r) => !shown.has(r.id));
    const tileBtn = (key, label, n, v, bar) => el('button', { type: 'button', class: `hx-tilebox${dockOpen === key ? ' open' : ''}`, 'aria-expanded': String(dockOpen === key), style: vtn(`tile-${key}`), onclick: () => { dockOpen = dockOpen === key ? '' : key; swapTop('flip'); } },
      el('span', { class: 'k' }, el('span', { class: 'pix', text: label }), el('b', { text: String(n) })), el('span', { class: 'v' }, v), bar);
    const w = tileBtn('work', 'Working now', live.length, first ? [el('em', { text: first.title.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '') }), first.right ? ` · ${first.right}` : '', rows.length > 1 ? [el('br'), `+ ${rows.length - 1} more ${live.length >= rows.length ? 'running' : 'in line'}`] : null] : 'All quiet this minute',
      first && first.pct ? el('div', { class: 'hx-bar' }, el('i', { style: `width:${Math.round(first.pct)}%` })) : null);
    const d = tileBtn('done', 'Done today', done.length, done[0] ? [el('em', { text: done[0].title }), ` · ${hm(done[0].at)}`, done.length > 1 ? [el('br'), `+ ${done.length - 1} more`] : null] : 'Nothing yet today',
      done.length ? el('div', { class: 'hx-bar aqua' }, el('i', { style: 'width:100%' })) : null);
    return el('div', { class: 'hx-dock' }, w, d);
  }
  function laterRow(a) {
    const key = `hx:${a.id}`; const on = openCards.has(key);
    const body = el('div', { class: `hx-lbody${on ? ' on' : ''}` }, el('div', { class: 'hx-lbody-in' }));
    const fill = () => { const inn = body.firstElementChild; if (!inn.firstElementChild) inn.append(askCard(a, false)); };
    if (on) fill(); else body.firstElementChild.inert = true;
    const still = a.aging === 'check' && verdict(a) !== 'kept';
    const sub = still ? 'Still need this?' : a.quiet || a.aging === 'later' ? 'Went to Later by itself' : a.dueDay ? `Due ${dayText(a.dueDay)}` : a.blocking ? 'Blocking' : a.mins ? `${a.mins} min` : 'Can wait';
    const head = el('button', { type: 'button', class: 'hx-lhead', 'aria-expanded': String(on) }, tile(a, true),
      el('span', { class: 'hx-ltext' }, el('span', { class: 'hx-ltitle' }, inline(a.title)), el('span', { class: `hx-lsub${still ? ' ask' : ''}`, text: sub })), el('span', { class: 'chev', 'aria-hidden': 'true', text: '›' }));
    head.addEventListener('click', () => {
      const now = !body.classList.contains('on'); if (now) fill();
      body.classList.toggle('on', now); head.setAttribute('aria-expanded', String(now)); body.firstElementChild.inert = !now;
      if (now) openCards.add(key); else openCards.delete(key);
    });
    return el('div', { class: 'hx-lrow' }, head, body);
  }
  function laterBlock(m, L) {
    const n = m.later.length; if (!n) return null;
    const on = open.has('hx-later');
    const wrap = el('section', { class: `hx-laterbox${on ? ' on' : ''}`, 'aria-label': 'Later', style: vtn('later') });
    const nx = m.nextDue ? (L === 'one' ? ` · next due ${weekdayOf(m.nextDue)}` : ` Next one due ${dayText(m.nextDue)}.`) : '';
    const go = el('span', { class: 'go', text: on ? 'Hide ‹' : 'See them ›' });
    const bar = el('button', { type: 'button', class: 'hx-later', 'aria-expanded': String(on) }, el('span', {}, el('b', { text: `Later: ${n} more` }), L === 'one' ? ` can wait${nx}` : ` can wait.${nx}`), go);
    const inn = el('div', { class: 'hx-laterin' }); const list = el('div', { class: 'hx-latergrid' }, inn);
    const fill = () => { if (!inn.firstElementChild) inn.append(el('div', { class: 'hx-lrows' }, m.later.map(laterRow))); };
    if (on) fill(); else inn.inert = true;
    bar.addEventListener('click', () => {
      const now = !wrap.classList.contains('on'); if (now) fill();
      wrap.classList.toggle('on', now); bar.setAttribute('aria-expanded', String(now)); go.textContent = now ? 'Hide ‹' : 'See them ›'; inn.inert = !now;
      open.delete('hx-later'); if (now) open.add('hx-later'); store.set('musehub.open', JSON.stringify([...open]));
    });
    wrap.append(bar, list);
    return wrap;
  }
  function hxTop() {
    const m = model(); const L = lookNow();
    const shown = new Set([...m.today, ...m.later].map((a) => a.id));
    const hx = el('div', { class: `hx hx-${L}`, 'data-look': L });
    hx.append(header(m), needs(m, L));
    if (L === 'stack') hx.append(workSection(m), doneSection(m, shown));
    else { hx.append(dock(m, shown)); if (dockOpen === 'work') hx.append(workSection(m)); if (dockOpen === 'done') hx.append(doneSection(m, shown)); }
    const lb = laterBlock(m, L); if (lb) hx.append(lb);
    return hx;
  }

  // ---------- the rest of the page: posts, money, projects, jobs, his notes ----------
  function rest() {
    const out = [];
    let front = null;
    try { front = window.MuseSocial && window.MuseSocial.front ? window.MuseSocial.front() : null; } catch { front = null; }
    const lines = (items) => el('ul', { class: 'front-lines' }, items.map((l) => el('li', {}, el('b', { text: l.label }), el('span', { text: l.sub }))));
    if (front && arr(front.needsLines).length) out.push(el('section', { class: 'hx-doors', 'aria-label': 'Posts' }, el('h3', { class: 'hub-need-group', text: '📣 Posts · in the Social tab' }),
      el('div', { class: 'hub-cards' }, front.needsLines.slice(0, 6).map((l) => el('button', { type: 'button', class: 'hub-card hub-doorcard', onclick: () => goTab('social') }, el('span', { class: 'hub-rowtitle', text: l.label }), el('span', { class: 'hub-rowsub', text: l.sub }))))));
    if (front && front.replyN) out.push(el('button', { type: 'button', class: 'btn small hub-door', text: `💬 ${front.replyN} ${front.replyN === 1 ? 'comment' : 'comments'} to answer · in the Social tab ›`, onclick: () => goTab('social') }));
    if (front && arr(front.upcoming).length) out.push(sec('📅', 'Coming up', 'posts, next first', el('div', { class: 'hub-panel' }, lines(front.upcoming))));
    if (front && arr(front.landed).length) out.push(fold('landed', [el('span', { class: 'hub-h', text: '✅ Landed lately' }), el('span', { class: 'faint', text: `${front.landed.length} in the last 7 days` })], el('div', { class: 'hub-panel' }, lines(front.landed))));
    if (front && arr(front.broken).length) out.push(sec('⚠️', 'Broken', 'in plain words', el('div', { class: 'hub-panel' }, lines(front.broken))));
    const m = money(); if (m) out.push(m);
    out.push(projects());
    const jb = jobsPanel(); if (jb) out.push(jb);
    out.push(notes());
    out.push(el('p', { class: 'foot', text: 'One front door: what needs you is at the top (three at most, soonest first), and every count on this page is counted from the list under it. Taps go to Muse OS through your vault; Merge happens right here with your passkey.' }));
    return out;
  }
  function build() {
    const box = el('div', { class: 'hub-in' });
    if (!hub) { box.append(skeleton()); return box; }
    const below = rest(); below.forEach((n, i) => { if (n && n.style) n.style.viewTransitionName = `hx-rest-${i}`; });
    box.append(hxTop(), ...below);
    return box;
  }

  // ---------- motion: every change morphs (View Transitions), nothing pops ----------
  // A change of the top (an answer, the stack/unstack flip, the next ask in the deck) names itself on <html> while it plays,
  // so the CSS can give it the right motion: the answered card folds up and slides into Done today, the next ask rises into
  // its place, the header number rolls, the stack gathers into the deck and fans back out. With Reduce Motion it's instant.
  let morphId = 0;
  const VOLATILE = new Set(['at', 'as_of', 'canonical_at', 'generated_at', 'next_check_at']); // stamps that move every minute: they don't repaint, the dot's clock does
  function sigOf() {
    let frontSig = '';
    try { frontSig = window.MuseSocial && window.MuseSocial.front ? JSON.stringify(window.MuseSocial.front()) : ''; } catch { frontSig = ''; }
    const c = hub ? checkedInfo() : null;
    return JSON.stringify([hub, frontSig, host() && host().liveBuilds ? host().liveBuilds() : [], replies.filter((r) => str(r.item).startsWith('hub:')).map((r) => [r.id, r.state, r.note]), [...sentHere.keys()], [...away.keys()], lookNow(), deckId, dockOpen, c ? c.band : '', hub && hub.asks ? Date.now() - ms(hub.asks.canonical_at) > 30 * 60e3 : ''], (k, v) => (VOLATILE.has(k) ? undefined : v));
  }
  function morph(swap, flavor) {
    const view = $('#view-hub');
    const settle = () => { painted = hub ? sigOf() : painted; };
    if (calm() || !document.startViewTransition || !view || view.hidden || !document.documentElement) { swap(); settle(); return Promise.resolve(); }
    const root = document.documentElement; const id = ++morphId;
    root.dataset.hx = flavor; busy += 1;
    const end = () => { if (id === morphId) delete root.dataset.hx; busy = Math.max(0, busy - 1); settle(); if (!busy && deferred) { deferred = false; paint(); } };
    let t;
    try { t = document.startViewTransition(() => { swap(); }); } catch { swap(); end(); return Promise.resolve(); }
    return t.finished.then(end, end);
  }
  function swapTop(flavor) {
    const view = $('#view-hub'); if (!view || !hub) return Promise.resolve();
    return morph(() => { const old = view.querySelector('.hx'); if (old && old.parentNode) old.replaceWith(hxTop()); else view.replaceChildren(build()); }, flavor);
  }
  const playing = (view) => { try { return [...view.querySelectorAll('video')].some((v) => !v.paused && !v.ended); } catch { return false; } };
  // Draws the Hub. Only when something changed; a change morphs, never a jump.
  function paint(force = false, still = false) {
    const view = $('#view-hub'); if (!view) return;
    if (busy > 0 && !force) { deferred = true; return; }
    const sig = sigOf();
    if (!force && sig === painted && view.firstElementChild) return;
    const typing = (view.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA' && document.activeElement.value.trim()) || view.querySelector('.hub-att.on');
    if (typing && !force) return; // never pull a half-written note (or a picture waiting to go) out from under him
    if (!force && playing(view)) return; // nor a clip he is watching
    painted = sig;
    const swap = () => {
      view.replaceChildren(build());
      if (location.hash === '#home' && !homed && hub) { // opened from the 🏠 heads-up text: glide to the top once
        homed = true; const h = view.querySelector('#home') || view.querySelector('.hx-top');
        if (h) requestAnimationFrame(() => h.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' }));
      }
    };
    if (still || !view.firstElementChild) { swap(); return; }
    morph(swap, 'data');
  }
  // The "Checked 2 min ago" chip stays right while the page is open, in place: its words and its dot's colour, no redraw.
  function tickTimes() {
    const view = $('#view-hub'); if (!view || !hub) return;
    const chip = view.querySelector('.hx-live'); const c = checkedInfo();
    if (!chip || !c) return;
    chip.className = `hx-live ${c.band}`;
    const t = chip.querySelector('.hx-live-t'); if (t && t.textContent !== c.text) t.textContent = c.text;
    const asof = view.querySelector('.hx-asof-t'); if (asof) asof.textContent = `as of ${c.clock}`;
  }

  // The pieces other tabs share (Projects, Done, Social), so every tab looks and moves the same.
  // A real empty state (Dec 20): a card that says what's missing and what happens next, never a bare line under shimmer.
  function empty(icon, title, body) {
    return el('div', { class: 'empty-card', role: 'status' }, el('span', { class: 'empty-i', 'aria-hidden': 'true', text: icon }), el('h3', { text: title }), body ? el('p', { text: body }) : null);
  }
  window.MuseUI = { el, str, arr, safeUrl, inline, md, ago, freshness, freshTag, staleNote, fold, vt, skeleton, empty, pictureField };

  window.MuseHub = {
    apply(data, allReplies) {
      if (data && typeof data === 'object') hub = data;
      replies = arr(allReplies);
      for (const [item, r] of sentHere) if (replies.some((x) => x.id === r.id)) sentHere.delete(item);
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; paint(); tickTimes(); }); // after the page that called this has finished setting up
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
  setInterval(tickTimes, 20e3);
  document.addEventListener('DOMContentLoaded', () => paint());
  addEventListener('hashchange', () => { if (location.hash === '#home') { homed = false; painted = ''; paint(true); } });
})();


