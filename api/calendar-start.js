import {config,setCookie,noCache} from '../server/google-auth.js';
import {identity,calendarProof} from '../server/calendar.js';
export default function handler(req,res){noCache(res);if(req.method!=='GET')return res.status(405).end();const c=config();if(!c)return res.status(503).json({error:'Google setup required'});const session=identity(req,c);if(!session)return res.status(401).json({error:'Sign in first'});const {url,value}=calendarProof(c,session.sub);res.setHeader('Set-Cookie',setCookie('acc-calendar-proof',value,600));res.redirect(302,url)}
