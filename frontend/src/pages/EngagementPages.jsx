import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, CalendarDays, CheckCircle2, Clock3, Heart, MessageCircle, Pencil, Plus, RefreshCw, Send, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { cn, date, percent, today } from '../utils.js';
import { Avatar, Badge, Button, EmptyState, Field, Modal, PageLoading, SectionHeader } from '../components/UI.jsx';

const bookCategories = ['心理成长', '文学艺术', '科学科普', '思维方法', '社会科学', '自我提升', '其他'];
const workStatusLabel = { PLANNED: '计划中', DOING: '正在做', DONE: '已完成' };
const workStatusTone = { PLANNED: 'muted', DOING: 'blue', DONE: 'success' };
const emptyWorkForm = () => ({ title: '', description: '', plannedAt: today(), status: 'DOING' });

export function ReadingPage({ bootstrap, notify }) {
  const me = bootstrap.user;
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ title: '', author: '', category: '心理成长', recommendation: '' });
  const [publishing, setPublishing] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [drafts, setDrafts] = useState({});
  const load = useCallback(async () => {
    setLoading(true);
    try { setBooks(await api('/api/books')); }
    catch (err) { notify(err.message, 'error'); }
    finally { setLoading(false); }
  }, [notify]);
  useEffect(() => { load(); }, [load]);

  const publish = async event => {
    event.preventDefault();
    if (!form.title.trim() || !form.author.trim() || !form.recommendation.trim()) { notify('请填写书名、作者和读书推荐', 'error'); return; }
    setPublishing(true);
    try {
      await api('/api/books', { method: 'POST', body: form });
      setForm({ title: '', author: '', category: '心理成长', recommendation: '' });
      notify(me.role === 'ADMIN' ? '推荐新书已发布' : '你的读书推荐已发布，伙伴可以点赞和点评');
      await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setPublishing(false); }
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
    const showComments = Boolean(expanded[book.id]);
    return <article className="card book-card" key={book.id}>
      <div className="book-head">
        <span className="book-cover"><BookOpen size={23} /></span>
        <div className="book-head-main">
          <div className="book-title-row"><h3>{book.title}</h3><Badge tone={book.source === 'ADMIN' ? 'success' : 'blue'}>{book.source === 'ADMIN' ? '管理员推荐' : '学生分享'}</Badge></div>
          <p>{book.author} · {book.category}</p>
          {book.owner ? <div className="book-owner"><Avatar user={book.owner} size="sm" /><span>{book.owner.displayName} 读后分享</span></div> : <div className="book-owner"><Sparkles size={13} /><span>管理员精选</span></div>}
        </div>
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
  const studentBooks = books.filter(book => book.source === 'STUDENT');
  return <div className="page-enter reading-page">
    <div className="page-title-row"><div><h1>阅读 · 好书共读</h1><p>{me.role === 'ADMIN' ? '发布推荐新书，也看看同学们读完后的真实反馈。' : '把读完的书和推荐理由分享给伙伴，也去支持别人的书单。'}</p></div><Badge tone="soft"><BookOpen size={14} />{books.length} 本在架</Badge></div>
    <section className="card book-publish-card">
      <SectionHeader eyebrow="NEW BOOK" title={me.role === 'ADMIN' ? '发布推荐新书' : '分享我读完的书'} description={me.role === 'ADMIN' ? '管理员推荐会置顶展示。' : '写下推荐语，其他伙伴可以点赞和点评。'} action={<Button size="sm" variant="secondary" icon={RefreshCw} onClick={load}>刷新书单</Button>} />
      <form className="form-grid" onSubmit={publish}>
        <div className="grid-2"><Field label="书名" required><input value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} placeholder="例如：被讨厌的勇气" required /></Field><Field label="作者" required><input value={form.author} onChange={event => setForm({ ...form, author: event.target.value })} placeholder="例如：岸见一郎" required /></Field></div>
        <Field label="分类"><select value={form.category} onChange={event => setForm({ ...form, category: event.target.value })}>{bookCategories.map(category => <option key={category} value={category}>{category}</option>)}</select></Field>
        <Field label="读书推荐" required hint="说说为什么值得读"><textarea rows="3" value={form.recommendation} onChange={event => setForm({ ...form, recommendation: event.target.value })} placeholder="这本书讲了什么？读完后你有什么变化？" required /></Field>
        <div className="form-actions"><Button type="submit" icon={Plus} loading={publishing}>{me.role === 'ADMIN' ? '发布推荐' : '发布我的分享'}</Button></div>
      </form>
    </section>
    {loading ? <PageLoading label="正在加载小组书单…" /> : <>
      <section className="reading-section"><SectionHeader title="管理员推荐" description="由管理员置顶的阅读建议。" /><div className="book-grid">{adminBooks.length ? adminBooks.map(bookCard) : <EmptyState icon={BookOpen} title="暂无推荐新书" description="管理员发布后会出现在这里。" />}</div></section>
      <section className="reading-section"><SectionHeader title="伙伴读后分享" description="每本书都来自真实阅读后的推荐。" /><div className="book-grid">{studentBooks.length ? studentBooks.map(bookCard) : <EmptyState icon={BookOpen} title="还没有伙伴分享" description="读完一本书后，就把推荐理由留在这里。" />}</div></section>
    </>}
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
