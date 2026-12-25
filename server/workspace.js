import {normalizeTime,validInstant,validZone} from '../public/deadlines.js';
import {validatePlannerSettings} from '../public/planner-settings.js';
import {createHash} from 'node:crypto';
export const accountKey=sub=>createHash('sha256').update('google-account-v1:'+sub).digest('hex');
export function dbConfig(env=process.env){
 const storeId=env.BLOB_STORE_ID;if(typeof storeId==='string'&&/^(store_)?[A-Za-z0-9]+$/.test(storeId))return {storeId};const token=env.BLOB_READ_WRITE_TOKEN;return typeof token==='string'&&token.length>20?{token}:null;
}
const str=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
const safeKey=k=>!['__proto__','constructor','prototype'].includes(k);
const day=s=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s};
export function validateWorkspace(input){
 if(!plain(input)||!Array.isArray(input.tasks)||input.tasks.length>500||!plain(input.profiles)||!Number.isInteger(input.capacity)||input.capacity<0||input.capacity>420)throw Error('Invalid workspace');
 const ids=new Set();const tasks=input.tasks.map(t=>{if(!plain(t)||!str(t.id,512)||ids.has(t.id)||!str(t.title,120)||!str(t.course,50)||!safeKey(t.course)||!day(t.due)||!Number.isInteger(t.minutes)||t.minutes<5||t.minutes>480||![1,2,3].includes(t.priority)||typeof t.done!=='boolean')throw Error('Invalid task');ids.add(t.id);const o={id:t.id,title:t.title,course:t.course,due:t.due,minutes:t.minutes,priority:t.priority,done:t.done};if(str(t.source,80))o.source=t.source;if(str(t.sourceUid,512))o.sourceUid=t.sourceUid;if(day(t.sourceDue))o.sourceDue=t.sourceDue;if(str(t.sourceTitle,120))o.sourceTitle=t.sourceTitle;for(const prefix of ["","source"]){const k=prefix?prefix+"DueTime":"dueTime",i=prefix?prefix+"DueInstant":"dueInstant",z=prefix?prefix+"DueZone":"dueZone";if(t[k]!==undefined){const n=normalizeTime(t[k]);if(!n)throw Error("Invalid deadline time");o[k]=n}if(t[i]!==undefined){if(!validInstant(t[i])||!o[k]||!validZone(t[z]))throw Error("Invalid deadline instant");o[i]=t[i];o[z]=t[z]}else if(t[z]!==undefined)throw Error("Deadline timezone requires instant")}return o});
 const entries=Object.entries(input.profiles);if(entries.length>200)throw Error('Too many profiles');const profiles=Object.create(null);for(const [k,v] of entries){if(!str(k,50)||!safeKey(k)||!plain(v)||!Number.isFinite(v.factor)||v.factor<.5||v.factor>2.5||!Number.isInteger(v.count)||v.count<0||v.count>100000)throw Error('Invalid profile');profiles[k]={factor:v.factor,count:v.count}}
 const clean={tasks,profiles,capacity:input.capacity};if(input.planner!==undefined)clean.planner=validatePlannerSettings(input.planner);if(Buffer.byteLength(JSON.stringify(clean))>300000)throw Error('Workspace too large');return clean;
}
export function validVersion(v){return Number.isSafeInteger(v)&&v>=0&&v<2147483647}
import * as blobSDK from '@vercel/blob';
import {getVercelOidcToken} from '@vercel/oidc';
export function createStore(c,sdk=blobSDK,oidcProvider=getVercelOidcToken){
 const path=owner=>{if(!/^[a-f0-9]{64}$/.test(owner))throw Error('Invalid owner');return 'workspace/v1/'+owner+'.json'};
 // Explicit OIDC prevents SDK fallback to a retained legacy token when the store ID is configured.
 const options=async()=>{let auth=c;if(c.storeId){const oidcToken=await oidcProvider();if(typeof oidcToken!=='string'||!oidcToken.trim())throw Error('OIDC credential unavailable');auth={storeId:c.storeId,oidcToken}}return {...auth,access:'private',abortSignal:AbortSignal.timeout(10000)}};
 async function read(owner){
 const res=await sdk.get(path(owner),{...await options(),useCache:false});if(res===null)return {revision:0,data:null,etag:null};
 if(res.statusCode!==200||!res.stream||!res.blob?.etag||res.blob.size>320000)throw Error('Invalid stored workspace');
 const raw=await new Response(res.stream).text();if(Buffer.byteLength(raw)>320000)throw Error('Stored workspace too large');
 const {revision,data}=JSON.parse(raw);if(!validVersion(revision)||revision===0)throw Error('Invalid workspace revision');return {revision,data:validateWorkspace(data),etag:res.blob.etag};
 }
 async function get(owner){const {revision,data}=await read(owner);return {revision,data}}
 async function put(owner,revision,data){
 const existing=await read(owner);if(existing.revision!==revision)return {conflict:true};
 const next=revision+1;const opts={...await options(),contentType:'application/json',addRandomSuffix:false,allowOverwrite:revision!==0,cacheControlMaxAge:60};
 if(revision!==0){if(!existing.etag)throw Error('Missing ETag');opts.ifMatch=existing.etag;}
 try{await sdk.put(path(owner),JSON.stringify({revision:next,data}),opts);return {revision:next}}
 catch(e){if(e instanceof blobSDK.BlobPreconditionFailedError||e?.name==='BlobPreconditionFailedError')return {conflict:true};
 if(revision===0){const current=await read(owner);if(current.revision!==0)return {conflict:true}}throw e}
 }
 return {get,put}
}