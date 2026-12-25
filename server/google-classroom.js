import {createHash} from 'node:crypto';
import {civilParts,validDay,validZone,validInstant} from '../public/deadlines.js';

// Import adapter only. A caller must establish authorized student-only OAuth consent
// and bind the provider subject and ACC session before supplying an access token.
export const classroomScopes=Object.freeze([
 'https://www.googleapis.com/auth/classroom.courses.readonly',
 'https://www.googleapis.com/auth/classroom.coursework.me.readonly'
]);
const SOURCE='Google Classroom';
const BASE='https://classroom.googleapis.com/v1/';
const PAGE_SIZE=100,MAX_ROWS=500,MAX_PAGES=5,TIME_BUDGET=20000;
const idOk=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const accessOk=v=>typeof v==='string'&&/^[!-~]{1,2048}$/.test(v);
const ownerOk=v=>typeof v==='string'&&v.length>0&&v.length<=512;
const clean=(v,max)=>typeof v==='string'?v.replace(/[\x00-\x1F\x7F\s]+/g,' ').trim().slice(0,max):'';
const cleanCourse=v=>{const s=clean(v,50);return s&&!['__proto__','constructor','prototype'].includes(s)?s:SOURCE};
export class ClassroomReadError extends Error{
 constructor(status=502){
  super(({400:'Invalid Classroom import request.',401:'Classroom authorization expired. Reconnect first.',403:'Classroom read access denied. Check student enrollment and school approval.',429:'Classroom rate limit. Try later.'})[status]||'Could not read Classroom data. No assignments were imported.');
  this.name='ClassroomReadError';this.status=status;
 }
}
function checkAccess(access){if(!accessOk(access))throw new ClassroomReadError(401)}
async function readPage(path,params,access,fetcher,deadline){
 // Only callers in this module construct paths. No provider URL, redirects,
 // arbitrary origin, caller-supplied headers, or write methods are accepted.
 const url=new URL(BASE+path);url.search=new URLSearchParams(params);
 let response;
 try {
  const left=deadline-Date.now();if(left<=0)throw Error();
  response=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+access,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(Math.min(8000,left))});
 }catch{throw new ClassroomReadError()}
 if(!response?.ok)throw new ClassroomReadError([401,403,429].includes(response?.status)?response.status:502);
 try{const body=await response.json();if(!obj(body))throw Error();return body}catch{throw new ClassroomReadError()}
}
async function pages(path,params,key,access,fetcher,deadline){
 let pageToken='',truncated=false;const seenTokens=new Set(),rows=[];
 for(let i=0;i<MAX_PAGES;i++){
  const body=await readPage(path,{...params,pageSize:String(PAGE_SIZE),...(pageToken?{pageToken}:{})},access,fetcher,deadline);
  if(body[key]!==undefined&&!Array.isArray(body[key]))throw new ClassroomReadError();
  const data=body[key]||[],remaining=MAX_ROWS-rows.length;
  if(data.length>remaining)truncated=true;
  rows.push(...data.slice(0,remaining));
  const next=body.nextPageToken;
  if(next===undefined||next===null||next==='')return {rows,truncated};
  if(typeof next!=='string'||next.length>4096||seenTokens.has(next))throw new ClassroomReadError();
  if(i===MAX_PAGES-1||rows.length>=MAX_ROWS)return {rows,truncated:true};
  seenTokens.add(next);pageToken=next;
 }
 return {rows,truncated};
}
async function getCourses(access,fetcher,deadline){
 const {rows,truncated}=await pages('courses',{studentId:'me',courseStates:'ACTIVE',fields:'nextPageToken,courses(id,name,courseState)'},'courses',access,fetcher,deadline);
 const groups=[],seen=new Set();
 for(const row of rows){
  if(!obj(row)||!idOk(row.id)||row.courseState!=='ACTIVE'||seen.has(row.id))continue;
  seen.add(row.id);groups.push({id:row.id,title:clean(row.name,120)||'Untitled course'});
 }
 return {groups,truncated};
}
export async function listClassroomCourses(access,fetcher=fetch){
 checkAccess(access);return getCourses(access,fetcher,Date.now()+TIME_BUDGET);
}

/** Classroom dueDate and dueTime are UTC. Provider default when dueDate exists
 * without dueTime is 23:59 UTC. No fabricated deadline for undated work.
 * Proto JSON may omit zero-valued clock components. Never normalize invalid
 * calendar values by letting Date overflow. Reject sub-millisecond precision
 * that the ACC workspace schema cannot represent exactly. */
export function classroomDeadline(work,zone='UTC'){
 if(!validZone(zone)||!obj(work)||!obj(work.dueDate))return null;
 const {year,month,day}=work.dueDate;
 if(![year,month,day].every(Number.isInteger)||year<1000||year>9999||month<1||month>12||day<1||day>31)return null;
 const utcDate=[year,String(month).padStart(2,'0'),String(day).padStart(2,'0')].join('-');
 if(!validDay(utcDate))return null;
 const defaulted=work.dueTime===undefined;
 if(!defaulted&&!obj(work.dueTime))return null;
 const clock=defaulted?{hours:23,minutes:59}:work.dueTime;
 const pick=k=>Object.hasOwn(clock,k)?clock[k]:0;
 const [hours,minutes,seconds,nanos]=['hours','minutes','seconds','nanos'].map(pick);
 if(![hours,minutes,seconds,nanos].every(Number.isInteger)||hours<0||hours>23||minutes<0||minutes>59||seconds<0||seconds>59||nanos<0||nanos>999999999||nanos%1000000!==0)return null;
 const utcTime=[hours,minutes,seconds].map(n=>String(n).padStart(2,'0')).join(':');
 const dueInstant=utcDate+'T'+utcTime+'.'+String(nanos/1000000).padStart(3,'0')+'Z';
 if(!validInstant(dueInstant))return null;
 const {due,dueTime}=civilParts(Date.parse(dueInstant),zone);if(!validDay(due))return null;
 return {due,dueTime,dueInstant,dueZone:'UTC',basis:defaulted?'Provider default (23:59 UTC)':'Exact Classroom deadline (UTC)'};
}
function taskFor(owner,courseId,course,work,date,title){
 const hash=createHash('sha256').update(JSON.stringify([SOURCE,owner,courseId,work.id])).digest('hex');
 const {due,dueTime,dueInstant,dueZone}=date;
 return {id:'direct:google-classroom:'+hash,title,course,due,dueTime,dueInstant,dueZone,minutes:30,priority:2,done:false,source:SOURCE,sourceUid:hash,sourceTitle:title,sourceDue:due,sourceDueTime:dueTime,sourceDueInstant:dueInstant,sourceDueZone:dueZone};
}
const workTypes=new Set(['ASSIGNMENT','SHORT_ANSWER_QUESTION','MULTIPLE_CHOICE_QUESTION']);
/** Returns a reviewed-import candidate only: never writes workspace state.
 * owner must be a trusted internal key combining ACC account + verified Classroom subject.
 * To prevent arbitrary course-ID reads, membership is rechecked on every preview.
 * Individually assigned work is included only when the caller's own submission exists.
 */
export async function previewClassroom(access,owner,courseId,fetcher=fetch,zone='UTC'){
 checkAccess(access);
 if(!ownerOk(owner)||!idOk(courseId)||!validZone(zone))throw new ClassroomReadError(400);
 const deadline=Date.now()+TIME_BUDGET;
 const {groups,truncated:courseListTruncated}=await getCourses(access,fetcher,deadline);
 const group=groups.find(g=>g.id===courseId);
 if(!group)throw new ClassroomReadError(403);
 const course=cleanCourse(group.title),encoded=encodeURIComponent(courseId);
 const {rows,truncated}=await pages('courses/'+encoded+'/courseWork',{courseWorkStates:'PUBLISHED',fields:'nextPageToken,courseWork(id,courseId,title,state,dueDate,dueTime,workType,assigneeMode)'},'courseWork',access,fetcher,deadline);
 const candidates=rows.filter(row=>obj(row)&&row.courseId===courseId&&row.state==='PUBLISHED'&&idOk(row.id)&&workTypes.has(row.workType));
 let assigned=new Set(),submissionTruncated=false;
 if(candidates.some(row=>row.assigneeMode==='INDIVIDUAL_STUDENTS')){
  const own=await pages('courses/'+encoded+'/courseWork/-/studentSubmissions',{userId:'me',fields:'nextPageToken,studentSubmissions(courseWorkId)'},'studentSubmissions',access,fetcher,deadline);
  assigned=new Set(own.rows.filter(x=>obj(x)&&idOk(x.courseWorkId)).map(x=>x.courseWorkId));submissionTruncated=own.truncated;
 }
 const items=[],seen=new Set();let skipped=rows.length-candidates.length,duplicates=0;
 for(const row of candidates){
  const title=clean(row.title,120),date=classroomDeadline(row,zone);
  const all=row.assigneeMode===undefined||row.assigneeMode==='ALL_STUDENTS';
  if(!title||!date||(!all&&(row.assigneeMode!=='INDIVIDUAL_STUDENTS'||!assigned.has(row.id)))){skipped++;continue}
  if(seen.has(row.id)){duplicates++;continue}seen.add(row.id);
  items.push({task:taskFor(owner,courseId,course,row,date,title),basis:date.basis});
 }
 return {items,skipped,duplicates,truncated:courseListTruncated||truncated||submissionTruncated};
}
