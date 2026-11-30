// SPDX-License-Identifier: AGPL-3.0-only
import { entity, lessonAssignment, placedPeriods, preflight, totalPeriods, validateState, weekMatches, weekWeight, uid } from './engine.js';

// Bounded, randomized constraint search. Never relax hard constraints to fill a grid.
// Iterative backtracking avoids call-stack limits for larger school datasets.
export function solve(input, options = {}, onProgress = () => {}) {
  const state = validateState(input);
  const start = performance.now();
  const budget = Math.max(100, Math.min(60000, options.milliseconds || 10000));
  const deadline = start + budget;
  const fixed = state.lessons.filter(l => options.keepAll || l.locked);
  const issues = preflight({ ...state, lessons: fixed });
  const target = totalPeriods(state);
  let best = state.lessons.map(l => ({ ...l }));
  let bestCount = placedPeriods({ ...state, lessons: best });
  let nodes = 0, attempts = 0, lastProgress = 0;
  const { days, periods, breakAfter } = state.settings;
  const runId = uid();
  const applicableWeeks = a => ['odd', 'even'].filter(w => weekMatches(a, w));
  const resources = ['classes', 'teachers', 'rooms'].flatMap(type => state[type].map(r => [`${type}:${r.id}`, r]));
  const unavailable = new Map(resources.map(([key, r]) => [key, new Set(r.unavailable)]));
  const keys = a => [`classes:${a.classId}`, `teachers:${a.teacherId}`, ...(a.roomId ? [`rooms:${a.roomId}`] : [])];
  const domains = new Map();
  for (const a of state.assignments) {
    const candidates = [];
    if (!a.teacherId) { domains.set(a.id, candidates); continue; }
    for (let day = 0; day < days; day++) for (let period = 0; period + a.block <= periods; period++) {
      if (breakAfter && period < breakAfter && period + a.block > breakAfter) continue;
      if (keys(a).some(k => Array.from({ length: a.block }, (_, i) => unavailable.get(k)?.has(`${day}:${period + i}`)).some(Boolean))) continue;
      candidates.push({ day, period });
    }
    domains.set(a.id, candidates);
  }
  if (!target) return { lessons: [], complete: true, elapsed: 0, nodes, attempts, issues: ['尚未建立配課資料。'], remaining: [] };
  // If the full set is impossible, still search for the best conflict-free partial set.
  while (performance.now() < deadline && bestCount < target) {
    attempts++;
    const occupied = new Set(), daily = new Map();
    const remaining = new Map(state.assignments.map(a => [a.id, a.hours / a.block]));
    const current = [];
    let count = 0;
    function change(l, add) {
      const a = lessonAssignment(state, l);
      for (const w of applicableWeeks(a)) for (const k of keys(a)) for (let i = 0; i < a.block; i++) {
        const cell = `${k}/${w}/${l.day}/${l.period + i}`;
        if (add) occupied.add(cell); else occupied.delete(cell);
      }
      for (const w of applicableWeeks(a)) {
        const key = `${a.classId}/${a.subjectId}/${w}/${l.day}`;
        daily.set(key, (daily.get(key) || 0) + (add ? a.block : -a.block));
      }
      remaining.set(a.id, remaining.get(a.id) + (add ? -1 : 1));
      count += (add ? a.block : -a.block) * weekWeight(a);
    }
    for (const l of fixed) { current.push({ ...l }); change(l, true); }
    function choices(a) {
      const limit = entity(state, 'subjects', a.subjectId).maxPerDay;
      const candidates = domains.get(a.id).flatMap(c => weekWeight(a) === 0.5 ? ['odd', 'even'].map(week => ({ ...c, week })) : [c]);
      return candidates.filter(c => {
        const weeks = applicableWeeks(c.week ? { ...a, week: c.week } : a);
        if (weeks.some(w => (daily.get(`${a.classId}/${a.subjectId}/${w}/${c.day}`) || 0) + a.block > limit)) return false;
        return !weeks.some(w => keys(a).some(k => Array.from({ length: a.block }, (_, i) => occupied.has(`${k}/${w}/${c.day}/${c.period + i}`)).some(Boolean)));
      }).map(c => ({ ...c, score: Math.max(...applicableWeeks(c.week ? { ...a, week: c.week } : a).map(w => daily.get(`${a.classId}/${a.subjectId}/${w}/${c.day}`) || 0)) * 3 + Math.random() * 4 })).sort((a, b) => a.score - b.score);
    }
    function frame() {
      let pick = null, min = Infinity;
      for (const a of state.assignments) {
        const n = remaining.get(a.id);
        if (!n) continue;
        const available = choices(a);
        // A zero domain cannot be filled in this branch; allow other courses to form a partial result.
        if (!available.length) continue;
        const score = available.length / n + Math.random() * 0.12;
        if (score < min) { min = score; pick = { assignmentId: a.id, choices: available, next: 0, placed: null }; }
      }
      return pick;
    }
    const root = frame();
    const stack = root ? [root] : [];
    let branchNodes = 0;
    while (stack.length && performance.now() < deadline && branchNodes < 1200 && bestCount < target) {
      const f = stack.at(-1);
      if (f.placed) { change(f.placed, false); current.pop(); f.placed = null; }
      if (f.next >= f.choices.length) { stack.pop(); continue; }
      const c = f.choices[f.next++];
      const l = { id: `auto_${runId}_${nodes}`, assignmentId: f.assignmentId, day: c.day, period: c.period, locked: false, ...(c.week ? { week: c.week } : {}) };
      current.push(l); change(l, true); f.placed = l;
      nodes++; branchNodes++;
      if (count > bestCount) {
        bestCount = count;
        best = current.map(x => ({ ...x }));
      }
      const now = performance.now();
      if (now - lastProgress > 200) { onProgress({ placed: bestCount, total: target, elapsed: now - start, nodes, attempts }); lastProgress = now; }
      if (count < target) { const next = frame(); if (next) stack.push(next); }
    }
    if (domains.size === 0 || !root) break;
  }
  const result = { ...state, lessons: best };
  validateState(result);
  const remaining = state.assignments.flatMap(a => {
    const missing = a.hours - best.filter(l => l.assignmentId === a.id).length * a.block;
    if (!missing) return [];
    const available = domains.get(a.id).length;
    return [{ assignmentId: a.id, hours: missing, reason: available === 0 ? '不可排時段、連堂或午休限制使這門課沒有可用位置。' : '目前結果的可用時段不足；可調整限制、增加搜尋時間或改由手動安排。' }];
  });
  return { lessons: best, complete: bestCount === target, elapsed: performance.now() - start, nodes, attempts, issues, remaining };
}
