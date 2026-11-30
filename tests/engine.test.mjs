import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoState, emptyState, clone, placementErrors, validateState, audit, preflight, placedPeriods, totalPeriods } from '../src/engine.js';
import { solve } from '../src/solver.js';

test('demo is valid, has 90 weekly periods, and is partially placed', () => {
  const state = validateState(demoState());
  assert.equal(totalPeriods(state), 90);
  assert.equal(placedPeriods(state), 5);
  assert.deepEqual(audit(state), []);
});
test('same teacher in another class cannot overlap; moving ignores its old location', () => {
  const s = demoState();
  assert.match(placementErrors(s, s.assignments.find(a => a.id === 'a2_0'), 0, 0).join(), /教師.*衝堂/);
  const l = s.lessons[0];
  assert.deepEqual(placementErrors(s, s.assignments.find(a => a.id === l.assignmentId), l.day, l.period, l.id), []);
});
test('classes, rooms, unavailable slots, daily cap, lunch and bounds are hard constraints', () => {
  const s = demoState(), a = s.assignments.find(a => a.id === 'a0_3');
  assert.match(placementErrors(s, a, 0, 0).join(), /班級/);
  assert.match(placementErrors(s, a, 0, 3).join(), /午休/);
  assert.match(placementErrors(s, a, 0, 6).join(), /超出/);
  assert.match(placementErrors(s, a, 5, 0).join(), /超出/);
  const t = s.assignments.find(a => a.id === 'a0_0');
  assert.match(placementErrors(s, t, 2, 5).join(), /不可排/);
  s.lessons.push({ id: 'science', assignmentId: a.id, day: 1, period: 2, locked: false });
  const other = { ...s.assignments.find(x => x.id === 'a1_3'), teacherId: 't0' };
  assert.match(placementErrors(s, other, 1, 2).join(), /場地.*衝堂/);
  s.lessons.push({ id: 'daily', assignmentId: t.id, day: 0, period: 4, locked: false });
  assert.match(placementErrors(s, t, 0, 6).join(), /每日最多/);
});
test('backup rejects damaged formats, foreign references, duplicate IDs and overassigned hours', () => {
  assert.throws(() => validateState({}), /不支援/);
  let s = demoState(); s.assignments[0].teacherId = 'missing'; assert.throws(() => validateState(s), /不存在/);
  s = demoState(); s.classes.push(clone(s.classes[0])); assert.throws(() => validateState(s), /重複/);
  s = demoState(); s.assignments[3].hours = 3; assert.throws(() => validateState(s), /整除/);
  s = demoState(); s.subjects[0].color = 'url(javascript:evil)'; assert.throws(() => validateState(s), /顏色/);
  s = demoState(); s.lessons.push({ id: 'overlap', assignmentId: 'a2_0', day: 0, period: 0, locked: false }); assert.throws(() => validateState(s), /衝突/);
  s = demoState(); s.assignments[0].hours = 1; s.lessons.push({ id: 'extra', assignmentId: 'a0_0', day: 1, period: 1, locked: false }); assert.throws(() => validateState(s), /超過/);
  s = demoState(); s.teachers[0].unavailable = ['6:11']; assert.throws(() => validateState(s), /超出/);
  s = demoState(); s.settings.days = 0; assert.throws(() => validateState(s), /整數/);
});
test('export/import round trip preserves all schedule data and strips foreign metadata', () => {
  const s = demoState();
  const backup = JSON.parse(JSON.stringify({ ...s, exportedAt: 'today' }));
  assert.deepEqual(validateState(backup), s);
});
test('solver schedules full demo, preserving locked courses with zero conflicts', () => {
  const s = demoState();
  const result = solve(s, { milliseconds: 3000 });
  assert.ok(result.complete, `Only ${placedPeriods({ ...s, lessons: result.lessons })} periods scheduled`);
  assert.equal(placedPeriods({ ...s, lessons: result.lessons }), 90);
  assert.deepEqual(audit({ ...s, lessons: result.lessons }), []);
  assert.deepEqual(result.lessons.find(l => l.id === s.lessons[0].id), s.lessons[0]);
  assert.doesNotThrow(() => validateState({ ...s, lessons: result.lessons }));
});
test('keep-all mode preserves every manual course', () => {
  const s = demoState();
  const result = solve(s, { milliseconds: 1500, keepAll: true });
  for (const l of s.lessons) assert.deepEqual(result.lessons.find(x => x.id === l.id), l);
  assert.deepEqual(audit({ ...s, lessons: result.lessons }), []);
});
test('impossible workload returns explicit partial outcome without creating conflicts', () => {
  const s = demoState(); s.settings.days = 1;
  s.teachers.forEach(t => t.unavailable = []); s.lessons = [];
  const result = solve(s, { milliseconds: 150 });
  assert.equal(result.complete, false);
  assert.ok(result.issues.some(x => /只有|上限/.test(x)));
  assert.ok(result.remaining.length > 0);
  assert.deepEqual(audit({ ...s, lessons: result.lessons }), []);
});
test('a subject with no feasible contiguous slots stays unscheduled', () => {
  const s = demoState(); s.lessons = [];
  s.rooms[0].unavailable = Array.from({ length: 5 }, (_, d) => [0, 2, 4, 6].map(p => `${d}:${p}`)).flat();
  const result = solve(s, { milliseconds: 150 });
  assert.ok(result.remaining.filter(x => s.assignments.find(a => a.id === x.assignmentId).subjectId === 's3').every(x => /沒有可用/.test(x.reason)));
  assert.deepEqual(audit({ ...s, lessons: result.lessons }), []);
});
test('an empty school solves safely', () => {
  const result = solve(emptyState());
  assert.equal(result.lessons.length, 0);
});
test('existing locked conflicts are rejected before searching', () => {
  const s = demoState(); s.lessons.push({ id: 'bad', assignmentId: 'a2_0', day: 0, period: 0, locked: true });
  assert.throws(() => solve(s), /衝突/);
});
