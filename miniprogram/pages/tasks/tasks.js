const { request, uploadFile, downloadFile, getToken } = require('../../utils/request.js');
const fmt = require('../../utils/format.js');

const thisSaturday = () => {
  const shifted = new Date(Date.now() + 8 * 3600000);
  const day = shifted.getUTCDay();
  const diff = (6 - day + 7) % 7;
  return new Date(shifted.getTime() + diff * 86400000).toISOString().slice(0, 10);
};

Page({
  data: {
    loading: true,
    me: null,
    subjects: [],
    subjectOptions: [],
    subjectIndex: 0,
    topics: [],
    activeCount: 0,
    expiredCount: 0,
    activeGroups: [],
    expiredGroups: [],
    showExpired: false,
    detailTask: null,
    detailVisible: false,
    images: [],
    imageLoading: false,
    draftPercent: 0,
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
    this.load();
  },
  async load(keepDetailId) {
    try {
      const app = getApp();
      await app.ensureBootstrap(true);
      const me = app.globalData.user;
      const [tasks, topics] = await Promise.all([request('/api/tasks'), request('/api/topics')]);
      const subjectOptions = [{ id: '', name: '通用任务' }, ...(app.globalData.subjects || []).map(item => ({ id: item.id, name: item.name }))];
      const deadlineDefault = this.data.showForm ? this.data.formDeadline : (this.data.formDeadline || thisSaturday());
      this.setData({
        loading: false, me, subjects: app.globalData.subjects || [], subjectOptions,
        topics, formDeadline: deadlineDefault
      });
      this.applyData(tasks, topics, keepDetailId || (this.data.detailTask && this.data.detailTask.id));
    } catch (error) {
      if (error.status !== 401) { this.setData({ loading: false }); wx.showToast({ title: error.message, icon: 'none' }); }
    }
  },
  applyData(tasks, topics, keepDetailId) {
    const { me } = this.data;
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
      const topicName = topicNameOf(task);
      const doneRecords = (task.progress || []).filter(item => item.completedAt).sort((a, b) => new Date(a.completedAt) - new Date(b.completedAt));
      const rankMap = {};
      doneRecords.forEach((item, index) => { rankMap[item.userId] = index + 1; });
      return {
        ...task,
        pct, myPct, overdue,
        subjectName: (task.subject && task.subject.name) || '通用',
        deadlineText: task.deadline ? fmt.date(task.deadline) : '无截止',
        deadlineFullText: task.deadline ? fmt.date(task.deadline, true) : '无截止时间',
        remainingText: task.deadline ? fmt.remainingLabel(task.deadline) : '',
        typeBadge: task.kind === 'PERSONAL' ? '个' : (task.topicId ? '专' : '共'),
        typeTone: task.kind === 'PERSONAL' ? 'blue' : (task.topicId ? 'warning' : 'soft'),
        typeSub: task.topicId ? `专题 · ${topicName}` : (task.kind === 'PERSONAL' && task.ownerId === me.id ? '我发布' : ''),
        statusText: fmt.taskStatusName(fmt.progressStatus(myPct)),
        statusTone: myPct >= 100 ? 'success' : myPct > 0 ? 'blue' : 'muted',
        canUpdate: task.kind !== 'PERSONAL' || task.ownerId === me.id,
        canDelete: task.kind === 'PERSONAL' && task.ownerId === me.id,
        canLike: task.ownerId !== me.id,
        hasFiles: Boolean(task.files && task.files.length),
        peers: (task.students || []).filter(student => student.id !== me.id).map(peer => {
          const peerPct = percentOf(task, peer.id);
          const record = (task.progress || []).find(item => item.userId === peer.id);
          return { ...peer, pct: peerPct, rank: rankMap[peer.id] || 0, completedText: record && record.completedAt ? fmt.date(record.completedAt, true) : '' };
        })
      };
    };
    const activeTasks = all.filter(isActive).map(decorate);
    const expiredTasks = all.filter(task => !isActive(task)).map(decorate);
    const activeGroups = [];
    const shared = activeTasks.filter(task => task.kind !== 'PERSONAL');
    if (shared.length) activeGroups.push({ key: 'shared', title: '公共与专题任务', owner: null, count: shared.length, tasks: shared });
    const ownerMap = {};
    activeTasks.filter(task => task.kind === 'PERSONAL').forEach(task => {
      const key = task.ownerId || 'unknown';
      if (!ownerMap[key]) ownerMap[key] = { key, owner: task.owner || null, title: `${(task.owner && task.owner.displayName) || '同窗'}${key === me.id ? '（我）' : ''} 的个人任务`, tasks: [] };
      ownerMap[key].tasks.push(task);
    });
    const owners = Object.values(ownerMap).sort((a, b) => a.key === me.id ? -1 : b.key === me.id ? 1 : a.title.localeCompare(b.title, 'zh-Hans-CN'));
    owners.forEach(group => { group.count = group.tasks.length; activeGroups.push(group); });
    const weekMap = {};
    expiredTasks.forEach(task => {
      const start = fmt.shanghaiWeekStart(task.deadline);
      if (!weekMap[start]) weekMap[start] = [];
      weekMap[start].push(task);
    });
    const expiredGroups = Object.keys(weekMap).sort((a, b) => b.localeCompare(a)).map(weekStart => {
      const list = weekMap[weekStart].slice().sort(byDeadline);
      const total = list.length;
      const done = list.filter(task => task.pct >= 100).length;
      return {
        weekStart,
        weekLabel: fmt.weekRangeLabel(weekStart),
        total, done,
        rate: total ? Math.round(done / total * 100) : 0,
        rateTone: total && done === total ? 'success' : done > 0 ? 'blue' : 'muted',
        tasks: list
      };
    });
    const detailTask = keepDetailId ? [...activeTasks, ...expiredTasks].find(task => task.id === keepDetailId) || null : null;
    this.setData({
      activeCount: activeTasks.length, expiredCount: expiredTasks.length,
      activeGroups, expiredGroups,
      detailTask, detailVisible: Boolean(detailTask),
      draftPercent: detailTask ? detailTask.myPct : 0
    });
  },
  toggleExpired() { this.setData({ showExpired: !this.data.showExpired }); },
  noop() {},
  openTask(event) {
    const id = event.currentTarget.dataset.id;
    const all = [...this.data.activeGroups.flatMap(g => g.tasks), ...this.data.expiredGroups.flatMap(g => g.tasks)];
    const task = all.find(item => item.id === id);
    if (!task) return;
    this.setData({ detailTask: task, detailVisible: true, draftPercent: task.myPct, taskError: '', images: [] });
    this.loadTaskImages(task);
  },
  async loadTaskImages(task) {
    if (!task.files || !task.files.length) return;
    this.setData({ imageLoading: true });
    try {
      const images = [];
      for (let index = 0; index < task.files.length; index += 1) {
        try { images.push(await downloadFile(`/api/tasks/${task.id}/files/${index}`)); } catch (error) { /* 忽略单张加载失败 */ }
      }
      if (this.data.detailTask && this.data.detailTask.id === task.id) this.setData({ images });
    } finally {
      this.setData({ imageLoading: false });
    }
  },
  previewImage(event) {
    const current = event.currentTarget.dataset.src;
    wx.previewImage({ current, urls: this.data.images });
  },
  closeTask() { this.setData({ detailVisible: false, detailTask: null, taskError: '' }); },
  onDraftChange(event) { this.setData({ draftPercent: Number(event.detail.value) }); },
  async saveProgress() {
    const { detailTask, draftPercent, savingProgress } = this.data;
    if (!detailTask || savingProgress) return;
    if (!Number.isInteger(draftPercent) || draftPercent < 0 || draftPercent > 100) { this.setData({ taskError: '完成比例需为 0-100 的整数' }); return; }
    this.setData({ savingProgress: true, taskError: '' });
    try {
      const result = await request(`/api/tasks/${detailTask.id}/progress`, { method: 'POST', data: { percent: draftPercent } });
      wx.showToast({ title: `已更新 ${result.percent}%`, icon: 'success' });
      await this.load(detailTask.id);
    } catch (error) {
      this.setData({ taskError: error.message });
    } finally {
      this.setData({ savingProgress: false });
    }
  },
  async toggleLike(event) {
    const id = (event && event.currentTarget.dataset.id) || (this.data.detailTask && this.data.detailTask.id);
    if (!id || this.data.likeBusy) return;
    this.setData({ likeBusy: true });
    try {
      const result = await request(`/api/tasks/${id}/like`, { method: 'POST' });
      wx.showToast({ title: result.likedByMe ? '已点赞' : '已撤回点赞', icon: 'none' });
      await this.load(this.data.detailTask && this.data.detailTask.id);
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' });
    } finally {
      this.setData({ likeBusy: false });
    }
  },
  async toggleDislike(event) {
    const id = (event && event.currentTarget.dataset.id) || (this.data.detailTask && this.data.detailTask.id);
    if (!id || this.data.likeBusy) return;
    this.setData({ likeBusy: true });
    try {
      const result = await request(`/api/tasks/${id}/dislike`, { method: 'POST' });
      wx.showToast({ title: result.dislikedByMe ? '已点踩' : '已取消点踩', icon: 'none' });
      await this.load(this.data.detailTask && this.data.detailTask.id);
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' });
    } finally {
      this.setData({ likeBusy: false });
    }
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
    const editFiles = [];
    for (let index = 0; index < (task.files || []).length; index += 1) {
      try {
        const src = await downloadFile(`/api/tasks/${task.id}/files/${index}`);
        editFiles.push({ index, src });
      } catch (error) { /* 忽略单张加载失败 */ }
    }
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
