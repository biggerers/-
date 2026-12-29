const { request, uploadFile, downloadFile, getToken } = require('../../utils/request.js');
const { haptic, toast } = require('../../utils/ui.js');
const { isTestAccount } = require('../../utils/access.js');
const fmt = require('../../utils/format.js');

const MAX_POST_PHOTOS = 300;
const MAX_POST_VIDEO_BYTES = 50 * 1024 * 1024;
const POST_VIDEO_PATTERN = /\.(mp4|mov|webm|m4v)$/i;
const GALLERY_PREVIEW_LIMIT = 9;
const ALBUM_PAGE_SIZE = 18;
const MAX_POST_PICK = 20;
const MEMORY_PAGE_SIZE = 5;
const MAX_COVER_PHOTOS = 4;
const IMAGE_LOAD_CONCURRENCY = 5;
const IMAGE_FLUSH_DELAY = 24;

const formatActivityDate = value => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  const shifted = new Date(parsed.getTime() + 8 * 3600000);
  const year = shifted.getUTCFullYear();
  const currentYear = new Date(Date.now() + 8 * 3600000).getUTCFullYear();
  return `${year === currentYear ? '' : `${year}年`}${shifted.getUTCMonth() + 1}月${shifted.getUTCDate()}日`;
};
const typeToneOf = value => {
  const text = String(value || '活动');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) % 997;
  return hash % 4;
};
const estimateTextLines = (value, charsPerLine = 24) => String(value || '').split(/\r?\n/).reduce((total, line) => {
  let units = 0;
  for (const character of line) units += /[\u2E80-\u9FFF\uFF00-\uFFEF]/.test(character) ? 1 : 0.56;
  return total + Math.max(1, Math.ceil(units / charsPerLine));
}, 0);
const descriptionIsLong = value => estimateTextLines(value, 24) > 4;

const LIST_THUMB_WIDTH = 480;
const POSTER_THUMB_WIDTH = 800;
const ALBUM_THUMB_WIDTH = 800;
const appendQuery = (url, query) => `${url}${url.includes('?') ? '&' : '?'}${query}`;
const thumbUrlOf = (url, width) => url ? appendQuery(url, `w=${width}`) : '';
const decorateImage = (image, imageMap) => {
  const url = image.url || '';
  const thumbUrl = thumbUrlOf(url, LIST_THUMB_WIDTH);
  const largeThumbUrl = thumbUrlOf(url, ALBUM_THUMB_WIDTH);
  return { ...image, url, thumbUrl, largeThumbUrl, src: imageMap[thumbUrl] || '' };
};

const decorateActivity = (activity, bucketLabel, bucketTone, imageMap, descExpanded) => {
  const posterUrl = activity.posterUrl || '';
  const posterThumbUrl = thumbUrlOf(posterUrl, POSTER_THUMB_WIDTH);
  const images = (activity.images || []).map(image => decorateImage(image, imageMap));
  const previewImages = images.slice(0, GALLERY_PREVIEW_LIMIT);
  const canViewMemories = activity.canViewMemories !== false;
  const canViewStats = activity.canViewStats !== false && activity.canLike !== false;
  const posts = canViewMemories ? (activity.posts || []).map(post => {
    const postImages = (post.images || []).map(image => decorateImage(image, imageMap));
    return {
      ...post,
      dateText: fmt.date(post.createdAt, true),
      images: postImages,
      previewImages: postImages.slice(0, GALLERY_PREVIEW_LIMIT),
      imagesMore: postImages.length > GALLERY_PREVIEW_LIMIT,
      imagesTotal: postImages.length,
      photoClass: postImages.length > GALLERY_PREVIEW_LIMIT ? GALLERY_PREVIEW_LIMIT : postImages.length,
      contentLong: estimateTextLines(post.content, 25) > 5,
      contentExpanded: Boolean((descExpanded || {})[post.id]),
      videos: (post.videos || []).map((video, index) => ({ ...video, key: `${post.id}_${index}` }))
    };
  }) : [];
  const description = activity.description || '';
  const coverPool = [];
  const seenCovers = new Set();
  const addCover = (url, thumbUrl) => {
    if (!url || seenCovers.has(url)) return;
    seenCovers.add(url);
    coverPool.push({ url, thumbUrl: thumbUrl || thumbUrlOf(url, LIST_THUMB_WIDTH) });
  };
  if (posterUrl) addCover(posterUrl);
  images.forEach(image => addCover(image.url, image.thumbUrl));
  posts.forEach(post => (post.images || []).forEach(image => addCover(image.url, image.thumbUrl)));
  const coverImages = coverPool.slice(0, MAX_COVER_PHOTOS).map(image => ({ url: image.url, thumbUrl: image.thumbUrl }));
  const type = activity.type || '运动';
  return {
    ...activity,
    type,
    typeMark: String(type).slice(0, 1),
    typeTone: typeToneOf(type),
    bucketLabel,
    bucketTone,
    canViewMemories,
    canViewStats,
    likeCount: canViewStats ? Number(activity.likeCount || 0) : 0,
    commentCount: canViewStats ? Number(activity.postCount != null ? activity.postCount : posts.length) : 0,
    dateText: formatActivityDate(activity.startsAt),
    posterUrl,
    posterThumbUrl,
    posterSrc: posterThumbUrl ? (imageMap[posterThumbUrl] || '') : '',
    images,
    previewImages,
    coverImages,
    coverTotal: coverPool.length,
    memoryCount: posts.length,
    galleryMore: images.length > GALLERY_PREVIEW_LIMIT,
    galleryTotal: images.length + (posterUrl ? 1 : 0),
    description,
    descLong: descriptionIsLong(description),
    descExpanded: Boolean((descExpanded || {})[activity.id]),
    posts,
    hasCoord: activity.latitude != null && activity.longitude != null
  };
};

const addActivityImageUrls = (activity, add) => {
  if (activity.posterThumbUrl) add(activity.posterThumbUrl);
  (activity.previewImages || []).forEach(image => add(image.thumbUrl || image.url));
  (activity.posts || []).forEach(post => (post.previewImages || []).forEach(image => add(image.thumbUrl || image.url)));
};

Page({
  data: {
    loading: true,
    error: '',
    hasData: false,
    me: null,
    thisWeek: [],
    upcoming: [],
    past: [],
    memoryType: '',
    memoryTypes: [],
    memoryFeatured: null,
    memoryRest: [],
    memoryPhotoTotal: 0,
    memoryVisibleCount: MEMORY_PAGE_SIZE,
    memoryHasMore: false,
    memoryRemaining: 0,
    selectedMemoryId: '',
    selectedMemory: null,
    hotTotal: 0,
    descExpanded: {},
    imageMap: {},
    album: null,
    canPublish: false,
    isTestViewer: false,
    maxPostPhotos: MAX_POST_PHOTOS,
    postComposerOpen: {},
    postDraftFlags: {},
    postContents: {},
    postFiles: {},
    postPreviews: {},
    postVideos: {},
    postVideoThumbs: {},
    postVideoMap: {},
    postDraftExpanded: {},
    postResume: {},
    postUploadProgress: {},
    postVideoBusy: '',
    postBusyId: '',
    likeBursts: {}
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    this.load();
  },
  onUnload() {
    Object.values(this._likeBurstTimers || {}).forEach(timer => clearTimeout(timer));
    this._likeBurstTimers = {};
    if (this._imageFlushTimer) { clearTimeout(this._imageFlushTimer); this._imageFlushTimer = null; }
    this._loadedImagePatch = null;
  },
  onReachBottom() {
    if (this.data.memoryHasMore) this.showMoreMemories();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  onShareAppMessage() {
    return { title: '同窗进阶 · 一起把活动回忆留在这里', path: '/pages/activities/activities', imageUrl: '/assets/share-cover.png' };
  },
  createActivity() {
    if (!this.data.canPublish || this.data.isTestViewer) return;
    haptic();
    wx.navigateTo({ url: '/pages/activity-editor/activity-editor' });
  },
  openEditActivity(event) {
    const { id } = event.currentTarget.dataset;
    const activity = this.findActivity(id);
    if (this.data.isTestViewer || !activity || !activity.canManage) return;
    haptic();
    wx.navigateTo({ url: `/pages/activity-editor/activity-editor?id=${encodeURIComponent(id)}` });
  },
  removeActivity(event) {
    const { id } = event.currentTarget.dataset;
    const activity = this.findActivity(id);
    if (this.data.isTestViewer || !activity || !activity.canManage) return;
    wx.showModal({
      title: '删除活动',
      content: `确定删除活动「${activity.title}」吗？回忆记录、图片和视频也会一并移除。`,
      confirmColor: '#c65353',
      success: async res => {
        if (!res.confirm) return;
        try {
          await request(`/api/activities/${id}`, { method: 'DELETE' });
          haptic();
          toast('活动已删除', 'success');
          await this.load();
        } catch (error) { toast(error.message); }
      }
    });
  },
  refresh() { this.load(); },
  noop() {},
  async load() {
    const seq = (this._loadSeq || 0) + 1;
    this._loadSeq = seq;
    if (!this.data.hasData) this.setData({ loading: true, error: '' });
    else this.setData({ error: '' });
    try {
      const app = getApp();
      const cachedMe = app.globalData.user || this.data.me;
      if (isTestAccount(cachedMe) && (this.data.canPublish || !this.data.isTestViewer)) {
        this.setData({ canPublish: false, isTestViewer: true });
      }
      await app.ensureBootstrap();
      const me = app.globalData.user;
      const collection = await request('/api/activities');
      if (seq !== this._loadSeq) return;
      this._collection = collection;
      const isTestViewer = isTestAccount(me);
      const canPublish = collection.canPublish === true && !isTestViewer;
      this.setData({ loading: false, error: '', me, album: null, canPublish, isTestViewer });
      this.applyCollection(collection);
      this.loadImages().catch(() => {});
    } catch (error) {
      if (error.status === 401 || seq !== this._loadSeq) return;
      const app = getApp();
      if (isTestAccount(app && app.globalData && app.globalData.user)) this.setData({ canPublish: false, isTestViewer: true });
      this.setData({ loading: false, error: error.message });
    }
  },
  applyCollection(collection) {
    const current = collection || this._collection || { thisWeek: [], upcoming: [], past: [] };
    const imageMap = this.data.imageMap || {};
    const descExpanded = this.data.descExpanded || {};
    const thisWeek = (current.thisWeek || []).map(activity => decorateActivity(activity, '本周活动', 'success', imageMap, descExpanded));
    const upcoming = (current.upcoming || []).map(activity => decorateActivity(activity, '即将开始', 'warning', imageMap, descExpanded));
    const past = (current.past || []).map(activity => decorateActivity(activity, '往期回忆', 'muted', imageMap, descExpanded));
    const typeMap = {};
    past.forEach(activity => {
      const type = activity.type || '活动';
      if (!typeMap[type]) typeMap[type] = { value: type, label: type, count: 0 };
      typeMap[type].count += 1;
    });
    const typeOptions = Object.values(typeMap).sort((a, b) => b.count - a.count);
    const memoryTypes = past.length ? [{ value: '', label: '全部', count: past.length }, ...typeOptions] : [];
    const memoryType = typeOptions.some(option => option.value === this.data.memoryType) ? this.data.memoryType : '';
    const filteredPast = memoryType ? past.filter(activity => activity.type === memoryType) : past;
    const visibleLimit = Math.max(MEMORY_PAGE_SIZE, Number(this.data.memoryVisibleCount) || MEMORY_PAGE_SIZE);
    const visiblePast = filteredPast.slice(0, visibleLimit);
    const memoryFeatured = visiblePast[0] || null;
    const memoryRest = visiblePast.slice(1);
    const memoryHasMore = filteredPast.length > visiblePast.length;
    const memoryRemaining = Math.max(0, filteredPast.length - visiblePast.length);
    const memoryPhotoTotal = past.reduce((total, activity) => total + (activity.coverTotal || 0), 0);
    const selectedMemoryId = this.data.selectedMemoryId || '';
    const selectedMemory = selectedMemoryId ? (past.find(activity => activity.id === selectedMemoryId) || null) : null;
    const currentAlbum = this.data.album;
    const album = currentAlbum ? {
      ...currentAlbum,
      visibleImages: (currentAlbum.visibleImages || []).map(image => ({ ...image, src: imageMap[image.largeThumbUrl || image.url] || '' }))
    } : null;
    this.setData({
      thisWeek,
      upcoming,
      past,
      memoryType,
      memoryTypes,
      memoryFeatured,
      memoryRest,
      memoryHasMore,
      memoryRemaining,
      memoryVisibleCount: visibleLimit,
      memoryPhotoTotal,
      selectedMemoryId: selectedMemory ? selectedMemoryId : '',
      selectedMemory,
      hotTotal: thisWeek.length + upcoming.length,
      album,
      hasData: thisWeek.length + upcoming.length + past.length > 0
    });
  },
  memoryCoverUrls() {
    const covers = [this.data.memoryFeatured, ...(this.data.memoryRest || [])]
      .filter(Boolean)
      .map(activity => (activity.coverImages || []).map(image => image.thumbUrl).filter(Boolean));
    const urls = [];
    const maxLength = covers.reduce((max, list) => Math.max(max, list.length), 0);
    for (let index = 0; index < maxLength; index += 1) {
      covers.forEach(list => { if (list[index]) urls.push(list[index]); });
    }
    return urls;
  },
  pendingImageTasks() {
    const tasks = [];
    const seen = new Set();
    const imageMap = this.data.imageMap || {};
    const buffered = this._loadedImagePatch || {};
    const add = url => {
      if (!url || seen.has(url) || imageMap[url] || buffered[url]) return;
      seen.add(url);
      tasks.push(url);
    };
    this.memoryCoverUrls().forEach(add);
    if (this.data.selectedMemory) addActivityImageUrls(this.data.selectedMemory, add);
    if (this.data.album) (this.data.album.visibleImages || []).forEach(image => add(image.largeThumbUrl || image.url));
    const hot = [...(this.data.thisWeek || []), ...(this.data.upcoming || [])];
    hot.forEach(activity => add(activity.posterThumbUrl));
    hot.forEach(activity => {
      (activity.previewImages || []).forEach(image => add(image.thumbUrl || image.url));
      (activity.posts || []).forEach(post => (post.previewImages || []).forEach(image => add(image.thumbUrl || image.url)));
    });
    return tasks;
  },
  queueLoadedImage(url, path) {
    if (!url || !path) return;
    if (!this._loadedImagePatch) this._loadedImagePatch = {};
    this._loadedImagePatch[url] = path;
    if (this._imageFlushTimer) return;
    this._imageFlushTimer = setTimeout(() => {
      this._imageFlushTimer = null;
      this.flushLoadedImages();
    }, IMAGE_FLUSH_DELAY);
  },
  flushLoadedImages() {
    if (this._imageFlushTimer) { clearTimeout(this._imageFlushTimer); this._imageFlushTimer = null; }
    const patch = this._loadedImagePatch;
    if (!patch) return false;
    this._loadedImagePatch = null;
    const imageMap = { ...(this.data.imageMap || {}) };
    let changed = false;
    Object.keys(patch).forEach(url => {
      if (patch[url] && !imageMap[url]) { imageMap[url] = patch[url]; changed = true; }
    });
    if (!changed) return false;
    this.setData({ imageMap });
    return true;
  },
  async loadImages() {
    if (this._imageLoading) { this._imageReload = true; return this._imagePromise || Promise.resolve(); }
    this._imageLoading = true;
    this._imageReload = false;
    const runner = async () => {
      try {
        do {
          this._imageReload = false;
          this.flushLoadedImages();
          const tasks = this.pendingImageTasks();
          if (!tasks.length) break;
          let cursor = 0;
          const worker = async () => {
            while (cursor < tasks.length && !this._imageReload) {
              const url = tasks[cursor];
              cursor += 1;
              if (!url || this.data.imageMap[url]) continue;
              try {
                const localPath = await downloadFile(url);
                if (localPath) this.queueLoadedImage(url, localPath);
              } catch (error) {}
            }
          };
          await Promise.all(Array.from({ length: Math.min(IMAGE_LOAD_CONCURRENCY, tasks.length) }, worker));
        } while (this._imageReload);
        this.flushLoadedImages();
      } finally {
        this._imageLoading = false;
        this._imagePromise = null;
        if (this._imageReload) {
          this._imageReload = false;
          this.loadImages().catch(() => {});
        }
      }
    };
    this._imagePromise = runner();
    return this._imagePromise;
  },
  patchActivityLike(id, patch) {
    const collection = this._collection;
    if (!collection) return;
    ['thisWeek', 'upcoming', 'past'].forEach(key => {
      collection[key] = (collection[key] || []).map(item => item.id === id ? { ...item, ...patch } : item);
    });
    this.applyCollection(collection);
  },
  adjustActivityLikers(likers, userId, delta, displayName) {
    const list = Array.isArray(likers) ? likers : [];
    if (!list.some(liker => liker.id === userId)) {
      return delta > 0 ? [...list, { id: userId, displayName: displayName || '同窗', count: delta }] : list;
    }
    return list
      .map(liker => liker.id === userId ? { ...liker, count: Math.max(0, Number(liker.count || 0) + delta) } : liker)
      .filter(liker => Number(liker.count || 0) > 0);
  },
  spawnLikeBurst(id) {
    const seq = (this._likeBurstSeq || 0) + 1;
    this._likeBurstSeq = seq;
    const offset = ((seq * 17) % 17) - 8;
    const bursts = this.data.likeBursts || {};
    const current = bursts[id] || [];
    this.setData({ likeBursts: { ...bursts, [id]: [...current.slice(-6), { id: seq, offset }] } });
    if (!this._likeBurstTimers) this._likeBurstTimers = {};
    const key = `${id}:${seq}`;
    this._likeBurstTimers[key] = setTimeout(() => {
      if (this._likeBurstTimers) delete this._likeBurstTimers[key];
      const latest = this.data.likeBursts || {};
      const remaining = (latest[id] || []).filter(item => item.id !== seq);
      const next = { ...latest };
      if (remaining.length) next[id] = remaining;
      else delete next[id];
      this.setData({ likeBursts: next });
    }, 900);
  },
  async likeActivity(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    const target = this.findActivity(id);
    if (!target) return;
    const me = this.data.me || ((getApp().globalData && getApp().globalData.user) || {});
    const wasLiked = Boolean(target.likedByMe);
    const previousCount = Number(target.likeCount || 0);
    haptic();
    this.spawnLikeBurst(id);
    this.patchActivityLike(id, {
      likedByMe: true,
      likeCount: previousCount + 1,
      likers: this.adjustActivityLikers(target.likers, me.id, 1, me.displayName)
    });
    try {
      const result = await request(`/api/activities/${id}/like`, { method: 'POST' });
      const current = this.findActivity(id) || {};
      const currentCount = Number(current.likeCount || 0);
      const serverCount = result && result.likeCount != null ? Number(result.likeCount) : 0;
      if (serverCount >= currentCount) {
        this.patchActivityLike(id, {
          likedByMe: true,
          likeCount: serverCount,
          likers: result && Array.isArray(result.likers) ? result.likers : (current.likers || [])
        });
      } else {
        this.patchActivityLike(id, { likedByMe: true });
      }
    } catch (error) {
      const current = this.findActivity(id) || {};
      const nextCount = Math.max(0, Number(current.likeCount || 0) - 1);
      this.patchActivityLike(id, {
        likedByMe: nextCount > previousCount ? true : wasLiked,
        likeCount: nextCount,
        likers: this.adjustActivityLikers(current.likers, me.id, -1, me.displayName)
      });
      toast(error.message);
    }
  },
  selectMemoryType(event) {
    const type = event.currentTarget.dataset.type || '';
    if (type === this.data.memoryType) return;
    haptic();
    this.setData({ memoryType: type, memoryVisibleCount: MEMORY_PAGE_SIZE });
    this.applyCollection(this._collection);
    this.loadImages().catch(() => {});
  },
  showMoreMemories() {
    if (!this.data.memoryHasMore) return;
    haptic();
    const current = Math.max(MEMORY_PAGE_SIZE, Number(this.data.memoryVisibleCount) || MEMORY_PAGE_SIZE);
    this.setData({ memoryVisibleCount: current + MEMORY_PAGE_SIZE });
    this.applyCollection(this._collection);
    this.loadImages().catch(() => {});
  },
  openMemoryDetail(event) {
    const { id } = event.currentTarget.dataset;
    const activity = (this.data.past || []).find(item => item.id === id);
    if (!activity) return;
    haptic();
    this.setData({ selectedMemoryId: id, selectedMemory: activity }, () => {
      this.loadImages().catch(() => {});
    });
  },
  closeMemoryDetail() {
    if (!this.data.selectedMemory) return;
    this.setData({ selectedMemoryId: '', selectedMemory: null });
  },
  toggleDescription(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    const descExpanded = { ...(this.data.descExpanded || {}), [id]: !(this.data.descExpanded || {})[id] };
    this.setData({ descExpanded });
    this.applyCollection(this._collection);
  },
  togglePostContent(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    const descExpanded = { ...(this.data.descExpanded || {}), [id]: !(this.data.descExpanded || {})[id] };
    this.setData({ descExpanded });
    this.applyCollection(this._collection);
  },
  togglePostDraft(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    this.setData({ postDraftExpanded: { ...(this.data.postDraftExpanded || {}), [id]: !(this.data.postDraftExpanded || {})[id] } });
  },
  openAlbum(event) {
    const { kind, id, postId } = event.currentTarget.dataset;
    const activity = this.findActivity(id);
    if (!activity) return;
    let title = `${activity.title} · 活动照片`;
    let images = [];
    if (kind === 'post') {
      const post = (activity.posts || []).find(item => item.id === postId);
      if (!post || !post.images.length) return;
      title = `${post.user ? (post.user.displayName || '同窗') : '同窗'} · 活动回忆`;
      images = post.images.map(image => ({ url: image.url, largeThumbUrl: image.largeThumbUrl }));
    } else {
      if (activity.posterUrl) images.push({ url: activity.posterUrl, largeThumbUrl: activity.posterThumbUrl });
      activity.images.forEach(image => images.push({ url: image.url, largeThumbUrl: image.largeThumbUrl }));
    }
    if (!images.length) return;
    const imageMap = this.data.imageMap || {};
    const visibleImages = images.slice(0, ALBUM_PAGE_SIZE).map(image => ({
      ...image,
      cacheKey: image.largeThumbUrl || image.url,
      src: imageMap[image.largeThumbUrl] || ''
    }));
    this.setData({
      album: {
        kind,
        activityId: id,
        postId: postId || '',
        title,
        images,
        visibleImages,
        total: images.length,
        hasMore: visibleImages.length < images.length
      }
    }, () => { this.loadImages().catch(() => {}); });
  },
  loadMoreAlbum() {
    const album = this.data.album;
    if (!album || !album.hasMore) return;
    const imageMap = this.data.imageMap || {};
    const visibleImages = album.images.slice(0, album.visibleImages.length + ALBUM_PAGE_SIZE).map(image => ({
      ...image,
      cacheKey: image.largeThumbUrl || image.url,
      src: imageMap[image.largeThumbUrl] || ''
    }));
    this.setData({
      album: { ...album, visibleImages, hasMore: visibleImages.length < album.images.length }
    }, () => { this.loadImages().catch(() => {}); });
  },
  closeAlbum() {
    this.setData({ album: null });
  },
  async previewAlbumImage(event) {
    const album = this.data.album;
    if (!album) return;
    const target = album.visibleImages[Number(event.currentTarget.dataset.index)];
    if (!target) return;
    try {
      const imageMap = { ...(this.data.imageMap || {}) };
      if (!imageMap[target.url]) {
        imageMap[target.url] = await downloadFile(target.url);
        this.setData({ imageMap });
        this.applyCollection(this._collection);
      }
      const urls = album.visibleImages.map(image => imageMap[image.url] || imageMap[image.largeThumbUrl]).filter(Boolean);
      if (!urls.includes(imageMap[target.url])) urls.push(imageMap[target.url]);
      const current = imageMap[target.url];
      wx.previewImage({ current, urls: urls.length ? urls : [current] });
    } catch (error) {
      toast('图片加载失败，请稍后重试');
    }
  },
  activities() {
    return [...(this.data.thisWeek || []), ...(this.data.upcoming || []), ...(this.data.past || [])];
  },
  findActivity(id) {
    return this.activities().find(activity => activity.id === id);
  },
  async previewActivityImage(event) {
    const { id, type, index } = event.currentTarget.dataset;
    const activity = this.findActivity(id);
    if (!activity) return;
    const targetUrl = type === 'poster' ? activity.posterUrl : (activity.images[Number(index)] && activity.images[Number(index)].url);
    if (!targetUrl) return;
    try {
      const imageMap = { ...(this.data.imageMap || {}) };
      if (!imageMap[targetUrl]) {
        imageMap[targetUrl] = await downloadFile(targetUrl);
        this.setData({ imageMap });
        this.applyCollection(this._collection);
      }
      const urls = [];
      const addPreview = (originalUrl, displayUrl) => {
        const filePath = imageMap[originalUrl] || imageMap[displayUrl];
        if (filePath && !urls.includes(filePath)) urls.push(filePath);
      };
      if (activity.posterUrl) addPreview(activity.posterUrl, activity.posterThumbUrl);
      activity.previewImages.forEach(image => addPreview(image.url, image.thumbUrl || image.url));
      if (!urls.includes(imageMap[targetUrl])) urls.push(imageMap[targetUrl]);
      wx.previewImage({ current: imageMap[targetUrl], urls });
    } catch (error) {
      toast('图片加载失败，请稍后重试');
    }
  },
  async previewPostImage(event) {
    const { activityId, postId, index } = event.currentTarget.dataset;
    const activity = this.findActivity(activityId);
    const post = activity && (activity.posts || []).find(item => item.id === postId);
    if (!post) return;
    const target = post.previewImages[Number(index)];
    if (!target) return;
    try {
      const imageMap = { ...(this.data.imageMap || {}) };
      if (!imageMap[target.url]) {
        imageMap[target.url] = await downloadFile(target.url);
        this.setData({ imageMap });
        this.applyCollection(this._collection);
      }
      const urls = post.previewImages.map(image => imageMap[image.url] || imageMap[image.thumbUrl]).filter(Boolean);
      if (!urls.includes(imageMap[target.url])) urls.push(imageMap[target.url]);
      wx.previewImage({ current: imageMap[target.url], urls });
    } catch (error) {
      toast('图片加载失败，请稍后重试');
    }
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
  onMemoryPlusTouchStart() {
    this._memoryLongPressSuppressTap = false;
  },
  onMemoryPlusLongPress(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    this._memoryLongPressSuppressTap = true;
    haptic();
    this.setData({ postComposerOpen: { ...this.data.postComposerOpen, [id]: true } });
  },
  onMemoryPlusTap(event) {
    if (this._memoryLongPressSuppressTap) {
      this._memoryLongPressSuppressTap = false;
      return;
    }
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    haptic();
    this.choosePostMedia({ currentTarget: { dataset: { id } } });
  },
  closePostComposer(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    haptic();
    const hasDraft = Boolean(
      String(this.data.postContents[id] || '').trim()
      || (this.data.postFiles[id] || []).length
      || this.data.postVideos[id]
      || this.data.postResume[id]
    );
    this.setData({
      postComposerOpen: { ...this.data.postComposerOpen, [id]: false },
      postDraftFlags: { ...this.data.postDraftFlags, [id]: hasDraft }
    });
  },
  choosePostMedia(event) {
    const id = event.currentTarget.dataset.id;
    const existingFiles = this.data.postFiles[id] || [];
    const existingPreviews = this.data.postPreviews[id] || [];
    const remainImages = Math.max(0, MAX_POST_PHOTOS - existingFiles.length);
    const hasVideo = Boolean(this.data.postVideos[id]);
    if (remainImages <= 0 && hasVideo) { toast(`最多添加 ${MAX_POST_PHOTOS} 张图片和 1 个视频`); return; }
    const pickCount = Math.min(MAX_POST_PICK, Math.max(1, remainImages + (hasVideo ? 0 : 1)));
    wx.chooseMedia({
      count: pickCount,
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
        if (skippedImages) toast(`每条回忆最多添加 ${MAX_POST_PHOTOS} 张图片`);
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
        if (Object.keys(nextData).length) {
          nextData.postComposerOpen = { ...this.data.postComposerOpen, [id]: true };
          this.setData(nextData);
        }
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
    const post = activity && (activity.posts || []).find(item => item.id === postId);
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
    const postResume = { ...this.data.postResume };
    const postUploadProgress = { ...this.data.postUploadProgress };
    const postDraftExpanded = { ...this.data.postDraftExpanded };
    delete postContents[id];
    delete postFiles[id];
    delete postPreviews[id];
    delete postVideos[id];
    delete postVideoThumbs[id];
    delete postResume[id];
    delete postUploadProgress[id];
    delete postDraftExpanded[id];
    this.setData({
      postContents,
      postFiles,
      postPreviews,
      postVideos,
      postVideoThumbs,
      postResume,
      postUploadProgress,
      postDraftExpanded,
      postComposerOpen: { ...this.data.postComposerOpen, [id]: false },
      postDraftFlags: { ...this.data.postDraftFlags, [id]: false }
    });
  },
  setPostProgress(id, text) {
    this.setData({ postUploadProgress: { ...this.data.postUploadProgress, [id]: text || '' } });
  },
  async submitPost(event) {
    const id = event.currentTarget.dataset.id;
    if (this.data.postBusyId) return;
    const resumePostId = this.data.postResume[id] || '';
    const files = this.data.postFiles[id] || [];
    const video = this.data.postVideos[id] || '';
    const content = (this.data.postContents[id] || '').trim();
    if (resumePostId) {
      if (!files.length && !video) { this.clearPostDraft(id); toast('没有待继续上传的内容'); return; }
    } else if (!content && !files.length && !video) {
      toast('请填写回忆内容或至少选择图片或视频');
      return;
    }
    const previousIds = new Set(((this.findActivity(id) || {}).posts || []).map(post => post.id));
    this.setData({ postBusyId: id });
    let createdPostId = resumePostId;
    let pendingFiles = resumePostId ? files.slice() : [];
    let videoUploaded = false;
    this.setPostProgress(id, resumePostId ? '正在继续上传回忆…' : '正在发布回忆…');
    const uploadImages = async (postId, startIndex) => {
      const queue = [];
      for (let i = startIndex; i < files.length; i += 1) queue.push(i);
      if (!queue.length) { pendingFiles = []; return; }
      let cursor = 0;
      let completed = startIndex;
      const succeeded = new Set();
      let lastError = null;
      this.setPostProgress(id, `正在上传图片 ${Math.min(startIndex + 1, files.length)}/${files.length}…`);
      const worker = async () => {
        while (cursor < queue.length) {
          const index = queue[cursor];
          cursor += 1;
          try {
            await uploadFile(`/api/activities/${id}/posts/${postId}/images`, {
              filePath: files[index],
              name: 'image'
            });
            succeeded.add(index);
          } catch (error) {
            lastError = error;
          }
          completed += 1;
          this.setPostProgress(id, `正在上传图片 ${Math.min(completed, files.length)}/${files.length}…`);
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
      if (succeeded.size !== queue.length) {
        pendingFiles = files.filter((_, index) => index >= startIndex && !succeeded.has(index));
        throw lastError || new Error('图片上传失败');
      }
      pendingFiles = [];
    };
    try {
      if (resumePostId) {
        if (files.length) await uploadImages(resumePostId, 0);
        if (video) {
          this.setPostProgress(id, '正在上传视频…');
          await uploadFile(`/api/activities/${id}/posts/${resumePostId}/videos`, {
            filePath: video,
            name: 'video',
            timeout: 180000
          });
          videoUploaded = true;
        }
      } else if (!files.length && !video) {
        await request(`/api/activities/${id}/posts`, { method: 'POST', data: { content } });
      } else if (files.length) {
        this.setPostProgress(id, files.length > 1 ? `正在发布回忆（图片 1/${files.length}）…` : '正在发布回忆…');
        const activity = await uploadFile(`/api/activities/${id}/posts`, {
          filePath: files[0],
          name: 'images',
          formData: { content }
        });
        const created = (activity.posts || []).find(post => post.isMine && !previousIds.has(post.id)) || (activity.posts || []).find(post => !previousIds.has(post.id));
        if (!created || !created.id) throw new Error('回忆已提交，但未能定位新记录，请刷新查看');
        createdPostId = created.id;
        if (files.length > 1) await uploadImages(createdPostId, 1);
        else pendingFiles = [];
        if (video) {
          this.setPostProgress(id, '正在上传视频…');
          await uploadFile(`/api/activities/${id}/posts/${createdPostId}/videos`, {
            filePath: video,
            name: 'video',
            timeout: 180000
          });
          videoUploaded = true;
        }
      } else {
        this.setPostProgress(id, '正在发布回忆…');
        const activity = await uploadFile(`/api/activities/${id}/posts`, {
          filePath: video,
          name: 'videos',
          formData: { content },
          timeout: 180000
        });
        const created = (activity.posts || []).find(post => post.isMine && !previousIds.has(post.id)) || (activity.posts || []).find(post => !previousIds.has(post.id));
        createdPostId = created ? created.id : '';
        videoUploaded = true;
        pendingFiles = [];
      }
      this.clearPostDraft(id);
      haptic();
      toast(resumePostId ? '剩余回忆内容已上传完成' : '回忆记录已补充', 'success');
      await this.load();
    } catch (error) {
      if (createdPostId) {
        const pendingVideo = Boolean(video && !videoUploaded);
        const pendingCount = pendingFiles.length + (pendingVideo ? 1 : 0);
        if (pendingCount > 0) {
          const nextData = {
            postResume: { ...this.data.postResume, [id]: createdPostId },
            postContents: { ...this.data.postContents, [id]: '' },
            postFiles: { ...this.data.postFiles, [id]: pendingFiles },
            postPreviews: { ...this.data.postPreviews, [id]: pendingFiles },
            postUploadProgress: { ...this.data.postUploadProgress, [id]: '' }
          };
          if (pendingVideo) {
            nextData.postVideos = { ...this.data.postVideos, [id]: video };
          } else {
            const postVideos = { ...this.data.postVideos };
            const postVideoThumbs = { ...this.data.postVideoThumbs };
            delete postVideos[id];
            delete postVideoThumbs[id];
            nextData.postVideos = postVideos;
            nextData.postVideoThumbs = postVideoThumbs;
          }
          this.setData(nextData);
          haptic();
          toast(`回忆已发布，剩余 ${pendingCount} 项未上传，已保留草稿，可点击「继续上传」`);
          await this.load();
        } else {
          this.clearPostDraft(id);
          toast('回忆记录已补充', 'success');
          await this.load();
        }
      } else {
        this.setPostProgress(id, '');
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
