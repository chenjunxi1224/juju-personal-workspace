/* JuJu Personal Workspace - 浏览器本地 API 层（静态版 / GitHub Pages）
 * 用 IndexedDB 完整替代 Python 服务端 + SQLite，接口与响应结构与 server.py 一致
 */
(function () {
  'use strict';

  const DB_NAME = 'juju_personal_workspace';
  const STORE = 'state';
  const KEY = 'main';
  const TABLES = ['tasks', 'task_events', 'daily_records', 'life_logs', 'habits', 'habit_logs',
    'learning_items', 'learning_stages', 'learning_logs', 'projects', 'project_stages',
    'weekly_reviews', 'monthly_reports', 'quick_notes', 'settings'];

  const RES_LABEL = { abandoned: '已放弃', rescheduled: '已重新规划', snoozed: '暂缓中' };
  const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function nowISO() { return new Date().toISOString().slice(0, 19); }
  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function dateAdd(s, days) { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + days); return fmtDate(d); }
  function fmtDate(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function mondayOf(dstr) { const d = new Date(dstr + 'T00:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return fmtDate(d); }
  function monthBounds(month) {
    const [y, m] = month.split('-').map(Number);
    const first = new Date(y, m - 1, 1), nxt = new Date(y, m, 1);
    const last = new Date(nxt.getTime() - 864e5);
    return [fmtDate(first), fmtDate(last)];
  }
  function validDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function err(status, msg) { throw new Error(msg); }
  function deepClone(o) { return JSON.parse(JSON.stringify(o)); }

  function emptyDB() {
    const data = {};
    TABLES.forEach(t => data[t] = []);
    data._seq = {};
    return data;
  }

  // ---------- IndexedDB 基础 ----------
  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  async function load() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }
  async function save(data) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(data, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  async function state() {
    let s = await load();
    if (!s) {
      s = emptyDB();
      ['英语六级', '统计学专业课程', '考研准备', '阅读'].forEach(name => {
        s.learning_items.push({ id: nextId(s, 'learning_items'), name, goal: '', target_date: null,
          status: '进行中', created_at: nowISO(), updated_at: nowISO(), deleted: 0 });
      });
      await save(s);
    }
    return s;
  }
  function nextId(s, table) {
    s._seq[table] = (s._seq[table] || Math.max(0, ...s[table].map(r => r.id || 0))) + 1;
    return s._seq[table];
  }
  function row(s, table, id) { return s[table].find(r => r.id === Number(id)); }
  function live(s, table) { return s[table].filter(r => !r.deleted); }

  // ---------- Top3 校验 ----------
  function top3Check(s, plan_date, order, excludeId) {
    const others = live(s, 'tasks').filter(t => t.plan_date === plan_date && t.top3_order != null && t.id !== excludeId);
    const used = others.map(t => t.top3_order);
    if (order == null) {
      if (others.length >= 3) err(409, '这一天已有三件要事，先取消一件再设置');
      for (const o of [1, 2, 3]) if (!used.includes(o)) return o;
    }
    order = Number(order);
    if (![1, 2, 3].includes(order)) err(400, 'Top3 排序只能是 1、2、3');
    if (used.includes(order)) err(409, `这一天 Top3 第 ${order} 位已被占用`);
    return order;
  }
  function logEvent(s, taskId, action, detail) {
    s.task_events.push({ id: nextId(s, 'task_events'), task_id: taskId, action, detail: JSON.stringify(detail || {}), at: nowISO() });
  }

  // ---------- 聚合 ----------
  function aggTasks(s, d0, d1) {
    const rows = live(s, 'tasks').filter(t => t.plan_date >= d0 && t.plan_date <= d1);
    const by_status = {};
    rows.forEach(t => by_status[t.status] = (by_status[t.status] || 0) + 1);
    const completed = by_status['已完成'] || 0;
    return { total: rows.length, completed, by_status,
      completion_rate: rows.length ? Math.round(completed / rows.length * 100) : null, n_source: rows.length };
  }
  function aggLearning(s, d0, d1) {
    const rows = s.learning_logs.filter(l => l.log_date >= d0 && l.log_date <= d1);
    const by_item = {};
    rows.forEach(l => {
      const it = s.learning_items.find(i => i.id === l.item_id);
      const name = it ? it.name : '未知';
      by_item[name] = (by_item[name] || 0) + (l.minutes || 0);
    });
    Object.keys(by_item).forEach(k => { if (!by_item[k]) delete by_item[k]; });
    return { total_minutes: rows.reduce((a, r) => a + (r.minutes || 0), 0), by_item, n_source: rows.length };
  }
  function aggLife(s, d0, d1) {
    const rows = s.life_logs.filter(l => l.log_date >= d0 && l.log_date <= d1);
    const sleeps = rows.filter(r => r.sleep_hours != null).map(r => Number(r.sleep_hours));
    const ex = rows.filter(r => (r.exercise_minutes || 0) > 0);
    return { days_recorded: rows.length,
      sleep_avg: sleeps.length ? Number((sleeps.reduce((a, b) => a + b, 0) / sleeps.length).toFixed(1)) : null,
      exercise_days: ex.length, exercise_minutes: ex.reduce((a, r) => a + (r.exercise_minutes || 0), 0),
      reading_minutes: rows.reduce((a, r) => a + (r.reading_minutes || 0), 0),
      handwriting_minutes: rows.reduce((a, r) => a + (r.handwriting_minutes || 0), 0), n_source: rows.length };
  }
  function weekBounds(monday) {
    if (!validDate(monday) || mondayOf(monday) !== monday) err(400, 'week_start 应为周一日期');
    return [monday, dateAdd(monday, 6)];
  }
  function weekBuckets(start, endExclusive) {
    const buckets = []; let d = start;
    while (d < endExclusive) {
      if (mondayOf(d) === d || !buckets.length) buckets.push({ monday: d, days: [] });
      buckets[buckets.length - 1].days.push(d);
      d = dateAdd(d, 1);
    }
    return buckets;
  }

  function buildHome(s, date) {
    const wd = WEEK_CN[new Date(date + 'T00:00:00').getDay()];
    const hour = new Date().getHours();
    const greet = hour < 12 ? '早上好' : (hour < 18 ? '下午好' : '晚上好');
    const t = aggTasks(s, date, date);
    const top3 = live(s, 'tasks').filter(x => x.plan_date === date && x.top3_order != null).sort((a, b) => a.top3_order - b.top3_order);
    const remaining = live(s, 'tasks').filter(x => x.plan_date === date && x.status !== '已完成' && !x.resolution_type)
      .sort((a, b) => a.id - b.id);
    const unfinished = live(s, 'tasks').filter(x => x.status !== '已完成' && !x.resolution_type && x.plan_date < date)
      .sort((a, b) => a.plan_date.localeCompare(b.plan_date)).slice(0, 8);
    const learning = live(s, 'learning_items').map(it => {
      const stages = s.learning_stages.filter(st => st.item_id === it.id);
      const done = stages.filter(st => st.is_done).length;
      const logs = s.learning_logs.filter(l => l.item_id === it.id);
      const mins7 = logs.filter(l => l.log_date >= dateAdd(date, -7)).reduce((a, l) => a + (l.minutes || 0), 0);
      const last = logs.map(l => l.log_date).sort().pop() || null;
      return { id: it.id, name: it.name, goal: it.goal, status: it.status,
        progress: stages.length ? Math.round(done / stages.length * 100) : null,
        last_log_date: last, minutes_7d: mins7 };
    });
    const life = aggLife(s, dateAdd(date, -7), date);
    const projects = live(s, 'projects').filter(p => p.status === '进行中').slice(0, 6).map(p => {
      const stages = s.project_stages.filter(st => st.project_id === p.id);
      const done = stages.filter(st => st.is_done).length;
      return { ...p, progress_v: stages.length ? Math.round(done / stages.length * 100) : (p.progress || 0) };
    });
    const filled = s.daily_records.some(r => r.record_date === date);
    const notes = [...s.quick_notes].sort((a, b) => b.id - a.id).slice(0, 5);
    const done7 = live(s, 'tasks').filter(t => t.status === '已完成' && (t.completed_at || '') >= dateAdd(date, -7)).length;
    const ldays = s.learning_logs.filter(l => l.log_date >= dateAdd(date, -7));
    let motivation;
    if (ldays.length) motivation = `过去 7 天你有 ${new Set(ldays.map(l => l.log_date)).size} 天在学习，共 ${ldays.reduce((a, l) => a + (l.minutes || 0), 0)} 分钟。`;
    else if (done7) motivation = `过去 7 天你完成了 ${done7} 件任务。`;
    else motivation = '还没有记录。今天从三件要事里挑一件开始就好。';
    const bks = getBackups().filter(b => b.file.startsWith('juju-'));
    const backupAge = bks.length && bks[0].mtime ? Math.floor((Date.now() - new Date(bks[0].mtime.replace(' ', 'T')).getTime()) / 864e5) : null;
    return { date, weekday: wd, greeting: greet, top3, tasks: t, remaining, unfinished,
      learning, life_7d: life, projects, daily_record_filled: filled, quick_notes: notes,
      motivation, backup_age_days: backupAge };
  }

  function buildWeekly(s, monday) {
    const [d0, d1] = weekBounds(monday);
    const per_day = [];
    for (let i = 0; i < 7; i++) {
      const ds = dateAdd(monday, i);
      const rows = live(s, 'tasks').filter(t => t.plan_date === ds);
      const by_status = {};
      rows.forEach(t => by_status[t.status] = (by_status[t.status] || 0) + 1);
      per_day.push({ date: ds, by_status });
    }
    const unfinished = live(s, 'tasks').filter(t => t.plan_date >= d0 && t.plan_date <= d1 && t.status !== '已完成')
      .map(t => ({ id: t.id, title: t.title, plan_date: t.plan_date, status: t.status,
        incomplete_reason: t.incomplete_reason || null, resolution_type: t.resolution_type || null }));
    const review = s.weekly_reviews.find(r => r.week_start === monday) || null;
    return { week_start: d0, week_end: d1,
      auto: { tasks: aggTasks(s, d0, d1), learning: aggLearning(s, d0, d1), life: aggLife(s, d0, d1),
        daily_records_days: s.daily_records.filter(r => r.record_date >= d0 && r.record_date <= d1).length,
        per_day, unfinished }, review };
  }

  function buildMonthly(s, month) {
    const [d0, d1] = monthBounds(month);
    const buckets = weekBuckets(d0, dateAdd(d1, 1));
    const weeks = buckets.map(b => ({ week_start: b.monday,
      tasks: aggTasks(s, b.monday, b.days[b.days.length - 1]),
      learning: aggLearning(s, b.monday, b.days[b.days.length - 1]),
      life: aggLife(s, b.monday, b.days[b.days.length - 1]) }));
    const tasks_total = aggTasks(s, d0, d1), learning_total = aggLearning(s, d0, d1), life_total = aggLife(s, d0, d1);
    const records_days = s.daily_records.filter(r => r.record_date >= d0 && r.record_date <= d1).length;
    const item_last = {};
    live(s, 'learning_items').forEach(it => {
      const logs = s.learning_logs.filter(l => l.item_id === it.id).map(l => l.log_date).sort();
      item_last[it.name] = logs.length ? logs[logs.length - 1] : null;
    });
    const insights = [];
    const lifeRows = [...s.life_logs].sort((a, b) => b.log_date.localeCompare(a.log_date)).filter(r => r.log_date <= todayStr());
    let streak = 0;
    if (lifeRows.length) {
      for (const r of lifeRows) { if ((r.exercise_minutes || 0) > 0) break; streak++; }
      if (streak >= 7) insights.push({ text: `已连续 ${streak} 天没有运动记录`, source: `来源：生活简记 ${lifeRows.length} 天数据` });
    }
    if (life_total.sleep_avg != null && life_total.days_recorded >= 5) {
      if (life_total.sleep_avg < 6.5) insights.push({ text: `本月平均睡眠 ${life_total.sleep_avg} 小时，偏低`, source: '来源：生活简记' });
      else if (life_total.sleep_avg > 9) insights.push({ text: `本月平均睡眠 ${life_total.sleep_avg} 小时，偏多`, source: '来源：生活简记' });
    }
    Object.entries(item_last).forEach(([name, last]) => {
      if (!last) insights.push({ text: `「${name}」尚无任何学习记录`, source: '来源：学习记录表' });
      else {
        const gap = Math.round((new Date(todayStr() + 'T00:00:00') - new Date(last + 'T00:00:00')) / 864e5);
        if (gap >= 14) insights.push({ text: `「${name}」已 ${gap} 天没有学习记录（最近一次 ${last}）`, source: '来源：学习记录表' });
      }
    });
    weeks.forEach((w, i) => {
      if (w.tasks.total >= 3 && w.tasks.completion_rate != null && w.tasks.completion_rate < 50)
        insights.push({ text: `第 ${i + 1} 周（${w.week_start} 起）任务完成率 ${w.tasks.completion_rate}%`, source: '来源：任务表' });
    });
    if (weeks.length >= 2 && weeks[0].learning.total_minutes && weeks[weeks.length - 1].learning.total_minutes) {
      const a = weeks[0].learning.total_minutes, b = weeks[weeks.length - 1].learning.total_minutes;
      insights.push({ text: `月末周学习时长 ${b} 分钟，比月初周（${a} 分钟）${b > a ? '增加' : '减少'}`, source: '来源：学习记录表' });
    }
    const resolved_counts = {};
    live(s, 'tasks').filter(t => t.plan_date >= d0 && t.plan_date <= d1 && t.resolution_type)
      .forEach(t => resolved_counts[t.resolution_type] = (resolved_counts[t.resolution_type] || 0) + 1);
    const saved = s.monthly_reports.find(r => r.month === month) || null;
    const generated = { month, range: { start: d0, end: d1 }, weeks, tasks_total, learning_total,
      life_total, records_days, item_last_log: item_last, resolved_counts, insights, generated_at: nowISO() };
    return { ...generated, saved };
  }

  // ---------- 本地备份（localStorage） ----------
  function getBackups() {
    try { return JSON.parse(localStorage.getItem('juju_backups') || '[]'); } catch (e) { return []; }
  }
  function setBackups(list) { localStorage.setItem('juju_backups', JSON.stringify(list)); }
  function backupNow(s, prefix) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15).replace('.', '-');
    const name = `${prefix || 'juju'}-${stamp}`;
    const snapshot = { generated_at: nowISO(), data: deepClone(s) };
    const backups = getBackups();
    backups.unshift({ file: name + '.json', mtime: nowISO(), size: JSON.stringify(snapshot).length, content: JSON.stringify(snapshot) });
    backups.unshift({ file: name + '.db', mtime: nowISO(), size: JSON.stringify(snapshot).length, content: JSON.stringify(snapshot) });
    setBackups(backups.slice(0, 20));
    return { db: name + '.db', json: name + '.json' };
  }
  function backupOverview(b) {
    let counts = {}, integrity = 'json-ok';
    try {
      const parsed = JSON.parse(b.content || b.data);
      const data = parsed.data || parsed;
      TABLES.forEach(t => counts[t] = (data[t] || []).length);
    } catch (e) { integrity = 'invalid: ' + e.message; }
    return { file: b.file, size: b.size, counts, integrity };
  }
  function dataCheck(s) {
    const issues = [];
    const orphans = [
      ['habit_logs 指向不存在的习惯', () => s.habit_logs.filter(h => !s.habits.find(x => x.id === h.habit_id)).length],
      ['learning_logs 指向不存在的学习项', () => s.learning_logs.filter(l => !s.learning_items.find(x => x.id === l.item_id)).length],
      ['learning_stages 指向不存在的学习项', () => s.learning_stages.filter(l => !s.learning_items.find(x => x.id === l.item_id)).length],
      ['project_stages 指向不存在的项目', () => s.project_stages.filter(l => !s.projects.find(x => x.id === l.project_id)).length],
      ['tasks.carryover_of 指向不存在的任务', () => s.tasks.filter(t => t.carryover_of && !s.tasks.find(x => x.id === t.carryover_of)).length],
      ['task_events 指向不存在的任务', () => s.task_events.filter(e => !s.tasks.find(x => x.id === e.task_id)).length],
    ];
    orphans.forEach(([label, fn]) => { const n = fn(); if (n) issues.push(`${label}（${n} 条）`); });
    return { integrity: 'ok', issues, checked_at: nowISO() };
  }

  // ---------- 导入：解析 / 校验 / 应用 ----------
  function parseBackupText(content) {
    if (!content || typeof content !== 'string') err(400, '文件内容为空');
    let parsed;
    try { parsed = JSON.parse(content); } catch (e) { err(400, 'JSON 格式无效：' + e.message); }
    const data = parsed && (parsed.data || parsed);
    if (!data || typeof data !== 'object' || Array.isArray(data)) err(400, '不是有效的数据备份文件');
    const known = TABLES.filter(t => Array.isArray(data[t]));
    if (!known.length) err(400, '未找到可识别的数据表，请选择由本应用导出的 JSON 备份');
    const incoming = emptyDB();
    TABLES.forEach(t => { if (Array.isArray(data[t])) incoming[t] = deepClone(data[t]); });
    if (data._seq && typeof data._seq === 'object' && !Array.isArray(data._seq)) incoming._seq = deepClone(data._seq);
    return { incoming, generated_at: parsed.generated_at || null };
  }
  function applyIncoming(s, incoming) {
    // 原地替换 s：__localApi 在 handler 之后会 save(s)，必须改写同一引用才会生效
    TABLES.forEach(t => { s[t] = deepClone(incoming[t] || []); });
    s._seq = deepClone(incoming._seq || {});
  }
  function backupCounts(b) {
    const counts = {};
    TABLES.forEach(t => counts[t] = (b[t] || []).length);
    return counts;
  }

  // ---------- 路由 ----------
  const routes = [];
  function route(method, pattern, fn) { routes.push({ method, re: new RegExp('^' + pattern + '$'), fn }); }

  route('GET', '/api/health', async () => ({ ok: true, app: 'JuJu Personal Workspace (静态版)', date: todayStr() }));
  route('GET', '/api/settings', async s => ({ allow_lan: false, db_path: '浏览器 IndexedDB', static: true }));
  route('POST', '/api/settings', async () => ({ ok: true }));
  route('GET', '/api/home', async (s, q) => buildHome(s, q.date || todayStr()));

  route('GET', '/api/tasks', async (s, q) => {
    if ('unfinished' in q) {
      const before = q.before || todayStr();
      return { items: live(s, 'tasks').filter(t => t.status !== '已完成' && !t.resolution_type && t.plan_date < before).sort((a, b) => a.plan_date.localeCompare(b.plan_date)) };
    }
    if (q.from && q.to) return { items: live(s, 'tasks').filter(t => t.plan_date >= q.from && t.plan_date <= q.to) };
    const date = q.date || todayStr();
    const items = live(s, 'tasks').filter(t => t.plan_date === date)
      .sort((a, b) => (a.top3_order == null ? 99 : a.top3_order) - (b.top3_order == null ? 99 : b.top3_order) || a.id - b.id);
    return { date, items };
  });
  route('POST', '/api/tasks', async (s, q, b) => {
    const title = String(b.title || '').trim();
    if (!title) err(400, '任务标题不能为空');
    const plan_date = b.plan_date || todayStr();
    if (!validDate(plan_date)) err(400, 'plan_date 格式应为 YYYY-MM-DD');
    if (!['学习', '生活', '个人项目', '其他'].includes(b.category || '其他')) err(400, '任务类别不合法');
    let order = null;
    if (b.is_top3) order = top3Check(s, plan_date, b.top3_order);
    const id = nextId(s, 'tasks');
    s.tasks.push({ id, title, category: b.category || '其他', priority: b.priority || '中', est_minutes: b.est_minutes ?? null,
      status: '待开始', top3_order: order, plan_date, actual_minutes: null, incomplete_reason: null,
      resolution_type: null, resume_condition: null, resolved_at: null, carryover_of: b.carryover_of || null,
      linked_type: b.linked_type || null, linked_id: b.linked_id || null, note: b.note || null,
      created_at: nowISO(), updated_at: nowISO(), completed_at: null, deleted: 0 });
    logEvent(s, id, '创建', { title, plan_date });
    return { ok: true, id };
  });
  route('PATCH', '/api/tasks/(\\d+)', async (s, q, b, id) => {
    const t = row(s, 'tasks', id);
    if (!t || t.deleted) err(404, '任务不存在');
    if ('title' in b) { const v = String(b.title || '').trim(); if (!v) err(400, '任务标题不能为空'); t.title = v; }
    if ('category' in b) { if (!['学习', '生活', '个人项目', '其他'].includes(b.category)) err(400, '任务类别不合法'); t.category = b.category; }
    if ('priority' in b) { if (!['高', '中', '低'].includes(b.priority)) err(400, '优先级不合法'); t.priority = b.priority; }
    if ('est_minutes' in b) t.est_minutes = b.est_minutes;
    if ('actual_minutes' in b) t.actual_minutes = b.actual_minutes;
    if ('note' in b) t.note = b.note;
    if ('plan_date' in b) { if (!validDate(b.plan_date)) err(400, 'plan_date 格式错误'); t.plan_date = b.plan_date; }
    const oldStatus = t.status;
    if ('status' in b) {
      if (!['待开始', '进行中', '部分完成', '已完成', '暂缓'].includes(b.status)) err(400, '任务状态不合法');
      t.status = b.status;
      t.completed_at = b.status === '已完成' ? nowISO() : null;
    }
    if ('top3_order' in b || 'is_top3' in b) {
      const pd = t.plan_date;
      if ('top3_order' in b) t.top3_order = b.top3_order == null ? null : top3Check(s, pd, b.top3_order, t.id);
      else if (b.is_top3 === false) t.top3_order = null;
      else t.top3_order = top3Check(s, pd, null, t.id);
    }
    t.updated_at = nowISO();
    if ('status' in b) logEvent(s, t.id, '状态变更', { from: oldStatus, to: t.status });
    else logEvent(s, t.id, '修改', {});
    return { ok: true };
  });
  route('DELETE', '/api/tasks/(\\d+)', async (s, q, b, id) => {
    const t = row(s, 'tasks', id);
    if (!t || t.deleted) err(404, '任务不存在');
    t.deleted = 1; t.top3_order = null; t.updated_at = nowISO();
    logEvent(s, t.id, '删除', {});
    return { ok: true };
  });
  route('POST', '/api/tasks/(\\d+)/resolve', async (s, q, b, rawId) => {
    const id = Number(rawId);
    const t = row(s, 'tasks', id);
    if (!t || t.deleted) err(404, '任务不存在');
    if (t.resolution_type) err(409, '该任务已处理过');
    if (t.status === '已完成') err(409, '任务已完成，无需处理');
    if (!['abandoned', 'rescheduled', 'snoozed'].includes(b.resolution_type)) err(400, 'resolution_type 不合法');
    const reason = String(b.reason || '').trim();
    if (!reason) err(400, '请填写未完成原因');
    const ts = nowISO();
    if (b.resolution_type === 'abandoned') {
      t.resolution_type = 'abandoned'; t.incomplete_reason = reason; t.resolved_at = ts; t.updated_at = ts;
      logEvent(s, id, '处理', { type: 'abandoned', reason });
    } else if (b.resolution_type === 'snoozed') {
      const rc = String(b.resume_condition || '').trim();
      if (!rc) err(400, '暂缓时必须填写重启条件');
      t.resolution_type = 'snoozed'; t.incomplete_reason = reason; t.resume_condition = rc;
      t.status = '暂缓'; t.resolved_at = ts; t.updated_at = ts;
      logEvent(s, id, '处理', { type: 'snoozed', reason, resume_condition: rc });
    } else {
      const rd = b.reschedule_date || todayStr();
      if (!validDate(rd)) err(400, 'reschedule_date 格式错误');
      if (rd <= t.plan_date) err(400, '重新规划日期必须晚于原计划日期');
      t.resolution_type = 'rescheduled'; t.incomplete_reason = reason; t.resolved_at = ts; t.updated_at = ts;
      logEvent(s, id, '处理', { type: 'rescheduled', reason, new_date: rd });
      const nid = nextId(s, 'tasks');
      s.tasks.push({ id: nid, title: t.title, category: t.category, priority: t.priority, est_minutes: t.est_minutes,
        status: '待开始', top3_order: null, plan_date: rd, actual_minutes: null, incomplete_reason: null,
        resolution_type: null, resume_condition: null, resolved_at: null, carryover_of: id,
        linked_type: t.linked_type, linked_id: t.linked_id, note: t.note,
        created_at: ts, updated_at: ts, completed_at: null, deleted: 0 });
      logEvent(s, nid, '创建', { carryover_of: id });
      return { ok: true, resolution_type: 'rescheduled', id: nid };
    }
    return { ok: true, resolution_type: b.resolution_type };
  });
  route('GET', '/api/unfinished', async (s, q) => ({ items: live(s, 'tasks').filter(t => t.status !== '已完成' && !t.resolution_type && t.plan_date < (q.before || todayStr())) }));
  route('GET', '/api/day-stats', async (s, q) => {
    const date = q.date || todayStr();
    const rows = live(s, 'tasks').filter(t => t.plan_date === date);
    return { date, planned: rows.length, est_minutes: rows.reduce((a, t) => a + (t.est_minutes || 0), 0),
      actual_minutes: rows.reduce((a, t) => a + (t.actual_minutes || 0), 0), stats: aggTasks(s, date, date) };
  });

  route('GET', '/api/daily-records/(\\d{4}-\\d{2}-\\d{2})', async (s, q, b, date) => s.daily_records.find(r => r.record_date === date) || null);
  route('PUT', '/api/daily-records/(\\d{4}-\\d{2}-\\d{2})', async (s, q, b, date) => {
    let r = s.daily_records.find(x => x.record_date === date);
    if (!r) { r = { id: nextId(s, 'daily_records'), record_date: date, created_at: nowISO() }; s.daily_records.push(r); }
    ['done_summary', 'wins', 'problems', 'unfinished_notes', 'next_step'].forEach(k => r[k] = String(b[k] || '').trim());
    r.updated_at = nowISO();
    return { ok: true };
  });
  route('GET', '/api/daily-records', async (s, q) => ({ items: s.daily_records.filter(r => r.record_date >= (q.from || '0000') && r.record_date <= (q.to || '9999')).sort((a, b) => b.record_date.localeCompare(a.record_date)) }));

  route('GET', '/api/life-logs/(\\d{4}-\\d{2}-\\d{2})', async (s, q, b, date) => s.life_logs.find(l => l.log_date === date) || null);
  route('PUT', '/api/life-logs/(\\d{4}-\\d{2}-\\d{2})', async (s, q, b, date) => {
    const num = k => { const v = b[k]; if (v === '' || v == null) return null; const n = Number(v); if (isNaN(n)) err(400, k + ' 应为数字'); return n; };
    const vals = { sleep_hours: num('sleep_hours'), exercise_minutes: num('exercise_minutes'), diet: b.diet || null,
      reading_minutes: num('reading_minutes'), handwriting_minutes: num('handwriting_minutes'), day_note: b.day_note || null };
    let l = s.life_logs.find(x => x.log_date === date);
    if (!l) { l = { id: nextId(s, 'life_logs'), log_date: date, created_at: nowISO() }; s.life_logs.push(l); }
    Object.assign(l, vals); l.updated_at = nowISO();
    return { ok: true };
  });
  route('GET', '/api/life-logs', async (s, q) => ({ items: s.life_logs.filter(l => l.log_date >= (q.from || '0000') && l.log_date <= (q.to || '9999')).sort((a, b) => a.log_date.localeCompare(b.log_date)) }));

  route('GET', '/api/habits', async (s, q) => {
    const date = q.date || todayStr();
    const items = [...s.habits].sort((a, b) => b.active - a.active || a.id - b.id).map(h => {
      const l = s.habit_logs.find(x => x.habit_id === h.id && x.log_date === date);
      return { ...h, today_value: l ? l.value : null };
    });
    return { date, items };
  });
  route('POST', '/api/habits', async (s, q, b) => {
    const name = String(b.name || '').trim();
    if (!name) err(400, '习惯名称不能为空');
    if (['睡眠', '运动', '饮食', '阅读', '练字'].some(x => name.includes(x))) err(400, '该名称与固定生活指标重复，请在「生活」表单里直接记录');
    const id = nextId(s, 'habits');
    s.habits.push({ id, name, kind: b.kind || 'count', unit: b.unit || '', active: 1, created_at: nowISO() });
    return { ok: true, id };
  });
  route('PATCH', '/api/habits/(\\d+)', async (s, q, b, id) => {
    const h = row(s, 'habits', id); if (!h) err(404, '习惯不存在');
    if ('active' in b) h.active = b.active ? 1 : 0;
    if ('name' in b) h.name = String(b.name || '').trim();
    return { ok: true };
  });
  route('POST', '/api/habit-logs', async (s, q, b) => {
    const hid = Number(b.habit_id);
    if (!row(s, 'habits', hid)) err(404, '习惯不存在');
    const date = b.log_date || todayStr(); if (!validDate(date)) err(400, 'log_date 格式错误');
    const value = Number(b.value || 0);
    let l = s.habit_logs.find(x => x.habit_id === hid && x.log_date === date);
    if (!l) { l = { id: nextId(s, 'habit_logs'), habit_id: hid, log_date: date, created_at: nowISO() }; s.habit_logs.push(l); }
    l.value = value; l.note = b.note || null;
    return { ok: true };
  });
  route('GET', '/api/habit-logs', async (s, q) => ({
    items: s.habit_logs.filter(l => (!q.habit_id || l.habit_id === Number(q.habit_id)) && (!q.from || l.log_date >= q.from) && (!q.to || l.log_date <= q.to))
      .sort((a, b) => b.log_date.localeCompare(a.log_date)).slice(0, 500) }));

  route('GET', '/api/learning-items', async s => ({ items: live(s, 'learning_items').map(it => {
    const stages = s.learning_stages.filter(st => st.item_id === it.id);
    const logs = s.learning_logs.filter(l => l.item_id === it.id).sort((a, b) => b.log_date.localeCompare(a.log_date) || b.id - a.id);
    const done = stages.filter(st => st.is_done).length;
    const dates = logs.map(l => l.log_date).sort();
    return { ...it, stages, recent_logs: logs.slice(0, 10), progress: stages.length ? Math.round(done / stages.length * 100) : null,
      total_minutes: logs.reduce((a, l) => a + (l.minutes || 0), 0), total_logs: logs.length, last_log_date: dates.pop() || null };
  }) }));
  route('POST', '/api/learning-items', async (s, q, b) => {
    const name = String(b.name || '').trim(); if (!name) err(400, '学习项目名称不能为空');
    const id = nextId(s, 'learning_items');
    s.learning_items.push({ id, name, goal: b.goal || '', target_date: b.target_date || null, status: b.status || '进行中',
      created_at: nowISO(), updated_at: nowISO(), deleted: 0 });
    return { ok: true, id };
  });
  route('PATCH', '/api/learning-items/(\\d+)', async (s, q, b, id) => {
    const it = row(s, 'learning_items', id); if (!it || it.deleted) err(404, '学习项目不存在');
    ['name', 'goal', 'target_date'].forEach(k => { if (k in b) it[k] = String(b[k] || '').trim() || null; });
    if ('status' in b) { if (!['进行中', '已完成', '暂停'].includes(b.status)) err(400, '状态不合法'); it.status = b.status; }
    it.updated_at = nowISO(); return { ok: true };
  });
  route('DELETE', '/api/learning-items/(\\d+)', async (s, q, b, id) => {
    const it = row(s, 'learning_items', id); if (!it) err(404, '学习项目不存在');
    it.deleted = 1; it.updated_at = nowISO(); return { ok: true };
  });
  route('POST', '/api/learning-items/(\\d+)/stages', async (s, q, b, id) => {
    if (!row(s, 'learning_items', id)) err(404, '学习项目不存在');
    const title = String(b.title || '').trim(); if (!title) err(400, '阶段名称不能为空');
    const sid = nextId(s, 'learning_stages');
    s.learning_stages.push({ id: sid, item_id: Number(id), title, is_done: 0, due_date: b.due_date || null,
      created_at: nowISO(), updated_at: nowISO(), completed_at: null });
    return { ok: true, id: sid };
  });
  route('PATCH', '/api/learning-stages/(\\d+)', async (s, q, b, id) => {
    const st = row(s, 'learning_stages', id); if (!st) err(404, '阶段不存在');
    if ('title' in b) { const v = String(b.title || '').trim(); if (!v) err(400, '阶段名称不能为空'); st.title = v; }
    if ('due_date' in b) st.due_date = b.due_date;
    if ('is_done' in b) { st.is_done = b.is_done ? 1 : 0; st.completed_at = st.is_done ? nowISO() : null; }
    st.updated_at = nowISO(); return { ok: true };
  });
  route('DELETE', '/api/learning-stages/(\\d+)', async (s, q, b, id) => {
    s.learning_stages = s.learning_stages.filter(st => st.id !== Number(id)); return { ok: true };
  });
  route('POST', '/api/learning-logs', async (s, q, b) => {
    const iid = Number(b.item_id); if (!row(s, 'learning_items', iid)) err(404, '学习项目不存在');
    const date = b.log_date || todayStr(); if (!validDate(date)) err(400, 'log_date 格式错误');
    const minutes = Number(b.minutes || 0); if (isNaN(minutes) || minutes < 0) err(400, '学习分钟数不合法');
    const id = nextId(s, 'learning_logs');
    s.learning_logs.push({ id, item_id: iid, log_date: date, minutes, content: b.content || '', outcome: b.outcome || '', created_at: nowISO() });
    return { ok: true, id };
  });
  route('GET', '/api/learning-logs', async (s, q) => ({ items: s.learning_logs.filter(l =>
    (!q.item_id || l.item_id === Number(q.item_id)) && (!q.from || l.log_date >= q.from) && (!q.to || l.log_date <= q.to))
    .map(l => ({ ...l, item_name: (s.learning_items.find(i => i.id === l.item_id) || {}).name || '未知' }))
    .sort((a, b) => b.log_date.localeCompare(a.log_date) || b.id - a.id).slice(0, 500) }));
  route('DELETE', '/api/learning-logs/(\\d+)', async (s, q, b, id) => {
    s.learning_logs = s.learning_logs.filter(l => l.id !== Number(id)); return { ok: true };
  });

  route('GET', '/api/projects', async s => ({ items: live(s, 'projects').map(p => {
    const stages = s.project_stages.filter(st => st.project_id === p.id);
    const open = live(s, 'tasks').filter(t => t.linked_type === 'project' && t.linked_id === p.id && !t.resolution_type && t.status !== '已完成')
      .map(t => ({ id: t.id, title: t.title, status: t.status, plan_date: t.plan_date, resolution_type: t.resolution_type }));
    const done = stages.filter(st => st.is_done).length;
    return { ...p, stages, open_tasks: open, progress_v: stages.length ? Math.round(done / stages.length * 100) : (p.progress || 0) };
  }) }));
  route('POST', '/api/projects', async (s, q, b) => {
    const name = String(b.name || '').trim(); if (!name) err(400, '项目名称不能为空');
    const id = nextId(s, 'projects');
    s.projects.push({ id, name, goal: b.goal || '', status: b.status || '进行中', progress: b.progress || 0,
      created_at: nowISO(), updated_at: nowISO(), deleted: 0 });
    return { ok: true, id };
  });
  route('PATCH', '/api/projects/(\\d+)', async (s, q, b, id) => {
    const p = row(s, 'projects', id); if (!p || p.deleted) err(404, '项目不存在');
    if ('name' in b) { const v = String(b.name || '').trim(); if (!v) err(400, '项目名称不能为空'); p.name = v; }
    if ('goal' in b) p.goal = String(b.goal || '').trim();
    if ('status' in b) { if (!['进行中', '已完成', '暂停', '搁置'].includes(b.status)) err(400, '状态不合法'); p.status = b.status; }
    if ('progress' in b) { const v = Number(b.progress); if (isNaN(v) || v < 0 || v > 100) err(400, '进度应为 0-100'); p.progress = v; }
    p.updated_at = nowISO(); return { ok: true };
  });
  route('DELETE', '/api/projects/(\\d+)', async (s, q, b, id) => {
    const p = row(s, 'projects', id); if (!p) err(404, '项目不存在');
    p.deleted = 1; p.updated_at = nowISO(); return { ok: true };
  });
  route('POST', '/api/projects/(\\d+)/stages', async (s, q, b, id) => {
    if (!row(s, 'projects', id)) err(404, '项目不存在');
    const title = String(b.title || '').trim(); if (!title) err(400, '阶段名称不能为空');
    const sid = nextId(s, 'project_stages');
    s.project_stages.push({ id: sid, project_id: Number(id), title, is_done: 0, due_date: b.due_date || null,
      created_at: nowISO(), updated_at: nowISO(), completed_at: null });
    return { ok: true, id: sid };
  });
  route('PATCH', '/api/project-stages/(\\d+)', async (s, q, b, id) => {
    const st = row(s, 'project_stages', id); if (!st) err(404, '阶段不存在');
    if ('title' in b) { const v = String(b.title || '').trim(); if (!v) err(400, '阶段名称不能为空'); st.title = v; }
    if ('due_date' in b) st.due_date = b.due_date;
    if ('is_done' in b) { st.is_done = b.is_done ? 1 : 0; st.completed_at = st.is_done ? nowISO() : null; }
    st.updated_at = nowISO(); return { ok: true };
  });
  route('DELETE', '/api/project-stages/(\\d+)', async (s, q, b, id) => {
    s.project_stages = s.project_stages.filter(st => st.id !== Number(id)); return { ok: true };
  });

  route('GET', '/api/weekly/(\\d{4}-\\d{2}-\\d{2})', async (s, q, b, monday) => buildWeekly(s, monday));
  route('PUT', '/api/weekly/(\\d{4}-\\d{2}-\\d{2})', async (s, q, b, monday) => {
    const [d0] = weekBounds(monday);
    let r = s.weekly_reviews.find(x => x.week_start === d0);
    if (!r) { r = { id: nextId(s, 'weekly_reviews'), week_start: d0, created_at: nowISO() }; s.weekly_reviews.push(r); }
    ['plan_actual_note', 'progress_note', 'procrastination_note', 'positive_note', 'adjust_note'].forEach(k => r[k] = String(b[k] || '').trim());
    r.updated_at = nowISO(); return { ok: true };
  });
  route('GET', '/api/monthly/(\\d{4}-\\d{2})', async (s, q, b, month) => buildMonthly(s, month));
  route('POST', '/api/monthly/(\\d{4}-\\d{2})/confirm', async (s, q, b, month) => {
    const generated = buildMonthly(s, month);
    const insights = String(b.insights || '').trim();
    const stats = { ...generated }; delete stats.saved;
    let r = s.monthly_reports.find(x => x.month === month);
    if (!r) { r = { id: nextId(s, 'monthly_reports'), month, created_at: nowISO() }; s.monthly_reports.push(r); }
    r.stats_json = JSON.stringify(stats); r.insights = insights; r.updated_at = nowISO();
    return { ok: true, saved_at: nowISO() };
  });

  route('GET', '/api/quick-notes', async (s, q) => ({ items: [...s.quick_notes].sort((a, b) => b.id - a.id).slice(0, Math.min(Number(q.limit || 20), 100)) }));
  route('POST', '/api/quick-notes', async (s, q, b) => {
    const content = String(b.content || '').trim(); if (!content) err(400, '速记内容不能为空');
    const id = nextId(s, 'quick_notes');
    s.quick_notes.push({ id, content, created_at: nowISO(), converted_task_id: null });
    return { ok: true, id };
  });
  route('POST', '/api/quick-notes/(\\d+)/convert', async (s, q, b, id) => {
    const n = row(s, 'quick_notes', id); if (!n) err(404, '速记不存在');
    if (n.converted_task_id) err(409, '这条速记已转为任务');
    const date = b.plan_date || todayStr(); if (!validDate(date)) err(400, 'plan_date 格式错误');
    const tid = nextId(s, 'tasks');
    s.tasks.push({ id: tid, title: n.content, category: '其他', priority: '中', est_minutes: null, status: '待开始',
      top3_order: null, plan_date: date, actual_minutes: null, incomplete_reason: null, resolution_type: null,
      resume_condition: null, resolved_at: null, carryover_of: null, linked_type: null, linked_id: null, note: null,
      created_at: nowISO(), updated_at: nowISO(), completed_at: null, deleted: 0 });
    n.converted_task_id = tid; logEvent(s, tid, '创建', { from_quick_note: id });
    return { ok: true, task_id: tid };
  });
  route('DELETE', '/api/quick-notes/(\\d+)', async (s, q, b, id) => {
    s.quick_notes = s.quick_notes.filter(n => n.id !== Number(id)); return { ok: true };
  });

  route('GET', '/api/trends', async (s, q) => {
    const d1 = q.to || todayStr(); const days = Math.min(Number(q.days || 30), 180);
    const d0 = dateAdd(d1, -(days - 1));
    const series = [];
    for (let d = d0; d <= d1; d = dateAdd(d, 1)) {
      const l = s.life_logs.find(x => x.log_date === d);
      series.push({ date: d, sleep_hours: l ? l.sleep_hours : null, exercise_minutes: l ? l.exercise_minutes : null,
        reading_minutes: l ? l.reading_minutes : null, handwriting_minutes: l ? l.handwriting_minutes : null,
        learning_minutes: s.learning_logs.filter(x => x.log_date === d).reduce((a, x) => a + (x.minutes || 0), 0),
        tasks_completed: live(s, 'tasks').filter(t => t.status === '已完成' && (t.completed_at || '').slice(0, 10) === d).length });
    }
    return { from: d0, to: d1, series };
  });

  route('GET', '/api/data/overview', async s => {
    const counts = {}; TABLES.filter(t => t !== 'settings').forEach(t => counts[t] = s[t].length);
    const bks = getBackups().filter(b => b.file.startsWith('juju-'));
    return { counts, db_size: JSON.stringify(s).length, db_path: 'IndexedDB', last_backup: bks.length ? bks[0].mtime : null, table_list: TABLES };
  });
  route('POST', '/api/data/backup', async (s, q, b) => { const r = backupNow(s, 'juju'); return { ok: true, ...r }; });
  route('GET', '/api/data/export', async s => ({ generated_at: nowISO(), data: deepClone(s) }));
  route('GET', '/api/data/backups', async () => ({ items: getBackups().map(({ content, ...rest }) => rest), dir: '浏览器本地备份' }));
  route('POST', '/api/data/restore', async (s, q, b) => {
    const bk = getBackups().find(x => x.file === b.file);
    if (!bk) err(400, '备份文件不存在');
    const { incoming } = parseBackupText(bk.content);
    const check = dataCheck(incoming);
    if (b.preview) return { integrity: check.issues.length ? '有问题：' + check.issues.join('；') : 'json-ok', counts: backupCounts(incoming) };
    if (!b.confirm) err(400, '缺少确认标记，请先预览再确认');
    backupNow(s, 'pre-restore');
    applyIncoming(s, incoming);
    return { ok: true, pre_restore_backup: 'pre-restore（自动保护）', after_check: check };
  });
  route('POST', '/api/data/import', async (s, q, b) => {
    const { incoming, generated_at } = parseBackupText(b.content);
    const check = dataCheck(incoming);
    if (b.preview) return { integrity: check.issues.length ? '有问题：' + check.issues.join('；') : 'json-ok', counts: backupCounts(incoming), generated_at };
    if (!b.confirm) err(400, '缺少确认标记，请先预览再确认');
    backupNow(s, 'pre-import');
    applyIncoming(s, incoming);
    return { ok: true, pre_import_backup: 'pre-import（自动保护）', after_check: check };
  });
  route('POST', '/api/data/check', async s => dataCheck(s));

  // ---------- 导出下载拦截（静态版） ----------
  document.addEventListener('click', async ev => {
    const a = ev.target && ev.target.closest && ev.target.closest('a[href="/api/data/export"]');
    if (!a) return;
    ev.preventDefault();
    const data = await window.__localApi('/data/export');
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `juju-export-${todayStr()}.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // ---------- 对外入口 ----------
  window.__localApi = async function (path, opts) {
    opts = opts || {};
    const method = opts.method || 'GET';
    if (!path.startsWith('/api/')) path = '/api' + path;  // 兼容 app.js 的相对路径写法
    const u = new URL(path, location.origin);
    let params = {};
    u.searchParams.forEach((v, k) => params[k] = v);
    let handler = null, groups = [];
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(u.pathname);
      if (m) { handler = r.fn; groups = m.slice(1); break; }
    }
    if (!handler) throw new Error('未知接口：' + method + ' ' + u.pathname);
    const s = await state();
    const result = await handler(s, params, opts.body || {}, ...groups);
    await save(s);
    return deepClone(result === undefined ? { ok: true } : result);
  };
  // 预热数据库
  state();
})();
