import { Fragment, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, ListChecks, RefreshCw, Trash2, X } from 'lucide-react';
import { api, getToken } from '../api.js';
import { cn, date, endOfDayIso } from '../utils.js';
import { Avatar, Badge, Button, EmptyState, Field, Modal, PageLoading, SectionHeader } from '../components/UI.jsx';
import TaskProgressList from '../components/TaskProgressList.jsx';

const progressStatus = percent => percent == null || percent <= 0 ? 'PENDING' : percent >= 100 ? 'DONE' : 'DOING';
const taskStatusName = value => ({ PENDING: '未开始', DOING: '完成中', DONE: '已完成' }[value] || value || '未开始');
const thisSaturday = () => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const saturday = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (6 - today.getDay() + 7) % 7);
  return `${saturday.getFullYear()}-${String(saturday.getMonth() + 1).padStart(2, '0')}-${String(saturday.getDate()).padStart(2, '0')}`;
};
const remainingLabel = deadline => {
  const ms = new Date(deadline) - Date.now();
  if (ms <= 0) return '已超期';
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  return days > 0 ? `剩 ${days} 天 ${hours} 小时` : hours > 0 ? `剩 ${hours} 小时 ${minutes} 分` : `剩 ${minutes} 分钟`;
};

export function TaskImage({ taskId, index }) {
  const [url, setUrl] = useState(null);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let active = true;
    fetch(`/api/tasks/${taskId}/files/${index}`, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then(response => response.ok ? response.blob() : Promise.reject(new Error('图片加载失败')))
      .then(blob => { if (active) setUrl(URL.createObjectURL(blob)); })
      .catch(() => {});
    return () => { active = false; };
  }, [taskId, index]);
  useEffect(() => {
    if (!zoom) return;
    const onKey = event => { if (event.key === 'Escape') setZoom(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);
  return <>
    {url ? <img className="plan-image zoomable" src={url} alt="任务题目图片" onClick={() => setZoom(true)} /> : <div className="plan-image loading" />}
    {zoom && url && createPortal(<div className="image-viewer" onClick={() => setZoom(false)}>
      <img src={url} alt="任务题目大图" onClick={event => event.stopPropagation()} />
      <button className="image-viewer-close" onClick={() => setZoom(false)} aria-label="关闭大图"><X size={22} /></button>
    </div>, document.body)}
  </>;
}

export default function AdminTasksPage({ bootstrap, notify }) {
  const [tasks, setTasks] = useState(null);
  const [topics, setTopics] = useState([]);
  const [subjectId, setSubjectId] = useState('');
  const [deadline, setDeadline] = useState(thisSaturday());
  const [scopeAll, setScopeAll] = useState(true);
  const [recipients, setRecipients] = useState([]);
  const [note, setNote] = useState('');
  const [fileCount, setFileCount] = useState(0);
  const [taskKind, setTaskKind] = useState('PUBLIC');
  const [topicId, setTopicId] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmTask, setConfirmTask] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [showExpired, setShowExpired] = useState(false);
  const subjects = bootstrap.subjects || [];
  const students = bootstrap.students || [];
  const load = async () => {
    try {
      const [taskList, topicList] = await Promise.all([api('/api/tasks'), api('/api/topics')]);
      setTasks(taskList); setTopics(topicList);
    }
    catch (err) { notify(err.message, 'error'); }
  };
  useEffect(() => { load(); }, []);
  const submit = async event => {
    event.preventDefault();
    if (taskKind === 'TOPIC' && !topicId) { notify('请选择所属专题', 'error'); return; }
    if (taskKind === 'PUBLIC' && !subjectId) { notify('请选择科目', 'error'); return; }
    if (!deadline && taskKind !== 'TOPIC') { notify('公共任务请设置截止时间', 'error'); return; }
    setSaving(true);
    try {
      const body = new FormData();
      if (taskKind === 'PUBLIC') body.append('subjectId', subjectId);
      if (deadline) body.append('deadline', endOfDayIso(deadline));
      if (taskKind === 'TOPIC') body.append('topicId', topicId);
      body.append('recipients', JSON.stringify(scopeAll ? [] : recipients));
      body.append('note', note);
      const input = document.getElementById('task-file-input');
      Array.from(input?.files || []).slice(0, 4).forEach(file => body.append('files', file));
      await api('/api/tasks', { method: 'POST', body });
      setSubjectId(''); setDeadline(thisSaturday()); setScopeAll(true); setRecipients([]); setNote(''); setTaskKind('PUBLIC'); setTopicId('');
      if (input) input.value = '';
      setFileCount(0);
      await load();
      notify(taskKind === 'TOPIC' ? '专题任务已发布' : '公共任务已发布');
    } catch (err) { notify(err.message, 'error'); } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!confirmTask) return;
    setSaving(true);
    try {
      await api(`/api/tasks/${confirmTask.id}`, { method: 'DELETE' });
      setConfirmTask(null);
      await load();
      notify('任务已删除');
    } catch (err) { notify(err.message, 'error'); } finally { setSaving(false); }
  };
  const nowTs = Date.now();
  const allTasks = (tasks || []).slice().sort((a, b) => {
    const ka = a.kind === 'PERSONAL' ? 1 : 0;
    const kb = b.kind === 'PERSONAL' ? 1 : 0;
    if (ka !== kb) return ka - kb;
    if (ka === 1) return (a.owner?.displayName || '').localeCompare(b.owner?.displayName || '', 'zh-Hans-CN') || new Date(a.deadline || 0) - new Date(b.deadline || 0);
    return new Date(a.deadline || 0) - new Date(b.deadline || 0);
  });
  const activeTasks = allTasks.filter(task => !task.deadline || new Date(task.deadline) >= nowTs);
  const expiredTasks = allTasks.filter(task => task.deadline && new Date(task.deadline) < nowTs).reverse();
  const detailTask = (tasks || []).find(task => task.id === detailId) || null;
  const percentOf = (task, userId) => {
    const record = (task.progress || []).find(item => item.userId === userId);
    if (!record) return 0;
    return typeof record.percent === 'number' ? record.percent : record.status === 'DONE' ? 100 : 0;
  };
  const kindBadge = task => task.kind === 'PERSONAL'
    ? <Badge tone="blue">个</Badge>
    : task.topicId ? <Badge tone="warning">专</Badge> : <Badge tone="soft">共</Badge>;
  const topicNameOf = task => task.topicId ? (topics.find(item => item.id === task.topicId)?.name || '专题') : null;
  const scopeLabel = task => task.kind === 'PERSONAL'
    ? (task.owner?.displayName || '')
    : task.topicId ? `专题 · ${topicNameOf(task)}` : task.recipients?.length ? `指定 ${task.recipients.length} 人` : '全部学生';
  const taskTable = list => <div className="table-scroll"><table className="task-table">
    <thead><tr>
      <th>科目</th>
      <th>类型</th>
      <th>进度</th>
      <th>任务说明</th>
    </tr></thead>
    <tbody>{list.map((task, index) => {
      const percents = task.students.map(student => percentOf(task, student.id));
      const pct = percents.length ? Math.round(percents.reduce((sum, value) => sum + value, 0) / percents.length) : 0;
      const overdue = task.deadline && new Date(task.deadline) < nowTs && pct < 100;
      const prev = index > 0 ? list[index - 1] : null;
      const showOwnerRow = task.kind === 'PERSONAL' && task.owner && (!prev || prev.kind !== 'PERSONAL' || prev.ownerId !== task.ownerId);
      const row = <tr key={task.id} className={cn(overdue && 'overdue', 'clickable')} onClick={() => setDetailId(task.id)}>
        <td><b className="subject-label">{task.subject?.name || '通用'}</b><small className="table-sub">{task.deadline ? date(task.deadline) : '无截止'}</small></td>
        <td className="type-cell">{kindBadge(task)}<small className="table-sub">{scopeLabel(task)}</small></td>
        <td><b className={cn('progress-value', `pv-${overdue ? 'OVERDUE' : progressStatus(pct)}`)}>{pct}%</b></td>
        <td className="note-cell" title={task.note || '点击查看详情'}>{task.note || '查看详情'}</td>
      </tr>;
      return showOwnerRow ? <Fragment key={task.id}>
        <tr className="owner-row"><td colSpan="4"><div><Avatar user={task.owner} size="sm" />{task.owner.displayName} 的个人任务</div></td></tr>
        {row}
      </Fragment> : row;
    })}</tbody>
  </table></div>;
  const groupMeta = { PUBLIC: { label: '公共任务', note: '面向全体或指定学生' }, TOPIC: { label: '专题任务', note: '挂靠专题、持续发布' }, PERSONAL: { label: '个人任务', note: '学生自建目标' } };
  const taskGroups = list => ['PUBLIC', 'TOPIC', 'PERSONAL'].filter(kind => list.some(task => task.kind === kind)).map(kind => <Fragment key={kind}>
    <div className="week-group-label"><b>{groupMeta[kind].label}（{list.filter(task => task.kind === kind).length}）</b><span>{groupMeta[kind].note}</span><i /></div>
    {taskTable(list.filter(task => task.kind === kind))}
  </Fragment>);
  return <div className="page-enter">
    <div className="page-title-row"><div><h1>任务发布</h1><p>按公共、专题、个人任务分组展示；本周任务在前，过期任务默认收起。</p></div><Badge tone="soft"><ListChecks size={14} />进行中 {activeTasks.length} · 过期 {expiredTasks.length}</Badge></div>
    <div className="admin-tasks-stack">
      <section className="card">
        <SectionHeader title="任务列表 · 进度总览" description="公共、专题、个人三类任务分组展示；点「查看」看每位学生的完成比例。" action={<Button size="sm" variant="ghost" icon={RefreshCw} onClick={load}>刷新</Button>} />
        {tasks === null ? <PageLoading /> : <>
          <div className="week-group-label"><b>本周 · 进行中（{activeTasks.length}）</b><i /></div>
          {activeTasks.length ? taskGroups(activeTasks) : <EmptyState icon={ListChecks} title="暂无进行中任务" description="在下方发布第一个公共任务。" />}
          {expiredTasks.length > 0 && <div className="week-group-label expired"><button type="button" className="expired-toggle" onClick={() => setShowExpired(current => !current)}>
            {showExpired ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <b>已过期任务（{expiredTasks.length}）</b>
            <span>{showExpired ? '收起' : '展开查看'}</span>
          </button><i /></div>}
          {showExpired && expiredTasks.length > 0 && taskGroups(expiredTasks)}
        </>}
      </section>
      <section className="card">
        <SectionHeader title="发布任务" description="公共任务或专题任务；专题任务可不设截止时间，持续发布。" action={<ListChecks size={21} className="accent-icon" />} />
        <form className="form-grid" onSubmit={submit}>
          <Field label="任务类型" required>
            <div className="scope-picker">
              <label className={taskKind === 'PUBLIC' ? 'active' : ''}><input type="radio" name="taskKind" checked={taskKind === 'PUBLIC'} onChange={() => setTaskKind('PUBLIC')} />公共任务</label>
              <label className={taskKind === 'TOPIC' ? 'active' : ''}><input type="radio" name="taskKind" checked={taskKind === 'TOPIC'} onChange={() => setTaskKind('TOPIC')} />专题任务</label>
            </div>
          </Field>
          {taskKind === 'TOPIC' && <Field label="所属专题" required hint="科目自动跟随专题"><select value={topicId} onChange={e => setTopicId(e.target.value)}>
            <option value="">请选择专题</option>
            {topics.map(item => <option key={item.id} value={item.id}>{item.name}{item.subjectName ? `（${item.subjectName}）` : ''}</option>)}
          </select></Field>}
          {taskKind === 'PUBLIC' && <Field label="科目" required><select value={subjectId} onChange={e => setSubjectId(e.target.value)}>
            <option value="">请选择科目</option>
            {subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></Field>}
          <Field label="截止日期" hint={taskKind === 'TOPIC' ? '专题任务可不设截止' : '默认最近的一个周六'}><input type="date" value={deadline} onChange={e => setDeadline(e.target.value)} /></Field>
          <Field label="接收范围" hint="默认所有学生">
            <div className="scope-picker">
              <label className={scopeAll ? 'active' : ''}><input type="radio" name="scope" checked={scopeAll} onChange={() => setScopeAll(true)} />所有用户</label>
              <label className={!scopeAll ? 'active' : ''}><input type="radio" name="scope" checked={!scopeAll} onChange={() => setScopeAll(false)} />指定学生</label>
            </div>
            {!scopeAll && <div className="subitem-picker">{students.map(student => <label key={student.id} className={recipients.includes(student.id) ? 'active' : ''}>
              <input type="checkbox" checked={recipients.includes(student.id)} onChange={() => setRecipients(current => current.includes(student.id) ? current.filter(id => id !== student.id) : [...current, student.id])} />
              {student.displayName}
            </label>)}</div>}
          </Field>
          <label className="plan-file-input"><input id="task-file-input" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e => setFileCount(Array.from(e.target.files || []).length)} /><span>{fileCount ? `已选择 ${fileCount} 张（最多 4 张）` : '附上题目/资料图片（可选，最多 4 张）'}</span></label>
          <Field label="任务说明" hint="选填"><textarea rows="2" value={note} onChange={e => setNote(e.target.value)} placeholder="例如：完成压轴题第 1 题，写清思路。" /></Field>
          <Button type="submit" loading={saving} icon={ListChecks}>{taskKind === 'TOPIC' ? '发布专题任务' : '发布公共任务'}</Button>
        </form>
      </section>
    </div>
    {detailTask && <Modal title={`任务详情 · ${detailTask.subject?.name || '通用'}`} description={`${scopeLabel(detailTask)}${detailTask.deadline ? ` · 截止 ${date(detailTask.deadline, true)}` : ' · 无截止'}`} onClose={() => setDetailId(null)} footer={<><Button variant="ghost" onClick={() => setDetailId(null)}>关闭</Button><Button tone="danger" variant="ghost" icon={Trash2} onClick={() => setConfirmTask(detailTask)}>删除任务</Button></>}>
      <div className="plan-images">{(detailTask.files || []).map((file, index) => <TaskImage key={file.storedName} taskId={detailTask.id} index={index} />)}</div>
      {detailTask.note && <p className="plan-note">{detailTask.note}</p>}
      <TaskProgressList task={detailTask} />
    </Modal>}
    {confirmTask && <Modal title="删除任务" description="确认删除这个任务？学生的进度记录会一并删除。" onClose={() => setConfirmTask(null)} footer={<><Button variant="ghost" onClick={() => setConfirmTask(null)}>取消</Button><Button tone="danger" onClick={remove} loading={saving}>删除</Button></>}>
      <div className="plan-images">{(confirmTask.files || []).map((file, index) => <TaskImage key={file.storedName} taskId={confirmTask.id} index={index} />)}</div>
    </Modal>}
  </div>;
}
