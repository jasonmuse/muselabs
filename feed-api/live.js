// Read alongside the existing authenticated vault query. Return only bounded display fields.
// The Poster's queue is not in this list: GraphQL hands back only a file's first 512,000 bytes, and the queue
// outgrows that. conductor.js, the one page that shows posting health, reads it whole and adds it as posterQueue.
export const sources = `
  pendingJobs: object(expression:"HEAD:Jobs") { ... on Tree { entries { name type object { ... on Blob { text } } } } }
  laterJobs: object(expression:"HEAD:Jobs/later") { ... on Tree { entries { name type object { ... on Blob { text } } } } }
  activeJobs: object(expression:"HEAD:Jobs/running") { ... on Tree { entries { name type object { ... on Blob { text } } } } }
  completions: object(expression:"HEAD") { ... on Commit { history(first:24,path:"Jobs/done") { nodes { committedDate messageHeadline } } } }
  receipts: object(expression:"HEAD:Notes/Poster/posted.jsonl") { ... on Blob { text } }
  capacity: object(expression:"HEAD:Notes/Muse OS/Capacity.json") { ... on Blob { text } }
  decisions: object(expression:"HEAD:Notes/Muse OS/Decisions.json") { ... on Blob { text } }
`;
const parse = text => { try { return JSON.parse(text); } catch { return null; } };
const list = x => Array.isArray(x) ? x : [];
const stamp = x => typeof x === 'string' && Number.isFinite(Date.parse(x));
const text = x => typeof x === 'string' ? x.slice(0,150) : '';
function jobs(tree) {
  return list(tree?.entries).filter(e => e?.type === 'blob' && /\.md$/.test(e.name) && !/^(README|RULES)\.md$/i.test(e.name)).map(e => {
    const head = /^---\s*\n([\s\S]*?)\n---/.exec(e.object?.text?.slice(0,4000) || '')?.[1] || '';
    const machine = /^(mac|muse-pro|bot)--/.exec(e.name)?.[1] || /^machine:[ \t]*(mac|muse-pro|bot)\s*$/m.exec(head)?.[1] || 'any';
    const after = /^not_before:[ \t]*(.+)$/m.exec(head)?.[1];
    const title = text(/^title:[ \t]*(.+)$/m.exec(head)?.[1] || e.name.replace(/\.md$/, ''));
    // The runner keeps a short line in Jobs/ and sets the rest of its own line aside in Jobs/later/ under this mark. Those
    // are still coming tonight; anything else in later/ waits for a day or a go.
    const aside = /^parked_by:[ \t]*runner\s*$/m.test(head);
    const priority = Number(/^priority:[ \t]*(\d+)/m.exec(head)?.[1]) || 0;
    return { machine, title: title.replace(/^("|')(.*)\1$/, '$2'), after: stamp(after) ? after : '', aside, priority };
  });
}
export function live(state, repo, now=Date.now()) {
  if (!state || typeof state !== 'object') return state;
  const out = {...state};
  const rules = parse(repo.decisions?.text);
  if (rules?.version === 1 && Array.isArray(state.needs_jason)) {
    const seen = new Set();
    const scores = [];
    out.needs_jason = state.needs_jason.filter(n => {
      if (!n?.id || seen.has(n.id)) return false;
      seen.add(n.id);
      const r = rules.items?.[n.id];
      if (r?.resolved || r?.delegated || r?.blocked) return false;
      return true;
    }).map(n => {
      const r = rules.items?.[n.id];
      const mins = Math.max(1,Number(r?.minutes)||5);
      const urgency = stamp(r?.until) && Date.parse(r.until)<now ? 1 : Number(r?.urgency)||1;
      const score = (Number(r?.value)||1)*urgency/mins;
      const title = text(r?.action || n.title);
      scores.push({id:n.id, title, score, effort_min:mins, effort:'~'+mins+' min', why:text(r?.why)});
      // Put back with `hub.py reopen`: the page counts only taps from after that, so the ✕ or ✓ that closed it can't hide it.
      return {...n,title:title+' · ~'+mins+' min',unblocks:text(r?.why || n.unblocks),...(stamp(r?.reopened) ? {asked:r.reopened} : {})};
    });
    out.start_here = scores.sort((a,b)=>b.score-a.score).slice(0,3).map((s,i)=>({...s,rank:i+1}));
  }
  if (Array.isArray(repo.pendingJobs?.entries)) {
    const claimed = jobs(repo.activeJobs);
    const due = j => (j.after && Date.parse(j.after)>now ? Date.parse(j.after) : 0);
    const waiting = [...jobs(repo.pendingJobs),...jobs(repo.laterJobs).filter(j=>j.aside)].sort((a,b)=>due(a)-due(b) || b.priority-a.priority);
    out.running_now = [...claimed,...list(state.running_now).filter(r=>r?.machine==='onyx-vm' && now-Date.parse(state.generated_at)<30*60000)];
    out.queues = {...state.queues};
    for (const m of ['bot','mac','muse-pro','any']) {
      const next = waiting.filter(j=>j.machine===m);
      const running = claimed.filter(j=>j.machine===m).length;
      if (m==='any' && !running && !next.length) continue;
      out.queues[m] = {...out.queues[m],running,waiting:next.length,waiting_titles:next.map(j=>j.title+(j.after && Date.parse(j.after)>now?' · after '+j.after:''))};
    }
    const history = list(repo.completions?.history?.nodes).filter(c=>stamp(c?.committedDate) && Date.parse(c.committedDate)<=now && now-Date.parse(c.committedDate)<3600000);
    const recent = history.flatMap(c=>{
      const m=/^runner: (mac|muse-pro|bot) finished (.+?) \(ok\)$/.exec(c.messageHeadline);
      return m ? [{machine:m[1],title:text(m[2]).replaceAll('-',' '),time:c.committedDate}] : [];
    });
    out.done_today = [...recent,...list(state.done_today).filter(x=>!recent.some(c=>x?.machine===c.machine && Math.abs(Date.parse(x.time)-Date.parse(c.time))<90000))].sort((a,b)=>Date.parse(b?.time)-Date.parse(a?.time));
  }
  const cap = parse(repo.capacity?.text);
  if (stamp(cap?.checked)) {
    const windows = ['300','10080'].map(k=>{
      const w = cap.codex?.[k];
      return Number.isFinite(w?.used_percent) && Date.parse(w.resets)>now && now-Date.parse(w.measured)<7200000 ? (100-w.used_percent)+'% left' : 'unknown';
    });
    const value = '5h '+windows[0]+' · week '+windows[1];
    out.usage = [...list(state.usage).filter(x=>x?.name!=='Codex usage'),{name:'Codex usage',value,source:'PC meter · '+cap.checked,date:cap.checked.slice(0,10)}];
    out.agents = list(state.agents).map(a=>a?.id==='codex'?{...a,usage:value,detail:'PC meter checked '+cap.checked,usage_source:'PC meter'}:a);
  }
  const queue=parse(repo.posterQueue?.text);
  if (Array.isArray(queue?.items) && typeof repo.receipts?.text==='string') {
    const posted=new Set(repo.receipts.text.split('\n').map(parse).filter(x=>x?.postedAt).map(x=>x.id));
    const pending=queue.items.filter(x=>stamp(x?.at) && !posted.has(x.id) && x.status!=='posted' && !['cancelled','canceled','skipped'].includes(x.status)).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    out.posting_health={source:'Poster queue and receipts at page load',last_48h:pending.filter(x=>Date.parse(x.at)<now).length+' past due without a receipt',today:pending.slice(0,16).map(x=>({account:text(x.page),item:text(x.id),slot:x.at,state:Date.parse(x.at)<now?'past due':'queued',detail:text(x.platform)}))};
  }
  return out;
}
