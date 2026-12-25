const times=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dates=/^\d{4}-\d{2}-\d{2}$/;
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x)&&[null,Object.prototype].includes(Object.getPrototypeOf(x));
export const DAY_NAMES=Object.freeze(['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']);
export function validAvailabilityKey(key){if(typeof key!=='string')return false;if(/^[0-6]$/.test(key))return true;if(!dates.test(key)||Number(key.slice(0,4))<1000)return false;const date=new Date(key+'T00:00:00Z');return Number.isFinite(+date)&&date.toISOString().slice(0,10)===key}
function validateWindow(w){if(!plain(w)||!times.test(w.start)||!times.test(w.end)||w.end<=w.start)throw Error('Choose start and end times on the same day, with end after start.');return {start:w.start,end:w.end}}
export function validateAvailabilityOverrides(input={}){
 if(!plain(input)||Object.keys(input).length>40)throw Error('Use at most 40 weekday or date overrides.');const result={};
 for(const [key,list] of Object.entries(input)){
  if(!validAvailabilityKey(key)||!Array.isArray(list)||list.length>4)throw Error('Each valid date or weekday supports up to four study windows.');
  const wins=list.map(validateWindow).sort((a,b)=>a.start.localeCompare(b.start));
  for(let i=1;i<wins.length;i++)if(wins[i].start<wins[i-1].end)throw Error('Study windows cannot overlap.');
  result[key]=wins;
 }
 return result;
}
export function editAvailability(overrides,key,operation,window){
 if(!validAvailabilityKey(key))throw Error('Choose a valid day or date.');const result=validateAvailabilityOverrides(overrides);
 if(operation==='restore'){delete result[key];return result}
 if(operation==='off'){result[key]=[];return validateAvailabilityOverrides(result)}
 if(!['replace','add'].includes(operation))throw Error('Unknown availability action.');const w=validateWindow(window);
 result[key]=operation==='replace'?[w]:[...(result[key]||[]),w];return validateAvailabilityOverrides(result);
}
export function formatAvailabilityKey(key){if(/^[0-6]$/.test(key))return DAY_NAMES[Number(key)];return new Date(key+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',year:'numeric'})}
