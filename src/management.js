import { clone, entity, uid, weekWeight, defaultSystem } from './engine.js';

export const overtimeCategories = { moe: '教育部超鐘點', project: '專案超鐘點' };
export function updateAssignment(state, input, assignmentId = null) {
  const hours = input.hours, block = input.block;
  if (!Number.isFinite(hours) || hours <= 0 || hours > 35 || !Number.isInteger(hours * 2)) throw new Error('每週平均節數須為 0.5–35，並以 0.5 節為單位。');
  if (hours % 1 && block !== 1) throw new Error('含 0.5 節的課程請使用單節安排。');
  const old = assignmentId && entity(state, 'assignments', assignmentId);
  if (assignmentId && !old) throw new Error('配課資料不存在。');
  const base = { classId: input.classId, teacherId: input.teacherId, subjectId: input.subjectId, roomId: input.roomId || '', block };
  const parts = [];
  if (Math.floor(hours)) parts.push({ ...base, hours: Math.floor(hours), week: 'both' });
  if (hours % 1) parts.push({ ...base, hours: 1, week: old && weekWeight(old) === 0.5 ? old.week : 'odd' });
  parts.forEach((part, index) => { part.id = index === 0 && old ? old.id : uid(); });
  const unchanged = old && parts.length === 1 && ['classId', 'teacherId', 'subjectId', 'roomId', 'block', 'hours', 'week'].every(key => old[key] === parts[0][key]);
  const next = clone(state);
  next.assignments = old ? next.assignments.flatMap(a => a.id === old.id ? parts : [a]) : [...next.assignments, ...parts];
  const removed = old && !unchanged ? next.lessons.filter(l => l.assignmentId === old.id).length : 0;
  if (old && !unchanged) next.lessons = next.lessons.filter(l => l.assignmentId !== old.id);
  return { next, parts, removed };
}
export function teacherLoad(state, teacherId) {
  const teacher = entity(state, 'teachers', teacherId);
  const homerooms = state.classes.filter(c => c.homeroomTeacherId === teacherId);
  const assignments = state.assignments.filter(a => a.teacherId === teacherId);
  const teaching = assignments.reduce((n, a) => n + a.hours * weekWeight(a), 0);
  const config = state.system || defaultSystem();
  const base = teacher.baseHours ?? (homerooms.length || teacher.role === '導師' ? config.homeroomHours : config.subjectHours);
  const reductions = (teacher.reductions || []).reduce((n, r) => n + r.hours, 0);
  const required = Math.max(0, base - reductions), overtime = Math.max(0, teaching - required);
  const entries = teacher.overtimeConfigured ? clone(teacher.overtime || []) : [];
  const allocated = entries.reduce((n, x) => n + x.hours, 0);
  return { teacher, homerooms, assignments, teaching, base, reductions, required, overtime, entries, unallocated: overtime - allocated };
}
export function teacherReport(state) {
  const headers = ['學年度', '教師', '身分', '導師班級', '任教科目', '平均授課節數', '基本節數', '減課節數', '減課事由', '調整後基本節數', '超鐘點合計', '教育部超鐘點', '教育部事由', '專案超鐘點', '專案事由', '待分配節數'];
  const rows = state.teachers.map(t => {
    const x = teacherLoad(state, t.id);
    const hours = category => x.entries.filter(e => e.category === category).reduce((n, e) => n + e.hours, 0);
    const reasons = category => x.entries.filter(e => e.category === category && e.hours).map(e => `${e.reason}（${e.hours} 節）`).join('；');
    const subjects = new Map();
    for (const a of x.assignments) subjects.set(a.subjectId, (subjects.get(a.subjectId) || 0) + a.hours * weekWeight(a));
    return [state.settings.academicYear, t.name, x.homerooms.length ? '導師' : t.role, x.homerooms.map(c => c.name).join('、'), [...subjects].map(([id, n]) => `${entity(state, 'subjects', id).name} ${n}`).join('；'), x.teaching, x.base, x.reductions, (t.reductions || []).map(r => `${r.reason}（${r.hours} 節）`).join('；'), x.required, x.overtime, hours('moe'), reasons('moe'), hours('project'), reasons('project'), x.unallocated];
  });
  return { headers, rows };
}
export function syncCurriculum(state, grade, overwrite = false) {
  const next = clone(state), affected = new Set();
  let added = 0, changed = 0;
  const plan = state.curriculum.filter(r => r.grade === grade);
  for (const c of next.classes.filter(c => c.grade === grade)) {
    for (const r of plan) {
      const old = next.assignments.filter(a => a.classId === c.id && a.subjectId === r.subjectId);
      const existing = old.reduce((n, a) => n + a.hours * weekWeight(a), 0);
      if (existing === r.hours || (old.length && !overwrite)) continue;
      for (const a of old) affected.add(a.id);
      next.assignments = next.assignments.filter(a => !affected.has(a.id));
      const teacherIds = [...new Set(old.map(a => a.teacherId).filter(Boolean))];
      const teacherId = teacherIds.length === 1 ? teacherIds[0] : c.homeroomSubjectIds?.includes(r.subjectId) ? c.homeroomTeacherId : '';
      const whole = Math.floor(r.hours);
      if (whole) next.assignments.push({ id: uid(), classId: c.id, subjectId: r.subjectId, teacherId, roomId: '', hours: whole, block: 1, week: 'both' });
      if (r.hours % 1) next.assignments.push({ id: uid(), classId: c.id, subjectId: r.subjectId, teacherId, roomId: '', hours: 1, block: 1, week: r.halfWeek });
      if (old.length) changed++; else added++;
    }
  }
  const removed = next.lessons.filter(l => affected.has(l.assignmentId)).length;
  next.lessons = next.lessons.filter(l => !affected.has(l.assignmentId));
  return { next, added, changed, removed };
}
export function assignSubjectTeacher(state, teacherId, subjectId, classIds) {
  if (!entity(state, 'teachers', teacherId) || !entity(state, 'subjects', subjectId)) throw new Error('請選擇教師與科目。');
  const next = clone(state), changed = new Set();
  for (const a of next.assignments) if (a.subjectId === subjectId && classIds.includes(a.classId) && a.teacherId !== teacherId) { a.teacherId = teacherId; changed.add(a.id); }
  const removed = next.lessons.filter(l => changed.has(l.assignmentId)).length;
  next.lessons = next.lessons.filter(l => !changed.has(l.assignmentId));
  return { next, changed: changed.size, removed };
}
export function fillHomeroom(state) {
  const next = clone(state); let filled = 0, missing = 0;
  for (const a of next.assignments) if (!a.teacherId) {
    const c = entity(next, 'classes', a.classId);
    if (c.homeroomTeacherId) { a.teacherId = c.homeroomTeacherId; filled++; } else missing++;
  }
  return { next, filled, missing };
}
