// SPDX-License-Identifier: AGPL-3.0-only
// Browser-only scheduling domain. All placements use these same hard constraints.
import { identityKey } from './teacher-identity.js';
export const WEEK = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
export const COLORS = ['#5679b1', '#b78345', '#648e74', '#ae7291', '#8182b5', '#4d969a', '#b46d60', '#7d8c4c'];
export const uid = () => globalThis.crypto.randomUUID();
export const clone = value => structuredClone(value);
export const DOMAINS = ['語文', '數學', '生活課程', '社會', '自然科學', '藝術', '綜合活動', '健康與體育', '彈性學習課程'];
export const WEEK_TYPES = { both: '每週', odd: '單週', even: '雙週' };
export const weekMatches = (assignment, week) => !assignment.week || assignment.week === 'both' || assignment.week === week;
export const weeksOverlap = (a, b) => !a.week || !b.week || a.week === 'both' || b.week === 'both' || a.week === b.week;
export const weekWeight = a => a.week && a.week !== 'both' ? 0.5 : 1;
export function lessonAssignment(state, lesson) {
  const assignment = entity(state, 'assignments', lesson.assignmentId);
  return lesson.week ? { ...assignment, week: lesson.week } : assignment;
}
// Half-period requirements are flexible until placed. Use the free half of the
// class slot, starting with odd weeks when both halves are empty.
export function placementAssignment(state, assignment, day, period, lessonId = null) {
  if (weekWeight(assignment) === 1) return assignment;
  const previous = lessonId && entity(state, 'lessons', lessonId);
  if (previous && previous.day === day && previous.period === period) return lessonAssignment(state, previous);
  const occupied = new Set();
  for (const lesson of state.lessons) {
    if (lesson.id === lessonId || lesson.day !== day) continue;
    const other = lessonAssignment(state, lesson);
    if (other.classId !== assignment.classId || lesson.period >= period + assignment.block || lesson.period + other.block <= period) continue;
    for (const week of ['odd', 'even']) if (weekMatches(other, week)) occupied.add(week);
  }
  return { ...assignment, week: occupied.has('odd') && !occupied.has('even') ? 'even' : 'odd' };
}
export function placeLesson(state, assignmentId, day, period, lessonId = null) {
  const original = entity(state, 'assignments', assignmentId);
  if (!original) throw new Error('配課資料不存在。');
  const previous = lessonId && entity(state, 'lessons', lessonId);
  if (lessonId && (!previous || previous.assignmentId !== assignmentId)) throw new Error('課表資料不存在或不符。');
  if (previous?.locked) throw new Error('此課程已鎖定，請先解鎖。');
  if (!previous && assignedPeriods(state, assignmentId) + original.block > original.hours) throw new Error('這門課已安排完畢。');
  const assignment = placementAssignment(state, original, day, period, lessonId);
  const errors = placementErrors(state, assignment, day, period, lessonId);
  if (errors.length) throw new Error(errors.join('；'));
  const next = clone(state);
  const lesson = previous ? entity(next, 'lessons', lessonId) : { id: uid(), assignmentId, locked: false };
  Object.assign(lesson, { day, period });
  if (weekWeight(original) === 0.5) lesson.week = assignment.week;
  if (!previous) next.lessons.push(lesson);
  return next;
}
export function academicYearToday(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric' }).formatToParts(date);
  const year = Number(parts.find(p => p.type === 'year').value), month = Number(parts.find(p => p.type === 'month').value);
  return year - 1911 - (month < 8 ? 1 : 0);
}
export const yearRange = year => `${year}/8/1–${year + 1}/7/31`;
export const defaultSystem = () => ({ homeroomHours: 14, subjectHours: 19, overtimeReasons: { moe: ['一般授課超鐘點', '課務支援'], project: ['專案課程授課', '校訂計畫課程'] } });
export const curriculumDomain = name => ({ '國語文': '語文', '國語': '語文', '英語文': '語文', '英語': '語文', '本土語文': '語文', '臺灣手語': '語文', '新住民語文': '語文', '數學': '數學', '生活課程': '生活課程', '生活': '生活課程', '社會': '社會', '自然科學': '自然科學', '自然': '自然科學', '藝術': '藝術', '音樂': '藝術', '視覺藝術': '藝術', '表演藝術': '藝術', '綜合活動': '綜合活動', '健康': '健康與體育', '體育': '健康與體育', '健康與體育': '健康與體育' })[name] || '彈性學習課程';
export function elementarySubjects() {
  return ['國語文', '本土語文', '臺灣手語', '新住民語文', '英語文', '數學', '生活課程', '社會', '自然科學', '藝術', '音樂', '視覺藝術', '表演藝術', '綜合活動', '健康', '體育', '彈性學習課程'].map((name, i) => ({ id: uid(), name, domain: curriculumDomain(name), color: COLORS[i % COLORS.length], maxPerDay: name === '生活課程' ? 3 : 2 }));
}
export function emptyState() {
  const year = academicYearToday();
  return { version: 1, settings: { school: '我的學校', semester: `${year} 學年度 第 1 學期`, academicYear: year, schoolSystem: 'elementary', days: 5, periods: 7, breakAfter: 4 }, teachers: [], classes: [], subjects: [], rooms: [], assignments: [], lessons: [] };
}
export function inferCurriculum(state) {
  const rows = [];
  for (let grade = 1; grade <= 6; grade++) {
    const classes = state.classes.filter(c => c.grade === grade);
    let halfIndex = 0;
    for (const subject of state.subjects) {
      const counts = new Map();
      for (const c of classes) {
        const hours = state.assignments.filter(a => a.classId === c.id && a.subjectId === subject.id).reduce((n, a) => n + a.hours * weekWeight(a), 0);
        counts.set(hours, (counts.get(hours) || 0) + 1);
      }
      const hours = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 0;
      rows.push({ grade, subjectId: subject.id, hours, halfWeek: hours % 1 ? (halfIndex++ % 2 ? 'even' : 'odd') : 'odd' });
    }
  }
  return rows;
}
const indexes = new WeakMap();
export function entity(state, type, id) {
  const rows = state[type];
  let cached = indexes.get(rows);
  if (!cached || cached.size !== rows.length) { cached = new Map(rows.map(r => [r.id, r])); indexes.set(rows, cached); }
  return cached.get(id);
}
export const assignedPeriods = (state, id) => state.lessons.filter(x => x.assignmentId === id).reduce((n, x) => n + entity(state, 'assignments', id).block, 0);
export const totalPeriods = state => state.assignments.reduce((n, x) => n + x.hours * weekWeight(x), 0);
export const placedPeriods = state => state.lessons.reduce((n, x) => { const a = entity(state, 'assignments', x.assignmentId); return n + (a ? a.block * weekWeight(a) : 0); }, 0);
export function lessonLabel(state, lesson) {
  const a = entity(state, 'assignments', lesson.assignmentId);
  return `${entity(state, 'classes', a.classId)?.name}・${entity(state, 'subjects', a.subjectId)?.name}`;
}
export function placementErrors(state, assignment, day, period, ignoreId = null, lessons = state.lessons) {
  if (!assignment.teacherId) return ['請先在配課管理指定授課教師'];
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
  const daily = { odd: assignment.block, even: assignment.block };
  for (const lesson of lessons) {
    if (lesson.id === ignoreId || lesson.day !== day) continue;
    const other = lessonAssignment(state, lesson);
    if (!other || !weeksOverlap(assignment, other)) continue;
    if (other.classId === assignment.classId && other.subjectId === assignment.subjectId) for (const week of ['odd', 'even']) if (weekMatches(other, week)) daily[week] += other.block;
    if (lesson.period > end || lesson.period + other.block - 1 < period) continue;
    if (other.classId === assignment.classId) errors.add(`班級「${entity(state, 'classes', other.classId)?.name}」同時有其他課程`);
    if (other.teacherId === assignment.teacherId) errors.add(`教師「${entity(state, 'teachers', other.teacherId)?.name}」衝堂`);
    if (assignment.roomId && other.roomId === assignment.roomId) errors.add(`場地「${entity(state, 'rooms', other.roomId)?.name}」衝堂`);
  }
  const limit = entity(state, 'subjects', assignment.subjectId)?.maxPerDay || periods;
  if (['odd', 'even'].some(w => weekMatches(assignment, w) && daily[w] > limit)) errors.add(`同班同科每日最多 ${limit} 節`);
  return [...errors];
}
export function audit(state) {
  const issues = [];
  for (const a of state.assignments) {
    const n = assignedPeriods(state, a.id);
    if (n > a.hours) issues.push(`${lessonLabel(state, { assignmentId: a.id })}超過每週節數`);
  }
  for (const l of state.lessons) {
    const a = lessonAssignment(state, l);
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
  const academicYear = s.academicYear ?? (Number(s.semester?.match(/^(\d{3})/)?.[1]) || academicYearToday());
  state.settings = { school: text(s.school, '校名'), semester: text(s.semester, '學期'), academicYear: int(academicYear, 100, 200, '學年度'), schoolSystem: 'elementary', days: int(s.days, 1, 5, '每週天數'), periods: int(s.periods, 1, 7, '每日節數'), breakAfter: int(s.breakAfter, 0, s.periods, '分隔節次') };
  const arrays = { teachers: 500, classes: 200, subjects: 100, rooms: 200, assignments: 3000, lessons: 6000 };
  for (const [key, max] of Object.entries(arrays)) {
    if (!Array.isArray(input[key]) || input[key].length > max) fail(`${key}資料格式錯誤或筆數過多。`);
    const seen = new Set();
    state[key] = input[key].map(row => {
      if (!row || typeof row !== 'object') fail('資料列格式錯誤。');
      const rowId = id(row.id);
      if (seen.has(rowId)) fail('資料包含重複的識別碼。');
      seen.add(rowId);
      if (key === 'assignments') {
        if (row.week !== undefined && !Object.hasOwn(WEEK_TYPES, row.week)) fail('單雙週設定不正確。');
        return { id: rowId, classId: id(row.classId), teacherId: row.teacherId ? id(row.teacherId) : '', subjectId: id(row.subjectId), roomId: row.roomId ? id(row.roomId) : '', hours: int(row.hours, 1, 35, '每週節數'), block: int(row.block, 1, 3, '連堂節數'), week: row.week || 'both' };
      }
      if (key === 'lessons') {
        if (typeof row.locked !== 'boolean') fail('課程鎖定狀態不正確。');
        if (row.week !== undefined && !['odd', 'even'].includes(row.week)) fail('課表單雙週設定不正確。');
        return { id: rowId, assignmentId: id(row.assignmentId), day: int(row.day, 0, s.days - 1, '星期'), period: int(row.period, 0, s.periods - 1, '節次'), locked: row.locked, ...(row.week ? { week: row.week } : {}) };
      }
      const result = { id: rowId, name: text(row.name, '名稱') };
      if (key === 'subjects') {
        if (typeof row.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(row.color)) fail('科目顏色格式錯誤。');
        return { ...result, color: row.color, maxPerDay: int(row.maxPerDay, 1, 7, '同科每日上限'), domain: row.domain && DOMAINS.includes(row.domain) ? row.domain : curriculumDomain(result.name) };
      }
      if (!Array.isArray(row.unavailable) || row.unavailable.length > 84) fail('不可排時段格式錯誤。');
      result.unavailable = [...new Set(row.unavailable.map(v => {
        if (typeof v !== 'string' || !/^[0-6]:(?:[0-9]|1[01])$/.test(v)) fail('不可排時段格式錯誤。');
        const [d, p] = v.split(':').map(Number);
        if (d >= s.days || p >= s.periods) fail('不可排時段超出學期設定。');
        return v;
      }))];
      if (key === 'classes') {
        result.grade = int(row.grade || ('一二三四五六'.indexOf(result.name[0]) + 1 || 1), 1, 6, '國小年級');
        result.homeroomTeacherId = row.homeroomTeacherId ? id(row.homeroomTeacherId) : '';
        if (row.homeroomSubjectIds && (!Array.isArray(row.homeroomSubjectIds) || row.homeroomSubjectIds.length > 100)) fail('導師授課科目格式錯誤。');
        result.homeroomSubjectIds = [...new Set((row.homeroomSubjectIds || []).map(id))];
      }
      if (key === 'teachers') {
        if (row.code != null && (typeof row.code !== 'string' || row.code.length > 40 || /[\u0000-\u001f\u007f]/.test(row.code))) fail('教師編號須為 40 字以內的文字。');
        result.code = (row.code || '').normalize('NFKC').trim();
        if (row.subjectIds && (!Array.isArray(row.subjectIds) || row.subjectIds.length > 100)) fail('教師任教科目格式錯誤。');
        result.subjectIds = [...new Set((row.subjectIds || []).map(id))];
        result.role = typeof row.role === 'string' && row.role.length <= 20 ? row.role : '任課';
        const half = (v, label) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 35 || !Number.isInteger(v * 2)) fail(`${label}須為 0–35 的整數或半節。`); return v; };
        result.baseHours = row.baseHours == null ? null : half(row.baseHours, '基本節數');
        if (row.reductions && (!Array.isArray(row.reductions) || row.reductions.length > 30)) fail('減課紀錄格式錯誤。');
        result.reductions = (row.reductions || []).map(r => ({ id: id(r.id), reason: text(r.reason, '減課事由'), hours: half(r.hours, '減課節數') }));
        if (row.overtime && (!Array.isArray(row.overtime) || row.overtime.length > 30)) fail('超鐘點紀錄格式錯誤。');
        result.overtime = (row.overtime || []).map(r => { if (!['moe', 'project'].includes(r.category)) fail('超鐘點類別錯誤。'); return { id: id(r.id), category: r.category, reason: text(r.reason, '超鐘點事由'), hours: half(r.hours, '超鐘點節數') }; });
        result.overtimeConfigured = row.overtimeConfigured === true;
      }
      return result;
    });
    if (!['assignments', 'lessons'].includes(key) && new Set(state[key].map(x => x.name)).size !== state[key].length) fail('相同類別的名稱不可重複。');
  }
  for (const c of state.classes) if (c.homeroomTeacherId && !entity(state, 'teachers', c.homeroomTeacherId)) fail('班級導師引用了不存在的教師。');
  const teacherCodes = state.teachers.filter(t => t.code).map(t => identityKey(t.code));
  if (new Set(teacherCodes).size !== teacherCodes.length) fail('教師編號不可重複。');
  for (const row of [...state.teachers, ...state.classes]) for (const subjectId of row.subjectIds || row.homeroomSubjectIds || []) if (!entity(state, 'subjects', subjectId)) fail('任教科目引用了不存在的科目。');
  const system = input.system || defaultSystem();
  const reasons = key => {
    const items = system.overtimeReasons?.[key];
    if (!Array.isArray(items) || !items.length || items.length > 50) fail('超鐘點預設事由需有 1–50 筆。');
    return [...new Set(items.map(v => text(v, '超鐘點事由')))];
  };
  const halfSetting = (v, label) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 35 || !Number.isInteger(v * 2)) fail(`${label}設定錯誤。`); return v; };
  state.system = { homeroomHours: halfSetting(system.homeroomHours, '級任基本節數'), subjectHours: halfSetting(system.subjectHours, '科任基本節數'), overtimeReasons: { moe: reasons('moe'), project: reasons('project') } };
  for (const a of state.assignments) {
    for (const [type, value] of [['classes', a.classId], ['teachers', a.teacherId], ['subjects', a.subjectId], ['rooms', a.roomId]]) if (value && !entity(state, type, value)) fail('配課引用了不存在的基礎資料。');
    if (a.hours % a.block !== 0) fail('每週節數必須能被連堂節數整除。');
    if (a.block > entity(state, 'subjects', a.subjectId).maxPerDay) fail('連堂節數超過科目每日上限。');
  }
  for (const l of state.lessons) {
    const a = entity(state, 'assignments', l.assignmentId);
    if (!a) fail('課表引用了不存在的配課。');
    if (l.week && weekWeight(a) === 1) fail('每週課程不可改為半節課程。');
  }
  const curriculum = input.curriculum || inferCurriculum(state);
  if (!Array.isArray(curriculum) || curriculum.length > 600) fail('年級科目設定格式錯誤。');
  const curriculumKeys = new Set();
  state.curriculum = curriculum.map(r => {
    const grade = int(r.grade, 1, 6, '年級'), subjectId = id(r.subjectId), key = `${grade}/${subjectId}`;
    if (!entity(state, 'subjects', subjectId) || curriculumKeys.has(key)) fail('年級科目設定重複或引用了不存在的科目。');
    curriculumKeys.add(key);
    if (typeof r.hours !== 'number' || !Number.isFinite(r.hours) || r.hours < 0 || r.hours > 35 || !Number.isInteger(r.hours * 2)) fail('年級節數須為 0–35，並以 0.5 節為單位。');
    if (r.halfWeek && !['odd', 'even'].includes(r.halfWeek)) fail('半節適用週別錯誤。');
    return { grade, subjectId, hours: r.hours, halfWeek: r.halfWeek || 'odd' };
  });
  const issues = audit(state);
  if (issues.length) fail(`資料含有衝突：${issues[0]}`);
  if (input.importInfo) {
    const info = input.importInfo;
    if (!Array.isArray(info.notes) || info.notes.length > 100 || !Array.isArray(info.sourceFiles) || info.sourceFiles.length > 10) fail('匯入來源紀錄格式錯誤。');
    state.importInfo = { label: text(info.label, '來源名稱'), sourceFiles: info.sourceFiles.map(v => text(v, '來源檔名')), notes: info.notes.map(v => { if (typeof v !== 'string' || v.length > 500) fail('匯入紀錄過長。'); return v; }), sourceCells: int(info.sourceCells, 0, 6000, '來源課表格數') };
  }
  return state;
}
export function preflight(state) {
  const issues = [];
  for (const a of state.assignments) if (!a.teacherId) issues.push(`${lessonLabel(state, { assignmentId: a.id })}尚未指定授課教師。`);
  const { days, periods } = state.settings;
  const peakHours = assignments => {
    const ids = new Set(assignments.map(a => a.id));
    let odd = 0, even = 0, weekly = 0, halves = 0;
    for (const l of state.lessons.filter(l => ids.has(l.assignmentId))) {
      const a = lessonAssignment(state, l);
      if (weekMatches(a, 'odd')) odd += a.block;
      if (weekMatches(a, 'even')) even += a.block;
    }
    for (const a of assignments) {
      const remaining = a.hours - assignedPeriods(state, a.id);
      if (weekWeight(a) === 1) weekly += remaining; else halves += remaining;
    }
    return Math.max(odd + weekly, even + weekly, Math.ceil((odd + even + 2 * weekly + halves) / 2));
  };
  for (const [type, key, label] of [['classes', 'classId', '班級'], ['teachers', 'teacherId', '教師'], ['rooms', 'roomId', '場地']]) {
    for (const r of state[type]) {
      const hours = peakHours(state.assignments.filter(a => a[key] === r.id));
      const available = days * periods - r.unavailable.length;
      if (hours > available) issues.push(`${label}「${r.name}」需要 ${hours} 節，只有 ${available} 個可用節次。`);
    }
  }
  const subjectHours = new Map();
  for (const a of state.assignments) {
    const key = `${a.classId}/${a.subjectId}`;
    if (!subjectHours.has(key)) subjectHours.set(key, []);
    subjectHours.get(key).push(a);
  }
  for (const [key, assignments] of subjectHours) {
    const [c, s] = key.split('/');
    const subject = entity(state, 'subjects', s);
    const hours = peakHours(assignments);
    if (hours > days * subject.maxPerDay) issues.push(`${entity(state, 'classes', c).name} ${subject.name}每週 ${hours} 節超過每日上限可容納的節數。`);
  }
  return [...audit(state), ...issues];
}
export function demoState() {
  const s = emptyState();
  s.settings = { ...s.settings, school: '青禾國小・示範資料', academicYear: 115, semester: '115 學年度 第 1 學期', days: 5, periods: 7, breakAfter: 4 };
  s.classes = ['五年1班', '五年2班', '五年3班'].map((name, i) => ({ id: `c${i}`, name, grade: 5, homeroomTeacherId: '', unavailable: [] }));
  s.teachers = ['林怡君', '陳柏宇', '王雅婷', '李承恩', '張子晴', '吳家豪', '許佳穎', '黃宇軒'].map((name, i) => ({ id: `t${i}`, name, unavailable: i === 0 ? ['2:5', '2:6'] : [] }));
  s.subjects = ['國語文', '英語文', '數學', '自然科學', '社會', '體育', '藝術', '綜合活動'].map((name, i) => ({ id: `s${i}`, name, domain: curriculumDomain(name), color: COLORS[i], maxPerDay: 2 }));
  s.rooms = [{ id: 'r0', name: '自然實驗室', unavailable: [] }, { id: 'r1', name: '操場', unavailable: [] }];
  for (let c = 0; c < 3; c++) for (let i = 0; i < 8; i++) s.assignments.push({ id: `a${c}_${i}`, classId: `c${c}`, teacherId: `t${i}`, subjectId: `s${i}`, roomId: i === 3 ? 'r0' : i === 5 ? 'r1' : '', hours: [5, 5, 5, 4, 5, 2, 2, 2][i], block: i === 3 ? 2 : 1 });
  for (const [a, d, p] of [['a0_0', 0, 0], ['a0_1', 0, 1], ['a0_2', 1, 0], ['a1_0', 0, 1], ['a2_0', 0, 2]]) s.lessons.push({ id: uid(), assignmentId: a, day: d, period: p, locked: a === 'a0_0' });
  return validateState(s);
}
