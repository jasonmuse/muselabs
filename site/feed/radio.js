// 📻 The Radio view (Hub › Radio). Moo, Dec 20, 2026: "make it easy to add songs to the Muse Radio playlist and
// delete them, a nice easy UI", from his phone or his work computer.
// - Add: paste a link, or pick an mp3 (sent in 4 MB pieces, so a phone on a slow line can finish it). A YouTube,
//   YouTube Music or Spotify link is never ripped: muse-pro puts it on the Wanted list, and "Add the mp3" on that
//   row adds the file for it.
// - Take one off: one tap on a song, then 5 seconds to undo before it is sent. It goes to the bench, nothing is
//   deleted, and Off air brings it back with one tap.
// - Every ask shows its state as muse-pro moves it (queued → working → on air, off air, wanted or failed, with one
//   line why). Read when the view opens, every 20 seconds while something is moving (60 when nothing is), and at
//   once when he comes back to the tab.
// - Every word is drawn as text, never as HTML; links are https only.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const host = () => window.MuseHost || null;
  const UNDO = 5000; // ms to take back a tap on a song before it is sent
  const FEW = 40; // songs before the rest fold away (a search finds any of them)
  const MADE = { mine: '🎹', suno: '🤖', dropped: '📁', other: '🎧' };
  const STATE = {
    uploading: ['⬆️', 'Uploading'], queued: ['⏳', 'Waiting for muse-pro'], working: ['🔧', 'muse-pro is on it'],
    done: ['✅', 'Done'], failed: ['❌', 'Didn’t work'], wanted: ['⭐', 'Wanted'], cancelled: ['↩️', 'Cancelled'],
  };
  const OPEN = new Set(['uploading', 'queued', 'working']);

  let radio = null; let answered = false; let etag = ''; let okAt = 0; let triedAt = 0; let misses = 0;
  let loading = false; let loadProblem = ''; let painted = ''; let shell = null;
  const leaving = new Map(); // song id → { timer, until } while its 5-second undo runs
  const sending = new Map(); // song id → 'remove' | 'restore' while its tap is on the way
  const uploads = new Map(); // request id (or 'new') → { name, n, parts, error }
  let filter = ''; let wantsFor = ''; let picked = null; let addError = '';

  const ms = (v) => (typeof v === 'string' && Date.parse(v)) || 0;
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const fold = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nameOf = (s) => (s.artist && s.made !== 'mine' && s.made !== 'suno' ? `${s.title} · ${s.artist}` : s.title);
  function total(songs) {
    const sec = songs.reduce((t, s) => { const p = String(s.length || '').split(':').map(Number); return t + (p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : 0); }, 0);
    const h = Math.floor(sec / 3600); const m = Math.round((sec % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
  }

  // ---------- reading ----------
  async function load() {
    const h = host(); if (!h || loading) return;
    loading = true; triedAt = Date.now();
    let r;
    try { r = await h.api('radio', { headers: etag ? { 'if-none-match': etag } : {} }); } catch { r = { status: 0, offline: true, data: null }; }
    loading = false;
    if (r.status === 304) { okAt = Date.now(); misses = 0; loadProblem = ''; paint(); return; }
    if (r.status === 200 && r.data) {
      etag = r.etag || ''; okAt = Date.now(); misses = 0; loadProblem = ''; answered = true;
      radio = r.data.radio && typeof r.data.radio === 'object' ? r.data.radio : null;
      paint(); return;
    }
    misses += 1;
    loadProblem = r.status === 401 ? 'Sign in again to see the radio.' : r.offline ? 'You look offline. It tries again by itself.' : 'The radio’s list didn’t answer just now. It tries again by itself.';
    paint();
  }
  const onScreen = () => { const v = $('#view-radio'); return Boolean(v && !v.hidden && !document.hidden); };
  const moving = () => Boolean(radio && window.MuseUI.arr(radio.requests).some((q) => OPEN.has(q.state))) || leaving.size || uploads.size;
  const pause = () => Math.min((moving() ? 20e3 : 60e3) * 2 ** Math.min(misses, 2), 180e3);

  // ---------- asking ----------
  function say(text) { const h = host(); if (h && h.toast) h.toast(text); }
  function problem(r, fallback) {
    const d = r && r.data ? r.data : {};
    if (r && r.status === 429) return 'That’s a lot at once. Try again in a few minutes.';
    if (r && r.status === 401) return 'Sign in again first.';
    if (r && r.offline) return 'You look offline. Try again when you’re back.';
    return typeof d.detail === 'string' && d.detail ? d.detail.charAt(0).toUpperCase() + d.detail.slice(1) : fallback;
  }
  // The route found the song had already moved (muse-pro or another device got there first): a second tap won't help.
  const moved = (r, code) => Boolean(r && r.status === 404 && r.data && r.data.error === code);
  async function post(path, body, keepalive = false) {
    const h = host(); if (!h) return { status: 0, offline: true, data: null };
    try { return await h.api(path, { method: 'POST', body, keepalive }); } catch { return { status: 0, offline: true, data: null }; }
  }

  // One tap takes a song off; it is sent after 5 seconds unless he taps Undo.
  function takeOff(song) {
    if (leaving.has(song.id) || sending.has(song.id)) return;
    const until = Date.now() + UNDO;
    const timer = setTimeout(async () => {
      leaving.delete(song.id); sending.set(song.id, 'remove'); paint();
      const r = await post('radio/remove', { song: song.id }, true);
      sending.delete(song.id);
      if (r.status === 200) { say(`“${song.title}” comes off air at muse-pro’s next pass.`); etag = ''; load(); return; }
      if (moved(r, 'not_on_air')) { say(`“${song.title}” is already off air.`); etag = ''; load(); return; }
      say(problem(r, 'That didn’t go through. Tap it again.')); paint();
    }, UNDO);
    leaving.set(song.id, { timer, until }); paint();
  }
  function undo(id) { const l = leaving.get(id); if (!l) return; clearTimeout(l.timer); leaving.delete(id); paint(); }
  async function bringBack(song) {
    if (sending.has(song.id)) return;
    sending.set(song.id, 'restore'); paint();
    const r = await post('radio/restore', { song: song.id });
    sending.delete(song.id);
    if (r.status === 200) { say(`“${song.title}” is coming back on air.`); etag = ''; load(); return; }
    if (moved(r, 'not_off_air')) { say(`“${song.title}” is already back on air.`); etag = ''; load(); return; }
    say(problem(r, 'That didn’t go through. Tap it again.')); paint();
  }

  async function addLink(input, button) {
    const text = input.value.trim(); if (!text) { input.focus(); return; }
    button.disabled = true; addError = '';
    const r = await post('radio/add', { link: text });
    button.disabled = false;
    if (r.status === 200 && r.data && r.data.request) {
      input.value = ''; syncAdd();
      say(r.data.already ? 'That link is already on the list.' : 'Got it. muse-pro looks at it within a couple of minutes.');
      etag = ''; load(); return;
    }
    addError = problem(r, 'That link didn’t go through. Try again.'); paint(true);
  }

  // ---------- an mp3, in pieces ----------
  const b64Of = (blob) => new Promise((done, fail) => {
    const fr = new FileReader();
    fr.onload = () => done(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.onerror = () => fail(fr.error);
    fr.readAsDataURL(blob);
  });
  async function sha256(file) {
    const buf = await file.arrayBuffer();
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
    return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function looksMp3(file) {
    const b = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    return (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
  }
  async function pick(file) {
    addError = '';
    const limits = (radio && radio.limits) || { part: 4 * 1024 * 1024, file: 30 * 1024 * 1024 };
    if (!file) return;
    if (!/\.mp3$/i.test(file.name) && file.type !== 'audio/mpeg') { addError = 'Pick an mp3 file.'; paint(true); return; }
    if (file.size > limits.file) { addError = `That mp3 is over ${Math.round(limits.file / 1048576)} MB. Drop it in the songs folder on the PC instead.`; paint(true); return; }
    if (!(await looksMp3(file))) { addError = 'That file doesn’t look like an mp3.'; paint(true); return; }
    picked = { file, name: file.name.replace(/\.mp3$/i, ''), mine: false };
    paint(true);
    const box = $('#radio-name'); if (box) { box.focus(); box.select(); }
  }
  async function upload() {
    if (!picked) return;
    const { file } = picked; const name = ($('#radio-name') && $('#radio-name').value.trim()) || picked.name;
    const mine = Boolean($('#radio-mine') && $('#radio-mine').checked);
    const limits = (radio && radio.limits) || { part: 4 * 1024 * 1024 };
    const parts = Math.ceil(file.size / limits.part);
    const job = { name, n: 0, parts, error: '' };
    uploads.set('new', job); picked = null; paint(true);
    const r = await post('radio/add', { file: { name, size: file.size, parts, sha256: await sha256(file), mine, ...(wantsFor ? { wants: wantsFor } : {}) } });
    uploads.delete('new');
    if (!(r.status === 200 && r.data && r.data.request)) { addError = problem(r, 'That mp3 didn’t go through. Try again.'); wantsFor = ''; paint(true); return; }
    const id = r.data.request.id; uploads.set(id, job); wantsFor = ''; paint(true);
    for (let n = 1; n <= parts; n += 1) {
      const data = await b64Of(file.slice((n - 1) * limits.part, Math.min(file.size, n * limits.part)));
      let sent = null;
      for (let tries = 0; tries < 3 && !(sent && sent.status === 200); tries += 1) {
        if (tries) await new Promise((w) => setTimeout(w, 1500 * tries));
        sent = await post('radio/part', { id, n, data });
        if (sent.status >= 400 && sent.status < 500 && sent.status !== 429) break; // the piece itself is wrong: another try won't help
      }
      if (!sent || sent.status !== 200) { job.error = problem(sent, `Piece ${n} of ${parts} didn’t go through. Add it again.`); paint(true); return; }
      job.n = n; paint(true);
    }
    uploads.delete(id);
    say(`“${name}” is uploaded. muse-pro puts it on air within a couple of minutes.`);
    etag = ''; load();
  }

  // ---------- pieces ----------
  function sec(id, emoji, title, side, kids) {
    const { el } = window.MuseUI;
    return el('section', { class: 'hub-sec r-sec', id: `radio-${id}`, 'aria-label': title },
      el('div', { class: 'hub-head' }, el('h2', { class: 'hub-h2' }, el('span', { class: 'hub-h2-e', 'aria-hidden': 'true', text: emoji }), title), side ? el('span', { class: 'faint small', text: side }) : null),
      kids);
  }
  const glide = (id) => `view-transition-name: r-${window.MuseUI.vt(id)}`;

  function requestRow(q) {
    const { el, str, safeUrl } = window.MuseUI;
    const up = uploads.get(q.id);
    const [emoji, word] = up ? (up.error ? STATE.failed : STATE.uploading) : STATE[q.state] || STATE.queued;
    const what = q.kind === 'remove' ? 'Take off air' : q.kind === 'restore' ? 'Bring back' : 'Add';
    const src = str(q.source);
    const title = str(q.title) || (q.link ? (/^an? /.test(src) ? src : `a ${src || 'link'} link`) : 'a song');
    const late = q.state === 'queued' && ms(q.at) && Date.now() - ms(q.at) > 10 * 60e3;
    const line = up ? (up.error || `piece ${up.n} of ${up.parts}`)
      : str(q.note) || (q.state === 'queued' ? (late ? 'muse-pro hasn’t picked this up yet. It will when it’s back; nothing is lost.' : 'muse-pro checks every 2 minutes.') : q.state === 'uploading' ? 'The upload stopped part way. Add it again.' : '');
    const kids = [
      el('span', { class: 'hub-job-e', 'aria-hidden': 'true', text: emoji }),
      el('div', { class: 'hub-now-main' },
        el('p', { class: 'hub-now-title' }, el('b', { text: `${what}: ` }), q.link && safeUrl(q.link) ? el('a', { href: q.link, target: '_blank', rel: 'noopener noreferrer', text: title }) : el('span', { text: title })),
        el('p', { class: 'hub-now-sub' }, word, q.source ? ` · ${q.source}` : '', ms(q.updated || q.at) ? ` · ${window.MuseUI.ago(q.updated || q.at)}` : '', line ? ` · ${line}` : ''),
        up && !up.error ? el('div', { class: 'r-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(up.parts), 'aria-valuenow': String(up.n) }, el('i', { style: `width: ${Math.round((up.n / Math.max(1, up.parts)) * 100)}%` })) : null,
        q.state === 'wanted' ? el('button', { type: 'button', class: 'btn small r-want', text: 'Add the mp3', onclick: () => { wantsFor = q.id; const f = $('#radio-file'); if (f) f.click(); } }) : null),
    ];
    return el('li', { class: `hub-job r-req ${q.state}`, style: glide(`q${q.id}`) }, kids);
  }

  function songRow(s, on, pendingIds) {
    const { el } = window.MuseUI;
    const wait = leaving.get(s.id); const busy = sending.get(s.id) || pendingIds.get(s.id);
    const meta = [s.length, MADE[s.made] || ''].filter(Boolean).join(' · ');
    let action;
    if (on && wait) action = el('button', { type: 'button', class: 'btn small r-undo', text: 'Undo', onclick: () => undo(s.id) });
    else if (busy) action = el('span', { class: 'r-busy faint small', text: busy === 'remove' ? 'coming off…' : 'coming back…' });
    else if (on) action = el('button', { type: 'button', class: 'r-off', 'aria-label': `Take ${s.title} off air`, title: 'Take it off air', text: '−', onclick: () => takeOff(s) });
    else action = el('button', { type: 'button', class: 'btn small r-on', text: 'Bring back', onclick: () => bringBack(s) });
    return el('li', { class: `r-song${wait ? ' leaving' : ''}${busy ? ' busy' : ''}`, style: glide(`s${s.id}`) },
      el('div', { class: 'r-song-main' }, el('p', { class: 'r-song-t', text: nameOf(s) }), el('p', { class: 'r-song-m faint', text: wait ? 'Taking it off in a moment…' : meta })),
      action);
  }

  function addBox() {
    const { el } = window.MuseUI;
    const input = el('input', { id: 'radio-link', type: 'url', inputmode: 'url', autocomplete: 'off', placeholder: 'Paste a link: YouTube, Spotify, an mp3…', 'aria-label': 'A song link' });
    const button = el('button', { type: 'button', class: 'btn small primary', id: 'radio-go', text: 'Add', onclick: () => addLink(input, button) });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addLink(input, button); } });
    input.addEventListener('input', syncAdd);
    const file = el('input', { id: 'radio-file', type: 'file', accept: 'audio/mpeg,.mp3', hidden: '' });
    file.addEventListener('change', () => { const f = file.files && file.files[0]; file.value = ''; pick(f); });
    return el('div', { class: 'hub-panel r-add' },
      el('div', { class: 'r-row' }, input, button),
      el('div', { class: 'r-row r-row2' }, el('button', { type: 'button', class: 'btn small', id: 'radio-pick', text: '🎵 Pick an mp3', onclick: () => { wantsFor = ''; file.click(); } }), file,
        el('span', { class: 'faint small', text: 'YouTube and Spotify links are never ripped: they wait on the Wanted list until you add the mp3.' })),
      el('div', { id: 'radio-picked' }),
      el('p', { class: 'r-err', id: 'radio-err', role: 'alert', hidden: '' }));
  }
  function syncAdd() { const i = $('#radio-link'); const b = $('#radio-go'); if (i && b) b.disabled = !i.value.trim(); }
  function pickedBox() {
    const { el } = window.MuseUI;
    const box = $('#radio-picked'); if (!box) return;
    if (!picked) { box.replaceChildren(); return; }
    box.replaceChildren(el('div', { class: 'r-picked' },
      el('label', { class: 'r-name' }, el('span', { class: 'faint small', text: 'Name it (Artist - Title, or yours)' }), el('input', { id: 'radio-name', type: 'text', value: picked.name, maxlength: '120', autocomplete: 'off' })),
      el('label', { class: 'r-mine' }, el('input', { id: 'radio-mine', type: 'checkbox' }), ' 🎹 I made this'),
      el('div', { class: 'r-row' }, el('button', { type: 'button', class: 'btn small primary', text: 'Put it on air', onclick: () => upload() }), el('button', { type: 'button', class: 'btn small ghost', text: 'Cancel', onclick: () => { picked = null; wantsFor = ''; paint(true); } }))));
  }

  // ---------- the page ----------
  // The add box and the search keep their place (and what he typed) through every redraw: only the lists change.
  function frame() {
    const { el } = window.MuseUI;
    const search = el('input', { id: 'radio-find', type: 'search', placeholder: 'Find a song', autocomplete: 'off', 'aria-label': 'Find a song' });
    search.addEventListener('input', () => { filter = search.value; paint(true); });
    shell = el('div', { class: 'hub-in r-in' },
      el('div', { id: 'radio-top' }),
      sec('add', '➕', 'Add a song', '', addBox()),
      el('div', { id: 'radio-asklist' }), // (its parts are sections #radio-asks and #radio-wanted: one id, one element)
      el('div', { class: 'r-find' }, search),
      el('div', { id: 'radio-lists' }),
      el('p', { class: 'foot', text: 'Read from the vault on GitHub. Your asks go there too, and muse-pro does them at its next pass (every 2 minutes): a song you add plays from the next song change, a song you take off goes to the bench, and nothing is ever deleted.' }));
    return shell;
  }

  function top() {
    const ui = window.MuseUI; const { el, arr } = ui;
    const on = arr(radio && radio.on);
    // How fresh: from the last answer, but the note's old copy is as old as the note (like the Queue's snapshot).
    const t = radio && radio.live === false ? ms(radio.as_of) : okAt; const f = ui.freshness(t ? new Date(t).toISOString() : '');
    const band = f.band === 'live' ? 'ok' : f.band === 'aging' ? 'warn' : 'old';
    return el('div', { class: 'hx-top r-top' },
      el('div', { class: 'hx-toprow' },
        el('h1', { class: 'hx-h1', text: radio ? `${on.length} on air` : 'Muse Radio' }),
        el('div', { class: `hx-live ${band}`, role: 'status' }, el('i', { class: 'hx-dot', 'aria-hidden': 'true' }), el('span', { class: 'hx-live-t', text: f.label }))),
      el('p', { class: 'hx-asof' }, el('span', { text: 'Muse Radio' }), el('span', { class: 'faint', 'aria-hidden': 'true', text: '·' }),
        el('span', { text: radio ? `${total(on)} of music` : 'not read yet' }),
        radio && radio.as_of ? el('span', { class: 'hx-date', text: `list from ${ui.ago(radio.as_of)}` }) : null));
  }

  function asks() {
    const { el, arr } = window.MuseUI;
    const list = arr(radio && radio.requests);
    const kids = [];
    const fresh = uploads.get('new');
    const listed = new Set(list.map((q) => q.id));
    const flying = [...uploads].filter(([id]) => id !== 'new' && !listed.has(id)).map(([id, up]) => ({ id, kind: 'add', state: 'uploading', title: up.name }));
    const rows = [...(fresh ? [{ id: 'new', kind: 'add', state: 'uploading', title: fresh.name }] : []), ...flying, ...list];
    const wanted = rows.filter((q) => q.state === 'wanted');
    const rest = rows.filter((q) => q.state !== 'wanted');
    if (rest.length) kids.push(sec('asks', '📨', 'Your asks', `${rest.filter((q) => OPEN.has(q.state)).length} moving`, el('div', { class: 'hub-panel' }, el('ul', { class: 'hub-now-list flat hub-jobs', role: 'list' }, rest.slice(0, 12).map(requestRow)))));
    if (wanted.length) kids.push(sec('wanted', '⭐', 'Wanted', plural(wanted.length, 'song'), el('div', { class: 'hub-panel' }, el('p', { class: 'hub-sub', text: 'Links that can’t be ripped. Add the mp3 for one and it goes on air.' }), el('ul', { class: 'hub-now-list flat hub-jobs', role: 'list' }, wanted.map(requestRow)))));
    return kids;
  }

  function lists() {
    const ui = window.MuseUI; const { el, arr } = ui;
    if (!radio) {
      if (loadProblem) return [ui.empty('🔌', 'Can’t load the radio right now', loadProblem)];
      if (answered) return [ui.empty('📻', 'No song list yet', 'The radio’s list could not be found. It checks again by itself.')];
      return [ui.skeleton()];
    }
    const pendingIds = new Map(arr(radio.requests).filter((q) => OPEN.has(q.state) && q.song).map((q) => [q.song, q.kind]));
    const want = fold(filter.trim());
    const match = (s) => !want || fold(`${s.title} ${s.artist}`).includes(want);
    const on = arr(radio.on).filter(match); const off = arr(radio.off).filter(match);
    const out = [];
    if (loadProblem) out.push(el('p', { class: 'fresh-banner', role: 'alert', text: loadProblem }));
    if (radio.live === false) out.push(el('p', { class: 'hub-sub r-old', text: 'This list is the song-list note’s last copy on GitHub, so it can be a few days old. It is live once muse-pro writes its own list.' }));
    const list = (rows, isOn) => el('ul', { class: 'r-songs', role: 'list' }, rows.map((s) => songRow(s, isOn, pendingIds)));
    const shown = want ? on : on.slice(0, FEW);
    out.push(sec('on', '🟢', 'On air', want ? `${on.length} found` : plural(arr(radio.on).length, 'song'),
      on.length ? el('div', { class: 'hub-panel r-panel' }, list(shown, true),
        !want && on.length > FEW ? ui.fold('radio-more', [el('span', { class: 'hub-h', text: 'The rest on air' }), el('span', { class: 'faint', text: `${on.length - FEW} more` })], list(on.slice(FEW), true)) : null)
        : el('p', { class: 'hub-now-empty faint', text: want ? 'No song on air matches.' : 'Nothing is on air.' })));
    if (off.length) {
      const body = el('div', { class: 'r-offlist' }, el('p', { class: 'hub-sub', text: 'Songs on the bench. Other artists’ songs start here on purpose (YouTube can mute a stream for them); bringing one back is your call.' }), list(want ? off : off.slice(0, 200), false));
      out.push(want ? sec('off', '⚪', 'Off air', `${off.length} found`, el('div', { class: 'hub-panel r-panel' }, body))
        : ui.fold('radio-off', [el('span', { class: 'hub-h', text: `⚪ Off air · ${arr(radio.off).length}` }), el('span', { class: 'faint', text: 'on the bench' })], body));
    }
    return out;
  }

  function paint(now) {
    const view = $('#view-radio'); if (!view || !window.MuseUI) return;
    if (!shell || !view.contains(shell)) { view.replaceChildren(frame()); painted = ''; }
    const sig = JSON.stringify([radio, answered, loadProblem, filter, [...leaving.keys()], [...sending], [...uploads], picked && picked.name, addError, okAt > 0]);
    const err = $('#radio-err'); if (err) { err.textContent = addError; err.hidden = !addError; }
    if (sig === painted) { const t = $('#radio-top'); if (t) t.replaceChildren(top()); return; }
    const had = painted !== ''; painted = sig;
    const swap = () => { $('#radio-top').replaceChildren(top()); $('#radio-asklist').replaceChildren(...asks()); $('#radio-lists').replaceChildren(...lists()); pickedBox(); syncAdd(); };
    const typing = document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (had && !now && !typing && !calm() && !view.hidden && document.startViewTransition) { try { document.startViewTransition(swap); return; } catch { /* plain */ } }
    swap();
  }

  window.MuseTabs = window.MuseTabs || {};
  window.MuseTabs.radio = {
    apply() { /* the radio has its own route; the feed's payload is not its data */ },
    shown() { paint(); load(); },
  };
  setInterval(() => { if (onScreen() && Date.now() - triedAt >= pause()) load(); }, 5e3);
  document.addEventListener('visibilitychange', () => { if (onScreen() && Date.now() - triedAt > 5e3) load(); });
})();
