/** Local-only backup parsing and preview. No browser APIs, state writes or sync. */
export const BACKUP_FORMAT='academic-command-center-workspace';
export const BACKUP_VERSION=1;
export const MAX_BACKUP_BYTES=1_000_000;
const reserved=new Set(['__proto__','constructor','prototype']);
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o));
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const allowedRoot=new Set(['tasks','profiles','capacity','planner']);
const allowedEnvelope=new Set(['format','version','workspace']);
function safeTree(value){
 const stack=[[value,0]];let nodes=0;
 while(stack.length){const [v,depth]=stack.pop();if(++nodes>50_000||depth>20)throw Error('Backup structure exceeds supported limits.');if(v===null||typeof v!=='object')continue;
  if(!Array.isArray(v)&&!plain(v))throw Error('Unsupported backup object.');
  for(const key of Object.keys(v)){if(reserved.has(key))throw Error('Backup contains a reserved object key.');stack.push([v[key],depth+1])}
 }
}
function validated(value,validate){
 if(typeof validate!=='function')throw Error('Workspace validation unavailable.');
 if(!plain(value)||!own(value,'tasks')||!own(value,'profiles')||!own(value,'capacity')||Object.keys(value).some(k=>!allowedRoot.has(k)))throw Error('This is not a supported workspace backup.');
 safeTree(value);
 if(!Array.isArray(value.tasks)||value.tasks.length>500)throw Error('Backup exceeds the 500-assignment limit or has invalid tasks.');
 const ids=new Set();for(const task of value.tasks){if(!plain(task)||typeof task.id!=='string'||!task.id.trim()||ids.has(task.id))throw Error('Backup contains invalid or duplicate assignment IDs.');ids.add(task.id)}
 let result;try{result=validate(value)}catch{throw Error('Backup workspace contains invalid assignments, estimates or settings.')}
 // The caller provides the same schema validator as cloud storage; canonicalize
 // its result and reject non-JSON or oversized workspace rather than preserving raw keys.
 if(!plain(result)||!Array.isArray(result.tasks)||!plain(result.profiles)||!Number.isInteger(result.capacity))throw Error('Workspace validation unavailable.');
 safeTree(result);let json;try{json=JSON.stringify(result)}catch{throw Error('Workspace cannot be serialized.')}
 if(new TextEncoder().encode(json).byteLength>300_000)throw Error('Workspace exceeds the 300 KB storage limit.');
 return JSON.parse(json);
}
const summary=workspace=>({tasks:workspace.tasks.length,open:workspace.tasks.filter(t=>!t.done).length,completed:workspace.tasks.filter(t=>t.done).length,profiles:Object.keys(workspace.profiles).length,capacity:workspace.capacity,hasPlanner:own(workspace,'planner')});
/**
 * Accepts legacy direct exports and the explicit version-1 envelope.
 * Returns a canonical validated workspace and preview summary, never mutates or persists.
 */
export function parseBackup(raw,validate){
 if(typeof raw!=='string'||new TextEncoder().encode(raw).byteLength>MAX_BACKUP_BYTES)throw Error('Choose a JSON backup under 1 MB.');
 let root;try{root=JSON.parse(raw.replace(/^\uFEFF/,''))}catch{throw Error('Backup is not valid JSON.')}
 if(!plain(root))throw Error('Backup must contain an object.');
 let data=root,format='legacy';
 if(own(root,'format')||own(root,'version')||own(root,'workspace')){
  if(root.format!==BACKUP_FORMAT||root.version!==BACKUP_VERSION||!own(root,'workspace')||Object.keys(root).some(k=>!allowedEnvelope.has(k)))throw Error('Unsupported or foreign backup format.');
  data=root.workspace;format='v1';
 }
 safeTree(root);const workspace=validated(data,validate);return {workspace,format,summary:summary(workspace)};
}
/**
 * Prepare a local candidate; the UI must show the preview and explicitly apply
 * the selected strategy. Merge only new task IDs; all current settings win.
 * Replace intentionally restores the complete backup including settings.
 */
export function previewBackup(current,backup,mode,validate){
 if(!['merge','replace'].includes(mode))throw Error('Choose merge or replace.');
 const before=validated(current,validate),incoming=validated(backup,validate);
 const existingIds=new Set(before.tasks.map(t=>t.id)),backupIds=new Set(incoming.tasks.map(t=>t.id));
 const newTasks=incoming.tasks.filter(t=>!existingIds.has(t.id));
 const matching=incoming.tasks.filter(t=>existingIds.has(t.id));
 const removed=before.tasks.filter(t=>!backupIds.has(t.id));
 const merged={...before,tasks:[...before.tasks,...newTasks]};
 const workspace=validated(mode==='merge'?merged:incoming,validate);
 return {mode,workspace,summary:{before:summary(before),backup:summary(incoming),after:summary(workspace),added:newTasks.length,matching:matching.length,removed:mode==='replace'?removed.length:0,retained:mode==='merge'?before.tasks.length:matching.length,matchingPolicy:mode==='merge'?'keep-current':'restore-backup',settingsPolicy:mode==='merge'?'keep-current':'restore-backup'}};
}
export function exportBackup(workspace,validate){
 const clean=validated(workspace,validate);return JSON.stringify({format:BACKUP_FORMAT,version:BACKUP_VERSION,workspace:clean},null,2);
}
