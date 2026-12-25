import {createHash} from 'node:crypto';
import {config,verifyGoogleJWT} from './google-auth.js';
import {token,proof,readJSON,ReadError,cleanText,cleanCategory,stableTask} from './external-read.js';
import {validDay} from '../public/deadlines.js';
export const scope='https://www.googleapis.com/auth/tasks.readonly';
export const proofName='acc-google-tasks-proof', accessName='acc-google-tasks-token';
export const tasksConfig=(env=process.env)=>env.GOOGLE_TASKS_ENABLED==='true'?config(env):null;
const api='https://tasks.googleapis.com/tasks/v1/';
const opaque=value=>typeof value==='string'&&/^[A-Za-z0-9_=-]{1,512}$/.test(value);
export const taskListId=opaque;
export function beginTasks(c,session){
 const nonce=token(),verifier=token(),challenge=createHash('sha256').update(verifier).digest('base64url'),p=proof(c,session,{nonce,verifier});
 const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
 url.search=new URLSearchParams({client_id:c.id,redirect_uri:c.origin+'/api/google-tasks-auth',response_type:'code',scope:'openid email '+scope,state:p.state,nonce,code_challenge:challenge,code_challenge_method:'S256',access_type:'online',include_granted_scopes:'false',prompt:'consent'});
 return {url:String(url),value:p.value};
}
export async function exchangeTasks(c,code,p,fetcher=fetch){
 const response=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,client_id:c.id,client_secret:c.secret,redirect_uri:c.origin+'/api/google-tasks-auth',grant_type:'authorization_code',code_verifier:p.verifier}),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Authorization failed');
 const data=await response.json(),granted=String(data.scope||'').split(/\s+/).filter(Boolean);
 if(typeof data.id_token!=='string'||!granted.includes(scope)||granted.some(s=>![scope,'openid','email','https://www.googleapis.com/auth/userinfo.email'].includes(s)))throw Error('Read-only authorization missing or unexpected scope');
 const identity=await verifyGoogleJWT(data.id_token,c,p.nonce,fetcher);
 if(identity.sub!==p.sub)throw Error('Different Google account');
 return {access:data.access_token,expires:data.expires_in};
}
async function pages(path,params,access,fetcher,deadline,max=500){
 let pageToken='',truncated=false;const seen=new Set(),rows=[];
 for(let page=0;page<5;page++){
  const url=new URL(api+path);url.search=new URLSearchParams({...params,maxResults:'100',...(pageToken?{pageToken}:{})});
  const {body}=await readJSON(url,access,fetcher,deadline);
  if(!body||typeof body!=='object'||(body.items!==undefined&&!Array.isArray(body.items)))throw new ReadError();
  const items=body.items||[],remaining=Math.max(0,max-rows.length);if(items.length>remaining)truncated=true;rows.push(...items.slice(0,remaining));
  const next=body.nextPageToken;
  if(next==null||next==='')return {rows,truncated};
  if(typeof next!=='string'||next.length>4096||seen.has(next))throw new ReadError();
  if(rows.length>=max||page===4){truncated=true;break}seen.add(next);pageToken=next;
 }
 return {rows,truncated};
}
export async function listTaskLists(access,fetcher=fetch){
 const {rows,truncated}=await pages('users/@me/lists',{fields:'nextPageToken,items(id,title)'},access,fetcher,Date.now()+20000),seen=new Set();
 const groups=[];for(const row of rows){if(!opaque(row?.id)||seen.has(row.id))continue;seen.add(row.id);groups.push({id:row.id,title:cleanText(row.title,120)||'Untitled list'})}
 return {groups,truncated};
}
function taskDate(task){
 if(task?.deadline?.date!==undefined){const d=task.deadline.date;if(!d||![d.year,d.month,d.day].every(Number.isInteger))return null;const day=[String(d.year).padStart(4,'0'),String(d.month).padStart(2,'0'),String(d.day).padStart(2,'0')].join('-');return validDay(day)?{due:day,basis:'Deadline'}:null}
 const raw=task?.due;if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)||!Number.isFinite(Date.parse(raw)))return null;
 const day=raw.slice(0,10);return validDay(day)?{due:day,basis:'Scheduled date (not a separate deadline)'}:null;
}
export async function previewTasks(access,owner,listId,fetcher=fetch){
 if(!opaque(listId))throw new ReadError(400);
 const deadline=Date.now()+20000,encoded=encodeURIComponent(listId);
 const meta=new URL(api+'users/@me/lists/'+encoded);meta.searchParams.set('fields','id,title');
 const {body:list}=await readJSON(meta,access,fetcher,deadline);
 if(list?.id!==listId)throw new ReadError();
 const course=cleanCategory(list.title,'Google Tasks');
 const {rows,truncated}=await pages('lists/'+encoded+'/tasks',{fields:'nextPageToken,items(id,title,status,due,deadline(date),deleted,hidden)',showCompleted:'false',showDeleted:'false',showHidden:'false',showAssigned:'false'},access,fetcher,deadline);
 const items=[],seen=new Set();let skipped=0,duplicates=0;
 for(const row of rows){const title=cleanText(row?.title,120),date=taskDate(row);if(!opaque(row?.id)||!title||!date||row.status!=='needsAction'||row.deleted===true||row.hidden===true){skipped++;continue}if(seen.has(row.id)){duplicates++;continue}seen.add(row.id);items.push({task:stableTask('Google Tasks',owner,listId,row.id,title,course,date.due),basis:date.basis})}
 return {items,skipped,duplicates,truncated};
}
