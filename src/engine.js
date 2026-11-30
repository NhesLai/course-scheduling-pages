// SPDX-License-Identifier: AGPL-3.0-only
// Browser-only scheduling domain. All placements use these same hard constraints.
export const WEEK = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
export const COLORS = ['#5679b1', '#b78345', '#648e74', '#ae7291', '#8182b5', '#4d969a', '#b46d60', '#7d8c4c'];
export const uid = () => globalThis.crypto.randomUUID();
export const clone = value => structuredClone(value);
export function emptyState() {
  return { version: 1, settings: { school: '我的學校', semester: '新學期', days: 5, periods: 7, breakAfter: 4 }, teachers: [], classes: [], subjects: [], rooms: [], assignments: [], lessons: [] };
}
export const entity = (state, type, id) => state[type].find(x => x.id === id);
export const assignedPeriods = (state, id) => state.lessons.filter(x => x.assignmentId === id).reduce((n, x) => n + entity(state, 'assignments', id).block, 0);
export const totalPeriods = state => state.assignments.reduce((n, x) => n + x.hours, 0);
export const placedPeriods = state => state.lessons.reduce((n, x) => n + (entity(state, 'assignments', x.assignmentId)?.block || 0), 0);
export function lessonLabel(state, lesson) {
  const a = entity(state, 'assignments', lesson.assignmentId);
  return `${entity(state, 'classes', a.classId)?.name}・${entity(state, 'subjects', a.subjectId)?.name}`;
}
export function placementErrors(state, assignment, day, period, ignoreId = null, lessons = state.lessons) {
  const errors = new Set();
  const { days, periods, breakAfter } = state.settings;
  const end = period + assignment.block - 1;
  if (!Number.isInteger(day) || !Number.isInteger(period) || day < 0 || day >= days || period < 0 || end >= periods) return ['超出可排課的節次'];
  if (breakAfter > 0 && period < breakAfter && end >= breakAfter) errors.add('連堂不能跨越午休／分隔線');
  for (const [type, id, label] of [['teachers', assignment.teacherId, '教師'], ['classes', assignment.classId, '班級'], ['rooms', assignment.roomId, '場地']]) {
    if (!id) continue;
    const resource = entity(state, type, id);
    for (let p = period; p <= end; p++) if (resource?.unavailable.includes(`${day}:${p}`)) errors.add(`${label}「${resource.name}」此時段不可排課`);
  }
  let daily = assignment.block;
  for (const lesson of lessons) {
    if (lesson.id === ignoreId || lesson.day !== day) continue;
    const other = entity(state, 'assignments', lesson.assignmentId);
    if (!other) continue;
    if (other.classId === assignment.classId && other.subjectId === assignment.subjectId) daily += other.block;
    if (lesson.period > end || lesson.period + other.block - 1 < period) continue;
    if (other.classId === assignment.classId) errors.add(`班級「${entity(state, 'classes', other.classId)?.name}」同時有其他課程`);
    if (other.teacherId === assignment.teacherId) errors.add(`教師「${entity(state, 'teachers', other.teacherId)?.name}」衝堂`);
    if (assignment.roomId && other.roomId === assignment.roomId) errors.add(`場地「${entity(state, 'rooms', other.roomId)?.name}」衝堂`);
  }
  const limit = entity(state, 'subjects', assignment.subjectId)?.maxPerDay || periods;
  if (daily > limit) errors.add(`同班同科每日最多 ${limit} 節`);
  return [...errors];
}
export function audit(state) {
  const issues = [];
  for (const a of state.assignments) {
    const n = assignedPeriods(state, a.id);
    if (n > a.hours) issues.push(`${lessonLabel(state, { assignmentId: a.id })}超過每週節數`);
  }
  for (const l of state.lessons) {
    const a = entity(state, 'assignments', l.assignmentId);
    const errors = placementErrors(state, a, l.day, l.period, l.id);
    for (const error of errors) issues.push(`${lessonLabel(state, l)}（${WEEK[l.day]}第 ${l.period + 1} 節）：${error}`);
  }
  return [...new Set(issues)];
}
export function validateState(input) {
  const fail = message => { throw new Error(message); };
  if (!input || input.version !== 1) fail('不支援的備份格式，請使用本網站匯出的 JSON 備份。');
  const text = (v, label) => {
    if (typeof v !== 'string' || !v.trim() || v.length > 100) fail(`${label}必須為 1–100 字。`);
    return v.trim();
  };
  const int = (v, min, max, label) => {
    if (!Number.isInteger(v) || v < min || v > max) fail(`${label}必須是 ${min}–${max} 的整數。`);
    return v;
  };
  const id = v => { if (typeof v !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(v)) fail('資料識別碼不正確。'); return v; };
  const s = input.settings || {};
  const state = emptyState();
  state.settings = { school: text(s.school, '校名'), semester: text(s.semester, '學期'), days: int(s.days, 1, 7, '每週天數'), periods: int(s.periods, 1, 12, '每日節數'), breakAfter: int(s.breakAfter, 0, s.periods, '分隔節次') };
  const arrays = { teachers: 500, classes: 200, subjects: 100, rooms: 200, assignments: 3000, lessons: 6000 };
  for (const [key, max] of Object.entries(arrays)) {
    if (!Array.isArray(input[key]) || input[key].length > max) fail(`${key}資料格式錯誤或筆數過多。`);
    const seen = new Set();
    state[key] = input[key].map(row => {
      if (!row || typeof row !== 'object') fail('資料列格式錯誤。');
      const rowId = id(row.id);
      if (seen.has(rowId)) fail('資料包含重複的識別碼。');
      seen.add(rowId);
      if (key === 'assignments') return { id: rowId, classId: id(row.classId), teacherId: id(row.teacherId), subjectId: id(row.subjectId), roomId: row.roomId ? id(row.roomId) : '', hours: int(row.hours, 1, 84, '每週節數'), block: int(row.block, 1, 3, '連堂節數') };
      if (key === 'lessons') {
        if (typeof row.locked !== 'boolean') fail('課程鎖定狀態不正確。');
        return { id: rowId, assignmentId: id(row.assignmentId), day: int(row.day, 0, s.days - 1, '星期'), period: int(row.period, 0, s.periods - 1, '節次'), locked: row.locked };
      }
      const result = { id: rowId, name: text(row.name, '名稱') };
      if (key === 'subjects') {
        if (typeof row.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(row.color)) fail('科目顏色格式錯誤。');
        return { ...result, color: row.color, maxPerDay: int(row.maxPerDay, 1, 12, '同科每日上限') };
      }
      if (!Array.isArray(row.unavailable) || row.unavailable.length > 84) fail('不可排時段格式錯誤。');
      result.unavailable = [...new Set(row.unavailable.map(v => {
        if (typeof v !== 'string' || !/^[0-6]:(?:[0-9]|1[01])$/.test(v)) fail('不可排時段格式錯誤。');
        const [d, p] = v.split(':').map(Number);
        if (d >= s.days || p >= s.periods) fail('不可排時段超出學期設定。');
        return v;
      }))];
      return result;
    });
    if (!['assignments', 'lessons'].includes(key) && new Set(state[key].map(x => x.name)).size !== state[key].length) fail('相同類別的名稱不可重複。');
  }
  for (const a of state.assignments) {
    for (const [type, value] of [['classes', a.classId], ['teachers', a.teacherId], ['subjects', a.subjectId], ['rooms', a.roomId]]) if (value && !entity(state, type, value)) fail('配課引用了不存在的基礎資料。');
    if (a.hours % a.block !== 0) fail('每週節數必須能被連堂節數整除。');
    if (a.block > entity(state, 'subjects', a.subjectId).maxPerDay) fail('連堂節數超過科目每日上限。');
  }
  for (const l of state.lessons) if (!entity(state, 'assignments', l.assignmentId)) fail('課表引用了不存在的配課。');
  const issues = audit(state);
  if (issues.length) fail(`資料含有衝突：${issues[0]}`);
  return state;
}
export function preflight(state) {
  const issues = [];
  const { days, periods } = state.settings;
  for (const [type, key, label] of [['classes', 'classId', '班級'], ['teachers', 'teacherId', '教師'], ['rooms', 'roomId', '場地']]) {
    for (const r of state[type]) {
      const hours = state.assignments.filter(a => a[key] === r.id).reduce((n, a) => n + a.hours, 0);
      const available = days * periods - r.unavailable.length;
      if (hours > available) issues.push(`${label}「${r.name}」需要 ${hours} 節，只有 ${available} 個可用節次。`);
    }
  }
  const subjectHours = new Map();
  for (const a of state.assignments) {
    const key = `${a.classId}/${a.subjectId}`;
    subjectHours.set(key, (subjectHours.get(key) || 0) + a.hours);
  }
  for (const [key, hours] of subjectHours) {
    const [c, s] = key.split('/');
    const subject = entity(state, 'subjects', s);
    if (hours > days * subject.maxPerDay) issues.push(`${entity(state, 'classes', c).name} ${subject.name}每週 ${hours} 節超過每日上限可容納的節數。`);
  }
  return [...audit(state), ...issues];
}
export function demoState() {
  const s = emptyState();
  s.settings = { school: '青禾國中・示範資料', semester: '115 學年度 第 1 學期', days: 5, periods: 7, breakAfter: 4 };
  s.classes = ['七年一班', '七年二班', '七年三班'].map((name, i) => ({ id: `c${i}`, name, unavailable: [] }));
  s.teachers = ['林怡君', '陳柏宇', '王雅婷', '李承恩', '張子晴', '吳家豪', '許佳穎', '黃宇軒'].map((name, i) => ({ id: `t${i}`, name, unavailable: i === 0 ? ['2:5', '2:6'] : [] }));
  s.subjects = ['國文', '英語', '數學', '自然', '社會', '體育', '藝術', '綜合'].map((name, i) => ({ id: `s${i}`, name, color: COLORS[i], maxPerDay: 2 }));
  s.rooms = [{ id: 'r0', name: '自然實驗室', unavailable: [] }, { id: 'r1', name: '操場', unavailable: [] }];
  for (let c = 0; c < 3; c++) for (let i = 0; i < 8; i++) s.assignments.push({ id: `a${c}_${i}`, classId: `c${c}`, teacherId: `t${i}`, subjectId: `s${i}`, roomId: i === 3 ? 'r0' : i === 5 ? 'r1' : '', hours: [5, 5, 5, 4, 5, 2, 2, 2][i], block: i === 3 ? 2 : 1 });
  for (const [a, d, p] of [['a0_0', 0, 0], ['a0_1', 0, 1], ['a0_2', 1, 0], ['a1_0', 0, 1], ['a2_0', 0, 2]]) s.lessons.push({ id: uid(), assignmentId: a, day: d, period: p, locked: a === 'a0_0' });
  return s;
}
