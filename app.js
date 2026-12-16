/* JuJu Personal Workspace 前端（原生 JS，无依赖） */
'use strict';

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const localDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = () => localDate(new Date());
const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const STATUS_LIST = ['待开始', '进行中', '部分完成', '已完成', '暂缓'];
const CAT_LIST = ['学习', '生活', '个人项目', '其他'];
const RES_LABEL = { abandoned: '已放弃', rescheduled: '已重新规划', snoozed: '暂缓中' };

const state = {
  tab: 'home',
  date: TODAY(),
  tasks: [],           // 当日任务缓存
  weekOffset: 0,       // 周复盘偏移
  month: TODAY().slice(0, 7),
  monthlySaved: null,
};

/* ---------------- 基础 ---------------- */
async function api(path, opts = {}) {
  if (window.__localApi) return window.__localApi(path, opts); // 静态版：浏览器本地 IndexedDB
  const init = { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json' } };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  const r = await fetch('/api' + path, init);
  let data = null;
  try { data = await r.json(); } catch (e) { /* ignore */ }
  if (!r.ok) throw new Error((data && data.error) || `请求失败 (${r.status})`);
  return data;
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

function confirmDlg(msg) {
  return Promise.resolve(window.confirm(msg));
}

function openModal(title, bodyHTML, onMount) {
  closeModal();
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-mask" onclick="if(event.target===this)closeModal()">
    <div class="modal"><h3>${esc(title)}</h3>${bodyHTML}</div></div>`;
  if (onMount) onMount(root);
}
function closeModal() { $('#modal-root').innerHTML = ''; }

/* ---------------- 导航 ---------------- */
const TABS = [
  ['home', '首页'], ['tasks', '今日任务'], ['learning', '学习'], ['life', '生活'],
  ['projects', '项目'], ['daily', '每日记录'], ['weekly', '周复盘'], ['monthly', '月报告'], ['data', '数据'],
];
function renderTabs() {
  $('#tabs').innerHTML = TABS.map(([k, n]) =>
    `<button class="tab ${state.tab === k ? 'on' : ''}" onclick="goTab('${k}')">${n}</button>`).join('');
}
async function goTab(tab) {
  state.tab = tab;
  renderTabs();
  $('#view').innerHTML = '<div class="muted" style="padding:30px;text-align:center">加载中…</div>';
  try { await PAGES[tab](); }
  catch (e) { $('#view').innerHTML = `<div class="card"><div class="muted">${esc(e.message)}</div></div>`; }
}
function dateNavHTML(key) {
  const d = state[key];
  const wd = WEEK_CN[new Date(d + 'T00:00:00').getDay()];
  return `<div class="date-nav">
    <button onclick="shiftDate('${key}',-1)">← 前一天</button>
    <span class="cur">${d} ${wd}</span>
    <button onclick="shiftDate('${key}',1)">后一天 →</button>
    <button class="ghost" onclick="setDate('${key}','${TODAY()}')">回到今天</button>
    <input type="date" value="${d}" onchange="setDate('${key}',this.value)">
  </div>`;
}
function shiftDate(key, n) {
  const d = new Date(state[key] + 'T00:00:00');
  d.setDate(d.getDate() + n);
  setDate(key, localDate(d));
}
function setDate(key, v) { state[key] = v; goTab(state.tab); }

/* ---------------- 通用组件 ---------------- */
function chip(status) {
  const cls = { '已完成': 'done', '进行中': 'doing', '部分完成': 'partial', '暂缓': 'paused' }[status] || '';
  return `<span class="chip ${cls}">${status}</span>`;
}
function barHTML(pct, cls) {
  return `<div class="bar ${cls || ''}"><i style="width:${pct || 0}%"></i></div>`;
}
function dotsHTML(vals, cls) {
  const mx = Math.max(1, ...vals.map(v => v || 0));
  return `<div class="dots">${vals.map(v => (v || 0) <= 0
    ? '<i class="zero"></i>' : `<i class="${cls}" style="height:${Math.max(12, Math.round((v || 0) / mx * 30))}px"></i>`).join('')}</div>`;
}
function fmtMin(m) {
  m = m || 0;
  if (m >= 60) return `${Math.floor(m / 60)}小时${m % 60 ? m % 60 + '分' : ''}`;
  return `${m}分钟`;
}

/* ================= 首页 ================= */
async function pageHome() {
  const d = await api('/home');
  const total = d.tasks.total || 0, done = d.tasks.completed || 0;
  const rate = total ? Math.round(done / total * 100) : 0;
  const top3HTML = d.top3.length ? d.top3.map(t => `
    <div class="task ${t.status === '已完成' ? 'done' : ''}">
      <div class="task-main">
        <div class="task-title"><span class="top3-flag">要事 ${t.top3_order}</span> ${esc(t.title)}</div>
        <div class="task-meta">${chip(t.status)} ${t.resolution_type ? '· ' + (RES_LABEL[t.resolution_type] || '') : ''}</div>
      </div>
      ${t.status !== '已完成' && !t.resolution_type ?
        `<button class="green" style="padding:4px 12px" onclick="quickComplete(${t.id})">完成</button>` : ''}
    </div>`).join('')
    : '<div class="muted small">今天还没有设置三件要事。去「今日任务」里挑出今天最重要的三件事。</div>';

  const learnHTML = d.learning.length ? d.learning.map(l => `
    <div class="list-line"><span>${esc(l.name)}</span>
      <span class="muted">${l.progress != null ? barHTML(l.progress) : '—'} 
      ${l.minutes_7d ? '近7天 ' + fmtMin(l.minutes_7d) : (l.last_log_date ? '最近 ' + l.last_log_date : '无记录')}</span></div>`).join('')
    : '<div class="muted small">暂无学习项目</div>';

  const projHTML = d.projects.length ? d.projects.map(p => `
    <div class="list-line"><span>${esc(p.name)}</span><span class="muted" style="min-width:120px">${barHTML(p.progress_v)} ${p.progress_v}%</span></div>`).join('')
    : '<div class="muted small">暂无进行中的项目</div>';

  const l = d.life_7d;
  $('#view').innerHTML = `
  <div class="card" style="background:linear-gradient(120deg,#ecf3f9,#e9f1ec);border-color:#d7e5ef">
    <div class="row spread">
      <div><div style="font-size:17px;font-weight:600">${d.greeting}，JuJu</div>
      <div class="muted small">${d.date} ${d.weekday}</div></div>
      <div style="text-align:right"><div style="font-size:26px;font-weight:600;color:var(--accent-deep)">${done}<span class="muted" style="font-size:14px"> / ${total}</span></div>
      <div class="muted small">今日任务完成</div></div>
    </div>
    <div style="margin-top:8px">${barHTML(rate, rate >= 60 ? '' : 'amber')}</div>
    <div class="muted small" style="margin-top:8px">${esc(d.motivation)}</div>
    ${d.backup_age_days != null && d.backup_age_days > 7 ? `<div class="small" style="color:var(--amber);margin-top:4px">· 已 ${d.backup_age_days} 天没备份数据，建议去「数据」页备份一次</div>` : ''}
  </div>

  <div class="card">
    <h3>今日三件要事 <span class="hint">每天聚焦最重要的三件事</span></h3>
    ${top3HTML}
  </div>

  <div class="grid">
    <div class="card"><h3>待处理</h3>
      ${d.remaining.length ? `<div class="muted small" style="margin-bottom:6px">今日未完成 ${d.remaining.length} 件</div>` +
        d.remaining.slice(0, 5).map(t => `<div class="list-line"><span>${esc(t.title)}</span><span>${chip(t.status)}</span></div>`).join('')
        : '<div class="muted small">今日暂无待办</div>'}
      ${d.unfinished.length ? `<div style="margin-top:10px" class="small">另有 ${d.unfinished.length} 件往日任务待处理
        <button class="ghost" onclick="goTab('tasks')">去处理 →</button></div>` : ''}
    </div>
    <div class="card"><h3>快速记录 <span class="hint">想到什么先记下来</span></h3>
      <div class="row"><input id="qn-input" placeholder="一句话速记…" style="flex:1">
      <button class="primary" onclick="addQuickNote()">记下</button></div>
      ${d.quick_notes.length ? '<div style="margin-top:10px">' + d.quick_notes.map(n => `
        <div class="list-line"><span>${esc(n.content)}</span>
        <span>${n.converted_task_id ? '<span class="chip done">已转任务</span>'
        : `<button class="ghost small" onclick="convertNote(${n.id})">转为今日任务</button>`}</span></div>`).join('') + '</div>' : ''}
    </div>
  </div>

  <div class="grid-3">
    <div class="card"><h3>学习概览</h3>${learnHTML}</div>
    <div class="card"><h3>近 7 天生活</h3>
      <div class="list-line"><span class="muted">平均睡眠</span><span>${l.sleep_avg != null ? l.sleep_avg + ' 小时' : '—'}</span></div>
      <div class="list-line"><span class="muted">运动</span><span>${l.exercise_days} 天 · ${fmtMin(l.exercise_minutes)}</span></div>
      <div class="list-line"><span class="muted">阅读</span><span>${fmtMin(l.reading_minutes)}</span></div>
      <div class="list-line"><span class="muted">练字</span><span>${fmtMin(l.handwriting_minutes)}</span></div>
      <div class="list-line"><span class="muted">简记天数</span><span>${l.days_recorded} / 7</span></div>
    </div>
    <div class="card"><h3>项目概览</h3>${projHTML}</div>
  </div>

  <div class="card">
    <h3>今日记录 <span class="hint">五问复盘</span></h3>
    ${d.daily_record_filled
      ? '<div class="small" style="color:var(--green)">✓ 今天的记录已填写</div>'
      : '<div class="muted small">今天的记录还没写，睡前花 3 分钟写下今天。</div>'}
    <button style="margin-top:8px" onclick="setDate('date','${d.date}');goTab('daily')">去写今日记录 →</button>
  </div>`;
}

async function addQuickNote() {
  const v = $('#qn-input').value.trim();
  if (!v) return toast('先写点什么吧');
  await api('/quick-notes', { method: 'POST', body: { content: v } });
  toast('已记下');
  pageHome();
}
async function convertNote(id) {
  await api(`/quick-notes/${id}/convert`, { method: 'POST', body: {} });
  toast('已转为今日任务');
  pageHome();
}
async function quickComplete(id) {
  await api(`/tasks/${id}`, { method: 'PATCH', body: { status: '已完成' } });
  toast('完成 ✓');
  pageHome();
}

/* ================= 今日任务 ================= */
async function pageTasks() {
  const [day, unfinished, stats] = await Promise.all([
    api(`/tasks?date=${state.date}`), api('/unfinished'), api(`/day-stats?date=${state.date}`)]);
  state.tasks = day.items;
  window._unf = unfinished.items;
  const tasks = day.items;
  const top3 = tasks.filter(t => t.top3_order != null);
  const others = tasks.filter(t => t.top3_order == null);

  const taskHTML = t => `
  <div class="task ${t.status === '已完成' ? 'done' : ''}">
    <div class="task-main">
      <div class="task-title">${esc(t.title)}</div>
      <div class="task-meta">
        <span class="chip cat">${t.category}</span>
        ${t.priority === '高' ? '<span class="priority-high">优先</span>' : ''}
        ${t.est_minutes ? `<span>预计 ${fmtMin(t.est_minutes)}</span>` : ''}
        ${t.actual_minutes ? `<span>实际 ${fmtMin(t.actual_minutes)}</span>` : ''}
        ${t.linked_type === 'learning' ? `<span>学习项 #${t.linked_id}</span>` : ''}
        ${t.linked_type === 'project' ? `<span>项目 #${t.linked_id}</span>` : ''}
      </div>
      ${t.incomplete_reason ? `<div class="reason-box">原因：${esc(t.incomplete_reason)}${t.resume_condition ? ' · 重启条件：' + esc(t.resume_condition) : ''}</div>` : ''}
      ${t.carryover_of ? `<div class="carry-note">由 ${t.carryover_of === 0 ? '' : ''}往日任务重新规划而来（#${t.carryover_of}）</div>` : ''}
      ${t.note ? `<div class="muted small">${esc(t.note)}</div>` : ''}
    </div>
    <div class="task-actions">
      <select onchange="patchTask(${t.id},{status:this.value})">
        ${STATUS_LIST.map(s => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
      ${!t.resolution_type ? `
      <button class="ghost" title="设为今日要事" onclick="toggleTop3(${t.id})">${t.top3_order ? '★' : '☆'}</button>
      <button class="ghost" onclick="openTaskForm(${t.id})">编辑</button>
      ${t.status !== '已完成' ? `<button class="ghost" onclick="openResolve(${t.id})" title="处理未完成">处理</button>` : ''}`
        : `<span class="chip ${t.resolution_type === 'snoozed' ? 'paused' : ''}">${RES_LABEL[t.resolution_type] || ''}</span>`}
      <button class="ghost" onclick="delTask(${t.id})" title="删除">✕</button>
    </div>
  </div>`;

  const unHTML = unfinished.items.length ? `
    <div class="card" style="border-color:#e5d9c2;background:#fdfaf3">
      <h3>往日未完成 <span class="hint">逐条决策，不会自动顺延</span></h3>
      ${unfinished.items.map(t => `
      <div class="task"><div class="task-main">
        <div class="task-title">${esc(t.title)}</div>
        <div class="task-meta"><span>${t.plan_date}</span>${chip(t.status)}</div>
      </div>
      <div class="task-actions">
        <button class="primary" style="padding:4px 12px" onclick="openResolve(${t.id})">处理</button>
        <button class="ghost" onclick="openTaskForm(${t.id})">编辑</button>
      </div></div>`).join('')}
    </div>` : '';

  $('#view').innerHTML = `
  ${dateNavHTML('date')}
  <div class="row spread" style="margin-bottom:12px">
    <button class="primary" onclick="openTaskForm()">＋ 新增任务</button>
    <span class="muted small">计划 ${stats.planned} 件 · 预计 ${fmtMin(stats.est_minutes)} · 实际投入 ${fmtMin(stats.actual_minutes)}</span>
  </div>
  ${unHTML}
  <div class="card"><h3>今日要事 <span class="hint">最多三件，排序 1-3</span></h3>
    ${top3.length ? top3.map(taskHTML).join('') : '<div class="muted small">尚未设置今日要事</div>'}</div>
  <div class="card"><h3>全部任务（${others.length}）</h3>
    ${others.length ? others.map(taskHTML).join('') : '<div class="muted small">今天还没有其他任务</div>'}</div>
  <div class="card"><h3>计划与实际对照</h3>
    <div class="grid-3">
      <div class="stat"><div class="v">${stats.stats.completed || 0}/${stats.stats.total || 0}</div><div class="k">已完成 / 计划</div></div>
      <div class="stat"><div class="v amber">${stats.stats.completion_rate != null ? stats.stats.completion_rate + '%' : '—'}</div><div class="k">完成率（已完成 / 计划）</div></div>
      <div class="stat"><div class="v">${fmtMin(stats.actual_minutes)}</div><div class="k">今日实际投入（手动记录）</div></div>
    </div>
    ${stats.stats.by_status && Object.keys(stats.stats.by_status).length ? '<div class="row" style="margin-top:10px">' +
      Object.entries(stats.stats.by_status).map(([k, v]) => `<span class="chip">${k} ${v}</span>`).join('') + '</div>' : ''}
  </div>`;
}

async function patchTask(id, body) {
  try { await api(`/tasks/${id}`, { method: 'PATCH', body }); toast('已保存'); }
  catch (e) { toast(e.message); }
  goTab(state.tab);
}
async function toggleTop3(id) {
  const t = state.tasks.find(x => x.id === id);
  try {
    if (t.top3_order) await api(`/tasks/${id}`, { method: 'PATCH', body: { is_top3: false } });
    else await api(`/tasks/${id}`, { method: 'PATCH', body: { is_top3: true } });
  } catch (e) { toast(e.message); }
  pageTasks();
}
async function delTask(id) {
  if (!(await confirmDlg('删除这个任务？（可在数据库中软删除，不物理清除历史）'))) return;
  await api(`/tasks/${id}`, { method: 'DELETE' });
  toast('已删除');
  pageTasks();
}

function openTaskForm(id) {
  const t = id ? state.tasks.find(x => x.id === id) : null;
  const body = `
  <label class="field">任务标题<input id="tf-title" value="${t ? esc(t.title) : ''}" placeholder="要做的事"></label>
  <div class="row">
    <label class="field" style="flex:1">类别<select id="tf-cat">${CAT_LIST.map(c =>
      `<option ${t && t.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label class="field" style="flex:1">优先级<select id="tf-pri">
      ${['高', '中', '低'].map(p => `<option ${t && t.priority === p ? 'selected' : (!t && p === '中' ? 'selected' : '')}>${p}</option>`).join('')}</select></label>
    <label class="field" style="flex:1">预计分钟<input id="tf-est" type="number" min="0" value="${t && t.est_minutes ? t.est_minutes : ''}"></label>
  </div>
  <div class="row">
    <label class="field" style="flex:1">计划日期<input id="tf-date" type="date" value="${t ? t.plan_date : state.date}"></label>
    <label class="field" style="flex:1">实际分钟<input id="tf-act" type="number" min="0" value="${t && t.actual_minutes ? t.actual_minutes : ''}"></label>
  </div>
  <label class="field inline"><input type="checkbox" id="tf-top3" ${t && t.top3_order ? 'checked' : ''}> 设为今日要事（自动分配 1-3 排序）</label>
  <label class="field">备注<textarea id="tf-note" style="min-height:56px">${t && t.note ? esc(t.note) : ''}</textarea></label>
  <div class="modal-foot">
    <button onclick="closeModal()">取消</button>
    <button class="primary" onclick="saveTask(${id || 0})">保存</button>
  </div>`;
  openModal(id ? '编辑任务' : '新增任务', body);
}
async function saveTask(id) {
  const body = {
    title: $('#tf-title').value, category: $('#tf-cat').value, priority: $('#tf-pri').value,
    est_minutes: $('#tf-est').value === '' ? null : parseInt($('#tf-est').value) || 0,
    plan_date: $('#tf-date').value,
    actual_minutes: $('#tf-act').value === '' ? null : parseInt($('#tf-act').value) || 0,
    is_top3: $('#tf-top3').checked, note: $('#tf-note').value,
  };
  try {
    if (id) await api(`/tasks/${id}`, { method: 'PATCH', body });
    else await api('/tasks', { method: 'POST', body });
    closeModal(); toast('已保存');
  } catch (e) { toast(e.message); }
  pageTasks();
}

/* ---- 处理未完成任务（三分支） ---- */
function openResolve(id) {
  const t = state.tasks.find(x => x.id === id) || (window._unf || []).find(x => x.id === id);
  const tomorrow = localDate(new Date(Date.now() + 864e5));
  const body = `
  <div class="muted small" style="margin-bottom:10px">${esc(t ? t.title : '')}</div>
  <label class="field">未完成原因（必填）<textarea id="rv-reason" placeholder="什么原因没有完成？"></textarea></label>
  <div class="resolve-opt"><input type="radio" name="rt" id="rt1" value="abandoned" checked>
    <label for="rt1"><b>放弃</b> · 记录原因后归档，不再出现在待办里</label></div>
  <div class="resolve-opt"><input type="radio" name="rt" id="rt2" value="rescheduled">
    <label for="rt2"><b>重新规划</b> · 创建新任务（关联原任务）<br>
    <input type="date" id="rv-date" value="${tomorrow}" style="margin-top:4px"></label></div>
  <div class="resolve-opt"><input type="radio" name="rt" id="rt3" value="snoozed">
    <label for="rt3"><b>暂缓</b> · 状态改为「暂缓」，写明重启条件<br>
    <input id="rv-cond" placeholder="重启条件，如：考完这周再开始" style="margin-top:4px;width:100%"></label></div>
  <div class="modal-foot">
    <button onclick="closeModal()">取消</button>
    <button class="primary" onclick="doResolve(${id})">确认处理</button>
  </div>`;
  openModal('处理未完成任务', body);
}
async function doResolve(id) {
  const rtype = document.querySelector('input[name="rt"]:checked').value;
  const body = { resolution_type: rtype, reason: $('#rv-reason').value };
  if (rtype === 'rescheduled') body.reschedule_date = $('#rv-date').value || undefined;
  if (rtype === 'snoozed') body.resume_condition = $('#rv-cond').value;
  try {
    await api(`/tasks/${id}/resolve`, { method: 'POST', body });
    closeModal(); toast('已处理');
  } catch (e) { toast(e.message); }
  goTab(state.tab);
}

/* ================= 学习 ================= */
async function pageLearning() {
  const { items } = await api('/learning-items');
  state.learningItems = items;
  $('#view').innerHTML = `
  <div class="row spread" style="margin-bottom:12px">
    <button class="primary" onclick="openItemForm()">＋ 新学习项目</button>
    <span class="muted small">学习时长以「学习记录」为准，任务里的实际分钟不重复计算</span>
  </div>
  ${items.map(it => `
  <div class="card">
    <div class="row spread">
      <h3 style="margin:0">${esc(it.name)}
        <span class="chip ${it.status === '进行中' ? 'doing' : it.status === '已完成' ? 'done' : 'paused'}">${it.status}</span></h3>
      <div class="row">
        <button class="green" onclick="openLogForm(${it.id})">记一笔学习</button>
        <button class="ghost" onclick="openItemForm(${it.id})">编辑</button>
        <button class="ghost" onclick="delLearning(${it.id},'${esc(it.name)}')">✕</button>
      </div>
    </div>
    ${it.goal ? `<div class="small" style="margin:6px 0">目标：${esc(it.goal)}${it.target_date ? ' · 期限 ' + it.target_date : ''}</div>` : ''}
    <div class="row small muted">${barHTML(it.progress)} ${it.progress != null ? it.progress + '%' : ''}
      · 累计 ${fmtMin(it.total_minutes)}（${it.total_logs} 条记录）${it.last_log_date ? ' · 最近 ' + it.last_log_date : ' · 尚无记录'}</div>
    <div style="margin-top:10px">
      <b class="small">阶段</b>
      ${it.stages.map(s => `<div class="list-line"><span>
        <label class="field inline" style="margin:0"><input type="checkbox" ${s.is_done ? 'checked' : ''}
          onchange="toggleStage('learning',${s.id},this.checked)">${esc(s.title)}${s.due_date ? ' <span class="muted">· ' + s.due_date + '</span>' : ''}</label></span>
        <button class="ghost" onclick="delStage('learning',${s.id})">✕</button></div>`).join('') || '<div class="muted small">还没有阶段目标</div>'}
      <div class="row" style="margin-top:6px">
        <input id="stage-${it.id}" placeholder="新阶段，如：单词过一轮" style="flex:1">
        <input id="stage-due-${it.id}" type="date" style="width:140px">
        <button onclick="addStage('learning',${it.id})">添加阶段</button>
      </div>
    </div>
    ${it.recent_logs.length ? `<details style="margin-top:10px"><summary class="small muted">最近 ${it.recent_logs.length} 条学习记录</summary>
      ${it.recent_logs.map(l => `<div class="list-line"><span>${l.log_date} · ${fmtMin(l.minutes)}${l.content ? ' · ' + esc(l.content) : ''}${l.outcome ? ' · 成果：' + esc(l.outcome) : ''}</span>
      <button class="ghost" onclick="delLog(${l.id})">✕</button></div>`).join('')}</details>` : ''}
  </div>`).join('') || '<div class="card muted">还没有学习项目</div>'}
  <div class="card"><h3>历史学习记录查询</h3>
    <div class="row"><select id="ll-item"><option value="">全部项目</option>
      ${items.map(i => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select>
      <input id="ll-from" type="date"> <span class="muted">至</span> <input id="ll-to" type="date" value="${TODAY()}">
      <button onclick="queryLogs()">查询</button></div>
    <div id="ll-result" style="margin-top:10px"></div>
  </div>`;
}
async function queryLogs() {
  const p = new URLSearchParams();
  if ($('#ll-item').value) p.set('item_id', $('#ll-item').value);
  if ($('#ll-from').value) p.set('from', $('#ll-from').value);
  if ($('#ll-to').value) p.set('to', $('#ll-to').value);
  const { items } = await api('/learning-logs?' + p.toString());
  $('#ll-result').innerHTML = items.length
    ? items.map(l => `<div class="list-line"><span>${l.log_date} · ${esc(l.item_name)} · ${fmtMin(l.minutes)}${l.content ? ' · ' + esc(l.content) : ''}</span></div>`).join('')
    : '<div class="muted small">该范围内没有学习记录</div>';
}
function openItemForm(id) {
  const it = id ? state.learningItems.find(x => x.id === id) : null;
  openModal(id ? '编辑学习项目' : '新学习项目', `
  <label class="field">名称<input id="li-name" value="${it ? esc(it.name) : ''}"></label>
  <label class="field">目标<input id="li-goal" value="${it ? esc(it.goal) : ''}" placeholder="阶段总目标，如：6 月六级 500 分"></label>
  <label class="field">目标期限<input id="li-target" type="date" value="${it && it.target_date ? it.target_date : ''}"></label>
  <label class="field">状态<select id="li-status">${['进行中', '已完成', '暂停'].map(s =>
    `<option ${it && it.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
  <div class="modal-foot"><button onclick="closeModal()">取消</button>
  <button class="primary" onclick="saveItem(${id || 0})">保存</button></div>`);
}
async function saveItem(id) {
  const body = { name: $('#li-name').value, goal: $('#li-goal').value,
    target_date: $('#li-target').value || null, status: $('#li-status').value };
  try {
    if (id) await api(`/learning-items/${id}`, { method: 'PATCH', body });
    else await api('/learning-items', { method: 'POST', body });
    closeModal(); toast('已保存');
  } catch (e) { toast(e.message); }
  pageLearning();
}
async function delLearning(id, name) {
  if (!(await confirmDlg(`移除学习项目「${name}」？已有学习记录会保留`))) return;
  await api(`/learning-items/${id}`, { method: 'DELETE' });
  toast('已移除');
  pageLearning();
}
async function addStage(kind, pid) {
  const title = $(`#stage-${pid}`).value.trim();
  if (!title) return toast('先写阶段名称');
  await api(`/${kind === 'learning' ? 'learning-items' : 'projects'}/${pid}/stages`,
    { method: 'POST', body: { title, due_date: $(`#stage-due-${pid}`).value || null } });
  toast('已添加');
  kind === 'learning' ? pageLearning() : pageProjects();
}
async function toggleStage(kind, sid, checked) {
  await api(`/${kind === 'learning' ? 'learning-stages' : 'project-stages'}/${sid}`,
    { method: 'PATCH', body: { is_done: checked } });
  kind === 'learning' ? pageLearning() : pageProjects();
}
async function delStage(kind, sid) {
  if (!(await confirmDlg('删除这个阶段？'))) return;
  await api(`/${kind === 'learning' ? 'learning-stages' : 'project-stages'}/${sid}`, { method: 'DELETE' });
  kind === 'learning' ? pageLearning() : pageProjects();
}
function openLogForm(itemId) {
  openModal('记一笔学习', `
  <label class="field">日期<input id="lg-date" type="date" value="${TODAY()}"></label>
  <label class="field">时长（分钟）<input id="lg-min" type="number" min="0" placeholder="如 45"></label>
  <label class="field">学了什么<textarea id="lg-content" placeholder="如：精读两篇阅读 + 20 个单词"></textarea></label>
  <label class="field">收获 / 成果<textarea id="lg-outcome" placeholder="可选"></textarea></label>
  <div class="modal-foot"><button onclick="closeModal()">取消</button>
  <button class="primary" onclick="saveLog(${itemId})">保存</button></div>`);
}
async function saveLog(itemId) {
  try {
    await api('/learning-logs', { method: 'POST', body: {
      item_id: itemId, log_date: $('#lg-date').value, minutes: parseInt($('#lg-min').value) || 0,
      content: $('#lg-content').value, outcome: $('#lg-outcome').value } });
    closeModal(); toast('已记录');
  } catch (e) { toast(e.message); }
  pageLearning();
}
async function delLog(id) {
  if (!(await confirmDlg('删除这条学习记录？'))) return;
  await api(`/learning-logs/${id}`, { method: 'DELETE' });
  pageLearning();
}

/* ================= 生活 ================= */
async function pageLife() {
  const [log, habits, trends] = await Promise.all([
    api(`/life-logs/${state.date}`), api(`/habits?date=${state.date}`), api(`/trends?days=14&to=${state.date}`)]);
  state.habits = habits.items;
  const l = log || {};
  const num = (k) => l[k] == null ? '' : l[k];
  const series = trends.series;
  $('#view').innerHTML = `
  ${dateNavHTML('date')}
  <div class="card"><h3>今日生活简记 <span class="hint">固定指标 · 关注长期趋势而非打卡</span></h3>
    <div class="grid">
      <div>
        <label class="field">睡眠时长（小时）<input id="lf-sleep" type="number" step="0.5" min="0" max="24" value="${num('sleep_hours')}"></label>
        <label class="field">运动（分钟）<input id="lf-ex" type="number" min="0" value="${num('exercise_minutes')}"></label>
        <label class="field">饮食情况<select id="lf-diet">
          ${['', '正常', '吃太多', '没好好吃饭', '外卖为主', '自己做饭'].map(v =>
          `<option value="${v}" ${l.diet === v || (!l.diet && v === '') ? 'selected' : ''}>${v || '— 未记 —'}</option>`).join('')}</select></label>
      </div>
      <div>
        <label class="field">阅读（分钟）<input id="lf-read" type="number" min="0" value="${num('reading_minutes')}"></label>
        <label class="field">练字（分钟）<input id="lf-hand" type="number" min="0" value="${num('handwriting_minutes')}"></label>
        <label class="field">今日一笔<textarea id="lf-note" placeholder="今天生活上值得记的">${l.day_note ? esc(l.day_note) : ''}</textarea></label>
      </div>
    </div>
    <button class="primary" onclick="saveLife()">保存今日简记</button>
  </div>

  <div class="card"><h3>自定义习惯 / 观察项 <span class="hint">与固定指标分开记录，互不重复</span></h3>
    ${habits.items.filter(h => h.active).map(h => `
    <div class="list-line"><span>${esc(h.name)}${h.unit ? '（' + esc(h.unit) + '）' : ''}</span>
      <span class="row" style="gap:6px">
        ${h.kind === 'boolean' ? `<label class="field inline" style="margin:0"><input type="checkbox" id="hb-${h.id}" ${h.today_value ? 'checked' : ''}></label>`
        : `<input id="hb-${h.id}" type="number" step="0.5" style="width:90px" value="${h.today_value != null ? h.today_value : ''}" placeholder="0">`}
        <button class="ghost small" onclick="saveHabit(${h.id},'${h.kind}')">记</button>
        <button class="ghost" onclick="deactivateHabit(${h.id})" title="停用">✕</button>
      </span></div>`).join('') || '<div class="muted small">还没有自定义习惯</div>'}
    <div class="row" style="margin-top:10px">
      <input id="hb-name" placeholder="新习惯，如：冥想 / 喝水杯数" style="flex:1">
      <select id="hb-kind"><option value="count">数量型</option><option value="boolean">是否型</option></select>
      <input id="hb-unit" placeholder="单位" style="width:80px">
      <button onclick="addHabit()">添加</button>
    </div>
  </div>

  <div class="card"><h3>近 14 天趋势 <span class="hint">长期看，不追求每天</span></h3>
    <div class="grid">
      <div><div class="muted small">睡眠（小时）</div>${dotsHTML(series.map(s => s.sleep_hours || 0), '')}</div>
      <div><div class="muted small">运动（分钟）</div>${dotsHTML(series.map(s => s.exercise_minutes || 0), 'green')}</div>
      <div><div class="muted small">阅读（分钟）</div>${dotsHTML(series.map(s => s.reading_minutes || 0), '')}</div>
      <div><div class="muted small">练字（分钟）</div>${dotsHTML(series.map(s => s.handwriting_minutes || 0), 'amber')}</div>
    </div>
    <div class="muted small" style="margin-top:8px">${series[0].date} → ${series[series.length - 1].date}</div>
  </div>`;
}
async function saveLife() {
  const val = id => $(id).value === '' ? null : $(id).value;
  try {
    await api(`/life-logs/${state.date}`, { method: 'PUT', body: {
      sleep_hours: val('#lf-sleep'), exercise_minutes: val('#lf-ex'),
      diet: val('#lf-diet'), reading_minutes: val('#lf-read'),
      handwriting_minutes: val('#lf-hand'), day_note: $('#lf-note').value } });
    toast('已保存');
  } catch (e) { toast(e.message); }
  pageLife();
}
async function saveHabit(id, kind) {
  const v = kind === 'boolean' ? ($('#hb-' + id).checked ? 1 : 0) : ($('#hb-' + id).value || 0);
  try {
    await api('/habit-logs', { method: 'POST', body: { habit_id: id, log_date: state.date, value: v } });
    toast('已记录');
  } catch (e) { toast(e.message); }
  pageLife();
}
async function addHabit() {
  const name = $('#hb-name').value.trim();
  if (!name) return toast('先写习惯名称');
  try {
    await api('/habits', { method: 'POST', body: { name, kind: $('#hb-kind').value, unit: $('#hb-unit').value } });
    toast('已添加');
  } catch (e) { toast(e.message); }
  pageLife();
}
async function deactivateHabit(id) {
  if (!(await confirmDlg('停用这个习惯？历史记录保留'))) return;
  await api(`/habits/${id}`, { method: 'PATCH', body: { active: false } });
  pageLife();
}

/* ================= 项目 ================= */
async function pageProjects() {
  const { items } = await api('/projects');
  state.projects = items;
  $('#view').innerHTML = `
  <div class="row spread" style="margin-bottom:12px">
    <button class="primary" onclick="openProjForm()">＋ 新项目</button>
    <span class="muted small">项目进度 = 已完成阶段占比（无阶段时可手动填写）</span>
  </div>
  ${items.map(p => `
  <div class="card">
    <div class="row spread">
      <h3 style="margin:0">${esc(p.name)} <span class="chip ${p.status === '进行中' ? 'doing' : p.status === '已完成' ? 'done' : 'paused'}">${p.status}</span></h3>
      <div class="row"><button class="ghost" onclick="openProjForm(${p.id})">编辑</button>
        <button class="ghost" onclick="delProject(${p.id})">✕</button></div>
    </div>
    ${p.goal ? `<div class="small" style="margin:6px 0">目标：${esc(p.goal)}</div>` : ''}
    <div class="row small muted">${barHTML(p.progress_v)} ${p.progress_v}%</div>
    <div style="margin-top:10px"><b class="small">阶段</b>
      ${p.stages.map(s => `<div class="list-line"><span>
        <label class="field inline" style="margin:0"><input type="checkbox" ${s.is_done ? 'checked' : ''}
          onchange="toggleStage('project',${s.id},this.checked)">${esc(s.title)}${s.due_date ? ' <span class="muted">· ' + s.due_date + '</span>' : ''}</label></span>
        <button class="ghost" onclick="delStage('project',${s.id})">✕</button></div>`).join('') || '<div class="muted small">还没有阶段</div>'}
      <div class="row" style="margin-top:6px">
        <input id="stage-${p.id}" placeholder="新阶段，如：完成脚本" style="flex:1">
        <input id="stage-due-${p.id}" type="date" style="width:140px">
        <button onclick="addStage('project',${p.id})">添加阶段</button>
      </div>
    </div>
    <div style="margin-top:10px"><b class="small">关联待办（任务）</b>
      ${p.open_tasks.length ? p.open_tasks.map(t => `<div class="list-line"><span>${esc(t.title)} <span class="muted">${t.plan_date}</span></span>${chip(t.status)}</div>`).join('')
      : '<div class="muted small">暂无待办</div>'}
      <div class="row" style="margin-top:6px">
        <input id="pt-${p.id}" placeholder="新待办事项" style="flex:1">
        <input id="pt-date-${p.id}" type="date" value="${TODAY()}" style="width:140px">
        <button onclick="addProjectTask(${p.id})">添加待办</button>
      </div>
    </div>
  </div>`).join('') || '<div class="card muted">还没有项目</div>'}`;
}
function openProjForm(id) {
  const p = id ? state.projects.find(x => x.id === id) : null;
  openModal(id ? '编辑项目' : '新项目', `
  <label class="field">名称<input id="pj-name" value="${p ? esc(p.name) : ''}" placeholder="如：Vlog 频道 / 摄影"></label>
  <label class="field">目标<input id="pj-goal" value="${p ? esc(p.goal) : ''}"></label>
  <label class="field">状态<select id="pj-status">${['进行中', '已完成', '暂停', '搁置'].map(s =>
    `<option ${p && p.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
  ${!p || !p.stages || !p.stages.length ? `<label class="field">手动进度（%）<input id="pj-prog" type="number" min="0" max="100" value="${p ? (p.progress || 0) : 0}"></label>` : ''}
  <div class="modal-foot"><button onclick="closeModal()">取消</button>
  <button class="primary" onclick="saveProject(${id || 0})">保存</button></div>`);
}
async function saveProject(id) {
  const body = { name: $('#pj-name').value, goal: $('#pj-goal').value, status: $('#pj-status').value };
  const prog = $('#pj-prog');
  if (prog) body.progress = parseInt(prog.value) || 0;
  try {
    if (id) await api(`/projects/${id}`, { method: 'PATCH', body });
    else await api('/projects', { method: 'POST', body });
    closeModal(); toast('已保存');
  } catch (e) { toast(e.message); }
  pageProjects();
}
async function delProject(id) {
  if (!(await confirmDlg('移除这个项目？关联任务保留'))) return;
  await api(`/projects/${id}`, { method: 'DELETE' });
  pageProjects();
}
async function addProjectTask(pid) {
  const title = $('#pt-' + pid).value.trim();
  if (!title) return toast('先写待办内容');
  try {
    await api('/tasks', { method: 'POST', body: { title, category: '个人项目',
      plan_date: $('#pt-date-' + pid).value || TODAY(), linked_type: 'project', linked_id: pid } });
    toast('已添加');
  } catch (e) { toast(e.message); }
  pageProjects();
}

/* ================= 每日记录 ================= */
async function pageDaily() {
  const rec = await api(`/daily-records/${state.date}`);
  const list = await api('/daily-records?from=2000-01-01&to=' + TODAY());
  const v = k => rec ? (rec[k] || '') : '';
  const QUESTS = [
    ['done_summary', '今日完成了什么', '做了哪些事，哪怕很小'],
    ['wins', '今天有什么值得肯定的进步', '哪怕一点点也算'],
    ['problems', '遇到了什么问题', '卡住的地方、情绪、意外'],
    ['unfinished_notes', '哪些事情没有完成，为什么', '诚实写下原因'],
    ['next_step', '明天最重要的一步', '只写一件'],
  ];
  $('#view').innerHTML = `
  ${dateNavHTML('date')}
  <div class="card"><h3>每日记录 · 五问 <span class="hint">诚实记录比好看重要</span></h3>
    ${QUESTS.map(([k, q, hint]) => `<label class="field">${q} <span class="muted">· ${hint}</span>
      <textarea id="dr-${k}">${esc(v(k))}</textarea></label>`).join('')}
    <button class="primary" onclick="saveDaily()">保存今日记录</button>
  </div>
  <div class="card"><h3>历史记录 <span class="hint">${list.items.length} 天已记录 · 点击回看</span></h3>
    ${list.items.length ? list.items.slice(0, 60).map(r => `
      <div class="list-line"><a href="javascript:void(0)" onclick="setDate('date','${r.record_date}')"
        style="color:var(--accent-deep);text-decoration:none">${r.record_date}</a>
        <span class="muted small">${r.next_step ? '下一步：' + esc(r.next_step).slice(0, 30) : '—'}</span></div>`).join('')
      : '<div class="muted small">还没有历史记录</div>'}
  </div>`;
}
async function saveDaily() {
  await api(`/daily-records/${state.date}`, { method: 'PUT', body: {
    done_summary: $('#dr-done_summary').value, wins: $('#dr-wins').value,
    problems: $('#dr-problems').value, unfinished_notes: $('#dr-unfinished_notes').value,
    next_step: $('#dr-next_step').value } });
  toast('已保存');
}

/* ================= 周复盘 ================= */
function mondayOf(offset) {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7); // 周一为一周开始
  return localDate(d);
}
async function pageWeekly() {
  const monday = mondayOf(state.weekOffset);
  const data = await api(`/weekly/${monday}`);
  const a = data.auto, rv = data.review || {};
  const val = k => esc(rv[k] || '');
  const srcNote = (n, unit) => n ? `来自 ${n} 条记录` : '无记录';
  $('#view').innerHTML = `
  <div class="date-nav">
    <button onclick="state.weekOffset--;pageWeekly()">← 上一周</button>
    <span class="cur">${data.week_start} ~ ${data.week_end}</span>
    ${state.weekOffset !== 0 ? '<button onclick="state.weekOffset=0;pageWeekly()">回到本周</button>' : ''}
    <button onclick="state.weekOffset++;pageWeekly()">下一周 →</button>
  </div>
  <div class="card"><h3>本周自动汇总 <span class="hint">全部来自你的真实记录</span></h3>
    <div class="grid-3">
      <div class="stat"><div class="v">${a.tasks.completed}/${a.tasks.total}</div><div class="k">任务完成 / 计划（${srcNote(a.tasks.n_source)}）</div></div>
      <div class="stat"><div class="v green">${a.learning.total_minutes ? fmtMin(a.learning.total_minutes) : '—'}</div>
        <div class="k">学习时长（${srcNote(a.learning.n_source)}）</div></div>
      <div class="stat"><div class="v">${a.daily_records_days}/7</div><div class="k">每日记录天数</div></div>
    </div>
    ${Object.keys(a.learning.by_item || {}).length ? `<div class="section-title">学习分布</div>` +
      Object.entries(a.learning.by_item).map(([k, v]) =>
      `<div class="list-line"><span>${esc(k)}</span><span class="muted">${fmtMin(v)}</span></div>`).join('') : ''}
    <div class="section-title">生活</div>
    <div class="list-line"><span class="muted">平均睡眠</span><span>${a.life.sleep_avg != null ? a.life.sleep_avg + ' 小时' : '—'} <span class="muted">（${srcNote(a.life.n_source)}）</span></span></div>
    <div class="list-line"><span class="muted">运动</span><span>${a.life.exercise_days} 天 · ${fmtMin(a.life.exercise_minutes)}</span></div>
    <div class="list-line"><span class="muted">阅读</span><span>${fmtMin(a.life.reading_minutes)}</span></div>
    <div class="list-line"><span class="muted">练字</span><span>${fmtMin(a.life.handwriting_minutes)}</span></div>
    ${a.unfinished.length ? `<div class="section-title">本周未完成（${a.unfinished.length} 件）</div>` +
      a.unfinished.map(t => `<div class="list-line"><span class="small">${t.plan_date} · ${esc(t.title)}</span>
        <span class="chip ${t.resolution_type ? 'paused' : ''}">${t.resolution_type ? RES_LABEL[t.resolution_type] : t.status}</span></div>`).join('')
      : '<div class="muted small" style="margin-top:6px">本周没有未处理的任务</div>'}
  </div>
  <div class="card"><h3>手写复盘</h3>
    <label class="field">计划与实际对比（补充你的观察）<textarea id="wr-plan">${val('plan_actual_note')}</textarea></label>
    <label class="field">反复拖延的问题<textarea id="wr-pro">${val('procrastination_note')}</textarea></label>
    <label class="field">值得肯定的变化<textarea id="wr-pos">${val('positive_note')}</textarea></label>
    <label class="field">下周调整事项<textarea id="wr-adj">${val('adjust_note')}</textarea></label>
    <button class="primary" onclick="saveWeekly('${data.week_start}')">保存周复盘</button>
  </div>`;
}
async function saveWeekly(weekStart) {
  await api(`/weekly/${weekStart}`, { method: 'PUT', body: {
    plan_actual_note: $('#wr-plan').value, progress_note: '',
    procrastination_note: $('#wr-pro').value, positive_note: $('#wr-pos').value,
    adjust_note: $('#wr-adj').value } });
  toast('周复盘已保存');
  pageWeekly();
}

/* ================= 月报告 ================= */
async function pageMonthly() {
  const m = await api(`/monthly/${state.month}`);
  const saved = m.saved;
  const weeks = m.weeks || [];
  $('#view').innerHTML = `
  <div class="date-nav">
    <button onclick="shiftMonth(-1)">← 上月</button>
    <span class="cur">${state.month} 月度成长报告</span>
    ${state.month !== TODAY().slice(0, 7) ? `<button class="ghost" onclick="state.month='${TODAY().slice(0, 7)}';pageMonthly()">回到本月</button>` : ''}
    <button onclick="shiftMonth(1)">下月 →</button>
  </div>
  <div class="card"><h3>自动汇总 <span class="hint">${m.range.start} ~ ${m.range.end} · 只用真实记录</span></h3>
    <div class="grid-3">
      <div class="stat"><div class="v">${m.tasks_total.completed}/${m.tasks_total.total}</div><div class="k">任务完成 / 计划（${m.tasks_total.n_source} 条）</div></div>
      <div class="stat"><div class="v green">${m.learning_total.total_minutes ? fmtMin(m.learning_total.total_minutes) : '—'}</div>
        <div class="k">学习时长（${m.learning_total.n_source} 条记录）</div></div>
      <div class="stat"><div class="v">${m.records_days}/${m.range.end.slice(8)}</div><div class="k">每日记录天数</div></div>
    </div>
    <div class="section-title">按周变化</div>
    ${weeks.map((w, i) => `<div class="list-line"><span class="muted">第${i + 1}周 ${w.week_start}</span>
      <span class="small">任务 ${w.tasks.completed}/${w.tasks.total} · 学习 ${w.learning.total_minutes || 0} 分
      · 睡眠均值 ${w.life.sleep_avg != null ? w.life.sleep_avg : '—'} · 运动 ${w.life.exercise_days} 天</span></div>`).join('')
      || '<div class="muted small">本月无记录</div>'}
    <div class="section-title">生活长期指标</div>
    <div class="list-line"><span class="muted">平均睡眠</span><span>${m.life_total.sleep_avg != null ? m.life_total.sleep_avg + ' 小时（' + m.life_total.n_source + ' 天记录）' : '—'}</span></div>
    <div class="list-line"><span class="muted">运动</span><span>${m.life_total.exercise_days} 天 · ${fmtMin(m.life_total.exercise_minutes)}</span></div>
    <div class="list-line"><span class="muted">阅读 / 练字</span><span>${fmtMin(m.life_total.reading_minutes)} / ${fmtMin(m.life_total.handwriting_minutes)}</span></div>
    ${Object.keys(m.item_last_log || {}).length ? `<div class="section-title">各学习项最近记录</div>` +
      Object.entries(m.item_last_log).map(([k, v]) => `<div class="list-line"><span>${esc(k)}</span><span class="muted">${v || '尚无记录'}</span></div>`).join('') : ''}
    <div class="section-title">行为模式识别（规则触发，附来源）</div>
    ${m.insights.length ? m.insights.map(i => `<div class="small" style="padding:4px 0">· ${esc(i.text)} <span class="muted">（${esc(i.source)}）</span></div>`).join('')
      : '<div class="muted small">数据量还不足以识别行为模式</div>'}
    <div class="muted small" style="margin-top:8px">生成时间 ${m.generated_at}${Object.keys(m.resolved_counts).length
      ? ' · 处理：' + Object.entries(m.resolved_counts).map(([k, v]) => `${RES_LABEL[k]} ${v} 件`).join('，') : ''}</div>
  </div>
  <div class="card"><h3>确认存档 <span class="hint">确认后保存本月快照，可长期回看</span></h3>
    <label class="field">我的总结与下月建议<textarea id="mo-ins" placeholder="基于上面的汇总，写下你的结论与下阶段改进建议">${saved ? esc(saved.insights || '') : ''}</textarea></label>
    <button class="primary" onclick="confirmMonthly()">${saved ? '更新存档' : '确认并保存月报'}</button>
    ${saved ? `<div class="muted small" style="margin-top:8px">已存档：${saved.created_at.slice(0, 10)}（快照来自当时的真实数据）</div>` : ''}
  </div>`;
}
function shiftMonth(n) {
  const [y, m] = state.month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  state.month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  pageMonthly();
}
async function confirmMonthly() {
  if (!(await confirmDlg('确认保存本月月报存档？'))) return;
  await api(`/monthly/${state.month}/confirm`, { method: 'POST', body: { insights: $('#mo-ins').value } });
  toast('月报已存档');
  pageMonthly();
}

/* ================= 数据管理 ================= */
async function pageData() {
  const [ov, backups, settings] = await Promise.all([
    api('/data/overview'), api('/data/backups'), api('/settings')]);
  const zh = { tasks: '任务', task_events: '任务操作流水', daily_records: '每日记录', life_logs: '生活简记',
    habits: '习惯', habit_logs: '习惯记录', learning_items: '学习项目', learning_stages: '学习阶段',
    learning_logs: '学习记录', projects: '项目', project_stages: '项目阶段', weekly_reviews: '周复盘',
    monthly_reports: '月报存档', quick_notes: '速记' };
  $('#view').innerHTML = `
  <div class="card"><h3>数据概览 <span class="hint">数据库 ${Math.round(ov.db_size / 1024)} KB</span></h3>
    <div class="grid">
      <div>${Object.entries(ov.counts).filter(([k]) => zh[k]).map(([k, v]) =>
        `<div class="list-line"><span class="muted">${zh[k]}</span><span>${v}</span></div>`).join('')}</div>
      <div class="muted small">
        <div>数据库位置：${esc(ov.db_path)}（本设备浏览器）</div>
        <div>最近备份：${ov.last_backup || '还没有备份过'}</div>
        <div style="margin-top:8px">当前版本：静态网页版，数据保存在此设备的浏览器中</div>
      </div>
    </div>
  </div>
  <div class="card"><h3>备份与恢复</h3>
    <div class="row">
      <button class="primary" onclick="doBackup()">立即备份</button>
      <a class="btn" href="/api/data/export" download>导出 JSON</a>
      <button onclick="document.getElementById('import-file').click()">导入 JSON</button>
      <button onclick="doCheck()">数据完整性检查</button>
    </div>
    <input type="file" id="import-file" accept=".json,application/json" style="display:none" onchange="importJSON(event)">
    <div id="check-result" style="margin-top:10px"></div>
    <div class="section-title">备份文件（恢复前会自动再备份当前数据，可放心操作）</div>
    ${backups.items.length ? backups.items.map(b => `
      <div class="list-line"><span class="small">${esc(b.file)}</span>
        <span class="row" style="gap:6px">
        <span class="muted small">${Math.round(b.size / 1024)} KB · ${b.mtime.slice(0, 16)}</span>
        <button class="ghost small" onclick="restoreBackup('${esc(b.file)}')">恢复</button></span>
      </div>`).join('') : '<div class="muted small">暂无备份文件</div>'}
    <div class="muted small" style="margin-top:10px">备份目录：${esc(backups.dir)}</div>
  </div>
  <div class="card"><h3>说明</h3>
    <div class="muted small">
      · 所有记录保存在<strong>当前设备的浏览器</strong>（IndexedDB），关闭再开仍在；清除浏览器数据或换手机会删除记录，请定期导出 JSON 备份<br>
      · 手机与电脑各自独立存储，不自动互相同步<br>
      · 换手机流程：旧设备「导出 JSON」→ 把文件传到新设备 → 新设备打开本 App「导入 JSON」，数据即完整迁移<br>
      · 「立即备份」只存在当前浏览器内，清数据会一起丢失；跨设备/防丢失请用「导出 JSON」<br>
      · 导入/恢复前会先校验并自动把当前数据另存一份，可放心操作
    </div>
  </div>`;
}
async function doBackup() {
  const r = await api('/data/backup', { method: 'POST', body: {} });
  toast('已备份：' + r.db);
  pageData();
}
async function doCheck() {
  const r = await api('/data/check', { method: 'POST', body: {} });
  $('#check-result').innerHTML = r.issues.length
    ? `<div class="reason-box">发现问题：${r.issues.join('；')}</div>`
    : `<div class="small" style="color:var(--green)">✓ 完整性检查通过，无孤立记录（${r.checked_at.slice(0, 16)}）</div>`;
}
async function restoreBackup(file) {
  const prev = await api('/data/restore', { method: 'POST', body: { file, preview: true } });
  const ok = await confirmDlg(
    `恢复备份「${file}」？\n\n完整性：${prev.integrity}\n包含：任务 ${prev.counts.tasks} 条、学习记录 ${prev.counts.learning_logs} 条、每日记录 ${prev.counts.daily_records} 条等。\n\n当前数据会先自动另存一份保护，确认继续吗？`);
  if (!ok) return;
  const r = await api('/data/restore', { method: 'POST', body: { file, confirm: true } });
  toast('已恢复，原数据已另存为 ' + r.pre_restore_backup);
  goTab('home');
}
function importJSON(evt) {
  const input = evt.target;
  const file = input.files && input.files[0];
  input.value = ''; // 重置以便可重复选同一文件
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    const content = reader.result;
    try {
      const prev = await api('/data/import', { method: 'POST', body: { content, preview: true } });
      const gen = prev.generated_at ? `\n备份时间：${prev.generated_at}` : '';
      const ok = await confirmDlg(
        `导入文件「${file.name}」？${gen}\n\n完整性：${prev.integrity}\n包含：任务 ${prev.counts.tasks} 条、每日记录 ${prev.counts.daily_records} 条、学习记录 ${prev.counts.learning_logs} 条、项目 ${prev.counts.projects} 条等。\n\n这将覆盖当前设备的数据（当前数据会先自动另存一份保护），确认继续吗？`);
      if (!ok) return;
      const r = await api('/data/import', { method: 'POST', body: { content, confirm: true } });
      toast('已导入 ' + prev.counts.tasks + ' 条任务等数据，原数据已另存为 ' + r.pre_import_backup);
      goTab('home');
    } catch (e) {
      toast('导入失败：' + (e.message || '未知错误'));
    }
  };
  reader.onerror = () => toast('读取文件失败');
  reader.readAsText(file, 'utf-8');
}
async function toggleLan(v) {
  await api('/settings', { method: 'POST', body: { allow_lan: v } });
  toast(v ? '已开启局域网访问，重启服务后生效' : '已关闭局域网访问，重启服务后生效');
}

/* ---------------- 启动 ---------------- */
const PAGES = {
  home: pageHome, tasks: pageTasks, learning: pageLearning, life: pageLife,
  projects: pageProjects, daily: pageDaily, weekly: pageWeekly, monthly: pageMonthly, data: pageData,
};
window._unf = [];
renderTabs();
goTab('home');
