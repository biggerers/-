const { request, uploadFile, chooseWechatCode, getToken, config } = require('../../utils/request.js');

Page({
  data: {
    user: null,
    group: null,
    showAbsolute: true,
    oldPassword: '',
    newPassword: '',
    confirm: '',
    savingPassword: false,
    avatarSaving: false,
    wechatBusy: false,
    wechatMock: config.wechatMock
  },
  async onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    try {
      const app = await getApp().ensureBootstrap(true);
      this.setData({ user: app.user, group: app.group, showAbsolute: app.user.showAbsoluteScores !== false });
    } catch (error) {
      if (error.status !== 401) wx.showToast({ title: error.message, icon: 'none' });
    }
  },
  async toggleAbsolute(event) {
    const value = event.detail.value;
    this.setData({ showAbsolute: value });
    try {
      const result = await request('/api/me/preferences', { method: 'PATCH', data: { showAbsoluteScores: value } });
      getApp().globalData.user = result.user;
      this.setData({ user: result.user });
      wx.showToast({ title: value ? '已开启绝对分展示' : '已切换为仅看进步', icon: 'none' });
    } catch (error) {
      this.setData({ showAbsolute: !value });
      wx.showToast({ title: error.message, icon: 'none' });
    }
  },
  chooseAvatar() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: async res => {
        const filePath = res.tempFiles[0] && res.tempFiles[0].tempFilePath;
        if (!filePath) return;
        this.setData({ avatarSaving: true });
        try {
          const user = await uploadFile('/api/me/avatar', { filePath, name: 'avatar' });
          getApp().globalData.user = user;
          this.setData({ user });
          wx.showToast({ title: '头像已更新', icon: 'success' });
        } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
        finally { this.setData({ avatarSaving: false }); }
      }
    });
  },
  resetAvatar() {
    wx.showModal({
      title: '恢复默认头像',
      content: '确定恢复为默认头像吗？',
      success: async res => {
        if (!res.confirm) return;
        this.setData({ avatarSaving: true });
        try {
          const user = await request('/api/me/avatar', { method: 'DELETE' });
          getApp().globalData.user = user;
          this.setData({ user });
          wx.showToast({ title: '已恢复默认头像', icon: 'success' });
        } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
        finally { this.setData({ avatarSaving: false }); }
      }
    });
  },
  onOldPassword(event) { this.setData({ oldPassword: event.detail.value }); },
  onNewPassword(event) { this.setData({ newPassword: event.detail.value }); },
  onConfirm(event) { this.setData({ confirm: event.detail.value }); },
  async changePassword() {
    if (this.data.savingPassword) return;
    const { oldPassword, newPassword, confirm } = this.data;
    if (!oldPassword || !newPassword) { wx.showToast({ title: '请填写当前密码和新密码', icon: 'none' }); return; }
    if (newPassword !== confirm) { wx.showToast({ title: '两次输入的新密码不一致', icon: 'none' }); return; }
    this.setData({ savingPassword: true });
    try {
      const result = await request('/api/auth/password', { method: 'POST', data: { oldPassword, newPassword, confirm } });
      this.setData({ oldPassword: '', newPassword: '', confirm: '' });
      wx.showToast({ title: result.message || '密码已更新', icon: 'none' });
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
    finally { this.setData({ savingPassword: false }); }
  },
  async bindWechat() {
    if (this.data.wechatBusy) return;
    this.setData({ wechatBusy: true });
    try {
      const code = await chooseWechatCode();
      const result = await request('/api/me/wechat/bind', { method: 'POST', data: { code } });
      getApp().globalData.user = result.user;
      this.setData({ user: result.user });
      wx.showToast({ title: result.message || '微信已绑定', icon: 'success' });
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
    finally { this.setData({ wechatBusy: false }); }
  },
  unbindWechat() {
    wx.showModal({
      title: '解绑微信',
      content: '解绑后将无法使用该微信一键登录，确定继续吗？',
      success: async res => {
        if (!res.confirm) return;
        this.setData({ wechatBusy: true });
        try {
          const result = await request('/api/me/wechat', { method: 'DELETE' });
          getApp().globalData.user = result.user;
          this.setData({ user: result.user });
          wx.showToast({ title: result.message || '微信已解绑', icon: 'success' });
        } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
        finally { this.setData({ wechatBusy: false }); }
      }
    });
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
