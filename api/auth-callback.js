import {config,cookie,unseal,exchange,seal,setCookie,noCache,AuthFlowError} from '../server/google-auth.js';
export function makeAuthCallback(env=process.env,exchangeCode=exchange){return async function handler(req,res){
 noCache(res);if(req.method!=='GET')return res.status(405).end();const c=config(env);if(!c)return res.status(503).json({error:'Google sign-in needs configuration'});
 const headers=[setCookie('acc-oauth','',0)];let failure='failed';
 try{
 const proof=unseal(cookie(req,'__Host-acc-oauth'),c.signingKey);
 if(!proof)throw new AuthFlowError('expired');
 if(typeof req.query?.state!=='string'||proof.state!==req.query.state)throw new AuthFlowError('state');
 if(req.query.error==='access_denied')throw new AuthFlowError('denied');
 if(typeof req.query.code!=='string'||!req.query.code)throw new AuthFlowError('provider');
 const user=await exchangeCode(c,req.query.code,proof.verifier,proof.nonce);
 headers.push(setCookie('acc-session',seal({...user,exp:Date.now()+604800000},c.signingKey),604800));res.setHeader('Set-Cookie',headers);return res.redirect(302,c.origin+'/#connections');
 }catch(e){if(e instanceof AuthFlowError)failure=e.code;res.setHeader('Set-Cookie',headers);return res.redirect(302,c.origin+'/?auth='+failure+'#connections')}
}}
export default makeAuthCallback();
