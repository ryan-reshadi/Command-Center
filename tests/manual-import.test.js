import test from 'node:test';
import assert from 'node:assert/strict';
import {parseManualImport,normalizeManualDue} from '../public/manual-import.js';

const head='title,course,due,minutes,priority,external_id\n';
test('conflicting external IDs block the whole group in either order, not other tasks',()=>{
 const h=head.trim()+',due_time\n';
 const base='Review,Math,2027-01-09,15,2,study-abc,00:00';
 const good='Other,Art,2027-01-09,15,1,study-xyz,';
 for(const changed of [base.replace('Math','Art'),base.replace('00:00',''),base.replace('15','30'),base.replace('09','10')]){
  for(const rows of [[base,good,base,changed],[changed,good,base,base]]){
   const result=parseManualImport(h+rows.join('\n'),{source:'Manual'});
   assert.deepEqual(result.rows.map(r=>r.status),['conflict','ready','conflict','conflict']);
   assert.deepEqual(result.tasks.map(t=>t.title),['Other']);
   assert.equal(result.tasks[0].dueTime,undefined);
  }
 }
 const first=parseManualImport(h+base+'\n'+base+':00',{source:'Manual'});
 assert.equal(first.tasks.length,1);
 assert.equal(first.duplicates[0].status,'duplicate');
 const saved={...first.tasks[0],done:true};
 const next=parseManualImport(h+base.replace('Math','Art'),{source:'Manual',existingTasks:[saved]});
 assert.equal(next.tasks.length,0);
 assert.equal(next.rows[0].status,'conflict');
 assert.equal(saved.done,true);
 assert.equal(saved.course,'Math');
});
test('CSV quoted commas, CRLF, doubled quote, BOM and null optional fields',()=>{
 const r=parseManualImport('\ufeff'+head.replace('\n','\r\n')+'"Quiz ""B"", Unit 4",Physics,2027-01-06,,,a1\r\n');
 assert.equal(r.format,'csv');assert.equal(r.errors.length,0);
 assert.deepEqual(r.tasks[0],{id:'metadata:AP Classroom:id:a1',title:'Quiz "B", Unit 4',course:'Physics',due:'2027-01-06',minutes:30,priority:2,done:false,source:'AP Classroom',sourceUid:'id:a1',sourceDue:'2027-01-06',sourceTitle:'Quiz "B", Unit 4'});
});
test('TSV detection and US dates',()=>{
 const r=parseManualImport('title\tcourse\tdue\tminutes\tpriority\nProblem Set\tMath\t1/9/2027\t45\t3',{source:'Canvas'});
 assert.equal(r.format,'tsv');assert.equal(r.tasks[0].due,'2027-01-09');assert.equal(r.tasks[0].minutes,45);
});
test('strict date validation including leap years and date-only timezone safety',()=>{
 assert.equal(normalizeManualDue('2028-02-29'),'2028-02-29');
 for(const d of ['2027-02-29','2027-04-31','13/3/2027','1/1/27','2027-1-2','2027-01-01T07:00:00Z','0000-01-01','2027-00-10'])assert.equal(normalizeManualDue(d),null,d);
});
test('preview reports row errors alongside ready records, including quoted line numbers',()=>{
 const r=parseManualImport(head+'"Long\nname",Math,2027-01-09,45,2,a\nBad,Math,2027-02-29,30,2,b\nGood,English,2027-01-11,20,1,c');
 assert.equal(r.tasks.length,2);assert.equal(r.tasks[0].title,'Long name');
 assert.equal(r.errors[0].line,4);assert.deepEqual(r.rows.map(x=>x.status),['ready','invalid','ready']);
});
test('external IDs scoped to source, stable over due changes; preserve existing',()=>{
 const a=parseManualImport(head+'Quiz,Math,2027-01-09,30,2,abc').tasks[0];a.done=true;a.minutes=99;
 const r=parseManualImport(head+'Quiz revised,Math,2027-01-10,60,3,abc',{existingTasks:[a]});
 assert.equal(r.tasks.length,0);assert.equal(r.duplicates.length,1);assert.equal(a.minutes,99);assert.equal(a.done,true);
 assert.equal(parseManualImport(head+'Quiz,Math,2027-01-09,30,2,abc',{source:'Schoology',existingTasks:[a]}).tasks.length,1);
});
test('same-title recurring tasks with differing dates separate; normalized fallback re-import',()=>{
 const r=parseManualImport('title,course,due\nWeekly quiz,Math,2027-01-08\nWeekly quiz,Math,2027-01-15\nweekly quiz, math ,1/8/2027');
 assert.equal(r.tasks.length,2);assert.equal(r.duplicates.length,1);
 assert.equal(parseManualImport('title,course,due\nWeekly quiz,Math,2027-01-08',{existingTasks:r.tasks}).duplicates.length,1);
});
test('malformed syntax is a fatal error and never returns a partial preview',()=>{
 for(const input of [head+'Good,Math,2027-01-08,30,2,a\n"bad',head+'"Bad"z,Math,2027-01-08,30,2,a',head+'Ba"d,Math,2027-01-08,30,2,a']){
  const r=parseManualImport(input);assert.equal(r.tasks.length,0);assert.equal(r.errors.length,1);
 }
});
test('invalid header, dates, durations, priorities, reserved keys and unsafe control characters',()=>{
 for(const input of ['name,course,due\nA,B,2027-01-08','title,course,due,title\nA,B,2027-01-08,C',
 head+'A,Math,2027-01-08,4,2,x',head+'A,Math,2027-01-08,45,4,x',head+'A,__proto__,2027-01-08,45,2,x',
 head+'A\u0000,Math,2027-01-08,45,2,x',head+'A,Math,2027-01-08,4.5,2,x',head+'A,Math,2027-01-08']){
  const r=parseManualImport(input);assert.equal(r.tasks.length,0);assert.equal(r.errors.length,1);
 }
});
test('bounded inputs, no rows, unknown source and malformed type',()=>{
 for(const [raw,options] of [[head+'X'.repeat(1_000_001),{}],[head+'A,Math,2027-01-08,30,2,x\n'.repeat(501),{}],[head,{}],[head+'A,Math,2027-01-08,30,2,x',{source:'Other'}],[null,{}]]){
  const r=parseManualImport(raw,options);assert.equal(r.tasks.length,0);assert.equal(r.errors.length,1);
 }
});
test('literal HTML-looking and formula-like metadata stays inert plain text',()=>{
 const r=parseManualImport('title,course,due\n<img src=x onerror=alert(1)>,=not-a-formula,2027-01-09');
 assert.equal(r.tasks[0].title,'<img src=x onerror=alert(1)>');assert.equal(r.tasks[0].course,'=not-a-formula');
});
