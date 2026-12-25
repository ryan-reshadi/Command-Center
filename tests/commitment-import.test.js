import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCommitmentImport} from '../public/commitment-import.js';
const wrap=(...events)=>['BEGIN:VCALENDAR','VERSION:2.0',...events.map(e=>'BEGIN:VEVENT\r\nSUMMARY:PRIVATE title\r\n'+e+'\r\nEND:VEVENT'),'END:VCALENDAR'].join('\r\n');
const opts=(other={})=>({zone:'America/Los_Angeles',startDate:'2027-01-01',days:14,...other});
const b=(date,start,end)=>({date,start,end});
test('UTC and foreign IANA zone converted to browser date/time, no title retained',()=>{
 const r=parseCommitmentImport(wrap('DTSTART:20270102T010000Z\r\nDTEND:20270102T023000Z','DTSTART;TZID=America/New_York:20270102T120000\r\nDTEND;TZID=America/New_York:20270102T130000'),opts());
 assert.deepEqual(r.additions,[b('2027-01-01','17:00','18:30'),b('2027-01-02','09:00','10:00')]);assert.ok(r.canApply);
 assert.ok(!JSON.stringify(r).includes('PRIVATE'));assert.equal(r.accepted,2);
});
test('floating time interpreted in chosen zone; seconds conservatively rounded',()=>{
 const r=parseCommitmentImport(wrap('DTSTART:20270101T111530\r\nDTEND:20270101T114501'),opts());
 assert.deepEqual(r.blocks,[b('2027-01-01','11:15','11:46')]);
});
test('multiday and horizon clipped including midnight/end bound',()=>{
 const r=parseCommitmentImport(wrap('DTSTART:20270101T040000Z\r\nDTEND:20270103T090000Z','DTSTART:20270115T010000Z\r\nDTEND:20270115T100000Z'),opts());
 assert.deepEqual(r.blocks,[b('2027-01-01','00:00','23:59'),b('2027-01-02','00:00','23:59'),b('2027-01-03','00:00','01:00'),b('2027-01-14','17:00','23:59')]);
});
test('all day defaults ignored; opt in uses exclusive DTEND',()=>{
 const text=wrap('DTSTART;VALUE=DATE:20270102\r\nDTEND;VALUE=DATE:20270104');
 assert.equal(parseCommitmentImport(text,opts()).skipped.allDay,1);
 assert.deepEqual(parseCommitmentImport(text,opts({includeAllDay:true})).blocks,[b('2027-01-02','00:00','23:59'),b('2027-01-03','00:00','23:59')]);
});
test('safe skip free cancelled recurrence custom timezone, timed no end; counts shown',()=>{
 const base='DTSTART:20270101T150000Z\r\nDTEND:20270101T170000Z';
 const r=parseCommitmentImport(wrap(base+'\r\nTRANSP:TRANSPARENT',base+'\r\nSTATUS:CANCELLED',base+'\r\nRRULE:FREQ=DAILY','DTSTART;TZID=Not/A_Zone:20270101T120000\r\nDTEND;TZID=Not/A_Zone:20270101T130000','DTSTART:20270101T150000Z\r\nDURATION:PT1H'),opts());
 assert.deepEqual(r.skipped,{transparent:1,cancelled:1,recurrence:1,allDay:0,unsupported:1,invalid:1,outside:0});assert.equal(r.canApply,false);
});
test('spring forward converted safely; fall back UTC interval still blocks both wall ranges',()=>{
 const spring=parseCommitmentImport(wrap('DTSTART:20270314T093000Z\r\nDTEND:20270314T103000Z'),opts({startDate:'2027-03-14'}));
 assert.deepEqual(spring.blocks,[b('2027-03-14','01:30','02:00'),b('2027-03-14','03:00','03:30')]);
 const fall=parseCommitmentImport(wrap('DTSTART:20271107T083000Z\r\nDTEND:20271107T093000Z'),opts({startDate:'2027-11-07'}));
 assert.deepEqual(fall.blocks,[b('2027-11-07','01:00','02:00')]);
});
test('ambiguous source fold and nonexistent source gap are not guessed',()=>{
 const spring=parseCommitmentImport(wrap('DTSTART;TZID=America/Los_Angeles:20270314T023000\r\nDTEND;TZID=America/Los_Angeles:20270314T040000'),opts({startDate:'2027-03-14'}));
 assert.equal(spring.skipped.invalid,1);
 const fall=parseCommitmentImport(wrap('DTSTART:20271107T013000\r\nDTEND:20271107T030000'),opts({startDate:'2027-11-07'}));
 assert.equal(fall.skipped.invalid,1);
});
test('dedup union and append only uncovered portions without mutating existing',()=>{
 const existing=[b('2027-01-01','10:30','11:00'),b('2026-12-31','09:00','10:00')],before=structuredClone(existing);
 const raw=wrap('DTSTART:20270101T100000\r\nDTEND:20270101T113000','DTSTART:20270101T103000\r\nDTEND:20270101T120000');
 const r=parseCommitmentImport(raw,opts({existing}));
 assert.deepEqual(r.blocks,[b('2027-01-01','10:00','12:00')]);assert.deepEqual(r.additions,[b('2027-01-01','10:00','10:30'),b('2027-01-01','11:00','12:00')]);assert.deepEqual(existing,before);
 assert.equal(parseCommitmentImport(raw,opts({existing:r.merged})).canApply,false);
});
test('nested alarm fields ignored and folded TZID lines handled',()=>{
 const r=parseCommitmentImport('\ufeff'+wrap('DTSTART;TZID=America/\r\n Los_Angeles:20270101T090000\r\nDTEND:20270101T180000Z\r\nBEGIN:VALARM\r\nDESCRIPTION:PRIVATE alarm\r\nEND:VALARM'),opts());
 assert.deepEqual(r.blocks,[b('2027-01-01','09:00','10:00')]);
});
test('invalid horizon/source/size or exceeding settings limit fails without application',()=>{
 for(const [raw,o] of [['not a calendar',opts()],['X'.repeat(2000001),opts()],[wrap(),opts({days:15})],[wrap(),opts({zone:'wrong'})],[wrap(),opts({existing:[b('2027-01-01','17:00','16:00')]})]]){
  const r=parseCommitmentImport(raw,o);assert.equal(r.canApply,false);assert.ok(r.error);
 }
 const r=parseCommitmentImport(wrap('DTSTART:20270101T100000\r\nDTEND:20270101T120000'),opts({existing:Array.from({length:100},()=>b('2027-01-01','09:00','09:30'))}));
 assert.equal(r.canApply,false);assert.ok(r.error);assert.equal(r.additions.length,1);
});
