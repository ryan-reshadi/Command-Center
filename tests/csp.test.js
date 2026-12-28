import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const root=new URL('../',import.meta.url);
test('Vercel enforces same-origin script/style/connect policy without unsafe exceptions',()=>{
 const {headers}=JSON.parse(readFileSync(new URL('vercel.json',root),'utf8'));
 const value=headers.find(h=>h.source==='/(.*)').headers.find(h=>h.key==='Content-Security-Policy').value;
 const directives=Object.fromEntries(value.split(';').map(d=>d.trim().split(/\s+/)).map(([key,...sources])=>[key,sources]));
 for(const key of ['default-src','base-uri','object-src','frame-ancestors'])assert.deepEqual(directives[key],["'none'"]);
 for(const key of ['script-src','style-src','img-src','font-src','connect-src','form-action'])assert.deepEqual(directives[key],["'self'"]);
 assert.doesNotMatch(value,/unsafe-inline|unsafe-eval|\*/);
});
test('public templates contain no executable inline scripts or style attributes',()=>{
 for(const file of readdirSync(new URL('public/',root)).filter(f=>/\.(html|js)$/.test(f))){
  const source=readFileSync(new URL('public/'+file,root),'utf8');
  assert.doesNotMatch(source,/<script\b(?![^>]*\bsrc=)[^>]*>|<style\b|\sstyle\s*=\s*["']/i,file);
 }
});
