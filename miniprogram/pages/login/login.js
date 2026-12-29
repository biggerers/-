const { request, getToken, setToken, chooseWechatCode, config } = require('../../utils/request.js');

Page({
  data: {
    checking: true,
    mode: 'wechat',
    loading: false,
    error: '',
    bindTicket: '',
    account: '',
    password: '',
    showPassword: false,
    mockMode: config.wechatMock
  },
  onLoad() {
    this.bootstrap();
  },
  async bootstrap() {
    if (!getToken()) { this.setData({ checking: false }); return; }
    try {
      await getApp().ensureBootstrap(true);
      wx.switchTab({ url: '/pages/dashboard/dashboard' });
    } catch (error) {
      setToken('');
      this.setData({ checking: false, error: error.code === 'STUDENT_ONLY' ? '小程序仅面向学生使用，管理端请访问网页' : '' });
    }
  },
  async wechatLogin() {
    if (this.data.loading) return;
    this.setData({ loading: true, error: '' });
    try {
      const code = await chooseWechatCode();
      const result = await request('/api/auth/wechat/login', { method: 'POST', data: { code }, skipAuthRedirect: true });
      if (result.bound) {
        setToken(result.token);
        getApp().resetSessionState();
        await getApp().ensureBootstrap(true);
        wx.switchTab({ url: '/pages/dashboard/dashboard' });
        return;
      }
      this.setData({ bindTicket: result.bindTicket, mode: 'bind' });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
  onAccountInput(event) { this.setData({ account: event.detail.value, error: '' }); },
  onPasswordInput(event) { this.setData({ password: event.detail.value, error: '' }); },
  togglePassword() { this.setData({ showPassword: !this.data.showPassword }); },
  showAccountLogin() {
    if (this.data.loading) return;
    this.setData({ mode: 'account', error: '', password: '', showPassword: false });
  },
  async accountLogin() {
    if (this.data.loading) return;
    const { account, password } = this.data;
    if (!account.trim() || !password) { this.setData({ error: '请输入账号和密码' }); return; }
    this.setData({ loading: true, error: '' });
    try {
      const result = await request('/api/auth/login', { method: 'POST', data: { account: account.trim(), password }, skipAuthRedirect: true });
      if (!result.user || result.user.role !== 'STUDENT') {
        this.setData({ error: '小程序仅面向学生使用，管理端请访问网页' });
        return;
      }
      setToken(result.token);
      getApp().resetSessionState();
      await getApp().ensureBootstrap(true);
      wx.switchTab({ url: '/pages/dashboard/dashboard' });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
  async bindAndLogin() {
    if (this.data.loading) return;
    const { bindTicket, account, password } = this.data;
    if (!account.trim() || !password) { this.setData({ error: '请输入学号账号和密码' }); return; }
    this.setData({ loading: true, error: '' });
    try {
      const result = await request('/api/auth/wechat/bind', { method: 'POST', data: { ticket: bindTicket, account: account.trim(), password }, skipAuthRedirect: true });
      setToken(result.token);
      getApp().resetSessionState();
      await getApp().ensureBootstrap(true);
      wx.switchTab({ url: '/pages/dashboard/dashboard' });
    } catch (error) {
      if (error.code === 'WECHAT_TICKET_EXPIRED') this.setData({ mode: 'wechat', bindTicket: '', error: error.message });
      else this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  }
});
