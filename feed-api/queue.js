// 🧵 Queue (queue.js): what Muse Runner is doing right now, read when the Queue view opens and re-checked while
// it is open. Moo, Dec 28, 2026: "where can i see whats being worked on and where realtime and whats next /
// finsihsed in the queue, and not just like updates from the computers but like realtime tracking that is
// acurrate when i look at it".
//
// Modeled on home.js (a GraphQL read at request time, an ETag, only the fields queueOf lets through), with one
// difference that is the whole point: what moves by the minute is not taken from a file somebody wrote a while
// ago. It is read from the queue itself, in the same call:
//   running   the files in Jobs/running/ (the file name says which computer has the job), each matched to the
//             runner's own "took" commit. A file with no such commit was never claimed; one past the runner's
//             stall limit has nothing behind it any more. Both are said, not shown as running.
//   next      the files in Jobs/ and the ones a runner set aside itself in Jobs/later/ (`parked_by: runner`), as
//             one line in the runners' own order: ready first, `priority:` high to low, by name. A computer keeps
//             only its best few in Jobs/ and swaps the rest in as it goes, so the two are one line, not two.
//   finished  the runner's own "finished" commits, newest first
// The vault's snapshot (Notes/Muse Feed/queue.json, written by muse-os scripts/queue_status.py) adds what a read
// of GitHub cannot know cheaply: when each waiting job was queued, each older finished job's title and result
// line, and the backlog (the parked jobs refill_jobs.py would promote, by its own filter). Backlog rows are
// checked against Jobs/later/ as it is now, and `current` says whether the snapshot was made from exactly this
// Jobs/ folder. So Running, Next and Finished are right as of the answer, whatever the snapshot's age.
//
// More is read only when something is not known yet: a parked file's header (kept by the file's git id while
// this worker lives, so it is read once), a just-finished job's title and result line, or whether a job named
// in an `after:` line is done (kept until Jobs/ changes). That is one more read, or two when a parked job's
// header itself names jobs to wait for. If one fails, the answer still goes out and says it is partial.
// Read-only: nothing here writes anything. The rules mirror muse-os scripts/runner/muse_runner.py (parse_job,
// is_mine, mine_exactly, ready, executor_enabled, rank_job, waits_for) and scripts/queue_status.py (place,
// mark_quiet, one_line); feed-api/test/queue.test.mjs holds the same sample queue as muse-os
// scripts/test_queue_status.py, so the two cannot drift apart unnoticed.
// Not modeled, because they are decided on the computer itself: a job passed over while a running one uses the
// same project, Chrome or screen (the runner's holds()), a job held for a usage reset, and how many jobs a
// computer runs side by side this hour (`lanes` is the most it may).
import { json, parseJSON } from './lib.js';

export const MACHINES = ['mac', 'muse-pro', 'bot']; // where Muse Runner runs, in refill_jobs.py's order
const LANES = { mac: 1, 'muse-pro': 3, bot: 3 }; // muse_runner.MAX_LANES, used only when the snapshot gives none
const OTHER_MACHINES = { 'onyx-vm': 'Onyx runs this one itself.' }; // real, but not Muse Runner's
const RUNNER_AGENTS = ['claude', 'codex']; // the only two the runner starts
const LIMITS = { timeout_min: 60, stall_min: 75, cap: 2 }; // muse_runner.py's TIMEOUT, STALL_AFTER and CAP
const AGENTS_PATH = 'Notes/Muse OS/Agents.json';
const SKIP = /^(README|RULES)\.md$/;
const CLAIM = /^(mac|muse-pro|bot)--(.+)$/;
const SAFE_NAME = /^[\w.-]{1,150}$/;
const DONE_ROWS = 20;
const QUIET_AFTER = 30 * 60e3; // a pass comes every 5 minutes; half an hour without one is not a coincidence
const ASK = { later: 150, done: DONE_ROWS, after: 12 }; // the most the second read asks for

const QUEUE_QUERY = `query($owner: String!, $name: String!, $snap: String!, $agents: String!, $root: String!, $running: String!, $later: String!, $tip: String!) {
  repository(owner: $owner, name: $name) {
    snap: object(expression: $snap) { ... on Blob { text } }
    agents: object(expression: $agents) { ... on Blob { text } }
    root: object(expression: $root) { oid ... on Tree { entries { name type object { ... on Blob { text } } } } }
    running: object(expression: $running) { ... on Tree { entries { name type object { ... on Blob { text } } } } }
    later: object(expression: $later) { ... on Tree { entries { name type oid } } }
    tip: object(expression: $tip) { ... on Commit { history(first: 100, path: "Jobs/running") { nodes { committedDate messageHeadline } } } }
  }
}`;

const str = (v) => (typeof v === 'string' ? v : '');
const list = (v) => (Array.isArray(v) ? v : []);
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const ms = (v) => { const t = Date.parse(str(v)); return Number.isFinite(t) ? t : 0; };
const mdFiles = (tree) => list(tree && tree.entries).filter((e) => e && e.type === 'blob' && typeof e.name === 'string' && /\.md$/.test(e.name) && !SKIP.test(e.name));
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- a job file's header, as muse_runner.parse_job reads it ----------
const BARE_HEAD = /^(?:[A-Za-z_][\w-]*[ \t]*:[^\n]*\n)+---[ \t]*(?:\n|$)/;
export function headOf(text) {
  let t = str(text).slice(0, 8000).replace(/\r\n?/g, '\n');
  if (!t.startsWith('---') && BARE_HEAD.test(t)) t = `---\n${t}`; // a header that lost its opening line still counts
  const head = Object.create(null);
  const m = /^---\s*\n([\s\S]*?)\n---/.exec(t);
  if (!m) return head;
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    const v = line.slice(i + 1).trim();
    head[k] = k === 'machine' ? v.split('(')[0].trim() : v;
  }
  return head;
}

// A time from a header. With an offset it is what it says; plain, it is the runner computer's own clock, which
// is Boston's on all three (the US rule: daylight time from the second Sunday of March 2:00 to the first Sunday
// of November 2:00). Anything else is no time at all, and a job with no readable time is ready, as it is for the
// runner.
const PLAIN_TIME = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?)?$/;
const OFFSET_TIME = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/;
export function whenMs(value) {
  const s = str(value).trim();
  const m = PLAIN_TIME.exec(s);
  if (m) {
    const [y, mo, d, h, mi, sec] = m.slice(1).map((x) => Number(x || 0));
    const wall = Date.UTC(y, mo - 1, d, h, mi, sec);
    const sunday = (month, nth) => Date.UTC(y, month - 1, 1 + ((7 - new Date(Date.UTC(y, month - 1, 1)).getUTCDay()) % 7) + 7 * (nth - 1), 2);
    return wall + (wall >= sunday(3, 2) && wall < sunday(11, 1) ? 4 : 5) * 3600e3;
  }
  if (!OFFSET_TIME.test(s)) return null;
  const t = Date.parse(s.replace(' ', 'T').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
  return Number.isFinite(t) ? t : null;
}

// ---------- a done file's last runner Result block (queue_status.py's last_result and one_line) ----------
const TOKENS = /\bsk-[\w-]{8,}|\bBearer\s+[\w.~+/=-]{8,}|\beyJ[\w-]{8,}\.[\w.-]+/g;
export function oneLine(line, limit = 220) {
  const s = str(line).trim().replace(TOKENS, '[hidden]')
    .replace(/^(?:[-*+]\s+|#+\s+|>\s+|\d+[.)]\s+)/, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .trim();
  const chars = Array.from(s);
  return chars.length <= limit ? s : `${chars.slice(0, limit - 1).join('').trimEnd()}…`;
}
export function resultOf(text) {
  const t = str(text).replace(/\r\n?/g, '\n');
  const re = /^## Result · ([^·\n]*)· (\d{4}-\d\d-\d\d \d\d:\d\d) · ([^\n]*)\n/gm;
  let last = null;
  for (let m = re.exec(t); m; m = re.exec(t)) last = m;
  if (!last) return null;
  const first = t.slice(last.index + last[0].length).split('\n').find((l) => l.trim()) || '';
  const status = last[3].trim().replace(/^[^\p{L}\p{N}_(]+/u, '');
  return { ok: last[3].includes('✅'), status: status === 'done' ? '' : status, line: oneLine(first) };
}

// ---------- rows ----------
const unquote = (s) => (s.length >= 2 && s[0] === s[s.length - 1] && (s[0] === '"' || s[0] === "'") ? s.slice(1, -1).trim() : s);
const plain = (v, n) => unquote(str(v).trim()).slice(0, n);
const firstNumber = (v) => { const w = str(v).trim().split(/\s+/)[0]; return /^\d+$/.test(w) ? Number(w) : 0; };
const priorityOf = (head) => { const s = str(head.priority).trim(); return /^[+-]?\d+$/.test(s) ? Math.min(100, Math.max(0, Number(s))) : 0; };
const agentOf = (head) => (str(head.agent) || 'claude').toLowerCase();
const wantOf = (head) => (str(head.machine) || 'any').toLowerCase(); // muse_runner.is_mine
const ownerOf = (head) => { const w = str(head.machine) ? str(head.machine).split(/\s+/)[0].toLowerCase() : ''; return MACHINES.includes(w) ? w : ''; }; // muse_runner.mine_exactly
const liveClaim = (r) => Boolean(r.machine) && !r.stalled && !r.unclaimed;

function baseRow(file, folder, head, name, base) {
  const id = name.replace(/\.md$/, '');
  const row = { id, title: plain(head.title, 140) || id };
  if (plain(head.by, 80)) row.by = plain(head.by, 80);
  if (plain(head.project, 40)) row.project = plain(head.project, 40);
  row.url = `${base}${folder ? `${folder}/` : ''}${encodeURIComponent(file)}`;
  return row;
}

// muse_runner.executor_enabled: only claude and codex, and only while Agents.json says the agent is on.
function enabled(agent, repo, now) {
  if (!RUNNER_AGENTS.includes(agent)) return false;
  if (!repo.agents || typeof repo.agents.text !== 'string') return true; // no Agents.json: nothing is switched off
  const doc = parseJSON(repo.agents.text);
  const policy = doc && doc.agents && typeof doc.agents === 'object' ? doc.agents[agent] : null;
  if (!policy || policy.enabled !== true) return false;
  const hold = policy.hold_until ? whenMs(policy.hold_until) : null;
  return hold == null || now >= hold;
}

// The queue as it is right now, laid over the vault's snapshot. `snap` is queue.json (or null), `repo` what the
// first read returned, `known` what earlier reads learned: { heads: Map(file git id → header), done: Map(job id
// → { at, title, ... }), tree, inDone, notDone }. The last three are the answers to "is this job in Jobs/done/",
// asked for the `after:` lines: they hold for the Jobs/ folder with git id `tree` and no other, so a moved file
// asks again. Returns { doc, missing }: `missing` lists what a second read could still fill in. `doc` is null
// when there is neither a snapshot nor a Jobs/ folder to read.
export function liveQueue(snap, repo, now = Date.now(), base = 'https://github.com/jasonmuse/muse-os/blob/main/Jobs/', known = {}) {
  const s = snap && typeof snap === 'object' && !Array.isArray(snap) ? snap : null;
  const heads = known.heads || new Map(); const doneFiles = known.done || new Map();
  const missing = { later: [], done: [], after: [] };
  repo = repo || {};
  if (!Array.isArray(repo.root && repo.root.entries)) return { doc: s ? { ...s, live: false, current: false, partial: false } : null, missing };
  const sameTree = Boolean(str(repo.root.oid)) && known.tree === repo.root.oid;
  const inDone = (sameTree && known.inDone) || new Set(); const notDone = (sameTree && known.notDone) || new Set();
  const limits = { ...LIMITS, ...(s && s.limits && typeof s.limits === 'object' ? s.limits : {}) };
  const stallMs = (Number(limits.stall_min) > 0 ? Number(limits.stall_min) : LIMITS.stall_min) * 60e3;
  const keyed = (rows) => new Map(list(rows).filter((r) => r && typeof r.id === 'string').map((r) => [r.id, r]));
  const snapNext = list(s && s.next).filter((r) => r && typeof r.id === 'string');
  const snapWaiting = keyed(snapNext.filter((r) => r.from === 'waiting'));
  const snapMachines = keyed(s && s.machines);
  const lanesOf = (id) => { const n = Number((snapMachines.get(id) || {}).lanes); return Number.isInteger(n) && n >= 1 ? Math.min(n, 9) : LANES[id] || 1; };

  // ---- what the runners said in git lately: took, finished, and any sign of life ----
  const took = new Map(); const finished = []; const seen = Object.fromEntries(MACHINES.map((m) => [m, 0]));
  for (const c of list(repo.tip && repo.tip.history && repo.tip.history.nodes)) {
    const at = ms(c && c.committedDate); const line = str(c && c.messageHeadline);
    const who = /^runner: (mac|muse-pro|bot) /.exec(line);
    if (!at || !who) continue;
    seen[who[1]] = Math.max(seen[who[1]], at);
    const t = /^runner: (?:mac|muse-pro|bot) took (.+)$/.exec(line);
    if (t && !took.has(`${who[1]}--${t[1]}`)) took.set(`${who[1]}--${t[1]}`, at); // newest first: the latest claim
    const f = /^runner: (?:mac|muse-pro|bot) finished (.+) \((ok|failed)\)$/.exec(line);
    if (f) finished.push({ id: f[1], machine: who[1], ok: f[2] === 'ok', at });
  }
  const doneIds = new Set([...inDone, ...finished.map((f) => f.id), ...list(s && s.done).filter((r) => r && typeof r.id === 'string').map((r) => r.id)]);

  // ---- running ----
  const snapRunning = keyed(s && s.running);
  const running = mdFiles(repo.running).map((e) => {
    const claim = CLAIM.exec(e.name);
    const machine = claim ? claim[1] : ''; const name = claim ? claim[2] : e.name;
    const head = headOf(e.object && e.object.text);
    const row = baseRow(e.name, 'running', head, name, base);
    const claimed = took.get(`${machine}--${row.id}`) || 0;
    const before = snapRunning.get(row.id);
    const vouched = before && before.machine === machine && !before.unclaimed ? ms(before.started) : 0; // the snapshot read git itself
    const at = claimed || vouched || (before && before.machine === machine ? ms(before.started) : 0);
    row.machine = machine; row.started = at ? iso(at) : '';
    if (firstNumber(head.interrupted)) row.interrupted = firstNumber(head.interrupted);
    if (at && now - at >= stallMs) row.stalled = true; // a job is stopped after an hour: nothing is behind a claim this old
    if (machine && !claimed && !vouched) row.unclaimed = true; // no runner's "took" commit put it here
    return row;
  });
  const order = (m) => { const i = MACHINES.indexOf(m); return i < 0 ? MACHINES.length : i; };
  running.sort((a, b) => order(a.machine) - order(b.machine) || Number(!liveClaim(a)) - Number(!liveClaim(b)) || byName(a.started, b.started) || byName(a.id, b.id));
  const runningIds = new Set(running.map((r) => r.id));
  const busy = Object.fromEntries(MACHINES.map((m) => [m, running.filter((r) => liveClaim(r) && r.machine === m).length]));

  // ---- what a job that has not started yet adds, and why it may not start ----
  const waitsFor = (head) => str(head.after).split(/[,\s]+/).filter((n) => n && !doneIds.has(n));
  function waitFields(row, head) {
    const agent = agentOf(head);
    if (priorityOf(head)) row.priority = priorityOf(head);
    if (agent !== 'claude') row.agent = agent.slice(0, 20);
    const notBefore = head.not_before ? whenMs(head.not_before) : null;
    if (notBefore != null && notBefore > now) row.not_before = iso(notBefore);
    if (firstNumber(head.interrupted)) row.interrupted = firstNumber(head.interrupted);
    const after = waitsFor(head);
    if (after.length) { row.after = after.slice(0, 6).map((n) => n.slice(0, 80)); for (const n of after) if (SAFE_NAME.test(n) && !notDone.has(n) && !missing.after.includes(n)) missing.after.push(n); }
    const on = enabled(agent, repo, now);
    return { agent, on, notBefore, late: !((notBefore == null || now >= notBefore) && on) }; // late: muse_runner.rank_job's first part
  }
  const blocked = (row, w) => {
    if (!RUNNER_AGENTS.includes(w.agent)) return `agent: ${w.agent.slice(0, 20)} (use claude or codex)`;
    if (!w.on) row.held = `${w.agent} is switched off or on hold (Agents.json)`;
    return '';
  };

  // ---- waiting ----
  const waiting = mdFiles(repo.root).map((e) => {
    const head = headOf(e.object && e.object.text);
    const machine = wantOf(head);
    const row = baseRow(e.name, '', head, e.name, base);
    const before = snapWaiting.get(row.id);
    row.machine = machine.slice(0, 20); row.lands = ''; row.from = 'waiting';
    const w = waitFields(row, head);
    if (before && ms(before.queued)) row.queued = before.queued;
    if (machine !== 'any' && !MACHINES.includes(machine)) {
      if (OTHER_MACHINES[machine]) { row.lands = machine; row.note = OTHER_MACHINES[machine]; } else row.skip = `machine: ${machine.slice(0, 20)} (use mac, muse-pro, bot or any)`;
    } else {
      const skip = blocked(row, w);
      if (skip) row.skip = skip; else {
        row.lands = MACHINES.includes(machine) ? machine : '';
        if (!w.late && !row.after && row.queued) row.readySince = Math.max(ms(row.queued), w.notBefore || 0); // a runner could take it now
      }
    }
    return row;
  });
  const waitingIds = new Set(waiting.map((r) => r.id));

  // ---- the runner's own line: what it set aside in Jobs/later/ and brings back by itself ----
  const laterFiles = list(repo.later && repo.later.entries).filter((e) => e && e.type === 'blob' && typeof e.name === 'string' && /\.md$/.test(e.name) && !SKIP.test(e.name));
  const laterNames = new Set(laterFiles.map((e) => e.name));
  const unread = new Set(); const parkedByRunner = new Set(); const overflow = [];
  for (const e of laterFiles) {
    const head = heads.get(e.oid);
    if (!head) { unread.add(e.name); if (/^[0-9a-f]{40}$/.test(str(e.oid)) && !missing.later.includes(e.oid)) missing.later.push(e.oid); continue; }
    if (str(head.parked_by).toLowerCase() !== 'runner') continue;
    const row = baseRow(e.name, 'later', head, e.name, base);
    parkedByRunner.add(row.id);
    if (waitingIds.has(row.id) || runningIds.has(row.id)) continue; // the copy in Jobs/ or Jobs/running/ is the live one
    const owner = ownerOf(head);
    row.machine = owner || wantOf(head).slice(0, 20); row.lands = owner; row.from = 'overflow';
    const w = waitFields(row, head);
    const skip = owner ? blocked(row, w) : 'parked by the runner with no machine of its own, so nothing brings it back';
    if (skip) { row.skip = skip; row.lands = ''; delete row.held; }
    overflow.push(row);
  }
  // A parked file whose header could not be read this time keeps the row the snapshot had for it.
  for (const r of snapNext) if (r.from === 'overflow' && unread.has(`${r.id}.md`) && !waitingIds.has(r.id) && !runningIds.has(r.id)) { parkedByRunner.add(r.id); overflow.push({ ...r }); }

  // ---- one line for both (queue_status.line_key): what a runner will take, ready first, `priority:` high to
  // low, by file name, a job already in Jobs/ ahead of a set-aside one of the same rank; then another
  // system's jobs; then the ones no runner takes ----
  const lineKey = (r) => [r.skip ? 2 : r.note ? 1 : 0, r.not_before || r.held || (r.after && r.after.length) ? 1 : 0, -(Number(r.priority) || 0), r.from === 'waiting' ? 0 : 1];
  const inLine = [...waiting, ...overflow].map((row) => ({ row, key: lineKey(row) }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2] || a.key[3] - b.key[3] || byName(`${a.row.id}.md`, `${b.row.id}.md`))
    .map((x) => x.row);

  // ---- the backlog: the snapshot's rows that are still parked, and not in the runner's line ----
  const snapBacklog = snapNext.filter((r) => r.from === 'backlog');
  const backlog = snapBacklog.filter((r) => laterNames.has(`${r.id}.md`) && !parkedByRunner.has(r.id) && !waitingIds.has(r.id) && !runningIds.has(r.id)).map((r) => ({ ...r }));

  // ---- finished: the runner's own commits, over what the snapshot knew ----
  const done = new Map();
  for (const r of list(s && s.done)) {
    if (!r || typeof r.id !== 'string' || !ms(r.finished)) continue;
    if (r.ok == null && runningIds.has(r.id)) continue; // filed by hand before its run ended
    done.set(r.id, r);
  }
  for (const f of finished.slice().reverse()) { // oldest first, so the newest run of a job wins
    const old = done.get(f.id);
    if (old && Math.abs(ms(old.finished) - f.at) < 5 * 60e3) continue; // the same finish: the snapshot's row says more
    if (old && ms(old.finished) > f.at) continue;
    const row = { id: f.id, title: f.id, machine: f.machine, finished: iso(f.at), ok: f.ok, url: `${base}done/${encodeURIComponent(`${f.id}.md`)}` };
    const file = doneFiles.get(f.id);
    if (file && file.at === row.finished) { for (const k of ['title', 'by', 'project', 'status', 'result']) if (file[k]) row[k] = file[k]; } else row.bare = true;
    done.set(f.id, row);
  }
  const doneRows = [...done.values()].sort((a, b) => ms(b.finished) - ms(a.finished) || byName(b.id, a.id)).slice(0, DONE_ROWS);
  for (const r of doneRows) if (r.bare) { delete r.bare; if (SAFE_NAME.test(r.id)) missing.done.push(r.id); }

  // ---- the computers ----
  const machines = MACHINES.map((id) => {
    const old = snapMachines.get(id) || {};
    const lastFinished = Math.max(ms(old.last_finished), ...doneRows.filter((r) => r.machine === id).map((r) => ms(r.finished)), 0);
    const lastSeen = Math.max(ms(old.seen), seen[id], lastFinished, ...running.filter((r) => r.machine === id && !r.unclaimed).map((r) => ms(r.started)), 0);
    const m = { id, lanes: lanesOf(id), seen: lastSeen ? iso(lastSeen) : '', last_finished: lastFinished ? iso(lastFinished) : '' };
    const ready = waiting.filter((r) => r.machine === id && r.readySince).map((r) => r.readySince);
    if (!busy[id] && ready.length && Math.min(...ready) <= now - QUIET_AFTER && lastSeen <= now - QUIET_AFTER) { m.quiet = true; m.waiting_since = iso(Math.min(...ready)); }
    return m;
  });
  for (const r of waiting) delete r.readySince;

  // ---- where a job any computer may take will most likely land (queue_status.place) ----
  const rankOf = (r) => [r.not_before || r.held || (r.after && r.after.length) ? 1 : 0, -(Number(r.priority) || 0)];
  const atOrAbove = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]);
  const seenFirst = machines.filter((m) => m.seen).sort((a, b) => byName(b.seen, a.seen));
  const own = Object.fromEntries(seenFirst.map((m) => [m.id, [...waiting, ...overflow].filter((r) => r.machine === m.id && !r.skip).map(rankOf)]));
  for (const r of [...waiting, ...backlog]) {
    if (r.machine !== 'any' || r.skip) continue;
    let best = null; let bestLine = null;
    for (const m of seenFirst) {
      const size = [m.quiet ? 1 : 0, (busy[m.id] + own[m.id].filter((k) => atOrAbove(k, rankOf(r))).length) / m.lanes];
      if (!best || size[0] < bestLine[0] || (size[0] === bestLine[0] && size[1] < bestLine[1])) { best = m; bestLine = size; }
    }
    r.lands = best ? best.id : 'any';
  }

  const parked = s && s.parked && typeof s.parked === 'object' ? s.parked : {};
  const doc = {
    v: 1,
    live: true,
    current: Boolean(s && s.jobs_tree && repo.root.oid && s.jobs_tree === repo.root.oid),
    partial: unread.size > 0,
    as_of: s ? str(s.as_of) : '',
    by: s ? str(s.by) : '',
    running,
    next: [...inLine, ...backlog],
    done: doneRows,
    machines,
    parked: { total: laterNames.size, overflow: overflow.length, ready: Math.max(backlog.length, (Number(parked.ready) || 0) - (snapBacklog.length - backlog.length)) },
    limits,
  };
  missing.later = missing.later.slice(0, ASK.later); missing.done = missing.done.slice(0, ASK.done); missing.after = missing.after.slice(0, ASK.after);
  return { doc, missing };
}

// What this worker has already read and need not read again: a parked file's header by the file's git id (a
// git id never names two contents), a finished job's title and result line, and, for one Jobs/ folder (by its
// git id), which of the jobs named in `after:` lines are in Jobs/done/ and which are not.
const MEMORY = { heads: new Map(), done: new Map(), tree: '', inDone: new Set(), notDone: new Set() };
export function forget() { MEMORY.heads.clear(); MEMORY.done.clear(); MEMORY.inDone.clear(); MEMORY.notDone.clear(); MEMORY.tree = ''; }
const HEAD_KEYS = ['title', 'by', 'project', 'machine', 'agent', 'priority', 'not_before', 'interrupted', 'parked_by', 'after'];

// Take what the second read returned into `known`. `files` is its `repository` object, `tree` the git id of the
// Jobs/ folder the first read saw.
export function learn(known, missing, files, doc, tree = '') {
  if (known.heads.size > 4000) known.heads.clear();
  if (known.done.size > 400) known.done.clear();
  if (!known.inDone) known.inDone = new Set();
  if (!known.notDone) known.notDone = new Set();
  if (known.tree !== tree) { known.inDone.clear(); known.notDone.clear(); known.tree = tree; }
  // An answer that came back empty is an answer too (a file that is not there has nothing to add), so it is
  // not asked for again; a field the read left out altogether is asked for next time.
  missing.later.forEach((oid, i) => {
    if (!(`l${i}` in files)) return;
    const f = files[`l${i}`];
    const head = headOf(f && f.text); const kept = {};
    for (const k of HEAD_KEYS) if (typeof head[k] === 'string' && head[k]) kept[k] = head[k].slice(0, 400);
    known.heads.set(oid, kept);
  });
  const finishedAt = new Map(list(doc && doc.done).map((r) => [r.id, r.finished]));
  missing.done.forEach((id, i) => {
    if (!(`d${i}` in files)) return;
    const f = files[`d${i}`];
    const head = headOf(f && f.text); const result = resultOf(f && f.text);
    known.done.set(id, { at: finishedAt.get(id) || '', title: plain(head.title, 140), by: plain(head.by, 80), project: plain(head.project, 40), status: result ? result.status.slice(0, 80) : '', result: result ? result.line : '' });
  });
  if (!tree) return; // no folder id to hold the answers against: ask again next time
  missing.after.forEach((n, i) => { if (!(`a${i}` in files)) return; if (files[`a${i}`] && files[`a${i}`].oid) known.inDone.add(n); else known.notDone.add(n); });
}

export function makeQueueRoutes(h) {
  const { HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, branch, queueOf } = h;

  async function getQueue(ctx) {
    await needUser(ctx);
    const where = place(ctx.env);
    if (!where) throw new HttpError(503, 'setup', 'the feed’s data home is not set');
    const ask = (query, variables) => fetch(`${apiBase(ctx.env)}/graphql`, {
      method: 'POST',
      headers: ghHeaders(ctx.env.FEED_GITHUB_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({ query, variables: { owner: where.owner, name: where.repo, ...variables } }),
    });
    const r = await ask(QUEUE_QUERY, {
      snap: `${branch}:${[...where.dir, 'queue.json'].join('/')}`, agents: `${branch}:${AGENTS_PATH}`,
      root: `${branch}:Jobs`, running: `${branch}:Jobs/running`, later: `${branch}:Jobs/later`, tip: branch,
    });
    if (!r.ok) throw vaultTrouble(r.status, 'queue');
    const j = parseJSON(await r.text()) || {};
    const repo = j.data && j.data.repository;
    if (!repo) throw new HttpError(503, 'vault_key', 'the vault key can’t see the feed’s repo');
    const snap = repo.snap && typeof repo.snap.text === 'string' ? parseJSON(repo.snap.text) : null;
    const base = `https://github.com/${where.owner}/${where.repo}/blob/${branch}/Jobs/`;
    let { doc, missing } = liveQueue(snap, repo, ctx.now, base, MEMORY);
    const tree = str(repo.root && repo.root.oid);
    // What is not known yet is read now. A second round only follows when the first one turned up something new
    // to ask (a parked job's header naming jobs to wait for); the same thing is never asked twice in a request.
    const asked = new Set();
    for (let round = 0; round < 2 && doc; round += 1) {
      const todo = { later: missing.later.filter((x) => !asked.has(`l:${x}`)), done: missing.done.filter((x) => !asked.has(`d:${x}`)), after: missing.after.filter((x) => !asked.has(`a:${x}`)) };
      if (!todo.later.length && !todo.done.length && !todo.after.length) break;
      for (const x of todo.later) asked.add(`l:${x}`); for (const x of todo.done) asked.add(`d:${x}`); for (const x of todo.after) asked.add(`a:${x}`);
      try {
        const types = []; const fields = []; const vars = {};
        todo.later.forEach((oid, i) => { types.push(`$l${i}: GitObjectID!`); vars[`l${i}`] = oid; fields.push(`l${i}: object(oid: $l${i}) { ... on Blob { text } }`); });
        todo.done.forEach((id, i) => { types.push(`$d${i}: String!`); vars[`d${i}`] = `${branch}:Jobs/done/${id}.md`; fields.push(`d${i}: object(expression: $d${i}) { ... on Blob { text } }`); });
        todo.after.forEach((n, i) => { types.push(`$a${i}: String!`); vars[`a${i}`] = `${branch}:Jobs/done/${n}.md`; fields.push(`a${i}: object(expression: $a${i}) { oid }`); });
        const more = await ask(`query($owner: String!, $name: String!, ${types.join(', ')}) { repository(owner: $owner, name: $name) { ${fields.join(' ')} } }`, vars);
        const files = more.ok ? ((parseJSON(await more.text()) || {}).data || {}).repository : null;
        if (!files) break;
        learn(MEMORY, todo, files, doc, tree);
        ({ doc, missing } = liveQueue(snap, repo, ctx.now, base, MEMORY));
      } catch { break; } // the answer so far stands: it says it is partial, and finished rows keep the job's name
    }
    const out = { queue: doc ? queueOf(doc) : null };
    const etag = `W/"${await digest(JSON.stringify(out))}"`;
    if (ctx.request.headers.get('if-none-match') === etag) return json(null, 304, { etag });
    return json(out, 200, { etag });
  }

  return { 'GET queue': getQueue };
}
