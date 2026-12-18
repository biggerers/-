const { request, getToken } = require('../../utils/request.js');
const cache = require('../../utils/cache.js');
const fmt = require('../../utils/format.js');

const decorateSubject = subject => {
  if (!subject) return null;
  return {
    ...subject,
    initial: String(subject.name || '').slice(0, 1),
    rateText: subject.maintenance ? '保持目标' : fmt.percent(subject.rate),
    barWidth: Math.max(0, Math.min(100, Number(subject.displayRate) || 0)),
    sourceText: fmt.sourceName(subject.source),
    occurredText: fmt.date(subject.occurredAt),
    updatedText: fmt.date(subject.updatedAt, true),
    subItems: (subject.subItems || []).map((item, index) => ({ ...item, order: String(index + 1).padStart(2, '0') }))
  };
};

Page({
  data: {
    loading: true,
    error: '',
    tab: 'mine',
    dashboard: null,
    summary: null,
    subjectPills: [],
    selectedSubjectId: '',
    activeSubject: null,
    requests: [],
    peer: null,
    peerLoading: false,
    scoreSubject: null,
    scoreModalShow: false
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    if (!this.data.dashboard) {
      const cached = cache.get('scores');
      if (cached && cached.data) {
        try { this.applyScores(cached.data.dashboard, cached.data.requests); } catch (error) {}
      }
    }
    this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  refresh() { this.setData({ loading: true, error: '' }); this.load(); },
  onShareAppMessage() {
    return { title: '同窗进阶 · 我的成绩与目标', path: '/pages/scores/scores', imageUrl: '/assets/share-cover.png' };
  },
  applyScores(dashboard, requests) {
    const selectedId = this.data.selectedSubjectId || (dashboard.subjects[0] && dashboard.subjects[0].subjectId) || '';
    const active = dashboard.subjects.find(item => item.subjectId === selectedId) || dashboard.subjects[0];
    this.setData({
      loading: false,
      error: '',
      dashboard,
      summary: dashboard.summary,
      subjectPills: dashboard.subjects.map(item => ({ subjectId: item.subjectId, name: item.name, color: item.color })),
      selectedSubjectId: active ? active.subjectId : '',
      activeSubject: decorateSubject(active),
      requests: (requests || []).map(item => ({
        ...item,
        subjectName: item.subject && item.subject.name,
        fullScore: item.subject && item.subject.fullScore,
        createdText: fmt.date(item.createdAt, true),
        occurredText: fmt.date(item.occurredAt),
        sourceText: fmt.sourceName(item.source),
        statusText: fmt.statusName(item.status),
        statusTone: fmt.statusTone(item.status),
        canWithdraw: item.status === 'PENDING'
      }))
    });
  },
  async load() {
    this.setData({ error: '' });
    try {
      await getApp().ensureBootstrap();
      const [dashboard, requests] = await Promise.all([request('/api/dashboard'), request('/api/score-requests')]);
      cache.set('scores', { dashboard, requests });
      this.applyScores(dashboard, requests);
    } catch (error) {
      if (error.status !== 401) this.setData({ loading: false, error: error.message });
    }
  },
  switchTab(event) {
    const tab = event.currentTarget.dataset.tab;
    this.setData({ tab });
    if (tab === 'peer') this.loadPeer();
  },
  selectSubject(event) {
    const id = event.currentTarget.dataset.id;
    const subject = this.data.dashboard && this.data.dashboard.subjects.find(item => item.subjectId === id);
    this.setData({ selectedSubjectId: id, activeSubject: decorateSubject(subject) });
    if (this.data.tab === 'peer') this.loadPeer();
  },
  async loadPeer() {
    const { selectedSubjectId } = this.data;
    if (!selectedSubjectId) return;
    this.setData({ peerLoading: true, error: '' });
    try {
      const peer = await request(`/api/peer-comparison?subjectId=${encodeURIComponent(selectedSubjectId)}`);
      this.setData({
        peer: {
          ...peer,
          notice: peer.showAbsoluteScores ? '当前已获授权显示同口径绝对分；可在个人设置中随时关闭。' : '当前为进步视图，接口不会返回同伴绝对分。',
          rows: (peer.rows || []).map(row => ({
            ...row,
            percentText: row.comparable ? fmt.percent(row.scoreRate) : '',
            displayRateText: row.comparable ? fmt.percent(row.displayRate) : '',
            barWidth: Math.max(0, Math.min(100, Number(row.displayRate) || 0)),
            targetGapText: row.comparable ? `${fmt.score(row.targetGap)} 分` : '',
            lastWeekGapText: row.comparable ? `${fmt.score(row.lastWeekGap)} 分` : '',
            shrinkText: row.comparable ? (row.shrinkRate == null ? '—' : `${row.shrinkRate < 0 ? '▼' : '▲'} ${Math.abs(row.shrinkRate)}%`) : '',
            shrinkTone: row.shrinkRate != null && row.shrinkRate < 0 ? 'danger' : 'success'
          }))
        },
        peerLoading: false
      });
    } catch (error) {
      this.setData({ peerLoading: false, error: error.message });
    }
  },
  openScore() {
    if (!this.data.activeSubject) return;
    this.setData({ scoreSubject: this.data.activeSubject, scoreModalShow: true });
  },
  closeScore() { this.setData({ scoreModalShow: false }); },
  async onScoreSuccess() {
    this.setData({ scoreModalShow: false });
    wx.showToast({ title: '成绩已更新并生效', icon: 'success' });
    await this.load();
    if (this.data.tab === 'peer') this.loadPeer();
  },
  async withdraw(event) {
    const id = event.currentTarget.dataset.id;
    try {
      await request(`/api/score-requests/${id}/withdraw`, { method: 'POST' });
      wx.showToast({ title: '已撤回申请', icon: 'success' });
      await this.load();
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' });
    }
  },
  dismissError() { this.setData({ error: '' }); }
});
