// 📣 Social on muselabs.app (Moo, Dec 9: "are we retiring the artifacts now like muse hub and social hub and muse feed
// so it can be all that main site ?? … I want everything consolidated on a site I can use anywhere").
//
// The Social tab: the claude.ai Social Hub, every function carried over. To OK / Replies / This week / All / Posted,
// project chips, the week's batch card (OK the whole week, skip one, one post on many outlets with a tick each), each
// post's preview (slides you swipe, reels you play, Threads/X/Bluesky words with their limits, Reddit with Copy title,
// Copy body, Open r/), Details with Copy, ⬇ Save the video, Edit the words, OK ✓ / Ask for changes (with pictures) /
// I posted it ✓, replies drafted in his voice (Copy reply, Open, Replied ✓, Skip), and a 💭 Tell Muse OS box.
// - What it shows: GET /feed/api/social (social.json in the vault, Muse OS's mirror of the Social Hub, written by
//   scripts/social_sync.py), read when the tab opens and checked again while it's open (an ETag, so usually nothing).
//   Pictures and videos from the vault come from GET /feed/api/media, only for him.
// - What he taps goes out like everything on this site (POST /feed/api/send): a reply file in the vault and a ping
//   to Muse OS, which does it the Social Hub way and answers in that file. Items: social:ok:<id>[,<id>…],
//   social:ok-batch:<batch>, social:changes:<id>, social:posted:<id>, social:skip:<id>, social:edit:<id>,
//   social:reply:<replyId>, social:note. A tap shows at once (kept here until the vault has it).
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
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* fine */ } },
  };
  const ms = (v) => (typeof v === 'number' ? v : Date.parse(str(v)) || 0);
  const clock = (t) => new Date(ms(t)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  // Our own pictures and videos come from the vault through the API (signed in); public ones are their https links.
  const mediaUrl = (ref, download) => (/^social\/media\/[A-Za-z0-9._-]+$/.test(str(ref)) ? `/feed/api/media?path=${encodeURIComponent(ref)}${download ? '&download=1' : ''}` : safeUrl(ref));
  const isVideo = (ref) => /\.(mp4|m4v|mov)(\?|$)/i.test(str(ref));

  // ---------- platforms ----------
  const PF = {
    instagram: { name: 'Instagram', mark: 'IG' }, reddit: { name: 'Reddit', mark: 'r/' },
    threads: { name: 'Threads', mark: '@', limit: 500 }, x: { name: 'X', mark: '𝕏', limit: 280 },
    bluesky: { name: 'Bluesky', mark: '🦋', limit: 300 }, tiktok: { name: 'TikTok', mark: '♪' },
    shorts: { name: 'YouTube Shorts', mark: '▶' }, facebook: { name: 'Facebook', mark: 'f' }, youtube: { name: 'YouTube', mark: '▶' },
  };
  const pf = (p) => PF[p.platform] || { name: str(p.platform) || 'Post', mark: '•' };
  const FORMAT = { carousel: 'Carousel', reel: 'Reel', video: 'Video', text: 'Short post', reddit: 'Text post', image: 'Photo' };
  const formatLabel = (p) => (p.format === 'carousel' ? `Carousel · ${arr(p.slides).length} slides` : (p.format === 'reel' || p.format === 'video') && p.length ? `${FORMAT[p.format]} · ${p.length}` : FORMAT[p.format] || 'Post');

  // ---------- dates (Boston time) ----------
  const TZ = 'America/New_York';
  const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const todayKey = () => dayKey(new Date());
  const addDays = (key, n) => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dayLabel = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const whenText = (p) => {
    if (!p.date) return str(p.whenNote) || 'No day yet';
    const t = todayKey();
    return `${p.date === t ? 'Today' : p.date === addDays(t, 1) ? 'Tomorrow' : dayLabel(p.date)}${p.time ? `, ${p.time}` : ''}`;
  };
  const whenShort = (v) => { const t = ms(v); if (!t) return ''; return dayKey(new Date(t)) === todayKey() ? clock(t) : `${dayLabel(dayKey(new Date(t)))}, ${clock(t)}`; };

  // ---------- state ----------
  let data = null; // social.json, as the API passed it
  let feedPosted = []; // posted.jsonl, handed over with the feed: the ground truth for what actually went out
  let etag = '';
  let loadProblem = '';
  let replies = []; // every reply file from this site (the social:* ones matter here)
  const sentHere = new Map(); // item → a tap sent a moment ago, until the vault has it
  const skipHere = new Map(); // post id → skip, as he just ticked it
  const editHere = new Map(); // post id → { caption, tags }, as he just wrote them
  const replyHere = new Map(); // reply id → { state, reply }, as he just marked it
  const drafts = new Map(); // reply id → his edited words, while the page is open
  let view = 'needs'; let project = 'all'; let openId = null; let listY = 0;
  try { const s = JSON.parse(store.get('musesocial.view') || '{}'); if (s.view) view = s.view; if (s.project) project = s.project; } catch { /* fine */ }
  const remember = () => store.set('musesocial.view', JSON.stringify({ view, project }));

  // The Poster's log wins: a post the log says went out is posted here, whatever the mirror still says.
  // The log names a post by its id, or by its group when the outlets share one card (the Bestiary series).
  const postedHit = (p) => {
    if (!feedPosted.length) return null;
    const es = feedPosted.filter((e) => e.card === p.id || (p.group && e.card === p.group));
    if (!es.length) return null;
    const first = es.slice().sort((a, b) => ms(a.postedAt) - ms(b.postedAt))[0];
    const ig = es.find((e) => e.platform === 'instagram');
    return { at: ms(first.postedAt), url: (ig && ig.url) || first.url || '' };
  };
  const posts = () => arr(data && data.posts).map((p) => {
    const e = editHere.get(p.id); const sk = skipHere.get(p.id);
    const base = e || sk !== undefined ? { ...p, ...(e || {}), ...(sk !== undefined ? { skip: sk } : {}) } : p;
    const hit = postedHit(base);
    return hit ? { ...base, status: 'posted', postedAt: new Date(hit.at).toISOString(), ...(hit.url ? { postedUrl: hit.url } : {}) } : base;
  });
  let P = []; // posts() for this paint
  const byId = (id) => P.find((p) => p.id === id);

  // ---------- taps: the Social Hub's own (social.json › sent) and his from this site (social:* replies) ----------
  const siteTaps = () => {
    const out = replies.filter((r) => str(r.item).startsWith('social:'));
    for (const r of sentHere.values()) if (!out.some((x) => x.id === r.id)) out.push(r);
    return out;
  };
  let TAPS = [];
  const tapKind = (item) => str(item).split(':')[1] || '';
  const tapIds = (item) => str(item).split(':').slice(2).join(':').split(',').filter(Boolean);
  function sentFor(p) {
    const fromHub = arr(data && data.sent).filter((s) => s.post === p.id && (s.kind === 'ok' || s.kind === 'changes')).map((s) => ({ ...s, at: ms(s.at) }));
    const fromSite = TAPS.filter((r) => ['ok', 'changes'].includes(tapKind(r.item)) && tapIds(r.item).includes(p.id)).map((r) => ({ kind: tapKind(r.item), state: r.state || 'sent', at: ms(r.at), text: r.text, note: r.note, site: true, pictures: arr(r.pictures).length }));
    return [...fromHub, ...fromSite].sort((a, b) => b.at - a.at)[0] || null;
  }
  const openSent = (s) => Boolean(s) && (s.state === 'sent' || s.state === 'working');
  const batchSent = (id) => {
    const fromHub = arr(data && data.sent).filter((x) => x.kind === 'ok-batch' && x.batch === id).map((x) => ({ ...x, at: ms(x.at) }));
    const fromSite = TAPS.filter((r) => tapKind(r.item) === 'ok-batch' && tapIds(r.item)[0] === id).map((r) => ({ state: r.state || 'sent', at: ms(r.at), note: r.note }));
    return [...fromHub, ...fromSite].sort((a, b) => b.at - a.at)[0] || null;
  };
  const postedSent = (p) => TAPS.some((r) => tapKind(r.item) === 'posted' && tapIds(r.item).includes(p.id)) || arr(data && data.sent).some((x) => x.kind === 'posted' && x.post === p.id);

  const statusOf = (p) => str(p.status) || 'needs_ok';
  const inProject = (p) => project === 'all' || p.project === project;
  const sortKey = (p) => `${p.date || '9999-99-99'}|${String(p.order ?? 999).padStart(5, '0')}`;
  const byDate = (a, b) => sortKey(a).localeCompare(sortKey(b));
  const pastDue = (p) => statusOf(p) === 'scheduled' && !p.skip && Boolean(p.date) && p.date < todayKey();
  function status(p) {
    const st = statusOf(p); const s = sentFor(p);
    if (st === 'posted') return ['Posted', 'ok'];
    if (st === 'skipped') return ['Skipped', ''];
    if (st === 'dropped') return ['Dropped', ''];
    if (s && s.state === 'working') return ['Muse OS is on it', 'accent'];
    if (st === 'scheduled') return pastDue(p) ? [`Was due ${dayLabel(p.date)}`, 'warn'] : ['Scheduled ✓', 'ok'];
    if (st === 'approved') return [p.scheduledAt ? 'Scheduled ✓' : 'OK’d', 'ok'];
    if (s && s.state === 'sent') return [s.kind === 'ok' ? 'OK sent' : 'Changes sent', 'accent'];
    if (st === 'changes') return ['Changes coming', 'accent'];
    if (st === 'draft') return ['Draft', ''];
    return ['Needs your OK', 'warn'];
  }

  // one post on several outlets: a tick per outlet, one OK for every ticked one
  const siblings = (p) => (p.group ? P.filter((x) => x.group === p.group).sort(byDate) : [p]);
  const grouped = (p) => Boolean(p.group) && siblings(p).length > 1;
  const groupTitle = (p) => (grouped(p) ? str(siblings(p).find((x) => x.groupTitle)?.groupTitle) || p.title : p.title);
  const collapse = (items) => { const seen = new Set(); return items.filter((p) => { if (!grouped(p)) return true; if (seen.has(p.group)) return false; seen.add(p.group); return true; }); };
  const included = (p) => !p.skip && statusOf(p) !== 'skipped';
  const batchOpen = (p) => statusOf(p) === 'needs_ok' && !openSent(sentFor(p));
  function groupStatus(p) {
    const sib = siblings(p).filter(included);
    if (sib.length < 2) return status(sib[0] || p);
    const okd = sib.filter((x) => ['approved', 'scheduled', 'posted'].includes(statusOf(x))).length;
    if (okd === sib.length) return [sib.every((x) => x.scheduledAt || ['scheduled', 'posted'].includes(statusOf(x))) ? 'Scheduled ✓' : 'OK’d', 'ok'];
    if (okd) return [`${okd} of ${sib.length} OK’d`, 'accent'];
    return status(sib[0]);
  }

  // the week's batch: one card on To OK with one OK, while 4 or more of its posts still wait. A batch only
  // counts as "your week" while its days reach this week (Mon to Sun, Boston time). A batch left over from a
  // week that has passed gets a plain "still waiting" card below the new posts, never the "Your week" label,
  // so last week's leftovers can never pose as this week again.
  const WEEK_CARD_MIN = 4;
  const weekMonday = () => { const t = todayKey(); const dow = new Date(`${t}T12:00:00Z`).getUTCDay(); return addDays(t, -((dow + 6) % 7)); };
  const batchPast = (list) => { const dated = list.map((p) => p.date).filter(Boolean); return dated.length > 0 && dated.every((d) => d < weekMonday()); };
  const shortDay = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const rangeLabel = (list) => { const ds = [...new Set(list.map((p) => p.date).filter(Boolean))].sort(); if (!ds.length) return 'Earlier posts'; if (ds.length === 1) return shortDay(ds[0]); const a = shortDay(ds[0]); const b = shortDay(ds[ds.length - 1]); return a.split(' ')[0] === b.split(' ')[0] ? `${a} – ${b.split(' ')[1]}` : `${a} – ${b}`; };
  const batchLeft = (list) => list.filter((p) => statusOf(p) === 'needs_ok' && !p.skip && !openSent(sentFor(p))).length;
  const weekCardOn = (id, list) => batchLeft(list) >= WEEK_CARD_MIN && !openSent(batchSent(id)) && !batchPast(list);
  const weekCardOnId = (id) => weekCardOn(id, P.filter((x) => x.batch === id));
  const staleCardOn = (id, list) => batchLeft(list) >= WEEK_CARD_MIN && !openSent(batchSent(id)) && batchPast(list);
  const staleCardOnId = (id) => staleCardOn(id, P.filter((x) => x.batch === id));
  const cardOnId = (id) => weekCardOnId(id) || staleCardOnId(id);
  function batchesNow() {
    const m = new Map();
    for (const p of P.filter(inProject)) { if (!p.batch) continue; if (!m.has(p.batch)) m.set(p.batch, []); m.get(p.batch).push(p); }
    return [...m].filter(([, list]) => list.some((p) => statusOf(p) !== 'posted' || ms(p.postedAt) > Date.now() - 864e5));
  }
  const needsYou = (p) => statusOf(p) === 'needs_ok' && !openSent(sentFor(p)) && !p.parked && (!p.batch || (!p.skip && !cardOnId(p.batch)));

  // replies: a comment that came in, and the reply drafted in his voice
  const replyOf = (r) => { const h = replyHere.get(r.id); return h ? { ...r, ...h } : r; };
  const allReplies = () => arr(data && data.replies).map(replyOf);
  const replyState = (r) => str(r.state) || 'new';
  const newReplies = () => allReplies().filter((r) => replyState(r) === 'new' && (project === 'all' || !r.project || r.project === project));
  const newRepliesFor = (p) => allReplies().filter((r) => r.post === p.id && replyState(r) === 'new').length;
  const needsCount = () => { if (!data) return 0; P = posts(); TAPS = siteTaps(); const live = P.filter(inProject); return collapse(live.filter(needsYou)).length + batchesNow().filter(([id, l]) => weekCardOn(id, l) || staleCardOn(id, l)).length; };

  // ---------- sending ----------
  async function send(item, about, text, { btn, okText, pictures } = {}) {
    const h = host(); if (!h) return null;
    let was = '';
    const n = pictures ? pictures.length : 0;
    if (btn) { btn.disabled = true; was = btn.textContent; btn.textContent = n ? `Sending ${n > 1 ? `${n} pictures` : 'the picture'}…` : 'Sending…'; }
    const r = await h.api('send', { method: 'POST', body: { item, about: about.slice(0, 400), text: text.slice(0, 4000), ...(pictures && pictures.length ? { pictures } : {}) } });
    if (r.status === 200 && r.data && r.data.reply) {
      sentHere.set(item, { ...r.data.reply, item, text });
      h.remember(r.data.reply);
      toast(r.data.pinged ? okText || 'Sent. Muse OS answers right here.' : `Saved. Muse OS sees it at the next check (${h.nextCheck()}).`);
      paint();
      return r.data.reply;
    }
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = was || 'Try again'; }
    const msg = h.sendError(r); if (msg) toast(msg);
    return null;
  }
  const tagLine = (p) => `[${p.id}] ${p.title} (${p.projectName || p.project || ''}, ${pf(p).name}${p.platform === 'reddit' ? ` r/${p.sub || ''}` : ` ${p.account || ''}`}, ${whenText(p)})`;

  // ---------- copy ----------
  async function copy(text, button, label) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const a = el('textarea', { readonly: true, style: 'position:fixed;opacity:0' }); a.value = text; document.body.append(a); a.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; } a.remove();
    }
    button.textContent = ok ? 'Copied ✓' : 'Couldn’t copy'; button.classList.add('done');
    setTimeout(() => { button.textContent = label; button.classList.remove('done'); }, 2000);
  }
  const copyBtn = (text, label = 'Copy', cls = 'btn small') => { const b = el('button', { type: 'button', class: cls, text: label }); b.addEventListener('click', () => copy(text, b, label)); return b; };

  // ---------- small pieces ----------
  const badge = (platform, extra = '') => el('span', { class: `so-badge pf-${platform}${extra}`, 'aria-hidden': 'true', text: (PF[platform] || { mark: '•' }).mark });
  const pill = (text, tone = '') => el('span', { class: `so-pill ${tone}`, text });
  function img(ref, alt, cls) {
    const src = mediaUrl(ref); if (!src) return null;
    const i = el('img', { src, alt: alt || '', loading: 'lazy', decoding: 'async', class: cls });
    i.addEventListener('load', () => i.classList.add('in'), { once: true });
    i.addEventListener('error', () => i.classList.add('in'), { once: true });
    return i;
  }
  function thumb(p) {
    const ref = p.format === 'reel' || p.format === 'video' ? p.poster : arr(p.slides)[0] || p.image || p.poster;
    const pic = ref && !isVideo(ref) ? img(ref, '', 'so-thumb') : null;
    return el('span', { class: 'so-thumbwrap' }, pic || el('span', { class: 'so-thumb text', 'aria-hidden': 'true', text: p.platform === 'reddit' ? 'r/' : 'Aa' }), badge(p.platform));
  }
  function outletChip(p, interactive = true) {
    const open = batchOpen(p); const on = included(p); const st = statusOf(p);
    const when = [p.date ? new Date(`${p.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }) : '', str(p.time)].filter(Boolean).join(' ');
    const done = st === 'posted' ? 'Posted' : st === 'scheduled' || (st === 'approved' && p.scheduledAt) ? 'Scheduled ✓' : st === 'approved' ? 'OK’d' : openSent(sentFor(p)) ? 'OK sent' : '';
    const text = `${pf(p).name}${when ? ` · ${when}` : ''}${!open && done ? ` · ${done}` : ''}`;
    const kids = [el('span', { class: 'so-check', 'aria-hidden': 'true', text: on ? '✓' : '' }), badge(p.platform, ' sm'), el('span', { class: 'so-outlet-t', text })];
    if (!open || !interactive) return el('span', { class: `so-outlet${open ? '' : ' static'}${on ? '' : ' off'}`, title: text }, kids);
    return el('button', { type: 'button', class: `so-outlet${on ? '' : ' off'}`, role: 'checkbox', 'aria-checked': String(on), 'aria-label': `${pf(p).name}, ${when}: ${on ? 'in' : 'left out'}`, onclick: (e) => { e.stopPropagation(); toggleSkip(p); } }, kids);
  }

  // skip / unskip: shows at once, and goes to Muse OS, which sets it on the post
  function toggleSkip(p) {
    const next = !p.skip;
    skipHere.set(p.id, next);
    paint();
    send(`social:skip:${p.id}`, `Social Hub post: ${tagLine(p)}`, next ? 'Skip it (leave it out of the week)' : 'Put it back in', { okText: grouped(p) ? (next ? `${pf(p).name} left out.` : `${pf(p).name} is back in.`) : next ? 'Skipped. It stays out of the week.' : 'Back in the week.' })
      .then((r) => { if (!r) { skipHere.delete(p.id); paint(); } });
  }

  // ---------- rows and lists ----------
  function row(p) {
    const many = grouped(p);
    const [label, tone] = many ? groupStatus(p) : status(p);
    const sub = `${pf(p).name}${p.platform === 'reddit' && p.sub ? ` · r/${p.sub}` : p.account ? ` · ${p.account}` : ''} · ${whenText(p)}`;
    const youNeeded = many ? siblings(p).some(needsYou) : needsYou(p);
    const nr = newRepliesFor(p);
    return el('li', { class: 'so-li', style: `view-transition-name: so-${vt(p.group || p.id)}` }, el('button', { type: 'button', class: `so-row${youNeeded ? ' needs' : ''}`, onclick: () => openPost(p.id), 'aria-label': `${groupTitle(p)}, ${label}` },
      thumb(p),
      el('span', { class: 'so-row-main' },
        el('span', { class: 'so-row-top' }, pill(label, tone), nr ? pill(`💬 ${nr} to answer`, 'accent') : null, multiProject() ? pill(p.projectName || p.project || '') : null, p.by ? pill(p.by === 'Jason' ? 'You post' : `${p.by} posts`) : null),
        el('span', { class: 'so-row-title', text: groupTitle(p) || 'Untitled' }),
        many ? el('span', { class: 'so-row-outlets' }, siblings(p).map((x) => outletChip(x, false))) : el('span', { class: 'so-row-sub', text: sub }),
        statusOf(p) === 'posted' && p.results ? el('span', { class: 'so-result', text: `📈 ${p.results}` }) : null),
      el('span', { class: 'chev', 'aria-hidden': 'true', text: '›' })));
  }
  const listOf = (items) => el('ul', { class: 'so-posts' }, items.map(row));
  const group = (title, items, n) => [el('h3', { class: 'so-group' }, title, n ? el('span', { class: 'so-n', text: String(n) }) : null), listOf(items)];
  const empty = (title, text) => el('div', { class: 'so-empty' }, el('b', { text: title }), el('span', { text }));
  const multiProject = () => new Set(P.map((p) => p.project).filter(Boolean)).size > 1;

  function batchCard(id, list, stale = false) {
    const items = list.slice().sort(byDate);
    const live = items.filter(included);
    const pending = items.filter((p) => batchOpen(p) && !p.skip);
    const title = stale ? `${rangeLabel(items)} · still waiting` : str((items.find((p) => p.batchTitle) || {}).batchTitle) || 'Your week of posts';
    const where = [...new Set(live.map((p) => pf(p).name))].join(', ');
    const x = batchSent(id);
    const byDay = new Map();
    for (const p of collapse(items)) { const d = p.date || 'later'; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(p); }
    const t = todayKey();
    const item = (p) => {
      if (grouped(p)) {
        const sib = siblings(p);
        return el('li', { class: `so-bi${sib.some(included) ? '' : ' off'}` }, el('div', { class: 'so-bgroup' },
          el('button', { type: 'button', class: 'so-bopen', onclick: () => openPost(p.id) }, el('span', { class: 'so-btime', text: p.time || '' }), el('span', { class: 'so-btitle', text: groupTitle(p) })),
          el('div', { class: 'so-outlets' }, sib.map((s) => outletChip(s)))));
      }
      const off = !included(p); const [label, tone] = status(p);
      return el('li', { class: `so-bi${off ? ' off' : ''}` },
        el('button', { type: 'button', class: 'so-bopen', onclick: () => openPost(p.id) }, badge(p.platform), el('span', { class: 'so-btime', text: p.time || '' }), el('span', { class: 'so-btitle', text: p.title }), batchOpen(p) ? null : pill(label, tone)),
        batchOpen(p) ? el('button', { type: 'button', class: 'so-chipbtn', 'aria-pressed': String(Boolean(p.skip)), text: p.skip ? 'Undo skip' : 'Skip', onclick: () => toggleSkip(p) }) : null);
    };
    let foot;
    if (x && x.state === 'done') foot = el('p', { class: 'so-bstate ok', text: `✅ ${str(x.note).split('\n')[0] || 'All scheduled. Each one goes out by itself at its time.'}` });
    else if (openSent(x)) foot = el('p', { class: 'so-bstate' }, el('span', { class: 'so-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), x.state === 'working' ? 'Muse OS is scheduling them…' : 'OK sent. Muse OS schedules them.');
    else {
      const b = el('button', { type: 'button', class: 'btn primary so-wide', disabled: !pending.length || null, text: pending.length ? `${stale ? 'OK them all' : 'OK the whole week'} ✓ (${pending.length})` : 'All OK’d ✓' });
      b.addEventListener('click', () => ask({
        title: `OK all ${pending.length} posts?`, body: stale ? 'Their days have passed, so Muse OS gives each one a fresh time. Skipped ones stay out. You can still change or skip any of them later, on the post.' : 'Each goes out at its day and time, exactly as shown. Skipped ones stay out. You can still change or skip any of them later, on the post.',
        go: stale ? 'OK them all ✓' : 'OK the whole week ✓',
        job: (btn) => send(`social:ok-batch:${id}`, `Social Hub week: [${id}] ${title} · posts: ${pending.map((p) => p.id).join(', ')}`, `${stale ? 'OK them all' : 'OK the whole week'} ✓ (${pending.length} posts)`, { btn, okText: 'OK sent. Muse OS schedules them.' }),
      }));
      foot = b;
    }
    const note = str((items.find((p) => p.batchNote) || {}).batchNote);
    return el('section', { class: stale ? 'so-batch stale' : 'so-batch', style: `view-transition-name: sob-${vt(id)}` },
      el('div', { class: 'so-bhead' }, el('span', { class: 'so-bemoji', 'aria-hidden': 'true', text: '📅' }),
        el('div', {}, el('b', { text: title }), el('span', { class: 'so-bsub', text: `${collapse(live).length} posts${where ? ` on ${where}` : ''}. ${stale ? 'Their week has passed, so Muse OS gives each one a fresh time.' : 'Each goes out by itself at its time.'} Tap one to read it or change its words; untick an outlet to leave it out.` }), note ? el('span', { class: 'so-bsub', text: note }) : null)),
      el('ul', { class: 'so-bdays' }, [...byDay].map(([d, ps]) => el('li', {},
        el('span', { class: 'so-bdate', text: d === 'later' ? 'No day yet' : d === t ? `Today · ${dayLabel(d)}` : d === addDays(t, 1) ? `Tomorrow · ${dayLabel(d)}` : dayLabel(d) }),
        el('ul', { class: 'so-bitems' }, ps.map(item))))),
      foot);
  }

  // ---------- replies ----------
  function replyCard(r, hint) {
    const post = byId(r.post);
    const platform = pf({ platform: r.platform });
    const st = replyState(r);
    const from = str(r.from) ? (str(r.from).startsWith('@') || r.platform === 'reddit' ? str(r.from) : `@${r.from}`) : 'Someone';
    const head = el('div', { class: 'so-rhead' }, badge(r.platform), el('b', { text: from }), el('span', { text: `on ${post ? post.title : str(r.postTitle) || platform.name}${r.at ? ` · ${whenShort(r.at)}` : ''}` }));
    const card = el('li', { class: `so-reply${st === 'new' ? '' : ' done'}`, style: `view-transition-name: sor-${vt(r.id)}` });
    if (st !== 'new') {
      card.append(head, el('blockquote', { class: 'so-said', text: str(r.comment) }),
        el('p', { class: 'so-rsent', text: st === 'replied' ? `You replied${r.repliedAt ? ` · ${whenShort(r.repliedAt)}` : ''}: ${str(r.reply || r.draft)}` : 'Skipped.' }));
      return card;
    }
    const area = el('textarea', { class: 'so-draft', rows: '3', 'aria-label': `Your reply to ${from}` });
    area.value = drafts.has(r.id) ? drafts.get(r.id) : str(r.draft);
    area.addEventListener('input', () => drafts.set(r.id, area.value));
    const mark = (state) => {
      const words = area.value.trim(); const edited = state === 'replied' && words && words !== str(r.draft);
      replyHere.set(r.id, { state, [`${state}At`]: new Date().toISOString(), ...(edited ? { reply: words } : {}) });
      drafts.delete(r.id); paint();
      send(`social:reply:${r.id}`, `Social Hub reply to ${from} on ${post ? post.title : str(r.postTitle)}`, state === 'replied' ? `Replied ✓${edited ? `\n\nMy words: ${words}` : ''}` : 'Skip this one', { okText: state === 'replied' ? 'Marked replied ✓' : 'Skipped' })
        .then((ok) => { if (!ok) { replyHere.delete(r.id); paint(); } });
    };
    const url = safeUrl(r.url);
    const cp = el('button', { type: 'button', class: 'btn primary small', text: 'Copy reply' }); cp.addEventListener('click', () => copy(area.value, cp, 'Copy reply'));
    card.append(...[head, el('blockquote', { class: 'so-said', text: str(r.comment) }),
      el('span', { class: 'so-label', text: 'Your reply (edit it if you like)' }), area,
      el('div', { class: 'so-tools' }, cp, url ? el('a', { class: 'btn small', href: url, target: '_blank', rel: 'noopener noreferrer', text: `Open on ${platform.name} ↗` }) : null,
        el('button', { type: 'button', class: 'btn small', text: 'Replied ✓', onclick: () => mark('replied') }),
        el('button', { type: 'button', class: 'btn small ghost', text: 'Skip', onclick: () => mark('skipped') })),
      r.note ? el('p', { class: 'so-fine', text: r.note }) : null,
      hint ? el('p', { class: 'so-fine', text: hint }) : null].filter(Boolean));
    return card;
  }
  function repliesFor(p) {
    const mine = allReplies().filter((r) => r.post === p.id).sort((a, b) => (replyState(a) === 'new' ? 0 : 1) - (replyState(b) === 'new' ? 0 : 1) || ms(b.at) - ms(a.at));
    return mine.length ? el('ul', { class: 'so-replies' }, mine.slice(0, 12).map((r) => replyCard(r))) : null;
  }

  // ---------- previews ----------
  function mdInline(s) {
    const out = []; const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g; let last = 0; let m;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(s.slice(last, m.index));
      out.push(m[1] ? el('b', { text: m[1] }) : el('a', { href: m[3], target: '_blank', rel: 'noopener noreferrer', text: m[2] }));
      last = re.lastIndex;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }
  const mdLite = (text) => str(text).split(/\n{2,}/).filter((b) => b.trim()).map((block) => {
    const lines = block.split('\n');
    if (lines.every((l) => /^[-*] /.test(l))) return el('ul', {}, lines.map((l) => el('li', {}, mdInline(l.slice(2)))));
    return el('p', {}, mdInline(lines.join(' ')));
  });
  const avatar = (p, plain) => el('span', { class: `so-ava${plain ? ' plain' : ''}` }, el('span', { text: p.avatar || '📚' }));
  const handle = (p) => str(p.account).replace(/^@/, '') || 'you';
  function videoBox(p, ref = p.video) {
    const video = el('video', { src: mediaUrl(ref), poster: p.poster && !isVideo(p.poster) ? mediaUrl(p.poster) : null, playsinline: true, preload: 'metadata', controls: true, 'aria-label': `${p.title}, the video` });
    const play = el('button', { type: 'button', class: 'so-play', 'aria-label': `Play ${p.title}` }, el('span', { text: '▶' }));
    play.addEventListener('click', () => { play.classList.add('gone'); video.play().catch(() => play.classList.remove('gone')); });
    video.addEventListener('play', () => play.classList.add('gone'));
    video.addEventListener('ended', () => play.classList.remove('gone'));
    return el('div', { class: 'so-reel' }, video, play, p.length ? el('span', { class: 'so-len', text: p.length }) : null);
  }
  function preview(p) {
    if (p.platform === 'reddit') {
      return el('div', { class: 'so-frame so-rd' },
        el('div', { class: 'so-rd-top' }, el('span', { class: 'so-rd-icon', text: 'r/' }), el('span', {}, el('b', { text: `r/${p.sub || '…'}` }), ' · u/you · now')),
        el('div', { class: 'so-rd-title', text: p.redditTitle || p.title }),
        p.flair ? el('span', { class: 'so-rd-flair', text: p.flair }) : null,
        el('div', { class: 'so-rd-body' }, mdLite(p.redditBody || p.caption || '')),
        el('div', { class: 'so-rd-foot', 'aria-hidden': 'true' }, el('span', { text: '⇧ Vote ⇩' }), el('span', { text: '💬 Comments' }), el('span', { text: '↗ Share' })));
    }
    if (p.format === 'text' || (!arr(p.slides).length && !p.video && !p.image)) {
      const limit = pf(p).limit; const n = [...str(p.caption)].length;
      return el('div', { class: 'so-frame so-text' }, avatar(p, p.platform !== 'instagram' && p.platform !== 'threads'),
        el('div', {}, el('div', { class: 'so-ig-name' }, handle(p), p.topic ? el('span', { class: 'so-topic', text: ` › ${p.topic}` }) : null), el('p', { text: p.caption || '' }),
          limit ? el('div', { class: `so-chars${n > limit ? ' over' : ''}`, text: `${n} / ${limit} characters on ${pf(p).name}` }) : null));
    }
    const reel = p.format === 'reel' || p.format === 'video';
    const top = el('div', { class: 'so-ig-top' }, avatar(p), el('span', {}, el('div', { class: 'so-ig-name', text: handle(p) }), reel ? el('div', { class: 'so-ig-sub', text: p.audio || 'Original audio' }) : null));
    let media;
    if (p.format === 'carousel' && arr(p.slides).length) {
      const slides = arr(p.slides);
      const strip = el('div', { class: 'so-slides', tabindex: '0', 'aria-label': `${slides.length} slides, swipe` },
        slides.map((ref, i) => el('div', { class: 'so-slide' }, isVideo(ref) ? videoBox(p, ref) : el('button', { type: 'button', 'aria-label': `Slide ${i + 1}, full size`, onclick: () => light(ref) }, img(ref, `Slide ${i + 1} of ${slides.length}`, 'so-fade')))));
      const count = el('span', { class: 'so-count', text: `1/${slides.length}` });
      const dots = el('div', { class: 'so-dots-nav', 'aria-hidden': 'true' }, slides.map((_, i) => el('i', { class: i ? null : 'on' })));
      strip.addEventListener('scroll', () => { const i = Math.round(strip.scrollLeft / Math.max(1, strip.clientWidth)); [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i)); count.textContent = `${i + 1}/${slides.length}`; }, { passive: true });
      media = [el('div', { class: 'so-media' }, strip, slides.length > 1 ? count : null), slides.length > 1 ? dots : null];
    } else if (p.video) media = el('div', { class: 'so-media' }, videoBox(p));
    else if (p.image || p.poster) media = el('div', { class: 'so-media' }, el('div', { class: 'so-slide' }, img(p.image || p.poster, '', 'so-fade')));
    const isIG = p.platform === 'instagram';
    return [el('div', { class: 'so-frame so-ig' }, top, media,
      isIG ? el('div', { class: 'so-ig-actions', 'aria-hidden': 'true' }, '♡', '💬', '↗') : null,
      el('div', { class: 'so-ig-caption' }, str(p.caption).split('\n\n').map((para, i) => el('p', {}, i === 0 && isIG ? [el('b', { text: `${handle(p)} ` }), para] : para)), p.tags ? el('p', { class: 'so-tags', text: p.tags }) : null)),
    arr(p.alsoOn).length ? el('p', { class: 'so-also', text: `Also goes on ${arr(p.alsoOn).join(' and ')}, from the same file.` }) : null];
  }

  // ---------- post page sections ----------
  const captionText = (p) => (p.tags ? `${str(p.caption)}\n\n${p.tags}` : str(p.caption));
  function postTools(p) {
    if (p.platform === 'reddit') {
      const title = p.redditTitle || p.title; const body = p.redditBody || p.caption || '';
      const submit = `https://www.reddit.com/r/${encodeURIComponent(p.sub || '')}/submit?type=TEXT&title=${encodeURIComponent(title)}`;
      return el('div', {},
        el('div', { class: 'so-tools' }, copyBtn(title, 'Copy title'), copyBtn(body, 'Copy body'),
          el('a', { class: 'btn small primary', href: submit, target: '_blank', rel: 'noopener noreferrer', text: `Open r/${p.sub || ''} ↗` }),
          el('a', { class: 'btn small', href: safeUrl(p.rulesUrl) || `https://www.reddit.com/r/${encodeURIComponent(p.sub || '')}/about/rules`, target: '_blank', rel: 'noopener noreferrer', text: 'Sub rules ↗' })),
        el('p', { class: 'so-fine', text: 'Open r/… fills in the title. The body is Markdown, so keep Reddit’s Markdown editor on and paste it, then post from your own account.' }),
        p.modMessage ? el('div', { class: 'so-mod' }, el('h4', { text: 'First, ask the mods' }),
          el('div', { class: 'so-frame so-rd' }, p.modSubject ? el('div', { class: 'so-rd-title', text: p.modSubject }) : null, el('div', { class: 'so-rd-body pre', text: p.modMessage })),
          el('div', { class: 'so-tools' }, copyBtn(p.modMessage, 'Copy note to mods'),
            el('a', { class: 'btn small', href: `https://www.reddit.com/message/compose?to=${encodeURIComponent(`/r/${p.sub}`)}&subject=${encodeURIComponent(p.modSubject || '')}&message=${encodeURIComponent(p.modMessage)}`, target: '_blank', rel: 'noopener noreferrer', text: 'Message the mods ↗' }))) : null);
    }
    const save = p.video && mediaUrl(p.video) ? el('a', { class: 'btn small', href: mediaUrl(p.video, true), download: `${p.project || 'post'}-${p.id}.mp4`, text: '⬇ Save the video' }) : null;
    const edit = statusOf(p) === 'needs_ok' ? el('button', { type: 'button', class: 'btn small', text: 'Edit the words', onclick: (e) => editWords(p, e.currentTarget.closest('section')) }) : null;
    return el('div', { class: 'so-tools' }, copyBtn(captionText(p), 'Copy caption'), edit, save,
      el('span', { class: 'faint small', text: p.video && p.by === 'Jason' ? 'Save it, then post in the app with a sound.' : `${[...captionText(p)].length} characters` }));
  }
  function editWords(p, section) {
    const area = el('textarea', { class: 'so-draft', rows: '7', 'aria-label': `The words for ${p.title}` }); area.value = str(p.caption);
    const tagsIn = el('input', { class: 'so-input', type: 'text', 'aria-label': 'Hashtags', placeholder: '#hashtags' }); tagsIn.value = str(p.tags);
    const save = el('button', { type: 'button', class: 'btn small primary', text: 'Save' });
    const cancel = el('button', { type: 'button', class: 'btn small', text: 'Cancel' });
    const before = [...section.childNodes];
    morph(() => section.replaceChildren(el('h3', { class: 'so-h', text: 'Caption' }), el('div', { class: 'so-edit' }, area, el('span', { class: 'so-label', text: 'Hashtags' }), tagsIn, el('div', { class: 'so-tools' }, save, cancel))));
    setTimeout(() => area.focus(), 60);
    cancel.addEventListener('click', () => morph(() => section.replaceChildren(...before)));
    save.addEventListener('click', async () => {
      const caption = area.value.trim(); const tags = tagsIn.value.trim();
      if (!caption) { toast('The words can’t be empty.'); return; }
      const ok = await send(`social:edit:${p.id}`, `Social Hub post, new words: ${tagLine(p)}`, `${caption}${tags !== str(p.tags) ? `\n\nHashtags: ${tags}` : ''}`, { btn: save, okText: 'Saved. Muse OS puts these words on the post.' });
      if (ok) { editHere.set(p.id, { caption, tags, editedAt: new Date().toISOString() }); paint(true); }
    });
  }
  function detailsFor(p) {
    const rows = []; const line = (shown, c) => el('div', { class: 'so-mline' }, el('p', { class: 'so-v', text: shown }), c ? copyBtn(c) : null);
    if (p.topic) rows.push(el('li', {}, el('span', { class: 'so-k', text: 'Topic' }), line(p.topic, p.topic), el('p', { class: 'so-fine', text: p.by === 'Buffer' ? 'Set in Buffer’s Topic field, so it goes out with the post.' : 'Threads takes one topic per post.' })));
    const alt = typeof p.alt === 'string' ? [p.alt] : arr(p.alt).filter(Boolean);
    if (alt.length) rows.push(el('li', {}, el('span', { class: 'so-k', text: alt.length > 1 ? 'Alt text, one per slide' : 'Alt text' }), alt.map((a, i) => line(alt.length > 1 ? `${i + 1}. ${a}` : a, a)),
      el('p', { class: 'so-fine', text: p.platform === 'instagram' ? 'In Instagram: Advanced settings › Accessibility › Write alt text.' : 'It helps people using screen readers, and search.' })));
    if (p.location) rows.push(el('li', {}, el('span', { class: 'so-k', text: 'Location' }), line(p.location, p.location)));
    const tt = p.tiktok; if (tt && (tt.caption || tt.tags)) { const t = [tt.caption, tt.tags].filter(Boolean).join('\n\n'); rows.push(el('li', {}, el('span', { class: 'so-k', text: 'On TikTok' }), line(t, t), tt.note ? el('p', { class: 'so-fine', text: tt.note }) : null)); }
    const yt = p.shorts; if (yt && (yt.title || yt.description)) rows.push(el('li', {}, el('span', { class: 'so-k', text: 'On YouTube Shorts' }), yt.title ? line(`Title: ${yt.title}`, yt.title) : null, yt.description ? line(yt.description, yt.description) : null, yt.tags ? line(`Tags: ${yt.tags}`, yt.tags) : null, yt.playlist ? el('p', { class: 'so-fine', text: `Add it to the playlist “${yt.playlist}”.` }) : null));
    return rows.length ? el('ul', { class: 'so-meta' }, rows) : null;
  }
  function picturesFor(p) {
    const imgs = arr(p.images);
    return el('div', {}, el('div', { class: 'so-pics' }, imgs.map((ref, i) => (isVideo(ref) ? el('div', { class: 'so-pic-v' }, videoBox(p, ref)) : el('button', { type: 'button', 'aria-label': `Picture ${i + 1}, full size`, onclick: () => light(ref) }, img(ref, `Picture ${i + 1} of ${imgs.length}`, 'so-fade'))))),
      el('div', { class: 'so-tools' }, imgs.map((ref, i) => (mediaUrl(ref) ? el('a', { class: 'btn small', href: mediaUrl(ref, true), download: '', text: `⬇ ${i + 1}` }) : null)), el('span', { class: 'faint small', text: str(p.imagesNote) || 'Tap one to see it big.' })));
  }
  function convo(p) {
    const fixed = arr(p.conversation);
    const hubSent = arr(data && data.sent).filter((s) => s.post === p.id).map((s) => ({ at: ms(s.at), kind: s.kind, text: s.text, state: s.state, note: s.note, doneAt: s.doneAt, files: s.files, pics: arr(s.notePictures) }));
    const site = TAPS.filter((r) => tapIds(r.item).includes(p.id) && ['ok', 'changes', 'posted', 'edit', 'skip'].includes(tapKind(r.item))).map((r) => ({ at: ms(r.at), kind: tapKind(r.item), text: r.text, state: r.state || 'sent', note: r.note, doneAt: r.answeredAt, files: arr(r.pictures).length, pics: [], site: true }));
    const mine = [...hubSent, ...site].sort((a, b) => a.at - b.at);
    if (!fixed.length && !mine.length) return el('p', { class: 'faint', text: 'No comments yet. OK it or ask for changes, and the conversation shows up here.' });
    const KIND = { ok: 'OK', changes: 'Changes', posted: 'Posted', edit: 'New words', skip: 'Skip', 'ok-batch': 'OK' };
    const msg = (who, at, text, pics, cls = '') => el('li', { class: `so-msg ${cls}` }, el('div', { class: 'so-msg-head' }, el('span', { class: 'so-who', text: who }), el('span', { text: at })), el('div', { class: 'so-msg-body' }, str(text).split('\n\n').map((t) => el('p', { text: t }))),
      pics && pics.length ? el('div', { class: 'so-pics' }, pics.map((ref) => el('button', { type: 'button', onclick: () => light(ref) }, img(ref, '', 'so-fade')))) : null);
    return el('ol', { class: 'so-convo' },
      fixed.map((m) => msg(m.who === 'claude' ? '🤖 Muse OS' : 'You', str(m.at), m.text, m.pictures, m.who === 'claude' ? 'os' : '')),
      mine.flatMap((s) => [
        el('li', { class: `so-msg you${s.state === 'sent' ? ' pending' : ''}` }, el('div', { class: 'so-msg-head' }, el('span', { class: 'so-who', text: 'You' }), el('span', { text: clock(s.at) }), el('span', { class: 'so-tag', text: KIND[s.kind] || 'Note' })),
          el('div', { class: 'so-msg-body' }, el('p', { text: s.text || (s.kind === 'ok' ? 'OK to post.' : 'See what I added.') }), s.files ? el('p', { class: 'faint small', text: `📎 ${s.files} attached` }) : null),
          progress(s)),
        s.state === 'done' && s.note ? msg('🤖 Muse OS', s.doneAt ? clock(s.doneAt) : 'Done', s.note, s.pics, 'os done') : null]));
  }
  // Sent 8:21 → Working → Done 8:24, so he knows he's been heard.
  const progress = (s) => el('p', { class: 'hub-steps' }, [['Sent', clock(s.at), true], ['Working', '', s.state === 'working' || s.state === 'done'], ['Done', s.doneAt ? clock(s.doneAt) : '', s.state === 'done']].map(([l, t, on], i) => el('span', { class: on ? 'on' : '' }, i ? ' → ' : '', `${l}${t ? ` ${t}` : ''}`)));
  function stateNote(p) {
    const st = statusOf(p); const d = (v) => new Date(ms(v)).toLocaleDateString([], { month: 'short', day: 'numeric' });
    if (st === 'posted') return el('p', { class: 'so-note ok' }, `✅ Posted${p.postedAt ? ` ${d(p.postedAt)}` : ''}. `, safeUrl(p.postedUrl) ? el('a', { href: p.postedUrl, target: '_blank', rel: 'noopener noreferrer', text: 'See it ↗' }) : null, p.results ? ` 📈 ${p.results}` : '');
    if (pastDue(p)) return el('p', { class: 'so-note', text: `⏰ This was due ${d(p.date)} and there is no sign it posted. It is not scheduled anymore; Muse OS has to rebook it or say what happened.` });
    if (st === 'approved' || st === 'scheduled') return el('p', { class: 'so-note ok', text: `✅ ${st === 'scheduled' ? 'Scheduled' : 'You OK’d this'}${p.okAt ? ` (OK’d ${d(p.okAt)})` : ''}. ${p.by === 'Jason' ? 'It’s yours to post when it’s due.' : `${p.by || 'Onyx'} posts it when it’s due.`}${p.note ? ` ${p.note}` : ''}` });
    if (st === 'skipped') return el('p', { class: 'so-note', text: `Skipped${p.skipNote ? `: ${p.skipNote}` : '.'}` });
    return p.note ? el('p', { class: 'so-note', text: p.note }) : null;
  }
  function skipNote(p) {
    if (!p.batch || !batchOpen(p) || grouped(p)) return null;
    return el('div', { class: 'so-skipnote' }, el('span', { text: p.skip ? 'Skipped: it stays out.' : weekCardOnId(p.batch) ? 'Part of your week: OK it with the others on To OK.' : staleCardOnId(p.batch) ? 'Part of an earlier week: it waits with the others on To OK.' : 'Part of a batch. OK it here.' }),
      el('button', { type: 'button', class: 'so-chipbtn', 'aria-pressed': String(Boolean(p.skip)), text: p.skip ? 'Undo skip' : 'Skip this one', onclick: () => toggleSkip(p) }));
  }
  function actions(p) {
    const st = statusOf(p); const s = sentFor(p);
    const changes = el('button', { type: 'button', class: 'btn', text: 'Ask for changes', onclick: () => askChanges(p) });
    const openSibs = grouped(p) ? siblings(p).filter((x) => batchOpen(x) && included(x)) : [];
    if (openSibs.length) {
      return [el('button', { type: 'button', class: 'btn primary', text: openSibs.length > 1 ? `OK ✓ (${openSibs.length} outlets)` : `OK ✓ (${pf(openSibs[0]).name})`, onclick: () => askOk(p, openSibs) }), changes,
        el('p', { class: 'so-actnote', text: 'One OK for every ticked outlet. Each goes out at its own time.' })];
    }
    if (['approved', 'scheduled', 'posted', 'skipped', 'dropped'].includes(st) || (s && s.kind === 'ok' && openSent(s))) {
      const mine = p.by === 'Jason' && (st === 'approved' || st === 'scheduled') && !postedSent(p);
      return [mine ? el('button', { type: 'button', class: 'btn primary', text: 'I posted it ✓', onclick: () => askPosted(p) }) : el('button', { type: 'button', class: 'btn primary', text: '‹ All posts', onclick: back }), changes,
        el('p', { class: 'so-actnote', text: st === 'posted' ? 'Posted.' : st === 'skipped' ? 'Skipped. Ask for changes to bring it back.' : st === 'approved' || st === 'scheduled' ? 'OK’d. It goes out when it’s due.' : 'OK sent. Muse OS marks it for posting.' })];
    }
    return [el('button', { type: 'button', class: 'btn primary', text: 'OK ✓', onclick: () => askOk(p, [p]) }), changes,
      el('p', { class: 'so-actnote', text: p.by === 'Jason' ? 'Your OK marks it ready. You post it yourself.' : `${p.by || 'Onyx'} posts it only after your OK.` })];
  }
  function page(p) {
    const [label, tone] = status(p);
    const facts = [['Platform', `${pf(p).name}${p.platform === 'reddit' && p.sub ? ` · r/${p.sub}` : ''}`], ['Account', p.platform === 'reddit' ? p.account || 'Your Reddit account' : p.account || '—'], ['Goes out', whenText(p)], ['Who posts', p.by === 'Jason' ? 'You' : p.by || 'Onyx']];
    const sec = (title, body) => (body ? el('section', { class: 'so-sec' }, el('h3', { class: 'so-h', text: title }), body) : null);
    const outlets = grouped(p) ? el('div', { class: 'so-outlet-list' }, siblings(p).map((x) => el('div', { class: 'so-outlet-row' }, outletChip(x), x.id === p.id ? el('span', { class: 'faint small', text: 'This caption' }) : el('button', { type: 'button', class: 'btn small', text: 'Its caption ›', onclick: () => openPost(x.id) })))) : null;
    const src = safeUrl(data && data.source);
    return el('article', { class: 'so-page', style: `view-transition-name: so-${vt(p.group || p.id)}` },
      el('div', { class: 'so-bar' }, el('button', { type: 'button', class: 'so-back', text: '‹ Posts', onclick: back }), el('span', { class: 'faint small', text: p.projectName || p.project || '' })),
      el('header', { class: 'so-head' }, el('div', { class: 'so-row-top' }, pill(label, tone), pill(formatLabel(p))), el('h2', { class: 'so-title', text: p.title }),
        el('ul', { class: 'so-facts' }, facts.map(([k, v]) => el('li', {}, el('span', { text: k }), el('b', { text: v })))), stateNote(p), skipNote(p)),
      outlets ? sec('Outlets', [outlets, el('p', { class: 'so-fine', text: 'Untick one to leave it out. The same post goes to each ticked outlet at its own time.' })]) : null,
      sec('Preview', preview(p)),
      arr(p.missing).length ? el('p', { class: 'so-note' }, `Some of this post’s pictures or video stay on claude.ai. `, src ? el('a', { href: `${src}#${encodeURIComponent(p.id)}`, target: '_blank', rel: 'noopener noreferrer', text: 'See them there ↗' }) : null) : null,
      sec(p.platform === 'reddit' ? 'Post it' : 'Caption', postTools(p)),
      sec('Details', detailsFor(p)),
      arr(p.images).length ? sec('Pictures to add', picturesFor(p)) : null,
      arr(p.notes).length ? sec('What to check', el('ul', { class: 'so-points' }, arr(p.notes).map((n) => el('li', { text: n })))) : null,
      sec('Replies', repliesFor(p)),
      sec('Comments', convo(p)),
      el('div', { class: 'so-actions' }, actions(p)));
  }

  // ---------- sheets: OK, changes, posted ----------
  let sheet = null;
  function ask({ title, body, go, text, placeholder, pictures, job }) {
    closeSheet(true);
    const ta = text ? el('textarea', { maxlength: '3000', placeholder: placeholder || '' }) : null;
    const pics = []; const thumbs = el('div', { class: 'so-attach' });
    const err = el('p', { class: 'err', hidden: true });
    const goBtn = el('button', { type: 'button', class: 'btn primary', text: go });
    const cancel = el('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: () => closeSheet() });
    const input = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    const add = async (files) => {
      for (const f of [...files].slice(0, 4 - pics.length)) {
        if (!/^image\//.test(f.type)) continue;
        try { const s = await shrink(f); pics.push(s); thumbs.append(el('span', { class: 'so-att' }, el('img', { src: s.preview, alt: '' }))); } catch { err.textContent = 'That picture didn’t work. Try another.'; err.hidden = false; }
      }
    };
    input.addEventListener('change', () => { add(input.files); input.value = ''; });
    const box = el('div', { class: 'scrim', id: 'so-sheet' }, el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('h2', { text: title }), el('p', { text: body }), ta,
      pictures ? el('div', { class: 'sheet-tools' }, el('button', { type: 'button', class: 'chipbtn', onclick: () => input.click() }, el('span', { text: '📎' }), 'Add pictures'), el('span', { class: 'faint', text: 'or paste one' }), input) : null,
      pictures ? thumbs : null, err, el('div', { class: 'row' }, cancel, goBtn)));
    box.addEventListener('click', (e) => { if (e.target === box) closeSheet(); });
    if (pictures) box.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); add(f); } });
    goBtn.addEventListener('click', async () => {
      const words = ta ? ta.value.trim() : '';
      if (text === 'required' && !words && !pics.length) { err.textContent = 'Write what should change first, or add a picture.'; err.hidden = false; return; }
      const ok = await job(goBtn, words, pics.map((x) => ({ data: x.data })));
      if (ok) closeSheet();
    });
    document.body.append(box); sheet = box;
    (ta || goBtn).focus({ preventScroll: true });
  }
  function closeSheet(now = false) {
    const box = sheet; sheet = null; if (!box) return;
    if (now || calm()) { box.remove(); return; }
    box.classList.add('closing'); setTimeout(() => box.remove(), 190);
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (sheet) closeSheet(); else if ($('#so-light')) closeLight(); } });
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const k = Math.min(1, 1600 / Math.max(im.naturalWidth || 1, im.naturalHeight || 1));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
      const data64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
      return { data: data64, preview: URL.createObjectURL(blob) };
    } finally { URL.revokeObjectURL(url); }
  }
  function askOk(p, list) {
    const many = list.length > 1;
    ask({
      title: many ? `OK “${groupTitle(p)}” on ${list.map((x) => pf(x).name).join(' and ')}?` : `OK “${p.title}”?`,
      body: many ? `${list.map((x) => `${pf(x).name} ${x.account || ''} (${whenText(x)})`).join(', ')}. Each goes out at its time, exactly as shown.`
        : p.by === 'Jason' ? `It’s marked ready for you to post (${whenText(p)}).` : `${p.by || 'Onyx'} posts it on ${pf(p).name} ${p.account || ''} (${whenText(p)}), exactly as shown.`,
      go: 'OK ✓',
      job: (btn) => send(`social:ok:${list.map((x) => x.id).join(',')}`.slice(0, 160), `Social Hub OK: ${list.map(tagLine).join(' + ')}`, 'OK to post ✓', { btn, okText: 'OK sent. Muse OS marks it for posting.' }),
    });
  }
  function askChanges(p) {
    ask({
      title: `Changes on “${p.title}”`, body: 'New words, another slide or day, skip it, or a question. Muse OS answers on the post.',
      go: 'Send to Muse OS', text: 'required', pictures: true, placeholder: 'What should change?',
      job: (btn, words, pictures) => send(`social:changes:${p.id}`, `Social Hub changes: ${tagLine(p)}`, words || 'See the pictures.', { btn, pictures, okText: 'Sent. Muse OS answers on the post.' }),
    });
  }
  function askPosted(p) {
    ask({
      title: `Posted “${p.title}”?`, body: 'Paste the link if you have it (optional). Muse OS marks it posted and checks on it later.',
      go: 'I posted it', text: 'optional', placeholder: 'https://…',
      job: (btn, link) => send(`social:posted:${p.id}`, `Social Hub posted: ${tagLine(p)}`, `I posted it ✓${link ? ` ${link}` : ''}`, { btn, okText: 'Nice! Muse OS marks it posted.' }),
    });
  }

  // ---------- lightbox ----------
  function light(ref) {
    const src = mediaUrl(ref); if (!src) return;
    const i = el('img', { src, alt: '' });
    const box = el('div', { class: 'lightbox', id: 'so-light', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Picture, full size', onclick: closeLight }, i);
    i.addEventListener('load', () => i.classList.add('in'), { once: true });
    document.body.append(box);
  }
  function closeLight() { const b = $('#so-light'); if (!b) return; if (calm()) { b.remove(); return; } b.classList.add('closing'); setTimeout(() => b.remove(), 190); }

  // ---------- the tab ----------
  const vt = (id) => { let h = 5381; for (const ch of str(id)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0; return h.toString(36); };
  const VIEWS = [['needs', 'To OK'], ['replies', 'Replies'], ['week', 'Week'], ['all', 'All'], ['posted', 'Posted']];
  // ---------- Accounts (separate mirror, so a failed refresh never hides posts) ----------
  const networks = ['instagram', 'facebook', 'youtube', 'tiktok'];
  const priorities = [
    ['error', 'Needs a look'], ['waiting', 'Waiting on a step'], ['running', 'Being worked on'],
    ['live', 'All set'], ['later', 'Later'],
  ];
  const labels = { error: 'Error', waiting: 'Waiting', running: 'Running', live: 'Live', later: 'Later' };
  const owner = (a) => a.who === 'moo' ? 'You' : a.who === 'agent' ? 'Agent' : '';
  const expanded = new Set(); // the board starts closed: it is a reference, not the front door
  let accounts, accountsTag = '', accountsProblem = '', fetchingAccounts = false;

  function signal(a, title) {
    const text = [title, labels[a.light], a.light === 'waiting' && owner(a)].filter(Boolean).join(' · ');
    return el('span', { class: 'ac-light ac-' + a.light, role: 'img', 'aria-label': text, title: text },
      { error: '!', live: '✓', running: '•••', waiting: owner(a) || '…', later: '–' }[a.light]);
  }

  // Closed content stays in the grid for the height transition, but out of focus and the accessibility tree.
  function disclosure(key, cls, heading, body) {
    const open = expanded.has(key);
    const fold = el('div', { class: 'ac-fold', inert: !open }, el('div', {}, body));
    const btn = el('button', { type: 'button', class: cls, 'aria-expanded': String(open), onclick: () => {
      if (expanded.has(key)) expanded.delete(key); else expanded.add(key);
      btn.setAttribute('aria-expanded', String(expanded.has(key)));
      fold.inert = !expanded.has(key);
    } }, heading, el('span', { class: 'ac-chev', 'aria-hidden': 'true' }, '›'));
    return [btn, fold];
  }

  function accountDetail(a) {
    const network = pf(a).name;
    const url = safeUrl(a.url);
    return el('div', { class: 'ac-detail' },
      el('div', { class: 'ac-label' }, signal(a, network), el('b', {}, network),
        url ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, a.handle || 'Profile ↗') : a.handle),
      a.alert && el('strong', { class: 'ac-alert' }, a.alert),
      a.line, a.next && el('div', {}, el('b', {}, owner(a) || 'Next'), ' · ', a.next),
      a.step && el('small', {}, 'Muse Hub · ', a.step));
  }

  function accountRow(page, status) {
    const slots = networks.map((platform) => page.platforms.find((a) => a.platform === platform) || { platform, light: 'later' });
    const heading = [
      el('span', { class: 'ac-page' }, el('b', {}, page.emoji, ' ', page.name), el('small', {}, page.group)),
      slots.map((a) => signal(a, pf(a).name)),
    ];
    return el('div', { class: 'ac-row' + (status === 'error' ? ' ac-glow' : ''), style: `view-transition-name: ac-${vt(page.id)}` },
      disclosure('page:' + page.id, 'ac-grid', heading,
        el('div', { class: 'ac-info' }, page.line, slots.map(accountDetail))));
  }

  function accountBoard() {
    const section = el('section', { class: 'ac-board', 'aria-label': 'Accounts' });
    const content = el('div', { class: 'ac-content' });
    const [toggle, fold] = disclosure('board', 'ac-toggle',
      [el('span', {}, '📡 Accounts'), ms(accounts?.at) > 0 && el('small', {}, 'Updated ', whenShort(accounts.at))], content);
    section.append(el('h2', { class: 'hub-h2' }, toggle));
    if (accountsProblem) section.append(el('div', { class: 'ac-alert', role: 'status' }, accountsProblem));
    if (!accounts) {
      if (!accountsProblem) content.append(skeleton());
      section.append(fold);
      return section;
    }

    const { pages, running } = accounts;
    if (!pages.length && !running.length) {
      content.append(el('small', {}, 'No accounts yet.'));
      section.append(fold);
      return section;
    }
    const groups = new Map(priorities.map(([key]) => [key, []]));
    const steps = new Map();
    const totals = { live: 0, running: 0, error: 0, waiting: 0, later: 0 };
    let yours = 0, agents = 0;
    for (const page of [...pages].sort((a, b) => a.rank - b.rank)) {
      const priority = priorities.find(([key]) => page.platforms.some((a) => a.light === key));
      groups.get(priority ? priority[0] : 'later').push(page);
      for (const a of page.platforms) {
        totals[a.light]++;
        if (a.light !== 'waiting') continue;
        if (a.who === 'agent') agents++;
        if (a.who !== 'moo') continue;
        yours++;
        const next = a.next || [page.name, pf(a).name, a.line].filter(Boolean).join(' · ');
        steps.set(next, (steps.get(next) || 0) + 1);
      }
    }
    const errors = totals.error + running.filter((job) => job.light === 'error').length;
    const unassigned = totals.waiting - yours - agents;
    section.append(el('div', { class: 'ac-summary', role: 'status' },
      el('b', { class: errors ? 'ac-alert' : '' }, errors ? errors + (errors === 1 ? ' error. ' : ' errors. ') : 'Nothing is broken. '),
      [totals.live + ' channels live', yours + ' account steps waiting on you', agents && agents + ' waiting on an agent',
        unassigned && unassigned + ' waiting', totals.running + ' channels in progress'].filter(Boolean).join(' · ')));

    section.append(fold);
    if (steps.size) content.append(el('div', { class: 'ac-steps' },
      el('h3', {}, 'Account steps, in order'),
      el('ol', {}, [...steps].sort((a, b) => b[1] - a[1]).map(([next, count]) =>
        el('li', {}, el('span', {}, next), el('small', {}, count, count === 1 ? ' account' : ' accounts'))))));
    for (const [key, title] of priorities) {
      const rows = groups.get(key);
      if (!rows.length) continue;
      content.append(el('div', { class: 'ac-group' },
        el('div', { class: 'ac-grid ac-columns' }, el('h3', {}, title),
          ['IG', 'FB', 'YT', 'TT'].map((abbr, i) => el('abbr', { title: PF[networks[i]].name }, abbr))),
        rows.map((p) => accountRow(p, key))));
    }
    if (running.length) content.append(el('div', { class: 'ac-jobs' }, el('h3', {}, 'Running now'),
      el('div', { class: 'ac-strip' }, running.map((job) =>
        el('div', { class: 'ac-job' + (job.light === 'error' ? ' ac-glow' : '') },
          disclosure('job:' + job.id, 'ac-label', [signal(job, job.name), job.emoji, ' ', job.name], el('small', {}, job.line)))))));
    return section;
  }

  async function loadAccounts() {
    const h = host();
    if (!h || fetchingAccounts) return;
    fetchingAccounts = true;
    const r = await h.api('accounts', { headers: accountsTag ? { 'if-none-match': accountsTag } : {} });
    fetchingAccounts = false;
    if (r.status === 304 && !accountsProblem) return;
    const before = accountsProblem;
    accountsProblem = '';
    if (r.status === 200 && r.data?.accounts) {
      accounts = r.data.accounts;
      // A paused agent is not a broken account: a "usage limit" alert means Muse OS stopped, not the platform.
      for (const pg of accounts.pages || []) for (const a of pg.platforms || []) {
        if (a.light === 'error' && /usage limit/i.test(a.alert || '')) { a.light = 'waiting'; a.alert = ''; a.line = `${a.line ? `${a.line} ` : ''}Paused: the agent hit its usage limit. The account itself is fine.`; }
      }
      // A job whose own line says the last post landed is not an error either, and a retired tool is not a job.
      accounts.running = (accounts.running || []).filter((j) => !/^retired/i.test(j.line || '')).map((j) => (j.light === 'error' && /landed|posted/i.test(j.line || '') ? { ...j, light: 'running' } : j));
      accountsTag = r.etag || '';
    } else if (r.status !== 304) {
      if (r.status === 401) { accounts = null; accountsTag = ''; }
      accountsProblem = accounts ? 'Refresh failed. Showing the last update.' : 'Accounts unavailable. Retrying in a minute.';
      if (before === accountsProblem) return;
    }
    if ($('.ac-board')) morph(() => $('.ac-board')?.replaceWith(accountBoard()));
    if (window.MuseHub && window.MuseHub.buildsChanged) window.MuseHub.buildsChanged();
  }

  function listView() {
    const live = P.filter(inProject);
    const needs = collapse(live.filter(needsYou).sort(byDate));
    const weeks = batchesNow(); const weekCards = weeks.filter(([id, l]) => weekCardOn(id, l)); const staleCards = weeks.filter(([id, l]) => staleCardOn(id, l));
    const waitingReplies = newReplies();
    const counts = { needs: needs.length + weekCards.length + staleCards.length, replies: waitingReplies.length };
    const names = new Map(); for (const p of P) if (p.project) names.set(p.project, p.projectName || p.project);
    if (project !== 'all' && !names.has(project)) project = 'all';
    const lv = data && data.live && data.live.state === 'working' ? el('p', { class: 'so-live' }, el('span', { class: 'dot live' }), `Muse OS is working${data.live.what ? `: ${data.live.what}` : ''}`) : null;
    const seg = el('div', { class: 'so-seg', role: 'tablist', 'aria-label': 'Social views' }, VIEWS.map(([id, label]) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(view === id), class: 'so-segb', onclick: () => { view = id; remember(); paint(true); } }, label, counts[id] ? el('span', { class: 'so-segn', text: String(counts[id]) }) : null)));
    const chips = names.size > 1 ? el('div', { class: 'so-chips' }, [['all', 'All projects'], ...names].map(([id, name]) => el('button', { type: 'button', 'aria-pressed': String(project === id), text: name, onclick: () => { project = id; remember(); paint(true); } }))) : null;
    let body;
    if (view === 'needs') {
      const waiting = collapse(live.filter((p) => !needsYou(p) && openSent(sentFor(p))));
      const nudge = waitingReplies.length ? el('ul', { class: 'so-posts' }, el('li', {}, el('button', { type: 'button', class: 'so-row needs', onclick: () => { view = 'replies'; remember(); paint(true); } },
        el('span', { class: 'so-thumb text', 'aria-hidden': 'true', text: '💬' }), el('span', { class: 'so-row-main' }, el('span', { class: 'so-row-title', text: `${waitingReplies.length} ${waitingReplies.length === 1 ? 'comment' : 'comments'} to answer` }), el('span', { class: 'so-row-sub', text: 'Drafted in your voice, ready to copy' })), el('span', { class: 'chev', 'aria-hidden': 'true', text: '›' })))) : null;
      body = [...weekCards.map(([id, l]) => batchCard(id, l)), nudge, ...(needs.length ? group('Waiting on you', needs, needs.length) : weekCards.length || staleCards.length ? [] : [empty('All caught up ✨', 'Nothing needs your OK right now.')]), ...(staleCards.length ? [el('h3', { class: 'so-group', text: 'Left over from earlier weeks' }), ...staleCards.map(([id, l]) => batchCard(id, l, true))] : []), ...(waiting.length ? group('Sent to Muse OS', waiting) : [])];
    } else if (view === 'replies') {
      const answered = allReplies().filter((r) => replyState(r) !== 'new' && (project === 'all' || !r.project || r.project === project)).sort((a, b) => ms(b[`${replyState(b)}At`] || b.at) - ms(a[`${replyState(a)}At`] || a.at)).slice(0, 20);
      const open = waitingReplies.slice().sort((a, b) => ms(a.at) - ms(b.at));
      body = [...(open.length ? [el('h3', { class: 'so-group' }, 'To answer', el('span', { class: 'so-n', text: String(open.length) })), el('ul', { class: 'so-replies' }, open.map((r, i) => replyCard(r, i === 0 ? 'Copy reply, tap Open, paste it under their comment and post. Then tap Replied ✓ here.' : null)))]
        : [empty('No comments waiting ✨', 'When someone comments on a post, it shows up here with a reply drafted in your voice.')]),
      ...(answered.length ? [el('h3', { class: 'so-group', text: 'Answered' }), el('ul', { class: 'so-replies' }, answered.map((r) => replyCard(r)))] : [])];
    } else if (view === 'week') {
      const t = todayKey(); const days = Array.from({ length: 7 }, (_, i) => addDays(weekMonday(), i));
      const units = collapse(live.filter((p) => !['skipped', 'dropped'].includes(statusOf(p)) && !(p.skip && statusOf(p) !== 'posted')).sort(byDate));
      body = days.flatMap((d) => { const items = units.filter((p) => p.date === d); return [el('h3', { class: `so-group${d === t ? ' today' : ''}`, text: d === t ? `Today · ${dayLabel(d)}` : dayLabel(d) }), items.length ? listOf(items) : el('p', { class: 'so-emptyday', text: 'Nothing going out' })]; });
      const later = units.filter((p) => p.date && p.date > days[6]); const undated = units.filter((p) => !p.date && statusOf(p) !== 'posted');
      const earlier = units.filter((p) => p.date && p.date < days[0] && statusOf(p) !== 'posted');
      if (later.length) body.push(...group('Later', later)); if (undated.length) body.push(...group('No day yet', undated)); if (earlier.length) body.push(...group('Earlier · still open', earlier));
    } else if (view === 'posted') {
      const done = collapse(live.filter((p) => statusOf(p) === 'posted').sort((a, b) => ms(b.postedAt) - ms(a.postedAt)));
      body = done.length ? group('Posted', done) : [empty('Nothing posted yet', 'Posts show up here with their link once they’re up.')];
    } else {
      const openAll = live.filter((p) => !['posted', 'skipped', 'dropped'].includes(statusOf(p)));
      const late = collapse(openAll.filter((p) => pastDue(p)).sort(byDate));
      const open = collapse(openAll.filter((p) => !pastDue(p) && !p.skip).sort(byDate));
      const skipped = live.filter((p) => ['skipped', 'dropped'].includes(statusOf(p)) || (p.skip && statusOf(p) !== 'posted'));
      body = [...(late.length ? group('Past due · no sign it posted', late) : []), ...group('Coming up', open), ...(skipped.length ? group('Set aside', skipped) : [])];
    }
    return el('div', { class: 'so-in' },
      accountBoard(),
      el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2', text: counts.needs ? `To OK · ${counts.needs}` : '📣 Social' }), el('span', { class: 'faint small', text: data && data.at ? `mirrored ${whenShort(data.at)}${Date.now() - ms(data.at) > 864e5 ? ' · that copy is stale' : ''}` : '' })),
      lv, tellBox(), el('div', { class: 'so-nav' }, seg, chips), el('div', { class: 'so-view' }, body),
      el('p', { class: 'foot', text: 'The same posts as the Social Hub on claude.ai, so it works from your work PC too. Nothing posts without your OK; your taps go to Muse OS through your vault.' }));
  }
  function tellBox() {
    const wrap = el('div', { class: 'hub-note-box so-tell' });
    const ta = el('textarea', { rows: '1', maxlength: '3000', placeholder: '💭 Tell Muse OS about the posts…', 'aria-label': 'Tell Muse OS anything about the posts' });
    const go = el('button', { type: 'button', class: 'btn primary small', text: 'Send' });
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`; });
    const pics = window.MuseUI && window.MuseUI.pictureField ? window.MuseUI.pictureField(ta, wrap) : null; // Ctrl+V or drop a picture in
    go.addEventListener('click', async () => { const w = ta.value.trim(); const n = pics ? pics.count() : 0; if (!w && !n) { ta.focus(); return; } ta.readOnly = true; const ok = await send('social:note', '💭 Social Hub (the Social tab at muselabs.app)', w, { btn: go, okText: n ? 'Sent, pictures too. Muse OS answers in your inbox.' : 'Sent. Muse OS answers in your inbox.', pictures: n ? pics.take() : [] }); ta.readOnly = false; if (ok) { ta.value = ''; if (pics) pics.clear(); go.disabled = false; go.textContent = 'Send'; } });
    wrap.append(ta, go);
    return pics ? el('div', { class: 'hub-note-field' }, wrap, pics.row) : wrap;
  }
  function skeleton() { return el('div', { class: 'hub-skel so-in', 'aria-hidden': 'true' }, [0, 1, 2, 3].map(() => el('div', { class: 'hub-card shimmer' }, el('i'), el('i'), el('i')))); }

  function openPost(id) {
    if (!byId(id)) return;
    if (!openId) listY = scrollY;
    openId = id; paint(true);
    scrollTo({ top: Math.max(0, ($('#view-social')?.getBoundingClientRect().top || 0) + scrollY - 60), behavior: 'instant' });
  }
  function back() {
    for (const v of document.querySelectorAll('#view-social video')) { try { v.pause(); } catch { /* fine */ } }
    openId = null; paint(true);
    scrollTo({ top: listY, behavior: 'instant' });
  }

  // Draws the tab. Only when something changed; a change morphs (View Transitions), never a jump. A playing video or
  // a half-written reply is never pulled out from under him.
  let painted = ''; let queued = false;
  function morph(fn) {
    const view = $('#view-social');
    if (!calm() && view && !view.hidden && document.startViewTransition) {
      // The other mirror can arrive mid-transition. Its update supersedes the first animation.
      try { document.startViewTransition(fn).ready?.catch(() => {}); return; } catch { /* plain */ }
    }
    fn();
  }
  function paint(force = false) {
    const box = $('#view-social'); if (!box) return;
    P = posts(); TAPS = siteTaps();
    paintBadge();
    const sig = JSON.stringify([data && data.at, P.length, view, project, openId, TAPS.map((r) => [r.id, r.state, r.note]), [...skipHere], [...editHere.keys()], [...replyHere], todayKey(), loadProblem, etag]);
    if (!force && sig === painted && box.firstElementChild) return;
    const busy = (box.contains(document.activeElement) && /^(TEXTAREA|INPUT)$/.test(document.activeElement.tagName) && document.activeElement.value.trim()) || box.querySelector('.hub-att.on');
    const playing = [...box.querySelectorAll('video')].some((v) => !v.paused);
    if (!force && (busy || playing)) { queued = true; return; }
    painted = sig;
    const build = () => {
      if (!data) return el('div', { class: 'so-in' }, !openId && accountBoard(), loadProblem ? empty('Can’t load the posts right now', loadProblem) : skeleton());
      const p = openId && byId(openId);
      if (openId && !p) openId = null;
      return p ? page(p) : listView();
    };
    morph(() => box.replaceChildren(build()));
  }
  // The count on the Social tab pops in and shrinks away (css: .seg-new, .closing); it hangs off the label, so it
  // never moves a tab. While it shrinks away it keeps the number it had.
  function paintBadge() {
    const b = $('#social-new'); if (!b) return;
    const n = needsCount();
    if (n) {
      clearTimeout(b.hideTimer); b.classList.remove('closing'); b.hidden = false;
      const text = n > 9 ? '9+' : String(n); // (over 9 it reads 9+, so it always fits in its tab)
      if (b.textContent !== text) b.textContent = text;
    } else if (!b.hidden && !b.classList.contains('closing')) {
      if (calm()) { b.hidden = true; return; }
      b.classList.add('closing');
      b.hideTimer = setTimeout(() => { b.classList.remove('closing'); b.hidden = true; }, 190);
    }
  }
  document.addEventListener('focusout', () => { if (queued) { queued = false; setTimeout(() => paint(), 0); } });
  document.addEventListener('pause', () => { if (queued) { queued = false; paint(); } }, true);

  async function load() {
    const h = host(); if (!h) return;
    const r = await h.api('social', { headers: etag ? { 'if-none-match': etag } : {} });
    if (r.status === 304) return;
    if (r.status === 200 && r.data) {
      etag = r.etag || '';
      loadProblem = '';
      data = r.data.social || { posts: [], replies: [], sent: [] };
      // What he just did shows until the mirror has caught up.
      for (const [id, e] of editHere) { const p = arr(data.posts).find((x) => x.id === id); if (p && (str(p.caption) === e.caption || ms(p.editedAt) >= ms(e.editedAt))) editHere.delete(id); }
      for (const [id, v] of skipHere) { const p = arr(data.posts).find((x) => x.id === id); if (p && Boolean(p.skip) === v) skipHere.delete(id); }
      for (const [id, v] of replyHere) { const x = arr(data.replies).find((y) => y.id === id); if (x && x.state === v.state) replyHere.delete(id); }
      paint();
      if (window.MuseHub && window.MuseHub.buildsChanged) window.MuseHub.buildsChanged();
      return;
    }
    if (!data) { loadProblem = r.status === 401 ? 'Sign in again to see the posts.' : r.offline ? 'You look offline. It tries again by itself.' : 'The vault didn’t answer. It tries again by itself.'; paint(); }
  }
  let shownOnce = false;
  window.MuseTabs = window.MuseTabs || {};
  window.MuseTabs.social = window.MuseSocial = {
    apply(_data, allReplies) { // app.js hands every tab the feed and his replies
      if (_data && Array.isArray(_data.posted)) feedPosted = _data.posted;
      const before = new Map(replies.filter((r) => str(r.item).startsWith('social:')).map((r) => [r.id, r.state]));
      replies = arr(allReplies);
      for (const [item, r] of sentHere) if (replies.some((x) => x.id === r.id)) sentHere.delete(item);
      // A tap just answered: the mirror has probably moved too.
      if (replies.some((r) => str(r.item).startsWith('social:') && r.state === 'done' && before.has(r.id) && before.get(r.id) !== 'done')) load();
      if (!shownOnce && !data) load(); // the badge on the tab, even before he opens it
      requestAnimationFrame(() => paint());
    },
    front() { // the Hub's first screen reads these: the same lists, counted the same way as the Social tab
      if (!data) return null;
      P = posts(); TAPS = siteTaps();
      const needsList = collapse(P.filter(needsYou));
      const bm = new Map();
      for (const p of P) { if (!p.batch) continue; if (!bm.has(p.batch)) bm.set(p.batch, []); bm.get(p.batch).push(p); }
      const batchCards = [...bm].filter(([id, l]) => weekCardOn(id, l) || staleCardOn(id, l));
      const replyN = allReplies().filter((r) => replyState(r) === 'new').length;
      const needsLines = [
        ...batchCards.map(([id, l]) => ({ label: `${str((l.find((x) => x.batchTitle) || {}).batchTitle) || 'A week of posts'} · ${batchLeft(l)} waiting`, sub: 'one OK covers them all, in the Social tab' })),
        ...needsList.map((p) => ({ label: groupTitle(p) || p.title, sub: `${pf(p).name}${p.account ? ` · ${p.account}` : ''} · needs your OK` })),
      ];
      const upcoming = P.filter((p) => ['scheduled', 'approved'].includes(statusOf(p)) && !p.skip && p.date && p.date >= todayKey()).sort(byDate).slice(0, 5)
        .map((p) => ({ label: `${dayLabel(p.date)}${p.time ? ` · ${p.time}` : ''} · ${p.title}`, sub: `${pf(p).name}${p.account ? ` · ${p.account}` : ''}` }));
      const landed = P.filter((p) => statusOf(p) === 'posted' && ms(p.postedAt) > Date.now() - 7 * 864e5).sort((a, b) => ms(b.postedAt) - ms(a.postedAt)).slice(0, 5)
        .map((p) => ({ label: p.title, sub: `${pf(p).name}${p.account ? ` · ${p.account}` : ''} · posted ${whenShort(p.postedAt)}` }));
      const broken = [];
      if (accounts) {
        for (const pg of accounts.pages || []) for (const a of pg.platforms || []) if (a.light === 'error') broken.push({ label: `${pg.name} on ${pf(a).name}`, sub: a.alert || a.line || 'Needs a look' });
        for (const j of accounts.running || []) if (j.light === 'error') broken.push({ label: j.name, sub: j.line || 'A job hit an error' });
      }
      return { needsCount: needsList.length + batchCards.length, needsLines, replyN, upcoming, landed, broken };
    },
    shown() { shownOnce = true; loadAccounts(); load(); paint(); },
  };
  // While it's open: check the mirror every minute (an ETag, so usually nothing comes back), and while a tap of his
  // waits for its answer, the replies every 6 seconds. Neither wakes Muse OS.
  const waiting = () => sentHere.size > 0 || replies.some((r) => str(r.item).startsWith('social:') && r.state !== 'done' && Date.now() - ms(r.at) < 30 * 60e3);
  setInterval(() => { const v = $('#view-social'); if (v && !v.hidden && !document.hidden) { loadAccounts(); load(); } }, 60e3);
  setInterval(() => { const h = host(); const v = $('#view-social'); if (h && h.check && v && !v.hidden && !document.hidden && waiting()) h.check(); }, 6e3);
})();
