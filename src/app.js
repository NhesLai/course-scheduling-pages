import { WEEK, COLORS, DOMAINS, WEEK_TYPES, uid, clone, emptyState, entity, assignedPeriods, totalPeriods, placedPeriods, placementErrors, audit, preflight, validateState, demoState, lessonAssignment, placementAssignment, placeLesson, weekWeight, yearRange } from './engine.js';
import { openStorage, load, save, readCloudDocument, cacheCloudDocument, pruneCloudDocuments } from './storage.js';
import runtime from './runtime-config.js';
import { CloudSync } from './cloud-sync.js';
import { createYearState, applyYearRolloverRules, restoreWorkspace, backupRecords } from './workspace.js';
import { teacherLoad, teacherReport, overtimeCategories, updateAssignment, syncCurriculum, assignSubjectTeacher, fillHomeroom } from './management.js';
import { curriculumView, allocationView, allocationTeacherSummary, systemView, versionsView } from './admin-views.js';
import { teacherLabel, resolveTeacher } from './teacher-identity.js';
import { readImportFile } from './spreadsheet-reader.js';
import { planDataImport, applyHomeroomSubjects } from './data-import.js';
import { importToolbar, importPreview } from './import-view.js';
import { createXlsx } from './xlsx.js';
import { courseCards, timetableView } from './timetable-view.js';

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
const tabs = { data:['data','基礎資料'], allocation:['data','配課管理'], manual:['calendar','排課工作台'], auto:['spark','自動排課'], versions:['calendar','版本與發布'], system:['data','系統管理'], backup:['backup','備份與還原'] };
const typeNames = { classes: '班級', teachers: '教師', subjects: '科目', rooms: '場地', assignments: '配課' };
let state = validateState(emptyState()), history = [], redo = [], snapshots = [], page = 'manual', dataTab = 'assignments';
let view = 'classes', viewId = '', selected = null, search = '', filterClass = '';
let years = {}, dataSearch = '';
let suppressClickUntil = 0;
let versions=[], curriculumGrade=1, allocationPhase=1, allocationGrade=1, allocationSubject='', allocationTeacher='', workbenchMode='single', editingGrade=1;
let allocationTeacherQuery='';
let worker = null, result = null, progress = null, solveRevision = '', revision = '', storageStatus = '開啟中', lastSaved = '', stale = false, pending = 0;
let saveQueue = Promise.resolve(), lastRecord = null, cloudStatus = '正在連接雲端…';
const cloudMode = runtime.storage === 'd1';
const cloud = cloudMode ? new CloudSync({
  getCached: readCloudDocument, putCached: cacheCloudDocument, pruneCached: pruneCloudDocuments,
  onStatus: message => { cloudStatus = message; updateStorage(); },
  onConflict: () => { stale = true; cloud?.pause(); render(); },
  onSynced: async ({ revision: cloudRevision, savedAt, localRevision }) => {
    saveQueue = saveQueue.then(async () => {
      if (!lastRecord || stale) return;
      const current = lastRecord;
      const updated = { ...current, cloudRevision, cloudPending: current.revision !== localRevision };
      try {
        await save(updated);
        if (lastRecord.revision === current.revision) lastRecord = updated;
        lastSaved = savedAt;
      } catch {
        storageStatus='儲存失敗';updateStorage();toast('雲端已儲存，但本機快取失敗，請下載備份。',true);
      }
    });
    await saveQueue;
  },
}) : null;
const storageLabel = () => storageStatus === '儲存失敗' ? '本機儲存失敗，請下載備份' : cloudMode ? cloudStatus : storageStatus;
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(runtime.channel==='public'?'course-scheduling-public-trial':cloudMode?'course-scheduling-cloud':'course-scheduling-pages') : null;
channel?.addEventListener('message', e => { if (e.data !== revision) { stale = true; cloud?.pause(); render(); } });
window.addEventListener('beforeunload', e => { if (pending || cloud?.pending || storageStatus === '儲存失敗') { e.preventDefault(); e.returnValue = ''; } });
let toastTimer;
function toast(message, error = false) {
  $('#toast').textContent = message;
  $('#toast').className = `show ${error ? 'error' : ''}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').className = ''; }, error ? 8000 : 4000);
}
function writable() {
  if (cloudMode && !cloud.canEdit) { toast('請先登入並連接正式資料庫，再修改資料。', true); return false; }
  if (stale) { toast('另一個分頁或裝置已更新資料，請先備份，再重新載入。', true); return false; }
  if (worker) { toast('自動排課正在計算，請先停止計算再修改資料。', true); return false; }
  return true;
}
function persist() {
  revision = uid();
  years[state.settings.academicYear] = { state: clone(state), snapshots: clone(snapshots), versions: clone(versions) };
  const record = clone({ state, snapshots, years, activeYear: state.settings.academicYear, revision, savedAt: new Date().toISOString() });
  if (cloudMode) Object.assign(record,{cloudRevision:cloud.revision,cloudPending:true});
  lastRecord=record;
  storageStatus = '儲存中'; pending++; updateStorage();
  saveQueue = saveQueue.then(async () => {
    try { await save(record); lastSaved = record.savedAt; storageStatus = '已儲存於此瀏覽器'; channel?.postMessage(record.revision); if(cloudMode&&!stale)cloud.enqueue(record); }
    catch (e) { storageStatus = '儲存失敗'; toast(`瀏覽器儲存失敗，請立即下載備份。${e.message}`, true); }
    finally { pending--; if (pending && storageStatus !== '儲存失敗') storageStatus = '儲存中'; updateStorage(); }
  });
}
function updateStorage() {
  const node = $('#storage-state');
  if (node) { node.textContent = storageLabel(); node.className = storageStatus === '儲存失敗' ? 'save-error' : ''; }
}
function change(next, label = '編輯資料') {
  if (!writable()) return false;
  try { next = validateState(next); } catch (e) { toast(e.message, true); return false; }
  history.push(clone(state)); if (history.length > 30) history.shift(); redo = [];
  snapshots.unshift({ id: uid(), label, at: new Date().toISOString(), state: clone(state) });
  snapshots = snapshots.slice(0, 12);
  state = next; selected = null; result = null; persist(); render(); return true;
}
function switchYear(year) {
  if (!writable() || !years[year]) return;
  years[state.settings.academicYear] = { state: clone(state), snapshots: clone(snapshots), versions: clone(versions) };
  state = clone(years[year].state); snapshots = clone(years[year].snapshots); versions=clone(years[year].versions||[]);
  history = []; redo = []; selected = null; result = null; filterClass = ''; viewId = ''; search = '';
  persist(); render();
}
function addYear() {
  if (!writable()) return;
  modal('新增國小學年度', `${field('民國學年度', input('year', state.settings.academicYear + 1, 'type="number" min="100" max="200" required'))}<p class="hint">學年度日期自動設定為該年 8 月 1 日至次年 7 月 31 日。</p><label class="checkbox-label"><input type="checkbox" name="copy">帶入目前學年度的基本資料與課程節數</label><div class="year-copy-rules"><strong>帶入新學年度的規則</strong><ul><li>一、三、五年級：保留原班導師及該導師的授課設定。</li><li>二、四、六年級：導師與授課教師留白。</li><li>全部科任配課的授課教師留白，科目與節數保留。</li><li>課表保持空白，超鐘點分類待重新設定。</li></ul><p>原學年度的資料與課表會完整保留。</p></div>`, data => {
    const year = Number(data.get('year'));
    if (years[year]) throw new Error('此學年度已存在，請從上方選單切換。');
    years[year] = { state: createYearState(year, state, data.get('copy') === 'on'), snapshots: [], versions: [] };
    switchYear(year);
  }, '建立學年度');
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
const options = (type, current, blank = false) => `${blank ? '<option value="">不指定場地</option>' : ''}${state[type].map(x => `<option value="${x.id}" ${current === x.id ? 'selected' : ''}>${escape(type==='teachers'?teacherLabel(x):x.name)}</option>`).join('')}`;

function render() {
  if (!state[view].some(x => x.id === viewId)) viewId = state[view][0]?.id || '';
  const total = totalPeriods(state), placed = placedPeriods(state), percent = total ? Math.round(placed / total * 100) : 0;
  $('#app').innerHTML = `<aside class="sidebar"><a class="brand" href="#manual"><span class="brand-mark">${ico('grid')}</span><span>排課工作室<small>國小版 · 108 課綱</small></span></a><div class="workspace-tag"><span class="status-dot"></span>我的排課空間</div><p class="nav-caption">工作台</p><nav aria-label="主選單">${Object.entries(tabs).filter(([key])=>key!=='versions').map(([key, [icon, label]]) => `<a href="#${key}" class="nav-item ${page === key ? 'active' : ''}" ${page === key ? 'aria-current="page"' : ''}>${ico(icon)}<span>${label}</span>${page === key ? '<span class="nav-dot"></span>' : ''}</a>`).join('')}</nav><div class="sidebar-bottom"><div class="local-note">${ico('shield')}<strong>你的課表，留在你的電腦</strong><p>資料僅儲存於此瀏覽器，建議定期下載備份。</p></div><a href="./README.md" target="_blank" rel="noopener">使用說明 ↗</a><span class="edition">v0.3 · GitHub Pages</span></div></aside>
  <div class="workspace"><header class="topbar"><div class="year-controls"><label class="sr-only" for="academic-year">學年度</label><select id="academic-year">${Object.keys(years).sort((a,b)=>b-a).map(y=>`<option value="${y}" ${Number(y)===state.settings.academicYear?'selected':''}>${y} 學年度</option>`).join('')}</select><button class="icon-btn" data-action="add-year" aria-label="新增學年度" title="新增學年度">${ico('plus')}</button><span class="year-range">${yearRange(state.settings.academicYear)}</span></div><div class="save-indicator"><span class="status-dot"></span><span id="storage-state">${escape(storageLabel())}</span></div></header>
  ${runtime.channel==='public'?'<div class="channel-banner"><strong>公開試用版</strong><span>使用虛構示範資料，修改只保存在你的瀏覽器。</span><a class="btn small" href="https://github.com/'+runtime.feedbackRepository+'/issues/new/choose" target="_blank" rel="noopener">回報問題或建議</a></div>':''}
  ${cloudMode?'<div class="cloud-banner"><strong>正式版 · Cloudflare D1</strong><span>'+escape(cloud.email||'請先登入你的帳號')+'</span>'+button('同步雲端','sync-cloud','small')+'<a href="/" class="btn small">重新載入</a><a href="/login" class="btn small">管理者登入</a>'+(cloud.authenticated&&cloud.authMethod==='password'?'<form action="/logout" method="post"><button class="btn small" type="submit">登出</button></form>':'')+'</div>':''}
  ${stale ? '<div class="banner danger">另一個分頁或裝置已更新課表。請先下載目前資料備份，再重新載入最新版本。<button class="btn" data-action="export">下載目前備份</button><button class="btn" data-action="reload">重新載入</button></div>' : ''}
  ${storageStatus === '儲存失敗' ? '<div class="banner danger">目前修改未成功存入瀏覽器，關閉前請下載備份。<button class="btn" data-action="export">下載備份</button></div>' : ''}
  <main><div class="page-heading"><div><p class="eyebrow">${escape(state.settings.semester)}</p><h1>${tabs[page][1]}<span class="heading-note">${page === 'manual' ? '把每一堂課，放在適合的位置。' : page === 'auto' ? '先交給引擎，再由你決定。' : page === 'data' ? '各年級科目、教師與班級。' : page==='allocation'?'三個步驟，完成全校配課。':page==='system'?'基本鐘點與預設事由。':page==='versions'?'保存版本，完成課表發布。':'保留每一次用心安排。'}</span></h1></div><div class="heading-actions">${page === 'manual' ? button(ico('spark') + '前往自動排課', 'go-auto', 'primary') : button(ico('backup') + '下載備份', 'export')}</div></div>
  <div class="stats"><div class="stat"><span>全校排課進度（平均每週）</span><strong>${placed}<small> / ${total} 節</small></strong><div class="progress-track"><i style="width:${percent}%"></i></div></div><div class="stat"><span>待安排節數</span><strong>${total - placed}<small> 節</small></strong><p>${state.assignments.filter(a => assignedPeriods(state, a.id) < a.hours).length} 筆配課尚未完成</p></div><div class="stat"><span>班級 / 教師</span><strong>${state.classes.length}<small> 班 ／ </small>${state.teachers.length}<small> 位</small></strong><p>${escape(state.settings.school)}</p></div><div class="stat health"><span>課表檢查</span><strong>${ico('check')} 無衝堂</strong><p>班級、教師、場地即時檢查</p></div></div>
  ${page === 'manual' ? manualPage() : page === 'auto' ? autoPage() : page === 'data' ? dataPage() : page==='allocation'?allocationPage():page==='system'?systemView(state):page==='versions'?versionsView(state,versions):backupPage()}</main>
  <footer>排課工作室 <span>·</span> 單人排課，專注就好。<span class="release-info">v${escape(runtime.version)} · ${escape(runtime.sourceSha.slice(0,7))}</span><a href="https://github.com/${runtime.feedbackRepository}/issues/new/choose" target="_blank" rel="noopener">問題回報</a><a href="./NOTICE.md" target="_blank" rel="noopener">開源授權與來源</a></footer></div>`;
  if (page === 'manual') bindDrag();
}
function empty(title, text, buttons = '') { return `<div class="empty"><span class="empty-icon">${ico('calendar')}</span><h3>${title}</h3><p>${text}</p><div class="empty-actions">${buttons}</div></div>`; }
function manualPage() {
  if (!state.assignments.length) return `<section class="panel welcome"><div class="welcome-copy"><span class="pill">開始你的第一份課表</span><h2>從空白的一週，<br>到井然有序的每一天。</h2><p>建立班級、教師與配課，就能拖曳排課，<br>或讓自動排課引擎先替你安排。</p><div class="row">${button('建立排課資料 ' + ico('arrow'), 'go-data', 'primary')}${button('載入示範學校', 'demo')}</div><small>示範學校包含 3 班、8 位教師與 90 節課程。</small></div><div class="welcome-art" aria-hidden="true"><div class="mini-head">一份剛剛好的課表 <span>MON — FRI</span></div><div class="mini-grid">${Array.from({ length: 20 }, (_, i) => `<i class="mini-cell m${i % 6}">${['國文', '', '數學', '英語', '自然', '', '社會', '藝術'][i % 8]}</i>`).join('')}</div><div class="mini-caption">${ico('check')}讓排課更有條理</div></div></section><div class="info-strip">${ico('shield')}免登入、免安裝。課表與設定只會儲存在這個瀏覽器中。</div>`;

  const classes=state.classes.filter(c=>c.grade===editingGrade);
  const current=entity(state,view,viewId);
  const scopes=workbenchMode==='grade'&&view==='classes'?classes:current?[current]:[];
  const classIds=scopes.map(c=>c.id);
  const list=state.assignments.filter(a=>(!search||[name('subjects',a.subjectId),name('teachers',a.teacherId),name('classes',a.classId)].join(' ').includes(search))&&(view==='classes'?classIds.includes(a.classId):a[{teachers:'teacherId',rooms:'roomId'}[view]]===viewId)&&(workbenchMode!=='grade'||a.teacherId!==entity(state,'classes',a.classId).homeroomTeacherId));
  const selectedA=selected&&entity(state,'assignments',selected.assignmentId);
  const cards=courseCards(state,list,selected);
  return '<div class="studio-layout"><aside class="workflow-nav"><a href="#manual" class="active">排課工作台</a><a href="#versions">版本與發布</a></aside><div class="studio-area"><section class="panel studio-tools"><div class="table-toolbar"><div class="segmented">'+['classes','teachers','rooms'].map(t=>'<button data-action="view" data-type="'+t+'" class="'+(view===t?'active':'')+'">'+typeNames[t]+'視角</button>').join('')+'</div><div class="row">'+button(ico('undo'),'undo','small',(!history.length?'disabled':'')+' aria-label="復原"')+button(ico('redo'),'redo','small',(!redo.length?'disabled':'')+' aria-label="重做"')+button(ico('print'),'print','small','aria-label="列印課表"')+button('CSV 匯出','csv','small')+'</div></div><div class="mode-toolbar"><div class="segmented">'+button('單班編輯','edit-mode', 'small '+(workbenchMode==='single'?'active':''),'data-mode="single"')+button('學年編輯','edit-mode','small '+(workbenchMode==='grade'?'active':''),'data-mode="grade"')+'</div>'+(workbenchMode==='grade'?'<label>年級 <select id="editing-grade">'+[1,2,3,4,5,6].map(g=>'<option value="'+g+'" '+(editingGrade===g?'selected':'')+'>'+g+' 年級</option>').join('')+'</select></label>':'<label class="view-label">'+typeNames[view]+' <select id="view-id">'+options(view,viewId)+'</select></label>')+'<span class="hint">'+(workbenchMode==='grade'?'每排兩班，顯示整個年級':'可直接編輯目前視角，無須切回班級')+'</span></div></section>'+(selectedA?'<div class="selection-bar">正在安排：'+escape(name('classes',selectedA.classId))+' '+escape(name('subjects',selectedA.subjectId))+button('取消選取','cancel-select','text-btn')+'</div>':'')+'<div class="studio-columns"><div class="'+(workbenchMode==='grade'?'grade-grid':'single-grid')+'">'+(scopes.length?scopes.map(c=>'<section class="panel class-board" data-board="'+c.id+'"><div class="panel-title"><h2>'+escape(c.name)+'</h2><span class="subtle">'+'單雙週合併'+'</span></div>'+timetable(c)+'</section>').join(''):empty('尚無資料','請先建立對應班級、教師或場地。'))+'</div><aside class="panel course-tray right-tray"><div class="panel-title"><h2>'+(workbenchMode==='grade'?'本學年科任課程':'授課教師與科目')+'</h2></div><div class="tray-filters"><div class="search-box">'+ico('search')+'<input id="course-search" aria-label="搜尋授課教師與科目" placeholder="搜尋教師、科目、班級" value="'+escape(search)+'"></div></div><div class="tray-caption">0.5 節先放單週，同格第二堂放雙週；也可點選後點格子</div><div class="course-list">'+(cards||'<p class="hint padded">此範圍沒有課程。</p>')+'</div><div class="tray-footer"><a href="#allocation">前往配課管理</a></div></aside></div></div></div>';
}
function timetable(current) {
  return timetableView(state,current,{view,selected,icons:{lock:ico('lock'),unlock:ico('unlock'),x:ico('x')}});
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
  return `<section class="panel settings-strip"><div>${ico('calendar')}<div><strong>${escape(state.settings.school)}</strong><p>國小一至六年級 · 108 課綱 · ${yearRange(state.settings.academicYear)}<br>每週 ${state.settings.days} 天 · 每天 ${state.settings.periods} 節 · ${state.settings.breakAfter && state.settings.breakAfter < state.settings.periods ? `第 ${state.settings.breakAfter} 節後午休` : '無午休分隔'}</p></div></div>${button('學期與節次設定', 'settings')}</section><section class="panel data-panel"><div class="data-top"><div class="data-tabs">${counts}</div><input id="data-search" class="data-search" aria-label="搜尋基礎資料" placeholder="搜尋班級、科目或教師" value="${escape(dataSearch)}">${button(ico('plus') + '新增' + typeNames[dataTab], 'add-entity', 'primary small', `data-type="${dataTab}"`)}</div>${dataTab === 'assignments' ? '<div class="info-inline">先建立班級、教師與科目，再指定各班每週要上幾節課。連堂課程的每週節數須為連堂長度的倍數。</div>' : dataTab !== 'subjects' ? '<div class="info-inline">點選「不可排時段」設定教師會議、班級固定活動或場地不開放的節次。</div>' : '<div class="info-inline">同科每日上限會同時套用到手動與自動排課，例如：國文每天最多 2 節。</div>'}${state.importInfo ? `<div class="import-summary">來源：${escape(state.importInfo.label)} · 原課表 ${state.importInfo.sourceCells} 格 ${button('查看匯入說明', 'import-report', 'text-btn small')}</div>` : ''}${['teachers','classes'].includes(dataTab)?importToolbar(dataTab):''}${dataTable()}</section><div class="row data-bottom">${button('載入示範學校', 'demo', 'text-btn')}<span class="hint">只有示範資料，沒有真實教師或學校紀錄。</span></div>`;
}
function dataTable() {
  if(dataTab==='subjects')return curriculumView(state,curriculumGrade);
  if(dataTab==='teachers')return teachersTable();
  const list = state[dataTab].filter(r => !dataSearch || (dataTab === 'assignments' ? [name('classes',r.classId),name('teachers',r.teacherId),name('subjects',r.subjectId)] : [r.name, r.domain || '', r.role || '']).join(' ').includes(dataSearch));
  if (!list.length) return empty('沒有符合的' + typeNames[dataTab], '可新增資料，或調整搜尋文字。', button(ico('plus') + '新增' + typeNames[dataTab], 'add-entity', 'primary', 'data-type="'+dataTab+'"'));
  const headings = dataTab === 'assignments' ? ['班級', '科目 / 教師', '授課頻率', '已排 / 平均每週需求', '安排方式', '操作'] : dataTab === 'subjects' ? ['科目名稱','108 課綱領域／課程類別','每日上限','操作'] : dataTab === 'classes' ? ['班級','年級 / 導師','不可排時段','操作'] : ['名稱', ...(dataTab==='teachers'?['身分']:[]), '不可排時段','操作'];
  const rows = list.map(r => {
    let values;
    if (dataTab === 'assignments') values = ['<strong>'+escape(name('classes',r.classId))+'</strong>', '<strong>'+escape(name('subjects',r.subjectId))+'</strong><small>'+escape(name('teachers',r.teacherId))+'</small>', weekWeight(r)===0.5?'0.5 節／次（單雙週）':'每週', assignedPeriods(state,r.id)*weekWeight(r)+' / '+r.hours*weekWeight(r)+' 節', (r.block===1?'單節':r.block+' 節連堂')+(r.roomId?'<small>'+escape(name('rooms',r.roomId))+'</small>':'')];
    else {
      values = ['<strong>'+(dataTab==='subjects'?'<i class="color-dot" style="background:'+r.color+'"></i>':'')+escape(r.name)+'</strong>'];
      if (dataTab==='subjects') values.push(escape(r.domain),'同班同科最多 '+r.maxPerDay+' 節');
      else {
        if (dataTab==='classes') values.push(r.grade+' 年級<small>導師：'+(r.homeroomTeacherId?escape(teacherLabel(entity(state,'teachers',r.homeroomTeacherId))):'未指定')+'</small>');
        if (dataTab==='teachers') values.push(escape(r.role));
        values.push(button(r.unavailable.length+' 個時段 · 編輯','availability','text-btn small','data-type="'+dataTab+'" data-id="'+r.id+'"'));
      }
    }
    values.push('<div class="row">'+button('編輯','edit-entity','text-btn small','data-type="'+dataTab+'" data-id="'+r.id+'"')+button('刪除','delete-entity','text-btn small danger-text','data-type="'+dataTab+'" data-id="'+r.id+'"')+'</div>');
    return '<tr>'+values.map(v=>'<td>'+v+'</td>').join('')+'</tr>';
  });
  return '<div class="data-scroll"><table class="data-table"><thead><tr>'+headings.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
}
function backupPage() {
  return `<div class="backup-grid"><section class="panel backup-card"><div class="section-icon">${ico('backup')}</div><h2>下載學年度備份</h2><p class="prose">包含所有學年度的學期設定、基礎資料、配課、合併課表與單雙週安排。請將 JSON 檔保存在電腦或自己的雲端硬碟。</p><div class="backup-meta"><span>最近本機儲存</span><strong>${lastSaved ? formatTime(lastSaved) : '尚未儲存'}</strong></div><div class="row">${button('下載所有學年度', 'export', 'primary')}${button('僅下載目前學年度', 'export-year')}${button('檢視備份文字', 'backup-text')}</div></section><section class="panel backup-card"><div class="section-icon pale">${ico('data')}</div><h2>從備份還原</h2><p class="prose">換電腦或恢復舊課表時，選擇本網站匯出的 JSON 檔。會先檢查格式與衝堂，再由你確認匯入對應學年度。不同學年度會分開保留。</p><p class="hint">目前不支援原版系統的 PostgreSQL 備份檔。</p><input id="import-file" type="file" accept=".json,application/json" hidden>${button('選擇備份檔案', 'import')}${button('貼上備份文字', 'paste-backup')}</section></div><section class="panel snapshot-panel"><div class="panel-title"><div><h2>復原紀錄</h2><p>${cloudMode ? '自動保留最近 12 次修改前的資料，並隨課表同步至雲端。' : '自動保留最近 12 次修改前的資料，與目前課表存在同一個瀏覽器。'}</p></div><span class="pill">${snapshots.length} 筆紀錄</span></div>${snapshots.length ? `<div class="snapshot-list">${snapshots.map(s => `<div><span class="snapshot-icon">${ico('calendar')}</span><div><strong>${escape(s.label)}前</strong><p>${formatTime(s.at)} · ${s.state.classes.length} 班 · 已排 ${placedPeriods(s.state)} 節</p></div>${button('還原此版本', 'restore-snapshot', 'small', `data-id="${s.id}"`)}</div>`).join('')}</div>` : '<p class="hint padded">開始修改資料後，就會在這裡看到復原紀錄。</p>'}</section><div class="info-strip">${ico('shield')}${cloudMode ? '雲端同步成功後可在其他裝置登入讀取；尚未同步的修改仍只在此瀏覽器。請定期下載獨立備份。' : '清除瀏覽器資料會一併刪除課表與復原紀錄。下載的備份檔才是獨立副本。'}${button('申請保留本機資料', 'persistent', 'small')}</div>`;
}
const formatTime = value => new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Taipei' }).format(new Date(value));
function subjectChooser(label,key,selected){
  return `<fieldset class="subject-options"><legend>${label}</legend><div>${state.subjects.map(s=>`<label><input type="checkbox" name="${key}" value="${s.id}" ${selected.includes(s.id)?'checked':''}><span>${escape(s.name)}</span></label>`).join('')||'<p class="hint">請先建立科目。</p>'}</div></fieldset>`;
}
async function importFoundationFile(file){
  if(!file||!writable())return;
  const startRevision=revision,year=state.settings.academicYear;
  try{
    toast('正在讀取教師與班級資料…');
    const input=await readImportFile(file);
    if(revision!==startRevision||state.settings.academicYear!==year)throw new Error('讀取期間資料已變更，請重新選擇檔案。');
    const plan=planDataImport(state,input);
    modal('確認匯入教師與班級',importPreview(plan,year,file.name),()=>{
      if(revision!==startRevision||state.settings.academicYear!==year)throw new Error('預覽後資料已變更，請取消並重新匯入。');
      if(!writable())return false;
      const saved=change(plan.next,'匯入教師與班級檔案');
      if(saved)toast('已匯入教師與班級，導師與指定科目已帶入配課管理。');
      return saved;
    },'確認匯入');
  }catch(error){toast('無法匯入：'+error.message,true);}
}
function selectAllocationTeacher(input,complete){
  allocationTeacherQuery=input.value;
  const teacher=resolveTeacher(state.teachers,input.value);
  allocationTeacher=teacher?.id||'';
  if(complete&&teacher){allocationTeacherQuery=teacherLabel(teacher);input.value=allocationTeacherQuery;}
  const hint=$('#allocation-teacher-selected');
  if(hint)hint.textContent=teacher?'已選擇 '+teacherLabel(teacher):input.value?'請輸入完整編號或姓名，或從建議清單選擇。':'可輸入編號、姓名，或從建議清單選擇。';
  const summary=$('#allocation-teacher-summary');if(summary)summary.innerHTML=allocationTeacherSummary(state,allocationTeacher);
}

function editEntity(type, id) {
  if (!writable()) return;
  const old = entity(state, type, id);
  let body;
  if (type === 'assignments') {
    if (!state.classes.length || !state.teachers.length || !state.subjects.length) return toast('請先新增班級、教師與科目。',true);
    body = '<div class="form-grid">'+[['classes','classId','班級'],['subjects','subjectId','科目'],['teachers','teacherId','授課教師'],['rooms','roomId','場地']].map(([t,k,label])=>field(label,'<select name="'+k+'">'+(t==='teachers'?'<option value="">待指定教師</option>':'')+options(t,old?.[k],t==='rooms')+'</select>')).join('')+field('每週平均節數',input('hours',old?old.hours*weekWeight(old):1,'type="number" min="0.5" max="35" step="0.5" required'))+field('每次安排長度','<select name="block">'+[1,2,3].map(n=>'<option value="'+n+'" '+(old?.block===n?'selected':'')+'>'+n+' 節</option>').join('')+'</select>')+'</div><p class="hint">1.5 節會拆成每週 1 節與單雙週 0.5 節。半節課在同一格先放單週、再放雙週；變更既有配課時，受影響的課程會回到待排區。</p>';
  } else {
    body = field(typeNames[type]+'名稱',input('name',old?.name||'','maxlength="100" required autocomplete="off"'));
    if (type==='subjects') body += field('108 課綱領域／課程類別','<select name="domain">'+DOMAINS.map(d=>'<option '+(old?.domain===d?'selected':'')+'>'+d+'</option>').join('')+'</select>')+'<div class="form-grid">'+field('課程顏色',input('color',old?.color||COLORS[state.subjects.length%COLORS.length],'type="color"'))+field('同班同科每日上限',input('maxPerDay',old?.maxPerDay||2,'type="number" min="1" max="7" required'))+'</div>';
    if (type==='classes') body += '<div class="form-grid">'+field('國小年級','<select name="grade">'+[1,2,3,4,5,6].map(n=>'<option value="'+n+'" '+(old?.grade===n?'selected':'')+'>'+n+' 年級</option>').join('')+'</select>')+field('導師','<select name="homeroomTeacherId"><option value="">未指定導師</option>'+options('teachers',old?.homeroomTeacherId)+'</select>')+'</div>';
    if (type==='teachers') body += field('教師編號',input('code',old?.code||'','maxlength="40" autocomplete="off"'), '以文字保存，例如 001、T001。')+field('身分',input('role',old?.role||'任課','maxlength="20"'))+field('導師授課班級','<select name="homeroomClass"><option value="">不擔任導師</option>'+state.classes.map(c=>'<option value="'+c.id+'" '+(c.homeroomTeacherId===old?.id?'selected':'')+'>'+escape(c.name)+'</option>').join('')+'</select>')+subjectChooser('任教科目','subjectIds',old?.subjectIds||[]);
    if (type==='classes') body += subjectChooser('預設導師授課科目','homeroomSubjectIds',old?.homeroomSubjectIds||[]);
  }
  modal((old?'編輯':'新增')+typeNames[type],body,data=>{
    if(type==='assignments'){
      const result=updateAssignment(state,{classId:data.get('classId'),subjectId:data.get('subjectId'),teacherId:data.get('teacherId'),roomId:data.get('roomId'),hours:Number(data.get('hours')),block:Number(data.get('block'))},old?.id);
      const saved=change(result.next,(old?'編輯':'新增')+'配課');
      if(saved&&result.removed)toast('配課已更新，'+result.removed+' 堂課已移回待排區。');
      return saved;
    }
    const row = {id:old?.id||uid(),name:data.get('name'),...(type==='subjects'?{color:data.get('color'),maxPerDay:Number(data.get('maxPerDay')),domain:data.get('domain')}:{unavailable:old?.unavailable||[]}),...(type==='classes'?{grade:Number(data.get('grade')),homeroomTeacherId:data.get('homeroomTeacherId'),homeroomSubjectIds:data.getAll('homeroomSubjectIds')}:{}),...(type==='teachers'?{role:data.get('role'),code:data.get('code'),subjectIds:data.getAll('subjectIds')}: {})};
    const next=clone(state);
    if(type==='teachers'&&old)Object.assign(row,{baseHours:old.baseHours,reductions:old.reductions,overtime:old.overtime,overtimeConfigured:old.overtimeConfigured});
    if(old) next[type]=next[type].map(x=>x.id===id?row:x);else next[type].push(row);
    if(type==='teachers'){for(const c of next.classes)if(c.homeroomTeacherId===row.id)c.homeroomTeacherId='';const chosen=entity(next,'classes',data.get('homeroomClass'));if(chosen)chosen.homeroomTeacherId=row.id;}
    const affected=type==='classes'?[row.id]:type==='teachers'?[data.get('homeroomClass')].filter(Boolean):[];
    const adjustment=affected.length?applyHomeroomSubjects(next,affected):{next,removed:0};
    validateState(adjustment.next);
    if(adjustment.removed){confirmAction('確認導師授課調整','授課教師變更後，'+adjustment.removed+' 堂已排課程會退回待排區。套用前會保存復原紀錄。',()=>change(adjustment.next,'調整導師授課'),'確認套用');return false;}
    return change(adjustment.next,(old?'編輯':'新增')+typeNames[type]);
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
  modal('學期與節次設定', `${field('學校名稱', input('school', s.school, 'required maxlength="100"'))}${field('學期名稱', input('semester', s.semester, 'required maxlength="100"'))}<div class="form-grid">${field('每週上課天數', input('days', s.days, 'type="number" min="1" max="5" required'))}${field('每日節數', input('periods', s.periods, 'type="number" min="1" max="7" required'))}${field('午休／分隔線位於第幾節後', input('breakAfter', s.breakAfter, 'type="number" min="0" max="12" required'), '0 為不分隔。連堂課程不得跨越此處。')}</div><p class="hint">此版全校共用相同節次。縮小天數或節數前，請先移除超出範圍的課程與不可排時段。</p>`, data => {
    const next = clone(state); next.settings = { ...state.settings, school: data.get('school'), semester: data.get('semester'), days: Number(data.get('days')), periods: Number(data.get('periods')), breakAfter: Number(data.get('breakAfter')) };
    validateState(next); return change(next, '修改學期設定');
  });
}
function selectCourse(assignmentId, lessonId = null) {
  const a = entity(state, 'assignments', assignmentId);
  if (lessonId && entity(state, 'lessons', lessonId).locked) return toast('請先點鎖頭解鎖，才能移動這堂課。');
  if (!writable()) return;
  selected = { assignmentId, lessonId };
  if (view !== 'classes' && a[{ teachers: 'teacherId', rooms: 'roomId' }[view]] !== viewId) { view = 'classes'; viewId = a.classId; }
  if (view === 'classes') {viewId = a.classId;if(workbenchMode==='grade')editingGrade=entity(state,'classes',a.classId).grade;}
  render();
}
function place(day, period, payload = selected, targetId=viewId) {
  if (!payload) return toast('先從右側選取一門待排課程，或點選已排課程。');
  if (!writable()) return;
  const a = entity(state, 'assignments', payload.assignmentId);
  if (!a) return;
  const old = payload.lessonId && entity(state, 'lessons', payload.lessonId);
  if (old?.locked) return toast('此課程已鎖定。', true);
  const key = { classes: 'classId', teachers: 'teacherId', rooms: 'roomId' }[view];
  if (a[key] !== targetId) return toast('請切換到此課程所屬的' + typeNames[view] + '課表。', true);
  if (!old && assignedPeriods(state, a.id) + a.block > a.hours) return toast('這門課已安排完畢。', true);
  try {
    const next = placeLesson(state,a.id,day,period,payload.lessonId);
    const chosen = placementAssignment(state,a,day,period,payload.lessonId);
    if (change(next, old ? '移動課程' : '安排課程')) toast(`${name('subjects', a.subjectId)}${weekWeight(a)===0.5?'（'+WEEK_TYPES[chosen.week]+'）':''}已安排在${WEEK[day]}第 ${period + 1} 節`);
  } catch(error) { toast('無法放入：'+error.message,true); }
}
function bindDrag() {
  document.querySelectorAll('[data-drag-assignment], [data-drag-lesson]').forEach(el=>{
    el.draggable=false;
    el.addEventListener('pointerdown',e=>{
      if(e.button!==0 || el.disabled || e.target.closest('.lesson-tools')) return;
      const l=el.dataset.dragLesson&&entity(state,'lessons',el.dataset.dragLesson);
      if(l?.locked || !writable()) return;
      const payload={assignmentId:l?.assignmentId||el.dataset.dragAssignment,lessonId:l?.id||null};
      const startX=e.clientX,startY=e.clientY; let ghost=null,over=null;
      const move=event=>{
        if(!ghost && Math.hypot(event.clientX-startX,event.clientY-startY)<7)return;
        event.preventDefault();
        if(!ghost){ghost=el.cloneNode(true);ghost.classList.add('drag-ghost');ghost.setAttribute('aria-hidden','true');ghost.style.width=Math.min(el.getBoundingClientRect().width,220)+'px';document.body.append(ghost);el.classList.add('dragging');}
        ghost.style.left=event.clientX+12+'px';ghost.style.top=event.clientY+12+'px';
        over?.classList.remove('drop-over');over=document.elementFromPoint(event.clientX,event.clientY)?.closest('.slot');over?.classList.add('drop-over');
      };
      const finish=event=>{
        document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',finish);document.removeEventListener('pointercancel',cancel);
        over?.classList.remove('drop-over');el.classList.remove('dragging');
        if(ghost){ghost.remove();suppressClickUntil=Date.now()+350;const slot=document.elementFromPoint(event.clientX,event.clientY)?.closest('.slot');if(slot)place(Number(slot.dataset.day),Number(slot.dataset.period),payload,slot.dataset.viewId);}
      };
      const cancel=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',finish);document.removeEventListener('pointercancel',cancel);ghost?.remove();over?.classList.remove('drop-over');el.classList.remove('dragging');};
      document.addEventListener('pointermove',move,{passive:false});document.addEventListener('pointerup',finish);document.addEventListener('pointercancel',cancel);
    });
  });
}
function navigate(next) { location.hash = next; }
function download(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const fileDate = () => new Date().toISOString().slice(0, 10);
function backupPayload(currentOnly=false) {
  years[state.settings.academicYear]={state:clone(state),snapshots:clone(snapshots),versions:clone(versions)};
  const selectedYears=currentOnly?[years[state.settings.academicYear]]:Object.values(years);
  return {application:'course-scheduling-pages',workspaceVersion:2,activeYear:state.settings.academicYear,years:selectedYears.map(y=>({state:y.state,versions:y.versions||[]})),exportedAt:new Date().toISOString()};
}
function exportBackup(currentOnly=false) {
  download(JSON.stringify(backupPayload(currentOnly),null,2),'排課備份_'+(currentOnly?state.settings.academicYear+'學年度_':'所有學年度_')+fileDate()+'.json','application/json');
  toast('已送出備份下載，請確認檔案已存入你的電腦。');
}
function showBackupText(){
  modal('所有學年度備份文字','<p class="prose">可複製這份 JSON，到正式版的「貼上備份文字」匯入所有學年度與保存版本。</p>'+field('所有學年度備份 JSON','<textarea class="backup-json" readonly>'+escape(JSON.stringify(backupPayload(false)))+'</textarea>'),()=>true,'關閉');
}
function pasteBackupText(){
  if(!writable())return;
  modal('貼上學年度備份','<p class="prose">驗證通過後匯入對應學年度。相同學年度會被取代，並保留取代前的復原紀錄。</p>'+field('備份 JSON','<textarea class="backup-json" name="backupJson" required></textarea>'),data=>{
    const records=backupRecords(JSON.parse(data.get('backupJson')));
    return importStates(records.map(x=>x.state),records);
  },'驗證並匯入');
}
function exportCsv() {
  const rows = [['班級', '科目', '教師', '星期', '起始節次', '連堂節數', '場地', '已鎖定', '適用週別']];
  state.lessons.slice().sort((a, b) => a.day - b.day || a.period - b.period).forEach(l => { const a = entity(state, 'assignments', l.assignmentId); rows.push([name('classes', a.classId), name('subjects', a.subjectId), name('teachers', a.teacherId), WEEK[l.day], l.period + 1, a.block, a.roomId ? name('rooms', a.roomId) : '', l.locked ? '是' : '否', WEEK_TYPES[lessonAssignment(state,l).week || 'both']]); });
  const safe = value => { let v = String(value); if (/^[\s]*[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  download('\ufeff' + rows.map(r => r.map(safe).join(',')).join('\r\n'), `全校課表_${fileDate()}.csv`, 'text/csv;charset=utf-8');
}
function importStates(states, records=[]) {
  if(!writable())return false;
  years[state.settings.academicYear]={state:clone(state),snapshots:clone(snapshots),versions:clone(versions)};
  for(const incoming of states){
    const key=incoming.settings.academicYear,previous=years[key];
    const recover=previous?[{id:uid(),label:'匯入備份',at:new Date().toISOString(),state:clone(previous.state)},...previous.snapshots].slice(0,12):[];
    years[key]={state:clone(incoming),snapshots:recover,versions:clone(records.find(x=>x.state.settings.academicYear===key)?.versions||previous?.versions||[])};
  }
  const current=years[states[0].settings.academicYear];state=clone(current.state);snapshots=clone(current.snapshots);versions=clone(current.versions||[]);
  history=[];redo=[];result=null;selected=null;filterClass='';viewId='';search='';dataSearch='';persist();render();toast('已匯入學年度資料。');return true;
}
async function importFile(file) {
  if(!file||!writable())return;
  try{
    if(file.size>100*1024*1024)throw new Error('備份檔不能超過 100 MB。');
    const records=backupRecords(JSON.parse(await file.text())),states=records.map(x=>x.state);
    confirmAction('確認還原備份',states.map(s=>s.settings.academicYear+' 學年度：'+escape(s.settings.school)+'，'+s.classes.length+' 班、'+s.assignments.length+' 筆配課、平均每週已排 '+placedPeriods(s)+' 節。').join('<br>')+'<br><br>相同學年度會被取代並保留復原紀錄，不同學年度會分開保留。',()=>importStates(states,records),'還原這份備份');
  }catch(e){toast('無法匯入：'+e.message,true);}
}
function allocationPage(){
  if(!state.subjects.some(s=>s.id===allocationSubject))allocationSubject=state.subjects[0]?.id||'';
  return allocationView(state,allocationPhase,allocationSubject,allocationTeacher,allocationGrade,Boolean(years[state.settings.academicYear-1])&&!state.lessons.length,allocationTeacherQuery);
}
function teachersTable(){
  const list=state.teachers.filter(t=>!dataSearch||[t.code,t.name,t.role,...t.subjectIds.map(id=>name('subjects',id)),...state.classes.filter(c=>c.homeroomTeacherId===t.id).map(c=>c.name)].join(' ').toLocaleLowerCase('zh-TW').includes(dataSearch.toLocaleLowerCase('zh-TW')));
  return '<div class="panel-actions">'+button('下載全部教師超鐘點 Excel','export-hours','primary')+'<span class="hint">平均授課節數依配課計算；單雙週各計 0.5。</span></div><div class="data-scroll"><table class="data-table"><thead><tr><th>教師編號</th><th>教師</th><th>身分 / 導師班級</th><th>授課 / 基本</th><th>減課</th><th>超鐘點</th><th>任教科目與節數</th><th>操作</th></tr></thead><tbody>'+list.map(t=>{const x=teacherLoad(state,t.id),subjects=new Map();for(const a of x.assignments)subjects.set(a.subjectId,(subjects.get(a.subjectId)||0)+a.hours*(a.week==='both'?1:.5));return '<tr><td>'+escape(t.code||'未設定')+'</td><td><strong>'+escape(t.name)+'</strong></td><td>'+escape(x.homerooms.length?'導師':t.role)+'<small>'+escape(x.homerooms.map(c=>c.name).join('、'))+'</small></td><td>'+x.teaching+' / '+x.required+' 節</td><td>'+x.reductions+' 節</td><td><strong>'+x.overtime+' 節</strong>'+(x.unallocated?'<small class="danger-text">分類差額 '+x.unallocated+'</small>':'')+'</td><td class="subject-summary">'+[...subjects].map(([id,n])=>escape(name('subjects',id))+' '+n).join('；')+(t.subjectIds.length?'<small>任教科目：'+t.subjectIds.map(id=>escape(name('subjects',id))).join('、')+'</small>':'')+'</td><td><div class="row">'+button('編輯教師','edit-entity','text-btn small','data-type="teachers" data-id="'+t.id+'"')+button('鐘點與減課','teacher-hours','text-btn small','data-id="'+t.id+'"')+'</div></td></tr>';}).join('')+'</tbody></table></div>';
}
function saveCurriculum(){
  const next=clone(state),rows=[...document.querySelectorAll('[data-curriculum-hours]')].map(el=>({grade:curriculumGrade,subjectId:el.dataset.curriculumHours,hours:Number(el.value),halfWeek:state.curriculum.find(r=>r.grade===curriculumGrade&&r.subjectId===el.dataset.curriculumHours)?.halfWeek||'odd'}));
  next.curriculum=[...next.curriculum.filter(r=>r.grade!==curriculumGrade),...rows];
  if(change(next,'修改年級科目節數'))toast('已儲存 '+curriculumGrade+' 年級設定。原有課表保持不變，可到配課第一階段套用需求。');
}
function applyCurriculum(overwrite){
  if(!writable())return;
  const r=syncCurriculum(state,allocationGrade,overwrite);
  confirmAction('套用 '+allocationGrade+' 年級配課需求','將新增 '+r.added+' 筆班級科目需求，調整 '+r.changed+' 筆既有需求。'+(r.removed?'受影響的 '+r.removed+' 堂已排課程會退回待排區。':'原有課表位置不變。'),()=>change(r.next,'更新年級配課需求'),'套用');
}
function updateAllocationSelection(){
  const ids=[...document.querySelectorAll('#allocation-classes input:checked')].map(el=>el.value);
  const hours=state.assignments.filter(a=>a.subjectId===allocationSubject&&ids.includes(a.classId)).reduce((n,a)=>n+a.hours*(a.week==='both'?1:.5),0);
  const node=$('#allocation-selection');if(node)node.textContent='已選 '+ids.length+' 班，需求平均每週 '+hours+' 節';
}
function applySubjectTeacher(){
  if(!writable())return;
  const ids=[...document.querySelectorAll('#allocation-classes input:checked')].map(el=>el.value);
  if(!allocationTeacher||!ids.length)return toast('請先選教師，並勾選要授課的班級。',true);
  const r=assignSubjectTeacher(state,allocationTeacher,allocationSubject,ids);
  confirmAction('設定科任配課','將 '+escape(name('teachers',allocationTeacher))+' 設為所選班級「'+escape(name('subjects',allocationSubject))+'」的授課教師，共變更 '+r.changed+' 筆配課。'+(r.removed?'原有 '+r.removed+' 堂課會退回待排區以重新檢查衝堂。':''),()=>change(r.next,'設定科任教師'),'套用配課');
}
function resetNewYearTeachers(){
  if(!writable())return;
  if(!years[state.settings.academicYear-1])return toast('請先建立前一學年度，再帶入新年度資料。',true);
  const next=applyYearRolloverRules(state);
  const homerooms=state.classes.filter((c,i)=>c.homeroomTeacherId!==next.classes[i].homeroomTeacherId).length;
  const assignments=state.assignments.filter((a,i)=>a.teacherId!==next.assignments[i].teacherId).length;
  confirmAction('套用 '+state.settings.academicYear+' 學年度留白規則','保留一、三、五年級原班導師及其授課設定；將清空 '+homerooms+' 班的偶數年級導師，以及 '+assignments+' 筆配課的授課教師。科目、節數與其他基本資料保留，超鐘點分類待重新設定。套用前會保存本年度復原紀錄，其他學年度不受影響。',()=>change(next,'套用新年度留白規則'),'套用留白規則');
}
function saveSystem(){
  const next=clone(state);
  next.system={homeroomHours:Number($('#system-homeroom').value),subjectHours:Number($('#system-subject').value),overtimeReasons:{moe:$('#reasons-moe').value.split('\n').map(x=>x.trim()).filter(Boolean),project:$('#reasons-project').value.split('\n').map(x=>x.trim()).filter(Boolean)}};
  if(change(next,'修改系統鐘點設定'))toast('已更新基本節數與超鐘點預設事由。');
}
function editTeacherHours(id){
  if(!writable())return;
  const t=entity(state,'teachers',id),x=teacherLoad(state,id);
  const choices=(key)=>{const original=x.entries.find(e=>e.category===key)?.reason;return [...new Set([...(state.system.overtimeReasons[key]||[]),...(original?[original]:[])])].map(r=>'<option '+(r===original?'selected':'')+'>'+escape(r)+'</option>').join('');};
  const body='<p class="prose">目前配課平均每週 '+x.teaching+' 節，調整後基本 '+x.required+' 節，超鐘點 '+x.overtime+' 節。</p>'+field('個別基本節數（留白使用系統預設）',input('baseHours',t.baseHours??'','type="number" min="0" max="35" step="0.5"'))+'<h3>減課事由</h3>'+(t.reductions||[]).map((r,i)=>'<div class="reduction-row">'+input('reductionReason'+i,r.reason,'maxlength="100" required')+input('reductionHours'+i,r.hours,'type="number" min="0" max="35" step="0.5" required')+'<label><input name="removeReduction'+i+'" type="checkbox">移除</label></div>').join('')+'<div class="form-grid">'+field('新增減課事由',input('newReductionReason','','maxlength="100"'))+field('新增減課節數',input('newReductionHours',0,'type="number" min="0" max="35" step="0.5"'))+'</div><h3>超鐘點分類與事由</h3><label class="checkbox-label"><input type="checkbox" name="automatic">本次將全部超鐘點列入教育部預設事由</label>'+Object.entries(overtimeCategories).map(([key,label])=>'<div class="form-grid">'+field(label+'節數',input(key+'Hours',x.entries.filter(e=>e.category===key).reduce((n,e)=>n+e.hours,0),'type="number" min="0" max="35" step="0.5"'))+field(label+'事由','<select name="'+key+'Reason">'+choices(key)+'</select>')+'</div>').join('')+'<p class="hint">未填的分類會保留在「待分配節數」。儲存分類時，兩類合計須與實際超鐘點一致。</p>';
  modal(escape(t.name)+'・鐘點與減課',body,data=>{
    const next=clone(state),teacher=entity(next,'teachers',id);teacher.baseHours=data.get('baseHours')===''?null:Number(data.get('baseHours'));
    teacher.reductions=(t.reductions||[]).flatMap((r,i)=>data.get('removeReduction'+i)?[]:[{id:r.id,reason:data.get('reductionReason'+i),hours:Number(data.get('reductionHours'+i))}]);
    const added=Number(data.get('newReductionHours'));if(added>0)teacher.reductions.push({id:uid(),reason:data.get('newReductionReason'),hours:added});
    teacher.overtimeConfigured=true;
    teacher.overtime=teacher.overtimeConfigured?Object.keys(overtimeCategories).flatMap(key=>Number(data.get(key+'Hours'))>0?[{id:uid(),category:key,reason:data.get(key+'Reason'),hours:Number(data.get(key+'Hours'))}]:[]):[];
    if(data.get('automatic')){const amount=teacherLoad(next,id).overtime;teacher.overtime=amount?[{id:uid(),category:'moe',reason:state.system.overtimeReasons.moe[0],hours:amount}]:[];}validateState(next);const load=teacherLoad(next,id);if(load.reductions>load.base)throw new Error('減課合計不可超過基本節數。');if(teacher.overtimeConfigured&&load.unallocated!==0)throw new Error('實際超鐘點為 '+load.overtime+' 節，請調整兩類分配節數。');
    return change(next,'修改教師鐘點與減課');
  });
}
function exportTeacherHours(){
  const report=teacherReport(state),bytes=createXlsx(report.headers,report.rows,'教師超鐘點');
  download(bytes,state.settings.academicYear+'學年度_教師超鐘點_'+fileDate()+'.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  toast('已送出全部教師超鐘點 Excel 下載。');
}
function saveVersion(){
  if(!writable())return;
  if(versions.length>=40)return toast('每學年度最多保留 40 個版本，請先下載備份。',true);
  modal('儲存課表版本',field('版本名稱',input('versionName',state.settings.semester+' 課表版本 '+(versions.length+1),'required maxlength="100"')),data=>{
    versions.unshift({id:uid(),name:String(data.get('versionName')).trim(),at:new Date().toISOString(),status:'draft',state:clone(state)});persist();render();
  },'儲存版本');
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
  'curriculum-grade':el=>{curriculumGrade=Number(el.dataset.grade);render();},
  'allocation-phase':el=>{allocationPhase=Number(el.dataset.phase);render();},
  'allocation-subject':el=>{allocationSubject=el.dataset.id;render();},
  'allocation-select-all':()=>{document.querySelectorAll('#allocation-classes input').forEach(x=>x.checked=true);updateAllocationSelection();},
  'allocation-select-none':()=>{document.querySelectorAll('#allocation-classes input').forEach(x=>x.checked=false);updateAllocationSelection();},
  'save-curriculum':saveCurriculum,
  'sync-curriculum':()=>applyCurriculum(false),
  'overwrite-curriculum':()=>applyCurriculum(true),
  'assign-teacher':applySubjectTeacher,
  'reset-new-year-teachers':resetNewYearTeachers,
  'fill-homeroom':()=>{const r=fillHomeroom(state);confirmAction('其餘課程由導師授課','將補入 '+r.filled+' 筆配課。'+(r.missing?'另有 '+r.missing+' 筆尚未設定班級導師。':''),()=>change(r.next,'導師補齊配課'),'套用');},
  'teacher-hours':el=>editTeacherHours(el.dataset.id),
  'export-hours':exportTeacherHours,
  'save-system':saveSystem,
  'edit-mode':el=>{workbenchMode=el.dataset.mode;selected=null;if(workbenchMode==='grade')view='classes';render();},
  'save-version':saveVersion,
  'restore-version':el=>{const v=versions.find(x=>x.id===el.dataset.id);if(v)confirmAction('還原課表版本','以「'+escape(v.name)+'」取代目前工作課表？目前工作課表會保留復原紀錄。',()=>change(clone(v.state),'還原課表版本'),'還原');},
  'export-version':el=>{const v=versions.find(x=>x.id===el.dataset.id);if(v)download(JSON.stringify(v.state,null,2),'課表版本_'+state.settings.academicYear+'_'+fileDate()+'.json','application/json');},
  'publish-version':el=>{const v=versions.find(x=>x.id===el.dataset.id);if(!v||!writable())return;if(placedPeriods(v.state)!==totalPeriods(v.state)||audit(v.state).length)return toast('尚有未排課程或衝突，請先完成排課。',true);confirmAction('發布此課表版本','將「'+escape(v.name)+'」設為這個學年度的已發布版本。資料保存在目前瀏覽器。',()=>{versions.forEach(x=>x.status=x.id===v.id?'published':'draft');persist();render();},'發布');},
  'add-year': addYear,
  'export-year': ()=>exportBackup(true),
  'backup-text':showBackupText,
  'paste-backup':pasteBackupText,
  'sync-cloud':async()=>{if(cloud)await cloud.reconnect();},
  'foundation-import':()=>{if(writable()){const file=$('#foundation-import-file');file.value='';file.click();}},
  'import-report': ()=>modal('課表匯入說明','<p class="prose">'+escape(state.importInfo?.label||'')+'</p><ul class="issue-list">'+(state.importInfo?.notes||[]).map(x=>'<li>'+escape(x)+'</li>').join('')+'</ul>',()=>true,'關閉'),
  'close-modal': () => $('#modal').close(),
  'go-auto': () => navigate('auto'), 'go-data': () => navigate('data'),
  'data-tab': el => { dataTab = el.dataset.type; dataSearch=''; render(); },
  'add-entity': el => editEntity(el.dataset.type), 'edit-entity': el => editEntity(el.dataset.type, el.dataset.id),
  'availability': el => availability(el.dataset.type, el.dataset.id), settings,
  'delete-entity': el => {
    if (!writable()) return;
    const { type, id } = el.dataset;
    const key = { classes: 'classId', teachers: 'teacherId', subjects: 'subjectId', rooms: 'roomId' }[type];
    const assigned = type === 'assignments' ? [id] : state.assignments.filter(a => a[key] === id).map(a => a.id);
    confirmAction('刪除' + typeNames[type], `確定刪除這筆${typeNames[type]}？${assigned.length ? `將一併移除 ${assigned.length} 筆配課與其已排課程。` : ''}可使用復原返回。`, () => {
      const next = clone(state); next[type] = next[type].filter(x => x.id !== id); next.assignments = next.assignments.filter(a => !assigned.includes(a.id)); next.lessons = next.lessons.filter(l => !assigned.includes(l.assignmentId)); if(type==='subjects'){next.curriculum=next.curriculum.filter(r=>r.subjectId!==id);next.teachers.forEach(t=>{t.subjectIds=t.subjectIds.filter(x=>x!==id);});next.classes.forEach(c=>{c.homeroomSubjectIds=c.homeroomSubjectIds.filter(x=>x!==id);});} if(type==='teachers')next.classes.forEach(c=>{if(c.homeroomTeacherId===id)c.homeroomTeacherId='';}); return change(next, '刪除' + typeNames[type]);
    }, '確認刪除');
  },
  'view': el => {view=el.dataset.type;viewId='';selected=null;workbenchMode='single';render();},
  'select-course': el => selectCourse(el.dataset.id),
  'select-lesson': el => { const l = entity(state, 'lessons', el.dataset.id); selectCourse(l.assignmentId, l.id); },
  'cancel-select': () => { selected = null; render(); },
  'place': el => place(Number(el.dataset.day), Number(el.dataset.period),selected,el.closest('.slot')?.dataset.viewId),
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
  'demo': () => { if (writable()) confirmAction('載入示範學校', '將載入 3 班、8 位教師與 90 節的虛構課程，取代目前資料。現有資料會保留在本機復原紀錄。', () => {const demo=demoState();demo.settings.academicYear=state.settings.academicYear;demo.settings.semester=state.settings.semester;return change(demo,'載入示範資料');}, '載入示範'); },
  'export': ()=>exportBackup(false), csv: exportCsv,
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
  if(Date.now()<suppressClickUntil){e.preventDefault();return;}
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  e.preventDefault();
  try { const value = actions[el.dataset.action]?.(el); if (value?.catch) value.catch(err => toast(err.message, true)); }
  catch (error) { toast(error.message, true); }
});
document.addEventListener('change', e => {
  if(e.target.id==='allocation-grade'){allocationGrade=Number(e.target.value);render();}
  if(e.target.id==='allocation-teacher')selectAllocationTeacher(e.target,true);
  if(e.target.closest('#allocation-classes'))updateAllocationSelection();
  if(e.target.id==='editing-grade'){editingGrade=Number(e.target.value);selected=null;render();}
  if(e.target.id==='academic-year')switchYear(e.target.value);
  if (e.target.id === 'view-id') { viewId = e.target.value; selected = null; render(); }
  if (e.target.id === 'filter-class') { filterClass = e.target.value; render(); }
  if (e.target.id === 'import-file') importFile(e.target.files[0]);
  if (e.target.id === 'foundation-import-file') importFoundationFile(e.target.files[0]);
});
document.addEventListener('input', e => {
  if(e.target.id==='allocation-teacher')selectAllocationTeacher(e.target,false);
  if(e.target.id==='data-search'){const pos=e.target.selectionStart;dataSearch=e.target.value;render();$('#data-search').focus();$('#data-search').setSelectionRange(pos,pos);}
  if (e.target.id === 'course-search') {
    const start = e.target.selectionStart; search = e.target.value; render(); $('#course-search').focus(); $('#course-search').setSelectionRange(start, start);
  }
});
document.addEventListener('keydown', e => {
  if(e.target.id==='allocation-teacher'&&e.key==='Enter'){e.preventDefault();selectAllocationTeacher(e.target,true);if(!allocationTeacher)toast('請輸入完整教師編號或姓名，或從建議清單選擇。',true);}
  if (e.key === 'Escape' && selected) { selected = null; render(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) && !$('#modal').open) { e.preventDefault(); actions[e.shiftKey ? 'redo' : 'undo'](); }
});
window.addEventListener('hashchange', () => { page = Object.hasOwn(tabs, location.hash.slice(1)) ? location.hash.slice(1) : 'manual'; selected = null; render(); });
async function init() {
  page = Object.hasOwn(tabs, location.hash.slice(1)) ? location.hash.slice(1) : 'manual';
  try {
    await openStorage(runtime.channel==='public'?'course-scheduling-public-trial-v1':cloudMode?'course-scheduling-cloud-v1':undefined);
    let record = await load();
    lastRecord=record;
    if(cloudMode){record=await cloud.bootstrap(record);if(record){lastRecord=record;await save(record);}}
    if (record) {
      const restored=restoreWorkspace(record);years=restored.years;state=clone(years[restored.activeYear].state);snapshots=clone(years[restored.activeYear].snapshots);versions=clone(years[restored.activeYear].versions||[]);revision=record.revision;lastSaved=record.savedAt;
    }else years[state.settings.academicYear]={state:clone(state),snapshots:[],versions:[]};
    storageStatus = '已儲存於此瀏覽器';
    if(runtime.channel==='public'&&!record){state=demoState();years={[state.settings.academicYear]:{state:clone(state),snapshots:[],versions:[]}};persist();}
  } catch (e) { storageStatus = '儲存失敗'; toast('無法開啟本機資料：' + e.message, true); }
  render();
}
window.addEventListener('online',()=>cloud?.reconnect());
init();
