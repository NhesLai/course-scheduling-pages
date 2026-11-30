import { test } from 'node:test';
import assert from 'node:assert/strict';
import { academicYearToday, yearRange, demoState, clone, validateState, placementErrors, audit, totalPeriods, placedPeriods } from '../src/engine.js';
import { createYearState, applyYearRolloverRules, restoreWorkspace, readBackup } from '../src/workspace.js';
import { solve } from '../src/solver.js';

test('academic years change on August 1 in Taiwan, not January 1', () => {
  assert.equal(academicYearToday(new Date('2026-07-31T15:59:59Z')), 114);
  assert.equal(academicYearToday(new Date('2026-07-31T16:00:00Z')), 115);
  assert.equal(academicYearToday(new Date('2027-01-01T00:00:00Z')), 115);
  assert.equal(yearRange(115), '115/8/1–116/7/31');
});
test('new year copies base data independently and starts with an empty timetable', () => {
  const old = demoState(), next = createYearState(116, old, true);
  assert.equal(next.settings.academicYear, 116);
  assert.equal(next.lessons.length, 0);
  assert.equal(next.assignments.length, old.assignments.length);
  next.teachers[0].name = 'Changed teacher';
  assert.notEqual(next.teachers[0].name, old.teachers[0].name);
  const fresh = createYearState(116);
  assert.ok(fresh.subjects.some(s => s.name === '生活課程'));
  assert.ok(fresh.subjects.every(s => s.domain));
});

test('year rollover keeps odd-grade homerooms and clears even grades and specialist assignments', () => {
  const source = demoState(); source.lessons = [];
  source.teachers = Array.from({ length: 7 }, (_, i) => ({
    id: `teacher_${i}`, name: `教師 ${i}`, role: i === 6 ? '科任' : '導師', unavailable: [],
    reductions: [], overtimeConfigured: true,
    overtime: [{ id: `overtime_${i}`, category: 'project', reason: '前年度專案', hours: 1 }],
  }));
  source.classes = Array.from({ length: 6 }, (_, i) => ({
    id: `class_${i}`, name: `${i + 1}年1班`, grade: i + 1,
    homeroomTeacherId: `teacher_${i}`, unavailable: [],
  }));
  source.assignments = source.classes.flatMap((c, i) => [
    { id: `homeroom_${i}`, classId: c.id, teacherId: c.homeroomTeacherId, subjectId: 's0', roomId: '', hours: 4, block: 1, week: 'both' },
    { id: `specialist_${i}`, classId: c.id, teacherId: 'teacher_6', subjectId: 's1', roomId: '', hours: 1, block: 1, week: i % 2 ? 'even' : 'odd' },
    // A homeroom teacher serving another class is a specialist for that class.
    { id: `cross_class_${i}`, classId: c.id, teacherId: `teacher_${(i + 1) % 6}`, subjectId: 's2', roomId: '', hours: 1, block: 1, week: 'both' },
  ]);
  const original = clone(source), next = createYearState(116, source, true);
  assert.deepEqual(source, original);
  assert.equal(next.lessons.length, 0);
  for (const c of next.classes) {
    const kept = c.grade % 2 === 1 ? original.classes.find(x => x.id === c.id).homeroomTeacherId : '';
    assert.equal(c.homeroomTeacherId, kept);
    const assignments = next.assignments.filter(a => a.classId === c.id);
    assert.equal(assignments[0].teacherId, kept);
    assert.ok(assignments.slice(1).every(a => a.teacherId === ''));
    assert.deepEqual(assignments.map(({ teacherId, ...a }) => a), original.assignments.filter(a => a.classId === c.id).map(({ teacherId, ...a }) => a));
  }
  assert.ok(next.teachers.every(t => !t.overtimeConfigured && t.overtime.length === 0));
  assert.equal(next.teachers.length, original.teachers.length);
  assert.deepEqual(next.curriculum, validateState(original).curriculum);
});
test('legacy workspaces migrate while multiple years and backups remain separate', () => {
  const old = demoState(), next = createYearState(116, old, true);
  const legacy = restoreWorkspace({ state: old, snapshots: [] });
  assert.equal(legacy.activeYear, '115');
  const record = { state: next, activeYear: 116, years: { 115: { state: old, snapshots: [] }, 116: { state: next, snapshots: [] } } };
  const restored = restoreWorkspace(record);
  assert.equal(restored.years['115'].state.lessons.length, 5);
  assert.equal(restored.years['116'].state.lessons.length, 0);
  assert.equal(restored.activeYear, '116');
  assert.equal(readBackup({ workspaceVersion: 1, years: [old, next] }).length, 2);
  assert.throws(() => readBackup({ workspaceVersion: 1, years: [old, old] }), /重複學年度/);
});

test('existing empty years can apply rollover rules without changing their other settings', () => {
  const source = demoState(); source.lessons = []; source.settings.academicYear = 116;
  source.classes[0].grade = 2; source.classes[0].homeroomTeacherId = 't0';
  source.classes[1].homeroomTeacherId = 't1';
  source.settings.school = '保留新年度校名';
  source.teachers[0].reductions = [{ id: 'reduction_0', reason: '新年度減課', hours: 1 }];
  const original = validateState(source), next = applyYearRolloverRules(original);
  assert.equal(next.classes[0].homeroomTeacherId, '');
  assert.equal(next.classes[1].homeroomTeacherId, 't1');
  assert.deepEqual(next.settings, original.settings);
  assert.deepEqual(next.curriculum, original.curriculum);
  assert.deepEqual(next.teachers[0].reductions, original.teachers[0].reductions);
  assert.deepEqual(original, validateState(source));
  assert.throws(() => applyYearRolloverRules(demoState()), /尚未開始排課/);
});
function alternatingState() {
  const s = demoState(); s.lessons = []; s.assignments = s.assignments.slice(0, 2);
  s.assignments[0] = { ...s.assignments[0], hours: 1, week: 'odd' };
  s.assignments[1] = { ...s.assignments[1], teacherId: s.assignments[0].teacherId, hours: 1, week: 'even' };
  s.lessons = s.assignments.map((a, i) => ({ id: `alternating_${i}`, assignmentId: a.id, day: 0, period: 0, locked: false }));
  return s;
}
test('odd/even courses share a classroom and teacher without a false clash', () => {
  const s = validateState(alternatingState());
  assert.deepEqual(audit(s), []);
  assert.equal(totalPeriods(s), 1);
  assert.equal(placedPeriods(s), 1);
  const both = clone(s); both.assignments[1].week = 'both';
  assert.throws(() => validateState(both), /衝突/);
});
test('daily limits count both weeks independently, without double counting alternating courses', () => {
  const s = alternatingState();
  s.assignments[1].subjectId = s.assignments[0].subjectId;
  s.assignments.push({ ...s.assignments[0], id: 'everyweek', week: 'both' });
  assert.deepEqual(placementErrors(s, s.assignments[2], 0, 1), []);
  s.subjects[0].maxPerDay = 1;
  assert.match(placementErrors(s, s.assignments[2], 0, 1).join(), /每日最多/);
});
test('solver handles single alternating slot and does not double-book a weekly course', () => {
  const s = alternatingState(); s.lessons = []; s.settings.days = 1; s.settings.periods = 1; s.settings.breakAfter = 0;
  s.teachers.forEach(t => t.unavailable = []);
  const result = solve(s, { milliseconds: 300 });
  assert.equal(result.complete, true);
  assert.equal(result.lessons.length, 2);
  assert.deepEqual(audit({ ...s, lessons: result.lessons }), []);
});
test('locked auto-generated lessons retain unique IDs in subsequent solver runs', () => {
  const s = demoState(); s.lessons = solve(s, { milliseconds: 2000 }).lessons;
  s.lessons[0].locked = true; s.lessons.pop();
  const result = solve(s, { milliseconds: 2000 });
  assert.doesNotThrow(() => validateState({ ...s, lessons: result.lessons }));
  assert.equal(new Set(result.lessons.map(x => x.id)).size, result.lessons.length);
});
test('elementary grades and week types validate, source provenance survives backup round trip', () => {
  const s = demoState(); s.classes[0].grade = 7;
  assert.throws(() => validateState(s), /國小年級/);
  s.classes[0].grade = 5; s.assignments[0].week = 'maybe';
  assert.throws(() => validateState(s), /單雙週/);
  s.assignments[0].week = 'both'; s.importInfo = { label: 'Example import', notes: ['Mapped source'], sourceFiles: ['source.xlsx'], sourceCells: 5 };
  assert.deepEqual(validateState(s).importInfo, s.importInfo);
});
