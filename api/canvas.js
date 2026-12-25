import {noCache,setCookie} from '../server/google-auth.js';
import {sessionBinding,accessFrom,sameOriginJson,ReadError} from '../server/external-read.js';
import {canvasConfig,listCanvasCourses,previewCanvas,numericId,accessName,proofName} from '../server/canvas.js';
export function makeCanvas(env=process.env,fetcher=fetch){return async function handler(req,res){
 noCache(res);const c=canvasConfig(env),s=c&&sessionBinding(req,c),raw=s&&accessFrom(req,c,s,accessName),a=raw&&raw.tenant===c.tenant&&numericId(raw.canvasUserId)?raw:null;
 if(req.method==='GET')return res.status(200).json({configured:!!c,connected:!!a});
 if(req.method!=='POST')return res.status(405).end();
 if(!c||!sameOriginJson(req,c))return res.status(403).json({error:'Canvas unavailable or invalid origin'});
 if(!s)return res.status(401).json({error:'Sign in first'});const body=req.body;
 if(body?.action==='disconnect'){res.setHeader('Set-Cookie',[setCookie(accessName,'',0),setCookie(proofName,'',0)]);return res.status(200).json({configured:true,connected:false})}
 if(!a)return res.status(401).json({error:'Reconnect Canvas first'});
 try{
  if(body?.action==='groups')return res.status(200).json(await listCanvasCourses(c,a.access,fetcher));
  if(body?.action==='preview'&&numericId(body.groupId))return res.status(200).json(await previewCanvas(c,a.access,s.sub,a.canvasUserId,body.groupId,fetcher));
  return res.status(400).json({error:'Select an active course'});
 }catch(e){const status=e instanceof ReadError?e.status:502;if(status===401)res.setHeader('Set-Cookie',setCookie(accessName,'',0));return res.status(status).json({error:e instanceof ReadError?e.message:'Could not read Canvas. No changes imported.'})}
}}
export default makeCanvas();
