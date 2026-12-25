import test from 'node:test';
import assert from 'node:assert/strict';
import {classroomScopes,classroomDeadline,listClassroomCourses,previewClassroom,ClassroomReadError} from '../server/google-classroom.js';
import {deadline} from '../public/deadlines.js';
import {mergeCalendarImports} from '../public/core.js';
import {validateWorkspace} from '../public/workspace-schema.js';

const access='synthetic.access.token';
const owner='synthetic-acc-account:synthetic-classroom-subject';
const zone='America/Los_Angeles';
const course=(id='111',extra={})=>({id,name:'AP Stats',courseState:'ACTIVE',...extra});
const assignment=(id='222',extra={})=>({id,courseId:'111',title:' Worksheet  1 ',state:'PUBLISHED',workType:'ASSIGNMENT',dueDate:{year:2027,month:1,day:5},dueTime:{hours:2,minutes:45},...extra});
function fake(handler){
 const calls=[];const fetcher=async(url,opts)=>{
  const u=new URL(url);calls.push({path:u.pathname,params:Object.fromEntries(u.searchParams),opts});
  assert.equal(u.origin,'https://classroom.googleapis.com');assert.equal(u.hash,'');assert.equal(u.username,'');assert.equal(u.password,'');
  assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');
  assert.deepEqual(opts.headers,{Authorization:'Bearer '+access,Accept:'application/json'});assert.ok(opts.signal instanceof AbortSignal);
  const value=await handler(u.pathname,Object.fromEntries(u.searchParams),calls.length);
  if(value instanceof Error)throw value;
  if(typeof value==='number')return {ok:false,status:value,json:async()=>({error:'provider payload containing confidential details'})};
  return {ok:true,status:200,json:async()=>value};
 };return {fetcher,calls};
}
const build=(rows)=>fake(path=>path==='/v1/courses'?{courses:[course()]}:path==='/v1/courses/111/courseWork'?{courseWork:rows}:assert.fail('Unexpected path'));
const status=n=>e=>e instanceof ClassroomReadError&&e.status===n&&!e.message.includes(access)&&!e.message.includes('confidential');

test('scopes request student-own, read-only data only',()=>assert.deepEqual(classroomScopes,['https://www.googleapis.com/auth/classroom.courses.readonly','https://www.googleapis.com/auth/classroom.coursework.me.readonly']));
test('valid UTC date/time is exact, including timezone date rollover, seconds and milliseconds',()=>{
 const d=classroomDeadline(assignment('1',{dueTime:{hours:2,minutes:45,seconds:30,nanos:123000000}}),zone);
 assert.deepEqual(d,{due:'2027-01-04',dueTime:'18:45:30',dueInstant:'2027-01-05T02:45:30.123Z',dueZone:'UTC',basis:'Exact Classroom deadline (UTC)'});
 assert.equal(new Date(Date.parse(d.dueInstant)).toISOString(),d.dueInstant);
});
test('provider date without clock uses documented 23:59 UTC default; empty clock is midnight',()=>{
 const defaulted=classroomDeadline(assignment('1',{dueTime:undefined}),zone);
 assert.equal(defaulted.dueInstant,'2027-01-05T23:59:00.000Z');assert.equal(defaulted.dueTime,'15:59:00');assert.match(defaulted.basis,/default/);
 assert.equal(classroomDeadline(assignment('1',{dueTime:{}})).dueInstant,'2027-01-05T00:00:00.000Z');
 assert.equal(classroomDeadline(assignment('1',{dueTime:{minutes:5}})).dueInstant,'2027-01-05T00:05:00.000Z');
});
test('invalid, undated, unsupported nanosecond precision, and partial calendar dates never invent a deadline',()=>{
 const invalid=[{dueDate:undefined},{dueDate:{year:2027,month:2,day:29}},{dueDate:{year:2028,month:4,day:31}},{dueDate:{year:0,month:1,day:1}},{dueDate:{year:2027,month:1}},{dueDate:{year:2027,month:1,day:'1'}},{dueTime:null},{dueTime:[]},{dueTime:{hours:24}},{dueTime:{hours:-1}},{dueTime:{minutes:60}},{dueTime:{seconds:60}},{dueTime:{nanos:1}},{dueTime:{nanos:-1}},{dueTime:{nanos:1e9}},{dueTime:{hours:'1'}},{dueTime:{hours:null}},{dueTime:{hours:1.5}}];
 for(const extra of invalid)assert.equal(classroomDeadline(assignment('1',extra)),null,JSON.stringify(extra));
 assert.equal(classroomDeadline(assignment(),'invalid-time-zone'),null);
 assert.equal(classroomDeadline(assignment('1',{dueDate:{year:2028,month:2,day:29}})).due,'2028-02-29');
});
test('course list requests only active enrolled student courses, limits fields, and deduplicates across pages',async()=>{
 const f=fake((path,params)=>{
  assert.equal(path,'/v1/courses');assert.equal(params.studentId,'me');assert.equal(params.courseStates,'ACTIVE');assert.equal(params.pageSize,'100');assert.equal(params.fields,'nextPageToken,courses(id,name,courseState)');assert.equal(params.teacherId,undefined);
  return params.pageToken?{courses:[course('111'),course('333',{name:'Second'}),course('bad..id'),course('444',{courseState:'ARCHIVED'})]}:{courses:[course('111',{name:' AP   Stats '})],nextPageToken:'cursor +/='};
 });
 assert.deepEqual(await listClassroomCourses(access,f.fetcher),{groups:[{id:'111',title:'AP Stats'},{id:'333',title:'Second'}],truncated:false});assert.equal(f.calls[1].params.pageToken,'cursor +/=');
});
test('course preview revalidates enrollment, filters provider fields and publishes only dated supported work; no status inferred',async()=>{
 const f=build([assignment('222',{description:'private',materials:[{private:'secret'}],creatorUserId:'private'}),assignment('222'),assignment('333',{workType:'SHORT_ANSWER_QUESTION',dueTime:undefined}),assignment('444',{state:'DRAFT'}),assignment('555',{courseId:'999'}),assignment('666',{workType:'COURSEWORK_TYPE_UNSPECIFIED'}),assignment('777',{dueDate:undefined}),assignment('888',{title:' '})]);
 const r=await previewClassroom(access,owner,'111',f.fetcher,zone);
 assert.equal(r.items.length,2);assert.equal(r.skipped,5);assert.equal(r.duplicates,1);assert.equal(r.truncated,false);
 assert.equal(f.calls.length,2);const params=f.calls[1].params;
 assert.equal(params.courseWorkStates,'PUBLISHED');assert.equal(params.pageSize,'100');assert.equal(params.fields,'nextPageToken,courseWork(id,courseId,title,state,dueDate,dueTime,workType,assigneeMode)');
 const t=r.items[0].task;assert.match(t.id,/^direct:google-classroom:[0-9a-f]{64}$/);assert.equal(t.title,'Worksheet 1');assert.equal(t.course,'AP Stats');assert.equal(t.done,false);assert.equal(t.minutes,30);assert.equal(t.priority,2);assert.equal(t.due,'2027-01-04');assert.equal(t.dueTime,'18:45:00');assert.equal(t.sourceDue,t.due);assert.equal(t.sourceDueTime,t.dueTime);assert.equal(t.sourceDueInstant,t.dueInstant);assert.equal(t.sourceDueZone,t.dueZone);
 assert.deepEqual(deadline(t,'UTC'),{due:'2027-01-05',dueTime:'02:45:00',instant:Date.parse(t.dueInstant)});assert.deepEqual(validateWorkspace({tasks:r.items.map(i=>i.task),profiles:{},capacity:120}).tasks,r.items.map(i=>i.task));
 assert.equal(JSON.stringify(r).includes('private'),false);assert.equal(JSON.stringify(r).includes('synthetic'),false);
});
test('individually assigned coursework is included only with a matching own submission, without grades or roster reads',async()=>{
 const f=fake((path,params)=>{
  if(path==='/v1/courses')return {courses:[course()]};
  if(path==='/v1/courses/111/courseWork')return {courseWork:[assignment('222',{assigneeMode:'INDIVIDUAL_STUDENTS'}),assignment('333',{assigneeMode:'INDIVIDUAL_STUDENTS'}),assignment('444',{assigneeMode:'ALL_STUDENTS'}),assignment('555',{assigneeMode:'unknown'})]};
  assert.equal(path,'/v1/courses/111/courseWork/-/studentSubmissions');assert.equal(params.userId,'me');assert.equal(params.fields,'nextPageToken,studentSubmissions(courseWorkId)');
  return {studentSubmissions:[{courseWorkId:'333',assignedGrade:100,userId:'private'}]};
 });
 const r=await previewClassroom(access,owner,'111',f.fetcher);assert.equal(r.items.length,2);assert.equal(r.skipped,2);assert.equal(f.calls.length,3);assert.ok(!JSON.stringify(r).includes('assignedGrade'));
});
test('stable source identity survives title/deadline updates, preserves user edits in merge and is isolated across owner and course',async()=>{
 const first=build([assignment()]),later=build([assignment('222',{title:'Renamed',dueDate:{year:2027,month:1,day:6}})]);
 const a=(await previewClassroom(access,owner,'111',first.fetcher)).items[0].task,b=(await previewClassroom(access,owner,'111',later.fetcher)).items[0].task;
 assert.equal(a.id,b.id);assert.notEqual(a.dueInstant,b.dueInstant);
 const c=(await previewClassroom(access,'other-account','111',first.fetcher)).items[0].task;assert.notEqual(a.id,c.id);
 const other=fake(path=>path==='/v1/courses'?{courses:[course('333')]}:{courseWork:[assignment('222',{courseId:'333'})]});assert.notEqual((await previewClassroom(access,owner,'333',other.fetcher)).items[0].task.id,a.id);
 const r=mergeCalendarImports([{...a,title:'My local title',minutes:90,done:true}],[b]);assert.equal(r.updated,1);assert.equal(r.tasks[0].title,'My local title');assert.equal(r.tasks[0].sourceTitle,'Renamed');assert.equal(r.tasks[0].dueInstant,b.dueInstant);assert.equal(r.tasks[0].minutes,90);assert.equal(r.tasks[0].done,true);
});
test('unlisted courses, malformed identifiers, access tokens and owner values fail before unauthorized work fetch',async()=>{
 const f=build([assignment()]);await assert.rejects(previewClassroom(access,owner,'999',f.fetcher),status(403));assert.equal(f.calls.length,1);
 for(const id of ['../111','https://example.invalid','111/222','',1])await assert.rejects(previewClassroom(access,owner,id,f.fetcher),status(400));
 for(const v of [undefined,'',null,'bad\r\nheader','bad token','x'.repeat(2049)])await assert.rejects(listClassroomCourses(v,f.fetcher),status(401));
 await assert.rejects(previewClassroom(access,'','111',f.fetcher),status(400));await assert.rejects(previewClassroom(access,owner,'111',f.fetcher,'bad zone'),status(400));assert.equal(f.calls.length,1);
});
test('bounded pagination is visibly truncated and does not make extra calls',async()=>{
 const f=fake((p,params,n)=>({courses:Array.from({length:100},(_,i)=>course(String(n*1000+i))),nextPageToken:'token'+n}));
 const r=await listClassroomCourses(access,f.fetcher);assert.equal(r.groups.length,500);assert.equal(r.truncated,true);assert.equal(f.calls.length,5);
 const g=build(Array.from({length:501},(_,i)=>assignment(String(i))));const result=await previewClassroom(access,owner,'111',g.fetcher);assert.equal(result.items.length,500);assert.equal(result.truncated,true);assert.equal(g.calls.length,2);
});
test('work pagination follows cursors; a failed subsequent page returns no partial import',async()=>{
 const f=fake((p,params)=>p==='/v1/courses'?{courses:[course()]}:params.pageToken?{courseWork:[assignment('333')]}:{courseWork:[assignment('222')],nextPageToken:'next'});
 assert.equal((await previewClassroom(access,owner,'111',f.fetcher)).items.length,2);assert.equal(f.calls.length,3);
 const g=fake((p,params)=>p==='/v1/courses'?{courses:[course()]}:params.pageToken?503:{courseWork:[assignment()],nextPageToken:'next'});
 await assert.rejects(previewClassroom(access,owner,'111',g.fetcher),status(502));assert.equal(g.calls.length,3);
});
test('malformed provider data and repeated/oversized page tokens fail closed, sanitized status errors',async()=>{
 for(const v of [null,[],{courses:null},{courses:{}},{nextPageToken:42},{nextPageToken:'x'.repeat(4097)},401,403,429,500,new Error('confidential '+access)]){
  const f=fake(()=>v);await assert.rejects(listClassroomCourses(access,f.fetcher),status([401,403,429].includes(v)?v:502));
 }
 const f=fake(()=>({courses:[course()],nextPageToken:'repeated'}));await assert.rejects(listClassroomCourses(access,f.fetcher),status(502));assert.equal(f.calls.length,2);
 const g=async()=>({ok:true,json:async()=>{throw new Error(access)}});await assert.rejects(listClassroomCourses(access,g),status(502));
});
test('clean empty result permits no rows; malformed own-submission response aborts private preview',async()=>{
 assert.deepEqual(await listClassroomCourses(access,fake(()=>({})).fetcher),{groups:[],truncated:false});
 const f=fake(path=>path==='/v1/courses'?{courses:[course()]}:path==='/v1/courses/111/courseWork'?{courseWork:[assignment('222',{assigneeMode:'INDIVIDUAL_STUDENTS'})]}:{studentSubmissions:'invalid'});
 await assert.rejects(previewClassroom(access,owner,'111',f.fetcher),status(502));
});
