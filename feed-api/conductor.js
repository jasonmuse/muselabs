import { live as readLive, sources } from './live.js';
// 🎛️ Conductor on muselabs.app/feed (Moo, Dec 16: "fuck the spaces, fuck the artifacts" — Conductor's home is
// this site, fed by the vault, so every agent and no agent owns the surface).
//
// - What it shows: Muse Conductor's state — every machine, agent, queue, the one canonical list of what
//   waits on Moo, today's posting health, and what changed lately — from Notes/Muse OS/Conductor state.json
//   in the vault, which the Onyx lane rebuilds about every 20 minutes. That file is the source of truth;
//   this route only reads it, and the page only draws it. Nothing here writes anything.
// - The state lives outside the feed's folder (it belongs to Muse OS, not to the feed), so it is read with
//   one GraphQL blob call, the same way the feed's own call reads Jobs/running and the Poster's log. The
//   Poster's queue, for the posting health, comes raw beside it: it outgrows what GraphQL hands back.
// - Read only when the tab opens (GET conductor, with an ETag), so the feed's own call stays small.
// - Only known fields pass, every link is https, every list is capped. The page draws every word as text.
import { clean, digest, json, parseJSON } from './lib.js';
import { QUEUE_PATH } from './poster.js';

export const STATE_PATH = 'Notes/Muse OS/Conductor state.json';

const s = (v, max = 400) => clean(typeof v === 'number' ? String(v) : v, max);
const https = (v) => (typeof v === 'string' && /^https:\/\/[^\s<>"']{1,2000}$/i.test(v.trim()) ? v.trim() : '');
const list = (v, fn, max = 40) => (Array.isArray(v) ? v.map(fn).filter((x) => x !== '' && x != null).slice(0, max) : []);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const stamp = (v) => { const t = s(v, 40); return t && Date.parse(t) ? t : ''; };
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
const slug = (v, max = 30) => { const t = s(v, max).toLowerCase(); return /^[a-z0-9][a-z0-9-]*$/.test(t) ? t : ''; };

function machineOf(m) {
  if (!m || typeof m !== 'object') return null;
  const id = slug(m.id);
  const name = s(m.name, 60);
  if (!id || !name) return null;
  return { id, name, status: s(m.status, 40).toLowerCase(), last_activity: stamp(m.last_activity), evidence: s(m.evidence, 1500) };
}

function agentOf(a) {
  if (!a || typeof a !== 'object') return null;
  const id = slug(a.id);
  const name = s(a.name, 60);
  if (!id || !name) return null;
  const out = { id, name, role: s(a.role, 80), status: s(a.status, 60), detail: s(a.detail, 1800) };
  // Usage is shown only with the source and date the state file itself carries; without them it does not pass.
  if (typeof a.usage === 'string' && a.usage && typeof a.usage_source === 'string' && a.usage_source) {
    out.usage = s(a.usage, 200);
    out.usage_source = s(a.usage_source, 300);
    out.usage_date = day(a.usage_date);
  }
  return out;
}

function queueOf(q) {
  if (!q || typeof q !== 'object' || Array.isArray(q)) return null;
  return {
    waiting: num(q.waiting) ?? 0,
    running: num(q.running) ?? 0,
    parked_later: num(q.parked_later),
    waiting_titles: list(q.waiting_titles, (t) => s(t, 300), 40),
  };
}

// The payload an approval-class needs item carries (Dec 18, 2026), the same sanitized shape
// feed-api/index.js passes in the Hub payload: a merge approval's repo (name only) + PR number,
// or a decision approval's options. Anything else is dropped.
function approvalOf(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
  const out = {};
  const kind = a.kind === 'merge' || a.type === 'merge' ? 'merge' : a.kind === 'decision' || a.type === 'decision' ? 'decision' : '';
  if (kind) out.kind = kind;
  const repo = typeof a.repo === 'string' ? a.repo.trim().split('/').pop() : '';
  if (/^[A-Za-z0-9._-]{1,100}$/.test(repo) && !/^\.+$/.test(repo)) out.repo = repo;
  const pr = Number(a.pr ?? a.number);
  if (Number.isInteger(pr) && pr >= 1 && pr <= 999999) out.pr = pr;
  const options = (Array.isArray(a.options) ? a.options : []).slice(0, 6)
    .map((o) => (typeof o === 'string' ? { key: s(o, 60), label: s(o, 120) } : o && typeof o === 'object' ? { key: s(o.key || o.label, 60), label: s(o.label || o.key, 120) } : null))
    .filter((o) => o && o.label);
  if (options.length) out.options = options;
  return Object.keys(out).length ? out : null;
}

function needOf(n) {
  if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !/^[A-Za-z0-9._~-]{1,120}$/.test(n.id)) return null;
  const title = s(n.title, 400);
  if (!title) return null;
  const approval = approvalOf(n.approval);
  const out = { id: n.id, group: slug(n.group) || 'taps', title, unblocks: s(n.unblocks, 400), added: day(n.added), source: s(n.source, 200),
    class: n.class === 'approval' || approval ? 'approval' : 'his', ...(approval ? { approval } : {}) };
  const link = https(n.link);
  if (link) out.link = link;
  const preview = https(n.preview);
  if (preview) out.preview = preview;
  const previewLink = https(n.preview_link);
  if (previewLink) out.preview_link = previewLink;
  return out;
}

function startHereOf(x) {
  if (!x || typeof x !== 'object') return null;
  const rank = typeof x.rank === 'number' && Number.isFinite(x.rank) && x.rank >= 1 ? Math.round(x.rank) : null;
  if (!rank) return null;
  const one = (i) => (typeof i === 'string' && /^[A-Za-z0-9._~-]{1,120}$/.test(i) ? i : null);
  const ids = (Array.isArray(x.ids) ? x.ids : [x.id]).map(one).filter(Boolean);
  if (!ids.length || (Array.isArray(x.ids) && ids.length !== x.ids.length)) return null;
  return { ids, rank, title: s(x.title, 300), value: s(x.value, 300), sensitivity: s(x.sensitivity, 300), effort: s(x.effort, 120), why: s(x.why, 400) };
}

function slotOf(p) {
  if (!p || typeof p !== 'object') return null;
  const item = s(p.item, 200);
  if (!item) return null;
  return { account: s(p.account, 60), item, slot: stamp(p.slot), state: s(p.state, 30).toLowerCase(), detail: s(p.detail, 700) };
}

function changeOf(c) {
  if (!c || typeof c !== 'object') return null;
  const what = s(c.what, 700);
  if (!what) return null;
  return { date: day(c.date), what, where: s(c.where, 200), state: s(c.state, 30).toLowerCase() };
}

// The state file, cut down to what the page draws. Anything the lane adds later stays in the vault until
// it is named here, so a new field can never leak onto the page by accident.
export function conductorOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const queues = {};
  if (raw.queues && typeof raw.queues === 'object' && !Array.isArray(raw.queues)) {
    for (const [k, v] of Object.entries(raw.queues)) { const id = slug(k); const q = id ? queueOf(v) : null; if (id && q) queues[id] = q; }
  }
  const score = raw.scoreboard && typeof raw.scoreboard === 'object' && !Array.isArray(raw.scoreboard) ? raw.scoreboard : null;
  const health = raw.posting_health && typeof raw.posting_health === 'object' && !Array.isArray(raw.posting_health) ? raw.posting_health : null;
  const out = {
    generated_at: stamp(raw.generated_at),
    generated_by: s(raw.generated_by, 80),
    machines: list(raw.machines, machineOf, 8),
    agents: list(raw.agents, agentOf, 8),
    queues,
    running_now: list(raw.running_now, (r) => (r && typeof r === 'object' ? { job: s(r.job, 200), machine: slug(r.machine), title: s(r.title, 300) } : null), 40),
    needs_jason: list(raw.needs_jason, needOf, 200),
    start_here: list(raw.start_here, startHereOf, 3).sort((a, b) => a.rank - b.rank),
    posting_health: health ? { today: list(health.today, slotOf, 40), last_48h: s(health.last_48h, 1500), source: s(health.source, 700) } : null,
    live_changes: list(raw.live_changes, changeOf, 60),
    done_today: list(raw.done_today, (d) => (d && typeof d === 'object' ? { machine: slug(d.machine), time: stamp(d.time), title: s(d.title, 400) } : null), 60),
    usage: list(raw.usage, (u) => (u && typeof u === 'object' ? { name: s(u.name, 80), value: s(u.value, 200), note: s(u.note, 700), source: s(u.source, 300), date: day(u.date) } : null), 12),
    scoreboard: score ? { jobs_done_total: num(score.jobs_done_total), muse_shelf: s(score.muse_shelf, 700), muse_commute: s(score.muse_commute, 700), frog_quest_plus: s(score.frog_quest_plus, 700), money_lifetime: s(score.money_lifetime, 700), source: s(score.source, 300) } : null,
  };
  for (const [k, v] of Object.entries(out)) if (v === '' || v === null || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)) delete out[k];
  return out;
}

const STATE_QUERY = `query($owner: String!, $name: String!, $state: String!) {
  repository(owner: $owner, name: $name) {
    ${sources}
    state: object(expression: $state) { ... on Blob { text } }
  }
}`;

export function makeConductorRoutes(h) {
  const { HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, readWhole, branch } = h;

  // One GitHub call for the state file, wherever the feed's data home is: the state sits in that repo's
  // Muse OS notes, a repo path of its own, not inside the feed's folder. The Poster's queue is read beside it,
  // for the posting health only: if that read fails, the page still comes, with the state's own posting health.
  async function getConductor(ctx) {
    await needUser(ctx);
    const where = place(ctx.env);
    if (!where) throw new HttpError(503, 'setup', 'the feed’s data home is not set');
    const [r, queue] = await Promise.all([
      fetch(`${apiBase(ctx.env)}/graphql`, {
        method: 'POST',
        headers: ghHeaders(ctx.env.FEED_GITHUB_TOKEN, { 'content-type': 'application/json' }),
        body: JSON.stringify({ query: STATE_QUERY, variables: { owner: where.owner, name: where.repo, state: `${branch}:${STATE_PATH}` } }),
      }),
      readWhole(ctx.env, QUEUE_PATH, 'queue').catch(() => null),
    ]);
    if (!r.ok) throw vaultTrouble(r.status, 'conductor');
    const j = parseJSON(await r.text()) || {};
    const repo = j.data && j.data.repository;
    if (!repo) throw new HttpError(503, 'vault_key', 'the vault key can’t see the feed’s repo');
    const text = repo.state && typeof repo.state.text === 'string' ? repo.state.text : null;
    const out = { conductor: text ? conductorOf(readLive(parseJSON(text), { ...repo, posterQueue: { text: queue } })) : null };
    const etag = `W/"${await digest(JSON.stringify(out))}"`;
    if (ctx.request.headers.get('if-none-match') === etag) return json(null, 304, { etag });
    return json(out, 200, { etag });
  }

  return { 'GET conductor': getConductor };
}
