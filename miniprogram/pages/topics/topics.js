const { request, downloadFiles, getToken } = require('../../utils/request.js');
const { haptic, toast } = require('../../utils/ui.js');
const fmt = require('../../utils/format.js');

Page({
  data: {
    loading: true,
    error: '',
    me: null,
    topics: [],
    tasks: [],
    activeId: '',
    activeTopic: null,
    activeStats: { total: 0, done: 0, doing: 0, pending: 0, percent: 0 },
    doneTasks: [],
    undoneTasks: [],
    peers: [],
    drafts: {},
    updatingId: '',
    detailTask: null,
    detailImages: [],
    detailImageLoading: false,
    detailProgress: []
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  refresh() { this.setData({ loading: true, error: '' }); this.load(); },
  onShareAppMessage() {
    return { title: '同窗进阶 · 专题学习', path: '/pages/topics/topics', imageUrl: '/assets/share-cover.png' };
  },
  async load(keepActiveId, keepDetailId) {
    this.setData({ error: '' });
    try {
      const app = getApp();
      await app.ensureBootstrap();
      const me = app.globalData.user;
      const [topics, tasks] = await Promise.all([request('/api/topics'), request('/api/tasks')]);
      this.setData({ loading: false, me, topics, tasks });
      this.applyView(keepActiveId !== undefined ? keepActiveId : this.data.activeId, keepDetailId !== undefined ? keepDetailId : (this.data.detailTask && this.data.detailTask.id));
    } catch (error) {
      if (error.status !== 401) { this.setData({ loading: false, error: error.message }); }
    }
  },
  percentOf(task, userId) {
    const record = (task.progress || []).find(item => item.userId === userId);
    if (!record) return 0;
    return typeof record.percent === 'number' ? record.percent : record.status === 'DONE' ? 100 : 0;
  },
  tasksOf(topicId) {
    return this.data.tasks.filter(task => task.topicId === topicId);
  },
  topicProgress(topicId, userId) {
    const list = this.tasksOf(topicId);
    const done = list.filter(task => this.percentOf(task, userId) >= 100).length;
    const doing = list.filter(task => { const value = this.percentOf(task, userId); return value > 0 && value < 100; }).length;
    const total = list.length;
    const percent = total ? Math.round(list.reduce((sum, task) => sum + this.percentOf(task, userId), 0) / total) : 0;
    return { total, done, doing, pending: total - done - doing, percent };
  },
  applyView(keepActiveId, keepDetailId) {
    const { me } = this.data;
    const topics = this.data.topics.map(topic => {
      const stats = this.topicProgress(topic.id, me.id);
      return { ...topic, stats };
    });
    const activeTopic = keepActiveId ? topics.find(topic => topic.id === keepActiveId) || null : null;
    let activeStats = { total: 0, done: 0, doing: 0, pending: 0, percent: 0 };
    let doneTasks = [];
    let undoneTasks = [];
    let peers = [];
    let detailTask = null;
    if (activeTopic) {
      activeStats = activeTopic.stats;
      const list = this.tasksOf(activeTopic.id);
      const nowTs = Date.now();
      const decorate = task => {
        const value = this.percentOf(task, me.id);
        const overdue = Boolean(task.deadline && new Date(task.deadline).getTime() < nowTs && value < 100);
        return {
          ...task,
          pct: value,
          overdue,
          subjectName: (task.subject && task.subject.name) || '通用',
          deadlineText: task.deadline ? fmt.date(task.deadline) : '无截止',
          statusText: fmt.taskStatusName(fmt.progressStatus(value)),
          statusTone: value >= 100 ? 'success' : overdue ? 'danger' : 'warning',
          draft: this.data.drafts[task.id] !== undefined ? this.data.drafts[task.id] : value
        };
      };
      const decorated = list.map(decorate);
      doneTasks = decorated.filter(task => task.pct >= 100);
      undoneTasks = decorated.filter(task => task.pct < 100);
      const peerIds = [...new Set(list.flatMap(task => (task.students || []).map(student => student.id)))].filter(id => id !== me.id);
      peers = peerIds.map(id => {
        const student = list.flatMap(task => task.students || []).find(item => item.id === id);
        const stat = this.topicProgress(activeTopic.id, id);
        return { ...student, done: stat.done, total: stat.total, percent: stat.percent };
      }).filter(item => item && item.id);
      if (keepDetailId) detailTask = decorated.find(task => task.id === keepDetailId) || null;
    }
    this.setData({ topics, activeId: activeTopic ? activeTopic.id : '', activeTopic, activeStats, doneTasks, undoneTasks, peers, detailTask });
    if (detailTask) this.loadDetail(detailTask);
  },
  enterTopic(event) {
    const id = event.currentTarget.dataset.id;
    this.setData({ drafts: {}, detailTask: null });
    this.applyView(id, null);
  },
  backList() {
    this.setData({ activeId: '', activeTopic: null, detailTask: null, drafts: {} });
    this.applyView('', null);
  },
  onSliderChange(event) {
    const id = event.currentTarget.dataset.id;
    const value = Number(event.detail.value);
    this.setData({ drafts: { ...this.data.drafts, [id]: value } });
    const patch = list => list.map(task => task.id === id ? { ...task, draft: value } : task);
    this.setData({ doneTasks: patch(this.data.doneTasks), undoneTasks: patch(this.data.undoneTasks) });
  },
  async saveProgress(event) {
    const id = event.currentTarget.dataset.id;
    if (this.data.updatingId) return;
    const all = [...this.data.doneTasks, ...this.data.undoneTasks];
    const task = all.find(item => item.id === id);
    if (!task) return;
    const value = Number(this.data.drafts[id] !== undefined ? this.data.drafts[id] : task.pct);
    if (!Number.isInteger(value) || value < 0 || value > 100) { wx.showToast({ title: '完成比例需为 0-100 的整数', icon: 'none' }); return; }
    const previousDrafts = { ...this.data.drafts };
    haptic();
    this.setData({ updatingId: id, drafts: { ...this.data.drafts, [id]: value } });
    try {
      await request(`/api/tasks/${id}/progress`, { method: 'POST', data: { percent: value } });
      const nextDrafts = { ...this.data.drafts };
      delete nextDrafts[id];
      this.setData({ drafts: nextDrafts });
      toast(`进度已更新：${value}%`, 'success');
      this.load(this.data.activeId, this.data.detailTask && this.data.detailTask.id);
    } catch (error) { this.setData({ drafts: previousDrafts }); toast(error.message); }
    finally { this.setData({ updatingId: '' }); }
  },
  openDetail(event) {
    const id = event.currentTarget.dataset.id;
    const all = [...this.data.doneTasks, ...this.data.undoneTasks];
    const task = all.find(item => item.id === id);
    if (!task) return;
    const progress = (task.progress || []).map(record => {
      const student = (task.students || []).find(item => item.id === record.userId);
      return {
        ...record,
        displayName: student ? student.displayName : '同窗',
        tone: record.percent >= 100 ? 'success' : record.percent > 0 ? 'blue' : 'muted',
        updatedText: fmt.date(record.updatedAt, true),
        completedText: record.completedAt ? fmt.date(record.completedAt, true) : ''
      };
    });
    this.setData({ detailTask: task, detailProgress: progress, detailImages: [] });
    this.loadDetail(task);
  },
  async loadDetail(task) {
    const files = task.files || [];
    const progress = (task.progress || []).map(record => {
      const student = (task.students || []).find(item => item.id === record.userId);
      return {
        ...record,
        displayName: student ? student.displayName : '同窗',
        tone: record.percent >= 100 ? 'success' : record.percent > 0 ? 'blue' : 'muted',
        updatedText: fmt.date(record.updatedAt, true),
        completedText: record.completedAt ? fmt.date(record.completedAt, true) : ''
      };
    });
    this.setData({ detailProgress: progress });
    if (!files.length) { this.setData({ detailImages: [] }); return; }
    this.setData({ detailImageLoading: true });
    try {
      const loaded = await downloadFiles(files.map((_, index) => `/api/tasks/${task.id}/files/${index}`), 4);
      const images = loaded.filter(Boolean);
      if (this.data.detailTask && this.data.detailTask.id === task.id) this.setData({ detailImages: images });
    } finally { this.setData({ detailImageLoading: false }); }
  },
  previewImage(event) {
    wx.previewImage({ current: event.currentTarget.dataset.src, urls: this.data.detailImages });
  },
  closeDetail() { this.setData({ detailTask: null, detailImages: [], detailProgress: [] }); },
  noop() {}
});
