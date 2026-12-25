import test from 'node:test';
import assert from 'node:assert/strict';
import {planV2} from '../public/planner-v2.js';
const task=(id,due,minutes=60,priority=2)=>({id,title:id,course:'Math',due,minutes,priority,done:false});
const window=(start,end)=>({start,end});
const opts=(extra={})=>({startDate:'2027-01-08',days:3,capacity:120,...extra});
const flat=r=>r.schedule.flatMap(d=>d.blocks);
const minute=s=>Number(s.slice(0,2))*60+Number(s.slice(3));
test('weekday starts 4 PM, Saturday and Sunday at 10 AM; no mutation',()=>{
 const tasks=[task('big','2027-01-12',360)],copy=structuredClone(tasks);
 const p=planV2(tasks,{},opts({blockMinutes:60}));
 assert.deepEqual(p.schedule.map(d=>[d.date,d.blocks[0].start,d.used]),[
 ['2027-01-08','16:00',120],['2027-01-09','10:00',120],['2027-01-10','10:00',120]]);
 assert.deepEqual(tasks,copy);assert.equal(p.unscheduled.length,0);assert.equal(p.late,0);
});
test('explicit date override wins and missing days are unavailable; 0 capacity allowed',()=>{
 const t=[task('a','2027-01-10',90)];
 const a={5:[window('17:00','18:00')],6:[window('11:00','13:00')],'2027-01-09':[]};
 const p=planV2(t,{},opts({availability:a}));
 assert.deepEqual(p.schedule.map(d=>d.used),[60,0,0]);
 assert.equal(p.unscheduled[0].left,30);
 assert.equal(planV2(t,{},opts({capacity:0})).unscheduled[0].left,90);
});
test('overlapping windows and commitments merged, intervals subtracted with no double-count/overlap',()=>{
 const p=planV2([task('a','2027-01-08',240)],{},opts({days:1,capacity:420,
  availability:{5:[window('15:00','18:00'),window('17:00','20:00'),window('20:00','21:00')]},
  commitments:[{date:'2027-01-08',...window('14:00','15:15')},{date:'2027-01-08',...window('16:00','17:00')},{date:'2027-01-08',...window('16:30','17:30')},{date:'2027-01-08',...window('20:15','22:00')}]}));
 const d=p.schedule[0];
 assert.deepEqual(d.freeWindows,[window('15:15','16:00'),window('17:30','20:15')]);
 assert.equal(d.availableMinutes,210);assert.equal(d.used,210);assert.equal(p.unscheduled[0].left,30);
 for(let i=0;i<d.blocks.length;i++){
  const b=d.blocks[i];assert.equal(minute(b.end)-minute(b.start),b.duration);assert.ok(b.duration<=45);
  assert.ok(d.freeWindows.some(w=>w.start<=b.start&&w.end>=b.end));
  if(i)assert.ok(d.blocks[i-1].end<=b.start);
 }
});
test('deadline wins over priority, priority breaks ties, same-day due counts on time',()=>{
 const p=planV2([task('later-high','2027-01-09',60,3),task('low','2027-01-08',25,1),task('high','2027-01-08',25,3)],{},opts({days:1,blockMinutes:25}));
 assert.deepEqual(flat(p).map(x=>x.id),['high','low','later-high','later-high','later-high']);
 assert.equal(p.lateTasks.length,0);assert.equal(p.late,0);
});
test('weekly deadline shortage and late blocks distinguished from future carryover',()=>{
 const p=planV2([task('overdue','2027-01-07',30),task('due','2027-01-08',90),task('future','2027-01-31',120)],{},opts({days:2,capacity:30,blockMinutes:25}));
 assert.equal(p.late,4);assert.equal(p.unscheduled.length,2);
 const byId=Object.fromEntries(p.lateTasks.map(t=>[t.id,t]));
 assert.equal(byId.overdue.lateMinutes,30);assert.equal(byId.overdue.unscheduledMinutes,0);
 assert.equal(byId.due.lateMinutes,30);assert.equal(byId.due.unscheduledMinutes,60);
 assert.equal(byId.future,undefined);assert.equal(p.unscheduled.find(t=>t.id==='future').deadlineInHorizon,false);
});
test('long task chunks are bounded to selected block size and estimate profile respected',()=>{
 for(const blockMinutes of [25,45,60]){
  const t=task('a','2027-01-31',100);
  const p=planV2([t],{Math:{factor:1.5,count:3}},opts({days:1,capacity:420,blockMinutes}));
  assert.equal(p.schedule[0].used,150);
  assert.ok(flat(p).every(x=>x.duration<=blockMinutes));
 }
});
test('notBefore only clips first day, short fragments and midnight boundaries stay safe',()=>{
 const p=planV2([task('a','2027-01-31',180)],{},opts({days:2,capacity:120,notBefore:'23:45',availability:{5:[window('21:00','23:59')],6:[window('10:00','12:00')]}}));
 assert.equal(p.schedule[0].used,14);assert.deepEqual([p.schedule[0].blocks[0].start,p.schedule[0].blocks[0].end],['23:45','23:59']);
 assert.equal(p.schedule[1].blocks[0].start,'10:00');
 assert.ok(flat(p).every(b=>b.start<b.end&&b.end<='23:59'));
});
test('date iteration remains consecutive across DST and leap day without UTC date shift',()=>{
 const spring=planV2([],{},opts({startDate:'2027-03-13',days:3}));
 assert.deepEqual(spring.schedule.map(d=>d.date),['2027-03-13','2027-03-14','2027-03-15']);
 const fall=planV2([],{},opts({startDate:'2027-11-06',days:3}));
 assert.deepEqual(fall.schedule.map(d=>d.date),['2027-11-06','2027-11-07','2027-11-08']);
 assert.deepEqual(planV2([],{},opts({startDate:'2028-02-28',days:3})).schedule.map(d=>d.date),['2028-02-28','2028-02-29','2028-03-01']);
});
test('completed tasks omitted and fully blocked day remains unscheduled',()=>{
 const p=planV2([{...task('done','2027-01-08'),done:true},task('a','2027-01-08')],{},opts({days:1,commitments:[{date:'2027-01-08',...window('00:00','23:59')}]}));
 assert.equal(flat(p).length,0);assert.equal(p.unscheduled.length,1);assert.equal(p.lateTasks.length,1);
});
test('invalid inputs reject explicitly: date rollovers, bad clocks, reverse windows, duplicate task, limits',()=>{
 for(const extra of [{startDate:'2027-02-29'},{capacity:-1},{capacity:421},{days:32},{blockMinutes:30},
 {availability:{7:[]}},{availability:{'2027-02-30':[]}},{availability:{5:[window('23:00','24:00')]}},
 {availability:{5:[window('18:00','17:00')]}},{commitments:[{date:'2027-01-08',...window('1:00','2:00')}]},{notBefore:'noon'}])
  assert.throws(()=>planV2([],{},opts(extra)),undefined,JSON.stringify(extra));
 assert.throws(()=>planV2([task('a','2027-01-09'),task('a','2027-01-10')],{},opts()),/Invalid or duplicate/);
 assert.throws(()=>planV2([task('a','2027-01-09')],{Math:{factor:3}},opts()),/Invalid estimate/);
});
