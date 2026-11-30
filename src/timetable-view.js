import { WEEK, entity, assignedPeriods, weekWeight, weekMatches, lessonAssignment, placementAssignment, placementErrors } from './engine.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const label = (state, type, id) => entity(state, type, id)?.name || '未指定';
const scopeKey = view => ({ classes: 'classId', teachers: 'teacherId', rooms: 'roomId' }[view]);

export function courseCards(state, assignments, selected) {
  return assignments.map(a => {
    const subject = entity(state, 'subjects', a.subjectId);
    const weight = weekWeight(a), remaining = (a.hours - assignedPeriods(state, a.id)) * weight;
    const size = a.block * weight;
    return `<button type="button" class="course-card ${selected?.assignmentId === a.id ? 'selected' : ''}" data-drag-assignment="${a.id}" data-action="select-course" data-id="${a.id}" ${!remaining ? 'disabled' : ''} style="--course:${subject.color}"><span class="course-top"><strong>${esc(subject.name)}<small class="course-size">${size} 節</small></strong><span class="course-left">${remaining ? `待排 ${remaining} 節` : '已排完'}</span></span><span>${esc(label(state, 'teachers', a.teacherId))} · ${esc(label(state, 'classes', a.classId))}</span><small>平均每週 ${a.hours * weight} 節 · ${weight === 0.5 ? '先放單週，再放雙週' : a.block > 1 ? `${a.block} 節連堂` : '每週上課'}</small></button>`;
  }).join('');
}

export function timetableView(state, current, { view = 'classes', selected = null, icons = {} } = {}) {
  const selectedA = selected && entity(state, 'assignments', selected.assignmentId);
  const scoped = state.lessons.filter(l => entity(state, 'assignments', l.assignmentId)[scopeKey(view)] === current.id);
  const renderLesson = (l, day, period) => {
    const a = lessonAssignment(state, l), subject = entity(state, 'subjects', a.subjectId);
    const half = weekWeight(a) === 0.5, week = half ? a.week === 'odd' ? '單週' : '雙週' : '';
    const title = subject.name + (week ? `（${week}）` : '');
    return `<div class="lesson ${half ? 'half-lesson' : ''} ${l.locked ? 'fixed' : ''} ${selected?.lessonId === l.id ? 'selected' : ''}" data-drag-lesson="${l.id}" style="--course:${subject.color}"><button class="lesson-main" data-action="select-lesson" data-id="${l.id}" aria-label="${esc(title)} ${esc(label(state, 'classes', a.classId))} ${WEEK[day]}第${period + 1}節${l.locked ? ' 已鎖定' : ''}"><strong>${esc(subject.name)}${week ? `<small class="week-badge">（${week}）</small>` : ''}${a.block > 1 ? `<small>連 ${period - l.period + 1}/${a.block}</small>` : ''}</strong><span>${esc(label(state, view === 'classes' ? 'teachers' : 'classes', view === 'classes' ? a.teacherId : a.classId))}</span>${a.roomId ? `<small>${esc(label(state, 'rooms', a.roomId))}</small>` : ''}</button><div class="lesson-tools"><button data-action="lock" data-id="${l.id}" class="micro-btn ${l.locked ? 'locked' : ''}" aria-label="${l.locked ? '解鎖' : '鎖定'}${esc(title)}" title="${l.locked ? '解鎖' : '鎖定'}">${l.locked ? icons.unlock || '🔓' : icons.lock || '🔒'}</button>${!l.locked ? `<button data-action="unplace" data-id="${l.id}" class="micro-btn" title="移回待排區" aria-label="移回待排區">${icons.x || '×'}</button>` : ''}</div></div>`;
  };
  let html = `<div class="table-scroll"><table class="timetable" aria-label="${esc(current.name)}課表"><caption class="print-only">${esc(state.settings.school)} ${esc(current.name)} · ${esc(state.settings.semester)} · 單雙週合併課表</caption><thead><tr><th class="period-col">節次</th>${WEEK.slice(0, state.settings.days).map((day, i) => `<th>${day}<small>0${i + 1}</small></th>`).join('')}</tr></thead><tbody>`;
  for (let period = 0; period < state.settings.periods; period++) {
    if (period && period === state.settings.breakAfter) html += `<tr class="break-row"><th></th><td colspan="${state.settings.days}">午 休 ／ 課 程 分 隔</td></tr>`;
    html += `<tr><th class="period-label"><strong>${String(period + 1).padStart(2, '0')}</strong><span>第 ${period + 1} 節</span></th>`;
    for (let day = 0; day < state.settings.days; day++) {
      const lessons = scoped.filter(l => l.day === day && l.period <= period && l.period + entity(state, 'assignments', l.assignmentId).block > period).sort((a, b) => (lessonAssignment(state, a).week === 'even' ? 1 : 0) - (lessonAssignment(state, b).week === 'even' ? 1 : 0));
      const blocked = current.unavailable?.includes(`${day}:${period}`);
      const halves = lessons.some(l => weekWeight(lessonAssignment(state, l)) === 0.5);
      const candidate = selectedA && placementAssignment(state, selectedA, day, period, selected.lessonId);
      const errors = candidate ? candidate[scopeKey(view)] !== current.id ? ['請切換到此課程所屬的課表'] : placementErrors(state, candidate, day, period, selected.lessonId) : [];
      html += `<td class="slot ${halves ? 'has-halves' : ''} ${blocked ? 'blocked' : ''} ${selectedA ? errors.length ? 'invalid-slot' : 'valid-slot' : ''}" data-day="${day}" data-period="${period}" data-view-id="${current.id}" title="${esc(errors.join('；'))}">`;
      if (lessons.length) {
        html += `<div class="lesson-stack">${lessons.map(l => renderLesson(l, day, period)).join('')}`;
        if (halves) for (const week of ['odd', 'even']) if (!lessons.some(l => weekMatches(lessonAssignment(state, l), week))) {
          html += `<button class="half-empty" data-action="place" data-day="${day}" data-period="${period}" aria-label="${WEEK[day]}第 ${period + 1} 節 加入${week === 'odd' ? '單週' : '雙週'}半節課程">＋ 加入${week === 'odd' ? '單週' : '雙週'} 0.5 節</button>`;
        }
        html += '</div>';
      } else html += `<button class="empty-slot" data-action="place" data-day="${day}" data-period="${period}" aria-label="${WEEK[day]}第 ${period + 1} 節${blocked ? ' 不可排課' : ' 空堂'}">${blocked ? '<span>不可排課</span>' : '<span class="slot-plus">＋</span>'}</button>`;
      html += '</td>';
    }
    html += '</tr>';
  }
  return html + '</tbody></table></div>';
}
