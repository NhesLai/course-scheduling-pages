import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoState, clone, validateState, placeLesson, lessonAssignment, audit, placedPeriods, totalPeriods } from '../src/engine.js';
import { solve } from '../src/solver.js';
import { updateAssignment, teacherLoad } from '../src/management.js';
import { courseCards, timetableView } from '../src/timetable-view.js';

function school() {
  const s = demoState(); s.lessons = [];
  s.subjects[0].name = '音樂'; s.subjects[1].name = '美勞';
  s.teachers.forEach(t => t.unavailable = []);
  s.assignments = [
    { id: 'music_weekly', classId: 'c0', teacherId: 't0', subjectId: 's0', roomId: '', hours: 1, block: 1, week: 'both' },
    { id: 'music_half', classId: 'c0', teacherId: 't0', subjectId: 's0', roomId: '', hours: 1, block: 1, week: 'even' },
    { id: 'art_weekly', classId: 'c0', teacherId: 't1', subjectId: 's1', roomId: '', hours: 1, block: 1, week: 'both' },
    { id: 'art_half', classId: 'c0', teacherId: 't1', subjectId: 's1', roomId: '', hours: 1, block: 1, week: 'even' },
  ];
  return validateState(s);
}
function paired() {
  let s = school();
  s = placeLesson(s, 'music_weekly', 1, 0);
  s = placeLesson(s, 'art_weekly', 2, 0);
  s = placeLesson(s, 'music_half', 0, 0);
  return placeLesson(s, 'art_half', 0, 0);
}

test('first half dropped in a cell is odd and second is even, independently of old defaults', () => {
  const original = school();
  let s = placeLesson(original, 'music_half', 0, 0);
  assert.equal(s.lessons[0].week, 'odd');
  s = placeLesson(s, 'art_half', 0, 0);
  assert.deepEqual(s.lessons.map(l => l.week), ['odd', 'even']);
  assert.equal(original.lessons.length, 0);
  assert.equal(s.assignments[1].week, 'even');
  assert.deepEqual(audit(s), []);
  const reversed = placeLesson(placeLesson(original, 'art_half', 0, 0), 'music_half', 0, 0);
  assert.equal(lessonAssignment(reversed, reversed.lessons[0]).subjectId, 's1');
  assert.deepEqual(reversed.lessons.map(l => l.week), ['odd', 'even']);
});

test('two 1.5-hour subjects use two weekly cells and one shared alternating cell', () => {
  const s = paired();
  assert.equal(totalPeriods(s), 3);
  assert.equal(placedPeriods(s), 3);
  assert.equal(teacherLoad(s, 't0').teaching, 1.5);
  assert.equal(teacherLoad(s, 't1').teaching, 1.5);
  const html = timetableView(s, s.classes[0]);
  const shared = html.match(/<td class="slot has-halves[^]*?<\/td>/)?.[0];
  assert.ok(shared);
  assert.match(shared, /音樂[^]*?（單週）/);
  assert.match(shared, /美勞[^]*?（雙週）/);
  assert.doesNotMatch(html, /week-view|單週課表|雙週課表/);
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(s))), s);
});

test('a shared slot rejects a third half or a weekly lesson and checks teachers in the actual week', () => {
  const s = paired();
  s.assignments.push({ ...s.assignments[1], id: 'third_half', teacherId: 't2', subjectId: 's2' });
  assert.throws(() => placeLesson(s, 'third_half', 0, 0), /班級/);
  s.assignments.push({ ...s.assignments[0], id: 'third_weekly', teacherId: 't2', subjectId: 's2' });
  assert.throws(() => placeLesson(s, 'third_weekly', 0, 0), /班級/);
  s.assignments.push({ ...s.assignments[1], id: 'other_class', classId: 'c1' });
  assert.throws(() => placeLesson(s, 'other_class', 0, 0), /教師.*衝堂/);
  const daily = clone(s); daily.subjects[0].maxPerDay = 1;
  assert.throws(() => placeLesson(daily, 'music_weekly', 0, 1, daily.lessons[0].id), /每日最多/);
});

test('moving a half into an empty cell makes it odd while the other half keeps its week', () => {
  const s = paired(), art = s.lessons.find(l => l.assignmentId === 'art_half');
  const moved = placeLesson(s, 'art_half', 3, 0, art.id);
  assert.equal(moved.lessons.find(l => l.id === art.id).week, 'odd');
  assert.equal(moved.lessons.find(l => l.assignmentId === 'music_half').week, 'odd');
  assert.deepEqual(audit(moved), []);
  moved.lessons.find(l => l.id === art.id).locked = true;
  assert.throws(() => placeLesson(moved, 'art_half', 4, 0, art.id), /鎖定/);
});

test('automatic scheduling preserves placed half-week overrides and fills a pair with matching defaults', () => {
  const s = school();
  const first = placeLesson(s, 'music_half', 0, 0); first.lessons[0].locked = true;
  const result = solve(first, { milliseconds: 500, keepAll: true });
  assert.equal(result.complete, true);
  assert.deepEqual(result.lessons.find(l => l.id === first.lessons[0].id), first.lessons[0]);
  assert.deepEqual(audit({ ...first, lessons: result.lessons }), []);
  const tiny = school(); tiny.assignments = tiny.assignments.filter(a => a.week !== 'both');
  tiny.settings.days = 1; tiny.settings.periods = 1; tiny.settings.breakAfter = 0;
  const pair = solve(tiny, { milliseconds: 500 });
  assert.equal(pair.complete, true);
  assert.deepEqual(pair.lessons.map(l => l.week).sort(), ['even', 'odd']);
});

test('1.5-hour allocation input creates independently draggable 1-hour and 0.5-hour requirements', () => {
  const s = school(); s.assignments = [];
  const result = updateAssignment(s, { classId: 'c0', teacherId: 't0', subjectId: 's0', roomId: '', hours: 1.5, block: 1 });
  assert.equal(totalPeriods(result.next), 1.5);
  assert.deepEqual(result.parts.map(a => [a.hours, a.week]), [[1, 'both'], [1, 'odd']]);
  const cards = courseCards(result.next, result.next.assignments);
  assert.match(cards, /course-size">1 節/);
  assert.match(cards, /course-size">0.5 節/);
  assert.match(cards, /待排 0.5 節/);
  assert.doesNotThrow(() => validateState(result.next));
  assert.throws(() => updateAssignment(s, { ...result.parts[0], hours: 1.5, block: 2 }), /單節/);
});

test('weekly lessons cannot use a half-week override to bypass conflicts', () => {
  const s = paired(); s.lessons[0].week = 'odd';
  assert.throws(() => validateState(s), /每週課程不可/);
});
