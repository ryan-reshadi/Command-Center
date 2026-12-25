import {deadline,compareDeadlines,lateMinutesForBlock,normalizeTime,validInstant,validZone,browserZone} from './deadlines.js';
import {dateKey,estimate} from './core.js';

const isoDay=/^\d{4}-\d{2}-\d{2}$/;
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o));
const reserved=new Set(['__proto__','constructor','prototype']);
export const DEFAULT_AVAILABILITY=Object.freeze(Object.fromEntries(
 Array.from({length:7},(_,d)=>[d,Object.freeze([Object.freeze(d===0||d===6?{start:'10:00',end:'16:00'}:{start:'16:00',end:'21:00'})])])
));
const validDay=s=>{
 if(typeof s!=='string'||!isoDay.test(s)||+s.slice(0,4)<1000)return false;
 const d=new Date(s+'T00:00:00Z');
 return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s;
};
const shift=(date,n)=>{
 const d=new Date(date+'T00:00:00Z');
 d.setUTCDate(d.getUTCDate()+n);
 const value=d.toISOString().slice(0,10);
 if(!validDay(value))throw new Error('Planning horizon exceeds supported dates.');
 return value;
};
const minute=s=>{
 if(typeof s!=='string'||!clock.test(s))throw new Error('Time must use HH:mm (00:00–23:59).');
 return +s.slice(0,2)*60 + +s.slice(3);
};
const display=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const requireInt=(v,min,max,label)=>{
 if(!Number.isInteger(v)||v<min||v>max)throw new Error(label+' must be a whole number from '+min+' to '+max+'.');
};
function interval(v){
 if(!object(v))throw new Error('Each interval requires start and end times.');
 const start=minute(v.start),end=minute(v.end);
 if(start>=end)throw new Error('Interval end must be later than start on the same date.');
 return {start,end};
}
// Merge overlapping or touching intervals to prevent double counting capacity.
function merge(intervals){
 const ranges=intervals.map(x=>({...x})).sort((a,b)=>a.start-b.start||a.end-b.end);
 const output=[];
 for(const range of ranges){const last=output.at(-1);if(last&&range.start<=last.end)last.end=Math.max(last.end,range.end);else output.push(range)}
 return output;
}
function subtract(windows,busy){
 const output=[];
 for(const w of windows){
   let cursor=w.start;
   for(const b of busy){
     if(b.end<=cursor)continue;
     if(b.start>=w.end)break;
     if(b.start>cursor)output.push({start:cursor,end:Math.min(b.start,w.end)});
     cursor=Math.max(cursor,b.end);
     if(cursor>=w.end)break;
   }
   if(cursor<w.end)output.push({start:cursor,end:w.end});
 }
 return output;
}
function availabilityMap(input){
 if(!object(input)||Object.keys(input).length>100)throw new Error('Availability must map weekdays or dates to windows.');
 return Object.fromEntries(Object.entries(input).map(([key,windows])=>{
   if(!/^\d$/.test(key)&&!validDay(key)||/^\d$/.test(key)&&+key>6)throw new Error('Availability key must be weekday 0–6 or a valid YYYY-MM-DD date.');
   if(!Array.isArray(windows)||windows.length>20)throw new Error('Availability must contain at most 20 windows per date.');
   return [key,merge(windows.map(interval))];
 }));
}
function commitmentMap(input){
 if(!Array.isArray(input)||input.length>500)throw new Error('Commitments must be an array of at most 500 intervals.');
 const map=new Map();
 for(const item of input){
   if(!object(item)||!validDay(item.date))throw new Error('Commitment requires a valid local date.');
   const b=interval(item);map.set(item.date,[...(map.get(item.date)||[]),b]);
 }
 return new Map([...map].map(([date,v])=>[date,merge(v)]));
}
/**
 * Plan in local wall-clock date/time fields, not UTC instants.
 * Date-only deadlines include the entire due day. Date overrides beat weekday
 * availability (Sunday=0); omitted explicit weekdays mean no availability.
 * Capacity is a daily ceiling after availability and commitments. Blocking all
 * slots or setting capacity=0 leaves work explicitly unscheduled.
 * Remainders/short windows may create blocks smaller than blockMinutes, but
 * never greater; gaps shorter than 5 minutes are unused.
 */
export function planV2(tasks,profiles={},options={}){
 if(!object(options))throw new Error('Planner options must be an object.');
 const {capacity=120,startDate=dateKey(new Date()),days=7,availability=DEFAULT_AVAILABILITY,
   commitments=[],blockMinutes=45,notBefore=null,timeZone=browserZone()}=options;
 if(!validZone(timeZone))throw Error('Invalid planner time zone.');requireInt(capacity,0,420,'Daily capacity');
 requireInt(days,1,31,'Planning horizon');
 if(![25,45,60].includes(blockMinutes))throw new Error('Block length must be 25, 45 or 60 minutes.');
 if(!validDay(startDate))throw new Error('Start date must be a real YYYY-MM-DD date.');
 const firstMinute=notBefore===null?0:minute(notBefore);
 const endDate=shift(startDate,days-1);
 const available=availabilityMap(availability), busy=commitmentMap(commitments);
 if(!Array.isArray(tasks)||tasks.length>500)throw new Error('Tasks must be an array of at most 500 assignments.');
 if(!object(profiles)||Object.keys(profiles).length>200)throw new Error('Invalid estimate profiles.');
 for(const [key,p] of Object.entries(profiles)){
   if(reserved.has(key)||!object(p)||!Number.isFinite(p.factor)||p.factor<.5||p.factor>2.5)throw new Error('Invalid estimate factor.');
 }
 const seen=new Set(),remaining=[];
 for(const t of tasks){
   if(!object(t)||typeof t.id!=='string'||!t.id.trim()||t.id.length>512||seen.has(t.id)||
     typeof t.title!=='string'||!t.title.trim()||t.title.length>120||typeof t.course!=='string'||!t.course.trim()||t.course.length>50||
     reserved.has(t.course)||!validDay(t.due)||!Number.isInteger(t.minutes)||t.minutes<5||t.minutes>480||
     ![1,2,3].includes(t.priority)||typeof t.done!=='boolean'||(t.dueTime!==undefined&&!normalizeTime(t.dueTime))||(t.dueInstant!==undefined&&!validInstant(t.dueInstant)))throw new Error('Invalid or duplicate task.');
   seen.add(t.id);
   if(t.done)continue;
   const total=estimate(t.minutes,own(profiles,t.course)?{[t.course]:profiles[t.course]}:{},t.course);
   const cutoff=deadline(t,timeZone);remaining.push({...t,cutoff,total,left:total,lateMinutes:0});
 }
 remaining.sort((a,b)=>a.cutoff.due.localeCompare(b.cutoff.due)||(a.cutoff.dueTime||"24:00:00").localeCompare(b.cutoff.dueTime||"24:00:00")||(a.cutoff.instant??0)-(b.cutoff.instant??0)||b.priority-a.priority||a.title.localeCompare(b.title)||a.id.localeCompare(b.id));
 const schedule=[];
 for(let i=0;i<days;i++){
   const date=shift(startDate,i),weekday=new Date(date+'T00:00:00Z').getUTCDay();
   let w=own(available,date)?available[date]:(available[weekday]||[]);
   if(i===0&&firstMinute)w=w.map(r=>({start:Math.max(r.start,firstMinute),end:r.end})).filter(r=>r.start<r.end);
   const free=subtract(w,busy.get(date)||[]);
   const availableMinutes=free.reduce((n,r)=>n+r.end-r.start,0);
   let used=0;const blocks=[];
   for(const slot of free){
     let cursor=slot.start;
     while(slot.end-cursor>=5&&capacity-used>=5){
       // First unfinished task in earliest-deadline priority order.
       const t=remaining.find(t=>t.left>0);
       if(!t)break;
       const duration=Math.min(t.left,slot.end-cursor,capacity-used,blockMinutes);
       const lateMinutes=lateMinutesForBlock(t,date,display(cursor),display(cursor+duration),timeZone),late=lateMinutes>0;
       blocks.push({id:t.id,title:t.title,course:t.course,duration,late,lateMinutes,start:display(cursor),end:display(cursor+duration)});
       t.left-=duration;
       if(late)t.lateMinutes+=lateMinutes;
       used+=duration;cursor+=duration;
     }
   }
   schedule.push({date,blocks,used,availableMinutes,capacity:Math.min(capacity,availableMinutes),freeWindows:free.map(x=>({start:display(x.start),end:display(x.end)}))});
 }
 const unscheduled=remaining.filter(t=>t.left>0).map(t=>({...t,deadlineInHorizon:t.cutoff.due<=endDate}));
 const lateTasks=remaining.filter(t=>t.lateMinutes>0||t.left>0&&t.cutoff.due<=endDate).map(t=>({
   id:t.id,title:t.title,course:t.course,due:t.cutoff.due,dueTime:t.cutoff.dueTime,lateMinutes:t.lateMinutes,
   unscheduledMinutes:t.left,deadlineInHorizon:t.cutoff.due<=endDate,missedDeadline:true
 }));
 return {schedule,unscheduled,late:schedule.flatMap(d=>d.blocks.filter(b=>b.late)).length,lateTasks};
}
