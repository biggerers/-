const { request, getToken } = require('../../utils/request.js');
const fmt = require('../../utils/format.js');

const weeklyTaskTone = status => ({ DONE: 'success', DONE_BEFORE_WEEK: 'muted', SUBMITTED: 'blue', PENDING: 'warning' }[status] || 'soft');
const decorateTask = task => ({
  ...task,
  deadlineText: task.deadline ? fmt.date(task.deadline, true) : '无截止时间',
  statusLabel: task.status === 'DONE_BEFORE_WEEK' ? '本周前已完成' : fmt.taskStatusName(task.status),
  tone: weeklyTaskTone(task.status),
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
    trendRows: [],
    weekly: null,
    leaderboard: [],
    selectedLeader: null,
    selectedTask: null,
    draftPercent: 0,
    savingTask: false,
    taskError: '',
    scoreSubject: null,
    scoreModalShow: false,
    changelog: null,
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
    await this.load();
  },
  async load() {
    this.setData({ error: '' });
    try {
      const app = getApp();
      await app.ensureBootstrap(true);
      const dashboard = await request('/api/dashboard');
      this.applyDashboard(dashboard);
      this.setData({ loading: false });
      if (!this.changelogChecked) {
        this.changelogChecked = true;
        request('/api/changelog').then(data => {
          if (data.unreadCount > 0) this.setData({ changelog: { ...data, countText: data.unreadCount } });
        }).catch(() => {});
      }
    } catch (error) {
      if (error.status !== 401) this.setData({ loading: false, error: error.message });
    }
  },
  applyDashboard(dashboard) {
    const app = getApp();
    const summary = dashboard.summary || {};
    const subjects = (dashboard.subjects || []).map(subject => ({
      ...subject,
      initial: String(subject.name || '').slice(0, 1),
      rateText: subject.maintenance ? (subject.achieved ? '已保持' : '待保持') : fmt.percent(subject.displayRate),
      barWidth: Math.max(0, Math.min(100, Number(subject.displayRate) || 0)),
      weakText: subject.weakSubItem ? `建议关注 ${subject.weakSubItem}` : ''
    }));
    const trend = dashboard.gapTrend || {};
    const myTrend = (trend.students || []).find(student => student.userId === (dashboard.user && dashboard.user.id));
    const trendRows = (trend.weeks || []).map(week => {
      const point = myTrend && (myTrend.points || []).find(item => item.week && item.week.week === week.week);
      const myPercent = point ? point.percent : null;
      return {
        week: week.week,
        label: week.label,
        reference: week.percent,
        mine: myPercent,
        mineText: myPercent == null ? '—' : fmt.percent(myPercent),
        referenceWidth: Math.max(0, Math.min(100, Number(week.percent) || 0)),
        mineWidth: myPercent == null ? 0 : Math.max(0, Math.min(100, Number(myPercent) || 0)),
        isExamWeek: week.isExamWeek
      };
    });
    const weekly = dashboard.weeklyCompletion || null;
    const leaderboard = ((weekly && weekly.leaderboard) || []).map(item => ({
      ...item,
      isSelf: dashboard.user && item.userId === dashboard.user.id,
      rateText: fmt.percent(item.completionRate),
      metricsText: `专题 ${item.topicCount || 0} · 个人 ${item.personalCount || 0} · 完成 ${item.completedCount}`,
      tasks: (item.tasks || []).map(decorateTask)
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
      generatedText: fmt.date(dashboard.generatedAt, true),
      subjectCards: subjects, trendRows, weekly, leaderboard,
      selectedLeader, selectedTask,
      draftPercent: selectedTask ? selectedTask.percent : 0,
      canUpdate: this.computeCanUpdate(selectedTask, dashboard),
      canLike: this.computeCanLike(selectedTask, selectedLeader, dashboard),
      selectedTaskMeta: selectedTask ? { deadlineText: fmt.date(selectedTask.deadline, true) } : null,
      weeklyStartText: weekly ? weekly.weekStart : ''
    });
  },
  computeCanUpdate(task, dashboard) {
    if (!task || !dashboard || !dashboard.user) return false;
    if (task.isPersonal) return task.ownerId === dashboard.user.id;
    return !task.recipientIds || !task.recipientIds.length || task.recipientIds.includes(dashboard.user.id);
  },
  computeCanLike(task, leader, dashboard) {
    return Boolean(task && leader && dashboard && dashboard.user && leader.userId !== dashboard.user.id && (task.status === 'DONE' || task.status === 'DONE_BEFORE_WEEK'));
  },
  refresh() { this.setData({ loading: true }); this.load(); },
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
      taskError: '',
      canUpdate: this.computeCanUpdate(task, dashboard),
      canLike: this.computeCanLike(task, selectedLeader, dashboard)
    });
  },
  closeTask() { this.setData({ selectedTask: null, taskError: '' }); },
  noop() {},
  onDraftChange(event) { this.setData({ draftPercent: Number(event.detail.value) }); },
  setDraft(event) { this.setData({ draftPercent: Number(event.currentTarget.dataset.percent) }); },
  async saveTaskProgress() {
    const { selectedTask, draftPercent, savingTask } = this.data;
    if (!selectedTask || savingTask) return;
    if (!Number.isInteger(draftPercent) || draftPercent < 0 || draftPercent > 100) { this.setData({ taskError: '完成比例需为 0-100 的整数' }); return; }
    this.setData({ savingTask: true, taskError: '' });
    try {
      await request(`/api/tasks/${selectedTask.id}/progress`, { method: 'POST', data: { percent: draftPercent } });
      wx.showToast({ title: '进度已更新', icon: 'success' });
      await this.load();
    } catch (error) {
      this.setData({ taskError: error.message });
    } finally {
      this.setData({ savingTask: false });
    }
  },
  async toggleLike() {
    const { selectedTask, selectedLeader, togglingLike } = this.data;
    if (!selectedTask || !selectedLeader || togglingLike) return;
    this.setData({ togglingLike: true, taskError: '' });
    try {
      const result = await request(`/api/tasks/${selectedTask.id}/completion-like`, { method: 'POST', data: { targetUserId: selectedLeader.userId } });
      wx.showToast({ title: result.likedByMe ? '已点赞' : '已取消点赞', icon: 'none' });
      await this.load();
    } catch (error) {
      this.setData({ taskError: error.message });
    } finally {
      this.setData({ togglingLike: false });
    }
  },
  dismissChangelog() {
    const changelog = this.data.changelog;
    this.setData({ changelog: null });
    if (changelog) request('/api/changelog/seen', { method: 'POST' }).catch(() => {});
  },
  goScores() { wx.switchTab({ url: '/pages/scores/scores' }); },
  goTasks() { wx.switchTab({ url: '/pages/tasks/tasks' }); },
  goSports() { wx.switchTab({ url: '/pages/sports/sports' }); },
  goMe() { wx.switchTab({ url: '/pages/me/me' }); },
  goReading() { wx.navigateTo({ url: '/pages/reading/reading' }); },
  goProjects() { wx.navigateTo({ url: '/pages/projects/projects' }); },
  goTopics() { wx.navigateTo({ url: '/pages/topics/topics' }); }
});
