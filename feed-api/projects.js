// The 🗂️ Projects tab (Moo, Dec 9: "I want to diversify and scale up and not forget about anything").
//
// Every project on Moo's Projects board, at a glance: its status, when it last moved, what's in flight, what it needs
// from him, what's next and its links. The board is `Projects board.md` at the top of his private vault, which every
// agent keeps current (AGENTS.md › The agent log, rule 6). The API reads it with the rest of the vault in the same
// GitHub call and parses it here, so the tab is always as fresh as the board and costs no Claude turn, no Action and
// no extra commit. Its format is the one muse-os scripts/board.py reads (see the bottom of the board):
//
//   ## 🙋 Waiting on Moo / ### 🔥 Now / 1. **Project** · **The ask** · detail · [link](https://…)
//   ## 🏗️ Projects / ### 🔨 Building now / #### Name · aka / - **Status:** … (Last, In flight, Needs you, Next, Links)
//
// Only these fields pass, each capped; the page draws every word as text and opens https links only.

const SEP = ' · ';
const FIELDS = { status: 'status', last: 'last', 'in flight': 'inFlight', 'needs you': 'needsYou', next: 'next', links: 'links' };
const LINK = /\[([^\]]{1,120})\]\((https:\/\/[^)\s]{1,600})\)/g;
const TRAILING_LINK = /\s*·\s*\[([^\]]{1,120})\]\((https:\/\/[^)\s]{1,600})\)\s*$/;
const TODO = /^(\d+)\.\s+\*\*(.+?)\*\*\s*·\s*\*\*(.+?)\*\*\s*·\s*(.+)$/;
const FIELD = /^-\s+\*\*([^*]+?):\*\*\s*(.*)$/;
const UPDATED = /^Updated:\s*(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})\s*ET(?:\s*·\s*(.+))?$/;
const DAY = /^(\d{4}-\d{2}-\d{2})\b/;
const MAX_PROJECTS = 120;
const MAX_TODO = 60;

const cap = (s, n) => {
  const t = String(s == null ? '' : s).trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
// Leading emoji and symbols off a heading ("🔨 Building now" → "Building now").
const plain = (s) => String(s).replace(/^[^\p{L}\p{N}(#@]+/u, '').trim();
const emojiOf = (s) => { const m = /^([^\p{L}\p{N}\s(#@]+)/u.exec(String(s).trim()); return m ? m[1].trim() : ''; };
const empty = (v) => { const t = String(v || '').trim(); return !t || /^(—|-|none|nothing( new)?)\.?$/i.test(t) ? '' : t; };
const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'project';

// "2026-12-09" + "08:25" in Boston → an ISO time (the board writes ET, daylight saving or not).
function etIso(day, hm) {
  const [h, m] = hm.split(':').map(Number);
  const base = Date.parse(`${day}T00:00:00Z`) + h * 36e5 + m * 6e4;
  if (!Number.isFinite(base)) return '';
  for (const off of [5, 4]) {
    const t = base + off * 36e5;
    const shown = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(t);
    if (Number(shown) === h) return new Date(t).toISOString();
  }
  return new Date(base + 5 * 36e5).toISOString();
}

export function parseBoard(text) {
  const out = { at: '', by: '', todo: [], projects: [] };
  if (typeof text !== 'string' || !text) return null;
  let section = null; let sub = null; let group = null; let groupEmoji = ''; let groupOrder = 0; let app = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const u = UPDATED.exec(line);
    if (u) { out.at = etIso(u[1], u[2]); out.by = cap(u[3] || '', 120); continue; }
    if (line.startsWith('## ')) {
      const t = plain(line.slice(3)).toLowerCase();
      section = t.includes('waiting on') ? 'todo' : t.includes('projects') ? 'projects' : null;
      sub = null; app = null;
      continue;
    }
    if (line.startsWith('### ')) {
      sub = plain(line.slice(4)); app = null;
      if (section === 'projects') { group = sub; groupEmoji = emojiOf(line.slice(4)); groupOrder += 1; }
      continue;
    }
    if (section === 'projects' && line.startsWith('#### ')) {
      if (out.projects.length >= MAX_PROJECTS) { app = null; continue; }
      const head = plain(line.slice(5));
      const i = head.indexOf(SEP);
      const name = i < 0 ? head : head.slice(0, i);
      let id = slug(name); while (out.projects.some((p) => p.id === id)) id += '-2';
      app = { id, name: cap(name, 80), aka: cap(i < 0 ? '' : head.slice(i + SEP.length), 120), group: cap(group || '', 60), groupEmoji: cap(groupEmoji, 8), groupOrder,
        status: '', lastDay: '', last: '', inFlight: '', needsYou: '', next: '', links: [] };
      out.projects.push(app);
      continue;
    }
    if (section === 'todo') {
      const m = TODO.exec(line);
      if (!m || out.todo.length >= MAX_TODO) continue;
      let detail = m[4]; let link = null;
      const t = TRAILING_LINK.exec(detail);
      if (t) { link = { label: cap(t[1], 80), url: t[2] }; detail = detail.slice(0, t.index); }
      out.todo.push({ tier: cap(sub || '', 40), project: cap(plain(m[2]), 80), item: cap(m[3], 200), detail: cap(empty(detail), 400), link });
      continue;
    }
    if (section === 'projects' && app) {
      const m = FIELD.exec(line);
      const key = m && FIELDS[m[1].trim().toLowerCase()];
      if (!key) continue;
      const value = m[2].trim();
      if (key === 'last') {
        const d = DAY.exec(value);
        app.lastDay = d ? d[1] : '';
        app.last = cap(empty((d ? value.slice(d[0].length) : value).replace(/^\s*(—\s*)?·?\s*/, '')), 500);
      } else if (key === 'links') {
        for (const [, label, url] of value.matchAll(LINK)) if (app.links.length < 16) app.links.push({ label: cap(label, 60), url });
      } else {
        app[key] = cap(empty(value), 600);
      }
    }
  }
  return out.projects.length ? out : null;
}
