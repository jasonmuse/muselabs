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
test('missing sources preserve snapshot, expired usage is unknown',()=>{
 const s={running_now:[{machine:'mac'}]};
 assert.deepEqual(live(s,{}),s);
 assert.match(live(s,{capacity:blob({checked:'2020-01-01'})}).usage[0].value,/unknown/);
});
test('the Poster queue is not a GraphQL source: past 512,000 bytes it would come back cut',()=>{
 assert.ok(!sources.includes('queue.json'));
});
