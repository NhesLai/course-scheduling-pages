import { clone, uid, COLORS, curriculumDomain, validateState, entity } from './engine.js';
import { identityKey, teacherLabel } from './teacher-identity.js';

const list = value => [...new Set(String(value || '').split(/[、,，;；\n]+/).map(x=>x.trim()).filter(Boolean))];
const aliases = { 國語:'國語文', 英語:'英語文', 自然:'自然科學', 生活:'生活課程', 美勞:'視覺藝術' };
const canonicalSubject = value => aliases[value] || value;
function gradeNumber(value, source) {
  const text=String(value??'').normalize('NFKC').trim();
  const match=text.match(/^([一二三四五六1-6])(?:\.0+)?(?:年級|年)?$/);
  if(!match)throw new Error(`${source}：年級請填寫 1–6。`);
  return '一二三四五六'.includes(match[1])?'一二三四五六'.indexOf(match[1])+1:Number(match[1]);
}
export function applyHomeroomSubjects(state, classIds) {
  const next=clone(state),changed=new Set(),notes=[];let added=0;
  for(const c of next.classes.filter(c=>classIds.includes(c.id))){
    if(!c.homeroomTeacherId){if(c.homeroomSubjectIds?.length)notes.push(`${c.name} 尚未設定導師，授課科目會先保留。`);continue;}
    for(const subjectId of c.homeroomSubjectIds||[]){
      let assignments=next.assignments.filter(a=>a.classId===c.id&&a.subjectId===subjectId);
      if(!assignments.length){
        const plan=next.curriculum?.find(r=>r.grade===c.grade&&r.subjectId===subjectId);
        if(!plan?.hours){notes.push(`${c.name}「${entity(next,'subjects',subjectId).name}」尚未設定年級節數，設定後可在配課第一階段建立。`);continue;}
        const base={classId:c.id,teacherId:c.homeroomTeacherId,subjectId,roomId:'',block:1};
        assignments=[];
        if(Math.floor(plan.hours))assignments.push({...base,id:uid(),hours:Math.floor(plan.hours),week:'both'});
        if(plan.hours%1)assignments.push({...base,id:uid(),hours:1,week:plan.halfWeek||'odd'});
        next.assignments.push(...assignments);added+=assignments.length;
      }
      for(const a of assignments)if(a.teacherId!==c.homeroomTeacherId){a.teacherId=c.homeroomTeacherId;changed.add(a.id);}
    }
  }
  const removedLessons=next.lessons.filter(l=>changed.has(l.assignmentId));
  next.lessons=next.lessons.filter(l=>!changed.has(l.assignmentId));
  return {next,added,changed:changed.size,removed:removedLessons.length,removedLocked:removedLessons.filter(l=>l.locked).length,notes};
}
export function planDataImport(state, input) {
  let next=clone(state);
  const teachers=input.teachers||[], classes=input.classes||[];
  const notes=[],intents=new Map(),subjectIntents=new Map(),affected=new Set();
  const originalTeachers=new Map(state.teachers.map(t=>[t.id,t]));
  const originalClasses=new Map(state.classes.map(c=>[c.id,c]));
  const originalSubjects=new Set(state.subjects.map(s=>s.id));
  const findName=(type,name)=>next[type].find(x=>identityKey(x.name)===identityKey(name));
  const subjectIds=(value,source)=>list(value).map(name=>{
    if(name.length>100)throw new Error(`${source}：科目名稱不可超過 100 字。`);
    let subject=findName('subjects',name)||next.subjects.find(s=>identityKey(canonicalSubject(s.name))===identityKey(canonicalSubject(name)));
    if(!subject){subject={id:uid(),name,domain:curriculumDomain(name),maxPerDay:name==='生活課程'?3:2,color:COLORS[next.subjects.length%COLORS.length]};next.subjects.push(subject);}
    return subject.id;
  });
  const ensureClass=(name,grade,source)=>{
    let c=findName('classes',name);
    if(!c){
      if(!grade)throw new Error(`${source}：「${name}」尚未建立，請填寫導師年級或先在班級表建立。`);
      c={id:uid(),name,grade:gradeNumber(grade,source),homeroomTeacherId:'',homeroomSubjectIds:[],unavailable:[]};next.classes.push(c);
    }else if(grade)c.grade=gradeNumber(grade,source);
    return c;
  };
  const upsertTeacher=(code,name,role,source,reference=false)=>{
    code=String(code||'').normalize('NFKC').trim();name=String(name||'').trim();
    const coded=code?next.teachers.find(t=>t.code&&identityKey(t.code)===identityKey(code)):null;
    const named=name?findName('teachers',name):null;
    if(coded&&named&&coded.id!==named.id)throw new Error(`${source}：教師編號與姓名指向不同教師。`);
    if(reference&&coded&&name&&identityKey(coded.name)!==identityKey(name))throw new Error(`${source}：導師姓名與編號「${code}」不一致。`);
    if(reference&&!coded&&named&&code&&named.code&&identityKey(named.code)!==identityKey(code))throw new Error(`${source}：「${name}」的既有教師編號為 ${named.code}，請核對導師編號。`);
    let teacher=coded||named;
    if(!teacher){
      if(!name)throw new Error(`${source}：找不到導師編號「${code}」，請一併填寫導師姓名或先匯入教師表。`);
      teacher={id:uid(),name,code,role:role||'任課',subjectIds:[],unavailable:[],baseHours:null,reductions:[],overtime:[],overtimeConfigured:false};next.teachers.push(teacher);
    }else{
      if(code)teacher.code=code;
      if(name&&!reference)teacher.name=name;
      if(role&&!reference)teacher.role=role;
    }
    return teacher;
  };
  const setIntent=(c,teacher,source)=>{
    const old=intents.get(c.id);
    if(old&&old.teacherId!==teacher.id)throw new Error(`${source}：「${c.name}」在檔案中指定了不同導師，請統一教師與班級兩表。`);
    intents.set(c.id,{teacherId:teacher.id,source});affected.add(c.id);
  };
  const setSubjects=(c,value,source)=>{
    if(!value)return;
    const ids=subjectIds(value,source);
    subjectIntents.set(c.id,[...new Set([...(subjectIntents.get(c.id)||[]),...ids])]);affected.add(c.id);
  };
  const uniqueNames=new Set(),uniqueCodes=new Set();
  for(const row of teachers){
    const name=identityKey(row.name),code=identityKey(row.code);
    if(!name)throw new Error(`${row.source}：請填寫教師姓名。`);
    if(uniqueNames.has(name)||code&&uniqueCodes.has(code))throw new Error(`${row.source}：教師編號或姓名重複，每位教師請填寫一列。`);
    uniqueNames.add(name);if(code)uniqueCodes.add(code);
  }
  const uniqueClasses=new Set();
  for(const row of classes){
    const name=identityKey(row.name);
    if(!name||uniqueClasses.has(name))throw new Error(`${row.source}：班級名稱空白或重複。`);
    uniqueClasses.add(name);ensureClass(row.name,row.grade,row.source);
  }
  for(const row of teachers){
    const teacher=upsertTeacher(row.code,row.name,row.role,row.source);
    if(row.subjects)teacher.subjectIds=[...new Set(subjectIds(row.subjects,row.source))];
    if(row.homeroomClass){
      const c=ensureClass(row.homeroomClass,row.homeroomGrade,row.source);
      setIntent(c,teacher,row.source);setSubjects(c,row.homeroomSubjects,row.source);
      if(!row.role)teacher.role='導師';
    }else if(row.homeroomSubjects)throw new Error(`${row.source}：填寫導師授課科目時，也請填寫導師班級。`);
  }
  for(const row of classes){
    const c=findName('classes',row.name);
    if(row.homeroomCode||row.homeroomName)setIntent(c,upsertTeacher(row.homeroomCode,row.homeroomName,'導師',row.source,true),row.source);
    setSubjects(c,row.homeroomSubjects,row.source);
  }
  const teacherClasses=new Map();
  for(const [classId,intent]of intents){
    if(teacherClasses.has(intent.teacherId)&&teacherClasses.get(intent.teacherId)!==classId)throw new Error(`${intent.source}：同一位導師不可同時指定兩個班級。`);
    teacherClasses.set(intent.teacherId,classId);
  }
  for(const c of next.classes){
    if(c.homeroomTeacherId&&teacherClasses.has(c.homeroomTeacherId)&&teacherClasses.get(c.homeroomTeacherId)!==c.id){
      notes.push(`${teacherLabel(next.teachers.find(t=>t.id===c.homeroomTeacherId))} 改任其他班級導師，${c.name} 的導師將留白。`);c.homeroomTeacherId='';
    }
  }
  for(const [id,intent]of intents)next.classes.find(c=>c.id===id).homeroomTeacherId=intent.teacherId;
  for(const [id,ids]of subjectIntents)next.classes.find(c=>c.id===id).homeroomSubjectIds=ids;
  for(const id of affected){
    const c=next.classes.find(c=>c.id===id),teacher=next.teachers.find(t=>t.id===c.homeroomTeacherId);
    if(teacher)teacher.subjectIds=[...new Set([...(teacher.subjectIds||[]),...(c.homeroomSubjectIds||[])])];
  }
  const allocation=applyHomeroomSubjects(next,[...affected]);next=validateState(allocation.next);
  notes.push(...allocation.notes);
  const changed=(row,old)=>old&&JSON.stringify(row)!==JSON.stringify(old);
  const report={
    addedTeachers:next.teachers.filter(t=>!originalTeachers.has(t.id)).length,
    updatedTeachers:next.teachers.filter(t=>changed(t,originalTeachers.get(t.id))).length,
    addedClasses:next.classes.filter(c=>!originalClasses.has(c.id)).length,
    updatedClasses:next.classes.filter(c=>changed(c,originalClasses.get(c.id))).length,
    addedSubjects:next.subjects.filter(s=>!originalSubjects.has(s.id)).length,
    homeroomChanges:next.classes.filter(c=>c.homeroomTeacherId!==(originalClasses.get(c.id)?.homeroomTeacherId||'')).length,
    addedAssignments:allocation.added,assignmentChanges:allocation.changed,removedLessons:allocation.removed,removedLocked:allocation.removedLocked,
    notes:[...new Set(notes)],
  };
  const rows=[
    ...next.teachers.filter(t=>!originalTeachers.has(t.id)||changed(t,originalTeachers.get(t.id))).map(t=>({type:'教師',name:teacherLabel(t),action:originalTeachers.has(t.id)?'更新':'新增',detail:[t.role,next.classes.filter(c=>c.homeroomTeacherId===t.id).map(c=>c.name).join('、'),t.subjectIds.map(id=>entity(next,'subjects',id).name).join('、')].filter(Boolean).join('；')})),
    ...next.classes.filter(c=>!originalClasses.has(c.id)||changed(c,originalClasses.get(c.id))).map(c=>({type:'班級',name:c.name,action:originalClasses.has(c.id)?'更新':'新增',detail:`${c.grade} 年級；導師：${teacherLabel(entity(next,'teachers',c.homeroomTeacherId))||'未設定'}；${c.homeroomSubjectIds.map(id=>entity(next,'subjects',id).name).join('、')}`})),
  ];
  return {next,report,rows};
}
