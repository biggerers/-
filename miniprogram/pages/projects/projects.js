const { request, uploadFile, downloadFile, getToken } = require('../../utils/request.js');
const fmt = require('../../utils/format.js');

Page({
  data: {
    loading: true,
    projects: [],
    tab: 'mine',
    tabs: [],
    visibleProjects: [],
    commentDrafts: {},
    editor: false,
    editorMode: 'create',
    editingId: '',
    form: { name: '', description: '', plannedAt: '', closed: false },
    closedIndex: 0,
    closedOptions: ['进行中', '已结项'],
    updateTarget: null,
    updateContent: '',
    updateFiles: [],
    updatePreviews: [],
    saving: false
  },
  onShow() {
    if (!getToken()) { wx.reLaunch({ url: '/pages/login/login' }); return; }
    this.load();
  },
  async load() {
    try {
      await getApp().ensureBootstrap(true);
      const projects = await request('/api/projects');
      this.setData({ loading: false });
      this.applyProjects(projects);
      this.loadProjectImages(projects);
    } catch (error) {
      if (error.status !== 401) { this.setData({ loading: false }); wx.showToast({ title: error.message, icon: 'none' }); }
    }
  },
  imageKey(projectId, updateId, index) { return `${projectId}_${updateId}_${index}`; },
  applyProjects(rawProjects) {
    const imageMap = this.data.imageMap || {};
    const projects = (rawProjects || []).map(project => ({
      ...project,
      plannedText: fmt.date(project.plannedAt),
      createdText: fmt.date(project.createdAt),
      closedText: project.closedAt ? fmt.date(project.closedAt, true) : '',
      updates: (project.updates || []).map(update => ({
        ...update,
        dateText: fmt.date(update.createdAt, true),
        images: (update.images || []).map(image => ({
          ...image,
          src: imageMap[this.imageKey(project.id, update.id, image.index)] || ''
        }))
      })),
      comments: (project.comments || []).map(comment => ({
        ...comment,
        dateText: fmt.date(comment.createdAt, true)
      }))
    }));
    const myProjects = projects.filter(project => project.isMine);
    const partnerProjects = projects.filter(project => !project.isMine);
    const tabs = [
      { key: 'mine', label: '我的项目', count: myProjects.length },
      { key: 'partners', label: '伙伴项目', count: partnerProjects.length }
    ];
    let tab = this.data.tab;
    if (!tabs.some(item => item.key === tab)) tab = 'mine';
    const visibleProjects = tab === 'mine' ? myProjects : partnerProjects;
    this.setData({ projects, tabs, tab, visibleProjects });
  },
  async loadProjectImages(rawProjects) {
    const imageMap = { ...(this.data.imageMap || {}) };
    let changed = false;
    for (const project of rawProjects || []) {
      for (const update of project.updates || []) {
        for (const image of update.images || []) {
          const key = this.imageKey(project.id, update.id, image.index);
          if (imageMap[key]) continue;
          try {
            imageMap[key] = await downloadFile(image.url);
            changed = true;
          } catch (error) { /* 忽略单张失败 */ }
        }
      }
    }
    if (changed) {
      this.setData({ imageMap });
      this.applyProjects(this.data.projects);
    }
  },
  switchTab(event) {
    this.setData({ tab: event.currentTarget.dataset.key });
    this.applyProjects(this.data.projects);
  },
  async reloadProjects() {
    try {
      const projects = await request('/api/projects');
      this.applyProjects(projects);
      this.loadProjectImages(projects);
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
  },
  previewImage(event) {
    const current = event.currentTarget.dataset.src;
    const urls = [];
    this.data.visibleProjects.forEach(project => (project.updates || []).forEach(update => (update.images || []).forEach(image => { if (image.src) urls.push(image.src); })));
    wx.previewImage({ current, urls: urls.length ? urls : [current] });
  },
  openCreate() {
    this.setData({ editor: true, editorMode: 'create', editingId: '', form: { name: '', description: '', plannedAt: fmt.today(), closed: false }, closedIndex: 0 });
  },
  openEdit(event) {
    const id = event.currentTarget.dataset.id;
    const project = this.data.projects.find(item => item.id === id);
    if (!project) return;
    this.setData({ editor: true, editorMode: 'edit', editingId: id, form: { name: project.name, description: project.description, plannedAt: project.plannedAt, closed: Boolean(project.closed) }, closedIndex: project.closed ? 1 : 0 });
  },
  closeEditor() { if (!this.data.saving) this.setData({ editor: false }); },
  onNameInput(event) { this.setData({ form: { ...this.data.form, name: event.detail.value } }); },
  onDescriptionInput(event) { this.setData({ form: { ...this.data.form, description: event.detail.value } }); },
  onPlannedChange(event) { this.setData({ form: { ...this.data.form, plannedAt: event.detail.value } }); },
  onClosedChange(event) {
    const index = Number(event.detail.value);
    this.setData({ closedIndex: index, form: { ...this.data.form, closed: index === 1 } });
  },
  async saveProject() {
    if (this.data.saving) return;
    const { form, editorMode, editingId } = this.data;
    if (!form.name.trim() || !form.description.trim() || !form.plannedAt) { wx.showToast({ title: '请填写项目名称、项目说明和计划完成时间', icon: 'none' }); return; }
    this.setData({ saving: true });
    try {
      if (editorMode === 'edit') {
        await request(`/api/projects/${editingId}`, { method: 'PATCH', data: form });
        wx.showToast({ title: '项目已更新', icon: 'success' });
      } else {
        await request('/api/projects', { method: 'POST', data: form });
        wx.showToast({ title: '项目已创建', icon: 'success' });
      }
      this.setData({ editor: false });
      await this.reloadProjects();
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
    finally { this.setData({ saving: false }); }
  },
  async toggleClosed(event) {
    const id = event.currentTarget.dataset.id;
    const project = this.data.projects.find(item => item.id === id);
    if (!project) return;
    try {
      await request(`/api/projects/${project.id}`, { method: 'PATCH', data: { closed: !project.closed } });
      wx.showToast({ title: project.closed ? '项目已重新打开' : '项目已结项', icon: 'success' });
      await this.reloadProjects();
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
  },
  removeProject(event) {
    const id = event.currentTarget.dataset.id;
    const project = this.data.projects.find(item => item.id === id);
    if (!project) return;
    wx.showModal({
      title: '删除项目',
      content: `确定删除项目「${project.name}」吗？过程更新和评论也会一起移除。`,
      success: async res => {
        if (!res.confirm) return;
        try {
          await request(`/api/projects/${id}`, { method: 'DELETE' });
          wx.showToast({ title: '项目已删除', icon: 'success' });
          await this.reloadProjects();
        } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
      }
    });
  },
  openUpdate(event) {
    const id = event.currentTarget.dataset.id;
    const project = this.data.projects.find(item => item.id === id);
    if (!project) return;
    this.setData({ updateTarget: project, updateContent: '', updateFiles: [], updatePreviews: [] });
  },
  closeUpdate() { if (!this.data.saving) this.setData({ updateTarget: null, updateContent: '', updateFiles: [], updatePreviews: [] }); },
  onUpdateContent(event) { this.setData({ updateContent: event.detail.value }); },
  chooseUpdateImages() {
    const remain = 6 - this.data.updatePreviews.length;
    if (remain <= 0) { wx.showToast({ title: '一次最多上传 6 张图片', icon: 'none' }); return; }
    wx.chooseMedia({
      count: remain, mediaType: ['image'], sizeType: ['compressed'],
      success: res => {
        const paths = (res.tempFiles || []).map(item => item.tempFilePath).filter(Boolean);
        this.setData({
          updateFiles: [...this.data.updateFiles, ...paths].slice(0, 6),
          updatePreviews: [...this.data.updatePreviews, ...paths].slice(0, 6)
        });
      }
    });
  },
  removeUpdateImage(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.setData({
      updateFiles: this.data.updateFiles.filter((_, i) => i !== index),
      updatePreviews: this.data.updatePreviews.filter((_, i) => i !== index)
    });
  },
  async submitUpdate() {
    if (this.data.saving || !this.data.updateTarget) return;
    const { updateTarget, updateContent, updateFiles } = this.data;
    if (!updateContent.trim() && !updateFiles.length) { wx.showToast({ title: '请填写更新内容或上传图片', icon: 'none' }); return; }
    this.setData({ saving: true });
    try {
      let project;
      if (updateFiles.length) {
        project = await uploadFile(`/api/projects/${updateTarget.id}/updates`, { filePath: updateFiles[0], name: 'images', formData: { content: updateContent.trim() } });
        const createdUpdate = (project.updates || [])[0];
        if (createdUpdate) {
          for (let index = 1; index < updateFiles.length; index += 1) {
            project = await uploadFile(`/api/projects/${updateTarget.id}/updates/${createdUpdate.id}/images`, { filePath: updateFiles[index], name: 'image' });
          }
        }
      } else {
        project = await request(`/api/projects/${updateTarget.id}/updates`, { method: 'POST', data: { content: updateContent.trim() } });
      }
      this.setData({ updateTarget: null, updateContent: '', updateFiles: [], updatePreviews: [] });
      wx.showToast({ title: '过程更新已添加', icon: 'success' });
      await this.reloadProjects();
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
    finally { this.setData({ saving: false }); }
  },
  removeUpdate(event) {
    const { id, updateId } = event.currentTarget.dataset;
    wx.showModal({
      title: '删除过程更新',
      content: '确定删除这条过程更新吗？',
      success: async res => {
        if (!res.confirm) return;
        try {
          await request(`/api/projects/${id}/updates/${updateId}`, { method: 'DELETE' });
          wx.showToast({ title: '更新已删除', icon: 'success' });
          await this.reloadProjects();
        } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
      }
    });
  },
  onCommentInput(event) {
    const id = event.currentTarget.dataset.id;
    this.setData({ commentDrafts: { ...this.data.commentDrafts, [id]: event.detail.value } });
  },
  async submitComment(event) {
    const id = event.currentTarget.dataset.id;
    const content = (this.data.commentDrafts[id] || '').trim();
    if (!content) { wx.showToast({ title: '请先写下评论内容', icon: 'none' }); return; }
    try {
      await request(`/api/projects/${id}/comments`, { method: 'POST', data: { content } });
      this.setData({ commentDrafts: { ...this.data.commentDrafts, [id]: '' } });
      wx.showToast({ title: '评论已发表', icon: 'success' });
      await this.reloadProjects();
    } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); }
  },
  noop() {}
});
