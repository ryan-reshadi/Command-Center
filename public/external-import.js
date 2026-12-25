import {mergeCalendarImports} from './core.js';
import {validateWorkspace} from './workspace-schema.js';
import {deadline} from './deadlines.js';
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
function button(text,fn,primary=false){const b=node('button',text,primary?'primary':'');b.type='button';b.addEventListener('click',fn);return b}
const key=s=>s&&[s.account,s.generation].join('|');
const dateLabel=t=>{const d=deadline(t);return d.due+(d.dueTime?' '+d.dueTime:' (date only)')};
export function validateExternalItems(items,source){
 if(!Array.isArray(items)||items.length>500)throw Error('Invalid preview');
 const tasks=items.map(x=>x?.task);
 // Use the exact workspace validator; reject malformed source provenance and arbitrary IDs.
 const cleaned=validateWorkspace({tasks,profiles:{},capacity:120}).tasks;
 return cleaned.map((task,i)=>{
  if(task.source!==source||!/^direct:[a-z-]+:[a-f0-9]{64}$/.test(task.id)||!task.sourceUid||!task.sourceTitle||task.sourceDue!==task.due||task.sourceTitle!==task.title||task.done||task.minutes!==30||task.priority!==2)throw Error('Invalid import row');
  return {task,basis:typeof items[i].basis==='string'?items[i].basis.slice(0,100):''};
 });
}
export function createExternalImport(options,context,apply,notify,fetcher=fetch){
 const {source,endpoint,authPath,groupLabel,description,failureKey,setupLabel}=options;
 let dialog,controller=null,sequence=0,openOwner=null,preview=null,currentStatus=null,statusOwner=null,statusPromise=null;
 const API=async(action,fields={},signal)=>{
  const response=await fetcher(endpoint,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...fields}),signal});
  const body=await response.json().catch(()=>({}));if(!response.ok)throw Error(typeof body.error==='string'?body.error:'Could not read provider data.');return body;
 };
 function clearPreview(){preview=null;if(!dialog)return;dialog.results.replaceChildren();dialog.summary.textContent='';dialog.apply.disabled=true;dialog.selectAll.hidden=dialog.selectNone.hidden=true;}
 function invalidate(){sequence++;controller?.abort();controller=null;clearPreview()}
 const alive=(owner,n)=>dialog?.root.open&&owner===key(context())&&n===sequence;
 function ensureDialog(){
  if(dialog)return;
  const root=node('dialog');root.setAttribute('aria-label','Review '+source+' import');
  const head=node('div',undefined,'dialog-head'),heading=node('h2','Review '+source+' import');
  head.append(heading,button('Close',()=>root.close()));root.append(head,node('p',description),node('p','Selected dated assignments are added locally. Re-import updates unchanged source title/deadline fields only. Existing completion, course, estimates and edited deadlines/titles stay unchanged. No provider records are edited.'));
  const group=node('select');group.setAttribute('aria-label',groupLabel);group.disabled=true;
  const groupField=node('label',groupLabel);groupField.append(group);root.append(groupField);
  const read=button('Preview '+groupLabel.toLowerCase(),loadPreview);read.disabled=true;root.append(read);
  const status=node('p',undefined,'sub');status.setAttribute('role','status');status.setAttribute('aria-live','polite');root.append(status);
  const summary=node('p');summary.setAttribute('role','status');summary.setAttribute('aria-live','polite');root.append(summary);
  const controls=node('div',undefined,'controls'),selectAll=button('Select all changes',()=>selectEvery(true)),selectNone=button('Select none',()=>selectEvery(false));selectAll.hidden=selectNone.hidden=true;controls.append(selectAll,selectNone);root.append(controls);
  const results=node('div',undefined,'csv-map-results');results.setAttribute('aria-label',source+' preview');root.append(results);
  const bottom=node('div',undefined,'controls'),applyButton=button('Apply selected changes locally',applyPreview,true);applyButton.disabled=true;bottom.append(button('Cancel',()=>root.close()),applyButton);root.append(bottom);
  dialog={root,group,read,status,summary,selectAll,selectNone,results,apply:applyButton};
  group.addEventListener('change',()=>{invalidate();read.disabled=!group.value;status.textContent='Choose Preview to read this group.'});
  results.addEventListener('change',updateSelection);
  root.addEventListener('close',()=>{if(root.open)return;invalidate();openOwner=null;group.replaceChildren();group.disabled=true;read.disabled=true;status.textContent=''});
  document.body.append(root);
 }
 function selectEvery(value){for(const c of dialog.results.querySelectorAll('input[type=checkbox]'))c.checked=value;updateSelection()}
 function selected(){return [...dialog.results.querySelectorAll('input:checked')].map(c=>preview?.changes[Number(c.dataset.index)]?.task).filter(Boolean)}
 function updateSelection(){
  if(!preview)return;
  const picked=selected(),m=mergeCalendarImports(context().tasks,picked);
  dialog.summary.textContent=preview.summary+' | '+picked.length+' selected: '+m.added+' new, '+m.updated+' updates'+(m.overflow?' | Workspace limit reached; deselect some new rows.':'');
  dialog.apply.disabled=!picked.length||!!m.overflow||!(m.added||m.updated);
 }
 async function open(){
  const c=context();if(!c.account||c.busy)return;ensureDialog();invalidate();openOwner=key(c);dialog.group.replaceChildren();dialog.root.showModal();dialog.status.textContent='Reading available '+groupLabel.toLowerCase()+'s...';dialog.group.disabled=true;dialog.read.disabled=true;
  const n=sequence,owner=openOwner;controller=new AbortController();
  try{const r=await API('groups',{},controller.signal);if(!alive(owner,n))return;
   if(!Array.isArray(r.groups)||r.groups.length>500)throw Error('Invalid list response');
   const placeholder=node('option','Select '+groupLabel.toLowerCase());placeholder.value='';dialog.group.replaceChildren(placeholder);
   for(const group of r.groups){if(typeof group?.id!=='string'||typeof group.title!=='string')continue;const option=node('option',group.title);option.value=group.id;dialog.group.append(option)}
   dialog.group.disabled=dialog.group.options.length<2;dialog.read.disabled=true;dialog.status.textContent=(dialog.group.disabled?'No available '+groupLabel.toLowerCase()+'s.':'Choose one '+groupLabel.toLowerCase()+' to read its assignments.')+(r.truncated?' Provider list was capped; some groups may not be shown.':'');
  }catch(error){if(alive(owner,n))dialog.status.textContent=error.message}
 }
 async function loadPreview(){
  if(!dialog||!dialog.group.value||openOwner!==key(context()))return;
  invalidate();const owner=openOwner,n=sequence,groupId=dialog.group.value;controller=new AbortController();dialog.read.disabled=true;dialog.status.textContent='Reading dated items; nothing has changed locally.';
  try{const result=await API('preview',{groupId},controller.signal);if(!alive(owner,n))return;
   const items=validateExternalItems(result.items,source),old=context().tasks,changes=[];let unchanged=0,overflow=0;
   for(const item of items){
    const m=mergeCalendarImports(old,[item.task]);
    if(m.overflow){overflow++;continue}if(!(m.updated||m.added)){unchanged++;continue}
    const prior=old.find(t=>t.id===item.task.id),effective=m.tasks.find(t=>t.id===item.task.id);
    changes.push({...item,effective,prior});
   }
   preview={owner,baseline:JSON.stringify(old),changes,summary:changes.length+' changes, '+unchanged+' already unchanged, '+(Number(result.skipped)||0)+' skipped, '+(Number(result.duplicates)||0)+' duplicate'+(overflow?' | '+overflow+' new rows have no workspace space.':'')+(result.truncated?' | Provider result capped.':'')};
   for(const [i,item] of changes.entries()){
    const label=node('label',undefined,'csv-map-row'),check=node('input');check.type='checkbox';check.checked=true;check.dataset.index=String(i);check.setAttribute('aria-label','Select '+item.effective.title);label.append(check);
    const wrap=node('div'),title=node('strong',(item.prior?'Update: ':'New: ')+item.effective.title),detail=node('small',item.effective.course+' | '+dateLabel(item.effective)+(item.basis?' | '+item.basis:''));
    wrap.append(title,detail);
    if(item.prior)wrap.append(node('small','Previously: '+item.prior.title+' | '+dateLabel(item.prior)+(item.effective.title!==item.task.title||dateLabel(item.effective)!==dateLabel(item.task)?' | Local edits retained':'')+'; provider: '+item.task.title+' | '+dateLabel(item.task)));
    label.append(wrap);dialog.results.append(label);
   }
   dialog.selectAll.hidden=dialog.selectNone.hidden=!changes.length;dialog.status.textContent='Review exactly what will be imported. Existing source imports from calendar/CSV have different identity namespaces.';updateSelection();
  }catch(error){if(alive(owner,n))dialog.status.textContent=error.message}
  finally{if(alive(owner,n))dialog.read.disabled=!dialog.group.value}
 }
 function applyPreview(){
  const c=context();if(!preview||preview.owner!==key(c)||!dialog?.root.open)return;if(c.busy){dialog.status.textContent='Wait for the workspace operation to finish.';return}
  if(preview.baseline!==JSON.stringify(c.tasks)){clearPreview();dialog.status.textContent='Workspace changed. Preview again.';return}
  const picked=selected(),m=mergeCalendarImports(c.tasks,picked);if(!picked.length||m.overflow||!(m.added||m.updated))return;
  try{apply(m.tasks,preview.owner);dialog.root.close();notify(m.added+' added, '+m.updated+' updated locally. Save to cloud explicitly when ready.')}
  catch(error){dialog.status.textContent=error.message}
 }
 function display(card,c,status){
  if(!card.isConnected)return;const block=node('div'),title=node('h3',source+' direct import');
  const message=!c.account?'Sign in to connect this optional read-only source.':status===null?'Checking integration setup.':!status.configured?setupLabel:status.connected?'Temporarily connected; read selected '+groupLabel.toLowerCase()+' only when you request a preview.':'Connect separately. Only authorized assignment metadata is read.';
  block.append(title,node('p',message));const controls=node('div',undefined,'controls');card.replaceChildren(block,controls);
  if(new URLSearchParams(location.search).get(failureKey)==='failed')block.append(node('p','Authorization did not complete. Retry or check setup.'));
  if(c.account&&status?.configured){
   if(status.connected){
    controls.append(button('Review '+source+' import',open),button('Disconnect '+source,async()=>{
      const owner=key(context());try{const r=await API('disconnect');if(owner!==key(context()))return;currentStatus=r;statusOwner=owner;display(card,context(),r);notify(source+' disconnected for this browser session.')}
      catch(error){if(owner===key(context()))notify(error.message)}
    }));
   } else {const a=node('a','Connect '+source);a.href=authPath;controls.append(a)}
  }
 }
 function mount(container){
  const c=context(),owner=key(c),card=node('div',undefined,'connection');container.append(card);
  if(!c.account){statusOwner=null;currentStatus=null;display(card,c,null);return}
  if(statusOwner!==owner){statusOwner=owner;currentStatus=null;statusPromise=null;}
  display(card,c,currentStatus);
  // Status is local-session metadata only, no provider reads.
  if(!statusPromise&&!currentStatus)statusPromise=fetcher(endpoint,{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
  if(statusPromise){const pending=statusPromise;pending.then(status=>{if(owner!==key(context())||statusOwner!==owner)return;if(statusPromise===pending){currentStatus=status||{configured:false,connected:false};statusPromise=null}display(card,context(),currentStatus)})}
 }
 return {mount};
}
