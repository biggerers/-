import React, { useEffect, useState } from 'react';
import { History, ShieldCheck } from 'lucide-react';
import { api } from '../api.js';
import { date, score } from '../utils.js';
import { Avatar, Badge, Button, EmptyState, Modal, PageLoading } from '../components/UI.jsx';

const actionNames = { SYSTEM_INITIALIZED: '初始化系统', USER_CREATED: '创建用户', USER_UPDATED: '更新用户', PASSWORD_RESET: '重置密码', PASSWORD_CHANGED: '修改密码', SUBJECT_CREATED: '创建科目', SUBJECT_VERSION_CREATED: '调整科目结构', SCORE_POSTED: '成绩更新（直接生效）', SCORE_RECORD_DELETED: '删除成绩记录', TARGET_VERSION_CREATED: '调整目标', SCORE_CHANGE_SUBMITTED: '提交成绩申请', SCORE_CHANGE_APPROVED: '通过成绩申请', SCORE_CHANGE_REJECTED: '驳回成绩申请', SCORE_CHANGE_WITHDRAWN: '撤回成绩申请', QUESTION_CREATED: '创建试题', QUESTION_UPDATED: '校对试题', PAPER_EXPORT_REQUESTED: '申请组卷', PAPER_EXPORT_SUCCEEDED: '组卷成功', PAPER_EXPORT_FAILED: '组卷失败', PAPER_UPLOADED: '上传试卷', OCR_CONFIRMED_AND_AI_GRADED: '确认识别并初判', AI_REVIEW_COMPLETED: '判卷复核入账', EXAM_REJECTED: '驳回试卷', WEEKLY_PLAN_UPLOADED: '上传每周计划', WEEKLY_PLAN_DELETED: '删除每周计划', TOPIC_CREATED: '创建专题', TOPIC_UPDATED: '编辑专题', TOPIC_DELETED: '删除专题', SCORE_LINES_UPDATED: '更新中考分数线', TASK_PUBLISHED: '发布任务', TASK_UPDATED: '编辑任务', TASK_DELETED: '删除任务', TASK_PROGRESS: '更新任务进度', POINT_REQUEST_SUBMITTED: '提交积分申请', POINT_REQUEST_DELETED: '删除积分记录', WRONG_HELP_SENT: '同伴提供思路', WRONG_QUESTION_CONFIRMED: '确认错题', HELP_REQUESTED: '发起互助', HELP_RESPONDED: '回应互助', PEER_PREFERENCE_CHANGED: '修改对比偏好', ACTIVITY_PUBLISHED: '发布活动', ACTIVITY_UPDATED: '编辑活动', ACTIVITY_DELETED: '删除活动', ACTIVITY_IMAGE_DELETED: '移除活动附件', ACTIVITY_PHOTO_POSTED: '分享活动照片', ACTIVITY_PHOTO_APPENDED: '补充活动照片', ACTIVITY_PHOTO_DELETED: '删除活动照片分享', ACTIVITY_COMMENTED: '活动留言', ACTIVITY_COMMENT_DELETED: '删除活动留言' };
const scoreActions = new Set(['SCORE_POSTED', 'SCORE_RECORD_DELETED', 'SCORE_CHANGE_APPROVED', 'AI_REVIEW_COMPLETED']);

const JsonBlock = ({ title, value }) => value == null ? null : <div className="audit-json"><dt>{title}</dt><dd><pre>{JSON.stringify(value, null, 2)}</pre></dd></div>;

export default function AuditPage() {
  const [logs, setLogs] = useState(null); const [keyword, setKeyword] = useState(''); const [selected, setSelected] = useState(null);
  const load = () => api('/api/audit-logs').then(setLogs);
  useEffect(() => { load().catch(() => setLogs([])); }, []);
  const filtered = logs?.filter(log => `${log.actor?.displayName || ''} ${actionNames[log.action] || log.action} ${log.reason || ''}`.toLowerCase().includes(keyword.toLowerCase()));
  const beforeScore = selected && scoreActions.has(selected.action) && selected.before && selected.before.score != null ? score(selected.before.score) : null;
  const afterScore = selected && scoreActions.has(selected.action) && selected.after && selected.after.score != null ? score(selected.after.score) : null;
  return <div className="page-enter"><div className="page-title-row"><div><h1>审计日志</h1><p>成绩、目标、审核、账号、题库和导出操作全量留痕；点击任意一行查看完整详情。</p></div><Badge tone="soft"><ShieldCheck size={14} />不记录密码和完整试卷</Badge></div><section className="card table-card"><div className="table-toolbar"><input className="standalone-search" value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="搜索操作者、动作或原因…" /><Button variant="ghost" size="sm" icon={History} onClick={load}>刷新</Button></div>{!logs ? <PageLoading /> : filtered.length ? <div className="table-scroll"><table><thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>对象</th><th>原因 / 说明</th></tr></thead><tbody>{filtered.map(log => <tr key={log.id} className="clickable" onClick={() => setSelected(log)}><td>{date(log.createdAt, true)}</td><td><div className="user-cell"><Avatar user={log.actor} size="sm" />{log.actor?.displayName || '系统'}</div></td><td><Badge tone="blue">{actionNames[log.action] || log.action}</Badge></td><td><code>{log.entityType}:{log.entityId}</code></td><td>{log.reason || '—'}</td></tr>)}</tbody></table></div> : <EmptyState icon={History} title="没有匹配的日志" />}</section>
    {selected && <Modal title="审计详情" description={`${actionNames[selected.action] || selected.action} · ${date(selected.createdAt, true)}`} onClose={() => setSelected(null)} footer={<Button variant="ghost" onClick={() => setSelected(null)}>关闭</Button>}>
      <dl className="audit-detail">
        <div><dt>操作者</dt><dd><div className="user-cell"><Avatar user={selected.actor} size="sm" />{selected.actor?.displayName || '系统'}</div></dd></div>
        <div><dt>对象</dt><dd><code>{selected.entityType}:{selected.entityId}</code></dd></div>
        <div><dt>说明</dt><dd>{selected.reason || '—'}</dd></div>
        {(beforeScore != null || afterScore != null) && <div className="audit-score-line"><dt>分数变化</dt><dd><b>{beforeScore != null ? `${beforeScore} 分` : '（无）'} <span>→</span> {afterScore != null ? `${afterScore} 分` : '（已删除）'}</b></dd></div>}
        <JsonBlock title="变更前" value={selected.before} />
        <JsonBlock title="变更后" value={selected.after} />
      </dl>
    </Modal>}
  </div>;
}
