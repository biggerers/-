const { request, getToken } = require('../../utils/request.js');

Page({
  data: {
    loading: true,
    user: null,
    group: null,
    subjects: []
  },
  async onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    try {
      const app = await getApp().ensureBootstrap(true);
      this.setData({ loading: false, user: app.user, group: app.group, subjects: app.subjects || [] });
    } catch (error) {
      if (error.status !== 401) { this.setData({ loading: false }); wx.showToast({ title: error.message, icon: 'none' }); }
    }
  },
  goReading() { wx.navigateTo({ url: '/pages/reading/reading' }); },
  goProjects() { wx.navigateTo({ url: '/pages/projects/projects' }); },
  goTopics() { wx.navigateTo({ url: '/pages/topics/topics' }); },
  goSettings() { wx.navigateTo({ url: '/pages/settings/settings' }); },
  goDashboard() { wx.switchTab({ url: '/pages/dashboard/dashboard' }); },
  goScores() { wx.switchTab({ url: '/pages/scores/scores' }); },
  logout() {
    wx.showModal({
      title: '退出登录',
      content: '确定退出当前账号吗？',
      success: async res => {
        if (!res.confirm) return;
        try { await request('/api/auth/logout', { method: 'POST' }); } catch (error) { /* 本地仍退出 */ }
        getApp().clearSession();
        wx.reLaunch({ url: '/pages/login/login' });
      }
    });
  }
});
