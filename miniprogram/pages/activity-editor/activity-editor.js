const { request, uploadFile, downloadFile, downloadFiles, getToken } = require('../../utils/request.js');
const { haptic, toast } = require('../../utils/ui.js');
const { isTestAccount } = require('../../utils/access.js');

const ACTIVITY_TYPES = ['运动', '桌游', '亲子游学', '读书会', '社交聚会', '娱乐休闲', '旅行'];
const DEFAULT_ACTIVITY_TYPE = ACTIVITY_TYPES[0];
const OTHER_VALUE = '__OTHER__';
const MAX_IMAGES = 300;
const MAX_PICK = 9;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const UPLOAD_CONCURRENCY = 3;

const pad = value => String(value).padStart(2, '0');
const todayInShanghai = () => {
  const shifted = new Date(Date.now() + 8 * 3600000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
};
const shanghaiDateTimeOf = value => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return { date: todayInShanghai(), time: '14:00' };
  const shifted = new Date(parsed.getTime() + 8 * 3600000);
  return {
    date: `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
    time: `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`
  };
};
const toIsoFromInputs = (date, time) => {
  const [year, month, day] = String(date || '').split('-').map(Number);
  const [hour, minute] = String(time || '14:00').split(':').map(Number);
  if (![year, month, day, hour, minute].every(Number.isFinite)) return '';
  return new Date(Date.UTC(year, month - 1, day, hour - 8, minute)).toISOString();
};
const withWidth = (url, width) => url ? `${url}${url.includes('?') ? '&' : '?'}w=${width}` : '';
const locationTextOf = activity => {
  const name = String(activity.locationName || '').trim();
  const address = String(activity.address || '').trim();
  if (!address || name.includes(address)) return name;
  return name ? `${name} · ${address}` : address;
};

Page({
  data: {
    editingId: '',
    loading: true,
    authorized: false,
    blocked: false,
    saving: false,
    status: '',
    types: [...ACTIVITY_TYPES],
    otherTypeValue: OTHER_VALUE,
    form: {
      title: '',
      type: DEFAULT_ACTIVITY_TYPE,
      customType: '',
      description: '',
      startsDate: todayInShanghai(),
      startsTime: '14:00',
      location: ''
    },
    latitude: null,
    longitude: null,
    hasCoords: false,
    coordSource: '',
    posterFile: '',
    posterPreview: '',
    existingPoster: '',
    hasExistingPoster: false,
    removePoster: false,
    existingImages: [],
    newFiles: [],
    remainingSlots: MAX_IMAGES,
    maxImages: MAX_IMAGES
  },
  onLoad(options) {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    this._unloaded = false;
    const cached = getApp().globalData && getApp().globalData.user;
    if (isTestAccount(cached)) {
      this.blockAccess();
      return;
    }
    let editingId = options && options.id ? options.id : '';
    try { editingId = decodeURIComponent(editingId); } catch (error) {}
    this.setData({ editingId, loading: true, authorized: false, blocked: false });
    this.init(editingId);
  },
  onShow() {
    const cached = getApp().globalData && getApp().globalData.user;
    if (!this.data.blocked && isTestAccount(cached)) this.blockAccess();
  },
  onUnload() {
    this._unloaded = true;
  },
  blockAccess() {
    if (this.data.blocked) return;
    this._canPublish = false;
    this.setData({ loading: false, authorized: false, blocked: true });
    wx.setNavigationBarTitle({ title: '活动' });
    toast('测试账号仅可查看活动内容');
    setTimeout(() => { if (!this._unloaded) this.goBack(); }, 500);
  },
  goBack() {
    wx.switchTab({ url: '/pages/activities/activities' });
  },
  async init(editingId) {
    try {
      const app = getApp();
      await app.ensureBootstrap();
      const me = app.globalData.user;
      if (!me) {
        this.setData({ loading: false, authorized: false, blocked: true });
        toast('登录状态已失效');
        setTimeout(() => { if (!this._unloaded) this.goBack(); }, 700);
        return;
      }
      if (isTestAccount(me)) {
        this.blockAccess();
        return;
      }
      const collection = await request('/api/activities');
      if (collection.canPublish !== true) {
        this.blockAccess();
        return;
      }
      this._canPublish = true;
      const customTypes = (collection.types || []).filter(type => typeof type === 'string' && type && !ACTIVITY_TYPES.includes(type) && type !== '其他类型');
      const types = [...ACTIVITY_TYPES, ...Array.from(new Set(customTypes))];
      if (!editingId) {
        this.setData({ types, loading: false, authorized: true });
        wx.setNavigationBarTitle({ title: '发布活动' });
        return;
      }
      const activity = [...(collection.thisWeek || []), ...(collection.upcoming || []), ...(collection.past || [])].find(item => item.id === editingId);
      if (!activity) throw new Error('活动不存在或已删除');
      if (!activity.canManage) throw new Error('只能编辑自己发布的活动');
      const starts = shanghaiDateTimeOf(activity.startsAt);
      const existingType = activity.type || DEFAULT_ACTIVITY_TYPE;
      const isKnownType = types.includes(existingType);
      const existingImages = (activity.images || []).map(image => ({ index: image.index, url: image.url, src: '', removed: false }));
      const hasCoords = activity.latitude != null && activity.longitude != null;
      this.setData({
        types,
        loading: false,
        authorized: true,
        form: {
          title: activity.title || '',
          type: isKnownType ? existingType : OTHER_VALUE,
          customType: isKnownType ? '' : existingType,
          description: activity.description || '',
          startsDate: starts.date,
          startsTime: starts.time,
          location: locationTextOf(activity)
        },
        latitude: hasCoords ? activity.latitude : null,
        longitude: hasCoords ? activity.longitude : null,
        hasCoords,
        coordSource: hasCoords ? 'existing' : '',
        posterFile: '',
        posterPreview: '',
        existingPoster: '',
        hasExistingPoster: Boolean(activity.posterUrl),
        removePoster: false,
        existingImages,
        newFiles: [],
        remainingSlots: Math.max(0, MAX_IMAGES - existingImages.length)
      });
      wx.setNavigationBarTitle({ title: '编辑活动' });
      if (activity.posterUrl) this.loadExistingPoster(activity);
      if (existingImages.length) this.loadExistingImageThumbs(activity);
    } catch (error) {
      this._canPublish = false;
      this.setData({ loading: false, authorized: false, blocked: true });
      toast(error.message || '加载失败');
      setTimeout(() => { if (!this._unloaded) this.goBack(); }, 700);
    }
  },
  loadExistingPoster(activity) {
    downloadFile(withWidth(activity.posterUrl, 800))
      .then(path => {
        if (!this._unloaded && this.data.editingId === activity.id) this.setData({ existingPoster: path });
      })
      .catch(() => {});
  },
  loadExistingImageThumbs(activity) {
    const images = activity.images || [];
    if (!images.length) return;
    downloadFiles(images.map(image => withWidth(image.url, 480)), 4)
      .then(results => {
        if (this._unloaded || this.data.editingId !== activity.id) return;
        const srcByUrl = new Map();
        images.forEach((image, index) => { if (results[index]) srcByUrl.set(image.url, results[index]); });
        const existingImages = this.data.existingImages.map(item => ({ ...item, src: srcByUrl.get(item.url) || item.src }));
        this.setData({ existingImages });
      })
      .catch(() => {});
  },
  selectType(event) {
    const type = event.currentTarget.dataset.type;
    if (!type || type === this.data.form.type) return;
    haptic();
    this.setData({ 'form.type': type });
  },
  selectOtherType() {
    if (this.data.form.type === OTHER_VALUE) return;
    haptic();
    this.setData({ 'form.type': OTHER_VALUE });
  },
  onCustomTypeInput(event) { this.setData({ 'form.customType': event.detail.value }); },
  onTitleInput(event) { this.setData({ 'form.title': event.detail.value }); },
  onDescInput(event) { this.setData({ 'form.description': event.detail.value }); },
  onDateChange(event) { this.setData({ 'form.startsDate': event.detail.value }); },
  onTimeChange(event) { this.setData({ 'form.startsTime': event.detail.value }); },
  onLocationInput(event) {
    const next = { 'form.location': event.detail.value };
    if (this.data.coordSource === 'existing') {
      Object.assign(next, { latitude: null, longitude: null, hasCoords: false, coordSource: '' });
    }
    this.setData(next);
  },
  chooseLocation() {
    if (this.data.saving) return;
    if (typeof wx.chooseLocation !== 'function') {
      toast('当前版本不支持地图选点，请直接填写地点');
      return;
    }
    wx.chooseLocation({
      success: res => {
        const latitude = Number(res.latitude);
        const longitude = Number(res.longitude);
        const validCoords = Number.isFinite(latitude) && Number.isFinite(longitude);
        const name = String(res.name || res.address || this.data.form.location || '').trim().slice(0, 120);
        haptic();
        this.setData({
          'form.location': name,
          latitude: validCoords ? latitude : this.data.latitude,
          longitude: validCoords ? longitude : this.data.longitude,
          hasCoords: validCoords || this.data.hasCoords,
          coordSource: validCoords ? 'chosen' : this.data.coordSource
        });
      },
      fail: error => {
        const message = String((error && error.errMsg) || '');
        if (message.includes('cancel')) return;
        toast('无法打开地图，请检查定位权限或直接填写地点');
      }
    });
  },
  clearCoords() {
    haptic();
    this.setData({ latitude: null, longitude: null, hasCoords: false, coordSource: '' });
  },
  choosePoster() {
    if (this.data.saving) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: res => {
        const file = (res.tempFiles || [])[0];
        if (!file || !file.tempFilePath) return;
        if (file.size && file.size > MAX_IMAGE_BYTES) { toast('封面图片不能超过 10 MB'); return; }
        this.setData({ posterFile: file.tempFilePath, posterPreview: file.tempFilePath, removePoster: false });
      }
    });
  },
  removePosterTap() {
    if (this.data.saving) return;
    if (this.data.posterFile) this.setData({ posterFile: '', posterPreview: '' });
    else if (this.data.hasExistingPoster) this.setData({ removePoster: true });
  },
  undoRemovePoster() {
    if (this.data.saving) return;
    this.setData({ removePoster: false });
  },
  chooseImages() {
    if (this.data.saving) return;
    const slots = this.data.remainingSlots;
    if (slots <= 0) { toast(`活动照片最多 ${MAX_IMAGES} 张`); return; }
    wx.chooseMedia({
      count: Math.min(MAX_PICK, slots),
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: res => {
        const selected = res.tempFiles || [];
        const valid = selected.filter(file => file.tempFilePath && (!file.size || file.size <= MAX_IMAGE_BYTES));
        if (valid.length < selected.length) toast('已跳过超过 10 MB 的图片');
        if (!valid.length) return;
        const accepted = valid.slice(0, slots).map(file => file.tempFilePath);
        const nextFiles = [...this.data.newFiles, ...accepted];
        const keptExisting = this.data.existingImages.filter(image => !image.removed).length;
        this.setData({ newFiles: nextFiles, remainingSlots: Math.max(0, MAX_IMAGES - keptExisting - nextFiles.length) });
      }
    });
  },
  removeNewImage(event) {
    if (this.data.saving) return;
    const index = Number(event.currentTarget.dataset.index);
    const newFiles = this.data.newFiles.filter((_, i) => i !== index);
    const keptExisting = this.data.existingImages.filter(image => !image.removed).length;
    this.setData({ newFiles, remainingSlots: Math.max(0, MAX_IMAGES - keptExisting - newFiles.length) });
  },
  toggleExistingImage(event) {
    if (this.data.saving) return;
    const index = Number(event.currentTarget.dataset.index);
    const existingImages = this.data.existingImages.map((item, i) => i === index ? { ...item, removed: !item.removed } : item);
    const keptExisting = existingImages.filter(image => !image.removed).length;
    haptic();
    this.setData({ existingImages, remainingSlots: Math.max(0, MAX_IMAGES - keptExisting - this.data.newFiles.length) });
  },
  async saveActivity() {
    if (this.data.saving) return;
    const me = getApp().globalData && getApp().globalData.user;
    if (this.data.blocked || isTestAccount(me)) {
      toast('测试账号仅可查看活动内容');
      return;
    }
    if (this._canPublish !== true) {
      toast('当前账号无法发布活动');
      return;
    }
    const { editingId, form, existingImages, newFiles, posterFile, removePoster } = this.data;
    const isCreating = !editingId;
    const type = form.type === OTHER_VALUE ? String(form.customType || '').trim() : form.type;
    const title = String(form.title || '').trim();
    const description = String(form.description || '').trim();
    const location = String(form.location || '').trim();
    const startsAt = toIsoFromInputs(form.startsDate, form.startsTime);
    if (!title || !type || !description || !location || !startsAt) {
      toast('请补全活动主题、类型、时间、地点和介绍');
      return;
    }
    if (existingImages.filter(item => !item.removed).length + newFiles.length > MAX_IMAGES) {
      toast(`活动照片最多 ${MAX_IMAGES} 张`);
      return;
    }
    const payload = {
      title,
      type,
      description,
      startsAt,
      locationName: location,
      address: '',
      latitude: this.data.hasCoords && this.data.latitude != null ? String(this.data.latitude) : '',
      longitude: this.data.hasCoords && this.data.longitude != null ? String(this.data.longitude) : ''
    };
    if (removePoster) payload.removePoster = 'true';
    this.setData({ saving: true, status: isCreating ? '正在发布活动…' : '正在保存活动信息…' });
    let activityId = editingId;
    let baseSaved = false;
    let uploadedCount = 0;
    const totalUploads = newFiles.length;
    try {
      let saved;
      if (editingId) {
        saved = posterFile
          ? await uploadFile(`/api/activities/${editingId}`, { filePath: posterFile, name: 'poster', formData: payload })
          : await request(`/api/activities/${editingId}`, { method: 'PUT', data: payload });
      } else {
        saved = posterFile
          ? await uploadFile('/api/activities', { filePath: posterFile, name: 'poster', formData: payload })
          : await request('/api/activities', { method: 'POST', data: payload });
      }
      if (!saved || !saved.id) throw new Error('活动保存失败，请稍后重试');
      activityId = saved.id;
      baseSaved = true;
      if (isCreating) {
        this.setData({ editingId: activityId });
        wx.setNavigationBarTitle({ title: '编辑活动' });
      }
      const removed = this.data.existingImages.filter(item => item.removed).sort((a, b) => b.index - a.index);
      for (let i = 0; i < removed.length; i += 1) {
        const item = removed[i];
        this.setData({ status: `正在移除照片 ${i + 1}/${removed.length}…` });
        await request(`/api/activities/${activityId}/images/${item.index}`, { method: 'DELETE' });
        const kept = this.data.existingImages
          .filter(image => image.index !== item.index)
          .map(image => image.index > item.index ? { ...image, index: image.index - 1 } : image);
        this.setData({ existingImages: kept, remainingSlots: Math.max(0, MAX_IMAGES - kept.length - this.data.newFiles.length) });
      }
      while (this.data.newFiles.length) {
        const batch = this.data.newFiles.slice(0, UPLOAD_CONCURRENCY);
        const batchStart = uploadedCount + 1;
        const batchEnd = Math.min(totalUploads, uploadedCount + batch.length);
        this.setData({ status: batch.length > 1 ? `正在上传照片 ${batchStart}-${batchEnd}/${totalUploads}…` : `正在上传照片 ${batchStart}/${totalUploads}…` });
        const results = await Promise.allSettled(batch.map(filePath => uploadFile(`/api/activities/${activityId}/images`, { filePath, name: 'images' })));
        const successCounts = new Map();
        let failure = null;
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            const path = batch[index];
            successCounts.set(path, (successCounts.get(path) || 0) + 1);
            uploadedCount += 1;
          } else if (!failure) {
            failure = result.reason;
          }
        });
        const remainingFiles = this.data.newFiles.filter(filePath => {
          const count = successCounts.get(filePath) || 0;
          if (!count) return true;
          successCounts.set(filePath, count - 1);
          return false;
        });
        const keptExisting = this.data.existingImages.filter(image => !image.removed).length;
        this.setData({ newFiles: remainingFiles, remainingSlots: Math.max(0, MAX_IMAGES - keptExisting - remainingFiles.length) });
        if (failure) throw failure;
      }
      haptic();
      toast(isCreating ? '活动已发布' : '活动已更新', 'success');
      this.setData({ saving: false, status: '' });
      setTimeout(() => { if (!this._unloaded) this.goBack(); }, 500);
    } catch (error) {
      const pendingRemoved = this.data.existingImages.filter(item => item.removed).length;
      const pendingCount = this.data.newFiles.length + pendingRemoved;
      this.setData({ saving: false, status: '' });
      if (baseSaved && pendingCount > 0) {
        haptic();
        toast(isCreating ? `活动已发布，剩余 ${pendingCount} 项未完成，可再次点保存重试` : `已保存，剩余 ${pendingCount} 项未完成，可再次点保存重试`);
      } else {
        toast(error.message || '保存失败，请稍后重试');
      }
    }
  }
});
