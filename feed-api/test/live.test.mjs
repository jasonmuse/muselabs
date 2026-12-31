import test from 'node:test';
import assert from 'node:assert/strict';
import {live,sources} from '../live.js';
const blob=x=>({text:JSON.stringify(x)});
test('live paths override stale claims, never leak body and order decisions by score',()=>{
 const s={running_now:[{machine:'mac'}],needs_jason:['a','b','c','d','e'].map(id=>({id,title:id}))};
 const repo={decisions:blob({version:1,items:{a:{resolved:true},b:{value:5,minutes:20},c:{value:4,minutes:2},d:{value:3,urgency:3,minutes:1}}}),
 pendingJobs:{entries:[]},activeJobs:{entries:[{name:'muse-pro--render.md',type:'blob',object:{text:'---\ntitle: reel\n---\nPRIVATE'}}]},
 posterQueue:blob({items:[{id:'p',at:'2026-01-01T00:00:00Z'}]}),receipts:blob({id:'p',postedAt:'2026-01-01'})};
 const out=live(s,repo);
 assert.equal(out.running_now.length,1);assert.equal(out.queues['muse-pro'].running,1);
 assert.ok(!JSON.stringify(out).includes('PRIVATE'));assert.deepEqual(out.start_here.map(x=>x.id),['d','c','b']);
 assert.equal(out.posting_health.today.length,0);assert.equal(out.needs_jason.length,4);
});
test('an ask that was put back says when, so an old tap on it no longer counts',()=>{
 const items={a:{reopened:'2026-12-28T20:00:00Z'},b:{reopened:'a while ago'},c:{resolved:'x',reopened:'2026-12-28T20:00:00Z'}};
 const out=live({needs_jason:['a','b','c','d'].map(id=>({id,title:id}))},{decisions:blob({version:1,items})});
 assert.deepEqual(out.needs_jason.map(n=>[n.id,n.asked]),[['a','2026-12-28T20:00:00Z'],['b',undefined],['d',undefined]]);
});
test('missing sources preserve snapshot, expired usage is unknown',()=>{
 const s={running_now:[{machine:'mac'}]};
 assert.deepEqual(live(s,{}),s);
 assert.match(live(s,{capacity:blob({checked:'2020-01-01'})}).usage[0].value,/unknown/);
});
test('the Poster queue is not a GraphQL source: past 512,000 bytes it would come back cut',()=>{
 assert.ok(!sources.includes('queue.json'));
});
test('bot has its own line, and jobs the runner set aside are in it, in the order they run',()=>{
 const job=(name,head)=>({name,type:'blob',object:{text:'---\n'+head+'\n---\nPRIVATE'}});
 const out=live({queues:{}},{
  activeJobs:{entries:[job('bot--now.md','title: Now')]},
  pendingJobs:{entries:[job('b.md','machine: bot\npriority: 80\ntitle: "Second: b"'),job('d.md','machine: bot\npriority: 99\nnot_before: 2999-01-01T00:00:00Z\ntitle: Last')]},
  laterJobs:{entries:[job('c.md','machine: bot\npriority: 40\ntitle: Third\nparked_by: runner'),job('a.md','machine: bot\npriority: 95\ntitle: First\nparked_by: runner'),job('x.md','machine: bot\ntitle: Waits for a go')]},
 });
 assert.equal(out.running_now[0].machine,'bot');assert.equal(out.queues.bot.running,1);
 assert.deepEqual(out.queues.bot.waiting_titles,['First','Second: b','Third','Last · after 2999-01-01T00:00:00Z']);
 assert.ok(!JSON.stringify(out).includes('PRIVATE')&&!JSON.stringify(out).includes('Waits for a go'));
});
