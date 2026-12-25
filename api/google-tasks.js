import {noCache,setCookie} from '../server/google-auth.js';
import {sessionBinding,accessFrom,sameOriginJson,ReadError} from '../server/external-read.js';
import {tasksConfig,listTaskLists,previewTasks,taskListId,proofName,accessName} from '../server/google-tasks.js';
export function makeGoogleTasks(env=process.env,fetcher=fetch){
 return async function handler(req,res){
  noCache(res);const c=tasksConfig(env),s=c&&sessionBinding(req,c),a=s&&accessFrom(req,c,s,accessName);
  if(req.method==='GET')return res.status(200).json({configured:!!c,connected:!!a});
  if(req.method!=='POST')return res.status(405).end();
  if(!c||!sameOriginJson(req,c))return res.status(403).json({error:'Google Tasks unavailable or invalid origin'});
  if(!s)return res.status(401).json({error:'Sign in first'});
  const body=req.body;
  if(body?.action==='disconnect'){res.setHeader('Set-Cookie',[setCookie(accessName,'',0),setCookie(proofName,'',0)]);return res.status(200).json({configured:true,connected:false})}
  if(!a)return res.status(401).json({error:'Reconnect Google Tasks first'});
  try{
   if(body?.action==='groups')return res.status(200).json(await listTaskLists(a.access,fetcher));
   if(body?.action==='preview'&&taskListId(body.groupId))return res.status(200).json(await previewTasks(a.access,s.sub,body.groupId,fetcher));
   return res.status(400).json({error:'Select a task list'});
  }catch(e){const status=e instanceof ReadError?e.status:502;if(status===401)res.setHeader('Set-Cookie',setCookie(accessName,'',0));return res.status(status).json({error:e instanceof ReadError?e.message:'Could not read Google Tasks. No changes imported.'})}
 };
}
export default makeGoogleTasks();
