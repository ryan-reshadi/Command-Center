import {validateWorkspace} from '../public/workspace-schema.js';
export {validateWorkspace} from '../public/workspace-schema.js';
import {createHash} from 'node:crypto';
export const accountKey=sub=>createHash('sha256').update('google-account-v1:'+sub).digest('hex');
export function dbConfig(env=process.env){
 const storeId=env.BLOB_STORE_ID;if(typeof storeId==='string'&&/^(store_)?[A-Za-z0-9]+$/.test(storeId))return {storeId};const token=env.BLOB_READ_WRITE_TOKEN;return typeof token==='string'&&token.length>20?{token}:null;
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