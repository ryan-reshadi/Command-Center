import {parseManualImport, normalizeManualDue} from './manual-import.js';
export const CSV_MAPPING_SOURCES=Object.freeze(['Notion','Todoist','Spreadsheet','AP Classroom','Canvas','Schoology','Manual']);
const fields=['title','course','due','due_time','minutes','priority','external_id','type'];
const canonical=['title','course','due','due_time','minutes','priority','external_id'];
const quote=v=>'"'+String(v).replace(/"/g,'""')+'"';
const header=canonical.join(',');
const encode=rows=>[header,...rows.map(r=>canonical.map(k=>quote(r[k]??'')).join(','))].join('\n');
// CSV is internal serialized text, never execute or open in spreadsheet.
function read(raw,delimiter){
 if(typeof raw!=='string'||new TextEncoder().encode(raw).byteLength>1_000_000)throw Error('Choose a text CSV or TSV file of at most 1 MB.');
 raw=raw.replace(/^\uFEFF/,'');
 if(![',','\t',';'].includes(delimiter))throw Error('Choose comma, tab or semicolon delimiter.');
 const records=[];let line=1,start=1,row=[],value='',quoted=false,closed=false;
 const field=()=>{row.push(value);value='';closed=false;if(row.length>100)throw Error('At most 100 columns are supported.')};
 const next=()=>{field();if(row.some(v=>v.trim())){records.push({line:start,row});if(records.length>501)throw Error('At most 500 data rows are supported.')}row=[];start=line+1};
 for(let i=0;i<raw.length;i++){
  const c=raw[i];
  if(quoted){
   if(c==='"'){if(raw[i+1]==='"'){value+='"';i++}else{closed=true;quoted=false}}
   else if(c==='\r'||c==='\n'){value+='\n';if(c==='\r'&&raw[i+1]==='\n')i++;line++}
   else value+=c;
   continue;
  }
  if(c===delimiter){field();continue}
  if(c==='\r'||c==='\n'){next();if(c==='\r'&&raw[i+1]==='\n')i++;line++;continue}
  if(closed)throw Error('Unexpected text after closing quote on line '+line+'.');
  if(c==='"'){if(value.length)throw Error('Unexpected quote on line '+line+'.');quoted=true}
  else value+=c;
 }
 if(quoted)throw Error('Unclosed quote on line '+start+'.');
 if(row.length||value||closed)next();
 if(!records.length)throw Error('No header found.');
 const headers=records.shift().row.map((label,index)=>({index,label:label.trim().slice(0,120)||'Column '+(index+1)}));
 return {headers,records};
}
export function inspectCsvMapping(raw,{delimiter=','}={}){
 try{const {headers,records}=read(raw,delimiter);return {headers,rowCount:records.length,error:null}}
 catch(e){return {headers:[],rowCount:0,error:e.message}}
}
// ISO always supported; numeric day/month formats explicitly chosen rather than guessed.
function date(raw,format){
 const v=raw.trim();
 if(/^\d{4}-\d{2}-\d{2}$/.test(v))return normalizeManualDue(v);
 const m=v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 if(!m||format==='iso')return null;
 return normalizeManualDue(format==='dmy'?m[2]+'/'+m[1]+'/'+m[3]:v);
}
/**
 * Column values are 0-based indexes from inspectCsvMapping, not header labels.
 * Optional columns can be omitted/null. If mapping.type is provided, only rows
 * whose type equals taskValue are imported (e.g. Todoist TYPE=task).
 * dateFormat iso(default), us or dmy; priorityFormat manual or todoist.
 * Returns a canonical CSV and provider-scoped validated preview tasks; the CSV
 * is internal input to manual parser and isn't an Excel-safe export.
 */
export function mapCsvImport(raw,{delimiter=',',source='Spreadsheet',mapping={},defaultCourse='',dateFormat='iso',priorityFormat='manual',taskValue='task',existingTasks=[]}={}){
 const out={csv:header,tasks:[],rows:[],errors:[],duplicates:[],skipped:0,headers:[],error:null};
 const fail=message=>({...out,error:message,tasks:[],csv:header});
 try{
  if(!CSV_MAPPING_SOURCES.includes(source)||!['iso','us','dmy'].includes(dateFormat)||!['manual','todoist'].includes(priorityFormat))return fail('Choose a valid source, date and priority format.');
  if(!mapping||typeof mapping!=='object'||Array.isArray(mapping)||typeof defaultCourse!=='string'||!Array.isArray(existingTasks))return fail('Invalid column mapping.');
  const {headers,records}=read(raw,delimiter);out.headers=headers;
  for(const [k,v] of Object.entries(mapping))if(!fields.includes(k)||v!=null&&(!Number.isInteger(v)||v<0||v>=headers.length))return fail('Choose valid column indexes.');
  if(mapping.title==null||mapping.due==null||mapping.course==null&&!defaultCourse.trim())return fail('Map title and due date, and map or enter a course.');
  const selected=Object.values(mapping).filter(v=>v!=null);
  if(new Set(selected).size!==selected.length)return fail('Each field must map to a distinct column.');
  const seen=new Set(existingTasks.map(t=>t.id)),serialized=[];
  for(const item of records){
   const invalid=message=>{const e={line:item.line,status:'invalid',message};out.errors.push(e);out.rows.push(e)};
   const skip=message=>{out.skipped++;out.rows.push({line:item.line,status:'skipped',message})};
   if(item.row.length!==headers.length){invalid('Column count does not match header.');continue}
   const value=k=>mapping[k]==null?'':item.row[mapping[k]].trim();
   if(mapping.type!=null&&value('type')!==taskValue){skip('Not a task row.');continue}
   if(!value('title')){skip('Blank title.');continue}
   if(!value('due')){skip('No due date.');continue}
   const due=date(value('due'),dateFormat);
   if(!due){invalid('Unsupported date. Use ISO YYYY-MM-DD or explicitly selected numeric slash format; recurring, localized, ranged and combined date/time values need review.');continue}
   let priority=value('priority');
   // Todoist p1 is highest, p4 lowest. Compress its 4 levels to 3 explicitly.
   if(priority&&priorityFormat==='todoist'){
    if(!/^[1234]$/.test(priority)){invalid('Todoist priority must be 1–4.');continue}
    priority=String(({1:3,2:2,3:2,4:1})[priority]);
   }
   const r={title:value('title'),course:value('course')||defaultCourse.trim(),due,due_time:value('due_time'),minutes:value('minutes'),priority,external_id:value('external_id')};
   const preview=parseManualImport(encode([r]),{source:'Manual'});
   if(!preview.tasks.length){invalid(preview.errors[0]?.message||'Invalid assignment.');continue}
   const t=preview.tasks[0],task={...t,id:'metadata:'+source+':'+t.sourceUid,source};
   if(task.id.length>256){invalid('Combined identity too long; map a shorter external ID.');continue}
   if(seen.has(task.id)){const d={line:item.line,status:'duplicate',message:'Existing/first source identity preserved.',task};out.duplicates.push(d);out.rows.push(d);continue}
   seen.add(task.id);out.tasks.push(task);out.rows.push({line:item.line,status:'ready',task});serialized.push(r);
  }
  out.csv=encode(serialized);return out;
 }catch(e){return fail(e.message)}
}
