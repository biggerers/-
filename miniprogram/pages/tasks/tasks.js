const { request, uploadFile, downloadFiles, getToken } = require('../../utils/request.js');
const cache = require('../../utils/cache.js');
const { haptic, toast } = require('../../utils/ui.js');
const fmt = require('../../utils/format.js');

const thisSaturday = () => {
  const shifted = new Date(Date.now() + 8 * 3600000);
  const day = shifted.getUTCDay();
  const diff = (6 - day + 7) % 7;
  return new Date(shifted.getTime() + diff * 86400000).toISOString().slice(0, 10);
};

const previewTextOf = tasks => {
  const list = tasks || [];
  const titles = list.slice(0, 2).map(task => String(task.note || task.subjectName || '任务').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!titles.length) return '暂无任务';
  return `${titles.join(' · ')}${list.length > 2 ? ' 等' : ''}`;
};

const progressToneOf = percent => {
  const value = Number(percent) || 0;
  if (value >= 100) return 'done';
  if (value >= 70) return 'near';
  if (value >= 40) return 'mid';
  if (value > 0) return 'low';
  return 'zero';
};

const progressSort = (a, b) => (Number(a.pct) || 0) - (Number(b.pct) || 0) || new Date(a.deadline || 0) - new Date(b.deadline || 0);

const weekPreviewTextOf = (groups, meId) => {
  const list = groups || [];
  const partnerGroups = list.filter(group => group.key !== 'shared');
  const sharedGroup = list.find(group => group.key === 'shared');
  const parts = partnerGroups.map(group => {
    const isSelf = group.owner && group.owner.id === meId;
    const name = isSelf ? '我' : (group.owner && group.owner.displayName) || '同窗';
    return `${name} ${group.done}/${group.count}`;
  });
  if (sharedGroup) parts.push(`公共 ${sharedGroup.done}/${sharedGroup.count}`);
  if (!parts.length) return '暂无任务';
  return partnerGroups.length ? `${partnerGroups.length} 位伙伴 · ${parts.join(' · ')}` : parts.join(' · ');
};

Page({
  data: {
    loading: true,
    error: '',
    me: null,
    subjects: [],
    subjectOptions: [],
    subjectIndex: 0,
    topics: [],
    activeCount: 0,
    expiredCount: 0,
    activeGroups: [],
    expiredGroups: [],
    ownerExpanded: {},
    expandedWeeks: {},
    collapsedExpiredUsers: {},
    detailTask: null,
    detailVisible: false,
    images: [],
    imageLoading: false,
    draftPercent: 0,
    draftTone: 'zero',
    progressPresets: [0, 25, 50, 75, 100],
    savingProgress: false,
    taskError: '',
    likeBusy: false,
    showForm: false,
    editingTaskId: '',
    editFiles: [],
    editExistingCount: 0,
    formNote: '',
    formDeadline: '',
    publishImages: [],
    publishing: false,
    formError: ''
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    if (!this._loaded) {
      const cached = cache.get('tasks');
      if (cached && cached.data) {
        const { me, tasks, topics } = cached.data;
        const subjectOptions = [{ id: '', name: '通用任务' }, ...(this.data.subjects || []).map(item => ({ id: item.id, name: item.name }))];
        this._tasks = tasks;
        this._topics = topics;
        this.setData({ me, topics, subjectOptions, loading: false });
        try { this.applyData(tasks, topics, null); } catch (error) {}
      }
    }
    this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  retryLoad() { this.setData({ loading: true }); this.load(); },
  onShareAppMessage() {
    return { title: '同窗进阶 · 本周任务一起完成', path: '/pages/tasks/tasks', imageUrl: '/assets/share-cover.png' };
  },
  async load(keepDetailId) {
    this.setData({ error: '' });
    try {
      const app = getApp();
      await app.ensureBootstrap();
      const me = app.globalData.user;
      const [tasks, topics] = await Promise.all([request('/api/tasks'), request('/api/topics')]);
      const subjectOptions = [{ id: '', name: '通用任务' }, ...(app.globalData.subjects || []).map(item => ({ id: item.id, name: item.name }))];
      const deadlineDefault = this.data.showForm ? this.data.formDeadline : (this.data.formDeadline || thisSaturday());
      this._loaded = true;
      this._tasks = tasks;
      this._topics = topics;
      cache.set('tasks', { me, tasks, topics });
      this.setData({
        loading: false, me, subjects: app.globalData.subjects || [], subjectOptions,
        topics, formDeadline: deadlineDefault
      });
      this.applyData(tasks, topics, keepDetailId || (this.data.detailTask && this.data.detailTask.id));
    } catch (error) {
      if (error.status !== 401) { this.setData({ loading: false, error: error.message }); }
    }
  },
  applyData(tasks, topics, keepDetailId) {
    const { me } = this.data;
    const ownerExpanded = this.data.ownerExpanded || {};
    const expandedWeeks = this.data.expandedWeeks || {};
    const collapsedExpiredUsers = this.data.collapsedExpiredUsers || {};
    const isTestViewer = String((me && me.account) || '').trim().toLowerCase() === 'test';
    const nowTs = Date.now();
    const weekStartTs = fmt.shanghaiWeekStartTime(nowTs);
    const topicNameOf = task => task.topicId ? ((topics || []).find(item => item.id === task.topicId)?.name || '专题') : null;
    const percentOf = (task, userId) => {
      const record = (task.progress || []).find(item => item.userId === userId);
      if (!record) return 0;
      if (typeof record.percent === 'number') return record.percent;
      return record.status === 'DONE' ? 100 : 0;
    };
    const ownerPercentOf = task => percentOf(task, task.kind === 'PERSONAL' ? task.ownerId : me.id);
    const byDeadline = (a, b) => new Date(a.deadline || 0) - new Date(b.deadline || 0);
    const all = (tasks || []).slice().sort(byDeadline);
    const isActive = task => !task.deadline || new Date(task.deadline).getTime() >= weekStartTs;
    const decorate = task => {
      const pct = ownerPercentOf(task);
      const myPct = percentOf(task, me.id);
      const overdue = Boolean(task.deadline && new Date(task.deadline).getTime() < nowTs && pct < 100);
      const isCurrent = !task.deadline || new Date(task.deadline).getTime() >= weekStartTs;
      const topicName = topicNameOf(task);
      const doneRecords = (task.progress || []).filter(item => item.completedAt).sort((a, b) => new Date(a.completedAt) - new Date(b.completedAt));
      const rankMap = {};
      doneRecords.forEach((item, index) => { rankMap[item.userId] = index + 1; });
      const isOwn = task.ownerId === me.id;
      const canLike = !isOwn && !isTestViewer;
      return {
        ...task,
        pct, myPct, overdue,
        progressTone: progressToneOf(pct),
        subjectName: (task.subject && task.subject.name) || '通用',
        deadlineText: task.deadline ? (isCurrent ? fmt.remainingLabel(task.deadline) : fmt.date(task.deadline)) : '无截止',
        deadlineFullText: task.deadline ? fmt.date(task.deadline, true) : '无截止时间',
        remainingText: task.deadline ? fmt.remainingLabel(task.deadline) : '',
        typeBadge: task.kind === 'PERSONAL' ? '个' : (task.topicId ? '专' : '共'),
        typeTone: task.kind === 'PERSONAL' ? 'blue' : (task.topicId ? 'warning' : 'soft'),
        typeSub: task.topicId ? `专题 · ${topicName}` : (task.kind === 'PERSONAL' ? '个人任务' : ''),
        statusText: fmt.taskStatusName(fmt.progressStatus(myPct)),
        statusTone: myPct >= 100 ? 'success' : myPct > 0 ? 'blue' : 'muted',
        canUpdate: task.kind !== 'PERSONAL' || task.ownerId === me.id,
        canDelete: task.kind === 'PERSONAL' && task.ownerId === me.id,
        canLike,
        isOwnTask: isOwn,
        reactionHint: isTestViewer ? '测试账号只读，不能赞踩' : '',
        canViewReactions: Boolean(task.canViewReactions),
        likeBreakdown: Array.isArray(task.likeBreakdown) ? task.likeBreakdown : [],
        dislikeBreakdown: Array.isArray(task.dislikeBreakdown) ? task.dislikeBreakdown : [],
        hasFiles: Boolean(task.files && task.files.length),
        peers: (task.students || []).filter(student => student.id !== me.id).map(peer => {
          const peerPct = percentOf(task, peer.id);
          const record = (task.progress || []).find(item => item.userId === peer.id);
          return { ...peer, pct: peerPct, rank: rankMap[peer.id] || 0, completedText: record && record.completedAt ? fmt.date(record.completedAt, true) : '' };
        })
      };
    };
    const activeTasks = all.filter(isActive).map(decorate).sort(progressSort);
    const expiredTasks = all.filter(task => !isActive(task)).map(decorate).sort(progressSort);
    const activeGroups = [];
    const shared = activeTasks.filter(task => task.kind !== 'PERSONAL');
    if (shared.length) activeGroups.push({ key: 'shared', title: '公共与专题任务', owner: null, count: shared.length, tasks: shared, collapsible: false, collapsed: false, previewText: '' });
    const ownerMap = {};
    activeTasks.filter(task => task.kind === 'PERSONAL').forEach(task => {
      const key = task.ownerId || 'unknown';
      if (!ownerMap[key]) ownerMap[key] = { key, owner: task.owner || null, title: `${(task.owner && task.owner.displayName) || '同窗'}${key === me.id ? '（我）' : ''}`, tasks: [] };
      ownerMap[key].tasks.push(task);
    });
    const owners = Object.values(ownerMap).sort((a, b) => a.key === me.id ? -1 : b.key === me.id ? 1 : a.title.localeCompare(b.title, 'zh-Hans-CN'));
    owners.forEach(group => {
      const isSelf = group.key === me.id;
      const collapsible = true;
      const expanded = isSelf ? ownerExpanded[group.key] !== false : Boolean(ownerExpanded[group.key]);
      group.count = group.tasks.length;
      group.collapsible = collapsible;
      group.collapsed = !expanded;
      group.previewText = previewTextOf(group.tasks);
      activeGroups.push(group);
    });
    const weekMap = {};
    expiredTasks.forEach(task => {
      const start = fmt.shanghaiWeekStart(task.deadline);
      if (!weekMap[start]) weekMap[start] = [];
      weekMap[start].push(task);
    });
    const expiredGroups = Object.keys(weekMap).sort((a, b) => b.localeCompare(a)).map(weekStart => {
      const list = weekMap[weekStart].slice().sort(progressSort);
      const total = list.length;
      const done = list.filter(task => task.pct >= 100).length;
      const expiredUserGroups = [];
      const shared = list.filter(task => task.kind !== 'PERSONAL');
      if (shared.length) expiredUserGroups.push({ key: 'shared', owner: null, title: '公共与专题任务', tasks: shared });
      const ownerMap = {};
      list.filter(task => task.kind === 'PERSONAL').forEach(task => {
        const key = task.ownerId || 'unknown';
        if (!ownerMap[key]) ownerMap[key] = { key, owner: task.owner || null, title: `${(task.owner && task.owner.displayName) || '同窗'}${key === me.id ? '（我）' : ''}`, tasks: [] };
        ownerMap[key].tasks.push(task);
      });
      const owners = Object.values(ownerMap).sort((a, b) => a.key === me.id ? -1 : b.key === me.id ? 1 : a.title.localeCompare(b.title, 'zh-Hans-CN'));
      expiredUserGroups.push(...owners);
      expiredUserGroups.forEach(group => {
        const groupDone = group.tasks.filter(task => task.pct >= 100).length;
        const stateKey = `${weekStart}|${group.key}`;
        group.count = group.tasks.length;
        group.done = groupDone;
        group.collapsible = true;
        group.collapsed = Boolean(collapsedExpiredUsers[stateKey]);
        group.previewText = previewTextOf(group.tasks);
      });
      return {
        weekStart,
        weekLabel: fmt.weekRangeLabel(weekStart),
        total, done,
        rate: total ? Math.round(done / total * 100) : 0,
        rateTone: total && done === total ? 'success' : done > 0 ? 'blue' : 'muted',
        collapsible: true,
        collapsed: !expandedWeeks[weekStart],
        previewText: weekPreviewTextOf(expiredUserGroups, me.id),
        userGroups: expiredUserGroups,
        tasks: list
      };
    });
    const detailTask = keepDetailId ? [...activeTasks, ...expiredTasks].find(task => task.id === keepDetailId) || null : null;
    this.setData({
      activeCount: activeTasks.length, expiredCount: expiredTasks.length,
      activeGroups, expiredGroups,
      detailTask, detailVisible: Boolean(detailTask),
      draftPercent: detailTask ? detailTask.myPct : 0,
      draftTone: progressToneOf(detailTask ? detailTask.myPct : 0)
    });
  },
  applyCachedExpansion() {
    this.applyData(this._tasks || [], this._topics || [], this.data.detailTask && this.data.detailTask.id);
  },
  toggleOwnerGroup(event) {
    const key = event.currentTarget.dataset.key;
    if (!key) return;
    const group = this.data.activeGroups.find(item => item.key === key && item.collapsible);
    if (!group) return;
    haptic();
    this.setData({ ownerExpanded: { ...(this.data.ownerExpanded || {}), [key]: Boolean(group.collapsed) } }, () => this.applyCachedExpansion());
  },
  toggleExpiredWeek(event) {
    const weekStart = event.currentTarget.dataset.week;
    if (!weekStart) return;
    haptic();
    this.setData({ expandedWeeks: { ...(this.data.expandedWeeks || {}), [weekStart]: !(this.data.expandedWeeks || {})[weekStart] } }, () => this.applyCachedExpansion());
  },
  toggleExpiredUser(event) {
    const { week, key } = event.currentTarget.dataset;
    if (!week || !key) return;
    const stateKey = `${week}|${key}`;
    haptic();
    this.setData({ collapsedExpiredUsers: { ...(this.data.collapsedExpiredUsers || {}), [stateKey]: !(this.data.collapsedExpiredUsers || {})[stateKey] } }, () => this.applyCachedExpansion());
  },
  showReactionHint(event) {
    const reason = event.currentTarget.dataset.reason || '自己的任务不能点赞或点踩';
    toast(reason);
  },
  noop() {},
  openTask(event) {
    const id = event.currentTarget.dataset.id;
    const all = [...this.data.activeGroups.flatMap(g => g.tasks), ...this.data.expiredGroups.flatMap(g => g.tasks)];
    const task = all.find(item => item.id === id);
    if (!task) return;
    this.setData({ detailTask: task, detailVisible: true, draftPercent: task.myPct, draftTone: progressToneOf(task.myPct), taskError: '', images: [] });
    this.loadTaskImages(task);
  },
  async loadTaskImages(task) {
    if (!task.files || !task.files.length) return;
    this.setData({ imageLoading: true });
    try {
      const paths = task.files.map((_, index) => `/api/tasks/${task.id}/files/${index}`);
      const loaded = await downloadFiles(paths, 4);
      const images = loaded.filter(Boolean);
      if (this.data.detailTask && this.data.detailTask.id === task.id) this.setData({ images });
    } finally {
      this.setData({ imageLoading: false });
    }
  },
  findTask(id) {
    const all = [...this.data.activeGroups.flatMap(g => g.tasks), ...this.data.expiredGroups.flatMap(g => g.tasks)];
    const task = all.find(item => item.id === id) || (this.data.detailTask && this.data.detailTask.id === id ? this.data.detailTask : null);
    return task || null;
  },
  patchTask(id, patch) {
    const patchTasks = tasks => (tasks || []).map(task => task.id === id ? {
      ...task, ...patch,
      ...(patch.pct != null ? { progressTone: progressToneOf(patch.pct) } : {})
    } : task);
    const map = list => list.map(group => {
      const next = { ...group, tasks: patchTasks(group.tasks) };
      if (group.userGroups) next.userGroups = group.userGroups.map(sub => ({ ...sub, tasks: patchTasks(sub.tasks) }));
      return next;
    });
    const updates = { activeGroups: map(this.data.activeGroups), expiredGroups: map(this.data.expiredGroups) };
    if (this.data.detailTask && this.data.detailTask.id === id) updates.detailTask = { ...this.data.detailTask, ...patch };
    this.setData(updates);
  },
  previewImage(event) {
    const current = event.currentTarget.dataset.src;
    wx.previewImage({ current, urls: this.data.images });
  },
  closeTask() { this.setData({ detailVisible: false, detailTask: null, taskError: '' }); },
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
  async saveProgress() {
    const { detailTask, draftPercent, savingProgress } = this.data;
    if (!detailTask || savingProgress) return;
    if (!Number.isInteger(draftPercent) || draftPercent < 0 || draftPercent > 100) { this.setData({ taskError: '完成比例需为 0-100 的整数' }); return; }
    const previousPercent = detailTask.myPct;
    const previousPct = detailTask.pct;
    haptic();
    this.patchTask(detailTask.id, { myPct: draftPercent, pct: detailTask.kind === 'PERSONAL' && detailTask.ownerId === this.data.me.id ? draftPercent : detailTask.pct });
    this.setData({ savingProgress: true, taskError: '' });
    try {
      const result = await request(`/api/tasks/${detailTask.id}/progress`, { method: 'POST', data: { percent: draftPercent } });
      this.patchTask(detailTask.id, { myPct: result.percent, pct: detailTask.kind === 'PERSONAL' && detailTask.ownerId === this.data.me.id ? result.percent : detailTask.pct });
      toast(`已更新 ${result.percent}%`, 'success');
      this.load(detailTask.id);
    } catch (error) {
      this.patchTask(detailTask.id, { myPct: previousPercent, pct: previousPct });
      this.setData({ taskError: error.message, draftTone: progressToneOf(previousPercent) });
    } finally {
      this.setData({ savingProgress: false });
    }
  },
  async toggleLike(event) {
    const id = (event && event.currentTarget.dataset.id) || (this.data.detailTask && this.data.detailTask.id);
    if (!id || this._likeBusy) return;
    const task = this.findTask(id);
    if (!task) return;
    this._likeBusy = true;
    const previousCount = Number(task.likeCount || 0);
    const previousLiked = Boolean(task.likedByMe);
    const nextCount = previousCount + 1;
    haptic();
    this.patchTask(id, { likeCount: nextCount, likedByMe: true });
    try {
      const result = await request(`/api/tasks/${id}/like`, { method: 'POST' });
      this.patchTask(id, { likeCount: result && result.likeCount != null ? result.likeCount : nextCount, likedByMe: true });
      toast('已送出鼓励');
      this.load(this.data.detailTask && this.data.detailTask.id);
    } catch (error) {
      this.patchTask(id, { likeCount: previousCount, likedByMe: previousLiked });
      toast(error.message);
    } finally { this._likeBusy = false; }
  },
  async toggleDislike(event) {
    const id = (event && event.currentTarget.dataset.id) || (this.data.detailTask && this.data.detailTask.id);
    if (!id || this._likeBusy) return;
    const task = this.findTask(id);
    if (!task) return;
    this._likeBusy = true;
    const previousCount = Number(task.dislikeCount || 0);
    const previousDisliked = Boolean(task.dislikedByMe);
    const nextCount = previousCount + 1;
    haptic();
    this.patchTask(id, { dislikeCount: nextCount, dislikedByMe: true });
    try {
      const result = await request(`/api/tasks/${id}/dislike`, { method: 'POST' });
      this.patchTask(id, { dislikeCount: result && result.dislikeCount != null ? result.dislikeCount : nextCount, dislikedByMe: true });
      toast('已点踩');
      this.load(this.data.detailTask && this.data.detailTask.id);
    } catch (error) {
      this.patchTask(id, { dislikeCount: previousCount, dislikedByMe: previousDisliked });
      toast(error.message);
    } finally { this._likeBusy = false; }
  },
  deleteTask() {
    const task = this.data.detailTask;
    if (!task) return;
    wx.showModal({
      title: '删除任务',
      content: '确定删除这个任务吗？进度记录会一并删除。',
      success: async res => {
        if (!res.confirm) return;
        try {
          await request(`/api/tasks/${task.id}`, { method: 'DELETE' });
          this.setData({ detailVisible: false, detailTask: null });
          wx.showToast({ title: '任务已删除', icon: 'success' });
          await this.load();
        } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
      }
    });
  },
  openForm() { this.setData({ showForm: true, formError: '', editingTaskId: '', editFiles: [], editExistingCount: 0, formNote: '', publishImages: [], subjectIndex: 0, formDeadline: thisSaturday() }); },
  closeForm() { this.setData({ showForm: false, formError: '', editingTaskId: '', editFiles: [], editExistingCount: 0, formNote: '', publishImages: [], subjectIndex: 0, formDeadline: thisSaturday() }); },
  openEditTask() {
    const task = this.data.detailTask;
    if (!task || !task.canDelete) return;
    const subjectIndex = Math.max(0, this.data.subjectOptions.findIndex(item => item.id === (task.subjectId || '')));
    const formDeadline = task.deadline ? new Date(new Date(task.deadline).getTime() + 8 * 3600000).toISOString().slice(0, 10) : '';
    this.setData({
      detailVisible: false, detailTask: null, showForm: true, editingTaskId: task.id,
      formNote: task.note || '', subjectIndex, formDeadline, publishImages: [], editFiles: [],
      editExistingCount: (task.files || []).length, formError: ''
    });
    this.loadEditImages(task);
  },
  async loadEditImages(task) {
    const paths = (task.files || []).map((_, index) => `/api/tasks/${task.id}/files/${index}`);
    const loaded = await downloadFiles(paths, 4);
    const editFiles = loaded.map((src, index) => src ? { index, src } : null).filter(Boolean);
    if (this.data.editingTaskId === task.id) this.setData({ editFiles, editExistingCount: (task.files || []).length });
  },
  async removeEditFile(event) {
    const index = Number(event.currentTarget.dataset.index);
    const taskId = this.data.editingTaskId;
    if (!taskId) return;
    try {
      const updated = await request(`/api/tasks/${taskId}/files/${index}`, { method: 'DELETE' });
      this.setData({ editFiles: [], editExistingCount: (updated.files || []).length });
      await this.loadEditImages(updated);
      await this.load();
      wx.showToast({ title: '图片已移除', icon: 'success' });
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
  },
  onSubjectChange(event) { this.setData({ subjectIndex: Number(event.detail.value) }); },
  onNoteInput(event) { this.setData({ formNote: event.detail.value }); },
  onDeadlineChange(event) { this.setData({ formDeadline: event.detail.value }); },
  chooseImages() {
    const existing = this.data.editingTaskId ? this.data.editExistingCount : 0;
    const remaining = Math.max(0, 4 - existing - this.data.publishImages.length);
    if (!remaining) { wx.showToast({ title: '最多 4 张图片', icon: 'none' }); return; }
    wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: res => {
        const paths = res.tempFiles.map(item => item.tempFilePath);
        this.setData({ publishImages: [...this.data.publishImages, ...paths].slice(0, 4 - existing) });
      }
    });
  },
  removeImage(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({ publishImages: this.data.publishImages.filter((_, i) => i !== index) });
  },
  async publishPersonal() {
    if (this.data.publishing) return;
    const { subjectOptions, subjectIndex, formNote, formDeadline, publishImages, editingTaskId, editExistingCount } = this.data;
    if (!formNote.trim()) { this.setData({ formError: '请填写任务说明' }); return; }
    if (editingTaskId && editExistingCount + publishImages.length > 4) { this.setData({ formError: '每个任务最多 4 张图片' }); return; }
    const subjectId = subjectOptions[subjectIndex] ? subjectOptions[subjectIndex].id : '';
    const deadline = formDeadline ? new Date(`${formDeadline}T23:59:59+08:00`).toISOString() : '';
    this.setData({ publishing: true, formError: '' });
    try {
      if (editingTaskId) {
        await request(`/api/tasks/${editingTaskId}`, { method: 'PUT', data: { subjectId, note: formNote.trim(), deadline } });
        for (let index = 0; index < publishImages.length; index += 1) {
          await uploadFile(`/api/tasks/${editingTaskId}/files`, { filePath: publishImages[index], name: 'file' });
        }
        this.setData({ showForm: false, editingTaskId: '', editFiles: [], editExistingCount: 0, formNote: '', publishImages: [], subjectIndex: 0, formDeadline: thisSaturday() });
        wx.showToast({ title: '个人任务已更新', icon: 'success' });
        await this.load();
        return;
      }
      const formData = { note: formNote.trim() };
      if (subjectId) formData.subjectId = subjectId;
      if (deadline) formData.deadline = deadline;
      let created;
      if (publishImages.length) {
        created = await uploadFile('/api/tasks', { filePath: publishImages[0], name: 'files', formData });
        for (let index = 1; index < publishImages.length; index += 1) {
          await uploadFile(`/api/tasks/${created.id}/files`, { filePath: publishImages[index], name: 'file' });
        }
      } else {
        created = await request('/api/tasks', { method: 'POST', data: { subjectId, note: formNote.trim(), deadline } });
      }
      this.setData({ showForm: false, formNote: '', publishImages: [], formDeadline: thisSaturday(), subjectIndex: 0 });
      wx.showToast({ title: '个人任务已发布', icon: 'success' });
      await this.load();
    } catch (error) {
      this.setData({ formError: error.message });
    } finally {
      this.setData({ publishing: false });
    }
  }
});
