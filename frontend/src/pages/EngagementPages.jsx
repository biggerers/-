import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, CalendarDays, CheckCircle2, Clock3, Heart, MessageCircle, Pencil, Plus, RefreshCw, Send, Sparkles, Trash2 } from 'lucide-react';
import { api, getToken } from '../api.js';
import { cn, date, percent, today } from '../utils.js';
import { Avatar, Badge, Button, EmptyState, Field, IconButton, Modal, PageLoading, SectionHeader } from '../components/UI.jsx';

const bookCategories = ['心理成长', '文学艺术', '科学科普', '思维方法', '社会科学', '自我提升', '其他'];
const workStatusLabel = { PLANNED: '计划中', DOING: '正在做', DONE: '已完成' };
const workStatusTone = { PLANNED: 'muted', DOING: 'blue', DONE: 'success' };
const emptyWorkForm = () => ({ title: '', description: '', plannedAt: today(), status: 'DOING' });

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
      notify(editor.mode === 'edit' ? `《${result.title}》已更新` : `《${result.title}》已分享`);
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
          <div className="book-title-row"><h3>{book.title}</h3><Badge tone={book.source === 'ADMIN' ? 'success' : 'blue'}>{book.source === 'ADMIN' ? '管理员推荐' : '学生分享'}</Badge></div>
          <p>{book.author} · {book.category}</p>
          {book.owner ? <div className="book-owner"><Avatar user={book.owner} size="sm" /><span>{book.owner.displayName} 读后分享</span></div> : <div className="book-owner"><Sparkles size={13} /><span>管理员精选</span></div>}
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
        {mine && <div className="book-comment-tip">这是你分享的书，伙伴们可以在这里点赞和点评。</div>}
      </div>}
    </article>;
  };

  const adminBooks = books.filter(book => book.source === 'ADMIN');
  const myBooks = books.filter(book => book.owner?.id === me.id);
  const studentBooks = books.filter(book => book.source === 'STUDENT');
  const partnerBooks = studentBooks.filter(book => book.owner?.id !== me.id);
  const tabs = me.role === 'ADMIN'
    ? [{ key: 'admin', label: '管理员推荐', count: adminBooks.length }, { key: 'students', label: '学生分享', count: studentBooks.length }]
    : [{ key: 'mine', label: '我分享的书', count: myBooks.length }, { key: 'partners', label: '伙伴分享', count: partnerBooks.length }, { key: 'admin', label: '管理员推荐', count: adminBooks.length }];
  const visibleBooks = tab === 'mine' ? myBooks : tab === 'partners' ? partnerBooks : tab === 'admin' ? adminBooks : studentBooks;
  const activeTab = tabs.find(item => item.key === tab) || tabs[0];
  const sectionDescription = { mine: '你分享过的每一本书都在这里，可随时编辑或删除。', partners: '伙伴读后分享的真实推荐。', admin: '由管理员置顶的阅读建议。', students: '同学们读完后的真实推荐。' }[tab];

  return <div className="page-enter reading-page">
    <div className="page-title-row"><div><h1>阅读 · 好书共读</h1><p>{me.role === 'ADMIN' ? '发布推荐新书，也看看同学们读完后的真实反馈。' : '先管理自己的分享，也去支持伙伴的书单。'}</p></div><Button icon={Plus} onClick={openCreate}>{me.role === 'ADMIN' ? '发布推荐' : '我要分享'}</Button></div>
    <div className="reading-toolbar card">
      <div className="segmented">{tabs.map(item => <button key={item.key} className={tab === item.key ? 'active' : ''} onClick={() => setTab(item.key)}>{item.label} <b>{item.count}</b></button>)}</div>
      <Button variant="ghost" size="sm" icon={RefreshCw} onClick={load} loading={loading}>刷新书单</Button>
    </div>
    {loading ? <PageLoading label="正在加载小组书单…" /> : <section className="reading-section">
      <SectionHeader title={activeTab.label} description={sectionDescription} />
      <div className="book-grid">{visibleBooks.length ? visibleBooks.map(bookCard) : <EmptyState icon={BookOpen} title={tab === 'mine' ? '还没有分享过书' : '这里暂时没有书'} description={tab === 'mine' ? '点击右上角“我要分享”，写下你的第一份推荐。' : '其他伙伴分享后会显示在这里。'} action={tab === 'mine' ? <Button icon={Plus} onClick={openCreate}>我要分享</Button> : null} />}</div>
    </section>}

    {editor && <Modal
      title={editor.mode === 'edit' ? `编辑分享 · ${editor.book.title}` : me.role === 'ADMIN' ? '发布推荐新书' : '我要分享'}
      description={editor.mode === 'edit' ? '修改后会同步更新书单；封面可以不改，也可以重新上传。' : '写下书名、作者和推荐理由，也可以上传一张封面照片。'}
      width="680px"
      onClose={closeEditor}
      footer={<><Button variant="ghost" onClick={closeEditor}>取消</Button><Button type="submit" form="book-editor-form" loading={saving}>{editor.mode === 'edit' ? '保存修改' : me.role === 'ADMIN' ? '发布推荐' : '发布分享'}</Button></>}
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

export function WorkItemsPage({ bootstrap, notify }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState(emptyWorkForm());
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    try { setItems(await api('/api/work-items')); }
    catch (err) { notify(err.message, 'error'); }
  }, [notify]);
  useEffect(() => { load(); }, [load]);

  const create = async event => {
    event.preventDefault();
    if (!form.title.trim() || !form.description.trim() || !form.plannedAt) { notify('请填写事项名称、说明和计划完成时间', 'error'); return; }
    setSaving(true);
    try {
      await api('/api/work-items', { method: 'POST', body: form });
      setForm(emptyWorkForm());
      notify('正在做事项已添加');
      await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const update = async () => {
    if (!editing) return;
    if (!editing.title.trim() || !editing.description.trim() || !editing.plannedAt) { notify('请填写事项名称、说明和计划完成时间', 'error'); return; }
    setSaving(true);
    try {
      await api(`/api/work-items/${editing.id}`, { method: 'PATCH', body: { title: editing.title, description: editing.description, plannedAt: editing.plannedAt, status: editing.status } });
      setEditing(null);
      notify('事项已更新');
      await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const setStatus = async (item, status) => {
    try {
      await api(`/api/work-items/${item.id}`, { method: 'PATCH', body: { status } });
      notify(status === 'DONE' ? '太好了，这件事已完成' : '事项已重新打开');
      await load();
    } catch (err) { notify(err.message, 'error'); }
  };
  const remove = async item => {
    if (!window.confirm(`确定删除「${item.title}」吗？`)) return;
    try {
      await api(`/api/work-items/${item.id}`, { method: 'DELETE' });
      notify('事项已删除');
      await load();
    } catch (err) { notify(err.message, 'error'); }
  };
  const fields = (value, onChange, allowDone = false) => <div className="form-grid">
    <Field label="我在做的事情" required><input value={value.title} onChange={event => onChange({ ...value, title: event.target.value })} placeholder="例如：整理数学错题本" required /></Field>
    <Field label="事项说明" required hint="写清具体要做什么"><textarea rows="3" value={value.description} onChange={event => onChange({ ...value, description: event.target.value })} placeholder="例如：把本周错题按题型归类，并写出错因。" required /></Field>
    <div className="grid-2">
      <Field label="计划完成时间" required><input type="date" value={value.plannedAt} onChange={event => onChange({ ...value, plannedAt: event.target.value })} required /></Field>
      <Field label="状态"><select value={value.status} onChange={event => onChange({ ...value, status: event.target.value })}><option value="PLANNED">计划中</option><option value="DOING">正在做</option>{allowDone && <option value="DONE">已完成</option>}</select></Field>
    </div>
  </div>;
  const activeCount = items.filter(item => item.status !== 'DONE').length;

  return <div className="page-enter work-page">
    <div className="page-title-row"><div><h1>我正在做的事情</h1><p>写清要做什么、什么时候做完；完成后自己确认，不被系统自动判定。</p></div><Badge tone="soft"><Clock3 size={14} />进行中 {activeCount}</Badge></div>
    <section className="card work-form-card">
      <SectionHeader eyebrow="DOING NOW" title="添加一件正在做的事" description="事项只对你自己可见，不会被计入同伴排行榜。" action={<Plus size={20} className="accent-icon" />} />
      <form onSubmit={create}>{fields(form, next => setForm(next))}<div className="form-actions"><Button type="submit" loading={saving} icon={Plus}>添加事项</Button></div></form>
    </section>
    <section className="card work-list-card">
      <SectionHeader title="我的事项清单" description="按计划完成时间排列，已完成的事项移到最后。" action={<Badge tone="muted">{items.length} 件</Badge>} />
      {items.length ? <div className="work-item-list">{items.map(item => <article className={cn('work-item', item.status === 'DONE' && 'done')} key={item.id}>
        <div className="work-item-top"><h3>{item.title}</h3><Badge tone={workStatusTone[item.status]}>{workStatusLabel[item.status]}</Badge></div>
        <p className="work-description">{item.description}</p>
        <div className="work-item-meta"><span><CalendarDays size={13} />计划 {date(item.plannedAt)}</span><span><Clock3 size={13} />创建 {date(item.createdAt, true)}</span>{item.completedAt && <span><CheckCircle2 size={13} />完成 {date(item.completedAt, true)}</span>}</div>
        <div className="work-item-actions">
          <Button size="sm" variant="soft" icon={CheckCircle2} onClick={() => setStatus(item, item.status === 'DONE' ? 'DOING' : 'DONE')}>{item.status === 'DONE' ? '重新打开' : '标记完成'}</Button>
          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing({ ...item })}>编辑</Button>
          <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove(item)}>删除</Button>
        </div>
      </article>)}</div> : <EmptyState icon={Clock3} title="还没有正在做的事" description="从上方添加第一件，写下说明和计划完成时间。" />}
    </section>
    {editing && <Modal title="编辑事项" description="完成后由你自己确认状态。" onClose={() => setEditing(null)} footer={<><Button variant="ghost" onClick={() => setEditing(null)}>取消</Button><Button loading={saving} onClick={update}>保存修改</Button></>}>
      {fields(editing, next => setEditing(next), true)}
    </Modal>}
  </div>;
}
