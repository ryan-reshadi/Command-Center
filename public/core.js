export const dateKey = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
export const addDays=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x};
export const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
export function estimate(base,profile={},course='General'){return clamp(Math.round((Number(base)||30)*(profile[course]?.factor||1)/5)*5,5,720)}
export function calibrate(profile,course,base,planned,feedback,actual){
 const old=profile[course]||{factor:1,count:0}; 
 const n=Number(actual), hasActual=actual!==''&&actual!=null&&Number.isFinite(n)&&n>0;
 const observed=hasActual?n/Math.max(5,base):(planned/Math.max(5,base))*({little:1.3,right:1,much:.75}[feedback]||1);
 return {...profile,[course]:{factor:clamp(old.factor*.7+clamp(observed,.5,2.5)*.3,.5,2.5),count:old.count+1}};
}
export function plan(tasks,profiles,capacity=120,start=new Date(),days=7){
 const remaining=tasks.filter(t=>!t.done).sort((a,b)=>a.due.localeCompare(b.due)||b.priority-a.priority||a.title.localeCompare(b.title)).map(t=>({...t,left:estimate(t.minutes,profiles,t.course)}));
 const schedule=[];
 for(let i=0;i<days;i++){
 const date=dateKey(addDays(start,i)),blocks=[];let left=capacity;
 for(const task of remaining){if(task.left<=0||left<=0)continue;const duration=Math.min(task.left,left,60);blocks.push({id:task.id,title:task.title,course:task.course,duration,late:date>task.due}); task.left-=duration;left-=duration; if(task.left>0&&left>0){const other=Math.min(task.left,left);blocks.push({id:task.id,title:task.title,course:task.course,duration:other,late:date>task.due});task.left-=other;left-=other}}
 schedule.push({date,blocks,used:capacity-left})}
 return {schedule,unscheduled:remaining.filter(t=>t.left>0),late:schedule.flatMap(d=>d.blocks.filter(b=>b.late)).length}
}
export function icsEscape(s){return String(s).replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;')}
export function ics(schedule){let events=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Academic Command Center//Planner//EN','CALSCALE:GREGORIAN'];
 const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d+/,'');
 for(const day of schedule){let m=16*60;for(const b of day.blocks){let start=m;m+=b.duration;const t=v=>day.date.replace(/-/g,'')+'T'+String(Math.floor(v/60)).padStart(2,'0')+String(v%60).padStart(2,'0')+'00';events.push('BEGIN:VEVENT','UID:'+icsEscape(day.date+'-'+b.id+'-'+(b.start||start)+'@academic-command-center'),'DTSTAMP:'+stamp,'DTSTART:'+(b.start?day.date.replace(/-/g,'')+'T'+b.start.replace(':','')+'00':t(start)),'DTEND:'+(b.end?day.date.replace(/-/g,'')+'T'+b.end.replace(':','')+'00':t(m)),'SUMMARY:'+icsEscape(b.title),'DESCRIPTION:'+icsEscape(b.course+' · planned study block'),'END:VEVENT')}}
 return events.concat('END:VCALENDAR','').join('\r\n');
}
function calendarDate(value,tzid,targetZone){
 const m=value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);if(!m)return null;
 const civil=m.slice(1,4).join('-');const d=new Date(civil+'T00:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==civil)return null;
 if(!m[4])return civil;if(+m[4]>23||+m[5]>59||+m[6]>59)return null;
 if(!m[7]&&!tzid)return civil; // Floating time preserves calendar date.
 try{
 const format=(date,zone)=>Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(x=>[x.type,x.value]));
 const wall=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6]);let instant=wall;
 if(!m[7]){for(let i=0;i<3;i++){const p=format(new Date(instant),tzid);const partial=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);if(partial===wall)break;instant+=wall-partial}const p=format(new Date(instant),tzid);if(Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)!==wall)return null}
 const p=format(new Date(instant),targetZone);return [p.year,p.month,p.day].join('-')
 }catch{return null} // Unknown TZID/custom VTIMEZONE unsupported.
}
export function parseCanvasCalendar(raw,{source='Canvas',targetZone=Intl.DateTimeFormat().resolvedOptions().timeZone}={}){
 if(!['Canvas','Schoology'].includes(source))throw Error('Unknown calendar source');
 const unfolded=raw.replace(/\r?\n[ \t]/g,'');let dates=[];const seen=new Set();
 for(const event of unfolded.matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)){
 const fields={};let tzid;for(const line of event[1].split(/\r?\n/)){const i=line.indexOf(':');if(i>=0){const h=line.slice(0,i);const name=h.split(';')[0];fields[name]=line.slice(i+1);if(name==='DTSTART')tzid=h.match(/(?:^|;)TZID="?([^";]+)"?/i)?.[1]}}
 const due=calendarDate(fields.DTSTART||'',tzid,targetZone);if(!due||!fields.SUMMARY||fields.STATUS==='CANCELLED')continue;
 const clean=s=>s.replace(/\\[nN]/g,' ').replace(/\\([,;\\])/g,'$1').trim().slice(0,120);
 const title=clean(fields.SUMMARY),uid=fields.UID;if(!title)continue;const id=source.toLowerCase()+'-'+(uid||due.replace(/-/g,'')+'-'+title);if(id.length>512||seen.has(id))continue;seen.add(id);
 dates.push({id,title,course:source,due,minutes:30,priority:2,done:false,source:source+' calendar',sourceUid:uid?.slice(0,512),sourceDue:due,sourceTitle:title});if(dates.length>=500)break}
 return dates;
}
export function mergeCalendarImports(existing,incoming,max=500){
 const tasks=existing.map(t=>({...t})),indices=new Map(tasks.map((t,i)=>[t.id,i]));let added=0,updated=0,unchanged=0,overflow=0;
 for(const t of incoming){const i=indices.get(t.id);if(i===undefined){if(tasks.length>=max){overflow++;continue}indices.set(t.id,tasks.length);tasks.push(t);added++;continue}const old=tasks[i];if(old.source!==t.source){unchanged++;continue}
 const next={...old,sourceDue:t.sourceDue,sourceTitle:t.sourceTitle,sourceUid:t.sourceUid};if(old.sourceDue===old.due)next.due=t.due;if(old.sourceTitle===old.title)next.title=t.title;
 if(JSON.stringify(next)!==JSON.stringify(old)){tasks[i]=next;updated++}else unchanged++}
 return {tasks,added,updated,unchanged,overflow}
}