import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {cookie,unseal,seal,setCookie} from './google-auth.js';
import {encrypt,decrypt} from './calendar.js';
export const token=()=>randomBytes(32).toString('base64url');
export const sha=value=>createHash('sha256').update(value).digest('hex');
export function sessionBinding(req,c){
 const raw=cookie(req,'__Host-acc-session'),s=unseal(raw,c.signingKey);
 return s&&typeof s.sub==='string'&&s.sub?{sub:s.sub,binding:sha(raw)}:null;
}
const same=(a,b)=>{if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)};
export function proof(c,session,extra={}){
 const state=token();return {state,value:seal({...extra,...session,state,exp:Date.now()+600000},c.signingKey)};
}
export function verifyProof(req,c,session,name){
 const p=unseal(cookie(req,'__Host-'+name),c.signingKey);
 return p&&session&&same(p.binding,session.binding)&&p.sub===session.sub&&same(p.state,req.query?.state)?p:null;
}
export function accessCookie(c,session,access,name,expires,extra={}){
 const seconds=Math.min(3600,Math.floor(Number(expires)))-60;
 if(typeof access!=='string'||!access||access.length>1800||/[^\x21-\x7e]/.test(access)||!Number.isFinite(seconds)||seconds<60)throw Error('Invalid authorization');
 const value=encrypt({...extra,...session,access,exp:Date.now()+seconds*1000},c,name);
 if(value.length>3800)throw Error('Authorization too large');
 return setCookie(name,value,seconds);
}
export function accessFrom(req,c,session,name){
 if(!session)return null;const value=decrypt(cookie(req,'__Host-'+name),c,name);
 return value&&value.sub===session.sub&&same(value.binding,session.binding)&&typeof value.access==='string'?value:null;
}
export class ReadError extends Error{constructor(status=502){super(status===401?'Connection expired. Reconnect first.':status===403?'Provider denied read access. Check the authorized permissions.':status===429?'Provider rate limit. Try later.':'Could not read provider data. No assignments were imported.');this.status=status}}
export async function readJSON(url,access,fetcher=fetch,deadline=Date.now()+20000,accept='application/json'){
 let response;try{const left=deadline-Date.now();if(left<=0)throw Error();response=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+access,Accept:accept},redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(8000,left)))});}catch{throw new ReadError()}
 if(!response.ok)throw new ReadError([401,403,429].includes(response.status)?response.status:502);
 try{return {body:await response.json(),headers:response.headers}}catch{throw new ReadError()}
}
export const cleanText=(v,max)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):'';
export const cleanCategory=(value,fallback)=>{const name=cleanText(value,50);return name&&!['__proto__','constructor','prototype'].includes(name)?name:fallback};
export function stableTask(source,owner,group,id,title,course,due,extra={}){
 const hash=sha(JSON.stringify([source,owner,group,id]));
 return {id:'direct:'+source.toLowerCase().replace(/ /g,'-')+':'+hash,title,course,due,minutes:30,priority:2,done:false,source,sourceUid:hash,sourceTitle:title,sourceDue:due,...extra};
}
export function sameOriginJson(req,c){
 return req.headers?.origin===c.origin&&/^application\/json(?:\s*;|$)/i.test(String(req.headers?.['content-type']||''));
}
