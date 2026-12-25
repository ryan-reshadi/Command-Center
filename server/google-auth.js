import {createHmac,randomBytes,timingSafeEqual,createPublicKey,verify,createHash} from 'node:crypto';
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const token=()=>randomBytes(32).toString('base64url');
export function config(env=process.env){
 const {GOOGLE_CLIENT_ID:id,GOOGLE_CLIENT_SECRET:secret,SESSION_SECRET:signingKey,APP_ORIGIN:origin}=env;
 if(!id||!secret||!signingKey||signingKey.length<32||!origin)return null;
 try{const url=new URL(origin); if(url.protocol!=='https:'||url.origin!==origin)return null;return {id,secret,signingKey,origin};}catch{return null}
}
function mac(data,key){return createHmac('sha256',key).update(data).digest('base64url')}
export function seal(payload,key){const p=encode(payload);return p+'.'+mac(p,key)}
export function unseal(raw,key,now=Date.now()){
 try{const [data,sig,extra]=raw.split('.');if(extra!==undefined)return null;const a=Buffer.from(sig),b=Buffer.from(mac(data,key));if(a.length!==b.length||!timingSafeEqual(a,b))return null;const v=JSON.parse(Buffer.from(data,'base64url'));return Number.isFinite(v.exp)&&v.exp>now?v:null}catch{return null}
}
export function cookie(req,name){return (req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1)||''}
export function setCookie(name,value,maxAge){return '__Host-'+name+'='+value+'; Path=/; Max-Age='+maxAge+'; HttpOnly; Secure; SameSite=Lax'}
export function begin(c){const state=token(),nonce=token(),verifier=token();const challenge=createHash('sha256').update(verifier).digest('base64url');const proof=seal({state,nonce,verifier,exp:Date.now()+600000},c.signingKey);const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');url.search=new URLSearchParams({client_id:c.id,redirect_uri:c.origin+'/api/auth-callback',response_type:'code',scope:'openid email profile',state,nonce,code_challenge:challenge,code_challenge_method:'S256'});return {url:String(url),proof}}
export async function verifyGoogleJWT(jwt,c,nonce,fetcher=fetch,now=Math.floor(Date.now()/1000)){
 const parts=jwt.split('.');if(parts.length!==3)throw Error('invalid ID token');const [h,p,s]=parts;const header=JSON.parse(Buffer.from(h,'base64url')),claims=JSON.parse(Buffer.from(p,'base64url'));if(header.alg!=='RS256'||typeof header.kid!=='string')throw Error('unsupported algorithm');
 if(!['https://accounts.google.com','accounts.google.com'].includes(claims.iss)||claims.aud!==c.id||!Number.isFinite(claims.exp)||claims.exp<=now||claims.nonce!==nonce||typeof claims.sub!=='string'||!claims.sub||claims.email_verified!==true)throw Error('invalid ID token claims');
 const res=await fetcher('https://www.googleapis.com/oauth2/v3/certs',{signal:AbortSignal.timeout(10000)});if(!res.ok)throw Error('Google key unavailable');const {keys}=await res.json();const jwk=keys.find(k=>k.kid===header.kid&&k.kty==='RSA');if(!jwk||!verify('RSA-SHA256',Buffer.from(h+'.'+p),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(s,'base64url')))throw Error('signature mismatch');
 return {sub:claims.sub,name:typeof claims.name==='string'?claims.name.slice(0,100):'Student'};
}
const authErrors=new Set(['expired','state','denied','provider','client','grant','token']);
export class AuthFlowError extends Error{constructor(code){super('Google sign-in failed');this.code=authErrors.has(code)?code:'failed'}}
export async function exchange(c,code,verifier,nonce,fetcher=fetch){
 let r;try{r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,client_id:c.id,client_secret:c.secret,redirect_uri:c.origin+'/api/auth-callback',grant_type:'authorization_code',code_verifier:verifier}),signal:AbortSignal.timeout(10000)})}catch{throw new AuthFlowError('provider')}
 if(!r.ok){let error;try{error=(await r.json()).error}catch{};throw new AuthFlowError(error==='invalid_client'||error==='unauthorized_client'?'client':error==='invalid_grant'?'grant':'provider')}
 try{const {id_token}=await r.json();if(typeof id_token!=='string')throw Error();return await verifyGoogleJWT(id_token,c,nonce,fetcher)}catch{throw new AuthFlowError('token')}
}
export function noCache(res){res.setHeader('Cache-Control','no-store')}
