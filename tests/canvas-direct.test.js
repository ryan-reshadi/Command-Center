import test from 'node:test';
import assert from 'node:assert/strict';
import {config,seal} from '../server/google-auth.js';
import {sessionBinding,accessCookie} from '../server/external-read.js';
import {canvasConfig,beginCanvas,exchangeCanvas,listCanvasCourses,previewCanvas,scopes} from '../server/canvas.js';
import {makeCanvasAuth} from '../api/canvas-auth.js';
import {makeCanvas} from '../api/canvas.js';
import {makeAuthSession} from '../api/auth-session.js';
import {validateExternalItems} from '../public/external-import.js';
import {deadline,withEditedDeadline} from '../public/deadlines.js';
import {mergeCalendarImports} from '../public/core.js';
const env={GOOGLE_CLIENT_ID:'fixture-id',GOOGLE_CLIENT_SECRET:'fixture-secret',SESSION_SECRET:'a'.repeat(40),APP_ORIGIN:'https://fixture.test',CANVAS_ORIGIN:'https://fixture.instructure.com',CANVAS_CLIENT_ID:'fixture-canvas-id',CANVAS_CLIENT_SECRET:'fixture-canvas-secret',CANVAS_ENABLED:'true',CANVAS_SCOPES_ENFORCED:'true'};
const c=canvasConfig(env),sessionRaw=(sub='demo',exp=Date.now()+3600000)=>seal({sub,name:'Demo',exp},c.signingKey);
const sessionCookie='__Host-acc-session='+sessionRaw(),s=sessionBinding({headers:{cookie:sessionCookie}},c);
const cookiePair=cookie=>cookie.split(';')[0];
const token=cookiePair(accessCookie(c,s,'fixture-access','acc-canvas-token',3600,{tenant:c.tenant,canvasUserId:'123'}));
const authHeaders={cookie:sessionCookie+'; '+token,origin:c.origin,'content-type':'application/json'};
const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;return this},status(n){this.code=n;return this},json(v){this.body=v;return this},redirect(n,u){this.code=n;this.url=u;return this},end(){return this}});
const json=(body,{status=200,link=null}={})=>({status,ok:status>=200&&status<300,json:async()=>body,headers:new Headers(link?{Link:link}:{})});
test('Canvas refuses missing scope enforcement, arbitrary hosts, ports, paths, secrets and disabled tenant',()=>{
 for(const e of [{CANVAS_ENABLED:'false'},{CANVAS_SCOPES_ENFORCED:'false'},{CANVAS_ORIGIN:'https://127.0.0.1'},{CANVAS_ORIGIN:'https://fixture.instructure.com:444'},{CANVAS_ORIGIN:'https://fixture.instructure.com/'},{CANVAS_ORIGIN:'http://fixture.instructure.com'},{CANVAS_ORIGIN:'https://fixture.instructure.com.evil.test'},{CANVAS_ORIGIN:'https://user@fixture.instructure.com'},{CANVAS_CLIENT_SECRET:''}])assert.equal(canvasConfig({...env,...e}),null);
 const p=beginCanvas(c,s),url=new URL(p.url);assert.equal(url.origin,c.tenant);assert.equal(url.pathname,'/login/oauth2/auth');assert.equal(url.searchParams.get('redirect_uri'),c.origin+'/api/canvas-auth');assert.equal(url.searchParams.get('scope'),scopes.join(' '));assert.ok(url.searchParams.get('state'));assert.ok(!url.search.includes(env.CANVAS_CLIENT_SECRET));
});
test('Canvas auth code exchange uses fixed tenant with exact callback and never returns refresh token or user name',async()=>{
 const mock=async(url,options)=>{assert.equal(url,c.tenant+'/login/oauth2/token');assert.equal(options.method,'POST');assert.equal(options.redirect,'error');assert.equal(options.body.get('redirect_uri'),c.origin+'/api/canvas-auth');return json({token_type:'Bearer',access_token:'fixture',refresh_token:'discarded',user:{id:'12345678901234567890',name:'Private'},expires_in:3600})};
 assert.deepEqual(await exchangeCanvas(c,'code',{tenant:c.tenant},mock),{access:'fixture',expires:3600,userId:'12345678901234567890'});
 await assert.rejects(exchangeCanvas(c,'code',{tenant:'https://evil.test'},async()=>assert.fail('no fetch')));
 await assert.rejects(exchangeCanvas(c,'code',{tenant:c.tenant},async()=>json({token_type:'Bearer',access_token:'fixture',user:{id:1},expires_in:3600,scope:scopes.join(' ')+' url:POST|/api/v1/courses'})));
 await assert.rejects(exchangeCanvas(c,'code',{tenant:c.tenant},async()=>json({token_type:'Bearer',access_token:'fixture',user:{id:Number.MAX_SAFE_INTEGER+1},expires_in:3600})));
});
test('callback requires signed state and exact app sign-in session; token expiry/auth binding',async()=>{
 let count=0;const h=makeCanvasAuth(env,async()=>{count++;return {access:'fixture-access',expires:3600,userId:'123'}});
 let r=response();await h({method:'GET',query:{start:'1'},headers:{}},r);assert.equal(r.code,401);
 r=response();await h({method:'GET',query:{start:'1'},headers:{cookie:sessionCookie}},r);assert.equal(r.code,302);
 const state=new URL(r.url).searchParams.get('state'),proof=cookiePair(r.headers['Set-Cookie']);
 for(const [st,cook] of [['bad',sessionCookie],[state,'__Host-acc-session='+sessionRaw('other')],[state,'__Host-acc-session='+sessionRaw('demo',Date.now()+1000)]]){
  const x=response();await h({method:'GET',query:{code:'fixture-private-code',state:st},headers:{cookie:cook+'; '+proof}},x);assert.match(x.url,/canvasDirect=failed/);assert.equal(x.headers['Set-Cookie'].length,1);
 }
 assert.equal(count,0);r=response();await h({method:'GET',query:{code:'fixture-private-code',state},headers:{cookie:sessionCookie+'; '+proof}},r);assert.equal(count,1);assert.equal(r.url,c.origin+'/#connections');assert.ok(r.headers['Set-Cookie'][1].includes('HttpOnly; Secure; SameSite=Lax'));assert.ok(!r.headers['Set-Cookie'][1].includes('fixture-access'));
});
const course={id:'12345',name:'Synthetic calculus',workflow_state:'available'};
const canonical=(q)=>{const u=new URL(c.tenant+'/api/v1/courses');u.search=new URLSearchParams({enrollment_type:'student',enrollment_state:'active','state[]':'available',per_page:'100',page:q});return u};
test('courses use active student filters and verify every next Link is same tenant and path',async()=>{
 let calls=0;const groups=await listCanvasCourses(c,'synthetic',async(url,options)=>{calls++;assert.equal(url.origin,c.tenant);assert.equal(url.pathname,'/api/v1/courses');assert.equal(url.searchParams.get('enrollment_type'),'student');assert.equal(url.searchParams.get('enrollment_state'),'active');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer synthetic');assert.equal(options.headers.Accept,'application/json+canvas-string-ids');if(calls===1)return json([course,{id:3,name:'Hidden',access_restricted_by_date:true}],{link:'<'+canonical('2')+'>; rel="next"'});assert.equal(url.searchParams.get('page'),'2');return json([course,{id:44,name:'Other'}])});
 assert.deepEqual(groups,{groups:[{id:'12345',title:'Synthetic calculus'},{id:'44',title:'Other'}],truncated:false});
 const testLinks=[
  'https://evil.test/api/v1/courses?enrollment_type=student&enrollment_state=active&state%5B%5D=available',
  'https://fixture.instructure.com/login/oauth2/token',
  'https://fixture.instructure.com/api/v1/courses?enrollment_type=teacher&enrollment_state=active&state%5B%5D=available',
  String(canonical('2'))+'&access_token=secret',
  'https://u@fixture.instructure.com/api/v1/courses?enrollment_type=student&enrollment_state=active&state%5B%5D=available'
 ];
 for(const link of testLinks){let count=0;await assert.rejects(listCanvasCourses(c,'fixture',async()=>{count++;return json([course],{link:'<'+link+'>; rel="next"'})}));assert.equal(count,1)}
});
const assignment=(id,extra={})=>({id,name:'Synthetic '+id,due_at:'2027-01-11T00:30:00Z',published:true,...extra});
const fake=(rows,assertCalls=()=>{})=>async(url,options)=>{
 assert.equal(url.origin,c.tenant);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assertCalls(url);
 if(url.pathname==='/api/v1/courses')return json([course]);
 assert.equal(url.pathname,'/api/v1/courses/12345/assignments');assert.equal(url.searchParams.get('override_assignment_dates'),'true');assert.equal(url.searchParams.get('bucket'),'unsubmitted');assert.equal(url.searchParams.get('include[]'),null);
 return json(rows);
};
test('preview authorizes active course and imports exact overridden timestamp, sanitized metadata only, stable per account/institution',async()=>{
 const result=await previewCanvas(c,'fixture','owner','123','12345',fake([assignment('99',{description:'PRIVATE DETAILS',html_url:'https://secret.example',submission:{score:99}}),assignment('99'),assignment('100',{due_at:null}),assignment('101',{published:false}),assignment('102',{due_at:'2027-02-30T00:00:00Z'})]));
 assert.equal(result.items.length,1);assert.equal(result.skipped,3);assert.equal(result.duplicates,1);assert.ok(!JSON.stringify(result).includes('PRIVATE'));assert.ok(!JSON.stringify(result).includes('secret.example'));assert.ok(!JSON.stringify(result).includes('submission'));
 const task=result.items[0].task;assert.equal(task.dueInstant,'2027-01-11T00:30:00.000Z');assert.equal(task.sourceDueInstant,task.dueInstant);assert.equal(task.dueZone,'UTC');assert.equal(deadline(task,'America/Los_Angeles').due,'2027-01-10');assert.equal(deadline(task,'America/Los_Angeles').dueTime,'16:30:00');assert.equal(validateExternalItems(result.items,'Canvas').length,1);
 const next=(await previewCanvas(c,'fixture','owner','123','12345',fake([assignment('99',{due_at:'2027-01-12T01:30:00-08:00',name:'Changed'})]))).items[0].task;
 assert.equal(next.id,task.id);assert.equal(next.dueInstant,'2027-01-12T09:30:00.000Z');
 const other=(await previewCanvas(c,'fixture','owner','124','12345',fake([assignment('99')]))).items[0].task;assert.notEqual(other.id,task.id);
 const changed=withEditedDeadline({...task,title:'My title',minutes:95,done:true},'2027-01-15','12:30','America/Los_Angeles'),merge=mergeCalendarImports([changed],[next]);
 assert.equal(merge.updated,1);assert.equal(merge.tasks[0].title,'My title');assert.equal(merge.tasks[0].minutes,95);assert.equal(merge.tasks[0].due,'2027-01-15');assert.equal(merge.tasks[0].done,true);assert.equal(merge.tasks[0].sourceDueInstant,next.sourceDueInstant);
 let callCount=0;await assert.rejects(previewCanvas(c,'fixture','owner','123','44',fake([],()=>callCount++)));assert.equal(callCount,1);
});
test('Canvas API requires same-origin POST with session-bound token and never mutates provider data',async()=>{
 let calls=0;const h=makeCanvas(env,fake([assignment('99')],()=>calls++));const run=async(method,headers,body)=>{const r=response();await h({method,headers,body},r);return r};
 assert.deepEqual((await run('GET',authHeaders)).body,{configured:true,connected:true});assert.equal(calls,0);
 assert.equal((await run('POST',{...authHeaders,origin:'https://evil.test'},{action:'preview',groupId:'12345'})).code,403);
 assert.equal((await run('POST',{...authHeaders,cookie:token},{action:'groups'})).code,401);
 assert.equal((await run('POST',authHeaders,{action:'preview',groupId:'../token'})).code,400);assert.equal((await run('POST',authHeaders,{action:'write'})).code,400);assert.equal(calls,0);
 const out=await run('POST',authHeaders,{action:'preview',groupId:'12345'});assert.equal(out.code,200);assert.equal(out.body.items.length,1);assert.equal(calls,2);assert.equal(out.headers['Cache-Control'],'no-store');
 const disconnected=await run('POST',authHeaders,{action:'disconnect'});assert.equal(disconnected.body.connected,false);assert.ok(disconnected.headers['Set-Cookie'].every(v=>v.includes('Max-Age=0')));
 const logout=response();makeAuthSession(env)({method:'POST',headers:authHeaders},logout);assert.ok(logout.headers['Set-Cookie'].some(v=>v.startsWith('__Host-acc-canvas-token=')&&v.includes('Max-Age=0')));
 const disabled=makeCanvas({...env,CANVAS_ENABLED:'false'},async()=>assert.fail('must not fetch'));const r=response();await disabled({method:'GET',headers:authHeaders},r);assert.deepEqual(r.body,{configured:false,connected:false});
});
