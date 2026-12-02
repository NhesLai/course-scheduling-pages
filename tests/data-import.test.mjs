import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {demoState,clone,validateState,audit,placedPeriods} from '../src/engine.js';
import {createYearState,backupRecords} from '../src/workspace.js';
import {syncCurriculum} from '../src/management.js';
import {createXlsx} from '../src/xlsx.js';
import {readImportFile,parseImportTables} from '../src/spreadsheet-reader.js';
import {planDataImport} from '../src/data-import.js';
import {resolveTeacher,teacherLabel} from '../src/teacher-identity.js';
import {allocationView} from '../src/admin-views.js';
import {importPreview} from '../src/import-view.js';
const row=(data,number=2)=>({...data,source:'匯入 第 '+number+' 列'});
const file=(name,bytes)=>({name,size:bytes.byteLength,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});

test('the downloadable Excel template reads both sheets with typed teacher identifiers',async()=>{
  const data=await readImportFile(file('範例.xlsx',await readFile(new URL('../templates/teachers-classes-template.xlsx',import.meta.url))));
  assert.equal(data.teachers.length,3);assert.equal(data.classes.length,2);
  assert.equal(data.teachers[0].code,'T001');assert.equal(data.classes[0].homeroomCode,'T001');
  const original=demoState(),before=clone(original);
  const result=planDataImport(original,data);
  assert.deepEqual(original,before);
  assert.equal(result.next.classes.find(c=>c.name==='一年1班').homeroomTeacherId,'t0');
  assert.equal(result.next.classes.find(c=>c.name==='五年1班').homeroomTeacherId,'t2');
  assert.equal(result.next.teachers.find(t=>t.id==='t0').code,'T001');
  assert.equal(result.report.removedLocked,1);assert.equal(audit(result.next).length,0);
});

test('Excel and UTF-8 CSV keep 001 as text, resolve homerooms and update the existing teacher ID',async()=>{
  const headers=['教師編號','教師姓名','導師年級','導師班級','任教科目','導師授課科目'];
  const data=await readImportFile(file('教師.xlsx',createXlsx(headers,[['001','林怡君',5,'五年1班','國語文','國語文']],'教師')));
  assert.equal(data.teachers[0].code,'001');
  const result=planDataImport(demoState(),data);
  assert.equal(result.next.teachers.find(t=>t.code==='001').id,'t0');
  assert.equal(result.next.classes[0].homeroomTeacherId,'t0');
  assert.equal(result.report.removedLessons,0);
  const csv=new TextEncoder().encode('\ufeff教師編號,教師姓名,任教科目\r\n001,林怡君,"國語文、數學"\r\n');
  const parsed=await readImportFile(file('教師.csv',csv));
  assert.equal(parsed.teachers[0].code,'001');assert.equal(parsed.teachers[0].subjects,'國語文、數學');
});

test('importing identifiers and qualifications keeps placed courses, unavailable slots and hour settings',()=>{
  const original=demoState();original.teachers[0].baseHours=14;
  original.teachers[0].reductions=[{id:'reduction',reason:'行政工作',hours:2}];
  const result=planDataImport(original,{teachers:[row({code:'001',name:'林怡君',subjects:'國語文、音樂'})]});
  assert.deepEqual(result.next.lessons,original.lessons);
  assert.deepEqual(result.next.teachers[0].unavailable,original.teachers[0].unavailable);
  assert.deepEqual(result.next.teachers[0].reductions,original.teachers[0].reductions);
  assert.equal(result.next.teachers[0].baseHours,14);assert.equal(result.next.teachers.length,8);
  const again=planDataImport(result.next,{teachers:[row({code:'001',name:'林怡君',subjects:'國語文、音樂'})]});
  assert.equal(again.report.addedTeachers,0);assert.equal(again.report.updatedTeachers,0);
});

test('a class file can create the homeroom teacher and carry subjects into later curriculum generation',()=>{
  const original=createYearState(116);
  const result=planDataImport(original,{classes:[row({name:'101',grade:'一年級',homeroomCode:'001',homeroomName:'陳小禾',homeroomSubjects:'國語文、數學'})]});
  const c=result.next.classes[0],t=result.next.teachers[0];
  assert.equal(c.name,'101');assert.equal(c.grade,1);assert.equal(c.homeroomTeacherId,t.id);
  assert.equal(c.homeroomSubjectIds.length,2);assert.equal(result.next.assignments.length,0);
  assert.equal(result.report.notes.length,2);
  const state=clone(result.next);
  const chinese=state.subjects.find(s=>s.name==='國語文');
  state.curriculum=[{grade:1,subjectId:chinese.id,hours:1.5,halfWeek:'even'}];
  const generated=syncCurriculum(state,1).next;
  assert.equal(generated.assignments.length,2);
  assert.ok(generated.assignments.every(a=>a.teacherId===t.id));
  assert.equal(generated.assignments.find(a=>a.week==='even').hours,1);
});

test('an explicit homeroom subject change returns only affected lessons and preserves existing hours and rooms',()=>{
  const original=demoState();
  const result=planDataImport(original,{classes:[row({name:'五年1班',grade:'5',homeroomName:'王雅婷',homeroomSubjects:'國語文'})]});
  const before=original.assignments.find(a=>a.id==='a0_0'),after=result.next.assignments.find(a=>a.id===before.id);
  assert.deepEqual({...after,teacherId:before.teacherId},before);
  assert.equal(after.teacherId,'t2');assert.equal(result.report.removedLessons,1);assert.equal(result.report.removedLocked,1);
  assert.deepEqual(result.next.lessons,original.lessons.filter(l=>l.assignmentId!=='a0_0'));
  assert.equal(placedPeriods(result.next),placedPeriods(original)-1);
  assert.match(importPreview(result,115,'老師.xlsx'),/已鎖定課程/);
});

test('conflicting homerooms, repeated codes, unknown codes and incorrect grade data fail atomically',()=>{
  const original=demoState(),before=clone(original);
  for(const data of [
    {teachers:[row({code:'001',name:'甲'}),row({code:'００１',name:'乙'},3)]},
    {teachers:[row({name:'甲',homeroomGrade:'5',homeroomClass:'五年1班'})],classes:[row({name:'五年1班',grade:'5',homeroomName:'乙'})]},
    {classes:[row({name:'五年1班',grade:'5',homeroomCode:'does-not-exist'})]},
    {classes:[row({name:'新班',grade:'7'})]},
    {classes:[row({name:'五年1班',grade:'5',homeroomName:'林怡君'}),row({name:'五年2班',grade:'5',homeroomName:'林怡君'},3)]},
  ])assert.throws(()=>planDataImport(original,data));
  assert.deepEqual(original,before);
});

test('class references cannot silently rename a teacher whose code belongs to another name',()=>{
  const original=demoState();original.teachers[0].code='001';original.teachers[1].code='002';
  assert.throws(()=>planDataImport(original,{classes:[row({name:'五年1班',homeroomCode:'001',homeroomName:'陳柏宇'})]}),/不同教師|不一致/);
  assert.throws(()=>planDataImport(original,{classes:[row({name:'五年1班',homeroomCode:'999',homeroomName:'林怡君'})]}),/既有教師編號/);
});

test('names, codes and subject metadata survive multi-year backup, D1 normalization and year rollover',()=>{
  const source=planDataImport(demoState(),{teachers:[row({name:'林怡君',code:'001',subjects:'國語文、數學',homeroomGrade:'5',homeroomClass:'五年1班',homeroomSubjects:'國語文'})]}).next;
  const next=createYearState(116,source,true);
  const imported=backupRecords({workspaceVersion:2,years:[{state:source,versions:[]},{state:next,versions:[]}]});
  assert.equal(imported[0].state.teachers[0].code,'001');assert.deepEqual(imported[1].state.teachers[0].subjectIds,source.teachers[0].subjectIds);
  assert.deepEqual(imported[0].state.classes[0].homeroomSubjectIds,source.classes[0].homeroomSubjectIds);
  assert.equal(next.lessons.length,0);
  const bad=clone(source);bad.teachers[1].code='００１';assert.throws(()=>validateState(bad),/教師編號不可重複/);
  const broken=clone(source);broken.teachers[0].subjectIds=['missing'];assert.throws(()=>validateState(broken),/科目引用/);
});

test('the teacher picker resolves codes and names, clears ambiguous input and escapes imported text',()=>{
  const state=demoState();state.teachers[0].code='001';state.teachers[1].code='T002';
  assert.equal(resolveTeacher(state.teachers,'００１').id,'t0');
  assert.equal(resolveTeacher(state.teachers,'t002').id,'t1');
  assert.equal(resolveTeacher(state.teachers,'陳柏宇').id,'t1');
  assert.equal(resolveTeacher(state.teachers,'001 林怡君').id,'t0');
  assert.equal(resolveTeacher(state.teachers,'nothing'),null);
  assert.equal(resolveTeacher([{id:'a',name:'王一'},{id:'b',name:'王二'}],'王'),null);
  assert.equal(teacherLabel(state.teachers[0]),'001 林怡君');
  const html=allocationView(state,2,'s0','t0',5,false,'001');
  assert.match(html,/輸入教師編號或姓名/);assert.match(html,/001 林怡君/);
  const preview=importPreview({report:{addedTeachers:1,updatedTeachers:0,addedClasses:0,updatedClasses:0,addedSubjects:0,homeroomChanges:0,addedAssignments:0,assignmentChanges:0,removedLessons:0,notes:[]},rows:[{type:'教師',name:'<script>alert(1)</script>',action:'新增',detail:''}]},115,'<img>.xlsx');
  assert.ok(!preview.includes('<script>'));assert.match(preview,/&lt;script&gt;/);
});

test('worksheet header errors, formulas, unsupported files and oversized archives are rejected',async()=>{
  assert.throws(()=>parseImportTables([{name:'教師',rows:[['教師編號','姓名','教師姓名'],['001','甲','甲']]}]),/欄位重複/);
  assert.throws(()=>parseImportTables([{name:'教師',rows:[['教師姓名'],['甲']],formulaRows:new Set([1])}]),/含公式/);
  assert.throws(()=>parseImportTables([{name:'工作表',rows:[['未知欄位'],['甲']]}]),/找不到/);
  await assert.rejects(readImportFile({name:'data.xls',size:1}),/xlsx/);
  await assert.rejects(readImportFile({name:'data.xlsx',size:11*1024*1024}),/10 MB/);
});
