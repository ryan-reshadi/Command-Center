import {config,begin,setCookie,noCache} from '../server/google-auth.js';
export default function handler(req,res){noCache(res);if(req.method!=='GET')return res.status(405).end();const c=config();if(!c)return res.status(503).json({error:'Google sign-in needs configuration'});const {url,proof}=begin(c);res.setHeader('Set-Cookie',setCookie('acc-oauth',proof,600));res.redirect(302,url)}
