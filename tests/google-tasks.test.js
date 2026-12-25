import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {seal,config} from '../server/google-auth.js';
import {sessionBinding,accessCookie} from '../server/external-read.js';
import {scope,beginTasks,exchangeTasks,tasksConfig,listTaskLists,previewTasks} from '../server/google-tasks.js';
import {makeTasksAuth} from '../api/google-tasks-auth.js';
import {makeGoogleTasks} from '../api/google-tasks.js';
import {makeAuthSession} from '../api/auth-session.js';
import {validateExternalItems} from '../public/external-import.js';
import {mergeCalendarImports} from '../public/core.js';
const env={GOOGLE_CLIENT_ID:'fixture-client',GOOGLE_CLIENT_SECRET:'fixture-secret',SESSION_SECRET:'a'.repeat(40),APP_ORIGIN:'https://fixture.test',GOOGLE_TASKS_ENABLED:'true'};
const c=config(env),sessionRaw=(sub='demo',exp=Date.now()+3600000)=>seal({sub,name:'Demo',exp},c.signingKey);
const sessionCookie='__Host-acc-session='+sessionRaw(),s=sessionBinding({headers:{cookie:sessionCookie}},c);
const cookiePair=cookie=>cookie.split(';')[0];
const credential=cookiePair(accessCookie(c,s,'synthetic-credential','acc-google-tasks-token',3600));
const authHeaders={cookie:sessionCookie+'; '+credential,origin:c.origin,'content-type':'application/json'};
const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;return this},status(n){this.code=n;return this},json(v){this.body=v;return this},redirect(n,u){this.code=n;this.url=u;return this},end(){return this}});
const json=(body,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
test('Google Tasks setup is opt-in; start is online, least scope, PKCE and account-bound',()=>{
 assert.equal(tasksConfig({...env,GOOGLE_TASKS_ENABLED:'false'}),null);
 assert.equal(tasksConfig({...env,SESSION_SECRET:''}),null);
 const p=beginTasks(c,s),q=new URL(p.url).searchParams;
 assert.equal(q.get('scope'),'openid email '+scope);assert.equal(q.get('redirect_uri'),c.origin+'/api/google-tasks-auth');assert.equal(q.get('access_type'),'online');assert.equal(q.get('include_granted_scopes'),'false');assert.equal(q.get('code_challenge_method'),'S256');assert.ok(q.get('nonce'));assert.ok(q.get('state'));
});
test('Tasks OAuth rejects callback without signed same-session state; seals only temporary access',async()=>{
 let count=0;const h=makeTasksAuth(env,async()=>{count++;return {access:'fixture-access',expires:3600}});
 let r=response();await h({method:'GET',query:{start:'1'},headers:{}},r);assert.equal(r.code,401);
 r=response();await h({method:'GET',query:{start:'1'},headers:{cookie:sessionCookie}},r);assert.equal(r.code,302);const proof=cookiePair(r.headers['Set-Cookie']),state=new URL(r.url).searchParams.get('state');
 for(const [st,cookie] of [['bad',sessionCookie],[state,'__Host-acc-session='+sessionRaw('different')],[state,'__Host-acc-session='+sessionRaw('demo',Date.now()+1000)],[state,'']]){
  const denied=response();await h({method:'GET',query:{state:st,code:'private-code'},headers:{cookie:cookie+'; '+proof}},denied);assert.match(denied.url,/googleTasks=failed/);assert.equal(denied.headers['Set-Cookie'].length,1);
 }
 assert.equal(count,0);r=response();await h({method:'GET',query:{state,code:'private-code'},headers:{cookie:sessionCookie+'; '+proof}},r);
 assert.equal(count,1);assert.equal(r.url,c.origin+'/#connections');assert.equal(r.headers['Set-Cookie'].length,2);assert.ok(r.headers['Set-Cookie'][1].includes('HttpOnly; Secure; SameSite=Lax'));assert.ok(!r.headers['Set-Cookie'][1].includes('fixture-access'));assert.ok(!r.url.includes('private-code'));
});
test('Tasks exchange verifies Google signed identity and rejects extra scopes or other account',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048}),jwk={...publicKey.export({format:'jwk'}),kid:'fixture'};
 const p={sub:'demo',nonce:'nonce',verifier:'verifier'};
 const jwt=sub=>{const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url'),data=encode({alg:'RS256',kid:'fixture'})+'.'+encode({iss:'https://accounts.google.com',aud:c.id,exp:Math.floor(Date.now()/1000)+600,nonce:p.nonce,sub,email_verified:true});return data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url')};
 const mock=(permissions,sub='demo')=>async(url,options)=>{if(String(url).endsWith('/token')){assert.equal(options.redirect,'error');assert.equal(options.body.get('redirect_uri'),c.origin+'/api/google-tasks-auth');return json({scope:permissions,id_token:jwt(sub),access_token:'fixture',expires_in:3600,refresh_token:'discarded'})}assert.equal(String(url),'https://www.googleapis.com/oauth2/v3/certs');return json({keys:[jwk]})};
 const good=scope+' openid https://www.googleapis.com/auth/userinfo.email';
 assert.deepEqual(await exchangeTasks(c,'code',p,mock(good)),{access:'fixture',expires:3600});
 await assert.rejects(exchangeTasks(c,'code',p,mock('openid email')));
 await assert.rejects(exchangeTasks(c,'code',p,mock(good+' https://www.googleapis.com/auth/tasks')));
 await assert.rejects(exchangeTasks(c,'code',p,mock(good,'other')));
});
test('list pages use fixed host, bearer GET, narrow field mask and no provider writes',async()=>{
 let calls=0;const out=await listTaskLists('fixture',async(url,options)=>{calls++;assert.equal(url.origin,'https://tasks.googleapis.com');assert.equal(url.pathname,'/tasks/v1/users/@me/lists');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer fixture');assert.match(url.searchParams.get('fields'),/id,title/);assert.equal(url.searchParams.get('maxResults'),'100');if(calls===1)return json({items:[{id:'abc',title:'Math'},{id:'..',title:'no'}],nextPageToken:'page2'});assert.equal(url.searchParams.get('pageToken'),'page2');return json({items:[{id:'abc',title:'Duplicate'},{id:'def',title:'English'}]})});
 assert.deepEqual(out,{groups:[{id:'abc',title:'Math'},{id:'def',title:'English'}],truncated:false});
 await assert.rejects(listTaskLists('fixture',async()=>json({items:[],nextPageToken:'stuck'})));
});
const task=(id,extras={})=>({id,title:'Task '+id,status:'needsAction',due:'2027-01-02T00:00:00.000Z',...extras});
function fakeTasks(tasks,group='l1'){return async(url,options)=>{assert.equal(url.origin,'https://tasks.googleapis.com');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');if(url.pathname.includes('/users/@me/lists/'))return json({id:group,title:'Math'});assert.match(url.pathname,/\/lists\/[^/]+\/tasks$/);assert.equal(url.searchParams.get('showCompleted'),'false');assert.equal(url.searchParams.get('showAssigned'),'false');assert.equal(url.searchParams.get('showDeleted'),'false');assert.equal(url.searchParams.get('showHidden'),'false');return json({items:tasks})}}
test('date-only tasks prefer deadline date, avoid timezone shift, skip malformed/completed/undated and duplicate rows; no private notes',async()=>{
 const rows=[task('a',{title:'<test>',notes:'private',deadline:{date:{year:2027,month:1,day:6}}}),task('b',{due:'2027-01-02T23:59:59-08:00'}),task('c',{due:null}),task('d',{status:'completed'}),task('e',{hidden:true}),task('f',{deleted:true}),task('g',{deadline:{date:{year:2027,month:2,day:31}}}),task('a')];
 const result=await previewTasks('fixture','owner','l1',fakeTasks(rows));
 assert.equal(result.skipped,5);assert.equal(result.duplicates,1);assert.equal(result.items.length,2);
 assert.equal(result.items[0].task.due,'2027-01-06');assert.equal(result.items[1].task.due,'2027-01-02');assert.equal(result.items[0].basis,'Deadline');assert.match(result.items[1].basis,/Scheduled/);
 assert.ok(result.items.every(x=>!x.task.dueTime&&!x.task.dueInstant));assert.ok(!JSON.stringify(result).includes('private'));assert.equal(validateExternalItems(result.items,'Google Tasks').length,2);
 const second=await previewTasks('fixture','owner','l1',fakeTasks([task('a',{due:'2027-01-08T00:00:00Z',title:'Changed'})]));
 assert.equal(second.items[0].task.id,result.items[0].task.id);
 const other=await previewTasks('fixture','other','l1',fakeTasks([task('a')]));assert.notEqual(other.items[0].task.id,result.items[0].task.id);
 const old={...result.items[0].task,title:'Mine',due:'2027-01-07',course:'Custom',done:true,minutes:95,priority:3};
 const m=mergeCalendarImports([old],[second.items[0].task]);assert.equal(m.updated,1);assert.equal(m.tasks[0].title,'Mine');assert.equal(m.tasks[0].due,'2027-01-07');assert.equal(m.tasks[0].done,true);assert.equal(m.tasks[0].course,'Custom');assert.equal(m.tasks[0].minutes,95);
 await assert.rejects(previewTasks('fixture','owner','..',async()=>assert.fail('must not fetch')));
});
test('API status is no provider read, POST requires same origin + signed account, and auth/logout clear temporary credential',async()=>{
 let calls=0;const h=makeGoogleTasks(env,async(...args)=>{calls++;return fakeTasks([task('a')])(...args)});
 const run=async(method,headers,body)=>{const r=response();await h({method,headers,body},r);return r};
 assert.deepEqual((await run('GET',authHeaders)).body,{configured:true,connected:true});assert.equal(calls,0);
 assert.equal((await run('POST',{...authHeaders,origin:'https://evil.test'},{action:'preview',groupId:'l1'})).code,403);
 assert.equal((await run('POST',{...authHeaders,cookie:credential},{action:'groups'})).code,401);
 assert.equal((await run('POST',{...authHeaders,cookie:'__Host-acc-session='+sessionRaw('other')+'; '+credential},{action:'groups'})).code,401);
 assert.equal((await run('POST',authHeaders,{action:'write',groupId:'l1'})).code,400);assert.equal(calls,0);
 const ok=await run('POST',authHeaders,{action:'preview',groupId:'l1'});assert.equal(ok.code,200);assert.equal(ok.body.items.length,1);assert.equal(ok.headers['Cache-Control'],'no-store');assert.equal(calls,2);
 const disconnected=await run('POST',authHeaders,{action:'disconnect'});assert.equal(disconnected.body.connected,false);assert.ok(disconnected.headers['Set-Cookie'].every(v=>v.includes('Max-Age=0')));
 const logout=response();makeAuthSession(env)({method:'POST',headers:authHeaders},logout);assert.ok(logout.headers['Set-Cookie'].some(v=>v.startsWith('__Host-acc-google-tasks-token=')&&v.includes('Max-Age=0')));
 const offline=makeGoogleTasks(env,async()=>json({private:'raw'},401));const fail=response();await offline({method:'POST',headers:authHeaders,body:{action:'groups'}},fail);assert.equal(fail.code,401);assert.ok(!JSON.stringify(fail.body).includes('private'));assert.ok(fail.headers['Set-Cookie'].includes('Max-Age=0'));
});
