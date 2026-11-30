import { clone, emptyState, validateState, elementarySubjects } from './engine.js';

export function createYearState(year, source = null, copyData = false) {
  if (!Number.isInteger(year) || year < 100 || year > 200) throw new Error('學年度必須為 100–200 的整數。');
  const s = emptyState();
  s.settings = { ...s.settings, school: source?.settings.school || s.settings.school, academicYear: year, semester: `${year} 學年度 第 1 學期` };
  s.subjects = elementarySubjects();
  if (source?.system) s.system = clone(source.system);
  if (copyData && source) for (const type of ['classes', 'teachers', 'subjects', 'rooms', 'assignments']) s[type] = clone(source[type]);
  if (copyData && source?.curriculum) s.curriculum = clone(source.curriculum);
  if (copyData && source) return applyYearRolloverRules(s);
  return validateState(s);
}
export function applyYearRolloverRules(source) {
  if (source.lessons.length) throw new Error('新年度留白規則僅適用尚未開始排課的學年度。');
  const s = clone(source);
  // Keep teachers with their existing odd-grade classes; do not promote them.
  for (const c of s.classes) if (![1, 3, 5].includes(c.grade)) c.homeroomTeacherId = '';
  const homerooms = new Map(s.classes.map(c => [c.id, c.homeroomTeacherId]));
  for (const a of s.assignments) {
    if (!homerooms.get(a.classId) || a.teacherId !== homerooms.get(a.classId)) a.teacherId = '';
  }
  // Overtime allocations belong to the previous year's teaching assignments.
  for (const t of s.teachers) { t.overtime = []; t.overtimeConfigured = false; }
  return validateState(s);
}
export function restoreWorkspace(record) {
  const current = validateState(record.state);
  const years = {};
  const source = record.years || { [current.settings.academicYear]: { state: current, snapshots: record.snapshots || [] } };
  if (!source || typeof source !== 'object' || Array.isArray(source) || Object.keys(source).length > 50) throw new Error('學年度資料格式錯誤。');
  for (const [key, item] of Object.entries(source)) {
    const state = validateState(item.state);
    if (String(state.settings.academicYear) !== key) throw new Error('學年度索引與資料不符。');
    const snapshots = (Array.isArray(item.snapshots) ? item.snapshots : []).slice(0, 12).flatMap(s => {
      try {
        if (typeof s.id !== 'string' || typeof s.at !== 'string' || isNaN(Date.parse(s.at)) || typeof s.label !== 'string') return [];
        return [{ id: s.id, at: s.at, label: s.label, state: validateState(s.state) }];
      } catch { return []; }
    });
    if (item.versions && (!Array.isArray(item.versions) || item.versions.length > 40)) throw new Error('課表版本資料過多或格式錯誤。');
    const versions = (item.versions || []).map(v => {
      if (typeof v.id !== 'string' || typeof v.name !== 'string' || v.name.length > 100 || typeof v.at !== 'string' || isNaN(Date.parse(v.at)) || !['draft','published'].includes(v.status)) throw new Error('課表版本格式錯誤。');
      const versionState = validateState(v.state);
      if (versionState.settings.academicYear !== state.settings.academicYear) throw new Error('課表版本學年度不符。');
      return { id: v.id, name: v.name, at: v.at, status: v.status, state: versionState };
    });
    years[key] = { state, snapshots, versions };
  }
  const activeYear = String(record.activeYear || current.settings.academicYear);
  if (!years[activeYear]) throw new Error('目前學年度不存在。');
  return { years, activeYear };
}
export function readBackup(input) {
  if (input?.workspaceVersion === 2) {
    if (!Array.isArray(input.years) || !input.years.length || input.years.length > 50) throw new Error('學年度備份格式錯誤。');
    const source = {};
    for (const item of input.years) {
      const year = item?.state?.settings?.academicYear;
      if (source[year]) throw new Error('備份包含重複學年度。');
      source[year] = { ...item, snapshots: [] };
    }
    const restored = restoreWorkspace({ state: input.years[0].state, years: source, activeYear: input.years[0].state.settings.academicYear });
    return Object.values(restored.years).map(x => x.state);
  }
  if (input?.workspaceVersion !== 1) return [validateState(input)];
  if (!Array.isArray(input.years) || !input.years.length || input.years.length > 50) throw new Error('學年度備份格式錯誤。');
  const states = input.years.map(x => validateState(x));
  if (new Set(states.map(x => x.settings.academicYear)).size !== states.length) throw new Error('備份包含重複學年度。');
  return states;
}
export function backupRecords(input) {
  const states = readBackup(input);
  if (input?.workspaceVersion !== 2) return states.map(state => ({ state, versions: [] }));
  const years = Object.fromEntries(input.years.map(item => [item.state.settings.academicYear, { ...item, snapshots: [] }]));
  return Object.values(restoreWorkspace({ state: states[0], years, activeYear: states[0].settings.academicYear }).years);
}
