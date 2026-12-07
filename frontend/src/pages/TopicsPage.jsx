import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, Layers, Pencil, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { api } from '../api.js';
import { cn, date, endOfDayIso } from '../utils.js';
import { Avatar, Badge, Button, EmptyState, Field, Modal, PageLoading, ProgressBar, SectionHeader } from '../components/UI.jsx';
import { progressStatus, taskStatusName } from './StudentPages.jsx';
import { TaskImage } from './AdminTasksPage.jsx';
import TaskProgressList from '../components/TaskProgressList.jsx';

const percentOf = (task, userId) => {
  const record = (task.progress || []).find(item => item.userId === userId);
  if (!record) return 0;
  return typeof record.percent === 'number' ? record.percent : record.status === 'DONE' ? 100 : 0;
};

export default function TopicsPage({ bootstrap, notify }) {
  const me = bootstrap.user;
  const isAdmin = me.role === 'ADMIN';
  const subjects = bootstrap.subjects || [];
  const [topics, setTopics] = useState(null);
  const [tasks, setTasks] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [drafts, setDrafts] = useState({});
  const [updatingId, setUpdatingId] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [savingTask, setSavingTask] = useState(false);
  const load = useCallback(async () => {
    try {
      const [topicList, taskList] = await Promise.all([api('/api/topics'), api('/api/tasks')]);
      setTopics(topicList); setTasks(taskList);
    } catch (err) { notify(err.message, 'error'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (topics === null || tasks === null) return <div className="page-enter"><PageLoading /></div>;
  const topicOf = id => topics.find(item => item.id === id) || null;
  const tasksOf = id => tasks.filter(task => task.topicId === id);
  const topicProgress = (topic, userId) => {
    const list = tasksOf(topic.id);
    const done = list.filter(task => percentOf(task, userId) >= 100).length;
    const doing = list.filter(task => { const value = percentOf(task, userId); return value > 0 && value < 100; }).length;
    return { total: list.length, done, doing, pending: list.length - done - doing, percent: list.length ? Math.round(list.reduce((sum, task) => sum + percentOf(task, userId), 0) / list.length) : 0 };
  };
  const saveProgress = async task => {
    const value = Number(drafts[task.id] ?? percentOf(task, me.id));
    if (!Number.isInteger(value) || value < 0 || value > 100) { notify('完成比例需为 0-100 的整数', 'error'); return; }
    setUpdatingId(task.id);
    try {
      await api(`/api/tasks/${task.id}/progress`, { method: 'POST', body: { percent: value } });
      setDrafts(current => { const next = { ...current }; delete next[task.id]; return next; });
      await load();
      notify(`进度已更新：${value}%（${taskStatusName(progressStatus(value))}）`);
    } catch (err) { notify(err.message, 'error'); } finally { setUpdatingId(null); }
  };
  const submitTopic = async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = { name: form.get('name'), description: form.get('description'), subjectId: form.get('subjectId') || '' };
    if (!payload.name?.trim()) { notify('请填写专题名称', 'error'); return; }
    setSaving(true);
    try {
      if (editing === 'new') await api('/api/topics', { method: 'POST', body: payload });
      else await api(`/api/topics/${editing.id}`, { method: 'PUT', body: payload });
      const created = editing === 'new';
      setEditing(null);
      await load();
      notify(created ? '专题已创建' : '专题已更新');
    } catch (err) { notify(err.message, 'error'); } finally { setSaving(false); }
  };
  const removeTopic = async topic => {
    if (!window.confirm(`确定删除专题「${topic.name}」吗？`)) return;
    try { await api(`/api/topics/${topic.id}`, { method: 'DELETE' }); setActiveId(current => current === topic.id ? null : current); await load(); notify('专题已删除'); }
    catch (err) { notify(err.message, 'error'); }
  };
  const active = activeId ? topicOf(activeId) : null;
  const nowTs = Date.now();
  const detailTask = detailId && active ? tasksOf(active.id).find(task => task.id === detailId) : null;
  const openTask = task => {
    setDetailId(task.id);
    const recipients = task.recipients || [];
    setDraft({ deadline: task.deadline ? task.deadline.slice(0, 10) : '', note: task.note || '', scopeAll: !recipients.length, recipients });
  };
  const saveTask = async () => {
    if (!detailTask || !draft) return;
    if (!draft.scopeAll && !draft.recipients.length) { notify('指定学生时请至少选择一人', 'error'); return; }
    setSavingTask(true);
    try {
      await api(`/api/tasks/${detailTask.id}`, { method: 'PUT', body: { deadline: draft.deadline ? endOfDayIso(draft.deadline) : '', note: draft.note, recipients: draft.scopeAll ? [] : draft.recipients } });
      setDetailId(null);
      await load();
      notify('任务已更新');
    } catch (err) { notify(err.message, 'error'); } finally { setSavingTask(false); }
  };
  const removeTask = async () => {
    if (!detailTask || !window.confirm('确定删除该任务吗？学生的进度记录会一并删除。')) return;
    setSavingTask(true);
    try {
      await api(`/api/tasks/${detailTask.id}`, { method: 'DELETE' });
      setDetailId(null);
      await load();
      notify('任务已删除');
    } catch (err) { notify(err.message, 'error'); } finally { setSavingTask(false); }
  };
  const peers = active ? [...new Set(tasksOf(active.id).flatMap(task => task.students.map(student => student.id)))].filter(id => id !== me.id).map(id => tasksOf(active.id)[0].students.find(student => student.id === id)).filter(Boolean) : [];
  const topicRow = task => {
    const value = percentOf(task, me.id);
    const status = progressStatus(value);
    const overdue = task.deadline && new Date(task.deadline) < nowTs && value < 100;
    return <div className="topic-task-row" key={task.id}>
      <div className="topic-task-info clickable" title="点击查看任务详情与附图" onClick={() => setDetailId(task.id)}><b>{task.subject?.name || '通用'}</b><span>{task.note || '（无说明）'}</span></div>
      <div className="topic-task-progress">
        <Badge tone={status === 'DONE' ? 'success' : overdue ? 'danger' : 'warning'}>{taskStatusName(status)} · {value}%</Badge>
        <div className="progress-control">
          <input type="range" min="0" max="100" step="5" value={drafts[task.id] ?? value} onChange={e => setDrafts(current => ({ ...current, [task.id]: Number(e.target.value) }))} aria-label="完成比例" />
          <Button size="sm" variant="secondary" loading={updatingId === task.id} disabled={drafts[task.id] === undefined} onClick={() => saveProgress(task)}>更新</Button>
        </div>
      </div>
    </div>;
  };
  return <div className="page-enter">
    <div className="page-title-row">
      <div><h1>专题</h1><p>把一类学习问题收进一个专题，一个个解决、一劳永逸；进度对同伴可见。</p></div>
      <div className="title-actions">
        {isAdmin && <Button size="sm" variant="secondary" icon={Plus} onClick={() => setEditing('new')}>添加专题</Button>}
        <Button size="sm" variant="ghost" icon={RefreshCw} onClick={load}>刷新</Button>
      </div>
    </div>
    {active ? <section className="card">
      <div className="topic-detail-head">
        <Button size="sm" variant="ghost" onClick={() => setActiveId(null)}>← 返回专题列表</Button>
        {isAdmin && <div className="title-actions">
          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(active)}>编辑专题</Button>
          <Button size="sm" variant="ghost" icon={Trash2} onClick={() => removeTopic(active)} />
        </div>}
      </div>
      <SectionHeader title={`${active.name}${active.subjectName ? ` · ${active.subjectName}` : ''}`} description={active.description || '持续更新的专题任务集合。'} action={<Layers size={21} className="accent-icon" />} />
      {isAdmin ? <>
        <h3 className="topic-section-title">① 专题任务整体分析</h3>
        {(() => {
          const list = tasksOf(active.id);
          const allPercents = list.flatMap(task => task.students.map(student => percentOf(task, student.id)));
          const avg = allPercents.length ? Math.round(allPercents.reduce((sum, value) => sum + value, 0) / allPercents.length) : 0;
          const overdue = list.filter(task => task.deadline && new Date(task.deadline) < nowTs).length;
          return list.length ? <div className="topic-analysis">
            <div className="admin-stats topic-stats"><span>任务总数 <b>{list.length}</b></span><span>平均完成进度 <b>{avg}%</b></span><span>超期任务 <b>{overdue}</b> 个（{Math.round(overdue / list.length * 100)}%）</span></div>
            <div className="topic-analysis-bar"><ProgressBar value={avg} /><b>{avg}%</b></div>
          </div> : <EmptyState icon={Layers} title="该专题还没有任务" description="在「任务发布」页选择「专题任务」发布，或点下方直接发布。" />;
        })()}
        <h3 className="topic-section-title">② 全部专题任务（点击行查看并编辑）</h3>
        {(() => {
          const list = tasksOf(active.id);
          if (!list.length) return <EmptyState icon={Layers} title="暂无专题任务" />;
          return <div className="table-scroll"><table className="task-table">
            <thead><tr><th>科目</th><th>进度</th><th>任务说明</th></tr></thead>
            <tbody>{list.map(task => {
              const percents = task.students.map(student => percentOf(task, student.id));
              const pct = percents.length ? Math.round(percents.reduce((sum, value) => sum + value, 0) / percents.length) : 0;
              const overdue = task.deadline && new Date(task.deadline) < nowTs && pct < 100;
              return <tr key={task.id} className={cn(overdue && 'overdue', 'clickable')} onClick={() => openTask(task)}>
                <td><b className="subject-label">{task.subject?.name || '通用'}</b><small className="table-sub">{task.deadline ? date(task.deadline) : '无截止'} · {task.recipients?.length ? `指定 ${task.recipients.length} 人` : '全体学生'}</small></td>
                <td><b className={cn('progress-value', `pv-${overdue ? 'OVERDUE' : progressStatus(pct)}`)}>{pct}%</b></td>
                <td className="note-cell" title={task.note || '点击查看详情'}>{task.note || '查看详情'}</td>
              </tr>;
            })}</tbody>
          </table></div>;
        })()}
      </> : <>
        <h3 className="topic-section-title">① 我的专题完成分析</h3>
        {(() => {
          const mine = topicProgress(active, me.id);
          return mine.total ? <div className="topic-analysis">
            <div className="topic-analysis-bar"><ProgressBar value={mine.percent} /><b>{mine.percent}%</b></div>
            <div className="admin-stats topic-stats"><span><b>{mine.done}</b>/{mine.total} 已完成</span><span>完成中 {mine.doing}</span><span>未开始 {mine.pending}</span></div>
          </div> : <EmptyState icon={Layers} title="该专题还没有任务" description="管理员发布专题任务后会出现在这里。" />;
        })()}
        <h3 className="topic-section-title">② 我的专题任务（已完成 / 未完成）</h3>
        {(() => {
          const list = tasksOf(active.id);
          if (!list.length) return <EmptyState icon={Layers} title="暂无专题任务" />;
          const done = list.filter(task => percentOf(task, me.id) >= 100);
          const undone = list.filter(task => percentOf(task, me.id) < 100);
          return <>
            <div className="week-group-label"><CheckCircle2 size={14} /><b>已完成（{done.length}）</b><i /></div>
            {done.length ? done.map(topicRow) : <p className="muted topic-empty-line">还没有已完成的专题任务，继续加油。</p>}
            <div className="week-group-label expired"><Circle size={14} /><b>未完成（{undone.length}）</b><i /></div>
            {undone.length ? undone.map(topicRow) : <p className="muted topic-empty-line">全部专题任务都已完成，太棒了。</p>}
          </>;
        })()}
        <h3 className="topic-section-title">③ 伙伴的专题进度</h3>
        {peers.length ? <div className="grade-list">{peers.map(peer => {
          const stat = topicProgress(active, peer.id);
          return <div className="grade-row" key={peer.id}>
            <div className="grade-row-user"><Avatar user={peer} size="sm" /><div><b>{peer.displayName}</b><span>{stat.done}/{stat.total} 已完成</span></div></div>
            <div className="progress-track wide"><i className={stat.percent >= 100 ? 'done' : ''} style={{ width: `${stat.percent}%` }} /></div>
            <b className="progress-value">{stat.percent}%</b>
          </div>;
        })}</div> : <p className="muted topic-empty-line">该专题还没有同伴参与的任务。</p>}
      </>}
    </section> : topics.length ? <div className="topic-grid">
      {topics.map(topic => {
        const mine = topicProgress(topic, me.id);
        return <section className="card topic-card" key={topic.id}>
          <div className="topic-card-head">
            <span className="topic-icon"><Layers size={22} /></span>
            <div><h3>{topic.name}</h3>{topic.subjectName && <Badge tone="soft">{topic.subjectName}</Badge>}</div>
            {isAdmin && <div className="title-actions"><Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(topic)} /><Button size="sm" variant="ghost" icon={Trash2} onClick={() => removeTopic(topic)} /></div>}
          </div>
          {topic.description && <p className="topic-desc">{topic.description}</p>}
          <div className="topic-card-progress">
            <div className="topic-analysis-bar"><ProgressBar value={mine.percent} /><b>{mine.percent}%</b></div>
            <small>{mine.done}/{mine.total} 个任务已完成 · <button className="text-button" onClick={() => setActiveId(topic.id)}>进入专题 →</button></small>
          </div>
        </section>;
      })}
    </div> : <EmptyState icon={Layers} title={isAdmin ? '还没有专题' : '管理员还没有创建专题'} description={isAdmin ? '点右上角「添加专题」创建第一个，例如：压轴题、作文范文。' : '创建后专题任务会持续发布在这里。'} />}
    {editing && <Modal title={editing === 'new' ? '添加专题' : '编辑专题'} description="专题是一类持续发布任务的集合，例如：压轴题、作文范文。" onClose={() => setEditing(null)}>
      <form className="form-grid" onSubmit={submitTopic}>
        <Field label="专题名称" required><input name="name" defaultValue={editing === 'new' ? '' : editing.name} maxLength="60" placeholder="例如：数学压轴题专项" required /></Field>
        <Field label="关联科目" hint="选填"><select name="subjectId" defaultValue={editing === 'new' ? '' : editing.subjectId || ''}>
          <option value="">不限科目</option>
          {subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></Field>
        <Field label="专题说明" hint="选填"><textarea name="description" rows="2" defaultValue={editing === 'new' ? '' : editing.description} placeholder="这个专题要解决什么问题、打算怎么推进。" /></Field>
        <div className="form-actions"><Button type="submit" loading={saving}>{editing === 'new' ? '创建专题' : '保存修改'}</Button><Button type="button" variant="ghost" onClick={() => setEditing(null)}>取消</Button></div>
      </form>
    </Modal>}
    {detailTask && draft && <Modal title={`编辑任务 · ${detailTask.subject?.name || '通用'}`} description={detailTask.deadline ? `截止 ${date(detailTask.deadline, true)}` : '无截止 · 专题任务'} onClose={() => setDetailId(null)} footer={<><Button variant="ghost" onClick={() => setDetailId(null)}>取消</Button><Button tone="danger" variant="ghost" icon={Trash2} onClick={removeTask}>删除任务</Button><Button onClick={saveTask} loading={savingTask}>保存修改</Button></>}>
      <div className="plan-images">{(detailTask.files || []).map((file, index) => <TaskImage key={file.storedName} taskId={detailTask.id} index={index} />)}</div>
      <div className="form-grid">
        <Field label="截止日期" hint="专题任务可不设"><input type="date" value={draft.deadline} onChange={e => setDraft(current => ({ ...current, deadline: e.target.value }))} /></Field>
        <Field label="任务说明"><textarea rows="2" value={draft.note} onChange={e => setDraft(current => ({ ...current, note: e.target.value }))} /></Field>
        <Field label="接收范围" hint="默认所有学生">
          <div className="scope-picker">
            <label className={draft.scopeAll ? 'active' : ''}><input type="radio" checked={draft.scopeAll} onChange={() => setDraft(current => ({ ...current, scopeAll: true }))} />所有用户</label>
            <label className={!draft.scopeAll ? 'active' : ''}><input type="radio" checked={!draft.scopeAll} onChange={() => setDraft(current => ({ ...current, scopeAll: false }))} />指定学生</label>
          </div>
          {!draft.scopeAll && <div className="subitem-picker">{(bootstrap.students || []).map(student => <label key={student.id} className={draft.recipients.includes(student.id) ? 'active' : ''}>
            <input type="checkbox" checked={draft.recipients.includes(student.id)} onChange={() => setDraft(current => ({ ...current, recipients: current.recipients.includes(student.id) ? current.recipients.filter(id => id !== student.id) : [...current.recipients, student.id] }))} />
            {student.displayName}
          </label>)}</div>}
        </Field>
      </div>
      <div className="week-group-label"><b>各学生进度</b><i /></div>
      <TaskProgressList task={detailTask} />
    </Modal>}
    {detailTask && !draft && <Modal title={`任务详情 · ${detailTask.subject?.name || '通用'}`} description={detailTask.deadline ? `截止 ${date(detailTask.deadline, true)} · ${detailTask.recipients?.length ? `指定 ${detailTask.recipients.length} 人` : '全体学生'}` : '无截止 · 专题任务'} onClose={() => setDetailId(null)} footer={<Button variant="ghost" onClick={() => setDetailId(null)}>关闭</Button>}>
      <div className="plan-images">{(detailTask.files || []).map((file, index) => <TaskImage key={file.storedName} taskId={detailTask.id} index={index} />)}</div>
      {detailTask.note ? <p className="plan-note">{detailTask.note}</p> : !(detailTask.files || []).length && <EmptyState title="暂无附加信息" description="管理员未为这个任务附图片或说明。" />}
      <div className="week-group-label"><b>完成情况</b><i /></div>
      <TaskProgressList task={detailTask} />
    </Modal>}
  </div>;
}
