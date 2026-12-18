const config = require('./utils/config.js');
const cache = require('./utils/cache.js');
const { request, getToken, clearToken, clearDownloadCache } = require('./utils/request.js');

App({
  globalData: {
    user: null,
    group: null,
    subjects: [],
    students: [],
    dashboard: null,
    notificationsUnread: 0,
    networkConnected: true
  },
  onLaunch() {
    this.globalData.config = config;
    try {
      wx.getNetworkType({ success: res => { this.globalData.networkConnected = res.networkType !== 'none'; } });
      wx.onNetworkStatusChange(res => { this.globalData.networkConnected = res.isConnected; });
    } catch (error) {}
    const cached = cache.get('bootstrap');
    if (cached && cached.data) Object.assign(this.globalData, cached.data);
    if (getToken()) this.ensureBootstrap().catch(() => {});
  },
  applyBootstrap(data) {
    Object.assign(this.globalData, {
      user: data.user,
      group: data.group,
      subjects: data.subjects || [],
      students: data.students || [],
      notificationsUnread: Number(data.notificationsUnread || 0)
    });
    this._bootstrapAt = Date.now();
    cache.set('bootstrap', {
      user: this.globalData.user,
      group: this.globalData.group,
      subjects: this.globalData.subjects,
      students: this.globalData.students,
      notificationsUnread: this.globalData.notificationsUnread
    });
    this.updateNotificationBadge(this.globalData.notificationsUnread);
    return this.globalData;
  },
  updateNotificationBadge(count) {
    const value = Number(count || 0);
    this.globalData.notificationsUnread = value;
    try {
      if (value > 0) wx.setTabBarBadge({ index: 4, text: value > 99 ? '99+' : String(value), fail: () => {} });
      else wx.removeTabBarBadge({ index: 4, fail: () => {} });
    } catch (error) {}
  },
  async loadBootstrap() {
    const data = await request('/api/bootstrap');
    if (data.user.role !== 'STUDENT') {
      clearToken();
      const error = new Error('小程序仅面向学生使用，管理端请访问网页');
      error.code = 'STUDENT_ONLY';
      throw error;
    }
    return this.applyBootstrap(data);
  },
  async ensureBootstrap(force = false) {
    if (!getToken()) return null;
    const fresh = this.globalData.user && Date.now() - (this._bootstrapAt || 0) < 30000;
    if (!force && fresh) return this.globalData;
    if (this._bootstrapPromise) return this._bootstrapPromise;
    this._bootstrapPromise = this.loadBootstrap()
      .catch(error => {
        if (error.code === 'UNAUTHORIZED' || error.status === 401) clearToken();
        throw error;
      })
      .finally(() => { this._bootstrapPromise = null; });
    return this._bootstrapPromise;
  },
  setSession(token) {
    wx.setStorageSync('tc_token', token);
  },
  clearSession() {
    clearToken();
    clearDownloadCache();
    this.globalData.user = null;
    this.globalData.dashboard = null;
    this.globalData.notificationsUnread = 0;
    this._bootstrapAt = 0;
    this.updateNotificationBadge(0);
    cache.remove('bootstrap');
    cache.remove('dashboard');
  }
});
