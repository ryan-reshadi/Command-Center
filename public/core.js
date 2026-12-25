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
 for(const day of schedule){let m=16*60;for(const b of day.blocks){let start=m;m+=b.duration;const t=v=>day.date.replace(/-/g,'')+'T'+String(Math.floor(v/60)).padStart(2,'0')+String(v%60).padStart(2,'0')+'00';events.push('BEGIN:VEVENT','UID:'+day.date+'-'+b.id+'-'+start+'@academic-command-center','DTSTAMP:'+stamp,'DTSTART:'+t(start),'DTEND:'+t(m),'SUMMARY:'+icsEscape(b.title),'DESCRIPTION:'+icsEscape(b.course+' · planned study block'),'END:VEVENT')}}
 return events.concat('END:VCALENDAR','').join('\r\n');
}
export function parseCanvasCalendar(raw){
 const unfolded=raw.replace(/\r?\n[ \t]/g,'');let dates=[];
 for(const event of unfolded.matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)){
 const fields={};for(const line of event[1].split(/\r?\n/)){const i=line.indexOf(':');if(i>=0) fields[line.slice(0,i).split(';')[0]]=line.slice(i+1)}
 const date=(fields.DTSTART||'').match(/^(\d{4})(\d{2})(\d{2})/);if(!date||!fields.SUMMARY)continue;
 const clean=s=>s.replace(/\\[nN]/g,' ').replace(/\\([,;\\])/g,'$1');
 dates.push({id:fields.UID?'canvas-'+fields.UID:'canvas-'+date[0]+'-'+fields.SUMMARY,title:clean(fields.SUMMARY),course:'Canvas',due:date.slice(1).join('-'),minutes:30,priority:2,done:false,source:'Canvas calendar'})}
 return dates;
}
