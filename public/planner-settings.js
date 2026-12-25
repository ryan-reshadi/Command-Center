import {validateAvailabilityOverrides} from './availability-overrides.js';
export const defaultSettings=()=>({weekdayStart:'16:00',weekdayEnd:'21:00',weekendStart:'10:00',weekendEnd:'16:00',blockMinutes:45,commitments:[],availabilityOverrides:{}});
const clock=(s)=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export function validatePlannerSettings(s){
 if(!s||!clock(s.weekdayStart)||!clock(s.weekdayEnd)||!clock(s.weekendStart)||!clock(s.weekendEnd)||s.weekdayEnd<=s.weekdayStart||s.weekendEnd<=s.weekendStart||![25,45,60].includes(s.blockMinutes)||!Array.isArray(s.commitments)||s.commitments.length>100)throw Error('Invalid planner settings');
 const commitments=s.commitments.map(c=>{if(!c||!day(c.date)||!clock(c.start)||!clock(c.end)||c.end<=c.start)throw Error('Invalid commitment');return {date:c.date,start:c.start,end:c.end}});
 return {weekdayStart:s.weekdayStart,weekdayEnd:s.weekdayEnd,weekendStart:s.weekendStart,weekendEnd:s.weekendEnd,blockMinutes:s.blockMinutes,commitments,...(s.availabilityOverrides!==undefined?{availabilityOverrides:validateAvailabilityOverrides(s.availabilityOverrides)}:{})}
}
export function getSettings(value){try{return validatePlannerSettings(value)}catch{return defaultSettings()}}
export function plannerAvailability(settings){return {...Object.fromEntries(Array.from({length:7},(_,d)=>[d,[{start:d===0||d===6?settings.weekendStart:settings.weekdayStart,end:d===0||d===6?settings.weekendEnd:settings.weekdayEnd}]])),...validateAvailabilityOverrides(settings.availabilityOverrides||{})}}
export function previewBlocks(schedule){return schedule.flatMap(d=>d.blocks.map(b=>({id:b.id,title:b.title,date:d.date,start:b.start,end:b.end})))}
