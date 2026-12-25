export const guestKey='academic-command-v1';
export const blank=()=>({tasks:[],profiles:{},capacity:120});
export function accountCacheKey(account){if(typeof account!=='string'||!/^[a-f0-9]{64}$/.test(account))throw Error('Invalid account');return 'academic-command-account-v2:'+account}
export function readRecord(storage,key){try{const r=JSON.parse(storage.getItem(key));if(r&&Array.isArray(r.state?.tasks)&&r.state.profiles&&Number.isFinite(r.state.capacity)&&Number.isSafeInteger(r.revision)&&r.revision>=0)return r}catch{}return {state:blank(),revision:0,dirty:false}}
export function readGuest(storage,fallback){try{const r=JSON.parse(storage.getItem(guestKey));if(r&&Array.isArray(r.tasks)&&r.profiles&&Number.isFinite(r.capacity))return r}catch{}return fallback()}
export function mergeWorkspace(primary,secondary){
 const known=new Set(primary.tasks.map(t=>t.id));const tasks=[...primary.tasks];let conflicts=0,added=0;
 for(const t of secondary.tasks){if(known.has(t.id)){conflicts++;continue}known.add(t.id);tasks.push(t);added++}
 return {state:{tasks,profiles:{...secondary.profiles,...primary.profiles},capacity:primary.capacity,...(primary.planner?{planner:primary.planner}:{})},added,conflicts};
}
export function decideCloud(record,remote){
 if(!remote.data)return {type:'empty',revision:remote.revision};
 if(record.dirty&&record.revision!==remote.revision)return {type:'conflict',revision:remote.revision};
 if(record.dirty)return {type:'local',revision:remote.revision};
 return {type:'load',revision:remote.revision,data:remote.data};
}
