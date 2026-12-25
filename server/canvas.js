import {config} from './google-auth.js';
import {proof,readJSON,ReadError,cleanText,cleanCategory,stableTask} from './external-read.js';
import {civilParts,validDay,validInstant} from '../public/deadlines.js';
export const scopes=['url:GET|/api/v1/courses','url:GET|/api/v1/courses/:course_id/assignments'];
export const proofName='acc-canvas-proof',accessName='acc-canvas-token';
const rawId=value=>typeof value==='string'?value:Number.isSafeInteger(value)?String(value):'';
export const numericId=value=>typeof value==='string'&&/^[1-9][0-9]{0,29}$/.test(value);
function canvasOrigin(raw){
 try{const u=new URL(raw);return u.protocol==='https:'&&u.origin===raw&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.instructure\.com$/.test(u.hostname)&&!u.port?u.origin:null}catch{return null}
}
export function canvasConfig(env=process.env){
 const c=config(env),tenant=canvasOrigin(env.CANVAS_ORIGIN);
 if(!c||env.CANVAS_ENABLED!=='true'||env.CANVAS_SCOPES_ENFORCED!=='true'||!tenant||!env.CANVAS_CLIENT_ID||!env.CANVAS_CLIENT_SECRET)return null;
 return {...c,tenant,clientId:env.CANVAS_CLIENT_ID,clientSecret:env.CANVAS_CLIENT_SECRET};
}
export function beginCanvas(c,session){
 const p=proof(c,session,{tenant:c.tenant});const url=new URL(c.tenant+'/login/oauth2/auth');
 url.search=new URLSearchParams({client_id:c.clientId,response_type:'code',redirect_uri:c.origin+'/api/canvas-auth',scope:scopes.join(' '),state:p.state,purpose:'Academic Command Center read-only assignment import'});
 return {url:String(url),value:p.value};
}
export async function exchangeCanvas(c,code,p,fetcher=fetch){
 if(p.tenant!==c.tenant)throw Error('Canvas configuration changed');
 const r=await fetcher(c.tenant+'/login/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json+canvas-string-ids'},body:new URLSearchParams({grant_type:'authorization_code',client_id:c.clientId,client_secret:c.clientSecret,redirect_uri:c.origin+'/api/canvas-auth',code}),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Canvas authorization failed');
 const data=await r.json(),userId=rawId(data.user?.id);
 if(!numericId(userId)||String(data.token_type).toLowerCase()!=='bearer')throw Error('Invalid Canvas identity');
 if(data.scope!==undefined){const granted=String(data.scope).split(/\s+/).filter(Boolean);if(scopes.some(s=>!granted.includes(s))||granted.some(s=>!scopes.includes(s)))throw Error('Unexpected Canvas scope')}
 return {access:data.access_token,expires:data.expires_in,userId};
}
function nextLink(header,url,initialParams){
 if(!header)return null;
 if(typeof header!=='string'||header.length>16000)throw new ReadError();
 // Canvas emits RFC-style absolute Link URLs. Only the next link is followed.
 const relevant=[...header.matchAll(/<([^<>]+)>\s*;\s*rel=(?:"([^"]+)"|([^,;\s]+))/gi)].filter(m=>(m[2]||m[3]).split(/\s+/).includes('next'));
 if(!relevant.length){if(/rel\s*=\s*"?next\b/i.test(header))throw new ReadError();return null}
 if(relevant.length!==1)throw new ReadError();
 let next;try{next=new URL(relevant[0][1])}catch{throw new ReadError()}
 if(next.origin!==url.origin||next.username||next.password||next.hash||![url.pathname,url.pathname+'.json',url.pathname.replace(/\.json$/,'')].includes(next.pathname)||next.searchParams.has('access_token'))throw new ReadError();
 for(const [k,v] of Object.entries(initialParams))if(k!=='per_page'&&(next.searchParams.getAll(k).length!==1||next.searchParams.get(k)!==v))throw new ReadError();
 return next;
}
async function pages(c,path,params,access,fetcher,deadline){
 const start=new URL(c.tenant+path),initial={...params,per_page:'100'};start.search=new URLSearchParams(initial);
 let url=start,truncated=false;const rows=[],seen=new Set();
 for(let page=0;page<5;page++){
  if(seen.has(String(url)))throw new ReadError();seen.add(String(url));
  const {body,headers}=await readJSON(url,access,fetcher,deadline,'application/json+canvas-string-ids');
  if(!Array.isArray(body))throw new ReadError();
  const remaining=500-rows.length;if(body.length>remaining)truncated=true;rows.push(...body.slice(0,remaining));
  const next=nextLink(headers?.get?.('link'),url,initial);if(!next)return {rows,truncated};
  if(rows.length>=500||page===4){truncated=true;break}url=next;
 }
 return {rows,truncated};
}
async function activeCourses(c,access,fetcher,deadline){
 const {rows,truncated}=await pages(c,'/api/v1/courses',{enrollment_type:'student',enrollment_state:'active','state[]':'available'},access,fetcher,deadline);
 const groups=[],seen=new Set();
 for(const row of rows){const id=rawId(row?.id),title=cleanText(row?.name,120);if(!numericId(id)||!title||seen.has(id)||row.workflow_state==='unpublished'||row.workflow_state==='completed'||row.access_restricted_by_date===true)continue;seen.add(id);groups.push({id,title})}
 return {groups,truncated};
}
export const listCanvasCourses=(c,access,fetcher=fetch)=>activeCourses(c,access,fetcher,Date.now()+20000);
function sourceDeadline(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!validDay(value.slice(0,10)))return null;
 const ms=Date.parse(value);if(!Number.isFinite(ms))return null;const dueInstant=new Date(ms).toISOString();if(!validInstant(dueInstant))return null;
 const d=civilParts(ms,'UTC');return {...d,dueInstant,dueZone:'UTC',sourceDueTime:d.dueTime,sourceDueInstant:dueInstant,sourceDueZone:'UTC'};
}
export async function previewCanvas(c,access,owner,canvasUserId,courseId,fetcher=fetch){
 if(!numericId(courseId)||!numericId(canvasUserId))throw new ReadError(400);
 const deadline=Date.now()+20000,{groups}=await activeCourses(c,access,fetcher,deadline),course=groups.find(x=>x.id===courseId);
 if(!course)throw new ReadError(403);
 const {rows,truncated}=await pages(c,'/api/v1/courses/'+courseId+'/assignments',{override_assignment_dates:'true',bucket:'unsubmitted'},access,fetcher,deadline);
 const category=cleanCategory(course.title,'Canvas'),items=[],seen=new Set();let skipped=0,duplicates=0;
 for(const row of rows){const id=rawId(row?.id),title=cleanText(row?.name,120),due=sourceDeadline(row?.due_at);
  if(!numericId(id)||!title||!due||row.published===false||row.workflow_state==='deleted'||row.workflow_state==='unpublished'){skipped++;continue}
  if(seen.has(id)){duplicates++;continue}seen.add(id);
  items.push({task:stableTask('Canvas',[owner,c.tenant,canvasUserId],courseId,id,title,category,due.due,due),basis:'Canvas current student deadline'});
 }
 return {items,skipped,duplicates,truncated};
}
