import {normalizeTime} from './deadlines.js';
/**
 * Local assignment metadata import. No network, credentials, HTML parsing, or
 * assessment content. CSV/TSV must have title,course,due; optional minutes,
 * priority (1,2,3), external_id. Dates: YYYY-MM-DD or US M/D/YYYY.
 */
export const MANUAL_IMPORT_SOURCES = Object.freeze(['AP Classroom','Canvas','Schoology','Manual']);
const MAX_BYTES=1_000_000, MAX_RECORDS=501;
const required=['title','course','due'], allowed=new Set([...required,'minutes','priority','external_id','due_time']);
const reserved=new Set(['__proto__','constructor','prototype']);
const clean=s=>s.normalize('NFC').replace(/[\t\r\n]+/g,' ').trim();
const safeText=s=>!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(s);
export function normalizeManualDue(value){
  let m=value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!m){
    const us=value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if(!us)return null;
    m=[us[0],us[3],us[1].padStart(2,'0'),us[2].padStart(2,'0')];
  }
  const result=m.slice(1).join('-');
  if(+m[1]<1000)return null;
  const d=new Date(result+'T00:00:00Z');
  return Number.isFinite(+d)&&d.toISOString().slice(0,10)===result?result:null;
}
// Strict quote-aware delimiter selection from first nonempty logical header.
function detect(raw){
  let quoted=false,commas=0,tabs=0,hasText=false;
  for(let i=0;i<raw.length;i++){
    const c=raw[i];
    if(c==='"'){
      if(quoted&&raw[i+1]==='"'){i++;continue}
      quoted=!quoted;hasText=true;
    }else if(!quoted&&(c==='\r'||c==='\n')){
      if(hasText)break;
      commas=tabs=0;
      if(c==='\r'&&raw[i+1]==='\n')i++;
    }else if(!quoted&&c===','){commas++;hasText=true}
    else if(!quoted&&c==='\t'){tabs++;hasText=true}
    else if(c.trim())hasText=true;
  }
  return tabs>commas?'tsv':'csv';
}
function records(raw,delimiter){
  const rows=[];let fields=[],field='',quoted=false,closed=false,line=1,start=1;
  function pushField(){fields.push(field);field='';closed=false}
  function pushRow(){
    pushField();
    if(fields.some(v=>v.trim())){
      if(rows.length>=MAX_RECORDS)throw new Error('Import limit is 500 assignment rows.');
      rows.push({line:start,fields});
    }
    fields=[];start=line+1;
  }
  for(let i=0;i<raw.length;i++){
    const c=raw[i];
    if(quoted){
      if(c==='"'){
        if(raw[i+1]==='"'){field+='"';i++}
        else{quoted=false;closed=true}
      }else if(c==='\r'||c==='\n'){
        field+='\n';if(c==='\r'&&raw[i+1]==='\n')i++;line++;
      }else field+=c;
      continue;
    }
    if(c===delimiter){pushField();continue}
    if(c==='\n'||c==='\r'){pushRow();if(c==='\r'&&raw[i+1]==='\n')i++;line++;continue}
    if(closed)throw new Error('Unexpected text after closing quote on line '+line+'.');
    if(c==='"'){
      if(field.length)throw new Error('Unexpected quote on line '+line+'.');
      quoted=true;
    }else field+=c;
  }
  if(quoted)throw new Error('Unclosed quote on line '+start+'.');
  if(fields.length||field||closed)pushRow();
  return rows;
}
export function parseManualImport(raw,{source='AP Classroom',existingTasks=[],format='auto'}={}){
  const result={tasks:[],rows:[],errors:[],duplicates:[],format:null};
  const fatal=message=>({...result,errors:[{line:null,message}]});
  if(typeof raw!=='string')return fatal('Choose a text CSV or TSV file.');
  if(!MANUAL_IMPORT_SOURCES.includes(source))return fatal('Unknown assignment source.');
  if(!['auto','csv','tsv'].includes(format))return fatal('Unknown input format.');
  if(new TextEncoder().encode(raw).byteLength>MAX_BYTES)return fatal('Import limit is 1 MB.');
  raw=raw.replace(/^\uFEFF/,'');
  result.format=format==='auto'?detect(raw):format;
  let parsed;
  try{parsed=records(raw,result.format==='tsv'?'\t':',')}catch(e){return fatal(e.message)}
  if(!parsed.length)return fatal('No header found. Expected title, course, due.');
  const header=parsed[0].fields.map(v=>v.trim().toLowerCase());
  if(header.some(v=>!allowed.has(v))||new Set(header).size!==header.length||required.some(v=>!header.includes(v)))
    return fatal('Header must contain title, course, due; optional minutes, priority, external_id, due_time. Unknown or duplicate columns are not allowed.');
  const existing=new Map(existingTasks.map(t=>[t.id,t]));
  const groups=new Map();
  for(const row of parsed.slice(1)){
    const invalid=message=>{const e={line:row.line,message};result.errors.push(e);result.rows.push({...e,status:'invalid'})};
    if(row.fields.length!==header.length){invalid('Column count does not match header.');continue}
    if(row.fields.some(v=>!safeText(v))){invalid('Unsupported control characters.');continue}
    const v=Object.fromEntries(header.map((k,i)=>[k,clean(row.fields[i])]));
    if(!v.title||v.title.length>120){invalid('Title must contain 1–120 characters.');continue}
    if(!v.course||v.course.length>50||reserved.has(v.course)){invalid('Course must contain 1–50 characters and not be a reserved key.');continue}
    const due=normalizeManualDue(v.due);
    if(!due){invalid('Due date must be a real date in YYYY-MM-DD or M/D/YYYY format.');continue}
    const dueTime=v.due_time?normalizeTime(v.due_time):null;if(v.due_time&&!dueTime){invalid('Due time must use 24-hour HH:mm or HH:mm:ss.');continue}if(v.minutes&&(!/^\d+$/.test(v.minutes)||+v.minutes<5||+v.minutes>480)){invalid('Minutes must be a whole number from 5 to 480.');continue}
    if(v.priority&&!/^[123]$/.test(v.priority)){invalid('Priority must be 1, 2 or 3.');continue}
    if(v.external_id&&v.external_id.length>128){invalid('External ID must be at most 128 characters.');continue}
    // An explicit ID remains stable over reschedules. Otherwise include due date
    // so recurring assignments with the same title/course remain distinct.
    const titleKey=v.title.toLowerCase(),courseKey=v.course.toLowerCase();
    const sourceUid=v.external_id?'id:'+v.external_id:
      'metadata:'+titleKey.length+':'+titleKey+':'+courseKey.length+':'+courseKey+':'+due;
    const id='metadata:'+source+':'+sourceUid;
    if(id.length>256){invalid('Combined identity is too long; specify an external_id.');continue}
    const task={id,title:v.title,course:v.course,due,minutes:+(v.minutes||30),priority:+(v.priority||2),done:false,source,sourceUid,sourceDue:due,sourceTitle:v.title,...(dueTime?{dueTime,sourceDueTime:dueTime}:{})};
    const entry={line:row.line,status:'ready',task};
    result.rows.push(entry);
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(entry);
  }
  // Classify the whole identity before offering any row. A contradictory row
  // later in the file must also disqualify the first, regardless of order.
  for(const [id,entries] of groups){
    const saved=existing.get(id), first=saved||entries[0].task;
    const fields=['title','course','due','dueTime','minutes','priority'];
    const changed=fields.filter(k=>entries.some(({task})=>{
      if(first[k]===task[k])return false;
      // Fallback IDs deliberately ignore case for both title and course.
      return !(task.sourceUid.startsWith('metadata:') && (k==='title'||k==='course') &&
        first[k]?.toLowerCase()===task[k].toLowerCase());
    }));
    if(!saved&&!changed.length)result.tasks.push(first);
    for(const entry of entries){
      if(!saved&&!changed.length&&entry===entries[0])continue;
      entry.status=changed.length?'conflict':'duplicate';
      entry.message=changed.length
        ? 'Same identity, different '+changed.join(', ')+'. '+(saved?'Saved assignment kept.':'All matching rows skipped.')
        : 'Duplicate source identity. Existing/first entry preserved.';
      result.duplicates.push(entry);
    }
  }
  if(!parsed.slice(1).length)result.errors.push({line:null,message:'No assignment rows found.'});
  return result;
}
