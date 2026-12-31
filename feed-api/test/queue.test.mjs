// 🧵 Queue (Dec 28, 2026): GET /feed/api/queue reads Muse Runner's queue from Jobs/ itself at request time.
// - queue-sample.json is a made-up queue with every kind of job in it, and the snapshot the vault's own script
//   (muse-os scripts/queue_status.py) gives for it. It is printed by that script's test file, so the two repos
//   answer the very same sample: here the route has to reach that snapshot from the job files and commits alone.
// - Then the queue moves on and the snapshot does not: the answer has to follow the queue.
// Every job, name and result here is invented. Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { handle, queueOf } from '../index.js';
import { deriveKey, seal } from '../lib.js';
import { liveQueue, learn, forget, headOf, whenMs, oneLine, resultOf, MACHINES } from '../queue.js';

const SAMPLE = JSON.parse(readFileSync(new URL('./queue-sample.json', import.meta.url), 'utf8'));
const NOW = Date.parse(SAMPLE.now);
const BASE = 'https://github.com/jasonmuse/muse-os/blob/main/Jobs/';
const at = (hhmmss) => `2026-12-28T${hhmmss}Z`;
const oidOf = (text) => createHash('sha1').update(text).digest('hex');
const ids = (rows) => rows.map((r) => r.id);

// ---- a pretend vault: job files, the commits that touched Jobs/running, and (maybe) the snapshot file ----
function vaultOf({ snapshot = true } = {}) {
  const files = new Map(Object.entries(SAMPLE.files));
  const commits = Object.entries(SAMPLE.times).filter(([path]) => path.startsWith('Jobs/running/'))
    .map(([path, when]) => ({ committedDate: when, messageHeadline: SAMPLE.subjects[path] || 'vault backup' }));
  return { files, commits, snap: snapshot ? structuredClone(SAMPLE.snapshot) : null, agents: null };
}
const move = (v, from, to, more = '') => { v.files.set(to, v.files.get(from) + more); v.files.delete(from); };
const commit = (v, when, line) => v.commits.push({ committedDate: when, messageHeadline: line });
const job = (v, path, header, body = 'body\n') => v.files.set(path, `---\n${header}\n---\n${body}`);
const result = (machine, stamp, status, text) => `\n\n## Result · ${machine} · ${stamp} · ${status}\n\n${text}\n`;

function entries(v, dir, { text = false, oid = false } = {}) {
  const out = []; const folders = new Set();
  for (const [path, body] of v.files) {
    if (!path.startsWith(`${dir}/`)) continue;
    const rest = path.slice(dir.length + 1);
    if (rest.includes('/')) { folders.add(rest.split('/')[0]); continue; }
    out.push({ name: rest, type: 'blob', ...(text ? { object: { text: body } } : {}), ...(oid ? { oid: oidOf(body) } : {}) });
  }
  for (const f of folders) out.push({ name: f, type: 'tree', ...(text ? { object: {} } : {}), ...(oid ? { oid: oidOf(f) } : {}) }); // GitHub lists sub-folders too
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}
// What the first read returns (its `repository`).
function repoOf(v) {
  const has = (dir) => [...v.files.keys()].some((p) => p.startsWith(`${dir}/`));
  return {
    snap: v.snap ? { text: JSON.stringify(v.snap) } : null,
    agents: v.agents ? { text: v.agents } : null,
    root: has('Jobs') ? { oid: oidOf(JSON.stringify([...v.files].filter(([p]) => p.startsWith('Jobs/')))), entries: entries(v, 'Jobs', { text: true }) } : null,
    running: has('Jobs/running') ? { entries: entries(v, 'Jobs/running', { text: true }) } : null,
    later: has('Jobs/later') ? { entries: entries(v, 'Jobs/later', { oid: true }) } : null,
    tip: { history: { nodes: v.commits.slice().sort((a, b) => Date.parse(b.committedDate) - Date.parse(a.committedDate)) } },
  };
}
// What the second read returns for its variables: parked files by git id, done files and "is it done" by path.
function moreOf(v, vars) {
  const out = {};
  for (const [k, val] of Object.entries(vars)) {
    const path = String(val).replace(/^main:/, '');
    if (/^l\d+$/.test(k)) { const hit = [...v.files].find(([p, body]) => p.startsWith('Jobs/later/') && oidOf(body) === val); out[k] = hit ? { text: hit[1] } : null; }
    if (/^d\d+$/.test(k)) out[k] = v.files.has(path) ? { text: v.files.get(path) } : null;
    if (/^a\d+$/.test(k)) out[k] = v.files.has(path) ? { oid: oidOf(v.files.get(path)) } : null;
  }
  return out;
}
const varsOf = (missing) => Object.fromEntries([
  ...missing.later.map((oid, i) => [`l${i}`, oid]),
  ...missing.done.map((id, i) => [`d${i}`, `main:Jobs/done/${id}.md`]),
  ...missing.after.map((n, i) => [`a${i}`, `main:Jobs/done/${n}.md`]),
]);
// Both reads, as the route does them: the first answer, what it still needed, and the settled answer.
function settle(v, now = NOW) {
  const known = { heads: new Map(), done: new Map() };
  const repo = repoOf(v);
  const first = liveQueue(v.snap, repo, now, BASE, known);
  learn(known, first.missing, moreOf(v, varsOf(first.missing)), first.doc, repo.root ? repo.root.oid : '');
  const second = liveQueue(v.snap, repo, now, BASE, known);
  return { first, doc: second.doc, missing: second.missing, known };
}

// ---------- the same sample as the vault's script ----------
test('from the job files and commits alone, the route reaches the snapshot the vault’s own script made', () => {
  const { first, doc, missing } = settle(vaultOf());
  const want = SAMPLE.snapshot;
  assert.equal(first.missing.later.length, 8, 'eight parked files, none read before');
  assert.equal(first.doc.partial, true);
  assert.deepEqual(first.missing.after, ['night-review'], 'the job the rehearsal waits for: is it done?');
  assert.deepEqual(missing, { later: [], done: [], after: [] }, 'nothing left to read: it is not, and that holds until Jobs/ changes');
  assert.deepEqual(doc.running, want.running);
  assert.deepEqual(doc.next, want.next);
  assert.deepEqual(doc.done, want.done);
  assert.deepEqual(doc.machines, want.machines);
  assert.deepEqual(doc.parked, want.parked);
  assert.deepEqual(doc.limits, want.limits);
  assert.deepEqual([doc.v, doc.live, doc.partial, doc.as_of, doc.by], [1, true, false, want.as_of, want.by]);
  assert.deepEqual(MACHINES, want.machines.map((m) => m.id));
});

test('the sample has every kind of row, so the check above means something', () => {
  const s = SAMPLE.snapshot;
  assert.deepEqual(s.running.map((r) => [r.machine, r.id, Boolean(r.stalled), Boolean(r.unclaimed)]), [
    ['mac', 'render-trailer', false, false], ['muse-pro', 'swept-in', false, true],
    ['bot', 'first-lane', false, false], ['bot', 'second-lane', false, false], ['bot', 'long-ago', true, false]]);
  // one line for what the runners take (ready first, by priority, set-aside jobs in among the waiting ones), then
  // the two that wait for a time or another job, then Onyx's, the one nobody takes, and the backlog
  assert.deepEqual(s.next.map((r) => [r.from, r.id, r.lands]), [
    ['waiting', 'night-review', 'bot'], ['overflow', 'overflow-a', 'bot'], ['waiting', 'paint-icons', 'mac'], ['overflow', 'overflow-b', 'bot'],
    ['waiting', 'anything-goes', 'bot'], ['waiting', 'backup-photos', 'mac'], ['waiting', 'later-today', 'muse-pro'], ['waiting', 'merge-rehearsal', 'bot'],
    ['waiting', 'onyx-sweep', 'onyx-vm'], ['waiting', 'robot-chore', ''], ['backlog', 'ready-old', 'mac'], ['backlog', 'ready-new', 'bot']]);
  assert.equal(s.done.length, 20);
});

test('with no snapshot at all, the queue itself still answers: running, waiting, the runner’s line', () => {
  const { doc } = settle(vaultOf({ snapshot: false }));
  const want = SAMPLE.snapshot;
  assert.deepEqual(doc.running.filter((r) => !r.unclaimed), want.running.filter((r) => !r.unclaimed));
  assert.deepEqual(doc.running.find((r) => r.unclaimed), { ...want.running.find((r) => r.unclaimed), started: '' }, 'no runner commit names it, so no start time is claimed for it');
  assert.deepEqual(doc.next, want.next.filter((r) => r.from !== 'backlog'), 'the backlog is the snapshot’s part; the rest is read live');
  assert.deepEqual(doc.done, []);
  assert.deepEqual(doc.parked, { total: 8, overflow: 2, ready: 0 });
  assert.deepEqual([doc.live, doc.current, doc.as_of], [true, false, '']);
  assert.deepEqual(doc.machines.map((m) => [m.id, m.lanes, m.seen]), [['mac', 1, at('20:40:00')], ['muse-pro', 3, ''], ['bot', 3, at('20:50:20')]]);
});

// ---------- the queue moves on; the snapshot does not ----------
test('the answer follows the queue, not the snapshot: a finish, a claim, jobs brought back and a new one', () => {
  const v = vaultOf();
  move(v, 'Jobs/running/bot--first-lane.md', 'Jobs/done/first-lane.md', result('bot', '2026-12-28 15:56', '✅ done', '- **Reviewed** all four, with `one note`.'));
  commit(v, at('20:56:10'), 'runner: bot finished first-lane (ok)');
  move(v, 'Jobs/paint-icons.md', 'Jobs/running/mac--paint-icons.md');
  commit(v, at('20:58:00'), 'runner: mac took paint-icons');
  move(v, 'Jobs/later/overflow-a.md', 'Jobs/overflow-a.md'); // the runner brought it back
  move(v, 'Jobs/later/ready-old.md', 'Jobs/ready-old.md'); // refill promoted it
  job(v, 'Jobs/brand-new.md', 'machine: bot\npriority: 99\ntitle: "Filed a minute ago"');
  const { doc, first } = settle(v);

  assert.deepEqual(doc.running.map((r) => [r.machine, r.id, r.started]), [
    ['mac', 'render-trailer', at('20:40:00')], ['mac', 'paint-icons', at('20:58:00')], ['muse-pro', 'swept-in', at('20:30:00')],
    ['bot', 'second-lane', at('20:50:20')], ['bot', 'long-ago', at('19:00:00')]]);
  assert.equal(doc.running[1].title, 'Paint six icons');
  assert.deepEqual(doc.next.map((r) => [r.from, r.id]), [
    ['waiting', 'brand-new'], ['waiting', 'night-review'], ['waiting', 'overflow-a'], ['overflow', 'overflow-b'], ['waiting', 'anything-goes'], ['waiting', 'backup-photos'], ['waiting', 'ready-old'],
    ['waiting', 'later-today'], ['waiting', 'merge-rehearsal'], ['waiting', 'onyx-sweep'], ['waiting', 'robot-chore'], ['backlog', 'ready-new']]);
  assert.deepEqual(doc.done[0], { id: 'first-lane', title: 'first-lane', machine: 'bot', finished: at('20:56:10'), ok: true, url: `${BASE}done/first-lane.md`, result: 'Reviewed all four, with one note.' });
  assert.deepEqual(first.missing.done, ['first-lane'], 'its title and result line are the one thing the second read fetches');
  assert.equal(doc.done.length, 20);
  assert.deepEqual(doc.parked, { total: 6, overflow: 1, ready: 1 });
  assert.deepEqual(doc.machines.map((m) => [m.id, m.seen, m.last_finished]), [
    ['mac', at('20:58:00'), at('05:00:00')], ['muse-pro', '', ''], ['bot', at('20:56:10'), at('20:56:10')]]);
  assert.equal(doc.current, false);
});

test('a failed finish shows as failed, with its status words', () => {
  const v = vaultOf();
  move(v, 'Jobs/running/mac--render-trailer.md', 'Jobs/done/render-trailer.md', result('mac', '2026-12-28 15:59', '⚠️ failed (exit 124)', 'Ran out of its hour.'));
  commit(v, at('20:59:00'), 'runner: mac finished render-trailer (failed)');
  const row = settle(v).doc.done[0];
  assert.deepEqual([row.id, row.title, row.ok, row.status, row.result], ['render-trailer', 'Render the trailer', false, 'failed (exit 124)', 'Ran out of its hour.']);
});

test('a finish the snapshot already describes is not listed twice, and keeps the snapshot’s words', () => {
  const v = vaultOf();
  commit(v, '2026-12-28T05:00:40Z', 'runner: mac finished done-24 (ok)'); // the stamp in the file says 05:00
  const { doc, first } = settle(v);
  assert.equal(doc.done.filter((r) => r.id === 'done-24').length, 1);
  assert.equal(doc.done[0].result, 'Result 24.');
  assert.deepEqual(first.missing.done, []);
});

// ---------- running: what is real ----------
test('several claims on one computer are all running; one past the stall limit is not', () => {
  const v = vaultOf({ snapshot: false });
  const rows = (now) => settle(v, now).doc.running.filter((r) => r.machine === 'bot').map((r) => [r.id, Boolean(r.stalled)]);
  assert.deepEqual(rows(NOW), [['first-lane', false], ['second-lane', false], ['long-ago', true]]);
  const limit = Date.parse(at('20:50:00')) + 75 * 60e3; // muse_runner.STALL_AFTER after first-lane was taken
  assert.deepEqual(rows(limit - 1000), [['first-lane', false], ['second-lane', false], ['long-ago', true]]);
  assert.deepEqual(rows(limit), [['second-lane', false], ['long-ago', true], ['first-lane', true]], 'live ones first, then the stalled, oldest first');
});

test('a file in running/ that no runner took is said to be unclaimed, and is no sign of life', () => {
  const { doc } = settle(vaultOf({ snapshot: false }));
  const swept = doc.running.find((r) => r.id === 'swept-in');
  assert.deepEqual([swept.machine, swept.unclaimed, swept.started, swept.interrupted], ['muse-pro', true, '', 1]);
  assert.equal(doc.machines[1].seen, '', 'muse-pro’s runner was never seen');
  assert.ok(!doc.next.some((r) => r.lands === 'muse-pro' && r.machine === 'any'), 'so nothing is guessed onto it');
});

// ---------- next: order, reasons, landing ----------
test('a job that waits for another says so until that one is done (by a commit, or by the second read)', () => {
  const v = vaultOf({ snapshot: false });
  assert.deepEqual(settle(v).doc.next.find((r) => r.id === 'merge-rehearsal').after, ['night-review']);
  const byCommit = vaultOf({ snapshot: false });
  commit(byCommit, at('20:59:00'), 'runner: bot finished night-review (ok)');
  byCommit.files.delete('Jobs/night-review.md');
  const next = settle(byCommit).doc.next;
  assert.deepEqual([next[0].id, next[0].after], ['merge-rehearsal', undefined], 'priority 95 and nothing to wait for: first in line');
  const byFile = vaultOf({ snapshot: false });
  move(byFile, 'Jobs/night-review.md', 'Jobs/done/night-review.md'); // filed long ago: no commit in the recent history
  const { first, doc } = settle(byFile);
  assert.deepEqual(first.doc.next.find((r) => r.id === 'merge-rehearsal').after, ['night-review']);
  assert.deepEqual(first.missing.after, ['night-review']);
  assert.equal(doc.next[0].id, 'merge-rehearsal');
  assert.ok(!('after' in doc.next[0]));
});

test('waiting and set-aside jobs are one line in the runners’ order: a higher priority set aside runs before a lower one waiting', () => {
  const v = { files: new Map(), commits: [], snap: null, agents: null };
  job(v, 'Jobs/low.md', 'machine: bot\npriority: 0');
  job(v, 'Jobs/top.md', 'machine: bot\npriority: 75');
  job(v, 'Jobs/tie.md', 'machine: bot\npriority: 40');
  job(v, 'Jobs/not-yet.md', 'machine: bot\npriority: 99\nnot_before: 2099-01-01T00:00:00');
  job(v, 'Jobs/later/aside-40.md', 'machine: bot\npriority: 40\nparked_by: runner');
  job(v, 'Jobs/later/aside-20.md', 'machine: bot\npriority: 20\nparked_by: runner');
  job(v, 'Jobs/later/aside-waits.md', 'machine: bot\npriority: 90\nparked_by: runner\nafter: top');
  job(v, 'Jobs/later/aside-nobody.md', 'parked_by: runner');
  job(v, 'Jobs/later/parked-by-hand.md', 'machine: bot\npriority: 100'); // not the runner's: it is not in the line
  const { doc } = settle(v);
  assert.deepEqual(doc.next.map((r) => [r.from, r.id]), [ // the same list muse-os scripts/test_queue_status.py expects
    ['waiting', 'top'], ['waiting', 'tie'], ['overflow', 'aside-40'], ['overflow', 'aside-20'], ['waiting', 'low'],
    ['waiting', 'not-yet'], ['overflow', 'aside-waits'], ['overflow', 'aside-nobody']]);
  assert.deepEqual(doc.next[6].after, ['top']);
  assert.match(doc.next[7].skip, /no machine of its own/);
  assert.deepEqual(doc.parked, { total: 5, overflow: 4, ready: 0 });
});

test('an agent switched off in Agents.json holds its jobs, and they rank after the ready ones', () => {
  const v = vaultOf({ snapshot: false });
  job(v, 'Jobs/a-codex-job.md', 'machine: mac\nagent: codex\npriority: 80');
  v.agents = JSON.stringify({ agents: { claude: { enabled: true }, codex: { enabled: false } } });
  const next = settle(v).doc.next;
  const row = next.find((r) => r.id === 'a-codex-job');
  assert.equal(row.held, 'codex is switched off or on hold (Agents.json)');
  assert.ok(ids(next).indexOf('a-codex-job') > ids(next).indexOf('backup-photos'));
  v.agents = JSON.stringify({ agents: { claude: { enabled: true }, codex: { enabled: true, hold_until: '2026-12-28T15:00:00' } } }); // 3 PM in Boston: passed
  assert.ok(!('held' in settle(v).doc.next.find((r) => r.id === 'a-codex-job')));
  v.agents = '{ not json';
  assert.ok(settle(v).doc.next.filter((r) => r.from === 'waiting' && !r.skip && !r.note).every((r) => r.held), 'a broken Agents.json switches every agent off, as it does for the runner');
});

test('a computer that leaves its own ready job waiting is quiet, and a job for anyone goes elsewhere', () => {
  const v = vaultOf();
  v.files.delete('Jobs/running/mac--render-trailer.md'); // the Mac runs nothing
  v.commits = v.commits.filter((c) => !/mac/.test(c.messageHeadline));
  v.snap.machines[0].seen = '2026-12-24T14:00:00Z';
  v.snap.running = v.snap.running.filter((r) => r.machine !== 'mac');
  v.snap.next.find((r) => r.id === 'backup-photos').queued = at('18:00:00'); // ready for three hours
  const { doc } = settle(v);
  assert.deepEqual([doc.machines[0].quiet, doc.machines[0].waiting_since], [true, at('18:00:00')]);
  assert.ok(!doc.machines[2].quiet);
  assert.equal(doc.next.find((r) => r.id === 'backup-photos').queued, at('18:00:00'));
  assert.equal(doc.next.find((r) => r.id === 'anything-goes').lands, 'bot');
  v.snap.next.find((r) => r.id === 'backup-photos').queued = at('20:50:00'); // filed ten minutes ago: not quiet yet
  assert.ok(!settle(v).doc.machines[0].quiet);
});

test('a job for anyone lands on the computer with the shortest line for its size', () => {
  const v = { files: new Map(), commits: [], snap: null, agents: null };
  job(v, 'Jobs/running/mac--one.md', 'machine: mac');
  job(v, 'Jobs/running/bot--one.md', 'machine: bot');
  job(v, 'Jobs/running/bot--two.md', 'machine: bot');
  job(v, 'Jobs/anyone.md', 'machine: any');
  commit(v, at('20:55:00'), 'runner: mac took one');
  commit(v, at('20:50:00'), 'runner: bot took one');
  commit(v, at('20:50:05'), 'runner: bot took two');
  assert.equal(settle(v).doc.next[0].lands, 'bot', 'two of bot’s three lanes are busy; the Mac’s only one is');
  const nobody = { files: new Map(), commits: [], snap: null, agents: null };
  job(nobody, 'Jobs/anyone.md', '');
  assert.equal(settle(nobody).doc.next[0].lands, 'any', 'no runner was ever seen: no guess');
});

test('when the second read fails, the snapshot’s line stands in and the answer says it is partial', () => {
  const v = vaultOf();
  const { doc, missing } = liveQueue(v.snap, repoOf(v), NOW, BASE, {});
  assert.equal(doc.partial, true);
  assert.equal(missing.later.length, 8);
  assert.deepEqual(doc.next.map((r) => [r.from, r.id]), SAMPLE.snapshot.next.map((r) => [r.from, r.id]));
  v.files.delete('Jobs/later/overflow-b.md'); // gone since the snapshot: it does not stand in
  const again = liveQueue(v.snap, repoOf(v), NOW, BASE, {}).doc;
  assert.deepEqual(ids(again.next.filter((r) => r.from === 'overflow')), ['overflow-a']);
});

// ---------- the small readers ----------
test('a header is read the way the runner reads it', () => {
  assert.deepEqual({ ...headOf('---\nmachine: bot (the Tampa PC)\nTitle: "Hi: there"\n---\nbody') }, { machine: 'bot', title: '"Hi: there"' });
  assert.deepEqual({ ...headOf('model: opus\nmachine: mac\n---\nbody') }, { model: 'opus', machine: 'mac' }, 'a header that lost its opening line still counts');
  assert.deepEqual({ ...headOf('---\r\nmachine: mac\r\n---\r\nbody') }, { machine: 'mac' });
  assert.deepEqual({ ...headOf('just words\n') }, {});
  assert.deepEqual({ ...headOf(null) }, {});
});

test('a plain time is Boston’s clock, an offset is kept, anything else is no time', () => {
  const z = (v) => { const t = whenMs(v); return t == null ? null : new Date(t).toISOString().replace('.000', ''); };
  assert.equal(z('2026-12-28T21:00:00'), '2026-12-29T02:00:00Z');
  assert.equal(z('2026-07-01T09:00'), '2026-07-01T13:00:00Z');
  assert.equal(z('2026-12-28T21:00:00-08:00'), '2026-12-29T05:00:00Z');
  assert.equal(z('2026-12-28T21:00:00Z'), '2026-12-28T21:00:00Z');
  assert.equal(z('2026-12-28 21:00:00-0500'), '2026-12-29T02:00:00Z');
  assert.equal(z('2026-12-28'), '2026-12-28T05:00:00Z');
  for (const [wall, utc] of [['2026-03-08 01:59', '2026-03-08T06:59:00Z'], ['2026-03-08 03:00', '2026-03-08T07:00:00Z'], ['2026-11-01 00:30', '2026-11-01T04:30:00Z'], ['2026-11-01 02:00', '2026-11-01T07:00:00Z'], ['2027-03-14 03:00', '2027-03-14T07:00:00Z']]) assert.equal(z(wall), utc, wall);
  assert.equal(z('next tuesday'), null);
  assert.equal(z(''), null);
});

test('a result is its last block’s first line, as plain words, with nothing shaped like a token', () => {
  const text = `job${result('mac', '2026-12-27 08:00', '⚠️ failed (exit 1)', 'no')}${result('muse-pro', '2026-12-28 15:10', '✅ done', '\n- **Yes.** It [works](https://example.com/x) with `one command`.\n- more')}`;
  assert.deepEqual(resultOf(text), { ok: true, status: '', line: 'Yes. It works with one command.' });
  assert.equal(resultOf(`x${result('mac', '2026-07-04 12:00', '⚠️ failed (exit 124)', 'Ran out.')}`).status, 'failed (exit 124)');
  assert.equal(resultOf('no result here'), null);
  assert.equal(oneLine('Called it with Bearer abcdefgh12345678 and it worked.'), 'Called it with [hidden] and it worked.');
  assert.equal(oneLine('  ## [[Notes/Plan|the plan]] is __done__ '), 'the plan is done');
  const long = oneLine('word '.repeat(100));
  assert.equal(Array.from(long).length, 220);
  assert.ok(long.endsWith('…'));
});

test('only what the view draws passes: unknown fields, other sites’ links and odd values are dropped', () => {
  const out = queueOf({
    live: true, current: 'yes', partial: 1, as_of: at('20:00:00'), by: 'a test', secret: 'must not pass',
    running: [{ id: 'a', title: 'A', machine: 'mac', started: 'soon', stalled: 'yes', unclaimed: true, url: 'https://example.com/a', secret: 'x' }, { title: 'no id' }, 'junk'],
    next: [{ id: 'b', machine: 'any', lands: 'bot', from: 'waiting', priority: 500, after: ['c', 7, ''], queued: at('19:00:00'), url: `${BASE}b.md`, body: 'the whole job' }, { id: 'c', from: 'elsewhere' }],
    done: [{ id: 'd', finished: at('18:00:00'), ok: 'true', result: 'x'.repeat(500) }, { id: 'e', finished: 'never' }],
    machines: [{ id: 'mac', lanes: 99, seen: at('20:00:00'), quiet: true, token: 't' }],
    parked: { total: 12, overflow: -1, ready: 'many' }, limits: { stall_min: 75 },
  });
  assert.deepEqual(Object.keys(out), ['v', 'live', 'current', 'partial', 'as_of', 'by', 'running', 'next', 'done', 'machines', 'parked', 'limits']);
  assert.deepEqual([out.live, out.current, out.partial], [true, false, false]);
  assert.deepEqual(out.running, [{ id: 'a', title: 'A', machine: 'mac', started: '', unclaimed: true }]);
  assert.deepEqual(out.next, [{ id: 'b', title: 'b', machine: 'any', url: `${BASE}b.md`, lands: 'bot', from: 'waiting', priority: 100, queued: at('19:00:00'), after: ['c'] }]);
  assert.deepEqual(out.done.map((r) => [r.id, r.ok, r.result.length]), [['d', null, 240]]);
  assert.deepEqual(out.machines, [{ id: 'mac', lanes: 9, seen: at('20:00:00'), last_finished: '', quiet: true }]);
  assert.deepEqual(out.parked, { total: 12, overflow: 0, ready: 0 });
  assert.deepEqual(out.limits, { timeout_min: 60, stall_min: 75 });
  assert.equal(queueOf(null), null);
  assert.equal(queueOf([]), null);
});

// ---------- the route ----------
const ORIGIN = 'https://muselabs.app';
const MOO = 146852983;
const TOK = ['vault', 'key'].join('-');
const ENV = { FEED_GITHUB_TOKEN: TOK, FEED_GITHUB_CLIENT_ID: 'client-x' };

function fakeWorld(v, { status = 200, moreStatus = 200 } = {}) {
  const calls = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: url.href, body });
    if (url.origin !== 'https://api.github.com' || url.pathname !== '/graphql') throw new Error(`unexpected fetch ${url.href}`);
    const first = 'snap' in body.variables;
    const code = first ? status : moreStatus;
    if (code !== 200) return new Response('nope', { status: code });
    const { owner, name, ...vars } = body.variables;
    return new Response(JSON.stringify({ data: { repository: first ? repoOf(v) : moreOf(v, vars) } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, calls };
}
let world;
const use = (v, how) => { world = fakeWorld(v, how); globalThis.fetch = world.fetch; return world; };
test.beforeEach(() => { forget(); use(vaultOf()); });
async function session() {
  const key = await deriveKey(TOK, 'muse-feed session v1');
  const iat = Math.floor(NOW / 1000) - 3600;
  return seal(key, { t: 's', id: MOO, login: 'jasonmuse', iat, exp: iat + 90 * 86400 });
}
async function call(path, { signed = true, headers = {}, now = NOW } = {}) {
  const h = new Headers(headers);
  if (signed) h.set('cookie', `mf_s=${await session()}`);
  const res = await handle(new Request(`${ORIGIN}/feed/api/${path}`, { method: 'GET', headers: h }), ENV, { now });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers };
}

test('signed out, the queue answers nothing and nothing is fetched', async () => {
  const r = await call('queue', { signed: false });
  assert.equal(r.status, 401);
  assert.equal(world.calls.length, 0);
});

test('the queue is read from Jobs/ itself at request time; a second read fetches only what is not known yet', async () => {
  const r = await call('queue');
  assert.equal(r.status, 200);
  assert.equal(world.calls.length, 2, 'the queue, then the parked files’ headers');
  const vars = world.calls[0].body.variables;
  assert.match(vars.snap, /^main:.*queue\.json$/);
  assert.deepEqual([vars.root, vars.running, vars.later, vars.tip, vars.agents], ['main:Jobs', 'main:Jobs/running', 'main:Jobs/later', 'main', 'main:Notes/Muse OS/Agents.json']);
  assert.deepEqual([vars.owner, vars.name], ['jasonmuse', 'muse-os']);
  const more = world.calls[1].body;
  assert.equal(Object.keys(more.variables).filter((k) => /^l\d+$/.test(k)).length, 8);
  assert.deepEqual(Object.keys(more.variables).filter((k) => /^[da]\d+$/.test(k)), ['a0']);
  assert.match(more.query, /l0: object\(oid: \$l0\) \{ \.\.\. on Blob \{ text \} \}/);
  assert.deepEqual(r.json.queue, queueOf(settle(vaultOf()).doc), 'the same answer the pure merge gives, through the field filter');
  assert.deepEqual(r.json.queue.next.map((x) => x.id), SAMPLE.snapshot.next.map((x) => x.id));

  use(vaultOf()); // the same queue again: the parked files' headers are remembered by their git id
  const again = await call('queue', { headers: { 'if-none-match': r.headers.get('etag') } });
  assert.equal(again.status, 304, 'nothing moved: an ETag answers 304');
  assert.equal(world.calls.length, 1, 'and one read is all it takes: no parked file is read twice, no done-or-not question is asked twice');
});

test('change the queue and the next read shows it, with no new snapshot and no redeploy', async () => {
  const first = await call('queue');
  const v = vaultOf();
  move(v, 'Jobs/running/bot--second-lane.md', 'Jobs/done/second-lane.md', result('bot', '2026-12-28 15:57', '✅ done', 'Second lane is through.'));
  commit(v, at('20:57:00'), 'runner: bot finished second-lane (ok)');
  use(v);
  const second = await call('queue', { headers: { 'if-none-match': first.headers.get('etag') } });
  assert.equal(second.status, 200);
  assert.notEqual(second.headers.get('etag'), first.headers.get('etag'));
  assert.ok(!second.json.queue.running.some((x) => x.id === 'second-lane'));
  assert.deepEqual([second.json.queue.done[0].id, second.json.queue.done[0].result], ['second-lane', 'Second lane is through.']);
  assert.equal(second.json.queue.as_of, first.json.queue.as_of, 'the snapshot is the old one; the answer is not');
});

test('"is that job done?" is asked once for each state of Jobs/, and asked again when Jobs/ changes', async () => {
  const rehearsal = async () => (await call('queue')).json.queue.next.find((x) => x.id === 'merge-rehearsal');
  assert.deepEqual((await rehearsal()).after, ['night-review']);
  assert.equal(world.calls.length, 2);
  use(vaultOf());
  assert.deepEqual((await rehearsal()).after, ['night-review']);
  assert.equal(world.calls.length, 1, 'the same Jobs/ folder: the answer is remembered');

  const moved = vaultOf();
  move(moved, 'Jobs/night-review.md', 'Jobs/done/night-review.md'); // done, with no runner commit to say so
  use(moved);
  assert.ok(!('after' in (await rehearsal())), 'Jobs/ changed, so it asked again, and the job is done now');
  assert.equal(world.calls.length, 2);

  use(vaultOf()); // and filed again: out of done/, back in line
  assert.deepEqual((await rehearsal()).after, ['night-review'], 'a job that left done/ is waited for again');
  assert.equal(world.calls.length, 2);
});

test('a parked job that names a job to wait for gets its answer in the same request (a third read, once)', async () => {
  const v = vaultOf();
  job(v, 'Jobs/later/overflow-c.md', 'machine: bot\nparked_by: runner\npriority: 70\nafter: long-done, not-yet');
  job(v, 'Jobs/done/long-done.md', 'machine: bot'); // finished long ago: no commit in the recent history, not in the snapshot
  use(v);
  const row = (await call('queue')).json.queue.next.find((x) => x.id === 'overflow-c');
  assert.deepEqual([row.from, row.after], ['overflow', ['not-yet']], 'the done one is not waited for, even on the first answer');
  assert.equal(world.calls.length, 3, 'the queue, the parked headers, then the two jobs that header named');
  assert.deepEqual(Object.values(world.calls[2].body.variables).filter((x) => /Jobs\/done\//.test(x)).sort(), ['main:Jobs/done/long-done.md', 'main:Jobs/done/not-yet.md']);
  use(v);
  await call('queue');
  assert.equal(world.calls.length, 1, 'and nothing is asked again while Jobs/ stays as it is');
});

test('a finished job whose file is gone is asked for once, not on every look', async () => {
  const v = vaultOf();
  commit(v, at('20:59:30'), 'runner: bot finished ghost-job (ok)'); // the commit is there, the file is not (moved since)
  use(v);
  const first = (await call('queue')).json.queue.done[0];
  assert.deepEqual([first.id, first.title, first.ok, first.result], ['ghost-job', 'ghost-job', true, undefined]);
  assert.equal(world.calls.length, 2);
  use(v);
  await call('queue');
  assert.equal(world.calls.length, 1);
});

test('only known fields pass, whatever the snapshot file holds', async () => {
  const v = vaultOf();
  v.snap.secret = 'must not pass';
  v.snap.next.find((x) => x.from === 'backlog').body = 'the whole job file';
  v.snap.done[0].url = 'https://example.com/elsewhere';
  use(v);
  const q = (await call('queue')).json.queue;
  assert.ok(!('secret' in q) && !('jobs_tree' in q));
  assert.ok(q.next.every((x) => !('body' in x)));
  assert.ok(!('url' in q.done[0]));
});

test('no snapshot file yet: the live queue still answers; no Jobs/ and no snapshot: told plainly with a 200', async () => {
  use(vaultOf({ snapshot: false }));
  const live = await call('queue');
  assert.equal(live.status, 200);
  assert.deepEqual([live.json.queue.live, live.json.queue.as_of, live.json.queue.running.length], [true, '', 5]);
  use({ files: new Map(), commits: [], snap: null, agents: null });
  const none = await call('queue');
  assert.equal(none.status, 200);
  assert.equal(none.json.queue, null);
  const old = { files: new Map(), commits: [], snap: structuredClone(SAMPLE.snapshot), agents: null };
  use(old);
  const kept = (await call('queue')).json.queue;
  assert.deepEqual([kept.live, kept.running.length, kept.next.length], [false, 5, 12], 'only the snapshot could be read: it is shown as what it is, not as live');
});

test('GitHub down: a plain error the page turns into its problem line; a failed second read still answers', async () => {
  use(vaultOf(), { status: 502 });
  assert.ok((await call('queue')).status >= 500);
  use(vaultOf(), { status: 401 });
  const refused = await call('queue');
  assert.deepEqual([refused.status, refused.json.error], [503, 'vault_key']);
  const v = vaultOf();
  move(v, 'Jobs/running/bot--first-lane.md', 'Jobs/done/first-lane.md', result('bot', '2026-12-28 15:56', '✅ done', 'Done.'));
  commit(v, at('20:56:10'), 'runner: bot finished first-lane (ok)');
  use(v, { moreStatus: 502 });
  const r = await call('queue');
  assert.equal(r.status, 200);
  assert.equal(r.json.queue.partial, true);
  assert.deepEqual([r.json.queue.done[0].id, r.json.queue.done[0].title, r.json.queue.done[0].result], ['first-lane', 'first-lane', undefined]);
  assert.deepEqual(r.json.queue.next.filter((x) => x.from === 'overflow').map((x) => x.id), ['overflow-a', 'overflow-b'], 'the snapshot’s line stands in');
});
