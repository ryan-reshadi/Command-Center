// Local iCalendar busy-time import. Only date/start/end leave the parser.
// IANA TZIDs and UTC/floating times are supported; custom VTIMEZONE, recurrence,
// DURATION-only timed events, cancelled/transparent items are deliberately skipped.
const DAY=86400000, MIN=60000, LIMIT=100;
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&+s.slice(0,4)>=1000&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const clock=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const mins=s=>+s.slice(0,2)*60+ +s.slice(3);
const hh=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const fmtCache=new Map();
function formatter(zone){
 if(typeof zone!=='string'||zone.length>100)throw Error('Invalid time zone.');
 if(!fmtCache.has(zone)){
  const f=new Intl.DateTimeFormat('en-GB',{timeZone:zone,calendar:'gregory',numberingSystem:'latn',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  if(fmtCache.size>=64)fmtCache.clear();fmtCache.set(zone,f);
 }
 return fmtCache.get(zone);
}
function virtualWall(epoch,zone){
 const p=Object.fromEntries(formatter(zone).formatToParts(new Date(epoch)).map(x=>[x.type,x.value]));
 return Date.parse(p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':'+p.second+'Z');
}
function offset(epoch,zone){
 const second=Math.floor(epoch/1000)*1000;return virtualWall(second,zone)-second;
}
// Resolve local dates by testing all offsets around the date. Ambiguous fold or
// nonexistent gap in a source wall-clock time is rejected, never guessed.
function resolve(wall,zone){
 const offsets=new Set();
 for(let d=-36;d<=36;d+=6)offsets.add(offset(wall+d*3600000,zone));
 const candidates=[...offsets].map(o=>wall-o).filter(t=>virtualWall(t,zone)===wall);
 if(candidates.length!==1)throw Error('Ambiguous or nonexistent local event time.');
 return candidates[0];
}
function parsedValue(prop,defaultZone){
 if(!prop)throw Error('Missing event time.');
 const raw=prop.value;
 const m=raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
 if(!m)throw Error('Unsupported calendar date/time format.');
 const date=m.slice(1,4).join('-');
 if(!validDate(date))throw Error('Invalid calendar date.');
 const dateOnly=m[4]===undefined;
 if(prop.valueType&&prop.valueType!==(dateOnly?'DATE':'DATE-TIME'))throw Error('Mismatched event time type.');
 if(dateOnly){if(prop.zone)throw Error('Time zone not valid for all-day date.');return {dateOnly,date}}
 const h=+m[4],min=+m[5],sec=+(m[6]||0);
 if(h>23||min>59||sec>59||m[7]&&prop.zone)throw Error('Invalid event clock.');
 const wall=Date.parse(date+'T00:00:00Z')+(h*3600+min*60+sec)*1000;
 return {dateOnly:false,epoch:m[7]?wall:resolve(wall,prop.zone||defaultZone)};
}
function property(line){
 // Locate separator outside quoted parameter values.
 let quote=false,at=-1;
 for(let i=0;i<line.length;i++){if(line[i]==='"')quote=!quote;else if(line[i]===':'&&!quote){at=i;break}}
 if(at<0)return null;
 const left=line.slice(0,at),name=left.split(';')[0].toUpperCase(),value=line.slice(at+1);
 const tz=left.match(/;TZID=(?:"([^"]+)"|([^;]+))/i);
 const vt=left.match(/;VALUE=([^;]+)/i);
 return {name,value,zone:tz?.[1]||tz?.[2],valueType:vt?.[1]?.toUpperCase()};
}
function events(raw){
 const stack=[],output=[];let current=null;
 for(const line of raw.replace(/^\uFEFF/,'').replace(/\r?\n[ \t]/g,'').split(/\r\n|\n|\r/)){
  if(!line)continue;
  const p=property(line);
  if(!p)continue;
  if(p.name==='BEGIN'){
   const component=p.value.toUpperCase();
   if(component==='VEVENT'){
    if(current||stack.at(-1)!=='VCALENDAR')throw Error('Malformed calendar component.');
    current={};
   }
   stack.push(component);continue;
  }
  if(p.name==='END'){
   if(stack.pop()!==p.value.toUpperCase())throw Error('Malformed calendar component.');
   if(p.value.toUpperCase()==='VEVENT'){
    if(output.length>=2000)throw Error('Calendar exceeds 2,000 events.');
    output.push(current);current=null;
   }
   continue;
  }
  if(current&&stack.at(-1)==='VEVENT'&&['DTSTART','DTEND','STATUS','TRANSP','RRULE','RDATE','EXDATE','RECURRENCE-ID','DURATION'].includes(p.name)){
   if(current[p.name])current.invalid=true;
   current[p.name]=p;
  }
 }
 if(stack.length||current||!/^BEGIN:VCALENDAR/im.test(raw.replace(/^\uFEFF/,'')))throw Error('Incomplete iCalendar file.');
 return output;
}
// Segments of UTC horizon with constant target-zone offsets. Across a DST fold
// these map to overlapping wall-clock times; union is conservative and safe.
function segments(start,end,zone){
 const result=[];let cursor=start,last=start,o=offset(start,zone);
 for(let t=start+30*MIN;t<=end+30*MIN;t+=30*MIN){
  const upper=Math.min(t,end),next=offset(upper,zone);
  if(next!==o){
   let lo=last,hi=upper;
   while(hi-lo>1000){const mid=Math.floor((hi+lo)/2000)*1000;if(mid<=lo)break;if(offset(mid,zone)===o)lo=mid;else hi=mid}
   result.push({start:cursor,end:hi,offset:o});cursor=hi;o=next;
  }
  last=upper;
  if(upper===end)break;
 }
 if(cursor<end)result.push({start:cursor,end,offset:o});
 return result;
}
function union(items){
 const sorted=items.map(x=>({...x})).sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start)||a.end.localeCompare(b.end)),out=[];
 for(const x of sorted){const p=out.at(-1);if(p&&p.date===x.date&&p.end>=x.start){if(x.end>p.end)p.end=x.end}else out.push(x)}
 return out;
}
function uncovered(items,existing){
 const covered=union(existing),out=[];
 for(const x of items){
  let cursor=x.start;
  for(const b of covered){
   if(b.date!==x.date||b.end<=cursor||b.start>=x.end)continue;
   if(b.start>cursor)out.push({date:x.date,start:cursor,end:b.start});
   if(b.end>cursor)cursor=b.end;
   if(cursor>=x.end)break;
  }
  if(cursor<x.end)out.push({date:x.date,start:cursor,end:x.end});
 }
 return out;
}
function appendWall(start,end,from,to,out){
 start=Math.max(start,from);end=Math.min(end,to);
 for(let day=Math.floor(start/DAY)*DAY;day<end;day+=DAY){
  const a=Math.max(0,Math.floor((start-day)/MIN)),b=Math.min(1439,Math.ceil((end-day)/MIN));
  if(a<b)out.push({date:new Date(day).toISOString().slice(0,10),start:hh(a),end:hh(b)});
 }
}
/**
 * Returns metadata-only preview. Existing commitment rows are not overwritten.
 * Default ignore all-day events; explicit includeAllDay marks the entire local
 * day 00:00–23:59 (the planner has no 24:00 slots).
 * Unsupported/invalid events are counted, never silently treated as free time.
 */
export function parseCommitmentImport(raw,{zone=Intl.DateTimeFormat().resolvedOptions().timeZone,startDate,days=14,includeAllDay=false,existing=[]}={}){
 const result={blocks:[],additions:[],merged:[],skipped:{transparent:0,cancelled:0,recurrence:0,allDay:0,unsupported:0,invalid:0,outside:0},events:0,accepted:0,canApply:false,error:null};
 const fail=message=>({...result,error:message,blocks:[],additions:[],merged:[],canApply:false});
 try{
  if(typeof raw!=='string'||new TextEncoder().encode(raw).byteLength>2_000_000)return fail('Choose an .ics file of at most 2 MB.');
  formatter(zone);
  if(!startDate)startDate=new Date(virtualWall(Date.now(),zone)).toISOString().slice(0,10);
  if(!validDate(startDate)||!Number.isInteger(days)||days<1||days>14||typeof includeAllDay!=='boolean')return fail('Choose a valid start date and horizon (1–14 days).');
  if(!Array.isArray(existing)||existing.length>LIMIT||existing.some(x=>!x||!validDate(x.date)||!clock(x.start)||!clock(x.end)||x.start>=x.end))return fail('Existing commitments are invalid.');
  const cleaned=existing.map(({date,start,end})=>({date,start,end}));
  const from=Date.parse(startDate+'T00:00:00Z'),to=from+days*DAY;
  const parts=segments(from-2*DAY,to+2*DAY,zone);
  const all=events(raw);result.events=all.length;const blocks=[];
  for(const e of all){
   if(e.STATUS?.value.toUpperCase()==='CANCELLED'){result.skipped.cancelled++;continue}
   if(e.TRANSP?.value.toUpperCase()==='TRANSPARENT'){result.skipped.transparent++;continue}
   if(e.RRULE||e.RDATE||e.EXDATE||e['RECURRENCE-ID']){result.skipped.recurrence++;continue}
   if(e.invalid){result.skipped.invalid++;continue}
   if(e.DURATION&&!e.DTEND){result.skipped.unsupported++;continue}
   try{
    const start=parsedValue(e.DTSTART,zone);
    if(start.dateOnly&&!includeAllDay){result.skipped.allDay++;continue}
    if(!e.DTEND&&!start.dateOnly){result.skipped.unsupported++;continue}
    const end=e.DTEND?parsedValue(e.DTEND,zone):null;
    if(end&&start.dateOnly!==end.dateOnly)throw Error('Mixed date types.');
    const eventBlocks=[];
    if(start.dateOnly){
     const a=Date.parse(start.date+'T00:00:00Z'),b=end?Date.parse(end.date+'T00:00:00Z'):a+DAY;
     if(b<=a)throw Error('Invalid all-day duration.');
     appendWall(a,b,from,to,eventBlocks);
    }else{
     if(end.epoch<=start.epoch)throw Error('Invalid duration.');
     for(const s of parts){const a=Math.max(start.epoch,s.start),b=Math.min(end.epoch,s.end);
      if(a<b)appendWall(a+s.offset,b+s.offset,from,to,eventBlocks)}
    }
    if(eventBlocks.length){blocks.push(...eventBlocks);result.accepted++}else result.skipped.outside++;
   }catch{result.skipped.invalid++}
  }
  result.blocks=union(blocks);
  result.additions=uncovered(result.blocks,cleaned);
  result.merged=[...cleaned,...result.additions];
  if(result.merged.length>LIMIT){result.error='Import would exceed 100 commitments; remove or narrow commitments first.';return result}
  result.canApply=result.additions.length>0;
  return result;
 }catch{return fail('Could not read this calendar or time zone. Use a valid iCalendar file and IANA zone.')}
}
