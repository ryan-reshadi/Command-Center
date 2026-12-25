import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutoSync,autoSyncKey,readAutoSyncPreference} from '../public/auto-sync.js';
const A='a'.repeat(64),B='b'.repeat(64);
const flush=async()=>{await Promise.resolve();await Promise.resolve();};
function harness(){
 const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
 let time=0,seq=0,snap={account:null,loaded:false,configured:false,busy:false,conflict:null,dirty:false},loadResult={status:'ok'},saveResult={status:'ok'},loads=[],saves=[];
 const timers=new Map();
 const ctl=createAutoSync({storage,getSnapshot:()=>snap,now:()=>time,setTimer:(fn,ms)=>{let id=++seq;timers.set(id,{fn,at:time+ms});return id},clearTimer:id=>timers.delete(id),
 load:async t=>{loads.push(t);if(loadResult.status==='ok'){snap.loaded=true;snap.configured=true;snap.conflict=null}return loadResult},
 save:async t=>{saves.push(t);if(saveResult.status==='ok')snap.dirty=false;return saveResult}});
 async function advance(ms){const end=time+ms;while(true){const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;time=next[1].at;timers.delete(next[0]);next[1].fn();await flush()}time=end;await flush()}
 function attach(a){snap={account:a,loaded:false,configured:false,busy:false,conflict:null,dirty:false};ctl.attach(a)}
 return {ctl,storage,data,loads,saves,advance,attach,get snap(){return snap},set loadResult(v){loadResult=v},set saveResult(v){saveResult=v}};
}
test('guest and signed-in default off; explicit per-account opt-in only',async()=>{
 const h=harness();h.attach(null);assert.equal(h.ctl.setEnabled(true),false);
 h.attach(A);h.snap.dirty=true;h.ctl.markDirty();await h.advance(120000);assert.equal(h.loads.length,0);assert.equal(h.saves.length,0);
 h.ctl.setEnabled(true);await flush();assert.equal(h.loads.length,1);assert.equal(readAutoSyncPreference(h.storage,A).enabled,true);
 h.attach(B);await flush();assert.equal(h.ctl.status().enabled,false);assert.equal(h.loads.length,1);
 h.attach(A);await flush();assert.equal(h.loads.length,2);assert.equal(h.ctl.status().phase,'ready');
});
test('debounce dirty editing and enforce persisted automatic write interval',async()=>{
 const h=harness();h.attach(A);h.ctl.setEnabled(true);await flush();
 h.snap.dirty=true;h.ctl.markDirty();await h.advance(9000);assert.equal(h.saves.length,0);
 h.ctl.markDirty();await h.advance(9999);assert.equal(h.saves.length,0);await h.advance(1);assert.equal(h.saves.length,1);
 h.snap.dirty=true;h.ctl.markDirty();await h.advance(59999);assert.equal(h.saves.length,1);await h.advance(1);assert.equal(h.saves.length,2);
});
test('account switch and logout cancel pending writes',async()=>{
 const h=harness();h.attach(A);h.ctl.setEnabled(true);await flush();h.snap.dirty=true;h.ctl.markDirty();
 h.attach(B);await h.advance(120000);assert.equal(h.saves.length,0);h.attach(A);await flush();h.snap.dirty=true;h.ctl.markDirty();h.ctl.stop();await h.advance(120000);assert.equal(h.saves.length,0);
});
test('initial load failure stops auto until explicit successful load',async()=>{
 const h=harness();h.attach(A);h.loadResult={status:'error'};h.ctl.setEnabled(true);await flush();
 assert.equal(h.ctl.status().phase,'paused');h.snap.dirty=true;h.ctl.markDirty();await h.advance(120000);assert.equal(h.saves.length,0);
 h.loadResult={status:'ok'};h.snap.loaded=true;h.snap.configured=true;
 h.ctl.manualLoadFinished(h.ctl.session(),{status:'ok'});await h.advance(10000);assert.equal(h.saves.length,1);
});
for(const reason of ['conflict','unknown','error'])test('save '+reason+' requires explicit reload',async()=>{
 const h=harness();h.attach(A);h.ctl.setEnabled(true);await flush();h.saveResult={status:reason};h.snap.dirty=true;h.ctl.markDirty();await h.advance(10000);
 assert.equal(h.saves.length,1);assert.equal(h.ctl.status().requiresLoad,true);
 h.ctl.setEnabled(false);h.ctl.setEnabled(true);await h.advance(120000);assert.equal(h.saves.length,1);assert.equal(h.loads.length,1);
 h.ctl.manualSaveFinished(h.ctl.session(),{status:'ok'});assert.equal(h.ctl.status().requiresLoad,true);
 h.ctl.manualLoadFinished(h.ctl.session(),{status:'ok'});h.saveResult={status:'ok'};await h.advance(10000);assert.equal(h.saves.length,2);
});
test('offline pauses and reconnect cannot resume without explicit load',async()=>{
 const h=harness();h.attach(A);h.ctl.setEnabled(true);await flush();h.snap.dirty=true;h.ctl.markDirty();h.ctl.setOnline(false);await h.advance(120000);h.ctl.setOnline(true);await h.advance(120000);assert.equal(h.saves.length,0);
 h.ctl.manualLoadFinished(h.ctl.session(),{status:'ok'});await h.advance(10000);assert.equal(h.saves.length,1);
});
test('busy manual operation prevents automatic save and manual save counts toward interval',async()=>{
 const h=harness();h.attach(A);h.ctl.setEnabled(true);await flush();h.snap.dirty=true;h.snap.busy=true;h.ctl.markDirty();await h.advance(20000);assert.equal(h.saves.length,0);
 const ticket=h.ctl.session();h.ctl.manualSaveStarted(ticket);h.snap.busy=false;h.ctl.manualSaveFinished(ticket,{status:'ok'});await h.advance(59999);assert.equal(h.saves.length,0);await h.advance(1);assert.equal(h.saves.length,1);
});
test('dirty edits while pending save are reevaluated rather than overlapping requests',async()=>{
 let resolve;const store=new Map();let snap={account:A,loaded:true,configured:true,dirty:true,busy:false,conflict:null},calls=0;let fn;
 const c=createAutoSync({storage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},getSnapshot:()=>snap,load:async()=>({status:'ok'}),save:()=>{calls++;return new Promise(r=>resolve=r)},now:()=>1000,setTimer:f=>{fn=f;return 1},clearTimer:()=>{},idleMs:0,intervalMs:0});
 c.attach(A);c.setEnabled(true);await flush();fn();await flush();assert.equal(calls,1);c.markDirty();c.observe();assert.equal(calls,1);resolve({status:'ok'});await flush();assert.equal(c.status().phase,'ready');
});
test('stale async load completion and stale manual results cannot change switched account',async()=>{
 let resolve;let snap={account:A,loaded:false,configured:false,dirty:false};const store=new Map();
 const c=createAutoSync({storage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},getSnapshot:()=>snap,load:()=>new Promise(r=>resolve=r),save:async()=>{throw Error('unexpected save')}});
 c.attach(A);c.setEnabled(true);const old=c.session();snap={account:B,loaded:true,configured:true,dirty:true};c.attach(B);resolve({status:'ok'});await flush();c.manualLoadFinished(old,{status:'ok'});assert.equal(c.status().account,B);assert.equal(c.status().enabled,false);
});
test('conflict snapshot pauses even without operation error',async()=>{
 const h=harness();h.attach(A);h.ctl.setEnabled(true);await flush();h.snap.conflict={revision:4};h.snap.dirty=true;h.ctl.markDirty();await h.advance(120000);assert.equal(h.saves.length,0);assert.equal(h.ctl.status().phase,'paused');
});
test('storage unavailable refuses opt-in without cloud calls',async()=>{
 let count=0;const c=createAutoSync({storage:{getItem(){throw Error()},setItem(){throw Error()}},getSnapshot:()=>({account:A}),load:async()=>{count++},save:async()=>{count++}});
 c.attach(A);assert.equal(c.setEnabled(true),false);await flush();assert.equal(count,0);
});

test('disabled/reloaded account retains pause, and explicit manual load while disabled does not enable',async()=>{
 const h=harness();h.attach(A);h.ctl.setEnabled(true);await flush();h.snap.conflict={};h.ctl.observe();
 h.ctl.setEnabled(false);h.attach(B);h.attach(A);
 assert.equal(h.ctl.status().enabled,false);assert.equal(h.ctl.status().requiresLoad,true);
 h.snap.loaded=true;h.snap.configured=true;h.snap.conflict=null;
 h.ctl.manualLoadFinished(h.ctl.session(),{status:'ok'});
 assert.equal(h.ctl.status().enabled,false);assert.equal(h.ctl.status().requiresLoad,false);
 assert.equal(h.saves.length,0);
});
test('write interval survives account switch/reattach in same browser',async()=>{
 const h=harness();h.attach(A);h.ctl.setEnabled(true);await flush();h.snap.dirty=true;h.ctl.markDirty();await h.advance(10000);assert.equal(h.saves.length,1);
 h.attach(B);h.attach(A);await flush();h.snap.dirty=true;h.ctl.markDirty();await h.advance(59999);assert.equal(h.saves.length,1);await h.advance(1);assert.equal(h.saves.length,2);
});
test('stale automatic save completion cannot resume a new account',async()=>{
 let finish,fn;let snap={account:A,loaded:true,configured:true,dirty:true,busy:false,conflict:null};const data=new Map();
 const c=createAutoSync({storage:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)},getSnapshot:()=>snap,load:async()=>({status:'ok'}),save:()=>new Promise(r=>finish=r),now:()=>1000,setTimer:f=>{fn=f;return 1},clearTimer:()=>{},idleMs:0,intervalMs:0});
 c.attach(A);c.setEnabled(true);await flush();fn();await flush();assert.equal(c.status().phase,'saving');snap={account:B,loaded:false,configured:false,dirty:true};c.attach(B);finish({status:'unknown'});await flush();assert.equal(c.status().phase,'off');assert.equal(c.status().account,B);
});
