const { request, clearDownloadCache, getToken } = require('../../utils/request.js');
const cache = require('../../utils/cache.js');
const { haptic, toast } = require('../../utils/ui.js');

Page({
  data: {
    loading: true,
    error: '',
    user: null,
    group: null,
    subjects: [],
    unreadCount: 0
  },
  async onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    const app = getApp();
    if (app.globalData.user) {
      this.setData({ loading: false, user: app.globalData.user, group: app.globalData.group, subjects: app.globalData.subjects || [] });
    }
    await this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  refresh() { this.setData({ loading: true, error: '' }); this.load(); },
  onShareAppMessage() {
    const name = this.data.user ? this.data.user.displayName : '我';
    return { title: `${name} 邀请你一起同窗进阶`, path: '/pages/login/login', imageUrl: '/assets/share-cover.png' };
  },
  async load() {
    this.setData({ error: '' });
    try {
      const app = getApp();
      const [appData, notif] = await Promise.all([app.ensureBootstrap(), request('/api/notifications')]);
      const unreadCount = Number((notif && notif.unreadCount) || 0);
      app.updateNotificationBadge(unreadCount);
      this.setData({ loading: false, user: appData.user, group: appData.group, subjects: appData.subjects || [], unreadCount });
    } catch (error) {
      if (error.status === 401) return;
      const app = getApp();
      if (app.globalData.user) {
        this.setData({ loading: false, user: app.globalData.user, group: app.globalData.group, subjects: app.globalData.subjects || [] });
      } else {
        this.setData({ loading: false, error: error.message });
      }
    }
  },
  goNotifications() { wx.navigateTo({ url: '/pages/notifications/notifications' }); },
  goScores() { wx.navigateTo({ url: '/pages/scores/scores' }); },
  goProjects() { wx.navigateTo({ url: '/pages/projects/projects' }); },
  goQuestions() { wx.navigateTo({ url: '/pages/questions/questions' }); },
  goSports() { wx.navigateTo({ url: '/pages/sports/sports' }); },
  goTopics() { wx.navigateTo({ url: '/pages/topics/topics' }); },
  goSettings() { wx.navigateTo({ url: '/pages/settings/settings' }); },
  goHelp() { wx.navigateTo({ url: '/pages/help/help' }); },
  goChangelog() { wx.navigateTo({ url: '/pages/changelog/changelog' }); },
  clearCache() {
    cache.clear();
    clearDownloadCache();
    haptic();
    toast('缓存已清除', 'success');
  },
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
