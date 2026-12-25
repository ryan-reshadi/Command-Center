import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {seal,unseal,cookie,verifyGoogleJWT} from './google-auth.js';
export const scope='https://www.googleapis.com/auth/calendar.app.created';
const keyFor=(c,purpose)=>createHash('sha256').update(c.signingKey+'|'+purpose).digest();
export function encrypt(data,c,purpose){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',keyFor(c,purpose),iv);cipher.setAAD(Buffer.from(purpose));const body=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);return [iv,body,cipher.getAuthTag()].map(x=>x.toString('base64url')).join('.')}
export function decrypt(value,c,purpose,now=Date.now()){try{const [iv,body,tag,extra]=value.split('.');if(extra!==undefined)return null;const d=createDecipheriv('aes-256-gcm',keyFor(c,purpose),Buffer.from(iv,'base64url'));d.setAAD(Buffer.from(purpose));d.setAuthTag(Buffer.from(tag,'base64url'));const payload=JSON.parse(Buffer.concat([d.update(Buffer.from(body,'base64url')),d.final()]));return Number.isFinite(payload.exp)&&payload.exp>now?payload:null}catch{return null}}
export function identity(req,c){const s=unseal(cookie(req,'__Host-acc-session'),c.signingKey);return s&&typeof s.sub==='string'?s:null}
export function calendarProof(c,sub){const random=()=>randomBytes(32).toString('base64url');const state=random(),nonce=random(),verifier=random(),challenge=createHash('sha256').update(verifier).digest('base64url');const value=seal({sub,state,nonce,verifier,exp:Date.now()+600000},c.signingKey);const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');url.search=new URLSearchParams({client_id:c.id,redirect_uri:c.origin+'/api/calendar-callback',response_type:'code',scope:'openid email profile '+scope,state,nonce,code_challenge:challenge,code_challenge_method:'S256',access_type:'online',include_granted_scopes:'true',prompt:'consent'});return {url:String(url),value}}
export async function exchangeCalendar(c,code,proof,fetcher=fetch){
 const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,client_id:c.id,client_secret:c.secret,redirect_uri:c.origin+'/api/calendar-callback',grant_type:'authorization_code',code_verifier:proof.verifier}),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('Calendar authorization failed');const data=await r.json();if(typeof data.id_token!=='string'||typeof data.access_token!=='string'||data.access_token.length>2048||!String(data.scope||'').split(' ').includes(scope))throw Error('Calendar permission missing');const account=await verifyGoogleJWT(data.id_token,c,proof.nonce,fetcher);if(account.sub!==proof.sub)throw Error('Different Google account');const seconds=Math.max(0,Math.min(3600,Number(data.expires_in)||0)-60);if(seconds<60)throw Error('Access lifetime too short');return {sub:account.sub,access:data.access_token,exp:Date.now()+seconds*1000}
}
export function calendarAccess(req,c,sub){const a=decrypt(cookie(req,'__Host-acc-calendar-token'),c,'calendar-token');return a&&a.sub===sub&&typeof a.access==='string'?a:null}
export function calendarBinding(req,c,sub){const p=decrypt(cookie(req,'__Host-acc-calendar-target'),c,'calendar-target');return p&&p.sub===sub&&typeof p.id==='string'?p:null}
const validDay=s=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return !Number.isNaN(+d)&&d.toISOString().slice(0,10)===s};
const validTime=s=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const minute=s=>Number(s.slice(0,2))*60+Number(s.slice(3));
export function validatePlan(body,now=Date.now()){
 if(!body||body.confirmed!==true||!Array.isArray(body.blocks)||body.blocks.length<1||body.blocks.length>49||typeof body.zone!=='string'||body.zone.length>80)throw Error('Invalid confirmed plan');
 try{new Intl.DateTimeFormat('en',{timeZone:body.zone})}catch{throw Error('Invalid time zone')}
 const ids=new Set(),result=[];
 for(const b of body.blocks){if(!b||typeof b.id!=='string'||b.id.length<1||b.id.length>512||typeof b.title!=='string'||!b.title.trim()||b.title.length>120||typeof b.date!=='string'||!validDay(b.date)||typeof b.start!=='string'||!validTime(b.start)||typeof b.end!=='string'||!validTime(b.end)||minute(b.end)<=minute(b.start)||minute(b.end)-minute(b.start)>420)throw Error('Invalid study block');
 const days=(Date.parse(b.date+'T00:00:00Z')-now)/86400000;if(days< -2||days>14)throw Error('Study block date outside current planning horizon');
 const id=createHash('sha256').update(JSON.stringify([b.id,b.date,b.start,b.end,body.zone])).digest('hex');if(ids.has(id))throw Error('Duplicate study block');ids.add(id);
 result.push({id,summary:b.title.trim(),description:'Study block planned by Academic Command Center',start:{dateTime:b.date+'T'+b.start+':00',timeZone:body.zone},end:{dateTime:b.date+'T'+b.end+':00',timeZone:body.zone}})}
 return result;
}
async function request(access,path,body,fetcher=fetch){return fetcher('https://www.googleapis.com/calendar/v3/'+path,{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)})}
export async function createCalendar(access,zone,fetcher=fetch){const r=await request(access,'calendars',{summary:'Academic Command Center · Study Plan',description:'Dedicated calendar for confirmed study blocks',timeZone:zone},fetcher);if(!r.ok)throw Error('Calendar creation failed');const data=await r.json();if(typeof data.id!=='string'||!data.id||data.id.length>512)throw Error('Calendar ID missing');return data.id}
export async function insertEvents(access,id,events,fetcher=fetch){
 const result={inserted:0,existing:0,failed:0,unattempted:0};const deadline=Date.now()+30000;
 for(let i=0;i<events.length;i++){if(Date.now()>=deadline){result.unattempted=events.length-i;break}try{const r=await request(access,'calendars/'+encodeURIComponent(id)+'/events?sendUpdates=none',events[i],fetcher);if(r.ok)result.inserted++;else if(r.status===409)result.existing++;else{result.failed++;result.unattempted=events.length-i-1;break}}catch{result.failed++;result.unattempted=events.length-i-1;break}}
 return result
}
