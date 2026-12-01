import { cn, date } from '../utils.js';
import { Avatar } from './UI.jsx';

const progressStatus = value => value == null || value <= 0 ? 'PENDING' : value >= 100 ? 'DONE' : 'DOING';
const taskStatusName = value => ({ PENDING: '未开始', DOING: '完成中', DONE: '已完成' }[value] || value || '未开始');

export default function TaskProgressList({ task }) {
  const done = (task.progress || []).filter(item => item.completedAt).sort((a, b) => new Date(a.completedAt) - new Date(b.completedAt));
  const rankOf = new Map(done.map((item, index) => [item.userId, index + 1]));
  return <div className="grade-list">{(task.students || []).map(student => {
    const record = (task.progress || []).find(item => item.userId === student.id);
    const pct = record && typeof record.percent === 'number' ? record.percent : 0;
    const status = progressStatus(pct);
    const rank = rankOf.get(student.id);
    return <div className="grade-row" key={student.id}>
      <div className="grade-row-user"><Avatar user={student} size="sm" /><div><b>{student.displayName}</b><span>{rank ? `第 ${rank} 名完成 · ${date(record.completedAt, true)}` : taskStatusName(status)}</span></div></div>
      <div className="progress-track wide"><i className={status === 'DONE' ? 'done' : ''} style={{ width: `${pct}%` }} /></div>
      <b className={cn('progress-value', `pv-${status}`)}>{pct}%</b>
    </div>;
  })}</div>;
}
