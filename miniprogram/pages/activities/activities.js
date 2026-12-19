const { request, uploadFile, downloadFiles, getToken } = require('../../utils/request.js');
const { haptic, toast } = require('../../utils/ui.js');
const fmt = require('../../utils/format.js');

const MAX_POST_PHOTOS = 9;

const decorateActivity = (activity, bucketLabel, bucketTone, imageMap) => {
  const version = encodeURIComponent(activity.updatedAt || activity.createdAt || '');
  const posterUrl = activity.posterUrl ? `${activity.posterUrl}?v=${version}` : '';
  const images = (activity.images || []).map(image => {
    const url = `${image.url}?v=${version}`;
    return { ...image, url, src: imageMap[url] || '' };
  });
  const posts = (activity.posts || []).map(post => ({
    ...post,
    dateText: fmt.date(post.createdAt, true),
    images: (post.images || []).map(image => ({ ...image, src: imageMap[image.url] || '' }))
  }));
  const comments = (activity.comments || []).map(comment => ({
    ...comment,
    dateText: fmt.date(comment.createdAt, true)
  }));
  return {
    ...activity,
    bucketLabel,
    bucketTone,
    dateText: fmt.date(activity.startsAt, true),
    posterUrl,
    posterSrc: posterUrl ? (imageMap[posterUrl] || '') : '',
    images,
    posts,
    comments,
    hasCoord: activity.latitude != null && activity.longitude != null
  };
};

const imageUrlsOf = collection => {
  const urls = new Set();
  const addActivity = activity => {
    const version = encodeURIComponent(activity.updatedAt || activity.createdAt || '');
    if (activity.posterUrl) urls.add(`${activity.posterUrl}?v=${version}`);
    (activity.images || []).forEach(image => urls.add(`${image.url}?v=${version}`));
    (activity.posts || []).forEach(post => (post.images || []).forEach(image => urls.add(image.url)));
  };
  ['thisWeek', 'upcoming', 'past'].forEach(key => (collection[key] || []).forEach(addActivity));
  return Array.from(urls);
};

Page({
  data: {
    loading: true,
    error: '',
    hasData: false,
    me: null,
    tab: 'week',
    tabs: [
      { key: 'week', label: '本周活动', count: 0 },
      { key: 'past', label: '往期回忆', count: 0 }
    ],
    thisWeek: [],
    upcoming: [],
    past: [],
    imageMap: {},
    postContents: {},
    postFiles: {},
    postPreviews: {},
    commentDrafts: {},
    postBusyId: '',
    commentBusyId: ''
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  onShareAppMessage() {
    return { title: '同窗进阶 · 一起把活动回忆留在这里', path: '/pages/activities/activities', imageUrl: '/assets/share-cover.png' };
  },
  refresh() { this.load(); },
  async load() {
    const seq = (this._loadSeq || 0) + 1;
    this._loadSeq = seq;
    if (!this.data.hasData) this.setData({ loading: true, error: '' });
    else this.setData({ error: '' });
    try {
      const app = getApp();
      await app.ensureBootstrap();
      const me = app.globalData.user;
      const collection = await request('/api/activities');
      if (seq !== this._loadSeq) return;
      this._collection = collection;
      this.setData({ loading: false, error: '', me });
      this.applyCollection(collection);
      this.loadImages(collection).catch(() => {});
    } catch (error) {
      if (error.status === 401 || seq !== this._loadSeq) return;
      this.setData({ loading: false, error: error.message });
    }
  },
  applyCollection(collection) {
    const current = collection || this._collection || { thisWeek: [], upcoming: [], past: [] };
    const imageMap = this.data.imageMap || {};
    const thisWeek = (current.thisWeek || []).map(activity => decorateActivity(activity, '本周活动', 'success', imageMap));
    const upcoming = (current.upcoming || []).map(activity => decorateActivity(activity, '即将开始', 'warning', imageMap));
    const past = (current.past || []).map(activity => decorateActivity(activity, '往期回忆', 'muted', imageMap));
    const tabs = [
      { key: 'week', label: '本周活动', count: thisWeek.length + upcoming.length },
      { key: 'past', label: '往期回忆', count: past.length }
    ];
    this.setData({
      thisWeek,
      upcoming,
      past,
      tabs,
      hasData: thisWeek.length + upcoming.length + past.length > 0
    });
  },
  async loadImages(collection) {
    const currentUrls = imageUrlsOf(collection);
    const imageMap = { ...(this.data.imageMap || {}) };
    const pending = currentUrls.filter(url => !imageMap[url]);
    if (!pending.length) return;
    const loaded = await downloadFiles(pending, 4);
    let changed = false;
    pending.forEach((url, index) => {
      if (loaded[index]) { imageMap[url] = loaded[index]; changed = true; }
    });
    if (!changed) return;
    this.setData({ imageMap });
    const latest = this._collection || collection;
    if (latest === collection) this.applyCollection(collection);
    else this.loadImages(latest).catch(() => {});
  },
  switchTab(event) {
    const tab = event.currentTarget.dataset.key;
    if (tab === this.data.tab) return;
    haptic();
    this.setData({ tab });
  },
  activities() {
    return [...(this.data.thisWeek || []), ...(this.data.upcoming || []), ...(this.data.past || [])];
  },
  findActivity(id) {
    return this.activities().find(activity => activity.id === id);
  },
  previewActivityImage(event) {
    const { id, type, index } = event.currentTarget.dataset;
    const activity = this.findActivity(id);
    if (!activity) return;
    const urls = [];
    if (activity.posterSrc) urls.push(activity.posterSrc);
    activity.images.forEach(image => { if (image.src) urls.push(image.src); });
    const current = type === 'poster' ? activity.posterSrc : (activity.images[Number(index)] && activity.images[Number(index)].src);
    if (!current) return;
    wx.previewImage({ current, urls: urls.length ? urls : [current] });
  },
  previewPostImage(event) {
    const { activityId, postId, index } = event.currentTarget.dataset;
    const activity = this.findActivity(activityId);
    const post = activity && activity.posts.find(item => item.id === postId);
    if (!post) return;
    const urls = post.images.map(image => image.src).filter(Boolean);
    const target = post.images[Number(index)];
    const current = target && target.src;
    if (!current) return;
    wx.previewImage({ current, urls: urls.length ? urls : [current] });
  },
  openLocation(event) {
    const activity = this.findActivity(event.currentTarget.dataset.id);
    if (!activity || !activity.hasCoord) return;
    wx.openLocation({
      latitude: Number(activity.latitude),
      longitude: Number(activity.longitude),
      name: activity.locationName || activity.title,
      address: activity.address || '',
      scale: 16
    });
  },
  onPostInput(event) {
    const id = event.currentTarget.dataset.id;
    this.setData({ postContents: { ...this.data.postContents, [id]: event.detail.value } });
  },
  choosePostPhotos(event) {
    const id = event.currentTarget.dataset.id;
    const existing = this.data.postFiles[id] || [];
    const remain = MAX_POST_PHOTOS - existing.length;
    if (remain <= 0) { toast('每个照片分享最多 9 张照片'); return; }
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: res => {
        const paths = (res.tempFiles || []).map(file => file.tempFilePath).filter(Boolean);
        if (!paths.length) return;
        const files = [...(this.data.postFiles[id] || []), ...paths].slice(0, MAX_POST_PHOTOS);
        const previews = [...(this.data.postPreviews[id] || []), ...paths].slice(0, MAX_POST_PHOTOS);
        this.setData({
          postFiles: { ...this.data.postFiles, [id]: files },
          postPreviews: { ...this.data.postPreviews, [id]: previews }
        });
      }
    });
  },
  removePostPhoto(event) {
    const { id, index } = event.currentTarget.dataset;
    const position = Number(index);
    const files = (this.data.postFiles[id] || []).filter((_, i) => i !== position);
    const previews = (this.data.postPreviews[id] || []).filter((_, i) => i !== position);
    this.setData({
      postFiles: { ...this.data.postFiles, [id]: files },
      postPreviews: { ...this.data.postPreviews, [id]: previews }
    });
  },
  clearPostDraft(id) {
    const postContents = { ...this.data.postContents };
    const postFiles = { ...this.data.postFiles };
    const postPreviews = { ...this.data.postPreviews };
    delete postContents[id];
    delete postFiles[id];
    delete postPreviews[id];
    this.setData({ postContents, postFiles, postPreviews });
  },
  async submitPost(event) {
    const id = event.currentTarget.dataset.id;
    if (this.data.postBusyId) return;
    const files = this.data.postFiles[id] || [];
    if (!files.length) { toast('请至少选择一张活动照片再分享'); return; }
    const content = (this.data.postContents[id] || '').trim();
    const previousIds = new Set(((this.findActivity(id) || {}).posts || []).map(post => post.id));
    this.setData({ postBusyId: id });
    let createdPostId = '';
    try {
      let activity = await uploadFile(`/api/activities/${id}/posts`, {
        filePath: files[0],
        name: 'images',
        formData: { content }
      });
      const created = (activity.posts || []).find(post => !previousIds.has(post.id) && post.isMine) || (activity.posts || [])[0];
      createdPostId = created ? created.id : '';
      if (!createdPostId) throw new Error('照片分享已提交，请刷新查看');
      for (let index = 1; index < files.length; index += 1) {
        await uploadFile(`/api/activities/${id}/posts/${createdPostId}/images`, {
          filePath: files[index],
          name: 'image'
        });
      }
      this.clearPostDraft(id);
      haptic();
      toast('照片已分享，这份回忆又添了一页', 'success');
      await this.load();
    } catch (error) {
      if (createdPostId) {
        this.clearPostDraft(id);
        haptic();
        toast('照片已发布，部分照片未上传成功');
        await this.load();
      } else {
        toast(error.message);
      }
    } finally {
      this.setData({ postBusyId: '' });
    }
  },
  removePost(event) {
    const { activityId, postId } = event.currentTarget.dataset;
    wx.showModal({
      title: '删除照片分享',
      content: '确定删除这条照片分享吗？',
      success: async res => {
        if (!res.confirm) return;
        try {
          await request(`/api/activities/${activityId}/posts/${postId}`, { method: 'DELETE' });
          haptic();
          toast('照片分享已删除', 'success');
          await this.load();
        } catch (error) { toast(error.message); }
      }
    });
  },
  onCommentInput(event) {
    const id = event.currentTarget.dataset.id;
    this.setData({ commentDrafts: { ...this.data.commentDrafts, [id]: event.detail.value } });
  },
  async submitComment(event) {
    const id = event.currentTarget.dataset.id;
    if (this.data.commentBusyId) return;
    const content = (this.data.commentDrafts[id] || '').trim();
    if (!content) { toast('请先写下留言内容'); return; }
    this.setData({ commentBusyId: id });
    try {
      await request(`/api/activities/${id}/comments`, { method: 'POST', data: { content } });
      const commentDrafts = { ...this.data.commentDrafts };
      delete commentDrafts[id];
      this.setData({ commentDrafts });
      haptic();
      toast('留言已送达', 'success');
      await this.load();
    } catch (error) { toast(error.message); }
    finally { this.setData({ commentBusyId: '' }); }
  },
  removeComment(event) {
    const { activityId, commentId } = event.currentTarget.dataset;
    wx.showModal({
      title: '删除留言',
      content: '确定删除这条留言吗？',
      success: async res => {
        if (!res.confirm) return;
        try {
          await request(`/api/activities/${activityId}/comments/${commentId}`, { method: 'DELETE' });
          haptic();
          toast('留言已删除', 'success');
          await this.load();
        } catch (error) { toast(error.message); }
      }
    });
  }
});
