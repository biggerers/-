const { request, uploadFile, downloadFile, downloadFiles, getToken } = require('../../utils/request.js');
const { haptic, toast } = require('../../utils/ui.js');
const fmt = require('../../utils/format.js');

const MAX_POST_PHOTOS = 9;
const MAX_POST_VIDEO_BYTES = 50 * 1024 * 1024;
const POST_VIDEO_PATTERN = /\.(mp4|mov|webm|m4v)$/i;

const decorateActivity = (activity, bucketLabel, bucketTone, imageMap) => {
  const version = encodeURIComponent(activity.updatedAt || activity.createdAt || '');
  const posterUrl = activity.posterUrl ? `${activity.posterUrl}?v=${version}` : '';
  const images = (activity.images || []).map(image => {
    const url = `${image.url}?v=${version}`;
    return { ...image, url, src: imageMap[url] || '' };
  });
  const canViewMemories = activity.canViewMemories !== false;
  const posts = canViewMemories ? (activity.posts || []).map(post => ({
    ...post,
    dateText: fmt.date(post.createdAt, true),
    images: (post.images || []).map(image => ({ ...image, src: imageMap[image.url] || '' })),
    videos: (post.videos || []).map((video, index) => ({ ...video, key: `${post.id}_${index}` }))
  })) : [];
  return {
    ...activity,
    type: activity.type || '运动',
    bucketLabel,
    bucketTone,
    canViewMemories,
    dateText: fmt.date(activity.startsAt, true),
    posterUrl,
    posterSrc: posterUrl ? (imageMap[posterUrl] || '') : '',
    images,
    posts,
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
    postVideos: {},
    postVideoThumbs: {},
    postVideoMap: {},
    postVideoBusy: '',
    postBusyId: ''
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
  choosePostMedia(event) {
    const id = event.currentTarget.dataset.id;
    const existingFiles = this.data.postFiles[id] || [];
    const existingPreviews = this.data.postPreviews[id] || [];
    const remainImages = Math.max(0, MAX_POST_PHOTOS - existingFiles.length);
    if (remainImages <= 0 && this.data.postVideos[id]) { toast('最多添加 9 张图片和 1 个视频'); return; }
    wx.chooseMedia({
      count: Math.min(9, Math.max(1, remainImages + 1)),
      mediaType: remainImages > 0 ? ['image', 'video'] : ['video'],
      sourceType: ['album', 'camera'],
      maxDuration: 60,
      sizeType: ['compressed'],
      success: res => {
        const selected = res.tempFiles || [];
        if (!selected.length) return;
        const newImages = [];
        let videoFile = null;
        let skippedImages = false;
        let skippedVideos = false;
        let oversizedVideo = false;
        selected.forEach(file => {
          const path = file.tempFilePath || '';
          if (!path) return;
          const isVideo = file.fileType === 'video' || POST_VIDEO_PATTERN.test(path);
          if (isVideo) {
            if (videoFile) { skippedVideos = true; return; }
            if (file.size && file.size > MAX_POST_VIDEO_BYTES) { oversizedVideo = true; return; }
            videoFile = file;
          } else {
            if (existingFiles.length + newImages.length >= MAX_POST_PHOTOS) { skippedImages = true; return; }
            newImages.push(path);
          }
        });
        if (oversizedVideo) toast('单个视频不能超过 50 MB');
        if (skippedImages) toast('每次最多添加 9 张图片');
        else if (skippedVideos) toast('每条回忆最多添加 1 个视频');
        const nextData = {};
        if (newImages.length) {
          nextData.postFiles = { ...this.data.postFiles, [id]: [...existingFiles, ...newImages] };
          nextData.postPreviews = { ...this.data.postPreviews, [id]: [...existingPreviews, ...newImages] };
        }
        if (videoFile) {
          nextData.postVideos = { ...this.data.postVideos, [id]: videoFile.tempFilePath };
          nextData.postVideoThumbs = { ...this.data.postVideoThumbs, [id]: videoFile.thumbTempFilePath || '' };
        }
        if (Object.keys(nextData).length) this.setData(nextData);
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
  removePostVideo(event) {
    const id = event.currentTarget.dataset.id;
    const postVideos = { ...this.data.postVideos };
    const postVideoThumbs = { ...this.data.postVideoThumbs };
    delete postVideos[id];
    delete postVideoThumbs[id];
    this.setData({ postVideos, postVideoThumbs });
  },
  async playPostVideo(event) {
    const { activityId, postId, index } = event.currentTarget.dataset;
    const activity = this.findActivity(activityId);
    const post = activity && activity.posts.find(item => item.id === postId);
    const video = post && (post.videos || [])[Number(index)];
    if (!video) return;
    const key = `${post.id}_${Number(index)}`;
    if (this.data.postVideoBusy === key) return;
    this.setData({ postVideoBusy: key });
    try {
      const localPath = await downloadFile(video.url, 180000);
      this.setData({ postVideoMap: { ...this.data.postVideoMap, [key]: localPath }, postVideoBusy: '' });
      haptic();
    } catch (error) {
      this.setData({ postVideoBusy: '' });
      toast('视频加载失败，请稍后重试');
    }
  },
  clearPostDraft(id) {
    const postContents = { ...this.data.postContents };
    const postFiles = { ...this.data.postFiles };
    const postPreviews = { ...this.data.postPreviews };
    const postVideos = { ...this.data.postVideos };
    const postVideoThumbs = { ...this.data.postVideoThumbs };
    delete postContents[id];
    delete postFiles[id];
    delete postPreviews[id];
    delete postVideos[id];
    delete postVideoThumbs[id];
    this.setData({ postContents, postFiles, postPreviews, postVideos, postVideoThumbs });
  },
  async submitPost(event) {
    const id = event.currentTarget.dataset.id;
    if (this.data.postBusyId) return;
    const files = this.data.postFiles[id] || [];
    const video = this.data.postVideos[id] || '';
    const content = (this.data.postContents[id] || '').trim();
    if (!content && !files.length && !video) { toast('请填写回忆内容或至少选择图片或视频'); return; }
    const previousIds = new Set(((this.findActivity(id) || {}).posts || []).map(post => post.id));
    this.setData({ postBusyId: id });
    let createdPostId = '';
    try {
      if (!files.length && !video) {
        await request(`/api/activities/${id}/posts`, { method: 'POST', data: { content } });
      } else {
        let activity;
        if (files.length) {
          activity = await uploadFile(`/api/activities/${id}/posts`, {
            filePath: files[0],
            name: 'images',
            formData: { content }
          });
        } else {
          activity = await uploadFile(`/api/activities/${id}/posts`, {
            filePath: video,
            name: 'videos',
            formData: { content },
            timeout: 180000
          });
        }
        const created = (activity.posts || []).find(post => !previousIds.has(post.id) && post.isMine) || (activity.posts || [])[0];
        createdPostId = created ? created.id : '';
        if (!createdPostId) throw new Error('回忆记录已提交，请刷新查看');
        for (let index = 1; index < files.length; index += 1) {
          await uploadFile(`/api/activities/${id}/posts/${createdPostId}/images`, {
            filePath: files[index],
            name: 'image'
          });
        }
        if (video && files.length) {
          await uploadFile(`/api/activities/${id}/posts/${createdPostId}/videos`, {
            filePath: video,
            name: 'video',
            timeout: 180000
          });
        }
      }
      this.clearPostDraft(id);
      haptic();
      toast('回忆记录已补充', 'success');
      await this.load();
    } catch (error) {
      if (createdPostId) {
        this.clearPostDraft(id);
        haptic();
        toast('回忆记录已发布，部分图片或视频未上传成功');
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
      title: '删除回忆记录',
      content: '确定删除这条回忆记录吗？',
      success: async res => {
        if (!res.confirm) return;
        try {
          await request(`/api/activities/${activityId}/posts/${postId}`, { method: 'DELETE' });
          haptic();
          toast('回忆记录已删除', 'success');
          await this.load();
        } catch (error) { toast(error.message); }
      }
    });
  }
});
