import {mountVisitAnalytics} from './visit-analytics.js';
import {createExternalImport} from './external-import.js';
import {parseBackup,previewBackup,exportBackup} from './backup-import.js';
import {validateWorkspace} from './workspace-schema.js';
import {createAutoSync} from './auto-sync.js';
import {inspectCsvMapping,mapCsvImport,CSV_MAPPING_SOURCES} from './csv-mapping.js';
import {parseCommitmentImport} from './commitment-import.js';
import {editAvailability} from './availability-overrides.js';
import {availabilityOverrideUI} from './availability-ui.js';
import {deadline,compareDeadlines,isOverdue,dueWithin,withEditedDeadline} from './deadlines.js';
import {profileState} from './profile.js';
import {planV2} from './planner-v2.js';
import {getSettings,validatePlannerSettings,plannerAvailability,previewBlocks} from './planner-settings.js';
import {parseManualImport,MANUAL_IMPORT_SOURCES} from './manual-import.js';
import {guestKey,blank,accountCacheKey,readRecord,readGuest,mergeWorkspace,decideCloud} from './workspace.js';
import {dateKey,addDays,estimate,calibrate,plan,ics,parseCanvasCalendar,mergeCalendarImports} from './core.js';
const $=s=>document.querySelector(s), today=dateKey(new Date()), future=n=>dateKey(addDays(new Date(),n)), key='academic-command-v1';
const demo=()=>[
{id:'d1',title:'Problem set — derivatives',course:'Calculus',due:future(1),minutes:60,priority:3,done:false},
{id:'d2',title:'Read and annotate chapter 5',course:'History',due:future(2),minutes:45,priority:2,done:false},
{id:'d3',title:'Practice mechanics quiz',course:'Physics',due:future(3),minutes:75,priority:3,done:false},
{id:'d4',title:'Revise research outline',course:'English',due:future(4),minutes:35,priority:2,done:false},
{id:'d5',title:'Review probability notes',course:'Statistics',due:future(5),minutes:40,priority:1,done:false},
{id:'d6',title:'Weekly reflection',course:'General',due:future(0),minutes:20,priority:1,done:true}];
let state=blank(),account=null,record={state,revision:0,dirty:false},cloud={configured:null,loaded:false,busy:false,conflict:null,status:'Not checked'},booting=true,generation=0,manualPreview=null;
const views=new Set(['today','assignments','planner','insights','connections']);
const currentView=()=>views.has(location.hash.slice(1))?location.hash.slice(1):'today';
let view=currentView(),filter='open',query='',auth={configured:false,user:null},calendar={configured:false,connected:false,hasCalendar:false},pendingCalendar=null;
const authFailureMessages={expired:'The sign-in window expired or was closed. Start a fresh sign-in.',state:'The sign-in request did not match. Start a fresh sign-in.',denied:'Google sign-in was cancelled.',provider:'Google sign-in could not be completed. Try again.',client:'Google rejected the app credentials. The administrator needs to check the OAuth client.',grant:'The Google authorization code expired or was already used. Start a fresh sign-in.',token:'The Google identity could not be verified. The administrator needs to check the OAuth response.',failed:'Sign-in did not complete. Please retry.'};
const authFailureCode=new URLSearchParams(location.search).get('auth');const authFailure=Object.hasOwn(authFailureMessages,authFailureCode)?authFailureMessages[authFailureCode]:'';
function persist(){try{if(account){record.state=state;localStorage.setItem(accountCacheKey(account),JSON.stringify(record))}else localStorage.setItem(guestKey,JSON.stringify(state))}catch{notify('Browser storage unavailable. Changes are temporary.')}}
const save=()=>{if(booting)return;if(account)record.dirty=true;persist();if(account)autoSync.markDirty()};
function switchAccount(user){generation++;closeProfile();query='';filter='open';manualPreview=null;resetCsvMap();commitmentRaw=null;commitmentPreview=null;backupRaw=null;backupReview=null;document.querySelectorAll('dialog[open]').forEach(d=>d.close());pendingCalendar=null;account=user?.workspaceKey||null;cloud={configured:null,loaded:false,busy:false,conflict:null,status:'Not checked'};if(account){record=readRecord(localStorage,accountCacheKey(account));state=record.state}else{state=readGuest(localStorage,()=>({tasks:demo(),profiles:{},capacity:120}));record={state,revision:0,dirty:false}}const rail=document.querySelector('.rail-footer div');rail.replaceChildren(document.createTextNode(account?'Account workspace':'Guest workspace'));const sub=document.createElement('small');sub.textContent=account?'Private app view · browser cache':'Demo · browser only';rail.append(sub);autoSync.attach(account)}
function syncLabel(status=autoSync.status()){
 if(!status.enabled)return 'Off (manual load/save only)';
 const labels={initial:'Preparing cloud check',loading:'Checking cloud',ready:'On; saves after 10 seconds of inactivity, at most once per minute',saving:'Saving to cloud',paused:'Paused; load cloud explicitly'};
 return (labels[status.phase]||status.phase)+(status.reason?' — '+status.reason:'');
}
function updateSyncStatus(status){
 const label=$('#auto-sync-status'),toggle=$('#auto-sync-toggle');
 if(label)label.textContent=syncLabel(status);
 if(toggle)toggle.checked=status.enabled;
}
function updateCloudControls(){
 const label=$('#cloud-sync-status'),read=$('#cloud-read'),write=$('#cloud-save');
 if(label)label.textContent='Cloud sync: '+cloud.status+(record.dirty?' · Local changes unsynced':'');
 if(read)read.disabled=cloud.busy||signingOut;
 if(write)write.disabled=!cloud.loaded||!cloud.configured||cloud.busy||!!cloud.conflict||signingOut;
}
const autoSync=createAutoSync({storage:{getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)},
 getSnapshot:()=>({account,dirty:record.dirty,loaded:cloud.loaded,configured:cloud.configured,busy:cloud.busy,conflict:cloud.conflict||record.manualSaveRequired===true}),
 load:()=>readCloud(),save:()=>saveCloud(),online:navigator.onLine,onChange:updateSyncStatus});
async function cloudFetch(owner,method='GET',data){
 const r=await fetch('/api/workspace',{method,cache:'no-store',headers:{'X-Workspace-Account':owner,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 const payload=await r.json().catch(()=>({}));return {...payload,ok:r.ok,status:r.status};
}
const validRemote=remote=>remote.configured===true&&Number.isSafeInteger(remote.revision)&&remote.revision>=0&&((remote.data===null&&remote.revision===0)||(remote.revision>0&&Array.isArray(remote.data?.tasks)&&remote.data.profiles&&Number.isFinite(remote.data.capacity)));
async function readCloud(){
 if(!account||cloud.busy||signingOut)return {status:'error'};
 const owner=account,g=generation,current=()=>account===owner&&generation===g;
 cloud.busy=true;updateCloudControls();
 try{
  const remote=await cloudFetch(owner);
  if(!current())return {status:'stale'};
  if(!remote.ok||!validRemote(remote)){cloud.loaded=false;cloud.configured=remote.configured??null;cloud.status=remote.error||'Cloud unavailable; local copy retained';return {status:'error'}}
  cloud.configured=true;cloud.loaded=true;cloud.conflict=null;
  const decision=decideCloud(record,remote);
  if(decision.type==='conflict'){cloud.conflict=remote;cloud.status='Cloud and local workspace differ. Review before resolving.';return {status:'conflict'}}
  if(decision.type==='load'){state=decision.data;record={state,revision:decision.revision,dirty:false};persist()}
  else if(decision.type==='empty'){if(record.revision!==0){cloud.conflict=remote;cloud.status='Cloud workspace no longer exists. Review before saving.';return {status:'conflict'}}record.revision=0}
  cloud.status=record.manualSaveRequired?'Merged locally; click Save to cloud to confirm':record.dirty?'Local changes waiting to sync':'Cloud workspace ready';
  return {status:'ok'};
 }catch{if(!current())return {status:'stale'};cloud.loaded=false;cloud.status='Cloud unavailable; local copy retained';return {status:'error'}}
 finally{if(current()){cloud.busy=false;render()}}
}
async function saveCloud(){
 if(!account||!cloud.loaded||!cloud.configured||cloud.busy||cloud.conflict||signingOut)return {status:'error'};
 const owner=account,g=generation,current=()=>account===owner&&generation===g,snapshot=JSON.stringify(state),revision=record.revision;
 cloud.busy=true;updateCloudControls();
 try{
  const r=await cloudFetch(owner,'PUT',{revision,data:JSON.parse(snapshot)});
  if(!current())return {status:'stale'};
  if(!r.ok){
   cloud.loaded=false;
   if(r.status===409){cloud.status='Another device changed the workspace. Load cloud to review.';return {status:'conflict'}}
   cloud.status=r.error||'Cloud save failed; local copy retained';return {status:'error'};
  }
  if(!Number.isSafeInteger(r.revision)||r.revision!==revision+1){cloud.loaded=false;cloud.status='Save result unknown; load cloud to review before retrying';return {status:'unknown'}}
  record.revision=r.revision;record.dirty=JSON.stringify(state)!==snapshot;delete record.manualSaveRequired;persist();
  cloud.status=record.dirty?'Saved earlier changes; more edits waiting':'Saved to cloud';return {status:'ok'};
 }catch{if(!current())return {status:'stale'};cloud.status='Save result unknown; load cloud to review before retrying';cloud.loaded=false;return {status:'unknown'}}
 finally{if(current()){cloud.busy=false;updateCloudControls()}}
}
async function manualReadCloud(){const ticket=autoSync.session();const result=await readCloud();autoSync.manualLoadFinished(ticket,result);autoSync.observe()}
async function manualSaveCloud(){const ticket=autoSync.session();autoSync.manualSaveStarted(ticket);const result=await saveCloud();autoSync.manualSaveFinished(ticket,result);autoSync.observe()}
function resolveCloud(merge){if(!cloud.conflict||!account)return;const remote=cloud.conflict;const choice=merge?'Merge cloud and local-only tasks? Cloud wins any matching IDs and category settings.':'Replace local workspace with cloud version? Export local copy first if needed.';if(!confirm(choice))return;const primary=remote.data||blank();const chosen=merge?mergeWorkspace(primary,state).state:primary;if(chosen.tasks.length>500){notify('Merge exceeds 500 assignments. Export a backup and adjust first.');return}state=chosen;record={state,revision:remote.revision,dirty:merge,...(merge?{manualSaveRequired:true}:{})};cloud.conflict=null;cloud.status=merge?'Merged locally; click Save to cloud to confirm':'Cloud version loaded';persist();render();autoSync.observe()}
let backupRaw=null,backupReview=null;
function resetBackup(){backupRaw=null;backupReview=null;$('#backup-file').value='';$('#backup-mode').value='merge';$('#backup-results').textContent='';$('#backup-preview').disabled=true;$('#backup-apply').disabled=true}
function backupCandidate(){const incoming=parseBackup(backupRaw,validateWorkspace);return previewBackup(state,incoming.workspace,$('#backup-mode').value,validateWorkspace)}
function showBackupCandidate(candidate){const s=candidate.summary;$('#backup-results').textContent=`Current: ${s.before.tasks} tasks. Backup: ${s.backup.tasks} tasks. After restore: ${s.after.tasks} tasks; ${s.added} new, ${s.matching} matching, ${s.removed} removed. `+(candidate.mode==='merge'?'Matching assignments and current settings stay unchanged.':'Backup estimate history, capacity and planner settings replace current settings.');$('#backup-apply').disabled=false}
let commitmentRaw=null,commitmentPreview=null;
const commitmentDialog=()=>$('#commitment-import-dialog');
function resetCommitmentImport(){commitmentRaw=null;commitmentPreview=null;$('#commitment-import-file').value='';$('#commitment-all-day').checked=false;$('#commitment-import-results').textContent='';$('#commitment-import-preview').disabled=true;$('#commitment-import-apply').disabled=true;}
function buildCommitmentPreview(){return parseCommitmentImport(commitmentRaw,{zone:Intl.DateTimeFormat().resolvedOptions().timeZone,startDate:dateKey(new Date()),days:14,includeAllDay:$('#commitment-all-day').checked,existing:getSettings(state.planner).commitments})}
function showCommitmentPreview(result){const box=$('#commitment-import-results');box.replaceChildren();const report=document.createElement('p');report.textContent=result.error||(`${result.additions.length} new busy intervals; ${result.accepted} supported events. `+Object.entries(result.skipped).filter(([,n])=>n).map(([kind,n])=>`${n} ${kind}`).join(', '));box.append(report);if(result.additions.length){const list=document.createElement('ul');for(const entry of result.additions){const li=document.createElement('li');li.textContent=`${entry.date} ${entry.start}–${entry.end}`;list.append(li)}box.append(list)}$('#commitment-import-apply').disabled=!result.canApply||!!result.error;}
let csvMapPreview=null,csvMapReadSeq=0,csvMapHeaderKey=null;
const csvMapDialog=()=>$('#csv-map-dialog');
const csvMapRaw=()=>$('#csv-map-text').value;
const csvMapDelimiter=()=>$('#csv-map-delimiter').value==='tab'?'\t':$('#csv-map-delimiter').value;
function invalidateCsvMapPreview(){
 csvMapPreview=null;$('#csv-map-results').replaceChildren();$('#csv-map-summary').textContent='';$('#csv-map-select-actions').hidden=true;$('#csv-map-apply').disabled=true;
}
function invalidateCsvMapHeaders(){
 invalidateCsvMapPreview();csvMapHeaderKey=null;$('#csv-map-fields').hidden=true;$('#csv-map-columns').replaceChildren();$('#csv-map-inspection').textContent='';
}
function resetCsvMap(){
 ++csvMapReadSeq;invalidateCsvMapHeaders();
 const source=$('#csv-map-source');source.replaceChildren(...CSV_MAPPING_SOURCES.map(value=>{const option=document.createElement('option');option.value=value;option.textContent=value;return option}));source.value='Spreadsheet';
 $('#csv-map-file').value='';$('#csv-map-text').value='';$('#csv-map-delimiter').value=',';$('#csv-map-course').value='';$('#csv-map-date-format').value='iso';$('#csv-map-priority-format').value='manual';$('#csv-map-task-value').value='task';
}
function csvMapOptions(){
 const mapping={};for(const select of $('#csv-map-columns').querySelectorAll('select'))if(select.value!=='')mapping[select.dataset.field]=Number(select.value);
 return {source:$('#csv-map-source').value,delimiter:csvMapDelimiter(),mapping,defaultCourse:$('#csv-map-course').value,dateFormat:$('#csv-map-date-format').value,priorityFormat:$('#csv-map-priority-format').value,taskValue:$('#csv-map-task-value').value};
}
function csvMapReadHeaders(){
 invalidateCsvMapHeaders();const raw=csvMapRaw(),delimiter=csvMapDelimiter(),info=inspectCsvMapping(raw,{delimiter});
 if(info.error){$('#csv-map-inspection').textContent=info.error;return}
 if(!info.rowCount){$('#csv-map-inspection').textContent='Header found, but no data rows.';return}
 csvMapHeaderKey={raw,delimiter};$('#csv-map-inspection').textContent=info.rowCount+' data rows; '+info.headers.length+' columns. Check each mapping before previewing.';
 const todoist=$('#csv-map-source').value==='Todoist';
 const definitions=[['title','Assignment title (required)',['title','task name','task','name','content']],['due','Due date (required)',['due','due date','deadline','date']],['course','Course',['course','class','category','subject']],['due_time','Due time',['due_time','due time','time']],['minutes','Estimate in minutes',['minutes','duration','estimate']],['priority','Priority',['priority']],['external_id','External stable ID',['external_id','id']],['type','Task type / filter',['type']]];
 const used=new Set();
 for(const [field,labelText,aliases] of definitions){
   const label=document.createElement('label'),select=document.createElement('select'),none=document.createElement('option');
   label.textContent=labelText;select.dataset.field=field;none.value='';none.textContent='Not mapped';select.append(none);
   for(const h of info.headers){const o=document.createElement('option');o.value=String(h.index);o.textContent=h.label+' (column '+(h.index+1)+')';select.append(o)}
   // Suggestions use exact header names only, and still require explicit preview.
   const suggested=(field==='type'&&!todoist)?undefined:aliases.map(a=>info.headers.find(h=>!used.has(h.index)&&h.label.trim().toLowerCase()===a)).find(Boolean);
   if(suggested){select.value=String(suggested.index);used.add(suggested.index)}
   label.append(select);$('#csv-map-columns').append(label);
 }
 $('#csv-map-fields').hidden=false;
}
function showCsvMapResult(result,options,selected=null){
 const box=$('#csv-map-results');box.replaceChildren();
 $('#csv-map-select-actions').hidden=!result.tasks.length||!!result.error;
 csvMapPreview={generation,raw:csvMapRaw(),serializedOptions:JSON.stringify(options),tasks:result.tasks,error:result.error};
 for(const row of result.rows){
   const entry=document.createElement('label');entry.className='csv-map-row '+row.status;
   const item=document.createElement('div');
   if(row.status==='ready'){
     const index=result.tasks.findIndex(t=>t.id===row.task.id),check=document.createElement('input');
     check.type='checkbox';check.className='csv-map-ready';check.dataset.index=String(index);check.checked=selected===null||selected.has(row.task.id);check.setAttribute('aria-label','Select assignment '+row.task.title);entry.append(check);
   }
   const title=document.createElement('strong');title.textContent='Line '+row.line+' - '+row.status+(row.task?' - '+row.task.title:'');item.append(title);
   const detail=document.createElement('small');detail.textContent=row.task?row.task.course+' | '+row.task.due+(row.task.dueTime?' '+row.task.dueTime:' (end of day)')+' | '+row.task.minutes+' min | priority '+row.task.priority+(row.message?' | '+row.message:''):(row.message||'');item.append(detail);entry.append(item);box.append(entry);
 }
 const count=result.tasks.length+' ready / '+result.errors.length+' invalid / '+result.duplicates.length+' duplicate / '+result.skipped+' skipped';
 $('#csv-map-summary').textContent=result.error||count;
 csvMapPreview.summary=result.error||count;
 updateCsvMapSelection();
}
function csvMapSelected(){
 if(!csvMapPreview)return [];
 return [...$('#csv-map-results').querySelectorAll('.csv-map-ready:checked')].map(input=>csvMapPreview.tasks[Number(input.dataset.index)]).filter(Boolean);
}
function updateCsvMapSelection(){
 if(!csvMapPreview){$('#csv-map-apply').disabled=true;return}
 const selected=csvMapSelected(),over=state.tasks.length+selected.length>500;
 $('#csv-map-apply').disabled=!!csvMapPreview.error||!selected.length||over;
 $('#csv-map-summary').textContent=csvMapPreview.summary+' | '+selected.length+' selected'+(over?' | Workspace limit 500; deselect some assignments.':'');
}
$('#csv-map-close').addEventListener('click',()=>csvMapDialog().close());
$('#csv-map-cancel').addEventListener('click',()=>csvMapDialog().close());
csvMapDialog().addEventListener('close',resetCsvMap);
$('#csv-map-text').addEventListener('input',()=>{++csvMapReadSeq;$('#csv-map-file').value='';invalidateCsvMapHeaders()});
$('#csv-map-delimiter').addEventListener('change',invalidateCsvMapHeaders);
$('#csv-map-source').addEventListener('change',()=>{if($('#csv-map-source').value==='Todoist')$('#csv-map-priority-format').value='todoist';else $('#csv-map-priority-format').value='manual';invalidateCsvMapPreview()});
$('#csv-map-fields').addEventListener('input',invalidateCsvMapPreview);
$('#csv-map-fields').addEventListener('change',invalidateCsvMapPreview);
$('#csv-map-results').addEventListener('change',updateCsvMapSelection);
$('#csv-map-inspect').addEventListener('click',csvMapReadHeaders);
$('#csv-map-file').addEventListener('change',async e=>{
 const file=e.target.files[0],g=generation,seq=++csvMapReadSeq;
 $('#csv-map-text').value='';invalidateCsvMapHeaders();if(!file)return;
 if(file.size>1e6){$('#csv-map-inspection').textContent='Choose a file up to 1 MB.';return}
 try{const raw=await file.text();if(g!==generation||seq!==csvMapReadSeq||!csvMapDialog().open)return;$('#csv-map-text').value=raw;$('#csv-map-inspection').textContent='File ready; read its column headers.'}
 catch{if(g===generation&&seq===csvMapReadSeq&&csvMapDialog().open)$('#csv-map-inspection').textContent='Could not read file.'}
});
$('#csv-map-preview').addEventListener('click',()=>{
 if(!csvMapHeaderKey||csvMapHeaderKey.raw!==csvMapRaw()||csvMapHeaderKey.delimiter!==csvMapDelimiter()){invalidateCsvMapHeaders();$('#csv-map-inspection').textContent='Read the column headers again.';return}
 const options=csvMapOptions();showCsvMapResult(mapCsvImport(csvMapRaw(),{...options,existingTasks:state.tasks}),options);
});
$('#csv-map-select-all').addEventListener('click',()=>{for(const c of $('#csv-map-results').querySelectorAll('.csv-map-ready'))c.checked=true;updateCsvMapSelection()});
$('#csv-map-select-none').addEventListener('click',()=>{for(const c of $('#csv-map-results').querySelectorAll('.csv-map-ready'))c.checked=false;updateCsvMapSelection()});
$('#csv-map-apply').addEventListener('click',()=>{
 if(!csvMapDialog().open||!csvMapPreview||csvMapPreview.generation!==generation)return;
 const options=csvMapOptions(),selected=csvMapSelected();
 if(csvMapPreview.raw!==csvMapRaw()||csvMapPreview.serializedOptions!==JSON.stringify(options)){invalidateCsvMapPreview();$('#csv-map-summary').textContent='Options changed. Preview again.';return}
 if(!selected.length||state.tasks.length+selected.length>500){updateCsvMapSelection();return}
 const current=mapCsvImport(csvMapRaw(),{...options,existingTasks:state.tasks}),ids=new Set(selected.map(t=>t.id));
 const verified=current.tasks.filter(t=>ids.has(t.id));
 if(current.error||verified.length!==selected.length||JSON.stringify(verified)!==JSON.stringify(selected)){
   showCsvMapResult(current,options,ids);notify('Workspace changed. Review the selected rows again.');return;
 }
 state.tasks.push(...verified);save();csvMapDialog().close();resetCsvMap();render();notify(verified.length+' assignments imported locally.');
});
const notify=t=>{const n=$('#notice');n.textContent=t;n.style.display='block';clearTimeout(window.noticeTimer);window.noticeTimer=setTimeout(()=>n.style.display='none',3500)};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const deadlineLabel=t=>{const d=deadline(t),day=d.due===dateKey(new Date())?'Today':dateLabel(d.due);return day+(d.dueTime?' at '+(d.dueTime.endsWith(':00')?d.dueTime.slice(0,5):d.dueTime):'')};
const dateLabel=x=>new Date(x+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
const mins=n=>n<60?n+'m':Math.floor(n/60)+'h'+(n%60?' '+n%60+'m':'');
const sorted=()=>[...state.tasks].sort((a,b)=>a.done-b.done||compareDeadlines(a,b)||b.priority-a.priority);
const amount=t=>estimate(t.minutes,state.profiles,t.course);
const courseTone=course=>{let h=0;for(const c of String(course||'General').toLowerCase())h=(h*31+c.codePointAt(0))>>>0;return h%5};
const intro=(h,p)=>'<div class="intro"><h1>'+h+'</h1><p>'+p+'</p></div>';
const rows=tasks=>tasks.length?tasks.map(t=>'<article class="task '+(t.done?'done':'')+'"><button class="check" data-action="complete" data-id="'+esc(t.id)+'" aria-label="'+(t.done?'Reopen':'Complete')+' '+esc(t.title)+'">'+(t.done?'✓':'○')+'</button><div class="task-copy"><div class="title">'+esc(t.title)+'</div><div class="meta '+(isOverdue(t)?'late':'')+'"><span class="course-dot tone-'+courseTone(t.course)+'" aria-hidden="true"></span>'+esc(t.course)+' · '+esc(deadlineLabel(t))+(isOverdue(t)?' (overdue)':'')+(t.source?' · '+esc(t.source):'')+'</div></div><span class="pill '+(t.priority===3?'high':'')+'">'+mins(amount(t))+'</span><button class="small-btn" data-action="edit" data-id="'+esc(t.id)+'">Edit</button><button class="small-btn" data-action="delete" data-id="'+esc(t.id)+'" aria-label="Delete '+esc(t.title)+'">×</button></article>').join(''):'<p class="empty">Nothing here yet. Add an assignment to get started.</p>';
const getPlan=()=>{const settings=getSettings(state.planner),now=new Date(),hh=String(now.getHours()).padStart(2,'0'),mm=String(now.getMinutes()).padStart(2,'0');return planV2(state.tasks,state.profiles,{capacity:state.capacity,startDate:dateKey(now),days:7,blockMinutes:settings.blockMinutes,availability:plannerAvailability(settings),commitments:settings.commitments,notBefore:hh+':'+mm})};
let signingOut=false;
function renderProfile(){const info=profileState(auth,booting,signingOut);$('#profile-avatar').textContent=info.initials;$('#profile-label').textContent=info.label;$('#profile-name').textContent=info.name;$('#profile-status').textContent=info.status;const toggle=$('#profile-toggle');toggle.setAttribute('aria-label',info.initials+' '+info.label+' account menu');toggle.setAttribute('aria-disabled',String(info.loading));toggle.tabIndex=info.loading?-1:0;$('#profile-login').hidden=!info.canLogin;$('#profile-logout').hidden=!info.canLogout;$('#profile-logout').disabled=signingOut;$('#profile-connections').disabled=info.loading;const connectionLogout=$('#sign-out');if(connectionLogout)connectionLogout.disabled=signingOut;}
function closeProfile(){ $('#profile-dropdown').open=false }
async function logout(){if(signingOut||!account)return;signingOut=true;generation++;if(cloud.busy)autoSync.pauseForReview('Interrupted cloud operation; load explicitly');autoSync.stop();closeProfile();renderProfile();try{const r=await fetch('/api/auth-session',{method:'POST',cache:'no-store'});if(!r.ok)throw Error();auth=await r.json();calendar={configured:false,connected:false,hasCalendar:false};switchAccount(null);view='today';history.replaceState(null,'',location.pathname+'#today');render();notify('Logged out. Guest workspace restored.');refreshCalendar();$('#profile-toggle').focus()}catch{cloud.busy=false;cloud.loaded=false;cloud.status='Log out failed; load cloud to review';signingOut=false;autoSync.attach(account);notify('Log out failed. Try again.');render()}finally{signingOut=false;renderProfile()}}
$('#profile-toggle').addEventListener('click',e=>{if(booting||signingOut)e.preventDefault()});
document.addEventListener('click',e=>{if(!$('#profile-dropdown').contains(e.target))closeProfile()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('#profile-dropdown').open){closeProfile();$('#profile-toggle').focus()}});
$('#profile-connections').addEventListener('click',closeProfile);
const externalContext=()=>({account,generation,tasks:state.tasks,busy:cloud.busy||signingOut});
function applyExternalTasks(tasks,owner){
 if(!account||owner!==[account,generation].join('|')||cloud.busy||signingOut)throw Error('Account or cloud state changed. Preview again.');
 const next=validateWorkspace({...state,tasks});autoSync.pauseForReview('Direct import applied locally; explicit cloud save required');record.manualSaveRequired=true;state=next;save();render();
}
const googleTasksImporter=createExternalImport({source:'Google Tasks',endpoint:'/api/google-tasks',authPath:'/api/google-tasks-auth?start=1',groupLabel:'Task list',description:'Google Tasks is read-only. Only incomplete, dated tasks from the chosen list are offered; a separate deadline is preferred over the scheduled date when present. Dates stay date-only. Notes, attachments, links, assigned tasks, and completed/hidden tasks are not included.',failureKey:'googleTasks',setupLabel:'Administrator setup required: enable the Google Tasks API and register the read-only OAuth callback. Existing CSV import remains available.'},externalContext,applyExternalTasks,notify);
const canvasImporter=createExternalImport({source:'Canvas',endpoint:'/api/canvas',authPath:'/api/canvas-auth?start=1',groupLabel:'Course',description:'Canvas is read-only. Choose an active student course and review dated assignments in Canvas’s unsubmitted bucket. Student-specific deadline overrides and exact timestamps are preserved. No submissions, grades or assignment content are saved; local completion does not change Canvas.',failureKey:'canvasDirect',setupLabel:'Requires school administrator approval and a restricted Canvas OAuth developer key. The Canvas calendar-file import above works without a developer key.'},externalContext,applyExternalTasks,notify);
function render(){renderProfile();const p=(view==="today"||view==="planner")?getPlan():null,open=view==="today"?sorted().filter(t=>!t.done):[],total=open.reduce((s,t)=>s+amount(t),0);
 $('#crumb').textContent={today:'Overview',assignments:'Assignments',planner:'Planner',insights:'Estimates',connections:'Connections'}[view];document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
 let html='';
 if(view==='today'){
  const d=p.schedule[0],used=d?.used||0,capacity=d?.capacity||0,fill=capacity?Math.min(1,used/capacity):0,urgent=open.filter(t=>dueWithin(t)).length,overdue=open.filter(t=>isOverdue(t)).length,completed=state.tasks.filter(t=>t.done).length;
  html='<section class="overview-brief"><div class="brief-copy"><span class="brief-date">'+esc(new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'}))+'</span><h1>Today’s command brief</h1><p>'+(!open.length?'Your workspace is clear. Add assignments to build your next study plan.':'See your next deadlines, plan your study time, and keep track of what’s left.')+'</p></div><div class="brief-focus"><div class="brief-focus-label"><span>Today’s study load</span><span class="brief-indicator" aria-hidden="true"></span></div><strong>'+mins(used)+'</strong><small>'+mins(capacity)+' available today</small><div class="focus-meter" role="progressbar" aria-label="Today’s planned study time" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+Math.round(fill*100)+'"><span data-load-fill="'+fill+'"></span></div><button data-jump="planner">Open study plan →</button></div></section>'+
  '<div class="stats" aria-label="Workload summary"><div class="stat"><span>Open workload</span><strong>'+mins(total)+'</strong><small>'+open.length+' active assignments</small></div><div class="stat"><span>Due in 48 hours</span><strong>'+urgent+'</strong><small>'+(overdue?overdue+' overdue · '+urgent+' upcoming':urgent?'Prioritize these first':'No immediate deadlines')+'</small></div><div class="stat"><span>Completed</span><strong>'+completed+'</strong><small>Assignments finished</small></div></div><div class="layout"><section class="panel"><div class="head"><div><h2>Coming up</h2><p class="sub">Sorted by exact deadline and priority</p></div><button data-jump="assignments" class="small-btn">View all →</button></div>'+rows(open.slice(0,6))+'</section><section class="panel"><div class="head"><div><h2>Workload forecast</h2><p class="sub">Planned versus available time</p></div><button data-jump="planner" class="small-btn">Planner →</button></div>'+p.schedule.map(d=>'<div class="day-row"><span>'+dateLabel(d.date)+'</span><span>'+mins(d.used)+' / '+mins(d.capacity)+'</span></div><div class="meter" role="progressbar" aria-label="'+esc(dateLabel(d.date))+' workload" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+Math.round(Math.min(100,d.used/Math.max(1,d.capacity)*100))+'"><span data-load-width="'+Math.min(100,d.used/Math.max(1,d.capacity)*100)+'"></span></div>').join('')+(p.unscheduled.length?'<p class="late">More work than capacity this week.</p>':'<div class="notice-box">Your current workload fits within the next seven days.</div>')+'</section></div>';
 }
 if(view==='assignments')html=intro('Assignments','Every deadline in one place.')+'<section class="panel"><div class="controls"><input id="search" placeholder="Search assignments…" aria-label="Search assignments" value="'+esc(query)+'"><select id="filter" aria-label="Filter assignments"><option value="open">Open</option><option value="all">All</option><option value="done">Completed</option></select></div>'+rows(sorted().filter(t=>(filter==='all'||(filter==='done')===t.done)&& (t.title+' '+t.course).toLowerCase().includes(query.toLowerCase())))+'</section>';
 if(view==='planner'){const settings=getSettings(state.planner);html=intro('Make a realistic plan.','Study blocks are estimates; deadlines and capacity always stay visible.')+'<section class="panel"><div class="controls"><label for="capacity">Daily study capacity (minutes)</label><input id="capacity" type="number" min="0" max="420" step="15" value="'+state.capacity+'"><button id="calendar-download">Export plan (.ics)</button>'+(calendar.connected?'<button id="calendar-preview">Review Google Calendar export</button>':'')+'</div><div class="week">'+p.schedule.map(d=>'<div class="day"><h3>'+dateLabel(d.date)+'</h3><small>'+mins(d.used)+' planned / '+mins(d.capacity)+' capacity</small>'+d.blocks.map(b=>'<div class="block tone-'+courseTone(b.course)+' '+(b.late?'late':'')+'">'+esc(b.title)+'<small class="block-course">'+esc(b.course)+'</small><small>'+esc(b.start)+' - '+esc(b.end)+' · '+mins(b.duration)+(b.late?(b.lateMinutes<b.duration?' · crosses due time':' · after due'):'')+'</small></div>').join('')+'</div>').join('')+'</div>'+(p.unscheduled.length?'<div class="notice-box late">Unscheduled: '+p.unscheduled.map(t=>esc(t.title)+' ('+mins(t.left)+')').join(', ')+'</div>':'')+(p.lateTasks.length?'<p class="late">Deadline risk: '+p.lateTasks.map(t=>esc(t.title)+' ('+esc(deadlineLabel(t))+')').join(', ')+'</p>':'')+'<p class="sub">Calendar export uses the displayed local times. Check any external commitments not added here before importing.</p></section>'+'<section class="panel"><h2>Study availability</h2><p class="sub">Set recurring weekday/weekend windows. Add specific commitments to keep those periods free. Today starts no earlier than the current local time.</p><form id="planner-settings"><div class="form-row"><label>Weekday start<input type="time" name="weekdayStart" value="'+esc(settings.weekdayStart)+'" required></label><label>Weekday end<input type="time" name="weekdayEnd" value="'+esc(settings.weekdayEnd)+'" required></label><label>Weekend start<input type="time" name="weekendStart" value="'+esc(settings.weekendStart)+'" required></label><label>Weekend end<input type="time" name="weekendEnd" value="'+esc(settings.weekendEnd)+'" required></label></div><label>Study block length<select name="blockMinutes"><option value="25" '+(settings.blockMinutes===25?'selected':'')+'>25 minutes</option><option value="45" '+(settings.blockMinutes===45?'selected':'')+'>45 minutes</option><option value="60" '+(settings.blockMinutes===60?'selected':'')+'>60 minutes</option></select></label><button class="primary">Save availability</button></form><h2 class="commitments-heading">Existing commitments</h2><p class="sub">Block existing commitments manually, or import a calendar export without granting a new account permission.</p><button type="button" id="commitment-import-open">Import busy times (.ics)</button><form id="commitment-form"><div class="form-row"><label>Date<input type="date" name="date" required value="'+today+'"></label><label>Start<input type="time" name="start" required value="17:00"></label><label>End<input type="time" name="end" required value="18:00"></label></div><button>Add commitment</button></form>'+settings.commitments.map((x,i)=>'<div class="connection"><span>'+esc(x.date)+' · '+esc(x.start)+' - '+esc(x.end)+'</span><button class="small-btn" data-commitment="'+i+'">Remove</button></div>').join('')+'</section>'+availabilityOverrideUI(settings,today);
}
 if(view==='insights')html=intro('Estimates that improve.','Tell us how each study session felt. Your future estimates adapt gradually.')+'<section class="panel"><h2>Category calibration</h2><p class="sub">Factors update conservatively with every completed assignment. Original estimates remain intact.</p>'+(['General',...new Set([...state.tasks.map(t=>t.course),...Object.keys(state.profiles)].filter(x=>x!=='General'))]).map(c=>{const a=state.profiles[c]||{factor:1,count:0};return '<div class="connection"><div><h3>'+esc(c)+'</h3><p>'+a.count+' feedback sessions · 60m initial → '+mins(estimate(60,state.profiles,c))+'</p></div><span class="pill">'+Math.round(a.factor*100)+'%</span></div>'}).join('')+'</section>';
 if(view==='connections')html=intro('Connections','Bring your deadlines together. Connect only what you choose.')+(authFailure&&!auth.user?'<div class="notice-box" role="alert">'+esc(authFailure)+'</div>':'')+'<section class="panel"><h2>School calendars and accounts</h2><p class="sub">Import assignment metadata locally. Account and Calendar connections are optional.</p><div class="connection"><div><h3>Canvas / Schoology</h3><p>Import a calendar file from your LMS. This imports dated events only, not grades or submissions. Re-imports preserve your edits and completion status.</p></div><div><label>Calendar source<select id="ics-source"><option>Canvas</option><option>Schoology</option></select></label><label>Import .ics file<input type="file" id="ics-import" accept=".ics,text/calendar"></label></div></div><div class="connection"><div><h3>Google Calendar</h3><p>'+(calendar.connected?'Connected temporarily. Review your planned blocks before adding to a dedicated study calendar. Existing calendars are not edited.':auth.user&&calendar.configured?'Connect separately to authorize a dedicated study calendar. No events will be written until you confirm a preview.': 'Export your study plan as .ics. Live calendar writes require Google sign-in and separate consent.')+'</p></div>'+(calendar.connected?'<button id="calendar-disconnect">Disconnect calendar</button>':auth.user&&calendar.configured?'<a href="/api/calendar-start">Connect Google Calendar</a>':'<button data-jump="planner">Open planner →</button>')+'</div><div class="connection"><div><h3>Google sign-in</h3><p>'+(auth.user?'Signed in as '+esc(auth.user.name)+'. Your workspace is isolated by account; use Data controls for cloud sync.':auth.configured?'Sign in to identify yourself. Cloud sync is optional; manual load/save or account-specific opt-in.':'Sign-in requires administrator OAuth configuration.')+'</p></div>'+(auth.user?'<button id="sign-out">Sign out</button>':auth.configured?'<a href="/api/auth-start">Sign in with Google</a>':'<span class="status">Setup required</span>')+'</div><div class="connection"><div><h3>Assignment metadata import</h3><p>AP Classroom, Canvas, Schoology or manual CSV/TSV. Import titles, dates and optional estimate metadata; no grades, assessments or school credentials.</p></div><button id="manual-open">Review CSV / TSV</button></div><div class="connection"><div><h3>Notion, Todoist &amp; spreadsheets</h3><p>Map any exported CSV/TSV headers to assignments, review the selected tasks, then import only what you need. No account connection required.</p></div><button id="csv-map-open">Map spreadsheet columns</button></div></section><section class="panel"><h2>Data controls</h2><p class="sub">'+(account?'This account has a separate app-level browser cache, not encrypted shared-device security. Manual Save uploads your workspace. Automatic sync is optional and uploads account workspace edits, including imported metadata, only after you opt in.':'Guest data stays separate in this browser. Sign in to use a private cloud workspace.')+'</p>'+(account?'<div class="notice-box" id="cloud-sync-status">Cloud sync: '+esc(cloud.status)+(record.dirty?' · Local changes unsynced':'')+'</div><div class="controls"><button id="cloud-read" '+(cloud.busy||signingOut?'disabled':'')+'>Load cloud workspace</button><button id="cloud-save" '+(!cloud.loaded||!cloud.configured||cloud.busy||cloud.conflict||signingOut?'disabled':'')+'>Save to cloud</button><button id="guest-import">Copy guest tasks</button></div><div class="auto-sync-option"><label><input type="checkbox" id="auto-sync-toggle" '+(autoSync.status().enabled?'checked':' ')+'> Automatically sync this account on this browser</label><p id="auto-sync-status" role="status" class="sub">'+esc(syncLabel())+'</p><p class="sub">Uploads local edits and imported metadata after you opt in. Conflicts and uncertain saves pause syncing; use Load cloud workspace to resume.</p></div>'+(cloud.conflict?'<div class="notice-box">Resolve the conflict without silently overwriting your data. Export a backup first.</div><div class="controls"><button id="cloud-replace">Use cloud version</button><button id="cloud-merge">Merge local-only tasks</button></div>':''):'')+'<div class="controls"><button id="export-data">Export workspace (.json)</button><button id="backup-open">Restore workspace backup</button><button id="reset-demo">Clear current workspace</button></div></section>';
 $('#content').innerHTML=html;for(const bar of document.querySelectorAll('[data-load-fill]'))bar.style.setProperty('--fill',String(Number(bar.dataset.loadFill)));for(const bar of document.querySelectorAll('[data-load-width]'))bar.style.width=Number(bar.dataset.loadWidth)+'%';if(view==='connections'){const panel=$('#content .panel');googleTasksImporter.mount(panel);canvasImporter.mount(panel)}if(view==='assignments'){$('#filter').value=filter;$('#search').addEventListener('input',e=>{query=e.target.value;let pos=e.target.selectionStart;render();$('#search').focus();$('#search').setSelectionRange(pos,pos)});$('#filter').onchange=e=>{filter=e.target.value;render()}} }
let currentViewMotion;
function animateView(){if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;const content=$('#content');if(typeof content.animate!=='function')return;currentViewMotion?.cancel();currentViewMotion=content.animate([{opacity:.3,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}],{duration:210,easing:'cubic-bezier(.22,.78,.27,1)'});const bar=content.querySelector('.focus-meter > span');if(bar){const fill=Number(bar.style.getPropertyValue('--fill'));if(fill>0)bar.animate([{transform:'scaleX(0)'},{transform:'scaleX('+fill+')'}],{duration:320,easing:'cubic-bezier(.22,.78,.27,1)'})}}
function switchView(v){if(!views.has(v))return;const changed=view!==v;view=v;history.replaceState(null,'',location.pathname+location.search+'#'+v);render();if(changed){window.scrollTo(0,0);animateView()}}
window.addEventListener('hashchange',()=>{const next=location.hash.slice(1);if(views.has(next)&&next!==view)switchView(next)});
const form=$('#task-form'),fb=$('#feedback-form');
function edit(t){form.reset();$('#edit-title').textContent=t?'Edit assignment':'New assignment';for(const [name,value] of Object.entries(t||{id:'',due:future(1),minutes:30,priority:2}))if(form.elements[name])form.elements[name].value=value;if(t){const d=deadline(t);form.elements.due.value=d.due;form.elements.dueTime.value=d.dueTime||''}$('#editor').showModal();form.elements.title.focus()}
function download(data,name,type){const url=URL.createObjectURL(new Blob([data],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
$('#date').textContent=new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
$('#add').onclick=()=>edit();$('#close').onclick=()=>$('#editor').close();$('#feedback-close').onclick=()=>$('#feedback').close();
form.onsubmit=e=>{e.preventDefault();const f=Object.fromEntries(new FormData(form));const old=state.tasks.find(t=>t.id===f.id);const task={...withEditedDeadline(old,f.due,f.dueTime),id:f.id||crypto.randomUUID(),title:f.title.trim(),course:f.course.trim(),minutes:Number(f.minutes),priority:Number(f.priority),done:old?.done||false};if(!task.title||!task.course)return;if(['__proto__','constructor','prototype'].includes(task.course)){notify('Choose a different course name.');return}if(!old&&state.tasks.length>=500){notify('Workspace limit: 500 assignments.');return}state.tasks=old?state.tasks.map(t=>t.id===old.id?task:t):[...state.tasks,task];save();$('#editor').close();render();notify('Assignment saved')};
fb.onsubmit=e=>{e.preventDefault();const f=Object.fromEntries(new FormData(fb)),t=state.tasks.find(t=>t.id===f.id);if(!t)return;t.done=true;state.profiles=calibrate(state.profiles,t.course,t.minutes,amount(t),f.feedback,f.actual);save();$('#feedback').close();render();notify('Completed. Future estimates adjusted.')};
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.view||b.dataset.jump){switchView(b.dataset.view||b.dataset.jump);return}let t=state.tasks.find(t=>t.id===b.dataset.id);if(t){switch(b.dataset.action){case'edit':edit(t);return;case'delete':if(confirm('Delete this assignment?')){state.tasks=state.tasks.filter(x=>x.id!==t.id);save();render()}return;case'complete':if(t.done){t.done=false;save();render()}else{fb.reset();fb.elements.id.value=t.id;$('#feedback-info').textContent=t.title+' · '+mins(amount(t))+' allocated';$('#feedback').showModal()}return}}
if(b.dataset.restoreAvailability!==undefined){const s=getSettings(state.planner);state.planner=validatePlannerSettings({...s,availabilityOverrides:editAvailability(s.availabilityOverrides||{},b.dataset.restoreAvailability,'restore')});save();render();notify('Default hours restored');return}
if(b.dataset.commitment!==undefined){const s=getSettings(state.planner);s.commitments.splice(Number(b.dataset.commitment),1);state.planner=s;save();render();return}
if(b.id==='commitment-import-open'){resetCommitmentImport();commitmentDialog().showModal();return}
if(b.id==='commitment-import-close'){commitmentDialog().close();resetCommitmentImport();return}
if(b.id==='commitment-import-preview'&&commitmentRaw){const result=buildCommitmentPreview();commitmentPreview={generation,serialized:JSON.stringify(result.additions)};showCommitmentPreview(result);return}
if(b.id==='commitment-import-apply'&&commitmentRaw&&commitmentPreview?.generation===generation){const result=buildCommitmentPreview();if(result.error||!result.canApply||JSON.stringify(result.additions)!==commitmentPreview.serialized){commitmentPreview={generation,serialized:JSON.stringify(result.additions)};showCommitmentPreview(result);notify('Calendar or commitments changed. Review again.');return}try{state.planner=validatePlannerSettings({...getSettings(state.planner),commitments:result.merged});save();commitmentDialog().close();resetCommitmentImport();render();notify(result.additions.length+' busy intervals added')}catch{notify('Could not apply calendar import. Existing commitments preserved.')}return}
if(b.id==='csv-map-open'){resetCsvMap();$('#csv-map-dialog').showModal();return}if(b.id==='manual-open'){
 manualPreview=null;
 $('#manual-source').innerHTML=MANUAL_IMPORT_SOURCES.map(s=>'<option>'+esc(s)+'</option>').join('');
 $('#manual-text').value='';$('#manual-file').value='';$('#manual-results').replaceChildren();
 $('#manual-apply').disabled=true;$('#manual-dialog').showModal();return
}
if(b.id==='manual-close'){$('#manual-dialog').close();manualPreview=null;return}
if(b.id==='manual-preview'){
 const raw=$('#manual-text').value,source=$('#manual-source').value;
 const p=parseManualImport(raw,{source,existingTasks:state.tasks});
 manualPreview={raw,source,generation};
 const conflicts=p.duplicates.filter(row=>row.status==='conflict').length;
 const summary=p.tasks.length+' ready · '+p.errors.length+' errors · '+(p.duplicates.length-conflicts)+' duplicates · '+conflicts+' conflicts';
 const items=p.rows.map(row=>{
   const t=row.task;
   const details=t?[t.title,t.course,t.due+' '+(t.dueTime?t.dueTime+' local':'all day'),t.minutes+' min','Priority '+t.priority].join(' · '):'';
   return '<li>'+[('Line '+row.line),row.status,details,row.message].filter(Boolean).map(esc).join(' · ')+'</li>';
 });
 for(const e of p.errors)if(!p.rows.some(r=>r.line===e.line&&r.status==='invalid'))items.push('<li>'+esc(e.message)+'</li>');
 $('#manual-results').innerHTML='<p>'+esc(source)+' · '+summary+'</p><ul>'+items.join('')+'</ul>';
 $('#manual-apply').disabled=!p.tasks.length||state.tasks.length+p.tasks.length>500;
 return
}
if(b.id==='manual-apply'&&manualPreview&&manualPreview.generation===generation){
 const p=parseManualImport(manualPreview.raw,{source:manualPreview.source,existingTasks:state.tasks});
 if(!p.tasks.length||state.tasks.length+p.tasks.length>500){notify('Nothing to add, or workspace exceeds 500 assignments.');return}
 state.tasks.push(...p.tasks);save();manualPreview=null;$('#manual-dialog').close();render();notify(p.tasks.length+' assignments imported locally.');return
}
if(b.id==='cloud-read'){await manualReadCloud();return}if(b.id==='cloud-save'){await manualSaveCloud();return}if(b.id==='cloud-replace'){resolveCloud(false);return}if(b.id==='cloud-merge'){resolveCloud(true);return}if(b.id==='guest-import'&&account){const guest=readGuest(localStorage,blank);const m=mergeWorkspace(state,{...guest,profiles:{}});if(m.state.tasks.length>500){notify('Guest copy exceeds 500 assignments.');return}if(confirm('Copy '+m.added+' guest tasks to this account? '+m.conflicts+' matching IDs stay unchanged. Guest copy remains separate.')){state=m.state;save();render();notify(m.added+' guest tasks copied. '+(autoSync.status().enabled?'Automatic sync may upload these tasks.':'Save to cloud when ready.'))}return}
if(b.id==='sign-out'||b.id==='profile-logout'){await logout();return}
if(b.id==='calendar-disconnect'){try{const r=await fetch('/api/calendar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({disconnect:true})});if(!r.ok)throw Error();calendar=await r.json();render();notify('Disconnected locally. Existing calendar events remain.')}catch{notify('Could not disconnect. Try again.')}return}
if(b.id==='calendar-preview'){
 const blocks=previewBlocks(getPlan().schedule);
 if(!blocks.length){notify('No scheduled study blocks to export.');return}
 if(blocks.length>49){notify('Too many study blocks in this plan. Reduce workload or export .ics.');return}
 pendingCalendar={confirmed:true,zone:Intl.DateTimeFormat().resolvedOptions().timeZone,blocks,createCalendar:!calendar.hasCalendar};
 $('#calendar-summary').textContent=blocks.length+' blocks · '+pendingCalendar.zone+' · '+(calendar.hasCalendar?'Existing dedicated study calendar':'A new dedicated study calendar will be created');
 $('#calendar-items').innerHTML=blocks.map(x=>'<li>'+esc(dateLabel(x.date))+' · '+esc(x.start)+'–'+esc(x.end)+' · '+esc(x.title)+'</li>').join('');
 $('#calendar-review').showModal();return
}
if(b.id==='calendar-cancel'){$('#calendar-review').close();pendingCalendar=null;return}
if(b.id==='calendar-confirm'&&pendingCalendar){
 b.disabled=true;b.textContent='Exporting…';try{const r=await fetch('/api/calendar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pendingCalendar)});const data=await r.json();if(!r.ok)throw Error(data.error||'Export failed');$('#calendar-review').close();pendingCalendar=null;notify(data.inserted+' added, '+data.existing+' already present'+(data.failed||data.unattempted?' · '+data.failed+' failed, '+data.unattempted+' unattempted. Inspect before retry.':''));await refreshCalendar();}catch(err){notify(err.message||'Export did not complete. Check calendar before retrying.')}finally{b.disabled=false;b.textContent='Confirm and add blocks'}return
}
if(b.id==='calendar-download'){download(ics(getPlan().schedule),'study-plan.ics','text/calendar');notify('Calendar plan exported')}
if(b.id==='export-data'){try{download(exportBackup(state,validateWorkspace),'academic-workspace.json','application/json')}catch(error){notify(error.message)}return}
if(b.id==='backup-open'){resetBackup();$('#backup-dialog').showModal();return}
if(b.id==='backup-close'){$('#backup-dialog').close();resetBackup();return}
if(b.id==='backup-preview'&&backupRaw){try{const candidate=backupCandidate();backupReview={generation,mode:candidate.mode,baseline:JSON.stringify(state),candidate:JSON.stringify(candidate.workspace)};showBackupCandidate(candidate)}catch(error){backupReview=null;$('#backup-results').textContent=error.message;$('#backup-apply').disabled=true}return}
if(b.id==='backup-apply'&&backupReview?.generation===generation&&backupRaw){try{if(cloud.busy){notify('Wait for cloud operations to finish before restoring.');return}const candidate=backupCandidate();if(backupReview.baseline!==JSON.stringify(state)||backupReview.mode!==candidate.mode||backupReview.candidate!==JSON.stringify(candidate.workspace)){backupReview=null;$('#backup-results').textContent='Workspace or restore choices changed. Review again.';$('#backup-apply').disabled=true;return}if(candidate.mode==='replace'&&!confirm('Replace the current local workspace with this backup? Export your current workspace first if you want to keep a copy.'))return;if(account){autoSync.pauseForReview('Backup restored locally; explicit cloud save required');record.manualSaveRequired=true}state=candidate.workspace;save();$('#backup-dialog').close();resetBackup();render();notify('Backup restored locally. '+(account?'Save to cloud explicitly when ready.':''))}catch(error){notify(error.message)}return}
if(b.id==='reset-demo'&&confirm('Clear this workspace’s local assignments and estimate history? If automatic sync is on, this change may also upload to cloud; otherwise cloud is unchanged until you explicitly save.')){state={tasks:[],profiles:{},capacity:120};save();render();notify('Workspace cleared')}
});
document.addEventListener('input',e=>{if(e.target.id==='manual-text'){manualPreview=null;$('#manual-apply').disabled=true}});
document.addEventListener('change',async e=>{
 if(e.target.id==='backup-mode'){backupReview=null;$('#backup-apply').disabled=true;$('#backup-results').textContent='Review again to apply the chosen restore mode.';return}
 if(e.target.id==='backup-file'){const file=e.target.files[0],g=generation;backupRaw=null;backupReview=null;$('#backup-preview').disabled=true;$('#backup-apply').disabled=true;if(!file)return;if(file.size>1e6){notify('Choose a JSON backup under 1 MB.');return}try{const raw=await file.text();if(g!==generation||!$('#backup-dialog').open)return;backupRaw=raw;$('#backup-preview').disabled=false;$('#backup-results').textContent='File ready. Review restore.'}catch{notify('Could not read the backup file.')}return}
 if(e.target.id==='auto-sync-toggle'){if(account)autoSync.setEnabled(e.target.checked);return}
 if(e.target.id==='capacity'){state.capacity=Math.min(420,Math.max(0,Math.round(Number(e.target.value)||0)));save();render()}
 if(e.target.id==='manual-source'){manualPreview=null;$('#manual-apply').disabled=true}
 if(e.target.id==='commitment-all-day'){commitmentPreview=null;$('#commitment-import-apply').disabled=true;$('#commitment-import-results').textContent='Preview again to apply the current options.';return}
 if(e.target.id==='commitment-import-file'){const file=e.target.files[0],g=generation;commitmentRaw=null;commitmentPreview=null;$('#commitment-import-preview').disabled=true;$('#commitment-import-apply').disabled=true;if(!file)return;if(file.size>2e6){notify('Choose an .ics file under 2 MB.');return}try{const raw=await file.text();if(g!==generation||!commitmentDialog().open)return;commitmentRaw=raw;$('#commitment-import-preview').disabled=false;$('#commitment-import-results').textContent='File ready. Select Preview busy times.'}catch{notify('Could not read the calendar file.')}return}
 if(e.target.id==='manual-file'){
  const f=e.target.files[0],g=generation;
  manualPreview=null;$('#manual-apply').disabled=true;$('#manual-results').replaceChildren();$('#manual-text').value='';
  if(!f)return;
  if(f.size>1e6){$('#manual-results').textContent='Choose a CSV/TSV file under 1 MB.';return}
  try{
   const raw=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
   if(g!==generation||!$('#manual-dialog').open||f!==$('#manual-file').files[0]||$('#manual-text').value)return;
   $('#manual-text').value=raw;
  }catch{if(f===$('#manual-file').files[0])$('#manual-results').textContent='Could not read the file. Use UTF-8 CSV or TSV.'}
  return
 }
 if(e.target.id==='ics-import'){const file=e.target.files[0],g=generation,source=$('#ics-source').value;if(!file)return;if(file.size>2e6){notify('Choose a calendar file under 2 MB.');return}try{const raw=await file.text();if(g!==generation||view!=='connections')return;const incoming=parseCanvasCalendar(raw,{source});const m=mergeCalendarImports(state.tasks,incoming);if(!m.added&&!m.updated){notify('No new calendar changes found.');return}if(confirm('Add '+m.added+' calendar items and review '+m.updated+' source metadata/due-date updates? Your estimates, completion, and edited titles/dates remain. '+(m.overflow?m.overflow+' rows exceed the workspace limit.':''))&&g===generation){state.tasks=m.tasks;save();render();notify(m.added+' added, '+m.updated+' updated.')}}catch{notify('Could not read that calendar file.')}}
});
$('#add').disabled=true;$('#content').textContent='Loading workspace.';
async function start(){let verifiedGuest=false;try{const r=await fetch('/api/auth-session',{cache:'no-store'});if(r.ok){auth=await r.json();verifiedGuest=auth.configured===true&&auth.user===null}}catch{}finally{switchAccount(auth.user);booting=false;$('#add').disabled=false;persist();render();refreshCalendar();if(verifiedGuest)mountVisitAnalytics('academic-command-center-zeta.vercel.app',{eligible:()=>!booting&&!account&&!auth.user&&view==='today'})}}
async function refreshCalendar(){const g=generation;try{const r=await fetch('/api/calendar',{cache:'no-store'});if(r.ok){const v=await r.json();if(g!==generation)return;calendar=v;if(view==='planner'||view==='connections')render()}}catch{}} start();
let identityChecking=false;
async function checkIdentity(){if(booting||identityChecking||signingOut)return;identityChecking=true;const checkedGeneration=generation;try{const r=await fetch('/api/auth-session',{cache:'no-store'});if(!r.ok)return;const v=await r.json();if(signingOut||generation!==checkedGeneration)return;if((v.user?.workspaceKey||null)!==account){auth=v;calendar={configured:false,connected:false,hasCalendar:false};switchAccount(v.user);render();refreshCalendar()}}catch{}finally{identityChecking=false}}
window.addEventListener('online',()=>autoSync.setOnline(true));window.addEventListener('offline',()=>autoSync.setOnline(false));
window.addEventListener('pageshow',e=>{if(e.persisted)checkIdentity()});document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')checkIdentity()});
document.addEventListener('submit',e=>{
 if(e.target.id==='override-form'){e.preventDefault();const f=Object.fromEntries(new FormData(e.target));const s=getSettings(state.planner);try{const key=f.key==='date'?f.date:f.key;state.planner=validatePlannerSettings({...s,availabilityOverrides:editAvailability(s.availabilityOverrides||{},key,f.operation,{start:f.start,end:f.end})});save();render();notify('Custom availability saved')}catch(error){notify(error.message)}return}
 if(e.target.id==='planner-settings'){e.preventDefault();const f=Object.fromEntries(new FormData(e.target));try{state.planner=validatePlannerSettings({...getSettings(state.planner),...f,blockMinutes:Number(f.blockMinutes)});save();render();notify('Availability saved')}catch{notify('Choose valid study windows with the end after the start.')}}
 if(e.target.id==='commitment-form'){e.preventDefault();const f=Object.fromEntries(new FormData(e.target));const s=getSettings(state.planner);try{state.planner=validatePlannerSettings({...s,commitments:[...s.commitments,f]});save();render();notify('Commitment added')}catch{notify('Choose a valid commitment date and time.')}}
});
commitmentDialog().addEventListener('close',resetCommitmentImport);

$('#backup-dialog').addEventListener('close',resetBackup);
