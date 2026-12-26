const { request, getToken } = require('../../utils/request.js');
const fmt = require('../../utils/format.js');
const { haptic, toast } = require('../../utils/ui.js');
const subscribe = require('../../utils/subscribe.js');

const TYPE_ICON = {
  like: { name: 'like', tone: 'red' },
  comment: { name: 'comment', tone: 'teal' },
  reply: { name: 'comment', tone: 'teal' },
  feedback: { name: 'feedback', tone: 'warm' },
  score: { name: 'chart', tone: 'blue' },
  activity: { name: 'calendar', tone: 'teal' },
  peerQuestion: { name: 'question', tone: 'teal' },
  peerQuestionAnswer: { name: 'question', tone: 'warm' }
};

Page({
  data: {
    loading: true,
    error: '',
    items: [],
    unreadCount: 0,
    hasSubscribe: subscribe.hasTemplates(),
    subscribing: false
  },
  async onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    await this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  async load() {
    this.setData({ error: '' });
    try {
      const result = await request('/api/notifications');
      const items = ((result && result.items) || []).map(item => ({
        ...item,
        dateText: fmt.date(item.createdAt, true),
        unread: !item.readAt,
        icon: TYPE_ICON[item.type] || { name: 'feedback', tone: 'gray' }
      }));
      const unreadCount = Number((result && result.unreadCount) || 0);
      this.setData({ loading: false, items, unreadCount });
      getApp().updateNotificationBadge(unreadCount);
    } catch (error) {
      if (error.status !== 401) this.setData({ loading: false, error: error.message });
    }
  },
  refresh() { this.setData({ loading: true, error: '' }); this.load(); },
  async markRead(ids) {
    try {
      const result = await request('/api/notifications/read', { method: 'POST', data: { ids } });
      const unreadCount = Number(result && result.unreadCount != null ? result.unreadCount : this.data.unreadCount);
      const setId = new Set(ids || []);
      const items = this.data.items.map(item => (!ids || setId.has(item.id)) ? { ...item, readAt: item.readAt || new Date().toISOString(), unread: false } : item);
      this.setData({ items, unreadCount });
      getApp().updateNotificationBadge(unreadCount);
    } catch (error) { toast(error.message); }
  },
  async markAllRead() {
    if (!this.data.unreadCount) return;
    haptic();
    await this.markRead();
  },
  async openItem(event) {
    const id = event.currentTarget.dataset.id;
    const item = this.data.items.find(row => row.id === id);
    if (!item) return;
    if (item.unread) await this.markRead([item.id]);
    const type = item.targetType;
    if (type === 'task') wx.switchTab({ url: '/pages/tasks/tasks' });
    else if (type === 'sport') wx.navigateTo({ url: '/pages/sports/sports' });
    else if (type === 'book') wx.navigateTo({ url: '/pages/reading/reading' });
    else if (type === 'project') wx.navigateTo({ url: '/pages/projects/projects' });
    else if (type === 'activity') wx.switchTab({ url: '/pages/activities/activities' });
    else if (type === 'score') wx.navigateTo({ url: '/pages/scores/scores' });
    else if (type === 'peerQuestion') {
      if (item.targetId) {
        const app = getApp();
        if (app && app.globalData) app.globalData.openQuestionId = item.targetId;
      }
      wx.switchTab({ url: '/pages/questions/questions' });
    }
  },
  async requestSubscribe() {
    if (this.data.subscribing) return;
    this.setData({ subscribing: true });
    const result = await subscribe.requestSubscribe(['interaction', 'score']);
    this.setData({ subscribing: false });
    if (!result.supported) { toast('微信提醒尚未配置，站内消息仍会正常提醒'); return; }
    if (result.accepted.length) { haptic(); toast('微信提醒已开启'); }
    else toast('未开启微信提醒，可稍后重试');
  }
});
