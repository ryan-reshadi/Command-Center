export const browserZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
export function validDay(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)||+s.slice(0,4)<1000)return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s}
export function normalizeTime(value){if(typeof value!=='string'||!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value))return null;return value.length===5?value+':00':value}
const formatters=new Map();function formatter(zone){let f=formatters.get(zone);if(!f){f=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});if(formatters.size>=16)formatters.clear();formatters.set(zone,f)}return f}export function validZone(value){if(typeof value!=='string'||value.length>100)return false;try{formatter(value);return true}catch{return false}}
export function validInstant(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return false;let n=Date.parse(value);return Number.isFinite(n)&&new Date(n).toISOString()===value}
export function civilParts(instant,zone=browserZone()){const f=formatter(zone);const p=Object.fromEntries(f.formatToParts(new Date(instant)).map(x=>[x.type,x.value]));return {due:[p.year,p.month,p.day].join('-'),dueTime:[p.hour,p.minute,p.second].join(':')}}
const utcWall=(day,time)=>Date.parse(day+'T'+time+'Z');
/** Map local wall clock to instant. For repeated DST wall times choose the first occurrence;
    for missing DST wall times use the pre-gap offset (RFC 5545 date-time rules). */
const instantCache=new Map();export function wallInstant(day,time,zone){
 const t=normalizeTime(time);if(!validDay(day)||!t||!validZone(zone))return null;
 const key=zone+'|'+day+'|'+t;if(instantCache.has(key))return instantCache.get(key);const wall=utcWall(day,t),offsetAt=n=>{const p=civilParts(n,zone);return utcWall(p.due,p.dueTime)-n};
 const offsets=[...new Set([-36,-12,0,12,36].map(h=>offsetAt(wall+h*3600000)))];const matches=offsets.map(o=>wall-o).filter(n=>{const p=civilParts(n,zone);return p.due===day&&p.dueTime===t}).sort((a,b)=>a-b);
 const result=matches[0]??wall-offsetAt(wall-36*3600000);if(instantCache.size>=2000)instantCache.clear();instantCache.set(key,result);return result;
}
export function deadline(task,zone=browserZone()){
 if(validInstant(task.dueInstant)){const p=civilParts(Date.parse(task.dueInstant),zone);return {...p,instant:Date.parse(task.dueInstant)}}
 const dueTime=normalizeTime(task.dueTime);return {due:task.due,dueTime,instant:dueTime?wallInstant(task.due,dueTime,zone):null};
}
export function deadlineMs(task,zone=browserZone()){
 const d=deadline(task,zone);if(d.instant!==null)return d.instant;
 const next=new Date(d.due+'T00:00:00Z');next.setUTCDate(next.getUTCDate()+1);return wallInstant(next.toISOString().slice(0,10),'00:00',zone)-1;
}
export function compareDeadlines(a,b,zone=browserZone()){const x=deadline(a,zone),y=deadline(b,zone);return x.due.localeCompare(y.due)||(x.dueTime||'24:00:00').localeCompare(y.dueTime||'24:00:00')||(x.instant??0)-(y.instant??0)}
export const isOverdue=(task,now=Date.now(),zone=browserZone())=>!task.done&&deadlineMs(task,zone)<now;
export const dueWithin=(task,now=Date.now(),hours=48,zone=browserZone())=>!task.done&&deadlineMs(task,zone)>=now&&deadlineMs(task,zone)<=now+hours*3600000;
export function lateMinutesForBlock(task,day,start,end,zone=browserZone()){
 const d=deadline(task,zone),duration=seconds(end)-seconds(start);if(day>d.due)return duration/60;if(day<d.due||!d.dueTime)return 0;
 const begin=wallInstant(day,start,zone),finish=wallInstant(day,end,zone);
 if(d.instant!==null&&begin!==null&&finish!==null&&finish>=begin)return Math.min(duration/60,Math.max(0,Math.ceil((finish-Math.max(begin,d.instant))/60000)));
 return Math.min(duration/60,Math.max(0,Math.ceil((seconds(end)-Math.max(seconds(start),seconds(d.dueTime)))/60)));
}
const seconds=t=>{const [h,m,s=0]=t.split(':').map(Number);return h*3600+m*60+s};
/** Preserve an absolute imported deadline unless the editor actually changes displayed date/time. */
export function withEditedDeadline(old,date,time,zone=browserZone()){
 const next={...old,due:date},normalized=normalizeTime(time);const projected=old&&deadline(old,zone);
 if(projected&&projected.due===date&&projected.dueTime===normalized)return nextWithOriginal(next,old);
 delete next.dueTime;delete next.dueInstant;delete next.dueZone;if(normalized)next.dueTime=normalized;return next;
}
function nextWithOriginal(next,old){next.due=old.due;return next}
export function sameSourceDeadline(old){if(old.dueInstant||old.sourceDueInstant)return old.dueInstant===old.sourceDueInstant&&old.dueTime===old.sourceDueTime;return old.due===old.sourceDue&&(normalizeTime(old.dueTime)===normalizeTime(old.sourceDueTime))}
export function copyDeadline(target,source,prefix=''){for(const field of ['due','dueTime','dueInstant','dueZone']){const key=prefix?prefix+field[0].toUpperCase()+field.slice(1):field;if(source[field]!==undefined)target[key]=source[field];else delete target[key]}return target}
