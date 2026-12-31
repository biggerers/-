const { request, getToken } = require('../../utils/request.js');
const cache = require('../../utils/cache.js');
const { haptic, toast } = require('../../utils/ui.js');
const { isTestAccount } = require('../../utils/access.js');
const fmt = require('../../utils/format.js');

const weeklyTaskTone = status => ({ DONE: 'success', DONE_BEFORE_WEEK: 'muted', SUBMITTED: 'blue', PENDING: 'warning' }[status] || 'soft');
const progressToneOf = percent => {
  const value = Number(percent) || 0;
  if (value >= 100) return 'done';
  if (value >= 70) return 'near';
  if (value >= 40) return 'mid';
  if (value > 0) return 'low';
  return 'zero';
};
const progressSort = (a, b) => (Number(a.percent) || 0) - (Number(b.percent) || 0) || new Date(a.deadline || 0) - new Date(b.deadline || 0);
const decorateTask = task => ({
  ...task,
  deadlineText: task.deadline ? fmt.date(task.deadline, true) : '无截止时间',
  remainingText: task.deadline ? fmt.remainingLabel(task.deadline) : '无截止时间',
  statusLabel: task.status === 'DONE_BEFORE_WEEK' ? '本周前已完成' : fmt.taskStatusName(task.status),
  tone: weeklyTaskTone(task.status),
  progressTone: progressToneOf(task.percent),
  completedText: task.completedAt ? fmt.date(task.completedAt, true) : '尚未完成'
});

Page({
  data: {
    loading: true,
    error: '',
    dashboard: null,
    user: null,
    group: null,
    greeting: '你好',
    dateLine: '',
    summary: null,
    goalRateText: '—',
    killNote: '',
    subjectCards: [],
    trendLegend: [],
    hasTrend: false,
    weekly: null,
    leaderboard: [],
    selectedLeader: null,
    selectedTask: null,
    draftPercent: 0,
    draftTone: 'zero',
    progressPresets: [0, 25, 50, 75, 100],
    savingTask: false,
    taskError: '',
    scoreSubject: null,
    scoreModalShow: false,
    togglingLike: false
  },
  onLoad() {
    const hour = new Date().getHours();
    this.setData({ greeting: hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好', dateLine: this.formatDateLine() });
  },
  formatDateLine() {
    const now = new Date();
    const shifted = new Date(now.getTime() + 8 * 3600000);
    const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    return `${shifted.getUTCMonth() + 1}月${shifted.getUTCDate()}日 ${weekdays[shifted.getUTCDay()]}`;
  },
  async onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    if (!this.data.dashboard) {
      const cached = cache.get('dashboard');
      if (cached && cached.data) {
        try { this.applyDashboard(cached.data); this.setData({ loading: false }); } catch (error) {}
      }
    }
    await this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  async load() {
    if (this.data.dashboard) this.setData({ error: '' });
    else this.setData({ loading: true, error: '' });
    try {
      const app = getApp();
      await app.ensureBootstrap();
      const dashboard = await request('/api/dashboard');
      cache.set('dashboard', dashboard);
      this.applyDashboard(dashboard);
      this.setData({ loading: false });
    } catch (error) {
      if (error.status !== 401) this.setData({ loading: false, error: error.message });
    }
  },
  onShareAppMessage() {
    const name = this.data.user ? this.data.user.displayName : '我';
    return { title: `${name} 的同窗成长周报`, path: '/pages/dashboard/dashboard', imageUrl: '/assets/share-cover.png' };
  },
  onShareTimeline() {
    return { title: '同窗进阶 · 让进步有迹可循', imageUrl: '/assets/share-cover.png' };
  },
  applyDashboard(dashboard) {
    const app = getApp();
    const summary = dashboard.summary || {};
    const subjects = (dashboard.subjects || []).map(subject => ({
      ...subject,
      initial: String(subject.name || '').slice(0, 1),
      rateText: subject.maintenance ? (subject.achieved ? '已保持' : '待保持') : fmt.percent(subject.displayRate),
      barWidth: Math.max(0, Math.min(100, Number(subject.displayRate) || 0))
    }));
    const trend = dashboard.gapTrend || {};
    const myId = dashboard.user && dashboard.user.id;
    this.gapTrendRaw = trend;
    const trendLegend = (trend.students || []).map(student => {
      const actual = (student.points || []).filter(point => point.percent != null);
      const last = actual[actual.length - 1];
      return {
        userId: student.userId,
        displayName: student.displayName,
        color: student.color || '#0b8f87',
        isSelf: student.userId === myId,
        lastText: last ? ` · 最新 ${fmt.percent(last.percent)}` : ''
      };
    });
    const hasTrend = Boolean((trend.days || []).length);
    const weekly = dashboard.weeklyCompletion || null;
    const leaderboard = ((weekly && weekly.leaderboard) || []).map(item => ({
      ...item,
      isSelf: dashboard.user && item.userId === dashboard.user.id,
      rateText: fmt.percent(item.completionRate),
      metricsText: `任务 ${item.totalCount || 0} · 完成 ${item.completedCount || 0}`,
      tasks: (item.tasks || []).map(decorateTask).sort(progressSort)
    }));
    const kill = dashboard.killLine || {};
    const goalRateText = summary.displayRate == null ? '—' : `${fmt.score(summary.displayRate)}%`;
    const killNote = kill.ahead == null ? '总目标达成' : kill.ahead ? '总目标达成 · 领先计划' : '总目标达成 · 正在被斩杀';
    const keepLeaderId = this.data.selectedLeader && this.data.selectedLeader.userId;
    const keepTaskId = this.data.selectedTask && this.data.selectedTask.id;
    const selectedLeader = keepLeaderId ? leaderboard.find(item => item.userId === keepLeaderId) || null : null;
    const selectedTask = selectedLeader && keepTaskId ? selectedLeader.tasks.find(task => task.id === keepTaskId) || null : null;
    const improved = summary.current == null ? null : Math.max(0, summary.current - summary.baseline);
    this.setData({
      dashboard, user: dashboard.user, group: dashboard.group, summary, goalRateText, killNote,
      improvementText: improved == null ? '—' : `+${fmt.score(improved)}`,
      subjectCards: subjects, trendLegend, hasTrend, weekly, leaderboard,
      selectedLeader, selectedTask,
      draftPercent: selectedTask ? selectedTask.percent : 0,
      draftTone: progressToneOf(selectedTask ? selectedTask.percent : 0),
      canUpdate: this.computeCanUpdate(selectedTask, dashboard),
      canLike: this.computeCanLike(selectedTask, dashboard),
      selectedTaskMeta: selectedTask ? { deadlineText: fmt.date(selectedTask.deadline, true) } : null,
      weeklyStartText: weekly ? weekly.weekStart : ''
    }, () => {
      if (hasTrend) this.drawGapTrend();
    });
  },
  drawGapTrend(retry = 0) {
    const trend = this.gapTrendRaw;
    if (!trend || !(trend.days || []).length) return;
    wx.createSelectorQuery().in(this).select('#gapTrendCanvas').fields({ node: true, size: true }).exec(res => {
      const item = res && res[0];
      if (!item || !item.node || !item.width || !item.height) {
        if (retry < 3) setTimeout(() => this.drawGapTrend(retry + 1), 100);
        return;
      }
      const canvas = item.node;
      const ctx = canvas.getContext('2d');
      let dpr = 1;
      try {
        const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
        dpr = info.pixelRatio || 1;
      } catch (error) { dpr = 1; }
      canvas.width = Math.round(item.width * dpr);
      canvas.height = Math.round(item.height * dpr);
      ctx.scale(dpr, dpr);
      this.paintGapTrend(ctx, item.width, item.height, trend);
    });
  },
  paintGapTrend(ctx, width, height, trend) {
    const days = trend.days || [];
    const reference = trend.reference || [];
    const students = trend.students || [];
    const myId = this.data.user && this.data.user.id;
    const n = days.length;
    if (!n) return;
    const left = 34; const right = 12; const top = 24; const bottom = height - 26;
    const plotW = width - left - right; const plotH = bottom - top;
    const xAt = index => left + (n <= 1 ? 0 : (index / (n - 1)) * plotW);
    const yAt = value => top + plotH * (1 - Math.max(0, Math.min(100, Number(value) || 0)) / 100);
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.font = '9px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    [0, 25, 50, 75, 100].forEach(value => {
      const y = yAt(value);
      ctx.strokeStyle = '#e7edf0';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(width - right, y); ctx.stroke();
      ctx.fillStyle = '#84939f';
      ctx.fillText(`${value}%`, left - 6, y);
    });
    const weekDays = [];
    days.forEach((day, index) => { if (day.week) weekDays.push({ index, week: day.week }); });
    weekDays.forEach(item => {
      const x = xAt(item.index);
      ctx.strokeStyle = '#e3ebef';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
      ctx.setLineDash([]);
      const isExam = Boolean(item.week.isExamWeek);
      ctx.fillStyle = isExam ? '#087d74' : '#8595a1';
      ctx.font = isExam ? 'bold 9px sans-serif' : '9px sans-serif';
      ctx.textBaseline = 'top';
      ctx.textAlign = item.index === 0 ? 'left' : item.index >= n - 3 ? 'right' : 'center';
      ctx.fillText(isExam ? '期末' : item.week.label, x, bottom + 6);
    });
    const todayIndex = days.findIndex(day => day.date === trend.today);
    if (todayIndex >= 0) {
      const x = xAt(todayIndex);
      ctx.strokeStyle = '#e6a23c';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#c98a26';
      ctx.font = '9px sans-serif';
      ctx.textBaseline = 'top';
      ctx.textAlign = x < left + 20 ? 'left' : x > width - right - 20 ? 'right' : 'center';
      ctx.fillText('今天', x, 2);
    }
    ctx.strokeStyle = '#84939f';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    let started = false;
    reference.forEach((point, index) => {
      if (point.percent == null) return;
      const x = xAt(index); const y = yAt(point.percent);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    weekDays.forEach(item => {
      const point = reference[item.index];
      if (!point || point.percent == null) return;
      const x = xAt(item.index); const y = yAt(point.percent);
      ctx.beginPath();
      ctx.arc(x, y, item.week.isExamWeek ? 4 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = '#84939f';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
    const ordered = students.slice().sort((a, b) => Number(a.userId === myId) - Number(b.userId === myId));
    ordered.forEach(student => {
      const color = student.color || '#0b8f87';
      const isSelf = student.userId === myId;
      const points = (student.points || []).map((point, index) => ({ point, index })).filter(item => item.point.percent != null);
      if (!points.length) return;
      ctx.globalAlpha = isSelf ? 1 : 0.72;
      ctx.strokeStyle = color;
      ctx.lineWidth = isSelf ? 2.4 : 1.6;
      ctx.setLineDash([]);
      ctx.beginPath();
      points.forEach((item, i) => {
        const x = xAt(item.index); const y = yAt(item.point.percent);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      points.forEach((item, i) => {
        const percent = item.point.percent;
        if (i > 0 && points[i - 1].point.percent === percent) return;
        const x = xAt(item.index); const y = yAt(percent);
        ctx.beginPath();
        ctx.arc(x, y, isSelf ? 2.4 : 1.9, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      });
      points.forEach(item => {
        if (!item.point.week) return;
        const x = xAt(item.index); const y = yAt(item.point.percent);
        ctx.beginPath();
        ctx.arc(x, y, isSelf ? 3.8 : 3, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      });
      const last = points[points.length - 1];
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(xAt(last.index), yAt(last.point.percent), isSelf ? 4.4 : 3.4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.globalAlpha = 1;
    });
    ctx.globalAlpha = 1;
  },
  computeCanUpdate(task, dashboard) {
    if (!task || !dashboard || !dashboard.user) return false;
    if (task.isPersonal) return task.ownerId === dashboard.user.id;
    return !task.recipientIds || !task.recipientIds.length || task.recipientIds.includes(dashboard.user.id);
  },
  computeCanLike(task, dashboard) {
    const user = dashboard && dashboard.user;
    if (!task || !user) return false;
    if (isTestAccount(user)) return false;
    return task.ownerId !== user.id;
  },
  refresh() { if (!this.data.dashboard) this.setData({ loading: true }); this.load(); },
  openScore(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ scoreSubject: this.data.subjectCards[index], scoreModalShow: true });
  },
  closeScore() { this.setData({ scoreModalShow: false }); },
  async onScoreSuccess() {
    this.setData({ scoreModalShow: false });
    wx.showToast({ title: '成绩已更新并生效', icon: 'success' });
    await this.load();
  },
  openLeader(event) {
    const userId = event.currentTarget.dataset.id;
    const leader = this.data.leaderboard.find(item => item.userId === userId);
    if (leader) this.setData({ selectedLeader: leader, selectedTask: null, taskError: '' });
  },
  closeLeader() { this.setData({ selectedLeader: null, selectedTask: null, taskError: '' }); },
  openTask(event) {
    const id = event.currentTarget.dataset.id;
    const { selectedLeader, dashboard } = this.data;
    const task = selectedLeader ? selectedLeader.tasks.find(item => item.id === id) : null;
    if (task) this.setData({
      selectedTask: task,
      draftPercent: task.percent,
      draftTone: progressToneOf(task.percent),
      taskError: '',
      canUpdate: this.computeCanUpdate(task, dashboard),
      canLike: this.computeCanLike(task, dashboard)
    });
  },
  closeTask() { this.setData({ selectedTask: null, taskError: '' }); },
  noop() {},
  onDraftChange(event) {
    const value = Number(event.detail.value);
    this.setData({ draftPercent: value, draftTone: progressToneOf(value) });
  },
  setDraftPercent(event) {
    const value = Number(event.currentTarget.dataset.value);
    if (!Number.isInteger(value) || value < 0 || value > 100) return;
    haptic();
    this.setData({ draftPercent: value, draftTone: progressToneOf(value) });
  },
  setDraft(event) {
    const value = Number(event.currentTarget.dataset.percent);
    this.setData({ draftPercent: value, draftTone: progressToneOf(value) });
  },
  patchLeaderTask(taskId, patch, extraLeaderPatch = {}) {
    const leader = this.data.selectedLeader;
    if (!leader) return {};
    const tasks = (leader.tasks || []).map(item => item.id === taskId ? {
      ...item, ...patch,
      ...(patch.percent != null ? { progressTone: progressToneOf(patch.percent) } : {})
    } : item);
    const nextLeader = { ...leader, ...extraLeaderPatch, tasks };
    return {
      selectedLeader: nextLeader,
      leaderboard: (this.data.leaderboard || []).map(item => item.userId === leader.userId ? { ...item, ...extraLeaderPatch, tasks } : item)
    };
  },
  async saveTaskProgress() {
    const { selectedTask, draftPercent, savingTask } = this.data;
    if (!selectedTask || savingTask) return;
    if (!Number.isInteger(draftPercent) || draftPercent < 0 || draftPercent > 100) { this.setData({ taskError: '完成比例需为 0-100 的整数' }); return; }
    const previousTask = selectedTask;
    const previousLeader = this.data.selectedLeader;
    const previousBoard = this.data.leaderboard;
    const nextTask = { ...selectedTask, percent: draftPercent, progressTone: progressToneOf(draftPercent) };
    haptic();
    this.setData({ savingTask: true, taskError: '', selectedTask: nextTask, draftTone: progressToneOf(draftPercent), ...this.patchLeaderTask(selectedTask.id, { percent: draftPercent }) });
    try {
      await request(`/api/tasks/${selectedTask.id}/progress`, { method: 'POST', data: { percent: draftPercent } });
      toast('进度已更新', 'success');
      this.load();
    } catch (error) {
      this.setData({ taskError: error.message, selectedTask: previousTask, selectedLeader: previousLeader, leaderboard: previousBoard, draftTone: progressToneOf(previousTask.percent) });
    } finally {
      this.setData({ savingTask: false });
    }
  },
  async toggleLike() {
    const { selectedTask, selectedLeader, togglingLike } = this.data;
    if (!selectedTask || togglingLike) return;
    const previousTask = selectedTask;
    const previousLeader = selectedLeader;
    const previousBoard = this.data.leaderboard;
    const nextCount = Number(selectedTask.likeCount || 0) + 1;
    const nextTask = { ...selectedTask, likeCount: nextCount, likedByMe: true };
    const nextLeaderLike = selectedLeader ? Number(selectedLeader.likedCount || 0) + 1 : 0;
    haptic();
    this.setData({
      togglingLike: true, taskError: '', selectedTask: nextTask,
      ...this.patchLeaderTask(selectedTask.id, { likeCount: nextCount, likedByMe: true }, { likedCount: nextLeaderLike })
    });
    try {
      const result = await request(`/api/tasks/${selectedTask.id}/like`, { method: 'POST' });
      const finalTask = { ...nextTask, likeCount: result && result.likeCount != null ? result.likeCount : nextCount };
      const finalLeaderLike = selectedLeader ? nextLeaderLike + ((result && result.likeCount != null ? result.likeCount : nextCount) - nextCount) : 0;
      this.setData({ selectedTask: finalTask, ...this.patchLeaderTask(selectedTask.id, { likeCount: finalTask.likeCount }, { likedCount: finalLeaderLike }) });
      toast('已送出鼓励');
      this.load();
    } catch (error) {
      this.setData({ taskError: error.message, selectedTask: previousTask, selectedLeader: previousLeader, leaderboard: previousBoard });
    } finally {
      this.setData({ togglingLike: false });
    }
  },
  async toggleDislike() {
    const { selectedTask, selectedLeader, togglingLike } = this.data;
    if (!selectedTask || togglingLike) return;
    const previousTask = selectedTask;
    const previousLeader = selectedLeader;
    const previousBoard = this.data.leaderboard;
    const nextCount = Number(selectedTask.dislikeCount || 0) + 1;
    const nextTask = { ...selectedTask, dislikeCount: nextCount, dislikedByMe: true };
    const nextLeaderDislike = selectedLeader ? Number(selectedLeader.dislikedCount || 0) + 1 : 0;
    haptic();
    this.setData({
      togglingLike: true, taskError: '', selectedTask: nextTask,
      ...this.patchLeaderTask(selectedTask.id, { dislikeCount: nextCount, dislikedByMe: true }, { dislikedCount: nextLeaderDislike })
    });
    try {
      const result = await request(`/api/tasks/${selectedTask.id}/dislike`, { method: 'POST' });
      const finalCount = result && result.dislikeCount != null ? result.dislikeCount : nextCount;
      const finalTask = { ...nextTask, dislikeCount: finalCount };
      const finalLeaderDislike = selectedLeader ? nextLeaderDislike + (finalCount - nextCount) : 0;
      this.setData({ selectedTask: finalTask, ...this.patchLeaderTask(selectedTask.id, { dislikeCount: finalCount }, { dislikedCount: finalLeaderDislike }) });
      toast('已点踩');
      this.load();
    } catch (error) {
      this.setData({ taskError: error.message, selectedTask: previousTask, selectedLeader: previousLeader, leaderboard: previousBoard });
    } finally {
      this.setData({ togglingLike: false });
    }
  },
  goScores() { wx.navigateTo({ url: '/pages/scores/scores' }); },
  goActivities() { wx.switchTab({ url: '/pages/activities/activities' }); },
  goQuestions() { wx.switchTab({ url: '/pages/questions/questions' }); },
  goTasks() { wx.switchTab({ url: '/pages/tasks/tasks' }); },
  goSports() { wx.navigateTo({ url: '/pages/sports/sports' }); }
});
