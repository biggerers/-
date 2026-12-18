const { request, getToken } = require('../../utils/request.js');
const fmt = require('../../utils/format.js');

Page({
  data: { loading: true, error: '', entries: [] },
  async onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    await this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  refresh() { this.setData({ loading: true, error: '' }); this.load(); },
  async load() {
    this.setData({ error: '' });
    try {
      const result = await request('/api/changelog');
      const entries = ((result && result.entries) || []).map(item => ({
        ...item,
        dateText: fmt.date(item.committedAt, true),
        details: Array.isArray(item.details) ? item.details : []
      }));
      this.setData({ loading: false, entries });
      request('/api/changelog/seen', { method: 'POST' }).catch(() => {});
    } catch (error) {
      if (error.status !== 401) this.setData({ loading: false, error: error.message });
    }
  }
});
