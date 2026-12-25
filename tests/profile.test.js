import test from 'node:test';
import assert from 'node:assert/strict';
import {profileState} from '../public/profile.js';
const account={name:'Demo Student',workspaceKey:'a'.repeat(64)};
test('cold startup hides both authentication actions until session is checked',()=>{const info=profileState({configured:true,user:account},true);assert.equal(info.loading,true);assert.equal(info.canLogin,false);assert.equal(info.canLogout,false);assert.equal(info.name,'Checking account')});
test('guest and signed-in profile actions follow verified identity',()=>{const guest=profileState({configured:true,user:null});assert.equal(guest.label,'Guest');assert.equal(guest.canLogin,true);assert.equal(guest.canLogout,false);const user=profileState({configured:true,user:account});assert.equal(user.name,'Demo Student');assert.equal(user.initials,'DS');assert.equal(user.canLogin,false);assert.equal(user.canLogout,true);assert.equal(profileState({configured:true,user:account},false,true).loading,true)});
test('unconfigured or malformed session never represents a verified profile',()=>{assert.equal(profileState({configured:false}).canLogin,false);assert.equal(profileState({configured:true,user:{name:'fake',workspaceKey:'bad'}}).canLogout,false)});

import {makeAuthSession} from '../api/auth-session.js';
import {seal} from '../server/google-auth.js';
test('session endpoint verifies signed user, denies cross-origin logout, and clears identity and temporary calendar credentials',()=>{
 const env={GOOGLE_CLIENT_ID:'synthetic',GOOGLE_CLIENT_SECRET:'synthetic',SESSION_SECRET:'a'.repeat(40),APP_ORIGIN:'https://example.test'};const handler=makeAuthSession(env);
 const session=seal({sub:'synthetic',name:'Demo Student',exp:Date.now()+30000},env.SESSION_SECRET);const cookies='__Host-acc-session='+session;
 const res=()=>({headers:{},setHeader(k,v){this.headers[k]=v;return this},status(n){this.code=n;return this},json(v){this.body=v;return this},end(){return this}});
 let r=res();handler({method:'GET',headers:{cookie:cookies}},r);assert.equal(r.body.user.name,'Demo Student');assert.match(r.body.user.workspaceKey,/^[a-f0-9]{64}$/);assert.equal(r.headers['Cache-Control'],'no-store');
 r=res();handler({method:'POST',headers:{origin:'https://evil.test',cookie:cookies}},r);assert.equal(r.code,403);assert.equal(r.headers['Set-Cookie'],undefined);
 r=res();handler({method:'POST',headers:{origin:env.APP_ORIGIN,cookie:cookies}},r);assert.equal(r.body.user,null);assert.ok(['acc-session','acc-oauth','acc-calendar-token','acc-calendar-proof'].every(name=>r.headers['Set-Cookie'].some(v=>v.startsWith('__Host-'+name+'=')&&v.includes('Max-Age=0'))));
 r=res();handler({method:'GET',headers:{}},r);assert.equal(r.body.user,null);
});
