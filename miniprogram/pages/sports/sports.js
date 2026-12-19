const { request, getToken } = require('../../utils/request.js');
const cache = require('../../utils/cache.js');
const { haptic, toast } = require('../../utils/ui.js');
const fmt = require('../../utils/format.js');

Page({
  data: {
    loading: true,
    error: '',
    projects: [],
    projectPills: [],
    projectId: '',
    data: null,
    project: null,
    projectName: '',
    analysis: null,
    bestHighlight: null,
    medals: { counts: {}, items: [] },
    monthly: null,
    monthlyRows: [],
    activityRows: [],
    expandedActivity: {},
    trendRows: [],
    records: [],
    visibleRecords: [],
    showAllRecords: false,
    historyCount: 0,
    showRecord: false,
    editingRecordId: '',
    recordForm: { projectId: '', value: '', occurredAt: '', note: '' },
    recordProject: null,
    saving: false,
    showProject: false,
    projectForm: { name: '', unit: '', higherIsBetter: true },
    projectDirectionIndex: 0,
    directionOptions: ['数值越高越好', '数值越低越好'],
    refreshPerson: null,
    refreshRecords: [],
    refreshLoading: false,
    refreshError: '',
    selectedRefreshRecord: null,
    refreshing: false,
    reactingId: ''
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    if (!this.data.data) {
      const cached = cache.get('sports');
      if (cached && cached.data && cached.data.data) {
        if (cached.data.projectId) this.setData({ projectId: cached.data.projectId });
        try { this.applyData(cached.data.data); } catch (error) {}
      }
    }
    this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  onShareAppMessage() {
    const name = (this.data.project && this.data.project.name) || '体育成长';
    return { title: `我的${name}记录 · 同窗进阶`, path: '/pages/sports/sports', imageUrl: '/assets/share-cover.png' };
  },
  async load() {
    if (!this.data.data) this.setData({ error: '' });
    try {
      await getApp().ensureBootstrap();
      const query = this.data.projectId ? `?projectId=${encodeURIComponent(this.data.projectId)}` : '';
      const data = await request(`/api/sports/overview${query}`);
      const projects = data.projects || [];
      if (!this.data.projectId && projects.length) {
        const defaultProjectId = (data.analysis && data.analysis.project && data.analysis.project.id) || projects[0].id;
        this.setData({ projectId: defaultProjectId });
        return this.load();
      }
      cache.set('sports', { projectId: this.data.projectId, data });
      this.applyData(data);
    } catch (error) {
      if (error.status !== 401) this.setData({ loading: false, error: error.message });
    }
  },
  applyData(data) {
    const projects = data.projects || [];
    const projectId = this.data.projectId || (projects[0] && projects[0].id) || '';
    const project = (data.analysis && data.analysis.project) || projects.find(item => item.id === projectId) || null;
    const analysis = data.analysis || {};
    const best = (data.bestStrongholds || [])[0] || null;
    const medalCounts = (data.competitionMedals && data.competitionMedals.counts) || {};
    const medalItems = ((data.competitionMedals && data.competitionMedals.items) || []).map(item => ({
      ...item, dateText: fmt.date(item.occurredAt), valueText: fmt.formatSportValue(item.value, item.unit)
    }));
    const monthlyRaw = data.monthly || {};
    const monthLeaderboard = (monthlyRaw.leaderboard || []).filter(item => item.refreshCount > 0);
    const monthlyRows = monthLeaderboard.slice(0, 5).map(item => ({
      ...item,
      isSelf: Boolean(item.isSelf),
      rankLabel: item.rank
    }));
    const myMonthlyRank = (monthLeaderboard.find(item => item.isSelf) || {}).rank || null;
    const monthly = {
      month: monthlyRaw.month,
      monthLabel: monthlyRaw.month ? `${Number(monthlyRaw.month.slice(5))}月` : '本月',
      mineRefresh: (monthlyRaw.mine && monthlyRaw.mine.refreshCount) || 0,
      myRankText: myMonthlyRank ? `伙伴榜第 ${myMonthlyRank} 名` : '暂未上榜',
      leaderboard: monthlyRows
    };
    const expanded = this.data.expandedActivity || {};
    const me = ((getApp().globalData || {}).user) || {};
    const activityRows = (monthlyRaw.activity || [])
      .filter(item => item.recordCount > 0)
      .sort((a, b) => b.recordCount - a.recordCount || b.refreshCount - a.refreshCount)
      .map(item => ({
        ...item,
        isSelf: Boolean(item.isSelf),
        expanded: Boolean(expanded[item.userId]),
        records: (item.records || []).map(record => ({
          ...record,
          dateText: fmt.date(record.occurredAt),
          valueText: fmt.formatSportValue(record.value, record.unit),
          sourceText: record.source === 'COMPETITION' ? (record.competitionName || '比赛') : '个人记录',
          isMine: record.userId === me.id
        }))
      }));
    const history = (data.records || []).map(item => ({
      ...item,
      dateText: fmt.date(item.occurredAt),
      valueText: fmt.formatSportValue(item.value, item.unit),
      sourceText: item.source === 'COMPETITION' ? (item.competitionName || '比赛') : '个人记录',
      editable: item.source !== 'COMPETITION' && Boolean(me.id) && item.userId === me.id,
      isMine: item.userId === me.id,
      valueInput: fmt.isTimeUnit(item.unit) ? fmt.formatSportValue(item.value, item.unit) : String(item.value)
    }));
    let changeText = '暂无变化'; let changeTone = 'muted';
    if (analysis.change != null) {
      const amount = fmt.isTimeUnit(project && project.unit) ? fmt.formatSportValue(Math.abs(analysis.change), '秒') : Math.abs(analysis.change);
      if (analysis.change > 0) { changeText = `${project && project.higherIsBetter ? '进步' : '用时减少'} ${amount}`; changeTone = 'success'; }
      else if (analysis.change < 0) { changeText = `${project && project.higherIsBetter ? '退步' : '用时增加'} ${amount}`; changeTone = 'danger'; }
      else { changeText = '保持稳定'; changeTone = 'soft'; }
    }
    const trendPoints = (analysis.records || []).filter(item => Number.isFinite(item.value)).slice(-10);
    let trendRows = [];
    if (trendPoints.length >= 2) {
      trendRows = trendPoints.map(item => ({
        id: item.id,
        value: Number(item.value),
        valueText: fmt.formatSportValue(item.value, project && project.unit),
        dateText: String(item.occurredAt || '').slice(5)
      }));
    }
    this.sportTrendPoints = trendRows;
    const showAll = this.data.showAllRecords;
    const bestHighlight = best ? {
      ...best,
      valueText: fmt.formatSportValue(best.value, best.unit),
      noteText: best.runnerUp ? `领先 ${best.runnerUp.userName} ${fmt.formatSportValue(Math.abs(Number(best.value) - Number(best.runnerUp.value)), best.unit)}` : '你的个人最好成绩暂列第一'
    } : null;
    const recordOptions = projects.map(item => ({ id: item.id, label: `${item.name}${item.isPersonal ? '（个人）' : ''}` }));
    recordOptions.push({ id: '__new_project__', label: '＋ 新建项目' });
    const currentProjectId = this.data.recordForm.projectId || projectId;
    this.setData({
      loading: false, data,
      projects, recordOptions,
      recordProjectIndex: Math.max(0, recordOptions.findIndex(item => item.id === currentProjectId)),
      projectPills: projects.map(item => ({ ...item, label: `${item.name}${item.isPersonal ? '（个人）' : ''}` })),
      projectIndex: Math.max(0, projects.findIndex(item => item.id === projectId)),
      projectId, project, projectName: project ? project.name : '暂无项目',
      analysis: {
        ...analysis,
        lastText: fmt.formatSportValue(analysis.last, project && project.unit),
        bestText: fmt.formatSportValue(analysis.best, project && project.unit),
        changeText, changeTone
      },
      bestHighlight,
      medals: { counts: medalCounts, items: medalItems },
      monthly, activityRows, trendRows,
      records: history, historyCount: history.length,
      visibleRecords: showAll ? history : history.slice(0, 3),
      recordForm: this.data.recordForm.projectId ? this.data.recordForm : { ...this.data.recordForm, projectId: projectId, occurredAt: this.data.recordForm.occurredAt || fmt.today() },
      recordProject: projects.find(item => item.id === (this.data.recordForm.projectId || projectId)) || project,
      refreshRecords: this.data.refreshRecords
    }, () => {
      if (trendRows.length >= 2) this.drawSportTrend();
    });
  },
  drawSportTrend(retry = 0) {
    const points = this.sportTrendPoints || [];
    if (points.length < 2) return;
    wx.createSelectorQuery().in(this).select('#sportTrendCanvas').fields({ node: true, size: true }).exec(res => {
      const item = res && res[0];
      if (!item || !item.node || !item.width || !item.height) {
        if (retry < 3) setTimeout(() => this.drawSportTrend(retry + 1), 100);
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
      this.paintSportTrend(ctx, item.width, item.height, points);
    });
  },
  paintSportTrend(ctx, width, height, points) {
    const n = points.length;
    const values = points.map(item => Number(item.value));
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const left = 22; const right = 22; const top = 34; const bottom = height - 30;
    const plotW = width - left - right;
    const plotH = bottom - top;
    const xAt = index => left + (index / Math.max(n - 1, 1)) * plotW;
    const yAt = value => bottom - ((value - min) / span) * plotH;
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#e7edf0';
    ctx.lineWidth = 1;
    [0, 1, 2].forEach(index => {
      const y = top + (plotH / 2) * index;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(width - right, y);
      ctx.stroke();
    });
    const coords = points.map((item, index) => ({ item, x: xAt(index), y: yAt(values[index]) }));
    ctx.strokeStyle = '#0b8f87';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    coords.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y); else ctx.lineTo(point.x, point.y);
    });
    ctx.stroke();
    coords.forEach((point, index) => {
      const isLatest = index === n - 1;
      ctx.beginPath();
      ctx.arc(point.x, point.y, isLatest ? 4 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = isLatest ? '#0b8f87' : '#fff';
      ctx.fill();
      ctx.strokeStyle = isLatest ? '#fff' : '#0b8f87';
      ctx.lineWidth = isLatest ? 1.8 : 2.2;
      ctx.stroke();
      ctx.fillStyle = '#173f5f';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(point.item.valueText, point.x, point.y - 8);
      ctx.fillStyle = '#9aa8b2';
      ctx.font = '9px sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(point.item.dateText, point.x, bottom + 10);
    });
  },
  selectProject(event) {
    const id = event.currentTarget.dataset.id;
    if (id === this.data.projectId) return;
    this.setData({ projectId: id });
    this.load();
  },
  onTrendProjectChange(event) {
    const index = Number(event.detail.value);
    const item = this.data.projects[index];
    if (!item || item.id === this.data.projectId) return;
    this.setData({ projectId: item.id });
    this.load();
  },
  refresh() { if (!this.data.data) this.setData({ loading: true }); this.load(); },
  patchRecord(id, patch) {
    const mapRecord = record => record.id === id ? { ...record, ...patch } : record;
    const records = (this.data.records || []).map(mapRecord);
    const activityRows = (this.data.activityRows || []).map(row => ({ ...row, records: (row.records || []).map(mapRecord) }));
    this.setData({
      records,
      visibleRecords: this.data.showAllRecords ? records : records.slice(0, 3),
      activityRows
    });
  },
  findRecord(id) {
    const inRecords = (this.data.records || []).find(item => item.id === id);
    if (inRecords) return inRecords;
    for (const row of this.data.activityRows || []) {
      const hit = (row.records || []).find(item => item.id === id);
      if (hit) return hit;
    }
    return null;
  },
  async likeRecord(event) {
    const id = event.currentTarget.dataset.id;
    if (!id || this._reactBusy) return;
    const record = this.findRecord(id);
    if (!record) return;
    this._reactBusy = true;
    const previousCount = Number(record.likeCount || 0);
    const previousLiked = Boolean(record.likedByMe);
    const nextCount = previousCount + 1;
    haptic();
    this.patchRecord(id, { likeCount: nextCount, likedByMe: true });
    try {
      const result = await request(`/api/sports/records/${id}/like`, { method: 'POST' });
      this.patchRecord(id, { likeCount: result && result.likeCount != null ? result.likeCount : nextCount, likedByMe: true });
      toast('已送出鼓励');
      this.load();
    } catch (error) {
      this.patchRecord(id, { likeCount: previousCount, likedByMe: previousLiked });
      toast(error.message);
    } finally { this._reactBusy = false; }
  },
  async dislikeRecord(event) {
    const id = event.currentTarget.dataset.id;
    if (!id || this._reactBusy) return;
    const record = this.findRecord(id);
    if (!record) return;
    this._reactBusy = true;
    const previousCount = Number(record.dislikeCount || 0);
    const previousDisliked = Boolean(record.dislikedByMe);
    const nextCount = previousCount + 1;
    haptic();
    this.patchRecord(id, { dislikeCount: nextCount, dislikedByMe: true });
    try {
      const result = await request(`/api/sports/records/${id}/dislike`, { method: 'POST' });
      this.patchRecord(id, { dislikeCount: result && result.dislikeCount != null ? result.dislikeCount : nextCount, dislikedByMe: true });
      toast('已点踩');
      this.load();
    } catch (error) {
      this.patchRecord(id, { dislikeCount: previousCount, dislikedByMe: previousDisliked });
      toast(error.message);
    } finally { this._reactBusy = false; }
  },
  toggleShowAll() { const next = !this.data.showAllRecords; this.setData({ showAllRecords: next, visibleRecords: next ? this.data.records : this.data.records.slice(0, 3) }); },
  toggleActivity(event) {
    const userId = event.currentTarget.dataset.id;
    const expandedActivity = { ...this.data.expandedActivity, [userId]: !this.data.expandedActivity[userId] };
    this.setData({ expandedActivity });
    const rows = this.data.activityRows.map(item => item.userId === userId ? { ...item, expanded: expandedActivity[userId] } : item);
    this.setData({ activityRows: rows });
  },
  openRecord() {
    const options = this.data.projects.map(item => ({ id: item.id, label: `${item.name}${item.isPersonal ? '（个人）' : ''}` }));
    options.push({ id: '__new_project__', label: '＋ 新建项目' });
    const projectId = this.data.projectId || (this.data.projects[0] && this.data.projects[0].id) || '';
    this.setData({
      showRecord: true,
      editingRecordId: '',
      recordOptions: options,
      recordProjectIndex: Math.max(0, options.findIndex(item => item.id === projectId)),
      recordForm: { ...this.data.recordForm, projectId, value: '', occurredAt: fmt.today(), note: '' },
      recordProject: this.data.projects.find(item => item.id === projectId) || this.data.project || null
    });
  },
  openEditRecord(event) {
    const id = event.currentTarget.dataset.id;
    const record = this.data.records.find(item => item.id === id);
    if (!record || !record.editable) return;
    const options = this.data.projects.map(item => ({ id: item.id, label: `${item.name}${item.isPersonal ? '（个人）' : ''}` }));
    options.push({ id: '__new_project__', label: '＋ 新建项目' });
    const projectIndex = Math.max(0, options.findIndex(item => item.id === record.projectId));
    this.setData({
      showRecord: true,
      editingRecordId: record.id,
      recordOptions: options,
      recordProjectIndex: projectIndex,
      recordForm: {
        projectId: record.projectId,
        value: record.valueInput,
        occurredAt: record.occurredAt,
        note: record.note || ''
      },
      recordProject: this.data.projects.find(item => item.id === record.projectId) || null
    });
  },
  closeRecord() { this.setData({ showRecord: false, editingRecordId: '' }); },
  onRecordProjectChange(event) {
    const index = Number(event.detail.value);
    const option = this.data.recordOptions[index];
    if (!option) return;
    if (option.id === '__new_project__') {
      this.openProjectFromRecord();
      return;
    }
    const project = this.data.projects.find(item => item.id === option.id) || null;
    this.setData({
      recordProjectIndex: index,
      recordForm: { ...this.data.recordForm, projectId: option.id, value: '' },
      recordProject: project
    });
    if (project && project.id !== this.data.projectId) { this.setData({ projectId: project.id }); }
  },
  onRecordValue(event) { this.setData({ recordForm: { ...this.data.recordForm, value: event.detail.value } }); },
  onRecordDate(event) { this.setData({ recordForm: { ...this.data.recordForm, occurredAt: event.detail.value } }); },
  onRecordNote(event) { this.setData({ recordForm: { ...this.data.recordForm, note: event.detail.value } }); },
  async submitRecord() {
    if (this.data.saving) return;
    const { recordForm, recordProject } = this.data;
    if (!recordForm.projectId || !recordForm.value) { wx.showToast({ title: '请选择项目并填写成绩', icon: 'none' }); return; }
    const value = fmt.parseSportValue(recordForm.value, recordProject && recordProject.unit);
    if (!Number.isFinite(value) || value <= 0) {
      wx.showToast({ title: fmt.isTimeUnit(recordProject && recordProject.unit) ? '请按“3分25秒”或“3:25”填写成绩' : '请填写有效成绩', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    try {
      if (this.data.editingRecordId) {
        await request(`/api/sports/records/${this.data.editingRecordId}`, { method: 'PUT', data: { ...recordForm, value } });
        this.setData({ showRecord: false, editingRecordId: '', recordForm: { ...recordForm, value: '', note: '' } });
        wx.showToast({ title: '体育成绩已更新', icon: 'success' });
      } else {
        await request('/api/sports/records', { method: 'POST', data: { ...recordForm, value } });
        this.setData({ showRecord: false, recordForm: { ...recordForm, value: '', note: '' } });
        wx.showToast({ title: '体育成绩已记录', icon: 'success' });
      }
      await this.load();
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
    finally { this.setData({ saving: false }); }
  },
  openProject() { this.setData({ showProject: true, projectForm: { name: '', unit: '', higherIsBetter: true } }); },
  openProjectFromRecord() { this.setData({ showRecord: false, resumeRecord: true }); this.openProject(); },
  closeProject() {
    const resume = this.data.resumeRecord;
    this.setData({ showProject: false, resumeRecord: false });
    if (resume) this.setData({ showRecord: true });
  },
  onProjectName(event) { this.setData({ projectForm: { ...this.data.projectForm, name: event.detail.value } }); },
  onProjectUnit(event) { this.setData({ projectForm: { ...this.data.projectForm, unit: event.detail.value } }); },
  onProjectDirection(event) { this.setData({ projectForm: { ...this.data.projectForm, higherIsBetter: event.detail.value === 'high' } }); this.setData({ projectDirectionIndex: event.detail.value === 'high' ? 0 : 1 }); },
  async createProject() {
    if (this.data.saving) return;
    if (!this.data.projectForm.name.trim()) { wx.showToast({ title: '请填写项目名称', icon: 'none' }); return; }
    this.setData({ saving: true });
    try {
      const project = await request('/api/sports/projects', { method: 'POST', data: this.data.projectForm });
      const resume = this.data.resumeRecord;
      this.setData({ showProject: false, projectForm: { name: '', unit: '', higherIsBetter: true }, projectId: project.id, recordForm: { ...this.data.recordForm, projectId: project.id, value: '' }, resumeRecord: false });
      wx.showToast({ title: '个人项目已创建', icon: 'success' });
      await this.load();
      if (resume) { this.setData({ showRecord: true }); }
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
    finally { this.setData({ saving: false }); }
  },
  async openRefresh(event) {
    const userId = event.currentTarget.dataset.id;
    const person = (this.data.monthly.leaderboard || []).find(item => item.userId === userId);
    if (!person) return;
    this.setData({ refreshPerson: person, refreshRecords: [], selectedRefreshRecord: null, refreshLoading: true, refreshError: '' });
    try {
      const month = this.data.monthly && this.data.monthly.month;
      const query = month ? `?month=${encodeURIComponent(month)}` : '';
      const result = await request(`/api/sports/monthly-refreshes/${person.userId}${query}`);
      this.setData({ refreshRecords: (result.records || []).map(item => ({
        ...item,
        dateText: fmt.date(item.occurredAt),
        valueText: fmt.formatSportValue(item.value, item.unit),
        previousText: item.previousBest == null ? '首次记录' : fmt.formatSportValue(item.previousBest, item.unit),
        improvementText: item.improvement == null ? '—' : fmt.formatSportValue(item.improvement, item.unit),
        createdText: fmt.date(item.createdAt, true),
        sourceText: item.source === 'COMPETITION' ? (item.competitionName || '比赛') : '个人记录'
      })) });
    } catch (error) { this.setData({ refreshError: error.message }); }
    finally { this.setData({ refreshLoading: false }); }
  },
  closeRefresh() { this.setData({ refreshPerson: null, refreshRecords: [], selectedRefreshRecord: null, refreshError: '' }); },
  selectRefreshRecord(event) {
    const id = event.currentTarget.dataset.id;
    const record = this.data.refreshRecords.find(item => item.id === id);
    if (record) this.setData({ selectedRefreshRecord: record });
  },
  backRefresh() { this.setData({ selectedRefreshRecord: null }); },
  noop() {}
});
