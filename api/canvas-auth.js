import {noCache,setCookie} from '../server/google-auth.js';
import {sessionBinding,verifyProof,accessCookie} from '../server/external-read.js';
import {canvasConfig,beginCanvas,exchangeCanvas,proofName,accessName,numericId} from '../server/canvas.js';
export function makeCanvasAuth(env=process.env,exchange=exchangeCanvas){return async function handler(req,res){
 noCache(res);res.setHeader('Referrer-Policy','no-referrer');
 if(req.method!=='GET')return res.status(405).end();const c=canvasConfig(env);if(!c)return res.status(503).json({error:'Institution-approved Canvas configuration required'});
 const s=sessionBinding(req,c);
 if(req.query?.start==='1'){if(!s)return res.status(401).json({error:'Sign in first'});const p=beginCanvas(c,s);res.setHeader('Set-Cookie',setCookie(proofName,p.value,600));return res.redirect(302,p.url)}
 const headers=[setCookie(proofName,'',0)];
 try{const p=verifyProof(req,c,s,proofName);if(!p||p.tenant!==c.tenant||typeof req.query?.code!=='string'||req.query.code.length>3000)throw Error();
  const a=await exchange(c,req.query.code,p);if(!numericId(a.userId))throw Error();headers.push(accessCookie(c,s,a.access,accessName,a.expires,{tenant:c.tenant,canvasUserId:a.userId}));res.setHeader('Set-Cookie',headers);return res.redirect(302,c.origin+'/#connections');
 }catch{res.setHeader('Set-Cookie',headers);return res.redirect(302,c.origin+'/?canvasDirect=failed#connections')}
}}
export default makeCanvasAuth();
