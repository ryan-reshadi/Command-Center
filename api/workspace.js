import {config,noCache} from '../server/google-auth.js';
import {identity} from '../server/calendar.js';
import {accountKey,dbConfig,createStore,validateWorkspace,validVersion} from '../server/workspace.js';
export function makeHandler(env=process.env,storeFactory=createStore){return async function handler(req,res){
 noCache(res);const c=config(env),session=c&&identity(req,c);if(!session)return res.status(401).json({error:'Sign in first'});const owner=accountKey(session.sub);
 if(req.headers['x-workspace-account']!==owner)return res.status(403).json({error:'Account changed; reload'});if(!['GET','PUT'].includes(req.method))return res.status(405).end();
 if(req.method==='PUT'&&(req.headers.origin!==c.origin||!String(req.headers['content-type']||'').startsWith('application/json')))return res.status(403).end();
 const db=dbConfig(env);if(!db)return res.status(503).json({configured:false,error:'Cloud workspace not configured'});
 try{
 const store=storeFactory(db);
 if(req.method==='GET')return res.status(200).json({configured:true,...await store.get(owner)});
 const body=req.body;if(!body||!validVersion(body.revision))return res.status(400).json({error:'Invalid revision'});
 let data;try{data=validateWorkspace(body.data)}catch{return res.status(400).json({error:'Invalid workspace'})}
 const result=await store.put(owner,body.revision,data);if(result.conflict)return res.status(409).json({error:'Workspace changed on another device'});return res.status(200).json(result)
 }catch{return res.status(503).json({configured:true,error:'Cloud workspace unavailable; keep your local changes'})}
}}
export default makeHandler();
