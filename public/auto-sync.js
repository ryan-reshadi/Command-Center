// Account-scoped opt-in scheduler. The host owns CAS, cloud IO and workspace state.
const PREFIX='academic-command-autosync-v1:';
export const AUTO_SYNC_IDLE_MS=10000;
export const AUTO_SYNC_INTERVAL_MS=60000;
export function autoSyncKey(account){
 if(typeof account!=='string'||!/^[a-f0-9]{64}$/.test(account))throw Error('Invalid account');
 return PREFIX+account;
}
const off=()=>({enabled:false,requiresLoad:false,lastWriteAt:null});
export function readAutoSyncPreference(storage,account){
 if(!account)return off();
 try{
  const value=JSON.parse(storage.getItem(autoSyncKey(account)));
  if(typeof value?.enabled!=='boolean')return off();
  return {enabled:value.enabled,requiresLoad:value.requiresLoad===true,lastWriteAt:Number.isFinite(value.lastWriteAt)&&value.lastWriteAt>=0?value.lastWriteAt:null};
 }catch{return off()}
}
// getSnapshot returns {account, dirty, loaded, configured, busy, conflict}.
// load/save must return {status:'ok'} only after explicit successful CAS-aware operation;
// all other results (including undefined) fail closed. No cloud operation is implemented here.
export function createAutoSync({storage,getSnapshot,load,save,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,onChange=()=>{},idleMs=AUTO_SYNC_IDLE_MS,intervalMs=AUTO_SYNC_INTERVAL_MS,online=true}){
 if(typeof getSnapshot!=='function'||typeof load!=='function'||typeof save!=='function')throw Error('Missing autosync integration');
 if(!Number.isFinite(idleMs)||idleMs<0||!Number.isFinite(intervalMs)||intervalMs<0)throw Error('Invalid timing');
 let account=null,epoch=0,pref=off(),phase='off',reason='',timer=null,operation=null,dirtyAt=null,isOnline=Boolean(online);
 const current=()=>({account,epoch});
 const matches=t=>t&&t.account===account&&t.epoch===epoch;
 const view=()=>({account,enabled:pref.enabled,phase,reason,requiresLoad:pref.requiresLoad});
 const notify=()=>onChange(view());
 function cancel(){if(timer!==null){clearTimer(timer);timer=null}}
 function persist(){
  if(!account)return false;
  try{storage.setItem(autoSyncKey(account),JSON.stringify(pref));return true}
  catch{cancel();pref=off();phase='off';reason='Browser storage unavailable';notify();return false}
 }
 function pause(message){
  cancel();if(!account||!pref.enabled)return;
  pref.requiresLoad=true;phase='paused';reason=message;
  persist();notify()
 }
 function snapshot(){
  const s=getSnapshot();
  return s?.account===account?s:null;
 }
 function ready(s){return s&&s.loaded===true&&s.configured===true&&!s.conflict}
 function successful(result){return result?.status==='ok'}
 function schedule(){
  cancel();
  if(!account||!pref.enabled||pref.requiresLoad||phase!=='ready'||operation)return;
  if(!isOnline){pause('Offline; load cloud after reconnecting');return}
  const s=snapshot();
  if(!s||!ready(s)){pause(s?.conflict?'Cloud conflict; review and load explicitly':'Cloud state not verified; load explicitly');return}
  if(!s.dirty){dirtyAt=null;return}
  if(dirtyAt===null)dirtyAt=now();
  if(s.busy)return; // host must call observe after manual/cloud operation completes
  const last=pref.lastWriteAt;
  // A backwards-moving clock must not bypass the write interval.
  const rateAt=last===null?now():Math.max(last+intervalMs,now()+(last>now()?intervalMs:0));
  const due=Math.max(dirtyAt+idleMs,rateAt);
  const ticket=current();
  timer=setTimer(()=>{timer=null;if(matches(ticket))void autoSave(ticket)},Math.max(0,due-now()));
 }
 async function autoSave(ticket){
  if(!matches(ticket)||!pref.enabled||pref.requiresLoad||phase!=='ready'||operation)return;
  const s=snapshot();
  if(!isOnline||!ready(s)){pause('Cloud not ready; load explicitly');return}
  if(!s.dirty){dirtyAt=null;return}
  if(s.busy){schedule();return}
  // Recheck debounce/rate at execution; timer callbacks may fire early.
  if(dirtyAt!==null&&now()<dirtyAt+idleMs||pref.lastWriteAt!==null&&now()<pref.lastWriteAt+intervalMs){schedule();return}
  pref.lastWriteAt=now();
  if(!persist())return;
  operation={kind:'save',ticket};phase='saving';notify();
  let result;
  try{result=await save(ticket)}catch{result={status:'unknown'}}
  if(!matches(ticket))return;
  operation=null;
  if(!successful(result)||!ready(snapshot())){pause(result?.status==='conflict'?'Cloud conflict; review and load explicitly':'Save not verified; load cloud explicitly');return}
  if(pref.requiresLoad||!pref.enabled||!isOnline)return;
  phase='ready';reason='';notify();schedule()
 }
 async function initialLoad(ticket){
  if(!matches(ticket)||!pref.enabled||pref.requiresLoad||operation)return;
  if(!isOnline){pause('Offline; load cloud after reconnecting');return}
  const s=snapshot();
  if(!s){pause('Account state unavailable');return}
  if(s.busy){pause('Cloud operation in progress; load explicitly');return}
  operation={kind:'load',ticket};phase='loading';notify();
  let result;
  try{result=await load(ticket)}catch{result={status:'unknown'}}
  if(!matches(ticket))return;
  operation=null;
  if(!successful(result)||!ready(snapshot())){pause('Cloud load not verified; load explicitly');return}
  if(pref.requiresLoad||!pref.enabled||!isOnline)return;
  phase='ready';reason='';notify();schedule()
 }
 function attach(next){
  if(next!==null)autoSyncKey(next);
  cancel();epoch++;account=next;operation=null;dirtyAt=null;pref=readAutoSyncPreference(storage,account);reason='';
  phase=!pref.enabled?'off':pref.requiresLoad?'paused':'initial';
  if(pref.requiresLoad)reason='Explicit cloud load required';
  notify();
  if(pref.enabled&&!pref.requiresLoad)void initialLoad(current());
 }
 function setEnabled(enabled){
  if(!account)return false;
  if(pref.enabled===(enabled===true))return true;
  cancel();
  // Preserve recovery requirement/rate timestamp across toggling on/off in this session.
  pref.enabled=enabled===true;
  if(!persist())return false;
  if(!pref.enabled){phase='off';reason='';notify();return true}
  if(pref.requiresLoad){phase='paused';reason='Explicit cloud load required';notify();return true}
  if(operation){pause('Cloud operation in progress; load explicitly');return true}
  phase='initial';notify();void initialLoad(current());return true
 }
 function markDirty(){dirtyAt=now();schedule()}
 function observe(){schedule()}
 function setOnline(next){
  isOnline=Boolean(next);
  if(!isOnline&&pref.enabled)pause('Offline; load cloud after reconnecting');
  // No automatic resume on reconnect.
 }
 function manualLoadFinished(ticket,result){
  if(!matches(ticket)||!account)return;
  if(!pref.enabled){if(isOnline&&successful(result)&&ready(snapshot())){pref.requiresLoad=false;persist();notify()}return}
  if(operation){pause('Cloud operation still pending; load explicitly');return}
  if(!isOnline||!successful(result)||!ready(snapshot())){pause('Cloud load not verified; load explicitly');return}
  pref.requiresLoad=false;
  if(!persist())return;
  phase='ready';reason='';notify();schedule()
 }
 function manualSaveStarted(ticket){
  if(!matches(ticket)||!pref.enabled)return;
  cancel();pref.lastWriteAt=now();persist()
 }
 function manualSaveFinished(ticket,result){
  if(!matches(ticket)||!pref.enabled)return;
  if(!successful(result)||!ready(snapshot())){pause('Manual save not verified; load explicitly');return}
  // A manual successful save does not clear a recovery requirement.
  schedule()
 }
 return {attach,setEnabled,markDirty,observe,setOnline,pauseForReview:pause,manualLoadFinished,manualSaveStarted,manualSaveFinished,session:current,status:view,stop:()=>attach(null)};
}
