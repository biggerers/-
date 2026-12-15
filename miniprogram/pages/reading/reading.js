const { request, uploadFile, downloadFile, getToken } = require('../../utils/request.js');
const fmt = require('../../utils/format.js');

const categories = ['心理成长', '文学艺术', '科学科普', '思维方法', '社会科学', '自我提升', '其他'];

Page({
  data: {
    loading: true,
    me: null,
    books: [],
    tab: 'mine',
    tabs: [],
    visibleBooks: [],
    expanded: {},
    drafts: {},
    coverMap: {},
    editor: false,
    editorMode: 'create',
    editingBookId: '',
    form: { title: '', author: '', category: '心理成长', recommendation: '' },
    categories,
    categoryIndex: 0,
    coverFile: '',
    coverPreview: '',
    removeCover: false,
    saving: false
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    this.load();
  },
  async load() {
    try {
      const app = getApp();
      await app.ensureBootstrap(true);
      const me = app.globalData.user;
      const books = await request('/api/books');
      this.setData({ loading: false, me });
      this.applyBooks(books);
      this.loadCovers(books);
    } catch (error) {
      if (error.status !== 401) { this.setData({ loading: false }); wx.showToast({ title: error.message, icon: 'none' }); }
    }
  },
  applyBooks(rawBooks) {
    const { me } = this.data;
    const { coverMap, expanded } = this.data;
    const books = (rawBooks || []).map(book => ({
      ...book,
      mine: Boolean(book.owner && book.owner.id === me.id),
      sourceLabel: book.source === 'ADMIN' ? '管理员推荐' : '学生分享',
      sourceTone: book.source === 'ADMIN' ? 'success' : 'blue',
      dateText: fmt.date(book.createdAt),
      coverSrc: coverMap[book.id] || '',
      expanded: Boolean(expanded[book.id]),
      comments: (book.comments || []).map(comment => ({ ...comment, dateText: fmt.date(comment.createdAt, true) }))
    }));
    const myBooks = books.filter(book => book.mine);
    const studentBooks = books.filter(book => book.source === 'STUDENT');
    const partnerBooks = studentBooks.filter(book => !book.mine);
    const adminBooks = books.filter(book => book.source === 'ADMIN');
    const tabs = [
      { key: 'mine', label: '我分享的书', count: myBooks.length },
      { key: 'partners', label: '伙伴分享', count: partnerBooks.length },
      { key: 'admin', label: '管理员推荐', count: adminBooks.length }
    ];
    let tab = this.data.tab;
    if (!tabs.some(item => item.key === tab)) tab = 'mine';
    const visibleBooks = tab === 'mine' ? myBooks : tab === 'partners' ? partnerBooks : adminBooks;
    this.setData({ books, tabs, tab, visibleBooks });
  },
  async loadCovers(rawBooks) {
    const { books, coverMap } = this.data;
    let changed = false;
    const nextMap = { ...coverMap };
    for (const book of rawBooks || []) {
      if (!book.coverUrl || nextMap[book.id]) continue;
      try {
        const path = await downloadFile(book.coverUrl);
        nextMap[book.id] = path;
        changed = true;
      } catch (error) { /* 封面加载失败保留占位 */ }
    }
    if (changed) {
      this.setData({ coverMap: nextMap, books: books.map(book => ({ ...book, coverSrc: nextMap[book.id] || '' })), visibleBooks: this.data.visibleBooks.map(book => ({ ...book, coverSrc: nextMap[book.id] || '' })) });
    }
  },
  switchTab(event) {
    const tab = event.currentTarget.dataset.key;
    this.setData({ tab });
    this.applyBooks(this.data.books);
  },
  toggleComments(event) {
    const id = event.currentTarget.dataset.id;
    const expanded = { ...this.data.expanded, [id]: !this.data.expanded[id] };
    this.setData({ expanded });
    const books = this.data.books.map(book => book.id === id ? { ...book, expanded: !book.expanded } : book);
    this.setData({ books });
    this.applyBooks(books);
  },
  onCommentInput(event) {
    const id = event.currentTarget.dataset.id;
    this.setData({ drafts: { ...this.data.drafts, [id]: event.detail.value } });
  },
  async submitComment(event) {
    const id = event.currentTarget.dataset.id;
    const content = (this.data.drafts[id] || '').trim();
    if (!content) { wx.showToast({ title: '请先写点评内容', icon: 'none' }); return; }
    try {
      await request(`/api/books/${id}/comments`, { method: 'POST', data: { content } });
      this.setData({ drafts: { ...this.data.drafts, [id]: '' } });
      wx.showToast({ title: '点评已发表', icon: 'success' });
      await this.load();
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
  },
  async likeBook(event) {
    const id = event.currentTarget.dataset.id;
    try {
      const result = await request(`/api/books/${id}/like`, { method: 'POST' });
      wx.showToast({ title: result.likedByMe ? '已点赞' : '已撤回点赞', icon: 'none' });
      await this.load();
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
  },
  openCreate() {
    this.setData({ editor: true, editorMode: 'create', editingBookId: '', form: { title: '', author: '', category: '心理成长', recommendation: '' }, categoryIndex: 0, coverFile: '', coverPreview: '', removeCover: false });
  },
  openEdit(event) {
    const id = event.currentTarget.dataset.id;
    const book = this.data.books.find(item => item.id === id);
    if (!book) return;
    const index = Math.max(0, categories.indexOf(book.category || '其他'));
    this.setData({
      editor: true, editorMode: 'edit', editingBookId: id,
      form: { title: book.title, author: book.author, category: categories[index], recommendation: book.recommendation },
      categoryIndex: index, coverFile: '', coverPreview: book.coverSrc || '', removeCover: false
    });
  },
  closeEditor() { if (!this.data.saving) this.setData({ editor: false }); },
  onTitleInput(event) { this.setData({ form: { ...this.data.form, title: event.detail.value } }); },
  onAuthorInput(event) { this.setData({ form: { ...this.data.form, author: event.detail.value } }); },
  onRecommendationInput(event) { this.setData({ form: { ...this.data.form, recommendation: event.detail.value } }); },
  onCategoryChange(event) {
    const index = Number(event.detail.value);
    this.setData({ categoryIndex: index, form: { ...this.data.form, category: categories[index] } });
  },
  chooseCover() {
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sizeType: ['compressed'],
      success: res => {
        const path = res.tempFiles[0] && res.tempFiles[0].tempFilePath;
        if (path) this.setData({ coverFile: path, coverPreview: path, removeCover: false });
      }
    });
  },
  clearCover() { this.setData({ coverFile: '', coverPreview: this.data.editorMode === 'edit' ? (this.data.coverMap[this.data.editingBookId] || '') : '', removeCover: false }); },
  toggleRemoveCover() { this.setData({ removeCover: !this.data.removeCover, coverFile: '', coverPreview: this.data.removeCover ? '' : (this.data.coverMap[this.data.editingBookId] || '') }); },
  async saveBook() {
    if (this.data.saving) return;
    const { form, editorMode, editingBookId, coverFile, removeCover } = this.data;
    if (!form.title.trim() || !form.author.trim() || !form.recommendation.trim()) { wx.showToast({ title: '请填写书名、作者和读书推荐', icon: 'none' }); return; }
    this.setData({ saving: true });
    try {
      if (editorMode === 'create') {
        if (coverFile) {
          await uploadFile('/api/books', { filePath: coverFile, name: 'cover', formData: form });
        } else {
          await request('/api/books', { method: 'POST', data: form });
        }
        wx.showToast({ title: `《${form.title}》已分享`, icon: 'success' });
      } else {
        const payload = { ...form, removeCover: removeCover ? 'true' : undefined };
        await request(`/api/books/${editingBookId}`, { method: 'PUT', data: payload });
        if (coverFile) await uploadFile(`/api/books/${editingBookId}/cover`, { filePath: coverFile, name: 'cover' });
        wx.showToast({ title: `《${form.title}》已更新`, icon: 'success' });
      }
      this.setData({ editor: false });
      await this.load();
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
    finally { this.setData({ saving: false }); }
  },
  removeBook(event) {
    const id = event.currentTarget.dataset.id;
    const book = this.data.books.find(item => item.id === id);
    if (!book) return;
    wx.showModal({
      title: '删除分享',
      content: `确定删除《${book.title}》吗？相关点赞和点评也会一起移除。`,
      success: async res => {
        if (!res.confirm) return;
        try {
          await request(`/api/books/${id}`, { method: 'DELETE' });
          wx.showToast({ title: '已删除', icon: 'success' });
          await this.load();
        } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
      }
    });
  },
  noop() {}
});
