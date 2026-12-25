import {config,noCache,setCookie} from '../server/google-auth.js';
import {identity,calendarAccess,calendarBinding,encrypt,validatePlan,createCalendar,insertEvents} from '../server/calendar.js';
export default async function handler(req,res){noCache(res);const c=config();const s=c&&identity(req,c);const a=s&&calendarAccess(req,c,s.sub);const binding=s&&calendarBinding(req,c,s.sub);
 if(req.method==='GET')return res.status(200).json({configured:!!c,connected:!!a,hasCalendar:!!binding});
 if(req.method!=='POST')return res.status(405).end();
 if(!c||req.headers.origin!==c.origin||!String(req.headers['content-type']||'').startsWith('application/json'))return res.status(403).end();
 if(!s)return res.status(401).json({error:'Sign in first'});
 const body=req.body;
 if(body?.disconnect===true){res.setHeader('Set-Cookie',setCookie('acc-calendar-token','',0));return res.status(200).json({configured:true,connected:false,hasCalendar:!!binding})}
 if(!a)return res.status(401).json({error:'Reconnect Google Calendar first'});
 let events;try{events=validatePlan(body)}catch{return res.status(400).json({error:'Invalid schedule preview'})}
 let id=binding?.id;
 if(!id){if(body.createCalendar!==true)return res.status(400).json({error:'Explicitly confirm creation of a dedicated calendar'});try{id=await createCalendar(a.access,body.zone);res.setHeader('Set-Cookie',setCookie('acc-calendar-target',encrypt({sub:s.sub,id,exp:Date.now()+30*86400000},c,'calendar-target'),30*86400))}catch{return res.status(502).json({error:'Calendar creation did not complete. Check Google Calendar before retrying.'})}}
 const result=await insertEvents(a.access,id,events);return res.status(200).json(result)
}
