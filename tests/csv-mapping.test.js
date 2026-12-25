import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectCsvMapping,mapCsvImport} from '../public/csv-mapping.js';
import {parseManualImport} from '../public/manual-import.js';
test('Notion arbitrary headers quoted multiline, optional fields, no extra columns imported',()=>{
 const data='Name,Class,Deadline,Time,Minutes,Priority,ID,Private notes\n"Read, ""A""\nnow",Physics,2027-02-01,17:30,40,3,n1,secret';
 const o={source:'Notion',mapping:{title:0,course:1,due:2,due_time:3,minutes:4,priority:5,external_id:6}};
 assert.deepEqual(inspectCsvMapping(data).headers[0],{index:0,label:'Name'});
 const r=mapCsvImport(data,o);
 assert.equal(r.tasks.length,1);assert.equal(r.tasks[0].source,'Notion');assert.equal(r.tasks[0].dueTime,'17:30:00');assert.equal(r.tasks[0].title,'Read, "A" now');
 assert.equal(r.tasks[0].minutes,40);assert.equal(r.tasks[0].id,'metadata:Notion:id:n1');assert.ok(!JSON.stringify(r).includes('secret'));
 assert.equal(parseManualImport(r.csv,{source:'Manual'}).tasks.length,1);
});
test('Todoist explicit type and reversed priority conversion; filter notes and reject recurrence',()=>{
 const data='TYPE,CONTENT,DATE,PRIORITY,DURATION\ntask,Top,2027-02-01,1,40\nsection,Chapter,2027-02-02,2,50\nnote,Private note,2027-02-03,3,25\ntask,Low,2027-02-04,4,30\ntask,Recurring,every day,2,30';
 const r=mapCsvImport(data,{source:'Todoist',mapping:{type:0,title:1,due:2,priority:3,minutes:4},priorityFormat:'todoist',defaultCourse:'Math'});
 assert.deepEqual(r.tasks.map(t=>[t.title,t.priority]),[['Top',3],['Low',1]]);assert.equal(r.skipped,2);assert.equal(r.errors.length,1);
});
test('date ambiguity explicit and date validation',()=>{
 const raw='task,date\nQuiz,2/3/2027\nBad,31/2/2027';
 const o={mapping:{title:0,due:1},defaultCourse:'Science'};
 assert.equal(mapCsvImport(raw,o).tasks.length,0);
 assert.equal(mapCsvImport(raw,{...o,dateFormat:'us'}).tasks[0].due,'2027-02-03');
 assert.equal(mapCsvImport(raw,{...o,dateFormat:'dmy'}).tasks[0].due,'2027-03-02');
 assert.equal(mapCsvImport(raw,{...o,dateFormat:'dmy'}).errors.length,1);
});
test('TSV and semicolon sources, duplicate headers identified by index',()=>{
 const raw='Name\tName\tDue\nIgnore\tUse this\t2027-02-03';
 const t=inspectCsvMapping(raw,{delimiter:'\t'});assert.equal(t.headers[0].label,t.headers[1].label);
 assert.equal(mapCsvImport(raw,{delimiter:'\t',mapping:{title:1,due:2},defaultCourse:'Math'}).tasks[0].title,'Use this');
 assert.equal(mapCsvImport('A;B\nQuiz;2027-02-03',{delimiter:';',mapping:{title:0,due:1},defaultCourse:'Math'}).tasks.length,1);
});
test('source-scoped external IDs and repeated imports; preserve existing fields',()=>{
 const raw='A,B,C\nQuiz,2027-02-03,id1',o={mapping:{title:0,due:1,external_id:2},defaultCourse:'Math',source:'Notion'};
 const original=mapCsvImport(raw,o).tasks[0];original.done=true;
 const duplicate=mapCsvImport(raw,{...o,existingTasks:[original]});
 assert.equal(duplicate.duplicates.length,1);assert.equal(duplicate.tasks.length,0);assert.equal(original.done,true);
 assert.equal(mapCsvImport(raw,{...o,source:'Todoist',existingTasks:[original]}).tasks.length,1);
});
test('blank title/date skip, row width mismatches invalid, malformed syntax is fatal',()=>{
 const o={mapping:{title:0,due:1},defaultCourse:'Math'};
 const r=mapCsvImport('A,B\n,2027-01-01\nTask,\nWrong,2027-01-01,extra\nGood,2027-01-01',o);
 assert.equal(r.skipped,2);assert.equal(r.errors.length,1);assert.equal(r.tasks.length,1);
 const bad=mapCsvImport('A,B\nGood,2027-01-01\n"bad',o);assert.ok(bad.error);assert.equal(bad.tasks.length,0);
});
test('invalid mappings, bounded data, default course required',()=>{
 for(const mapping of [{title:0,due:0},{title:0,due:9},{title:0},{title:0,due:1,unknown:0}])
  assert.ok(mapCsvImport('A,B\nQuiz,2027-01-01',{mapping,defaultCourse:'Math'}).error);
 assert.ok(mapCsvImport('A,B\nQuiz,2027-01-01',{mapping:{title:0,due:1}}).error);
 assert.ok(inspectCsvMapping('A,B\n'+'T,2027-01-01\n'.repeat(501)).error);
 assert.ok(inspectCsvMapping('X'.repeat(1000001)).error);
 assert.ok(inspectCsvMapping('X,'.repeat(101)+'X').error);
});
