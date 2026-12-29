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
  resetSessionState() {
    this.globalData.user = null;
    this.globalData.group = null;
    this.globalData.subjects = [];
    this.globalData.students = [];
    this.globalData.dashboard = null;
    this.globalData.notificationsUnread = 0;
    this._bootstrapAt = 0;
    this._bootstrapToken = '';
    this._bootstrapPromise = null;
    clearDownloadCache();
    cache.clear();
    this.updateNotificationBadge(0);
  },
  async loadBootstrap() {
    const token = getToken();
    const data = await request('/api/bootstrap');
    if (!token || getToken() !== token) {
      const error = new Error('登录状态已切换');
      error.code = 'STALE_SESSION';
      throw error;
    }
    if (data.user.role !== 'STUDENT') {
      clearToken();
      const error = new Error('小程序仅面向学生使用，管理端请访问网页');
      error.code = 'STUDENT_ONLY';
      throw error;
    }
    this._bootstrapToken = token;
    return this.applyBootstrap(data);
  },
  async ensureBootstrap(force = false) {
    const token = getToken();
    if (!token) return null;
    const fresh = this.globalData.user && this._bootstrapToken === token && Date.now() - (this._bootstrapAt || 0) < 30000;
    if (!force && fresh) return this.globalData;
    if (this._bootstrapPromise && this._bootstrapToken === token) return this._bootstrapPromise;
    this._bootstrapToken = token;
    const promise = this.loadBootstrap()
      .catch(error => {
        if (error.code === 'UNAUTHORIZED' || error.status === 401) clearToken();
        throw error;
      })
      .finally(() => {
        if (this._bootstrapPromise === promise) this._bootstrapPromise = null;
      });
    this._bootstrapPromise = promise;
    return promise;
  },
  setSession(token) {
    wx.setStorageSync('tc_token', token);
  },
  clearSession() {
    clearToken();
    this.resetSessionState();
    cache.remove('bootstrap');
    cache.remove('dashboard');
  }
});
