const config = require('./utils/config.js');
const { request, getToken, clearToken } = require('./utils/request.js');

App({
  globalData: {
    user: null,
    group: null,
    subjects: [],
    students: [],
    dashboard: null,
    changelog: null
  },
  onLaunch() {
    this.globalData.config = config;
  },
  async loadBootstrap() {
    const data = await request('/api/bootstrap');
    if (data.user.role !== 'STUDENT') {
      clearToken();
      const error = new Error('小程序仅面向学生使用，管理端请访问网页');
      error.code = 'STUDENT_ONLY';
      throw error;
    }
    Object.assign(this.globalData, {
      user: data.user,
      group: data.group,
      subjects: data.subjects,
      students: data.students,
      dashboard: data.dashboard
    });
    return data;
  },
  async ensureBootstrap(force = false) {
    if (!getToken()) return null;
    if (!force && this.globalData.user) return this.globalData;
    try {
      await this.loadBootstrap();
      return this.globalData;
    } catch (error) {
      if (error.code === 'UNAUTHORIZED' || error.status === 401) clearToken();
      throw error;
    }
  },
  setSession(token) {
    wx.setStorageSync('tc_token', token);
  },
  clearSession() {
    clearToken();
    this.globalData.user = null;
    this.globalData.dashboard = null;
  }
});
