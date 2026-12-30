const { request, uploadFile, getToken } = require('../../utils/request.js');
const cache = require('../../utils/cache.js');
const { haptic, toast } = require('../../utils/ui.js');
const { isTestAccount } = require('../../utils/access.js');
const fmt = require('../../utils/format.js');

const VOICE_LIMITS = { title: 60, description: 1000, answer: 1000 };
const joinVoiceText = (current, addition) => {
  const left = String(current || '').trim();
  const right = String(addition || '').trim();
  if (!right) return left;
  if (!left) return right;
  const needsSpace = /[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(right);
  return `${left}${needsSpace ? ' ' : ''}${right}`;
};

const decorateQuestion = (question, meId) => {
  const answers = (question.answers || []).map(answer => ({
    ...answer,
    mine: Boolean(answer.user && answer.user.id === meId),
    accepted: Boolean(answer.accepted),
    dateText: fmt.date(answer.createdAt, true)
  }));
  const acceptedAnswer = answers.find(answer => answer.accepted) || null;
  return {
    ...question,
    answers,
    acceptedAnswer,
    answerCount: answers.length,
    solved: Boolean(question.acceptedAnswerId),
    isMine: Boolean(question.author && question.author.id === meId),
    dateText: fmt.date(question.createdAt),
    updatedText: fmt.date(question.updatedAt || question.createdAt, true)
  };
};

Page({
  data: {
    loading: true,
    error: '',
    me: null,
    questions: [],
    tabs: [],
    tab: 'all',
    visibleQuestions: [],
    selectedId: '',
    selected: null,
    isTestViewer: false,
    composer: false,
    form: { title: '', description: '' },
    formError: '',
    publishing: false,
    answerDraft: '',
    answerError: '',
    answerBusy: false,
    voiceTarget: '',
    voiceRecording: false,
    voiceBusy: false,
    voicePartial: ''
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    const app = getApp();
    const pendingId = app && app.globalData && app.globalData.openQuestionId;
    if (pendingId) {
      if (app.globalData) app.globalData.openQuestionId = '';
      if (!this._loaded) {
        const cached = cache.get('questions');
        if (cached && cached.data && cached.data.me && Array.isArray(cached.data.questions)) {
          this.setData({ me: cached.data.me, loading: false });
          this.applyQuestionData(cached.data.questions, pendingId);
        }
      }
      this.load(pendingId);
      return;
    }
    if (!this._loaded) {
      const cached = cache.get('questions');
      if (cached && cached.data && cached.data.me && Array.isArray(cached.data.questions)) {
        this.setData({ me: cached.data.me, loading: false });
        this.applyQuestionData(cached.data.questions, '');
      }
    }
    this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  onHide() { this.cancelVoice(); },
  onUnload() { this.cancelVoice(); },
  onShareAppMessage() {
    return { title: '同窗问题 · 把没解决好的问题抛出来，一起想办法', path: '/pages/questions/questions', imageUrl: '/assets/share-cover.png' };
  },
  refresh() { this.setData({ loading: true, error: '' }); this.load(); },
  async load(keepSelectedId) {
    const selectedId = keepSelectedId === undefined ? this.data.selectedId : keepSelectedId;
    this.setData({ error: '' });
    try {
      const app = getApp();
      await app.ensureBootstrap();
      const me = app.globalData.user;
      const questions = await request('/api/peer-questions');
      this._loaded = true;
      cache.set('questions', { me, questions });
      this.setData({ loading: false, me });
      this.applyQuestionData(questions, selectedId);
    } catch (error) {
      if (error.status !== 401) this.setData({ loading: false, error: error.message });
    }
  },
  applyQuestionData(rawQuestions, keepSelectedId) {
    const meId = this.data.me && this.data.me.id;
    const isTestViewer = isTestAccount(this.data.me);
    const questions = (rawQuestions || []).map(question => decorateQuestion(question, meId));
    const tabs = [
      { key: 'all', label: '全部', count: questions.length },
      { key: 'open', label: '待解答', count: questions.filter(item => !item.solved).length },
      { key: 'solved', label: '已解决', count: questions.filter(item => item.solved).length }
    ];
    let tab = this.data.tab;
    if (!tabs.some(item => item.key === tab)) tab = 'all';
    const visibleQuestions = questions.filter(item => tab === 'all' || (tab === 'open' ? !item.solved : item.solved));
    const selected = keepSelectedId ? (questions.find(item => item.id === keepSelectedId) || null) : null;
    this.setData({
      questions, tabs, tab, visibleQuestions, isTestViewer,
      selected,
      selectedId: selected ? selected.id : '',
      answerError: selected ? this.data.answerError : ''
    });
  },
  switchTab(event) {
    const tab = event.currentTarget.dataset.key;
    if (!tab || tab === this.data.tab) return;
    haptic();
    const visibleQuestions = (this.data.questions || []).filter(item => tab === 'all' || (tab === 'open' ? !item.solved : item.solved));
    this.setData({ tab, visibleQuestions });
  },
  openComposer() {
    if (this.data.isTestViewer) return;
    haptic();
    this.cancelVoice();
    this.setData({ composer: true, form: { title: '', description: '' }, formError: '' });
  },
  closeComposer() {
    if (this.data.publishing) return;
    this.cancelVoice();
    this.setData({ composer: false, formError: '' });
  },
  initVoiceManager() {
    if (this._voiceManager !== undefined) return this._voiceManager;
    if (typeof wx.getRecorderManager !== 'function') { this._voiceManager = null; return null; }
    const manager = wx.getRecorderManager();
    manager.onStart(() => {
      if (this._voiceDiscard) {
        try { manager.stop(); } catch (error) {}
        return;
      }
      this.setData({ voiceRecording: true, voiceBusy: false, voicePartial: '' });
    });
    manager.onStop(res => {
      const discard = Boolean(this._voiceDiscard);
      this._voiceDiscard = false;
      const target = this.data.voiceTarget;
      const tempFilePath = res && res.tempFilePath;
      if (discard) {
        this.setData({ voiceRecording: false, voiceBusy: false, voicePartial: '', voiceTarget: '' });
        return;
      }
      if (!tempFilePath) {
        this.setData({ voiceRecording: false, voiceBusy: false, voicePartial: '', voiceTarget: '' });
        toast('语音识别失败，请重试');
        return;
      }
      this.setData({ voiceRecording: false, voiceBusy: true, voicePartial: '' });
      this.recognizeVoiceFile(tempFilePath, target);
    });
    manager.onError(res => {
      const discard = Boolean(this._voiceDiscard);
      this._voiceDiscard = false;
      this.setData({ voiceRecording: false, voiceBusy: false, voicePartial: '', voiceTarget: '' });
      if (discard) return;
      const message = String((res && res.errMsg) || '');
      toast(/auth|permission|deny/i.test(message) ? '请允许使用麦克风权限' : '语音输入启动失败，请重试');
    });
    this._voiceManager = manager;
    return manager;
  },
  async recognizeVoiceFile(filePath, target) {
    const requestId = (this._voiceRequestId = (this._voiceRequestId || 0) + 1);
    try {
      const result = await uploadFile('/api/speech/recognize', { filePath, name: 'file', timeout: 40000 });
      if (requestId !== this._voiceRequestId) return;
      const text = String((result && result.text) || '').trim();
      this.setData({ voiceRecording: false, voiceBusy: false, voicePartial: '', voiceTarget: '' });
      if (!text) { toast('没有听清，请再说一次'); return; }
      this.applyVoiceText(target, text);
    } catch (error) {
      if (requestId !== this._voiceRequestId) return;
      this.setData({ voiceRecording: false, voiceBusy: false, voicePartial: '', voiceTarget: '' });
      toast((error && error.message) || '语音识别失败，请重试');
    }
  },
  ensureRecordPermission() {
    return new Promise((resolve, reject) => {
      wx.getSetting({
        success: res => {
          const status = res.authSetting ? res.authSetting['scope.record'] : undefined;
          if (status === true) { resolve(); return; }
          if (status === false) {
            wx.showModal({
              title: '需要麦克风权限',
              content: '请在设置中允许使用麦克风',
              confirmText: '去设置',
              success: modal => {
                if (!modal.confirm) { reject(new Error('denied')); return; }
                wx.openSetting({
                  success: setting => {
                    if (setting.authSetting && setting.authSetting['scope.record']) resolve();
                    else reject(new Error('denied'));
                  },
                  fail: () => reject(new Error('denied'))
                });
              },
              fail: () => reject(new Error('denied'))
            });
            return;
          }
          wx.authorize({ scope: 'scope.record', success: () => resolve(), fail: () => reject(new Error('denied')) });
        },
        fail: () => reject(new Error('failed'))
      });
    });
  },
  async toggleVoice(event) {
    if (this.data.isTestViewer) return;
    const target = event.currentTarget.dataset.target;
    if (!target) return;
    if (this.data.voiceRecording) {
      if (this.data.voiceTarget === target) this.stopVoice();
      return;
    }
    if (this.data.voiceBusy || this.data.publishing || this.data.answerBusy) return;
    const manager = this.initVoiceManager();
    if (!manager) { toast('语音输入暂不可用，请稍后重试'); return; }
    try {
      await this.ensureRecordPermission();
    } catch (error) {
      toast(error.message === 'denied' ? '请允许使用麦克风权限' : '无法使用麦克风');
      return;
    }
    if (this.data.voiceRecording || this.data.voiceBusy) return;
    haptic();
    this._voiceDiscard = false;
    this.setData({ voiceTarget: target, voiceBusy: true, voiceRecording: false, voicePartial: '' });
    try {
      manager.start({ duration: 60000, sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000, format: 'mp3' });
    } catch (error) {
      this.setData({ voiceTarget: '', voiceBusy: false, voiceRecording: false, voicePartial: '' });
      toast('语音识别启动失败，请重试');
    }
  },
  stopVoice() {
    const manager = this._voiceManager;
    if (!this.data.voiceRecording || !manager) {
      if (this.data.voiceRecording) this.setData({ voiceRecording: false });
      return;
    }
    haptic();
    this.setData({ voiceRecording: false, voiceBusy: true });
    try {
      manager.stop();
    } catch (error) {
      this.setData({ voiceBusy: false, voiceTarget: '', voicePartial: '' });
      toast('语音识别失败，请重试');
    }
  },
  cancelVoice() {
    const manager = this._voiceManager;
    const active = this.data.voiceRecording || this.data.voiceBusy;
    if (!active) return;
    this._voiceDiscard = true;
    this._voiceRequestId = (this._voiceRequestId || 0) + 1;
    if (manager && this.data.voiceRecording) {
      try { manager.stop(); } catch (error) {}
    }
    this.setData({ voiceRecording: false, voiceBusy: false, voicePartial: '', voiceTarget: '' });
  },
  clearVoiceField(event) {
    const target = event.currentTarget.dataset.target;
    if (!target) return;
    if (this.data.voiceTarget === target) this.cancelVoice();
    if (target === 'title') this.setData({ 'form.title': '', formError: '' });
    else if (target === 'description') this.setData({ 'form.description': '', formError: '' });
    else if (target === 'answer') this.setData({ answerDraft: '', answerError: '' });
  },
  applyVoiceText(target, rawText) {
    const text = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (!target || !text) return;
    haptic();
    if (target === 'title') {
      const current = String(this.data.form.title || '').trim();
      const next = joinVoiceText(current, text).slice(0, VOICE_LIMITS.title);
      this.setData({ 'form.title': next, formError: '' });
      return;
    }
    if (target === 'description') {
      const current = String(this.data.form.description || '').trim();
      const next = (current ? `${current}\n${text}` : text).slice(0, VOICE_LIMITS.description);
      this.setData({ 'form.description': next, formError: '' });
      return;
    }
    if (target === 'answer') {
      const current = String(this.data.answerDraft || '').trim();
      const next = (current ? `${current}\n${text}` : text).slice(0, VOICE_LIMITS.answer);
      this.setData({ answerDraft: next, answerError: '' });
    }
  },
  async submitQuestion() {
    if (this.data.publishing || this.data.isTestViewer) return;
    if (this.data.voiceRecording || this.data.voiceBusy) { toast('请先结束语音输入'); return; }
    const title = this.data.form.title.trim();
    const description = this.data.form.description.trim();
    if (!title) { this.setData({ formError: '请用一句话概括你的问题' }); return; }
    if (!description) { this.setData({ formError: '请描述具体情况，同伴才好帮你出主意' }); return; }
    this.setData({ publishing: true, formError: '' });
    try {
      await request('/api/peer-questions', { method: 'POST', data: { title, description } });
      haptic();
      this.setData({ composer: false, form: { title: '', description: '' }, formError: '' });
      toast('问题已发布，等待同伴解答', 'success');
      await this.load('');
    } catch (error) {
      this.setData({ formError: error.message });
    } finally {
      this.setData({ publishing: false });
    }
  },
  openDetail(event) {
    const id = event.currentTarget.dataset.id;
    const selected = (this.data.questions || []).find(item => item.id === id);
    if (!selected) return;
    haptic();
    this.cancelVoice();
    this.setData({ selected, selectedId: id, answerDraft: '', answerError: '' });
  },
  closeDetail() {
    if (this.data.answerBusy) return;
    this.cancelVoice();
    this.setData({ selected: null, selectedId: '', answerDraft: '', answerError: '' });
  },
  async submitAnswer() {
    if (this.data.answerBusy || this.data.isTestViewer) return;
    if (this.data.voiceRecording || this.data.voiceBusy) { toast('请先结束语音输入'); return; }
    const selected = this.data.selected;
    if (!selected) return;
    const content = this.data.answerDraft.trim();
    if (!content) { this.setData({ answerError: '写下你的思路或做法，哪怕只是一句提醒' }); return; }
    this.setData({ answerBusy: true, answerError: '' });
    try {
      await request(`/api/peer-questions/${selected.id}/answers`, { method: 'POST', data: { content } });
      haptic();
      this.setData({ answerDraft: '' });
      toast('解答已发布，谢谢你的帮忙', 'success');
      await this.load(selected.id);
    } catch (error) {
      this.setData({ answerError: error.message });
    } finally {
      this.setData({ answerBusy: false });
    }
  },
  async feedbackAnswer(event) {
    if (this._actionBusy) return;
    const selected = this.data.selected;
    const answerId = event.currentTarget.dataset.answerId;
    const rawUseful = event.currentTarget.dataset.useful;
    const useful = rawUseful === true || rawUseful === 1 || rawUseful === '1' || rawUseful === 'true';
    if (!selected || !answerId) return;
    this._actionBusy = true;
    haptic();
    try {
      const result = await request(`/api/peer-questions/${selected.id}/answers/${answerId}/feedback`, { method: 'POST', data: { useful } });
      const updated = result && (result.answers || []).find(item => item.id === answerId);
      if (updated && updated.myFeedback === true) toast('已标记为有用', 'success');
      else if (updated && updated.myFeedback === false) toast('已标记为无用');
      else toast('已取消反馈');
      await this.load(selected.id);
    } catch (error) {
      toast(error.message);
    } finally { this._actionBusy = false; }
  },
  async acceptAnswer(event) {
    if (this._actionBusy) return;
    const selected = this.data.selected;
    const answerId = event.currentTarget.dataset.answerId;
    if (!selected || !answerId) return;
    this._actionBusy = true;
    haptic();
    try {
      const result = await request(`/api/peer-questions/${selected.id}/answers/${answerId}/accept`, { method: 'POST' });
      toast(result && result.solved ? '已采纳，这个问题解决了' : '已取消采纳', 'success');
      await this.load(selected.id);
    } catch (error) {
      toast(error.message);
    } finally { this._actionBusy = false; }
  },
  removeAnswer(event) {
    const selected = this.data.selected;
    const answerId = event.currentTarget.dataset.answerId;
    if (!selected || !answerId || this._actionBusy) return;
    wx.showModal({
      title: '删除解答',
      content: '确定删除这条解答吗？',
      confirmColor: '#c65353',
      success: async res => {
        if (!res.confirm) return;
        this._actionBusy = true;
        try {
          await request(`/api/peer-questions/${selected.id}/answers/${answerId}`, { method: 'DELETE' });
          haptic();
          toast('解答已删除', 'success');
          await this.load(selected.id);
        } catch (error) { toast(error.message); } finally { this._actionBusy = false; }
      }
    });
  },
  removeQuestion() {
    const selected = this.data.selected;
    if (!selected || this._actionBusy) return;
    wx.showModal({
      title: '删除问题',
      content: '问题下的所有解答也会一并删除，确定删除吗？',
      confirmColor: '#c65353',
      success: async res => {
        if (!res.confirm) return;
        this._actionBusy = true;
        try {
          await request(`/api/peer-questions/${selected.id}`, { method: 'DELETE' });
          haptic();
          this.setData({ selected: null, selectedId: '', answerDraft: '', answerError: '' });
          toast('问题已删除', 'success');
          await this.load('');
        } catch (error) { toast(error.message); } finally { this._actionBusy = false; }
      }
    });
  },
  noop() {}
});
