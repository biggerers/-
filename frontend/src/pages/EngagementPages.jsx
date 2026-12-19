import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, CalendarDays, CheckCircle2, Clock3, FolderKanban, Heart, MessageCircle, Pencil, Plus, RefreshCw, Send, Sparkles, Trash2 } from 'lucide-react';
import { api, getToken } from '../api.js';
import { cn, date, today } from '../utils.js';
import { Avatar, Badge, Button, EmptyState, Field, IconButton, Modal, PageLoading, SectionHeader } from '../components/UI.jsx';

const bookCategories = ['心理成长', '文学艺术', '科学科普', '思维方法', '社会科学', '自我提升', '其他'];
const emptyProjectForm = () => ({ name: '', description: '', plannedAt: today(), closed: false });
const MAX_UPDATE_IMAGES = 6;

const emptyBookForm = () => ({ title: '', author: '', category: '心理成长', recommendation: '' });

function BookCover({ coverUrl, title }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!coverUrl) { setUrl(''); return undefined; }
    let active = true;
    fetch(coverUrl, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then(response => response.ok ? response.blob() : Promise.reject(new Error('封面加载失败')))
      .then(blob => { if (active) setUrl(URL.createObjectURL(blob)); })
      .catch(() => { if (active) setUrl(''); });
    return () => { active = false; };
  }, [coverUrl]);
  useEffect(() => () => { if (url.startsWith('blob:')) URL.revokeObjectURL(url); }, [url]);
  return url ? <img className="book-cover-image" src={url} alt={`${title || '书籍'}封面`} /> : <span className="book-cover"><BookOpen size={23} /></span>;
}

function ProjectImage({ url, alt }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let active = true;
    fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then(response => response.ok ? response.blob() : Promise.reject(new Error('图片加载失败')))
      .then(blob => { if (active) setSrc(URL.createObjectURL(blob)); })
      .catch(() => { if (active) setSrc(''); });
    return () => { active = false; };
  }, [url]);
  useEffect(() => () => { if (src.startsWith('blob:')) URL.revokeObjectURL(src); }, [src]);
  return src ? <img className="project-update-image" src={src} alt={alt} /> : <span className="project-update-image loading" />;
}

export function ReadingPage({ bootstrap, notify }) {
  const me = bootstrap.user;
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState(me.role === 'ADMIN' ? 'admin' : 'mine');
  const [editor, setEditor] = useState(null);
  const [form, setForm] = useState(emptyBookForm());
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState('');
  const [removeCover, setRemoveCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [drafts, setDrafts] = useState({});
  const load = useCallback(async () => {
    setLoading(true);
    try { setBooks(await api('/api/books')); }
    catch (err) { notify(err.message, 'error'); }
    finally { setLoading(false); }
  }, [notify]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => () => { if (coverPreview.startsWith('blob:')) URL.revokeObjectURL(coverPreview); }, [coverPreview]);

  const openCreate = () => {
    setForm(emptyBookForm()); setCoverFile(null); setCoverPreview(''); setRemoveCover(false);
    setEditor({ mode: 'create', book: null });
  };
  const openEdit = book => {
    setForm({ title: book.title, author: book.author, category: book.category || '其他', recommendation: book.recommendation });
    setCoverFile(null); setCoverPreview(''); setRemoveCover(false);
    setEditor({ mode: 'edit', book });
  };
  const closeEditor = () => { setEditor(null); setCoverFile(null); setCoverPreview(''); setRemoveCover(false); };
  const chooseCover = file => {
    if (coverPreview.startsWith('blob:')) URL.revokeObjectURL(coverPreview);
    setCoverFile(file || null); setCoverPreview(file ? URL.createObjectURL(file) : ''); setRemoveCover(false);
  };
  const saveBook = async event => {
    event.preventDefault();
    if (!editor || !form.title.trim() || !form.author.trim() || !form.recommendation.trim()) { notify('请填写书名、作者和读书推荐', 'error'); return; }
    setSaving(true);
    try {
      const body = new FormData();
      Object.entries(form).forEach(([key, value]) => body.append(key, value));
      if (coverFile) body.append('cover', coverFile);
      if (removeCover) body.append('removeCover', 'true');
      const result = await api(editor.mode === 'edit' ? `/api/books/${editor.book.id}` : '/api/books', { method: editor.mode === 'edit' ? 'PUT' : 'POST', body });
      closeEditor();
      notify(editor.mode === 'edit' ? `《${result.title}》已更新` : `《${result.title}》已记录`);
      await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const removeBook = async book => {
    if (!window.confirm(`确定删除《${book.title}》吗？相关点赞和点评也会一起移除。`)) return;
    try {
      await api(`/api/books/${book.id}`, { method: 'DELETE' });
      notify(`《${book.title}》已删除`);
      await load();
    } catch (err) { notify(err.message, 'error'); }
  };
  const like = async book => {
    try {
      const result = await api(`/api/books/${book.id}/like`, { method: 'POST' });
      setBooks(current => current.map(item => item.id === book.id ? { ...item, likeCount: result.likeCount, likedByMe: result.likedByMe } : item));
      notify(result.likedByMe ? `已为《${book.title}》点赞` : '已撤回点赞');
    } catch (err) { notify(err.message, 'error'); }
  };
  const comment = async book => {
    const content = drafts[book.id] || '';
    if (!content.trim()) { notify('请先写点评内容', 'error'); return; }
    try {
      await api(`/api/books/${book.id}/comments`, { method: 'POST', body: { content } });
      setDrafts(current => ({ ...current, [book.id]: '' }));
      notify('点评已发表');
      await load();
    } catch (err) { notify(err.message, 'error'); }
  };

  const bookCard = book => {
    const mine = book.owner?.id === me.id;
    const canManage = me.role === 'ADMIN' || mine;
    const showComments = Boolean(expanded[book.id]);
    return <article className="card book-card" key={book.id}>
      <div className="book-head">
        <BookCover coverUrl={book.coverUrl} title={book.title} />
        <div className="book-head-main">
          <div className="book-title-row"><h3>{book.title}</h3><Badge tone={book.source === 'ADMIN' ? 'success' : 'blue'}>{book.source === 'ADMIN' ? '管理员推荐' : '学生记录'}</Badge></div>
          <p>{book.author} · {book.category}</p>
          {book.owner ? <div className="book-owner"><Avatar user={book.owner} size="sm" /><span>{book.owner.displayName} 读后记录</span></div> : <div className="book-owner"><Sparkles size={13} /><span>管理员精选</span></div>}
        </div>
        {canManage && <div className="book-card-tools"><IconButton icon={Pencil} label={`编辑《${book.title}》`} onClick={() => openEdit(book)} /><IconButton icon={Trash2} label={`删除《${book.title}》`} onClick={() => removeBook(book)} /></div>}
      </div>
      <p className="book-recommendation">{book.recommendation}</p>
      <div className="book-actions">
        <button type="button" className={cn('book-like', book.likedByMe && 'liked')} disabled={mine} onClick={() => like(book)} aria-label={`为《${book.title}》点赞`}><Heart size={16} fill={book.likedByMe ? 'currentColor' : 'none'} /><span>{book.likeCount || 0} 赞</span></button>
        <button type="button" className="text-button" onClick={() => setExpanded(current => ({ ...current, [book.id]: !current[book.id] }))}><MessageCircle size={14} />{book.comments.length} 条点评</button>
        <small>{date(book.createdAt)}</small>
      </div>
      {showComments && <div className="book-comments">
        {book.comments.length ? book.comments.map(item => <div className="book-comment" key={item.id}><Avatar user={item.user} size="sm" /><div><b>{item.user?.displayName || '同窗'}</b><small>{date(item.createdAt, true)}</small><p>{item.content}</p></div></div>) : <p className="book-comment-empty">还没有点评，来做第一个留言的伙伴。</p>}
        {!mine && <div className="book-comment-form"><textarea rows="2" value={drafts[book.id] || ''} onChange={event => setDrafts(current => ({ ...current, [book.id]: event.target.value }))} placeholder="写下你的想法或读后问题…" /><Button size="sm" icon={Send} onClick={() => comment(book)}>发表点评</Button></div>}
        {mine && <div className="book-comment-tip">这是你记录的书，伙伴们可以在这里点赞和点评。</div>}
      </div>}
    </article>;
  };

  const adminBooks = books.filter(book => book.source === 'ADMIN');
  const myBooks = books.filter(book => book.owner?.id === me.id);
  const studentBooks = books.filter(book => book.source === 'STUDENT');
  const partnerBooks = studentBooks.filter(book => book.owner?.id !== me.id);
  const tabs = me.role === 'ADMIN'
    ? [{ key: 'admin', label: '管理员推荐', count: adminBooks.length }, { key: 'students', label: '学生记录', count: studentBooks.length }]
    : [{ key: 'mine', label: '我记录的书', count: myBooks.length }, { key: 'partners', label: '伙伴记录', count: partnerBooks.length }, { key: 'admin', label: '管理员推荐', count: adminBooks.length }];
  const visibleBooks = tab === 'mine' ? myBooks : tab === 'partners' ? partnerBooks : tab === 'admin' ? adminBooks : studentBooks;
  const activeTab = tabs.find(item => item.key === tab) || tabs[0];
  const sectionDescription = { mine: '你记录过的每一本书都在这里，可随时编辑或删除。', partners: '伙伴读后记录的真实推荐。', admin: '由管理员置顶的阅读建议。', students: '同学们读完后的真实推荐。' }[tab];

  return <div className="page-enter reading-page">
    <div className="page-title-row with-title-icons"><div><h1>阅读</h1><p>{me.role === 'ADMIN' ? '发布推荐新书，也看看同学们读完后的真实反馈。' : '先管理自己的记录，也去支持伙伴的书单。'}</p></div><div className="title-icon-actions"><IconButton className="title-icon-button" icon={Plus} label={me.role === 'ADMIN' ? '发布推荐' : '我要记录'} onClick={openCreate} /></div></div>
    <div className="reading-toolbar card">
      <div className="segmented">{tabs.map(item => <button key={item.key} className={tab === item.key ? 'active' : ''} onClick={() => setTab(item.key)}>{item.label} <b>{item.count}</b></button>)}</div>
      <Button variant="ghost" size="sm" icon={RefreshCw} onClick={load} loading={loading}>刷新书单</Button>
    </div>
    {loading ? <PageLoading label="正在加载小组书单…" /> : <section className="reading-section">
      <SectionHeader title={activeTab.label} description={sectionDescription} />
      <div className="book-grid">{visibleBooks.length ? visibleBooks.map(bookCard) : <EmptyState icon={BookOpen} title={tab === 'mine' ? '还没有记录过书' : '这里暂时没有书'} description={tab === 'mine' ? '点击右上角“我要记录”，写下你的第一份推荐。' : '其他伙伴记录后会显示在这里。'} action={tab === 'mine' ? <Button icon={Plus} onClick={openCreate}>我要记录</Button> : null} />}</div>
    </section>}

    {editor && <Modal
      title={editor.mode === 'edit' ? `编辑记录 · ${editor.book.title}` : me.role === 'ADMIN' ? '发布推荐新书' : '我要记录'}
      description={editor.mode === 'edit' ? '修改后会同步更新书单；封面可以不改，也可以重新上传。' : '写下书名、作者和推荐理由，也可以上传一张封面照片。'}
      width="680px"
      onClose={closeEditor}
      footer={<><Button variant="ghost" onClick={closeEditor}>取消</Button><Button type="submit" form="book-editor-form" loading={saving}>{editor.mode === 'edit' ? '保存修改' : me.role === 'ADMIN' ? '发布推荐' : '发布记录'}</Button></>}
    >
      <form id="book-editor-form" className="form-grid" onSubmit={saveBook}>
        <div className="field"><span className="field-label">封面照片<small>可选 · JPG / PNG / WebP，不超过 5MB</small></span>
          <div className="book-cover-editor">
            <div className="book-cover-preview">{coverPreview ? <img src={coverPreview} alt="封面预览" /> : editor.book?.coverUrl ? <BookCover coverUrl={editor.book.coverUrl} title={editor.book.title} /> : <span className="book-cover"><BookOpen size={23} /></span>}</div>
            <div className="book-cover-actions">
              <label className="plan-file-input"><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => chooseCover(event.target.files?.[0])} /><span>{coverFile ? coverFile.name : '选择封面照片（可选）'}</span></label>
              {coverFile && <button type="button" className="text-button muted" onClick={() => chooseCover(null)}>清除选择</button>}
              {editor.book?.coverUrl && !coverFile && <label className="book-remove-cover"><input type="checkbox" checked={removeCover} onChange={event => setRemoveCover(event.target.checked)} />移除当前封面</label>}
            </div>
          </div>
        </div>
        <div className="grid-2"><Field label="书名" required><input value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} placeholder="例如：被讨厌的勇气" required /></Field><Field label="作者" required><input value={form.author} onChange={event => setForm({ ...form, author: event.target.value })} placeholder="例如：岸见一郎" required /></Field></div>
        <Field label="分类"><select value={form.category} onChange={event => setForm({ ...form, category: event.target.value })}>{bookCategories.map(category => <option key={category} value={category}>{category}</option>)}</select></Field>
        <Field label="读书推荐" required hint="说说为什么值得读"><textarea rows="4" value={form.recommendation} onChange={event => setForm({ ...form, recommendation: event.target.value })} placeholder="这本书讲了什么？读完后你有什么变化？" required /></Field>
      </form>
    </Modal>}
  </div>;
}

export function ProjectsPage({ bootstrap, notify }) {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('mine');
  const [editor, setEditor] = useState(null);
  const [form, setForm] = useState(emptyProjectForm());
  const [updateTarget, setUpdateTarget] = useState(null);
  const [updateContent, setUpdateContent] = useState('');
  const [updateFiles, setUpdateFiles] = useState([]);
  const [commentDrafts, setCommentDrafts] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setProjects(await api('/api/projects')); }
    catch (err) { notify(err.message, 'error'); }
    finally { setLoading(false); }
  }, [notify]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => () => { updateFiles.forEach(item => { if (item.preview.startsWith('blob:')) URL.revokeObjectURL(item.preview); }); }, [updateFiles]);

  const replaceProject = updated => setProjects(current => current.map(item => item.id === updated.id ? updated : item));
  const openCreate = () => { setForm(emptyProjectForm()); setEditor({ mode: 'create', project: null }); };
  const openEdit = project => { setForm({ name: project.name, description: project.description, plannedAt: project.plannedAt, closed: project.closed }); setEditor({ mode: 'edit', project }); };
  const saveProject = async event => {
    event.preventDefault();
    if (!editor) return;
    if (!form.name.trim() || !form.description.trim() || !form.plannedAt) { notify('请填写项目名称、项目说明和计划完成时间', 'error'); return; }
    setSaving(true);
    try {
      const result = await api(editor.mode === 'edit' ? `/api/projects/${editor.project.id}` : '/api/projects', { method: editor.mode === 'edit' ? 'PATCH' : 'POST', body: form });
      const mode = editor.mode;
      setEditor(null);
      if (mode === 'edit') { replaceProject(result); notify('项目已更新'); }
      else { notify('项目已创建'); await load(); }
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const toggleClosed = async project => {
    try {
      const result = await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { closed: !project.closed } });
      replaceProject(result);
      notify(result.closed ? '项目已结项' : '项目已重新打开');
    } catch (err) { notify(err.message, 'error'); }
  };
  const removeProject = async project => {
    if (!window.confirm(`确定删除项目「${project.name}」吗？过程更新和评论也会一起移除。`)) return;
    try {
      await api(`/api/projects/${project.id}`, { method: 'DELETE' });
      setProjects(current => current.filter(item => item.id !== project.id));
      notify('项目已删除');
    } catch (err) { notify(err.message, 'error'); }
  };
  const openUpdate = project => { setUpdateTarget(project); setUpdateContent(''); setUpdateFiles([]); };
  const closeUpdate = () => {
    updateFiles.forEach(item => { if (item.preview.startsWith('blob:')) URL.revokeObjectURL(item.preview); });
    setUpdateTarget(null); setUpdateContent(''); setUpdateFiles([]);
  };
  const chooseImages = fileList => {
    const picked = Array.from(fileList || []).filter(file => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type));
    if (!picked.length) { notify('请选择 JPG、PNG 或 WebP 图片', 'error'); return; }
    setUpdateFiles(current => {
      if (current.length + picked.length > MAX_UPDATE_IMAGES) notify(`一次最多上传 ${MAX_UPDATE_IMAGES} 张图片`, 'error');
      return [...current, ...picked.map(file => ({ file, preview: URL.createObjectURL(file) }))].slice(0, MAX_UPDATE_IMAGES);
    });
  };
  const dropImage = index => setUpdateFiles(current => current.filter((item, position) => {
    if (position === index && item.preview.startsWith('blob:')) URL.revokeObjectURL(item.preview);
    return position !== index;
  }));
  const submitUpdate = async event => {
    event.preventDefault();
    if (!updateTarget) return;
    if (!updateContent.trim() && !updateFiles.length) { notify('请填写更新内容或上传图片', 'error'); return; }
    setSaving(true);
    try {
      const body = new FormData();
      body.append('content', updateContent);
      updateFiles.forEach(item => body.append('images', item.file));
      const result = await api(`/api/projects/${updateTarget.id}/updates`, { method: 'POST', body });
      replaceProject(result);
      closeUpdate();
      notify('过程更新已添加');
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const removeUpdate = async (project, update) => {
    if (!window.confirm('确定删除这条过程更新吗？')) return;
    try {
      const result = await api(`/api/projects/${project.id}/updates/${update.id}`, { method: 'DELETE' });
      replaceProject(result);
      notify('更新已删除');
    } catch (err) { notify(err.message, 'error'); }
  };
  const comment = async project => {
    const content = commentDrafts[project.id] || '';
    if (!content.trim()) { notify('请先写下评论内容', 'error'); return; }
    try {
      const result = await api(`/api/projects/${project.id}/comments`, { method: 'POST', body: { content } });
      setCommentDrafts(current => ({ ...current, [project.id]: '' }));
      replaceProject(result);
      notify('评论已发表');
    } catch (err) { notify(err.message, 'error'); }
  };

  const myProjects = projects.filter(project => project.isMine);
  const partnerProjects = projects.filter(project => !project.isMine);
  const tabs = [{ key: 'mine', label: '我的项目', count: myProjects.length }, { key: 'partners', label: '伙伴项目', count: partnerProjects.length }];
  const visibleProjects = tab === 'mine' ? myProjects : partnerProjects;
  const sectionDescription = tab === 'mine'
    ? '项目名、说明、计划完成时间和是否结项都可以随时调整；过程更新按时间倒序展示。'
    : '看看伙伴们正在做的项目，在下方给他们留言。';

  const projectCard = project => <article className={cn('card project-card', project.closed && 'closed')} key={project.id}>
    <div className="project-head">
      <div className="project-head-main">
        <div className="project-title-row"><h3>{project.name}</h3><Badge tone={project.closed ? 'muted' : 'success'}>{project.closed ? '已结项' : '进行中'}</Badge></div>
        <p className="project-description">{project.description}</p>
        <div className="project-meta">
          <span><CalendarDays size={13} />计划完成 {date(project.plannedAt)}</span>
          <span><Clock3 size={13} />创建 {date(project.createdAt)}</span>
          {project.closedAt && <span><CheckCircle2 size={13} />结项 {date(project.closedAt, true)}</span>}
        </div>
        {!project.isMine && <div className="project-owner"><Avatar user={project.owner} size="sm" /><span>{project.owner?.displayName || '同窗'} 的项目</span></div>}
      </div>
      {project.isMine && <div className="project-card-tools">
        <Button size="sm" variant="soft" icon={CheckCircle2} onClick={() => toggleClosed(project)}>{project.closed ? '重新打开' : '结项'}</Button>
        <Button size="sm" variant="ghost" icon={Pencil} onClick={() => openEdit(project)}>编辑</Button>
        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => removeProject(project)}>删除</Button>
      </div>}
    </div>

    <div className="project-updates">
      <div className="project-updates-head"><b>过程更新</b><Badge tone="muted">{project.updateCount} 次</Badge>
        {project.isMine && !project.closed && <Button size="sm" icon={Plus} onClick={() => openUpdate(project)}>添加更新</Button>}
      </div>
      {project.updates.length ? <ol className="project-timeline">{project.updates.map(update => <li className="project-update" key={update.id}>
        <span className="project-update-dot" />
        <div className="project-update-body">
          <div className="project-update-top"><time>{date(update.createdAt, true)}</time>{project.isMine && <button type="button" className="text-button muted" onClick={() => removeUpdate(project, update)}>删除</button>}</div>
          {update.content && <p>{update.content}</p>}
          {update.images.length ? <div className="project-update-images">{update.images.map(image => <ProjectImage key={image.index} url={image.url} alt={`${project.name} 的过程更新图片`} />)}</div> : null}
        </div>
      </li>)}</ol> : <p className="project-updates-empty">{project.isMine ? '还没有过程更新，记录下第一笔进展吧。' : '这个项目还没有过程更新。'}</p>}
    </div>

    <div className="project-comments">
      <div className="project-comments-head"><MessageCircle size={14} /><b>伙伴评论</b><Badge tone="muted">{project.commentCount} 条</Badge></div>
      {project.comments.length ? project.comments.map(item => <div className="book-comment" key={item.id}><Avatar user={item.user} size="sm" /><div><b>{item.user?.displayName || '同窗'}</b><small>{date(item.createdAt, true)}</small><p>{item.content}</p></div></div>) : <p className="book-comment-empty">还没有评论。</p>}
      {!project.isMine && <div className="book-comment-form"><textarea rows="2" value={commentDrafts[project.id] || ''} onChange={event => setCommentDrafts(current => ({ ...current, [project.id]: event.target.value }))} placeholder="写下你的想法或鼓励…" /><Button size="sm" icon={Send} onClick={() => comment(project)}>发表评论</Button></div>}
      {project.isMine && <div className="book-comment-tip">伙伴们可以在这里评论你的项目。</div>}
    </div>
  </article>;

  return <div className="page-enter project-page">
    <div className="page-title-row"><div><h1>项目</h1><p>管理自己的项目，记录每一次过程更新，也看看伙伴们在做什么。</p></div><Button icon={Plus} onClick={openCreate}>创建新项目</Button></div>
    <div className="reading-toolbar card">
      <div className="segmented">{tabs.map(item => <button key={item.key} className={tab === item.key ? 'active' : ''} onClick={() => setTab(item.key)}>{item.label} <b>{item.count}</b></button>)}</div>
      <Button variant="ghost" size="sm" icon={RefreshCw} onClick={load} loading={loading}>刷新项目</Button>
    </div>
    {loading ? <PageLoading label="正在加载项目…" /> : <section className="project-section">
      <SectionHeader title={tab === 'mine' ? '我的项目' : '伙伴项目'} description={sectionDescription} />
      {visibleProjects.length ? <div className="project-list">{visibleProjects.map(projectCard)}</div> : <EmptyState icon={FolderKanban} title={tab === 'mine' ? '还没有项目' : '伙伴们还没有项目'} description={tab === 'mine' ? '点击右上角“创建新项目”，写下项目名、说明和计划完成时间。' : '伙伴创建项目后会显示在这里。'} action={tab === 'mine' ? <Button icon={Plus} onClick={openCreate}>创建新项目</Button> : null} />}
    </section>}

    {editor && <Modal title={editor.mode === 'edit' ? `编辑项目 · ${editor.project.name}` : '创建新项目'} description="项目名、说明和计划完成时间都可以随时调整。" onClose={() => setEditor(null)} footer={<><Button variant="ghost" onClick={() => setEditor(null)}>取消</Button><Button type="submit" form="project-editor-form" loading={saving}>{editor.mode === 'edit' ? '保存修改' : '创建项目'}</Button></>}>
      <form id="project-editor-form" className="form-grid" onSubmit={saveProject}>
        <Field label="项目名称" required><input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="例如：整理数学错题本" maxLength={100} required /></Field>
        <Field label="项目说明" required hint="写清要做什么、做到什么程度"><textarea rows="4" value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder="例如：把本周错题按题型归类，并写出错因。" maxLength={2000} required /></Field>
        <div className="grid-2">
          <Field label="计划完成时间" required><input type="date" value={form.plannedAt} onChange={event => setForm({ ...form, plannedAt: event.target.value })} required /></Field>
          <Field label="是否结项"><select value={form.closed ? 'closed' : 'open'} onChange={event => setForm({ ...form, closed: event.target.value === 'closed' })}><option value="open">进行中</option><option value="closed">已结项</option></select></Field>
        </div>
      </form>
    </Modal>}

    {updateTarget && <Modal title={`添加过程更新 · ${updateTarget.name}`} description="写下这次做了什么，也可以配上图片。" onClose={closeUpdate} footer={<><Button variant="ghost" onClick={closeUpdate}>取消</Button><Button type="submit" form="project-update-form" loading={saving}>发布更新</Button></>}>
      <form id="project-update-form" className="project-update-editor" onSubmit={submitUpdate}>
        <Field label="更新内容" hint="可以只发图片"><textarea rows="4" value={updateContent} onChange={event => setUpdateContent(event.target.value)} placeholder="这次完成了什么？遇到什么问题？下一步打算怎么做？" maxLength={2000} /></Field>
        <div className="field"><span className="field-label">图片<small>可选 · 最多 {MAX_UPDATE_IMAGES} 张，JPG / PNG / WebP，单张不超过 5MB</small></span>
          <label className="plan-file-input"><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => { chooseImages(event.target.files); event.target.value = ''; }} /><span>选择图片</span></label>
          {updateFiles.length ? <div className="project-update-previews">{updateFiles.map((item, index) => <div className="project-update-preview" key={item.preview}><img src={item.preview} alt={`待上传图片 ${index + 1}`} /><button type="button" className="text-button muted" onClick={() => dropImage(index)}>移除</button></div>)}</div> : null}
        </div>
      </form>
    </Modal>}
  </div>;
}
