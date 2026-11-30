import {test} from 'node:test';
import assert from 'node:assert/strict';
import {demoState,validateState,placedPeriods,entity} from '../src/engine.js';
import {teacherLoad,teacherReport,syncCurriculum,assignSubjectTeacher,fillHomeroom} from '../src/management.js';
import {backupRecords} from '../src/workspace.js';
import {createXlsx} from '../src/xlsx.js';

test('1.5 curriculum hours split into a weekly lesson and an alternating lesson',()=>{
 const s=demoState();s.assignments=[];s.lessons=[];s.curriculum=[{grade:5,subjectId:s.subjects[0].id,hours:1.5,halfWeek:'even'}];
 const result=syncCurriculum(s,5);
 assert.equal(result.next.assignments.length,6);
 for(const c of s.classes){const aa=result.next.assignments.filter(a=>a.classId===c.id);assert.deepEqual(aa.map(a=>[a.hours,a.week]),[[1,'both'],[1,'even']]);}
 assert.doesNotThrow(()=>validateState(result.next));
});
test('adding missing requirements preserves source variations; explicit overwrite removes affected placements',()=>{
 const s=demoState();s.curriculum=[{grade:5,subjectId:'s0',hours:4,halfWeek:'odd'}];
 const gentle=syncCurriculum(s,5,false);assert.equal(gentle.changed,0);assert.equal(placedPeriods(gentle.next),placedPeriods(s));
 const explicit=syncCurriculum(s,5,true);assert.equal(explicit.changed,3);assert.equal(explicit.removed,3);assert.equal(explicit.next.assignments.find(a=>a.classId==='c0'&&a.subjectId==='s0').hours,4);
 assert.doesNotThrow(()=>validateState(explicit.next));
});
test('subject-teacher changes affect only selected classes and return their scheduled lessons to pending',()=>{
 const s=demoState();const r=assignSubjectTeacher(s,'t1','s0',['c0']);
 assert.equal(entity(r.next,'assignments','a0_0').teacherId,'t1');assert.equal(entity(r.next,'assignments','a1_0').teacherId,'t0');assert.equal(r.removed,1);
 assert.doesNotThrow(()=>validateState(r.next));
});
test('homeroom bulk assignment fills only unassigned courses and reports missing homerooms',()=>{
 const s=demoState();s.lessons=[];s.classes[0].homeroomTeacherId='t4';s.assignments[0].teacherId='';s.assignments[8].teacherId='';
 const r=fillHomeroom(s);assert.equal(r.filled,1);assert.equal(r.missing,1);assert.equal(r.next.assignments[0].teacherId,'t4');assert.equal(r.next.assignments[1].teacherId,'t1');
});
test('teacher load uses 14/19 defaults, adds reduction reasons, and reconciles both overtime categories',()=>{
 const s=demoState();s.classes[0].homeroomTeacherId='t0';
 const t=s.teachers[0];assert.equal(teacherLoad(s,t.id).base,14);assert.equal(teacherLoad(s,'t1').base,19);
 assert.equal(teacherLoad(s,t.id).entries.length,0);assert.equal(teacherLoad(s,t.id).unallocated,1);
 t.reductions=[{id:'reduction',reason:'行政減課',hours:2}];
 t.overtimeConfigured=true;t.overtime=[{id:'moe',category:'moe',reason:'一般授課超鐘點',hours:2},{id:'project',category:'project',reason:'專案課程授課',hours:1}];
 const x=teacherLoad(s,t.id);assert.equal(x.teaching,15);assert.equal(x.required,12);assert.equal(x.overtime,3);assert.equal(x.unallocated,0);
 const row=teacherReport(s).rows[0];assert.equal(row[11],2);assert.equal(row[13],1);assert.match(row[8],/行政減課/);
});
test('published timetable versions survive a multi-year JSON backup',()=>{
 const s=demoState(),input={workspaceVersion:2,years:[{state:s,versions:[{id:'v1',name:'First version',at:'2026-11-30T00:00:00Z',status:'published',state:s}]}]};
 const r=backupRecords(input);assert.equal(r[0].versions[0].status,'published');assert.equal(r[0].versions[0].state.lessons.length,5);
});
test('Excel export is a ZIP/OOXML workbook and stores formula-like user text as text',()=>{
 const bytes=createXlsx(['教師','節數'],[['=HYPERLINK("bad")',1.5]]);
 assert.equal(new DataView(bytes.buffer).getUint32(0,true),0x04034b50);
 const text=new TextDecoder().decode(bytes);assert.match(text,/xl\/worksheets\/sheet1.xml/);assert.match(text,/<v>1.5<\/v>/);assert.match(text,/t="inlineStr"/);assert.doesNotMatch(text,/<f[ >]/);assert.match(text,/&quot;bad&quot;/);
});
