const { request, uploadFile, downloadFiles, getToken } = require('../../utils/request.js');
const cache = require('../../utils/cache.js');
const { haptic, toast } = require('../../utils/ui.js');
const fmt = require('../../utils/format.js');

const categories = ['心理成长', '文学艺术', '科学科普', '思维方法', '社会科学', '自我提升', '其他'];

Page({
  data: {
    loading: true,
    error: '',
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
    saving: false,
    renderLimit: 20,
    replyTo: {},
    commentBusyId: ''
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    if (!this._loaded) {
      const cached = cache.get('books');
      if (cached && cached.data && cached.data.me) {
        this.setData({ me: cached.data.me, loading: false });
        try { this.applyBooks(cached.data.books); this.loadCovers(cached.data.books); } catch (error) {}
      }
    }
    this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  async onReachBottom() {
    if (this.data.visibleBooks.length >= this.currentListLength()) return;
    this.setData({ renderLimit: this.data.renderLimit + 20 });
    this.applyBooks(this.data.books);
  },
  currentListLength() {
    const raw = this.data.tab === 'mine' ? this.data.books.filter(book => book.mine) : this.data.tab === 'partners' ? this.data.books.filter(book => book.source !== 'ADMIN' && !book.mine) : this.data.books.filter(book => book.source === 'ADMIN');
    return raw.length;
  },
  refresh() { this.setData({ loading: true, error: '' }); this.load(); },
  onShareAppMessage() {
    return { title: '同窗进阶 · 好书共读', path: '/pages/reading/reading', imageUrl: '/assets/share-cover.png' };
  },
  async load() {
    this.setData({ error: '' });
    try {
      const app = getApp();
      await app.ensureBootstrap();
      const me = app.globalData.user;
      const books = await request('/api/books');
      this._loaded = true;
      cache.set('books', { me, books });
      this.setData({ loading: false, me });
      this.applyBooks(books);
      this.loadCovers(books);
    } catch (error) {
      if (error.status !== 401) { this.setData({ loading: false, error: error.message }); }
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
    const allVisible = tab === 'mine' ? myBooks : tab === 'partners' ? partnerBooks : adminBooks;
    const visibleBooks = allVisible.slice(0, this.data.renderLimit || 20);
    this.setData({ books, tabs, tab, visibleBooks, renderLimit: this.data.renderLimit || 20 });
  },
  async loadCovers(rawBooks) {
    const { coverMap } = this.data;
    const pending = (rawBooks || []).filter(book => book.coverUrl && !coverMap[book.id]);
    if (!pending.length) return;
    const loaded = await downloadFiles(pending.map(book => book.coverUrl), 6);
    const nextMap = { ...coverMap };
    let changed = false;
    pending.forEach((book, index) => { if (loaded[index]) { nextMap[book.id] = loaded[index]; changed = true; } });
    if (changed) {
      this.setData({ coverMap: nextMap });
      this.applyBooks(this.data.books);
    }
  },
  startReply(event) {
    const { bookId, commentId } = event.currentTarget.dataset;
    const book = this.data.books.find(item => item.id === bookId);
    const comment = book && (book.comments || []).find(item => item.id === commentId);
    if (!book || !comment) return;
    this.setData({ replyTo: { ...this.data.replyTo, [bookId]: { id: comment.id, name: (comment.user && comment.user.displayName) || '同窗' } } });
  },
  cancelReply(event) {
    const bookId = event.currentTarget.dataset.bookId;
    const next = { ...this.data.replyTo };
    delete next[bookId];
    this.setData({ replyTo: next });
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
    if (!content) { toast('请先写点评内容'); return; }
    if (this.data.commentBusyId === id) return;
    const reply = this.data.replyTo[id] || null;
    const previousBooks = this.data.books;
    const nextBooks = previousBooks.map(book => book.id === id ? {
      ...book,
      comments: [{ id: `temp_${Date.now()}`, content, createdAt: new Date().toISOString(), user: this.data.me, replyToCommentId: reply ? reply.id : null, replyToName: reply ? reply.name : '' }, ...(book.comments || [])]
    } : book);
    const nextReplyTo = { ...this.data.replyTo };
    delete nextReplyTo[id];
    haptic();
    this.setData({ books: nextBooks, drafts: { ...this.data.drafts, [id]: '' }, replyTo: nextReplyTo, commentBusyId: id });
    this.applyBooks(nextBooks);
    try {
      await request(`/api/books/${id}/comments`, { method: 'POST', data: { content, replyToCommentId: reply ? reply.id : undefined } });
      toast(reply ? '回复已发表' : '点评已发表', 'success');
      this.load();
    } catch (error) {
      this.setData({ books: previousBooks, drafts: { ...this.data.drafts, [id]: content } });
      this.applyBooks(previousBooks);
      toast(error.message);
    } finally { this.setData({ commentBusyId: '' }); }
  },
  async likeBook(event) {
    const id = event.currentTarget.dataset.id;
    if (this._likeBusy) return;
    this._likeBusy = true;
    const previousBooks = this.data.books;
    const target = previousBooks.find(book => book.id === id);
    if (!target) { this._likeBusy = false; return; }
    const wasLiked = Boolean(target.likedByMe);
    const previousCount = Number(target.likeCount || 0);
    const nextCount = Math.max(0, previousCount + (wasLiked ? -1 : 1));
    const nextBooks = previousBooks.map(book => book.id === id ? { ...book, likedByMe: !wasLiked, likeCount: nextCount } : book);
    haptic();
    this.setData({ books: nextBooks });
    this.applyBooks(nextBooks);
    try {
      const result = await request(`/api/books/${id}/like`, { method: 'POST' });
      const finalBooks = (this.data.books || []).map(book => book.id === id ? { ...book, likedByMe: Boolean(result.likedByMe), likeCount: result.likeCount != null ? result.likeCount : nextCount } : book);
      this.setData({ books: finalBooks });
      this.applyBooks(finalBooks);
      toast(result.likedByMe ? '已点赞' : '已撤回点赞');
      this.load();
    } catch (error) {
      this.setData({ books: previousBooks });
      this.applyBooks(previousBooks);
      toast(error.message);
    } finally { this._likeBusy = false; }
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
