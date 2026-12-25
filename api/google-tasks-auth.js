import {noCache,setCookie} from '../server/google-auth.js';
import {sessionBinding,verifyProof,accessCookie} from '../server/external-read.js';
import {tasksConfig,beginTasks,exchangeTasks,proofName,accessName} from '../server/google-tasks.js';
export function makeTasksAuth(env=process.env,exchange=exchangeTasks){
 return async function handler(req,res){
  noCache(res);res.setHeader('Referrer-Policy','no-referrer');
  if(req.method!=='GET')return res.status(405).end();
  const c=tasksConfig(env);if(!c)return res.status(503).json({error:'Google Tasks setup required'});
  const s=sessionBinding(req,c);
  if(req.query?.start==='1'){if(!s)return res.status(401).json({error:'Sign in first'});const p=beginTasks(c,s);res.setHeader('Set-Cookie',setCookie(proofName,p.value,600));return res.redirect(302,p.url)}
  const headers=[setCookie(proofName,'',0)];
  try{const p=verifyProof(req,c,s,proofName);if(!p||typeof req.query?.code!=='string'||req.query.code.length>3000)throw Error();const a=await exchange(c,req.query.code,p);headers.push(accessCookie(c,s,a.access,accessName,a.expires));res.setHeader('Set-Cookie',headers);return res.redirect(302,c.origin+'/#connections')}
  catch{res.setHeader('Set-Cookie',headers);return res.redirect(302,c.origin+'/?googleTasks=failed#connections')}
 };
}
export default makeTasksAuth();
