import { WEEK, COLORS, uid, clone, emptyState, entity, assignedPeriods, totalPeriods, placedPeriods, placementErrors, audit, preflight, validateState, demoState } from './engine.js';
import { openStorage, load, save } from './storage.js';

const $ = s => document.querySelector(s);
const escape = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const iconPaths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 11h18M8 15h2M14 15h2"/>',
  spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/>',
  data: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 4 16 4 16 0V5M4 12v7c0 4 16 4 16 0v-7"/>',
  backup: '<path d="M12 3v12m-4-4 4 4 4-4M4 15v5h16v-5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7-3"/>',
  undo: '<path d="m8 4-5 5 5 5M3 9h10a7 7 0 0 1 0 14"/>',
  redo: '<path d="m16 4 5 5-5 5m5-5H11a7 7 0 0 0 0 14"/>',
  print: '<path d="M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7z"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9S4 17 4 12V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
};
const ico = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${iconPaths[name] || iconPaths.grid}</svg>`;
const button = (label, action, cls = '', extra = '') => `<button type="button" class="btn ${cls}" data-action="${action}" ${extra}>${label}</button>`;
const name = (type, id) => entity(state, type, id)?.name || '未指定';
const tabs = { manual: ['calendar', '手動排課'], auto: ['spark', '自動排課'], data: ['data', '基礎資料'], backup: ['backup', '備份與還原'] };
const typeNames = { classes: '班級', teachers: '教師', subjects: '科目', rooms: '場地', assignments: '配課' };
let state = emptyState(), history = [], redo = [], snapshots = [], page = 'manual', dataTab = 'assignments';
let view = 'classes', viewId = '', selected = null, search = '', filterClass = '';
let worker = null, result = null, progress = null, solveRevision = '', revision = '', storageStatus = '開啟中', lastSaved = '', stale = false, pending = 0;
let saveQueue = Promise.resolve();
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('course-scheduling-pages') : null;
channel?.addEventListener('message', e => { if (e.data !== revision) { stale = true; render(); } });
window.addEventListener('beforeunload', e => { if (pending || storageStatus === '儲存失敗') { e.preventDefault(); e.returnValue = ''; } });
let toastTimer;
function toast(message, error = false) {
  $('#toast').textContent = message;
  $('#toast').className = `show ${error ? 'error' : ''}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').className = ''; }, error ? 8000 : 4000);
}
function writable() {
  if (stale) { toast('另一個分頁已更新資料，請先重新載入這個分頁。', true); return false; }
  if (worker) { toast('自動排課正在計算，請先停止計算再修改資料。', true); return false; }
  return true;
}
function persist() {
  revision = uid();
  const record = clone({ state, snapshots, revision, savedAt: new Date().toISOString() });
  storageStatus = '儲存中'; pending++; updateStorage();
  saveQueue = saveQueue.then(async () => {
    try { await save(record); lastSaved = record.savedAt; storageStatus = '已儲存於此瀏覽器'; channel?.postMessage(record.revision); }
    catch (e) { storageStatus = '儲存失敗'; toast(`瀏覽器儲存失敗，請立即下載備份。${e.message}`, true); }
    finally { pending--; if (pending && storageStatus !== '儲存失敗') storageStatus = '儲存中'; updateStorage(); }
  });
}
function updateStorage() {
  const node = $('#storage-state');
  if (node) { node.textContent = storageStatus; node.className = storageStatus === '儲存失敗' ? 'save-error' : ''; }
}
function change(next, label = '編輯資料') {
  if (!writable()) return false;
  try { next = validateState(next); } catch (e) { toast(e.message, true); return false; }
  history.push(clone(state)); if (history.length > 30) history.shift(); redo = [];
  snapshots.unshift({ id: uid(), label, at: new Date().toISOString(), state: clone(state) });
  snapshots = snapshots.slice(0, 12);
  state = next; selected = null; result = null; persist(); render(); return true;
}
function modal(title, body, onSubmit, submitText = '儲存') {
  const dialog = $('#modal');
  dialog.innerHTML = `<form id="modal-form"><div class="modal-head"><div><p class="eyebrow">排課工作室</p><h2>${title}</h2></div><button type="button" class="icon-btn" data-action="close-modal" aria-label="關閉視窗">${ico('x')}</button></div><div class="modal-body">${body}</div><p id="form-error" class="form-error" role="alert"></p><div class="modal-foot">${button('取消', 'close-modal')}<button class="btn primary" type="submit">${submitText}</button></div></form>`;
  $('#modal-form').onsubmit = async e => {
    e.preventDefault();
    try { if (await onSubmit(new FormData(e.currentTarget), e.currentTarget) !== false) dialog.close(); }
    catch (error) { $('#form-error').textContent = error.message; }
  };
  if (!dialog.open) dialog.showModal();
}
function confirmAction(title, text, action, label = '確認') {
  modal(title, `<p class="prose">${text}</p>`, () => action(), label);
}
const field = (label, content, hint = '') => `<label class="field"><span>${label}</span>${content}${hint ? `<small>${hint}</small>` : ''}</label>`;
const input = (key, value, extra = '') => `<input name="${key}" value="${escape(value)}" ${extra}>`;
const options = (type, current, blank = false) => `${blank ? '<option value="">不指定場地</option>' : ''}${state[type].map(x => `<option value="${x.id}" ${current === x.id ? 'selected' : ''}>${escape(x.name)}</option>`).join('')}`;

function render() {
  if (!state[view].some(x => x.id === viewId)) viewId = state[view][0]?.id || '';
  const total = totalPeriods(state), placed = placedPeriods(state), percent = total ? Math.round(placed / total * 100) : 0;
  $('#app').innerHTML = `<aside class="sidebar"><a class="brand" href="#manual"><span class="brand-mark">${ico('grid')}</span><span>排課工作室<small>個人版 · PAGES EDITION</small></span></a><div class="workspace-tag"><span class="status-dot"></span>我的排課空間</div><p class="nav-caption">工作台</p><nav aria-label="主選單">${Object.entries(tabs).map(([key, [icon, label]]) => `<a href="#${key}" class="nav-item ${page === key ? 'active' : ''}" ${page === key ? 'aria-current="page"' : ''}>${ico(icon)}<span>${label}</span>${page === key ? '<span class="nav-dot"></span>' : ''}</a>`).join('')}</nav><div class="sidebar-bottom"><div class="local-note">${ico('shield')}<strong>你的課表，留在你的電腦</strong><p>資料僅儲存於此瀏覽器，建議定期下載備份。</p></div><a href="./README.md" target="_blank" rel="noopener">使用說明 ↗</a><span class="edition">v0.1 · GitHub Pages</span></div></aside>
  <div class="workspace"><header class="topbar"><div class="crumb">我的工作空間 <span>/</span> ${tabs[page][1]}</div><div class="save-indicator"><span class="status-dot"></span><span id="storage-state">${storageStatus}</span></div></header>
  ${stale ? '<div class="banner danger">另一個分頁已更新課表。為避免覆蓋，請先下載目前資料備份，再重新載入。<button class="btn" data-action="export">下載目前備份</button><button class="btn" data-action="reload">重新載入</button></div>' : ''}
  ${storageStatus === '儲存失敗' ? '<div class="banner danger">目前修改未成功存入瀏覽器，關閉前請下載備份。<button class="btn" data-action="export">下載備份</button></div>' : ''}
  <main><div class="page-heading"><div><p class="eyebrow">${escape(state.settings.semester)}</p><h1>${tabs[page][1]}<span class="heading-note">${page === 'manual' ? '把每一堂課，放在適合的位置。' : page === 'auto' ? '先交給引擎，再由你決定。' : page === 'data' ? '好的課表，從完整資料開始。' : '保留每一次用心安排。'}</span></h1></div><div class="heading-actions">${page === 'manual' ? button(ico('spark') + '前往自動排課', 'go-auto', 'primary') : button(ico('backup') + '下載備份', 'export')}</div></div>
  <div class="stats"><div class="stat"><span>全校排課進度</span><strong>${placed}<small> / ${total} 節</small></strong><div class="progress-track"><i style="width:${percent}%"></i></div></div><div class="stat"><span>待安排節數</span><strong>${total - placed}<small> 節</small></strong><p>${state.assignments.filter(a => assignedPeriods(state, a.id) < a.hours).length} 筆配課尚未完成</p></div><div class="stat"><span>班級 / 教師</span><strong>${state.classes.length}<small> 班 ／ </small>${state.teachers.length}<small> 位</small></strong><p>${escape(state.settings.school)}</p></div><div class="stat health"><span>課表檢查</span><strong>${ico('check')} 無衝堂</strong><p>班級、教師、場地即時檢查</p></div></div>
  ${page === 'manual' ? manualPage() : page === 'auto' ? autoPage() : page === 'data' ? dataPage() : backupPage()}</main>
  <footer>排課工作室 <span>·</span> 單人排課，專注就好。<a href="./NOTICE.md" target="_blank" rel="noopener">開源授權與來源</a></footer></div>`;
  if (page === 'manual') bindDrag();
}
function empty(title, text, buttons = '') { return `<div class="empty"><span class="empty-icon">${ico('calendar')}</span><h3>${title}</h3><p>${text}</p><div class="empty-actions">${buttons}</div></div>`; }
function manualPage() {
  if (!state.assignments.length) return `<section class="panel welcome"><div class="welcome-copy"><span class="pill">開始你的第一份課表</span><h2>從空白的一週，<br>到井然有序的每一天。</h2><p>建立班級、教師與配課，就能拖曳排課，<br>或讓自動排課引擎先替你安排。</p><div class="row">${button('建立排課資料 ' + ico('arrow'), 'go-data', 'primary')}${button('載入示範學校', 'demo')}</div><small>示範學校包含 3 班、8 位教師與 90 節課程。</small></div><div class="welcome-art" aria-hidden="true"><div class="mini-head">一份剛剛好的課表 <span>MON — FRI</span></div><div class="mini-grid">${Array.from({ length: 20 }, (_, i) => `<i class="mini-cell m${i % 6}">${['國文', '', '數學', '英語', '自然', '', '社會', '藝術'][i % 8]}</i>`).join('')}</div><div class="mini-caption">${ico('check')}讓排課更有條理</div></div></section><div class="info-strip">${ico('shield')}免登入、免安裝。課表與設定只會儲存在這個瀏覽器中。</div>`;
  const picked = selected && (selected.lessonId ? entity(state, 'lessons', selected.lessonId) : null);
  const a = selected && entity(state, 'assignments', selected.assignmentId);
  const list = state.assignments.filter(a => (!filterClass || a.classId === filterClass) && `${name('subjects', a.subjectId)} ${name('teachers', a.teacherId)} ${name('classes', a.classId)}`.includes(search) && assignedPeriods(state, a.id) < a.hours);
  const current = entity(state, view, viewId);
  return `<div class="workbench"><aside class="panel course-tray"><div class="panel-title"><h2>待排課程 <span class="count">${totalPeriods(state) - placedPeriods(state)}</span></h2><span class="subtle">節</span></div><div class="tray-filters"><label class="sr-only" for="course-search">搜尋待排課程</label><div class="search-box">${ico('search')}<input id="course-search" placeholder="搜尋科目、教師…" value="${escape(search)}"></div><label class="sr-only" for="filter-class">待排課程班級</label><select id="filter-class"><option value="">所有班級</option>${options('classes', filterClass)}</select></div><div class="tray-caption">拖曳課程，或點選後再點空格</div><div class="course-list">${list.map(a => {
    const subject = entity(state, 'subjects', a.subjectId), left = a.hours - assignedPeriods(state, a.id);
    return `<button class="course-card ${selected?.assignmentId === a.id && !selected.lessonId ? 'selected' : ''}" draggable="true" data-drag-assignment="${a.id}" data-action="select-course" data-id="${a.id}" style="--course:${subject.color}"><span class="course-top"><strong>${escape(subject.name)}</strong><span class="course-left">待排 ${left} 節</span></span><span>${escape(name('classes', a.classId))} <span class="muted">· ${escape(name('teachers', a.teacherId))}</span></span><small>${a.block > 1 ? `${a.block} 節連堂` : '單節課程'}${a.roomId ? ` · ${escape(name('rooms', a.roomId))}` : ''}</small></button>`;
  }).join('') || '<div class="tray-empty">'+ico('check')+'<p>此篩選下沒有待排課程</p></div>'}</div><div class="tray-footer">${ico('plus')}<a href="#data">管理基礎資料與配課</a></div></aside>
  <section class="panel timetable-panel"><div class="table-toolbar"><div class="segmented" aria-label="課表檢視">${['classes', 'teachers', 'rooms'].map(type => `<button data-action="view" data-type="${type}" class="${view === type ? 'active' : ''}">${typeNames[type]}課表</button>`).join('')}</div><div class="row toolbar-end"><button class="icon-btn" data-action="undo" title="復原" aria-label="復原" ${!history.length ? 'disabled' : ''}>${ico('undo')}</button><button class="icon-btn" data-action="redo" title="重做" aria-label="重做" ${!redo.length ? 'disabled' : ''}>${ico('redo')}</button><span class="divider"></span><button class="icon-btn" data-action="print" title="列印課表" aria-label="列印課表">${ico('print')}</button>${button('CSV 匯出', 'csv', 'small')}</div></div>
  <div class="table-subhead"><div><label class="sr-only" for="view-id">課表對象</label><select id="view-id">${options(view, viewId)}</select><span class="subtle">${escape(state.settings.semester)}</span></div><div class="legend"><i></i>可安排 <i class="legend-fixed"></i>已鎖定</div></div>
  ${a ? `<div class="selection-bar">正在${picked ? '移動' : '安排'}：<strong>${escape(name('classes', a.classId))} ${escape(name('subjects', a.subjectId))}</strong>（${a.block} 節）${button('取消選取', 'cancel-select', 'text-btn')}</div>` : ''}
  ${!current ? empty('尚無' + typeNames[view], '到基礎資料新增後即可檢視課表。') : timetable(current)}
  <div class="table-foot"><span>${ico('lock')}鎖定課程不會被自動重排</span><span>點選課程可移動；× 移回待排區</span></div></section></div>`;
}
function timetable(current) {
  const selectedA = selected && entity(state, 'assignments', selected.assignmentId);
  const scoped = state.lessons.filter(l => entity(state, 'assignments', l.assignmentId)[{ classes: 'classId', teachers: 'teacherId', rooms: 'roomId' }[view]] === current.id);
  let html = `<div class="table-scroll"><table class="timetable"><caption class="print-only">${escape(state.settings.school)} ${escape(current.name)} · ${escape(state.settings.semester)}</caption><thead><tr><th class="period-col">節次</th>${WEEK.slice(0, state.settings.days).map((day, i) => `<th>${day}<small>0${i + 1}</small></th>`).join('')}</tr></thead><tbody>`;
  for (let p = 0; p < state.settings.periods; p++) {
    if (p && p === state.settings.breakAfter) html += `<tr class="break-row"><th></th><td colspan="${state.settings.days}">午 休 ／ 課 程 分 隔</td></tr>`;
    html += `<tr><th class="period-label"><strong>${String(p + 1).padStart(2, '0')}</strong><span>第 ${p + 1} 節</span></th>`;
    for (let d = 0; d < state.settings.days; d++) {
      const l = scoped.find(l => l.day === d && l.period <= p && l.period + entity(state, 'assignments', l.assignmentId).block > p);
      const blocked = current.unavailable?.includes(`${d}:${p}`);
      let errors = [], contextError = false;
      if (selectedA) {
        contextError = selectedA[{ classes: 'classId', teachers: 'teacherId', rooms: 'roomId' }[view]] !== current.id;
        errors = contextError ? ['請切換到此課程所屬的' + typeNames[view] + '課表'] : placementErrors(state, selectedA, d, p, selected.lessonId);
      }
      html += `<td class="slot ${blocked ? 'blocked' : ''} ${selectedA ? errors.length ? 'invalid-slot' : 'valid-slot' : ''}" data-day="${d}" data-period="${p}" title="${escape(errors.join('；'))}">`;
      if (l) {
        const a = entity(state, 'assignments', l.assignmentId), subject = entity(state, 'subjects', a.subjectId);
        html += `<div class="lesson ${l.locked ? 'fixed' : ''} ${selected?.lessonId === l.id ? 'selected' : ''}" draggable="${!l.locked}" data-drag-lesson="${l.id}" style="--course:${subject.color}"><button class="lesson-main" data-action="select-lesson" data-id="${l.id}" aria-label="${escape(subject.name)} ${escape(name('classes', a.classId))} ${WEEK[d]}第${p + 1}節${l.locked ? ' 已鎖定' : ''}"><strong>${escape(subject.name)}${a.block > 1 ? `<small>連 ${p - l.period + 1}/${a.block}</small>` : ''}</strong><span>${escape(view === 'classes' ? name('teachers', a.teacherId) : name('classes', a.classId))}</span>${a.roomId ? `<small>${escape(name('rooms', a.roomId))}</small>` : ''}</button><div class="lesson-tools"><button data-action="lock" data-id="${l.id}" class="micro-btn ${l.locked ? 'locked' : ''}" aria-label="${l.locked ? '解鎖' : '鎖定'}${escape(subject.name)}" title="${l.locked ? '解鎖' : '鎖定'}">${ico(l.locked ? 'lock' : 'unlock')}</button>${!l.locked ? `<button data-action="unplace" data-id="${l.id}" class="micro-btn" title="移回待排區" aria-label="移回待排區">${ico('x')}</button>` : ''}</div></div>`;
      } else html += `<button class="empty-slot" data-action="place" data-day="${d}" data-period="${p}" aria-label="${WEEK[d]}第 ${p + 1} 節${blocked ? ' 不可排課' : ' 空堂'}">${blocked ? '<span>不可排課</span>' : '<span class="slot-plus">＋</span>'}</button>`;
      html += '</td>';
    }
    html += '</tr>';
  }
  return html + '</tbody></table></div>';
}
function autoPage() {
  const issues = preflight(state), locked = state.lessons.filter(l => l.locked).length;
  return `<div class="auto-layout"><section class="panel auto-config"><div class="section-icon">${ico('spark')}</div><h2>一鍵安排全校課表</h2><p class="prose">依照配課與不可排時段，在你的電腦中計算。完成後可先檢查結果，再套用到手動工作台。</p><div class="rule-list"><div>${ico('check')}班級、教師、場地不衝堂</div><div>${ico('check')}遵守不可排時段與科目每日上限</div><div>${ico('check')}連堂不跨午休，保留鎖定課程</div></div><label class="field"><span>搜尋時間上限</span><select id="solve-time" ${worker ? 'disabled' : ''}><option value="3000">3 秒 · 快速嘗試</option><option value="10000" selected>10 秒 · 一般排課</option><option value="30000">30 秒 · 較多限制</option><option value="60000">60 秒 · 深入搜尋</option></select></label><label class="checkbox-label"><input id="keep-all" type="checkbox" ${worker ? 'disabled' : ''}>保留所有已排課程，只填補剩餘課程</label><p class="hint">未勾選時，套用結果會重新安排未鎖定的課程。已鎖定 ${locked} 筆，永遠保留。</p>${worker ? button('停止計算', 'stop-solve', 'danger wide') : button(ico('spark') + '開始自動排課', 'solve', 'primary wide', !state.assignments.length ? 'disabled' : '')}<p class="hint">此版為瀏覽器啟發式搜尋，並非原專案 OR-Tools。搜尋未完成不代表一定無解。</p></section><div class="auto-right"><section class="panel"><div class="panel-title"><h2>排課前檢查</h2><span class="pill ${issues.length ? 'warning' : ''}">${issues.length ? `${issues.length} 項需要注意` : '檢查通過'}</span></div>${!state.assignments.length ? empty('先建立配課資料', '新增班級、教師與科目後，建立各班每週配課。', button('前往基礎資料', 'go-data', 'primary')) : issues.length ? `<ul class="issue-list">${issues.map(x => `<li>${escape(x)}</li>`).join('')}</ul>` : '<div class="check-summary">'+ico('shield')+'<div><strong>基本資料與課表沒有已知衝突</strong><p>將進一步搜尋同時滿足所有條件的安排。</p></div></div>'}</section><section class="panel result-panel" aria-live="polite">${worker ? `<div class="working-orbit">${ico('spark')}</div><h2>正在尋找合適的位置…</h2><p>目前最佳結果 <strong id="progress-count">${progress?.placed || 0} / ${totalPeriods(state)}</strong> 節</p><div class="progress-track"><i id="solve-bar" style="width:${totalPeriods(state) ? (progress?.placed || 0) / totalPeriods(state) * 100 : 0}%"></i></div><p class="hint">計算在背景執行，不會改動目前課表。停止會取消本次計算並保留原課表。</p>` : result ? resultHtml() : '<div class="result-idle">'+ico('calendar')+'<h3>讓每一堂課各就其位</h3><p>按下「開始自動排課」，在這裡查看結果。</p></div>'}</section></div></div>`;
}
function resultHtml() {
  const n = placedPeriods({ ...state, lessons: result.lessons });
  return `<div class="result-title"><span class="pill ${result.complete ? '' : 'warning'}">${result.complete ? '全部排入' : '部分排入'}</span><span class="subtle">耗時 ${(result.elapsed / 1000).toFixed(1)} 秒</span></div><h2>${result.complete ? '全校課表已準備好' : '先保留已找到的好安排'}</h2><p class="result-number">${n}<small> / ${totalPeriods(state)} 節</small></p><p class="hint">結果尚未套用。套用後可繼續拖曳調整，也能使用「復原」返回。</p>${result.remaining.length ? `<div class="unplaced-list"><h3>尚未排入的課程</h3>${result.remaining.map(x => { const a = entity(state, 'assignments', x.assignmentId); return `<div><strong>${escape(name('classes', a.classId))}・${escape(name('subjects', a.subjectId))}<span>剩 ${x.hours} 節</span></strong><p>${escape(x.reason)}</p></div>`; }).join('')}</div>` : ''}<div class="row">${button('套用結果並前往手動排課 ' + ico('arrow'), 'apply-result', 'primary')}${button('捨棄結果', 'discard-result')}</div>`;
}
function dataPage() {
  const counts = Object.entries(typeNames).map(([type, label]) => `<button class="data-tab ${dataTab === type ? 'active' : ''}" data-action="data-tab" data-type="${type}">${label}<span>${state[type].length}</span></button>`).join('');
  return `<section class="panel settings-strip"><div>${ico('calendar')}<div><strong>${escape(state.settings.school)}</strong><p>每週 ${state.settings.days} 天 · 每天 ${state.settings.periods} 節 · ${state.settings.breakAfter && state.settings.breakAfter < state.settings.periods ? `第 ${state.settings.breakAfter} 節後午休` : '無午休分隔'}</p></div></div>${button('學期與節次設定', 'settings')}</section><section class="panel data-panel"><div class="data-top"><div class="data-tabs">${counts}</div>${button(ico('plus') + '新增' + typeNames[dataTab], 'add-entity', 'primary small', `data-type="${dataTab}"`)}</div>${dataTab === 'assignments' ? '<div class="info-inline">先建立班級、教師與科目，再指定各班每週要上幾節課。連堂課程的每週節數須為連堂長度的倍數。</div>' : dataTab !== 'subjects' ? '<div class="info-inline">點選「不可排時段」設定教師會議、班級固定活動或場地不開放的節次。</div>' : '<div class="info-inline">同科每日上限會同時套用到手動與自動排課，例如：國文每天最多 2 節。</div>'}${dataTable()}</section><div class="row data-bottom">${button('載入示範學校', 'demo', 'text-btn')}<span class="hint">只有示範資料，沒有真實教師或學校紀錄。</span></div>`;
}
function dataTable() {
  const list = state[dataTab];
  if (!list.length) return empty('尚未新增' + typeNames[dataTab], '先建立基本資料，再開始安排一週的課程。', button(ico('plus') + '新增' + typeNames[dataTab], 'add-entity', 'primary', `data-type="${dataTab}"`));
  return `<div class="data-scroll"><table class="data-table"><thead><tr>${(dataTab === 'assignments' ? ['班級', '科目 / 教師', '每週節數', '安排方式', '場地', '操作'] : dataTab === 'subjects' ? ['科目名稱', '每日上限', '操作'] : [typeNames[dataTab] + '名稱', '不可排時段', '操作']).map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${list.map(row => `<tr>${dataTab === 'assignments' ? `<td><strong>${escape(name('classes', row.classId))}</strong></td><td><strong>${escape(name('subjects', row.subjectId))}</strong><small>${escape(name('teachers', row.teacherId))}</small></td><td>${assignedPeriods(state, row.id)} / ${row.hours} 節</td><td>${row.block === 1 ? '單節' : row.block + ' 節連堂'}</td><td>${row.roomId ? escape(name('rooms', row.roomId)) : '<span class="muted">一般教室</span>'}</td>` : `<td><strong>${dataTab === 'subjects' ? `<i class="color-dot" style="background:${row.color}"></i>` : ''}${escape(row.name)}</strong></td><td>${dataTab === 'subjects' ? `同班同科最多 ${row.maxPerDay} 節` : button(`${row.unavailable.length} 個時段 · 編輯`, 'availability', 'text-btn small', `data-type="${dataTab}" data-id="${row.id}"`)}</td>`}<td><div class="row">${button('編輯', 'edit-entity', 'text-btn small', `data-type="${dataTab}" data-id="${row.id}"`)}${button('刪除', 'delete-entity', 'text-btn small danger-text', `data-type="${dataTab}" data-id="${row.id}"`)}</div></td></tr>`).join('')}</tbody></table></div>`;
}
function backupPage() {
  return `<div class="backup-grid"><section class="panel backup-card"><div class="section-icon">${ico('backup')}</div><h2>下載完整備份</h2><p class="prose">包含學期設定、基礎資料、所有配課與課表。請將 JSON 檔保存在電腦或自己的雲端硬碟。</p><div class="backup-meta"><span>最近本機儲存</span><strong>${lastSaved ? formatTime(lastSaved) : '尚未儲存'}</strong></div>${button('下載 JSON 備份', 'export', 'primary')}</section><section class="panel backup-card"><div class="section-icon pale">${ico('data')}</div><h2>從備份還原</h2><p class="prose">換電腦或恢復舊課表時，選擇本網站匯出的 JSON 檔。會先檢查格式與衝堂，再由你確認取代目前資料。</p><p class="hint">目前不支援原版系統的 PostgreSQL 備份檔。</p><input id="import-file" type="file" accept=".json,application/json" hidden>${button('選擇備份檔案', 'import')}</section></div><section class="panel snapshot-panel"><div class="panel-title"><div><h2>本機復原紀錄</h2><p>自動保留最近 12 次修改前的資料，與目前課表存在同一個瀏覽器。</p></div><span class="pill">${snapshots.length} 筆紀錄</span></div>${snapshots.length ? `<div class="snapshot-list">${snapshots.map(s => `<div><span class="snapshot-icon">${ico('calendar')}</span><div><strong>${escape(s.label)}前</strong><p>${formatTime(s.at)} · ${s.state.classes.length} 班 · 已排 ${placedPeriods(s.state)} 節</p></div>${button('還原此版本', 'restore-snapshot', 'small', `data-id="${s.id}"`)}</div>`).join('')}</div>` : '<p class="hint padded">開始修改資料後，就會在這裡看到復原紀錄。</p>'}</section><div class="info-strip">${ico('shield')}清除瀏覽器資料會一併刪除課表與復原紀錄。下載的備份檔才是獨立副本。${button('申請保留本機資料', 'persistent', 'small')}</div>`;
}
const formatTime = value => new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Taipei' }).format(new Date(value));

function editEntity(type, id) {
  if (!writable()) return;
  const old = entity(state, type, id);
  let body;
  if (type === 'assignments') {
    if (!state.classes.length || !state.teachers.length || !state.subjects.length) { toast('請先新增至少一個班級、一位教師與一個科目。', true); return; }
    body = `<div class="form-grid">${[['classes', 'classId', '班級'], ['subjects', 'subjectId', '科目'], ['teachers', 'teacherId', '授課教師'], ['rooms', 'roomId', '指定場地']].map(([t, key, label]) => field(label, `<select name="${key}">${options(t, old?.[key], t === 'rooms')}</select>`)).join('')}${field('每週總節數', input('hours', old?.hours || 1, 'type="number" min="1" max="84" required'))}${field('每次安排長度', `<select name="block">${[1, 2, 3].map(n => `<option value="${n}" ${old?.block === n ? 'selected' : ''}>${n === 1 ? '單節' : n + ' 節連堂'}</option>`).join('')}</select>`, '例如每週 4 節、每次 2 節：每週安排兩次連堂。')}</div>${old && assignedPeriods(state, old.id) ? '<p class="warning-text">此配課已有排入課表。修改班級、教師或節數時會重新檢查；不符合規則的變更不會儲存。</p>' : ''}`;
  } else body = field(typeNames[type] + '名稱', input('name', old?.name || '', 'maxlength="100" required autocomplete="off"')) + (type === 'subjects' ? `<div class="form-grid">${field('課程顏色', input('color', old?.color || COLORS[state.subjects.length % COLORS.length], 'type="color"'))}${field('同班同科每日上限', input('maxPerDay', old?.maxPerDay || 2, 'type="number" min="1" max="12" required'))}</div>` : '');
  modal(`${old ? '編輯' : '新增'}${typeNames[type]}`, body, data => {
    const row = type === 'assignments' ? { id: old?.id || uid(), classId: data.get('classId'), subjectId: data.get('subjectId'), teacherId: data.get('teacherId'), roomId: data.get('roomId'), hours: Number(data.get('hours')), block: Number(data.get('block')) } : { id: old?.id || uid(), name: data.get('name'), ...(type === 'subjects' ? { color: data.get('color'), maxPerDay: Number(data.get('maxPerDay')) } : { unavailable: old?.unavailable || [] }) };
    const next = clone(state);
    if (old) next[type] = next[type].map(x => x.id === id ? row : x); else next[type].push(row);
    validateState(next);
    return change(next, `${old ? '編輯' : '新增'}${typeNames[type]}`);
  });
}
function availability(type, id) {
  if (!writable()) return;
  const item = entity(state, type, id);
  let grid = `<p class="hint">勾選的節次為「不可排課」，手動與自動排課都會遵守。</p><div class="availability-grid" style="--days:${state.settings.days}"><span>節次</span>${WEEK.slice(0, state.settings.days).map(x => `<span>${x.replace('星期', '週')}</span>`).join('')}`;
  for (let p = 0; p < state.settings.periods; p++) grid += `<span>${p + 1}</span>${WEEK.slice(0, state.settings.days).map((_, d) => `<label><input type="checkbox" name="unavailable" value="${d}:${p}" ${item.unavailable.includes(`${d}:${p}`) ? 'checked' : ''} aria-label="${WEEK[d]}第${p + 1}節不可排課"><span></span></label>`).join('')}`;
  modal(`${escape(item.name)}・不可排時段`, grid + '</div>', data => {
    const next = clone(state); entity(next, type, id).unavailable = data.getAll('unavailable');
    validateState(next); return change(next, '修改不可排時段');
  });
}
function settings() {
  if (!writable()) return;
  const s = state.settings;
  modal('學期與節次設定', `${field('學校名稱', input('school', s.school, 'required maxlength="100"'))}${field('學期名稱', input('semester', s.semester, 'required maxlength="100"'))}<div class="form-grid">${field('每週上課天數', input('days', s.days, 'type="number" min="1" max="7" required'))}${field('每日節數', input('periods', s.periods, 'type="number" min="1" max="12" required'))}${field('午休／分隔線位於第幾節後', input('breakAfter', s.breakAfter, 'type="number" min="0" max="12" required'), '0 為不分隔。連堂課程不得跨越此處。')}</div><p class="hint">此版全校共用相同節次。縮小天數或節數前，請先移除超出範圍的課程與不可排時段。</p>`, data => {
    const next = clone(state); next.settings = { school: data.get('school'), semester: data.get('semester'), days: Number(data.get('days')), periods: Number(data.get('periods')), breakAfter: Number(data.get('breakAfter')) };
    validateState(next); return change(next, '修改學期設定');
  });
}
function selectCourse(assignmentId, lessonId = null) {
  const a = entity(state, 'assignments', assignmentId);
  if (lessonId && entity(state, 'lessons', lessonId).locked) return toast('請先點鎖頭解鎖，才能移動這堂課。');
  if (!writable()) return;
  selected = { assignmentId, lessonId };
  if (view !== 'classes' && a[{ teachers: 'teacherId', rooms: 'roomId' }[view]] !== viewId) { view = 'classes'; viewId = a.classId; }
  if (view === 'classes') viewId = a.classId;
  render();
}
function place(day, period, payload = selected) {
  if (!payload) return toast('先從左側選取一門待排課程，或點選已排課程。');
  if (!writable()) return;
  const a = entity(state, 'assignments', payload.assignmentId);
  if (!a) return;
  const old = payload.lessonId && entity(state, 'lessons', payload.lessonId);
  if (old?.locked) return toast('此課程已鎖定。', true);
  const key = { classes: 'classId', teachers: 'teacherId', rooms: 'roomId' }[view];
  if (a[key] !== viewId) return toast('請切換到此課程所屬的' + typeNames[view] + '課表。', true);
  if (!old && assignedPeriods(state, a.id) + a.block > a.hours) return toast('這門課已安排完畢。', true);
  const errors = placementErrors(state, a, day, period, payload.lessonId);
  if (errors.length) return toast('無法放入：' + errors.join('；'), true);
  const next = clone(state);
  if (old) Object.assign(entity(next, 'lessons', old.id), { day, period });
  else next.lessons.push({ id: uid(), assignmentId: a.id, day, period, locked: false });
  if (change(next, old ? '移動課程' : '安排課程')) toast(`${name('subjects', a.subjectId)}已安排在${WEEK[day]}第 ${period + 1} 節`);
}
function bindDrag() {
  document.querySelectorAll('[draggable="true"]').forEach(el => {
    el.addEventListener('dragstart', e => {
      if (!writable()) { e.preventDefault(); return; }
      const l = el.dataset.dragLesson && entity(state, 'lessons', el.dataset.dragLesson);
      const payload = { assignmentId: l?.assignmentId || el.dataset.dragAssignment, lessonId: l?.id || null };
      e.dataTransfer.setData('application/x-course', JSON.stringify(payload)); e.dataTransfer.effectAllowed = 'move';
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => { el.classList.remove('dragging'); document.querySelectorAll('.drop-over').forEach(x => x.classList.remove('drop-over')); });
  });
  document.querySelectorAll('.slot').forEach(el => {
    el.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('application/x-course')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('drop-over'); } });
    el.addEventListener('dragleave', () => el.classList.remove('drop-over'));
    el.addEventListener('drop', e => { e.preventDefault(); el.classList.remove('drop-over'); try { const value = JSON.parse(e.dataTransfer.getData('application/x-course')); place(Number(el.dataset.day), Number(el.dataset.period), value); } catch { toast('無法辨識拖曳的課程。', true); } });
  });
}
function navigate(next) { location.hash = next; }
function download(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const fileDate = () => new Date().toISOString().slice(0, 10);
function exportBackup() { download(JSON.stringify({ ...state, exportedAt: new Date().toISOString(), application: 'course-scheduling-pages' }, null, 2), `排課備份_${fileDate()}.json`, 'application/json'); toast('已下載完整備份，請妥善保存。'); }
function exportCsv() {
  const rows = [['班級', '科目', '教師', '星期', '起始節次', '連堂節數', '場地', '已鎖定']];
  state.lessons.slice().sort((a, b) => a.day - b.day || a.period - b.period).forEach(l => { const a = entity(state, 'assignments', l.assignmentId); rows.push([name('classes', a.classId), name('subjects', a.subjectId), name('teachers', a.teacherId), WEEK[l.day], l.period + 1, a.block, a.roomId ? name('rooms', a.roomId) : '', l.locked ? '是' : '否']); });
  const safe = value => { let v = String(value); if (/^[\s]*[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  download('\ufeff' + rows.map(r => r.map(safe).join(',')).join('\r\n'), `全校課表_${fileDate()}.csv`, 'text/csv;charset=utf-8');
}
async function importFile(file) {
  if (!file || !writable()) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error('備份檔不能超過 5 MB。');
    const next = validateState(JSON.parse(await file.text()));
    confirmAction('確認還原備份', `將以「${escape(next.settings.school)}」的資料取代目前內容：${next.classes.length} 班、${next.assignments.length} 筆配課、已排 ${placedPeriods(next)} 節。<br><br>目前資料會先保留在本機復原紀錄，仍建議先下載一份獨立備份。`, () => change(next, '匯入備份'), '還原這份備份');
  } catch (e) { toast('無法匯入：' + e.message, true); }
}
function startSolve() {
  if (!writable() || !state.assignments.length) return;
  const milliseconds = Number($('#solve-time').value), keepAll = $('#keep-all').checked;
  result = null; solveRevision = revision; progress = { placed: 0 };
  try { worker = new Worker(new URL('./solver.worker.js', import.meta.url), { type: 'module' }); }
  catch (e) { return toast('無法啟動排課引擎：' + e.message, true); }
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') {
      progress = data.progress;
      if ($('#progress-count')) $('#progress-count').textContent = `${progress.placed} / ${progress.total}`;
      if ($('#solve-bar')) $('#solve-bar').style.width = `${progress.total ? progress.placed / progress.total * 100 : 0}%`;
    } else if (data.type === 'result') { result = data.result; worker.terminate(); worker = null; render(); toast(result.complete ? '全校課表已排出，請確認後套用。' : '已找到部分安排，請查看尚未排入的課程。'); }
    else { worker.terminate(); worker = null; render(); toast('排課失敗：' + data.message, true); }
  };
  worker.onerror = () => { worker.terminate(); worker = null; render(); toast('排課引擎執行失敗，請確認網頁載入完整後再試。', true); };
  worker.postMessage({ state: clone(state), options: { milliseconds, keepAll } }); render();
}
const actions = {
  'close-modal': () => $('#modal').close(),
  'go-auto': () => navigate('auto'), 'go-data': () => navigate('data'),
  'data-tab': el => { dataTab = el.dataset.type; render(); },
  'add-entity': el => editEntity(el.dataset.type), 'edit-entity': el => editEntity(el.dataset.type, el.dataset.id),
  'availability': el => availability(el.dataset.type, el.dataset.id), settings,
  'delete-entity': el => {
    if (!writable()) return;
    const { type, id } = el.dataset;
    const key = { classes: 'classId', teachers: 'teacherId', subjects: 'subjectId', rooms: 'roomId' }[type];
    const assigned = type === 'assignments' ? [id] : state.assignments.filter(a => a[key] === id).map(a => a.id);
    confirmAction('刪除' + typeNames[type], `確定刪除這筆${typeNames[type]}？${assigned.length ? `將一併移除 ${assigned.length} 筆配課與其已排課程。` : ''}可使用復原返回。`, () => {
      const next = clone(state); next[type] = next[type].filter(x => x.id !== id); next.assignments = next.assignments.filter(a => !assigned.includes(a.id)); next.lessons = next.lessons.filter(l => !assigned.includes(l.assignmentId)); return change(next, '刪除' + typeNames[type]);
    }, '確認刪除');
  },
  'view': el => { view = el.dataset.type; viewId = ''; selected = null; render(); },
  'select-course': el => selectCourse(el.dataset.id),
  'select-lesson': el => { const l = entity(state, 'lessons', el.dataset.id); selectCourse(l.assignmentId, l.id); },
  'cancel-select': () => { selected = null; render(); },
  'place': el => place(Number(el.dataset.day), Number(el.dataset.period)),
  'lock': el => { const next = clone(state); const l = entity(next, 'lessons', el.dataset.id); l.locked = !l.locked; change(next, l.locked ? '鎖定課程' : '解鎖課程'); },
  'unplace': el => { const next = clone(state); if (entity(next, 'lessons', el.dataset.id)?.locked) return; next.lessons = next.lessons.filter(l => l.id !== el.dataset.id); change(next, '移回待排區'); },
  'undo': () => {
    if (!history.length || !writable()) return;
    redo.push(clone(state)); state = history.pop(); selected = null; result = null; persist(); render(); toast('已復原上一次修改。');
  },
  'redo': () => {
    if (!redo.length || !writable()) return;
    history.push(clone(state)); state = redo.pop(); selected = null; result = null; persist(); render();
  },
  'demo': () => { if (writable()) confirmAction('載入示範學校', '將載入 3 班、8 位教師與 90 節的虛構課程，取代目前資料。現有資料會保留在本機復原紀錄。', () => change(demoState(), '載入示範資料'), '載入示範'); },
  'export': exportBackup, csv: exportCsv,
  'import': () => { if (writable()) $('#import-file').click(); },
  'restore-snapshot': el => { const snapshot = snapshots.find(x => x.id === el.dataset.id); if (snapshot && writable()) confirmAction('還原本機紀錄', `還原到 ${formatTime(snapshot.at)}「${escape(snapshot.label)}」之前？目前資料會再建立一筆復原紀錄。`, () => change(clone(snapshot.state), '還原紀錄'), '還原'); },
  'persistent': async () => { const granted = await navigator.storage?.persist?.(); toast(granted ? '瀏覽器已允許保留資料，仍請定期下載備份。' : '瀏覽器未允許持久儲存，請定期下載備份。'); },
  solve: startSolve,
  'stop-solve': () => { worker?.terminate(); worker = null; result = null; render(); toast('已停止計算，目前課表沒有變動。'); },
  'apply-result': () => {
    if (!result || !writable()) return;
    if (solveRevision !== revision) return toast('資料已變更，請重新計算。', true);
    const next = clone(state); next.lessons = clone(result.lessons);
    if (change(next, '套用自動排課')) navigate('manual');
  },
  'discard-result': () => { result = null; render(); },
  print: () => { selected = null; render(); window.print(); },
  reload: () => location.reload(),
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  e.preventDefault();
  try { const value = actions[el.dataset.action]?.(el); if (value?.catch) value.catch(err => toast(err.message, true)); }
  catch (error) { toast(error.message, true); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'view-id') { viewId = e.target.value; selected = null; render(); }
  if (e.target.id === 'filter-class') { filterClass = e.target.value; render(); }
  if (e.target.id === 'import-file') importFile(e.target.files[0]);
});
document.addEventListener('input', e => {
  if (e.target.id === 'course-search') {
    const start = e.target.selectionStart; search = e.target.value; render(); $('#course-search').focus(); $('#course-search').setSelectionRange(start, start);
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && selected) { selected = null; render(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) && !$('#modal').open) { e.preventDefault(); actions[e.shiftKey ? 'redo' : 'undo'](); }
});
window.addEventListener('hashchange', () => { page = Object.hasOwn(tabs, location.hash.slice(1)) ? location.hash.slice(1) : 'manual'; selected = null; render(); });
async function init() {
  page = Object.hasOwn(tabs, location.hash.slice(1)) ? location.hash.slice(1) : 'manual';
  try {
    await openStorage(); const record = await load();
    if (record) {
      state = validateState(record.state); revision = record.revision; lastSaved = record.savedAt;
      snapshots = (Array.isArray(record.snapshots) ? record.snapshots : []).slice(0, 12).filter(s => { try { validateState(s.state); return typeof s.at === 'string' && !isNaN(Date.parse(s.at)); } catch { return false; } });
    }
    storageStatus = '已儲存於此瀏覽器';
  } catch (e) { storageStatus = '儲存失敗'; toast('無法開啟本機資料：' + e.message, true); }
  render();
}
init();
