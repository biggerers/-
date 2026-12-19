import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, ArrowUpRight, BookMarked, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Circle, Clock3, Download, FileCheck2, FileText, Filter, Flag, Flower2, FolderUp, GripVertical, Heart, History, ImagePlus, Info, Lightbulb, ListChecks, LockKeyhole, Mic, MoreHorizontal, Paperclip, Pencil, Plus, RefreshCw, RotateCcw, Save, Send, ShieldCheck, Sparkles, Target, ThumbsDown, Trash2, TrendingDown, TrendingUp, Trophy, UploadCloud, UserRound, Users, WandSparkles, X } from 'lucide-react';
import { api, downloadFile, getToken } from '../api.js';
import { cn, compressImage, date, difficultyName, endOfDayIso, percent, score, sourceName, statusName, today } from '../utils.js';
import { Avatar, Badge, Button, Drawer, EmptyState, ErrorState, Field, IconButton, InlineLink, MetricCard, Modal, PageLoading, PlanImage, ProgressBar, SectionHeader, StatusBadge, SubjectIcon } from '../components/UI.jsx';
import GapTrendCard from '../components/GapTrendCard.jsx';
import ScoreLineCard from '../components/ScoreLineCard.jsx';

const SHANGHAI_OFFSET = 8 * 60 * 60 * 1000;
const shanghaiWeekStart = value => {
  const shifted = new Date(new Date(value).getTime() + SHANGHAI_OFFSET);
  const day = (shifted.getUTCDay() + 6) % 7;
  shifted.setUTCDate(shifted.getUTCDate() - day);
  return shifted.toISOString().slice(0, 10);
};
const shanghaiWeekStartTime = value => new Date(`${shanghaiWeekStart(value)}T00:00:00+08:00`).getTime();
const addDays = (dateText, days) => {
  const shifted = new Date(`${dateText}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};
const shortDate = dateText => dateText.slice(5).replace('-', '/');
const localDateInput = value => {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  const pad = number => String(number).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
};

export function ScoreRequestModal({ subject, onClose, onSuccess }) {
  const [form, setForm] = useState({ subItemScores: Object.fromEntries((subject.subItems || []).map(item => [item.id, item.current ?? ''])), occurredAt: today(), note: '' });
  const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  const scoreTotal = Object.values(form.subItemScores || {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
  const currentScoreTotal = (subject.subItems || []).reduce((sum, item) => sum + (Number(item.current) || 0), 0);
  const currentBaselineTotal = (subject.subItems || []).reduce((sum, item) => sum + (Number(item.baseline) || 0), 0);
  const submit = async event => {
    event.preventDefault(); setSaving(true); setError('');
    try { await api('/api/score-requests', { method: 'POST', body: { ...form, score: scoreTotal, subjectId: subject.subjectId } }); onSuccess(); }
    catch (err) { setError(err.message); } finally { setSaving(false); }
  };
  return <Modal title={`更新${subject.name}成绩`} description="提交后立即生效并计入正式成绩，全部变更均有记录、可在审计日志追溯。" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>取消</Button><Button loading={saving} onClick={submit}>提交并生效</Button></>}>
    <form onSubmit={submit} className="form-grid">
      <div className="current-score-note"><SubjectIcon subject={subject} /><div><span>当前有效成绩</span><strong>{score(subject.current)} <small>/ {subject.fullScore} 分</small></strong></div><Badge tone="blue">{subject.targetVersion ? `目标 V${subject.targetVersion}` : '未设目标'}</Badge></div>
      <Field label="作答 / 考试日期" required><input type="date" value={form.occurredAt} max={today()} onChange={e => setForm({ ...form, occurredAt: e.target.value })} required /></Field>
      <div className="form-section-title">本次分项得分（总分自动合计）</div>
      <div className="subitem-target-list">{(subject.subItems || []).map(item => <div key={item.id} className="subitem-target-row"><div className="subitem-target-name"><b>{item.name}</b><span>期中 {score(item.baseline)} · 满分 {item.fullScore}</span></div><div className="subitem-target-col"><small>当前</small><span className="subitem-static-value">{score(item.current)} 分</span></div><div className="subitem-target-col"><small>本次得分</small><div className="input-suffix"><input type="number" min="0" max={item.fullScore} step="0.1" value={form.subItemScores[item.id] ?? ''} onChange={e => setForm({ ...form, subItemScores: { ...form.subItemScores, [item.id]: e.target.value } })} required /><span>分</span></div></div></div>)}</div>
      <div className="target-total"><span>期中合计 {score(currentBaselineTotal)} 分 · 当前合计 {score(currentScoreTotal)} 分</span><strong>本次合计 {score(scoreTotal)} / {subject.fullScore}</strong></div>
      <Field label="备注" hint="选填"><textarea rows="3" value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="例如：试卷名称、需要管理员注意的题目…" /></Field>
      {error && <div className="form-error"><Info size={16} />{error}</div>}
      <button type="submit" hidden />
    </form>
  </Modal>;
}

function ProgressRing({ value, tone, note }) {
  const normalized = Math.max(0, Math.min(100, value || 0)); const circumference = 2 * Math.PI * 53;
  return <div className={cn('progress-ring', tone === 'ahead' && 'ring-ahead', tone === 'behind' && 'ring-behind')}><svg viewBox="0 0 124 124"><circle className="ring-bg" cx="62" cy="62" r="53" /><circle className="ring-value" cx="62" cy="62" r="53" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - normalized / 100)} /></svg><div><strong>{value == null ? '—' : score(value)}<small>%</small></strong><span>{note || '总目标达成'}</span></div></div>;
}

function SubjectRateRing({ value, color }) {
  const normalized = Math.max(0, Math.min(100, value || 0));
  const circumference = 2 * Math.PI * 17;
  return <div className="subject-rate-ring" style={{ '--ring-color': color || '#0b8f87' }}>
    <svg viewBox="0 0 44 44" aria-hidden="true">
      <circle className="ring-bg" cx="22" cy="22" r="17" />
      <circle className="ring-value" cx="22" cy="22" r="17" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - normalized / 100)} />
    </svg>
    <span>{percent(value)}</span>
  </div>;
}

const weeklyTaskTone = status => ({ DONE: 'success', DONE_BEFORE_WEEK: 'muted', SUBMITTED: 'blue', PENDING: 'warning' }[status] || 'soft');
const weeklyTaskClass = status => ({ DONE: 'st-done', DONE_BEFORE_WEEK: 'st-before', SUBMITTED: 'st-submitted', PENDING: 'st-pending' }[status] || 'st-pending');
const weeklyTaskStatusLabel = task => task.status === 'DONE_BEFORE_WEEK' ? '本周前已完成' : taskStatusName(task.status);

function WeeklyTaskDetailModal({ task, leader, me, canUpdate, draft, saving, error, onDraftChange, onSave, onLike, onClose }) {
  const canLike = leader.userId !== me.id && (task.status === 'DONE' || task.status === 'DONE_BEFORE_WEEK');
  return <Modal
    title={`任务详情 · ${task.title}`}
    description={`${task.isTopic ? `专题 · ${task.topicName || '专题任务'}` : `${task.ownerName || '成员'}的个人任务`} · ${task.percent}%`}
    width="680px"
    onClose={onClose}
    footer={<><Button variant="ghost" onClick={onClose}>关闭</Button>{canUpdate && <Button loading={saving} onClick={() => onSave(draft)}>更新进度</Button>}</>}
  >
    <div className={cn('weekly-detail-card', weeklyTaskClass(task.status))}>
      <div className="weekly-detail-head"><Badge tone={weeklyTaskTone(task.status)}>{weeklyTaskStatusLabel(task)}</Badge><Badge tone="soft">{task.subjectName || '通用任务'}</Badge><strong>{task.percent}%</strong></div>
      <ProgressBar value={task.percent} />
      <div className="weekly-detail-meta">
        <div><span>任务类型</span><b>{task.isTopic ? '分配给我的专题任务' : '本人个人任务'}</b></div>
        <div><span>截止时间</span><b>{task.deadline ? date(task.deadline, true) : '无截止时间'}</b></div>
        <div><span>完成时间</span><b>{task.completedAt ? date(task.completedAt, true) : '尚未完成'}</b></div>
        <div><span>当前获赞</span><b>{task.completionLikeCount || 0} 次</b></div>
      </div>
      <p className="weekly-detail-note">{task.note || '暂无任务说明。'}</p>
      {!!task.files?.length && <div className="plan-images">{task.files.map((_, index) => <TaskImage key={index} taskId={task.id} index={index} />)}</div>}
      {canLike && <div className="task-detail-like"><span>为 {leader.displayName} 已完成的任务点赞</span><button type="button" className={cn('task-like-button', task.completionLikedByMe && 'liked')} onClick={onLike}><Heart size={15} fill={task.completionLikedByMe ? 'currentColor' : 'none'} />{task.completionLikedByMe ? '已赞' : '点赞'} · {task.completionLikeCount || 0}</button></div>}
      {canUpdate ? <div className="weekly-detail-progress">
        <div className="weekly-progress-head"><b>更新我的进度</b><Badge tone={draft >= 100 ? 'success' : draft > 0 ? 'blue' : 'muted'}>{draft}%</Badge></div>
        <input type="range" min="0" max="100" step="5" value={draft} onChange={event => onDraftChange(Number(event.target.value))} aria-label="完成比例" />
        <div className="weekly-progress-actions"><Button size="sm" variant="ghost" onClick={() => onDraftChange(0)}>未开始</Button><Button size="sm" variant="secondary" onClick={() => onDraftChange(50)}>完成中</Button><Button size="sm" onClick={() => onDraftChange(100)}>已完成</Button></div>
        {error && <div className="form-error"><Info size={14} />{error}</div>}
      </div> : <div className="soft-note"><Info size={15} /><span>这是 {leader.displayName} 的任务，进度由本人更新；你可以查看完成情况并为其点赞。</span></div>}
    </div>
  </Modal>;
}

export function DashboardPage({ bootstrap, navigate, openScore, openPractice }) {
  const [data, setData] = useState(bootstrap.dashboard); const [loading, setLoading] = useState(!bootstrap.dashboard); const [error, setError] = useState('');
  const [selectedLeaderId, setSelectedLeaderId] = useState(null);
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const [draftPercent, setDraftPercent] = useState(0);
  const [savingTask, setSavingTask] = useState(false);
  const [taskError, setTaskError] = useState('');
  const load = useCallback(async () => { setLoading(true); setError(''); try { setData(await api('/api/dashboard')); } catch (err) { setError(err.message); } finally { setLoading(false); } }, []);
  useEffect(() => { load(); }, [load]);
  const weekly = data?.weeklyCompletion;
  const selectedLeader = weekly?.leaderboard?.find(item => item.userId === selectedLeaderId) || null;
  const selectedTask = selectedLeader?.tasks?.find(item => item.id === selectedTaskId) || null;
  useEffect(() => { setDraftPercent(selectedTask?.percent ?? 0); setTaskError(''); }, [selectedTask?.id, selectedTask?.percent]);
  const canUpdateTask = task => {
    if (!task || !data?.user) return false;
    if (task.isPersonal) return task.ownerId === data.user.id;
    return !task.recipientIds?.length || task.recipientIds.includes(data.user.id);
  };
  const closeDrawer = () => { setSelectedLeaderId(null); setSelectedTaskId(null); setTaskError(''); };
  const openLeader = userId => { setSelectedLeaderId(userId); setSelectedTaskId(null); setTaskError(''); };
  const toggleLike = async (taskId, targetUserId) => {
    setTaskError('');
    try { await api(`/api/tasks/${taskId}/completion-like`, { method: 'POST', body: { targetUserId } }); await load(); }
    catch (err) { setTaskError(err.message); }
  };
  const saveTaskProgress = async value => {
    if (!selectedTask) return;
    if (!Number.isInteger(value) || value < 0 || value > 100) { setTaskError('完成比例需为 0-100 的整数'); return; }
    setSavingTask(true); setTaskError('');
    try { await api(`/api/tasks/${selectedTask.id}/progress`, { method: 'POST', body: { percent: value } }); await load(); }
    catch (err) { setTaskError(err.message); }
    finally { setSavingTask(false); }
  };
  if (loading && !data) return <PageLoading />;
  if (error && !data) return <ErrorState message={error} retry={load} />;
  if (!data) return null;
  const firstName = data.user.displayName;
  const countdown = data.examCountdown;
  const hour = new Date().getHours(); const greeting = hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const canLikeTask = task => Boolean(selectedLeader && selectedLeader.userId !== data.user.id && (task.status === 'DONE' || task.status === 'DONE_BEFORE_WEEK'));
  const likeControl = task => canLikeTask(task) ? <button
    type="button"
    className={cn('task-like-button', task.completionLikedByMe && 'liked')}
    onClick={event => { event.stopPropagation(); toggleLike(task.id, selectedLeader.userId); }}
    aria-label={task.completionLikedByMe ? '取消点赞' : '给已完成的任务点赞'}
  ><Heart size={14} fill={task.completionLikedByMe ? 'currentColor' : 'none'} /><span>{task.completionLikeCount || 0}</span></button> : null;
  return <div className="dashboard-page page-enter">
    <div className="welcome-row"><div><p className="welcome-kicker">{new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })} · {data.group.term}</p><h1>{greeting}，{firstName} <span>。</span></h1><p>不和别人比快慢，只专注今天比昨天更进一步。</p></div>
      <div className="welcome-actions">
        {countdown && <div className="welcome-countdown" title={`期末考试日期：${countdown.date}`}><CalendarDays size={15} /><span>距离期末考试</span><strong>{countdown.label}</strong></div>}
        <Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>刷新数据</Button>
      </div>
    </div>
    {weekly && countdown && <section className="weekly-leaderboard-section">
      <article className="card weekly-leaderboard-card">
        <div className="card-topline"><div><span className="eyebrow">THIS WEEK</span><h3>本周任务完成排行榜</h3><p>任务总数 = 分给自己的专题任务 + 本人个人任务 · {weekly.weekStart} 起</p></div><Badge tone="soft"><Trophy size={13} />共 {weekly.leaderboard.length} 人</Badge></div>
        <div className="weekly-leaderboard-list">{weekly.leaderboard.map(item => <div
          key={item.userId}
          className={cn('weekly-leader-row', item.userId === data.user.id && 'self')}
          role="button"
          tabIndex={0}
          onClick={() => openLeader(item.userId)}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openLeader(item.userId); } }}
        >
          <span className={cn('weekly-rank', item.rank <= 3 && `rank-${item.rank}`)}>{item.rank}</span>
          <Avatar user={item} size="sm" />
          <div className="weekly-leader-name">
            <b>{item.displayName}{item.userId === data.user.id ? '（我）' : ''}</b>
            <small className="weekly-leader-metrics">专题 {item.topicCount || 0} · 个人 {item.personalCount || 0} · 完成 {item.completedCount}</small>
          </div>
          <div className="weekly-leader-stats"><strong>{percent(item.completionRate)}</strong><small>完成率</small></div>
          <div className="weekly-leader-reactions">
            <div className="weekly-leader-likes"><Heart size={13} fill={(item.likedCount || 0) > 0 ? 'currentColor' : 'none'} /><b>{item.likedCount || 0}</b><small>被赞</small></div>
            <div className="weekly-leader-dislikes"><ThumbsDown size={13} fill={(item.dislikedCount || 0) > 0 ? 'currentColor' : 'none'} /><b>{item.dislikedCount || 0}</b><small>被踩</small></div>
          </div>
        </div>)}</div>
      </article>
    </section>}
    <section className="hero-grid">
      <article className="goal-hero">
        <div className="hero-decoration" /><div className="hero-label"><Target size={16} />我的期末目标地图<Badge tone="glass">第 14 周</Badge></div>
        <div className="hero-main"><ProgressRing value={data.summary.displayRate} tone={data.killLine?.ahead == null ? null : data.killLine.ahead ? 'ahead' : 'behind'} note={data.killLine?.ahead == null ? undefined : data.killLine.ahead ? '总目标达成 · 领先计划' : '总目标达成 · 正在被斩杀'} /><div className="hero-score"><span>当前总分 <i>口径：已录入 {data.subjects.length} 科</i></span><div><strong>{score(data.summary.current)}</strong><small>/ {score(data.summary.target)} 目标分</small></div><p>期中基准 {score(data.summary.baseline)} 分 <span>·</span> 距目标还差 <b>{score(data.summary.gap)}</b> 分</p></div></div>
        <div className="hero-footer"><div><span>较期中已提升</span><strong>{data.summary.current == null ? '—' : `+${score(Math.max(0, data.summary.current - data.summary.baseline))}`} 分</strong></div><div><span>目标差距</span><strong>{score(data.summary.gap)} 分</strong></div><button onClick={() => navigate('scores')}>查看目标明细<ArrowUpRight size={16} /></button></div>
      </article>
    </section>

    {data.gapTrend?.students?.length ? <GapTrendCard trend={data.gapTrend} highlightUserId={data.user.id} /> : null}

    <SectionHeader title="我的学科进度" description="每张卡片都以你的期中基准和个人目标计算，不与同学排名。" action={<button className="text-button" onClick={() => navigate('scores')}>全部成绩与目标<ChevronRight size={15} /></button>} />
    <section className="subject-grid">
      {data.subjects.map(subject => <article className="subject-card card" key={subject.subjectId}>
        <div className="subject-compact">
          <SubjectIcon subject={subject} size="md" />
          <div className="subject-compact-main">
            <div className="subject-compact-top">
              <h3>{subject.name}</h3>
              {subject.maintenance && <span className="subject-compact-rate">{subject.achieved ? '已保持' : '待保持'}</span>}
            </div>
            <div className="subject-compact-scores">
              <span>当前 <b>{score(subject.current)}</b></span>
              <i />
              <span>目标 <b>{score(subject.target)}</b></span>
              <small>/ {score(subject.fullScore)}</small>
            </div>
          </div>
          <div className="subject-rate-wrap">
            <SubjectRateRing value={subject.maintenance ? (subject.achieved ? 100 : 0) : subject.displayRate} color={subject.color} />
            <small>达成率</small>
          </div>
          <Button variant="soft" size="sm" className="subject-compact-update" onClick={() => openScore(subject)}>更新成绩</Button>
        </div>
        <div className="subject-card-full">
          <div className="subject-card-head"><SubjectIcon subject={subject} size="lg" /><div><h3>{subject.name}</h3><span>{sourceName(subject.source)} · {date(subject.occurredAt)}</span></div><button className="more-button" onClick={() => openScore(subject)} aria-label={`更新${subject.name}成绩`}><Plus size={18} /></button></div>
          <div className="subject-score-row"><div><strong>{score(subject.current)}</strong><span>/ {subject.fullScore}</span></div><span>目标 <b>{score(subject.target)}</b></span></div>
          <div className="subject-progress-label"><span>{subject.maintenance ? '保持目标' : subject.achieved ? '目标已达成' : '目标达成率'}</span><b style={{ color: subject.color }}>{subject.maintenance ? (subject.achieved ? '已保持' : '待保持') : percent(subject.displayRate)}</b></div>
          <ProgressBar value={subject.displayRate} color={subject.color} />
          <div className="weak-point"><span>建议关注</span><b>{subject.weakSubItem}</b><span className="gap-pill">差距 {score(subject.gap)} 分</span></div>
          <div className="subject-actions"><Button variant="primary" size="sm" onClick={() => openScore(subject)}>更新成绩</Button><Button variant="ghost" size="sm" className="subject-practice-button" icon={WandSparkles} disabled title="当前阶段请先更新成绩">专项练习</Button></div>
        </div>
      </article>)}
    </section>

    {selectedLeader && <Drawer
      title={`${selectedLeader.displayName} · 本周任务`}
      description={`专题 ${selectedLeader.topicCount || 0} 项 · 个人 ${selectedLeader.personalCount || 0} 项 · 完成率 ${percent(selectedLeader.completionRate)} · 被赞 ${selectedLeader.likedCount || 0} 次 · 被踩 ${selectedLeader.dislikedCount || 0} 次`}
      width="620px"
      onClose={closeDrawer}
      footer={<Button variant="secondary" onClick={closeDrawer}>关闭抽屉</Button>}
    >
      <div className="weekly-drawer-summary">
        <div><span>本周完成</span><strong>{selectedLeader.completedCount} / {selectedLeader.totalCount}</strong></div>
        <div><span>专题任务</span><strong>{selectedLeader.topicCount || 0}</strong></div>
        <div><span>个人任务</span><strong>{selectedLeader.personalCount || 0}</strong></div>
        <div><span>被赞</span><strong>{selectedLeader.likedCount || 0}</strong></div>
        <div><span>被踩</span><strong>{selectedLeader.dislikedCount || 0}</strong></div>
      </div>
      <div className="weekly-drawer-legend"><span className="st-done">已完成</span><span className="st-before">本周前完成</span><span className="st-submitted">进行中</span><span className="st-pending">未开始</span></div>
      {selectedLeader.tasks?.length ? <div className="weekly-drawer-list">
        {selectedLeader.tasks.map(task => <div
          key={task.id}
          className={cn('weekly-drawer-task', weeklyTaskClass(task.status))}
          role="button"
          tabIndex={0}
          onClick={() => setSelectedTaskId(task.id)}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedTaskId(task.id); } }}
        >
          <div className="weekly-drawer-task-top">
            <Badge tone={task.isTopic ? 'warning' : 'blue'}>{task.isTopic ? `专题 · ${task.topicName || '专题任务'}` : `${task.ownerName || '成员'}的个人任务`}</Badge>
            <strong>{task.percent}%</strong>
          </div>
          <b className="weekly-drawer-task-title">{task.title}</b>
          <small className="weekly-drawer-task-meta">{[task.subjectName, task.deadline ? `截止 ${date(task.deadline, true)}` : '无截止时间'].filter(Boolean).join(' · ')}</small>
          <div className="weekly-drawer-task-bottom"><Badge tone={weeklyTaskTone(task.status)}>{weeklyTaskStatusLabel(task)}</Badge>{likeControl(task)}<ChevronRight size={16} /></div>
        </div>)}
      </div> : <EmptyState icon={ListChecks} title="本周没有任务" description="该成员当前没有计入本周统计的任务。" />}
      <p className="weekly-task-modal-note"><Info size={13} />任务总数只计分配给自己的专题任务和本人个人任务；点任务可查看详情并更新自己的进度。</p>
    </Drawer>}
    {selectedTask && selectedLeader && <WeeklyTaskDetailModal
      task={selectedTask}
      leader={selectedLeader}
      me={data.user}
      canUpdate={canUpdateTask(selectedTask)}
      draft={draftPercent}
      saving={savingTask}
      error={taskError}
      onDraftChange={setDraftPercent}
      onSave={saveTaskProgress}
      onLike={() => toggleLike(selectedTask.id, selectedLeader.userId)}
      onClose={() => setSelectedTaskId(null)}
    />}

    <p className="data-footnote"><Info size={13} />数据更新于 {date(data.generatedAt, true)} · 当前成绩仅取已生效记录，AI 建议不会自动入账。</p>
  </div>;
}

export function ScoresPage({ bootstrap, openScore }) {
  const [tab, setTab] = useState('mine'); const [dashboard, setDashboard] = useState(null); const [requests, setRequests] = useState([]); const [selectedSubject, setSelectedSubject] = useState(bootstrap.subjects[0]?.id); const [peer, setPeer] = useState(null); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const load = useCallback(async () => { setLoading(true); try { const [dash, req] = await Promise.all([api('/api/dashboard'), api('/api/score-requests')]); setDashboard(dash); setRequests(req); } catch (err) { setError(err.message); } finally { setLoading(false); } }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (tab === 'peer' && selectedSubject) api(`/api/peer-comparison?subjectId=${selectedSubject}`).then(setPeer).catch(err => setError(err.message)); }, [tab, selectedSubject]);
  const withdraw = async id => { try { await api(`/api/score-requests/${id}/withdraw`, { method: 'POST' }); await load(); } catch (err) { setError(err.message); } };
  if (loading && !dashboard) return <PageLoading />;
  if (!dashboard) return <ErrorState message={error} retry={load} />;
  const activeSubject = dashboard.subjects.find(item => item.subjectId === selectedSubject) || dashboard.subjects[0];
  return <div className="page-enter">
    <div className="page-title-row"><div><h1>成绩与目标</h1><p>每一分都有来源，每一次调整都有记录。</p></div><div className="segmented"><button className={tab === 'mine' ? 'active' : ''} onClick={() => setTab('mine')}>我的成绩</button><button className={tab === 'peer' ? 'active' : ''} onClick={() => setTab('peer')}>同伴进步</button></div></div>
    {error && <div className="form-error"><Info size={16} />{error}<button onClick={() => setError('')}><X size={14} /></button></div>}
    {tab === 'mine' ? <>
      <section className="score-summary-strip card"><div><span>期中基准</span><strong>{score(dashboard.summary.baseline)}</strong><small>分</small></div><ChevronRight size={20} /><div><span>当前有效总分</span><strong>{score(dashboard.summary.current)}</strong><small>分</small></div><ChevronRight size={20} /><div><span>期末目标</span><strong>{score(dashboard.summary.target)}</strong><small>分</small></div><div className="summary-gap"><span>剩余差距</span><b>{score(dashboard.summary.gap)} 分</b></div></section>
      <ScoreLineCard scoreTrend={dashboard.scoreTrend} />
      <div className="subject-tabs">{dashboard.subjects.map(subject => <button key={subject.subjectId} className={selectedSubject === subject.subjectId ? 'active' : ''} onClick={() => setSelectedSubject(subject.subjectId)}><span style={{ background: subject.color }} />{subject.name}<b>{score(subject.current)}</b></button>)}</div>
      {activeSubject && <section className="score-detail-grid"><article className="card subject-detail-card"><div className="subject-card-head"><SubjectIcon subject={activeSubject} size="lg" /><div><h2>{activeSubject.name}目标详情</h2><p>结构版本 V{activeSubject.targetVersion || 1} · 满分 {activeSubject.fullScore}</p></div><Button size="sm" onClick={() => openScore(activeSubject)}>更新成绩</Button></div><div className="score-formula"><div><span>期中基准 M</span><strong>{score(activeSubject.baseline)}</strong></div><span>→</span><div><span>当前有效 C</span><strong>{score(activeSubject.current)}</strong></div><span>→</span><div><span>期末目标 T</span><strong>{score(activeSubject.target)}</strong></div><div className="formula-result"><span>目标达成率</span><strong>{activeSubject.maintenance ? '保持目标' : percent(activeSubject.rate)}</strong></div></div><ProgressBar value={activeSubject.displayRate} color={activeSubject.color} /><div className="formula-caption">P =（当前有效分 C − 期中基准 M）÷（目标分 T − 期中基准 M）× 100%。超出目标后主视图封顶 100%，负值表示较期中退步。</div><h3>分项结构</h3><div className="subitem-list">{activeSubject.subItems.map((item, index) => <div key={item.id}><span><i>{String(index + 1).padStart(2, '0')}</i>{item.name}</span><span>满分 <b>{item.fullScore}</b></span><Badge tone="muted">分项目标待录入</Badge></div>)}</div></article>
      <aside className="card score-side"><h3>本科数据口径</h3><dl><div><dt>成绩来源</dt><dd>{sourceName(activeSubject.source)}</dd></div><div><dt>考试 / 作答日期</dt><dd>{date(activeSubject.occurredAt)}</dd></div><div><dt>最近入账时间</dt><dd>{date(activeSubject.updatedAt, true)}</dd></div><div><dt>评估比较组</dt><dd>{activeSubject.comparisonGroup || '—'}</dd></div><div><dt>目标版本</dt><dd>V{activeSubject.targetVersion || '—'}</dd></div></dl><div className="soft-note"><ShieldCheck size={16} /><p>历史评估不可覆盖。更正会创建新记录，全部变更可在审计日志追溯。</p></div></aside></section>}
      <section className="card table-card"><SectionHeader title="成绩变更记录" description="提交后立即生效，全部记录可追溯。" /><div className="table-scroll"><table><thead><tr><th>提交时间</th><th>科目</th><th>更新成绩</th><th>来源 / 日期</th><th>状态</th><th>说明</th><th></th></tr></thead><tbody>{requests.length ? requests.map(request => <tr key={request.id}><td>{date(request.createdAt, true)}</td><td><b>{request.subject?.name}</b></td><td>{score(request.requestedScore)} / {request.subject?.fullScore}</td><td>{sourceName(request.source)}<small className="table-sub">{date(request.occurredAt)}</small></td><td><StatusBadge status={request.status} /></td><td>{request.reviewReason || '—'}</td><td>{request.status === 'PENDING' && <button className="text-button muted" onClick={() => withdraw(request.id)}>撤回</button>}</td></tr>) : <tr><td colSpan="7"><EmptyState title="还没有成绩更新记录" description="从上方学科卡片发起第一次成绩更新。" /></td></tr>}</tbody></table></div></section>
    </> : <section className="card peer-page-card"><div className="peer-page-head"><div><h2>同科进步参照</h2><p>默认按小组约定顺序展示，不生成排名。先确认同卷、同满分与相近考试时间。</p></div><div className="subject-select-pills">{dashboard.subjects.map(subject => <button key={subject.subjectId} className={selectedSubject === subject.subjectId ? 'active' : ''} onClick={() => setSelectedSubject(subject.subjectId)}>{subject.name}</button>)}</div></div>{peer ? <><div className="comparison-notice"><ShieldCheck size={17} /><span>{peer.showAbsoluteScores ? '当前已获授权显示同口径绝对分；可在个人设置中随时关闭。' : '当前为进步视图，接口不会返回同伴绝对分。'}</span><Badge tone="blue">{peer.sortedBy}</Badge></div><div className="table-scroll"><table className="peer-table"><thead><tr><th>成员</th><th>当前成绩</th><th>得分率</th><th>目标达成</th><th>距个人目标</th><th>上周差距</th><th>周变化</th></tr></thead><tbody>{peer.rows.map(row => <tr key={row.userId} className={row.isSelf ? 'self-row' : ''}><td><div className="user-cell"><Avatar user={row} size="sm" /><b>{row.displayName}</b>{row.isSelf && <Badge tone="soft">我</Badge>}</div></td>{!row.comparable ? <td colSpan="6"><span className="incomparable"><Info size={14} />{row.reason}</span></td> : <><td>{row.score == null ? <span className="private-value"><LockKeyhole size={13} />已隐藏</span> : <b>{score(row.score)} <small>/ {row.fullScore}</small></b>}</td><td>{percent(row.scoreRate)}{row.mode === 'STANDARDIZED' && <Badge tone="blue">已标准化</Badge>}</td><td><div className="table-progress"><ProgressBar value={row.displayRate} /><span>{percent(row.displayRate)}</span></div></td><td>{score(row.targetGap)} 分</td><td>{score(row.lastWeekGap)}{row.lastWeekGap != null && ' 分'}</td><td>{row.shrinkRate == null ? '—' : <Badge tone={row.shrinkRate < 0 ? 'danger' : 'success'}>{row.shrinkRate < 0 ? <TrendingDown size={12} /> : <TrendingUp size={12} />}{Math.abs(row.shrinkRate)}%</Badge>}</td></>}</tr>)}</tbody></table></div><div className="comparison-foot"><Info size={14} />不同试卷、缺失成绩或非同期数据会显示不可比原因，不以 0 分填补。</div></> : <PageLoading label="正在核对同伴数据口径…" />}</section>}
  </div>;
}

export function PracticePage({ bootstrap, presetSubject, notify }) {
  const subjects = bootstrap.subjects; const [subjectId, setSubjectId] = useState(presetSubject || subjects[0]?.id); const [subItemIds, setSubItemIds] = useState([]); const [count, setCount] = useState(6); const [difficulty, setDifficulty] = useState(''); const [available, setAvailable] = useState(null); const [exports, setExports] = useState([]); const [generating, setGenerating] = useState(false); const [checking, setChecking] = useState(false); const [error, setError] = useState(''); const [generated, setGenerated] = useState(null);
  const subject = subjects.find(item => item.id === subjectId);
  const filters = useMemo(() => ({ subjectId, subItemIds, count, difficulty }), [subjectId, subItemIds, count, difficulty]);
  const checkAvailable = useCallback(async () => { if (!subjectId) return; setChecking(true); setError(''); try { setAvailable(await api('/api/practice/available', { method: 'POST', body: filters })); } catch (err) { setError(err.message); } finally { setChecking(false); } }, [subjectId, subItemIds.join(','), difficulty]);
  const loadExports = useCallback(() => api('/api/practice/exports').then(setExports).catch(err => setError(err.message)), []);
  useEffect(() => { if (presetSubject) { setSubjectId(presetSubject); setSubItemIds([]); } }, [presetSubject]);
  useEffect(() => { const timer = setTimeout(checkAvailable, 180); return () => clearTimeout(timer); }, [checkAvailable]);
  useEffect(() => { loadExports(); }, [loadExports]);
  const toggleSubItem = id => setSubItemIds(value => value.includes(id) ? value.filter(item => item !== id) : [...value, id]);
  const generate = async () => { setGenerating(true); setError(''); setGenerated(null); try { const result = await api('/api/practice/generate', { method: 'POST', body: filters }); setGenerated(result); notify('题集已生成，所选原题已加入你的永久去重历史。'); await Promise.all([checkAvailable(), loadExports()]); } catch (err) { setError(err.message); } finally { setGenerating(false); } };
  const download = async record => { try { await downloadFile(`/api/practice/exports/${record.id}/download`, `同窗进阶_${record.subject?.name || subject.name}_${record.id}.pdf`); await loadExports(); } catch (err) { notify(err.message, 'error'); } };
  return <div className="page-enter"><div className="page-title-row"><div><h1>练习中心</h1><p>从薄弱分项出发，每一套题都属于你，且不重复。</p></div><Badge tone="soft"><ShieldCheck size={14} />用户级永久去重</Badge></div>
    <section className="practice-layout"><article className="card practice-builder"><div className="builder-step"><span className="step-number">01</span><div><h3>选择练习范围</h3><p>整科综合，或勾选一个或多个薄弱分项。</p></div></div><div className="practice-subjects">{subjects.map(item => <button key={item.id} className={subjectId === item.id ? 'active' : ''} onClick={() => { setSubjectId(item.id); setSubItemIds([]); setGenerated(null); }}><SubjectIcon subject={item} /><span>{item.name}</span>{subjectId === item.id && <Check size={15} />}</button>)}</div><div className="subitem-checks">{subject?.subItems.map(item => <label key={item.id} className={subItemIds.includes(item.id) ? 'checked' : ''}><input type="checkbox" checked={subItemIds.includes(item.id)} onChange={() => toggleSubItem(item.id)} /><span>{item.name}</span><small>{item.fullScore} 分</small></label>)}</div><div className="builder-divider" /><div className="builder-step"><span className="step-number">02</span><div><h3>设置题量与难度</h3><p>题目不足时会明确提示，不会用旧题悄悄补足。</p></div></div><div className="grid-2"><Field label="题目数量"><div className="input-suffix"><input type="number" min="1" max="50" value={count} onChange={e => setCount(Number(e.target.value))} /><span>道</span></div></Field><Field label="难度偏好"><select value={difficulty} onChange={e => setDifficulty(e.target.value)}><option value="">全部难度</option><option value="1">基础</option><option value="2">进阶</option><option value="3">挑战</option></select></Field></div><div className="builder-divider" /><div className="builder-step"><span className="step-number">03</span><div><h3>确认并生成 PDF</h3><p>A4 学生版，含题号、分值和作答区，不含答案。</p></div></div><div className="availability-box"><div className="availability-number">{checking ? <RefreshCw className="spin" size={26} /> : <strong>{available?.count ?? '—'}</strong>}<span>道符合条件的未导出题</span></div><div className="availability-detail"><span>本次申请 <b>{count}</b> 道</span><span>可用题总分 <b>{score(available?.totalScore)}</b> 分</span></div></div>{error && <div className="form-error"><Info size={17} /><span>{error}</span></div>}{available && available.count < count && <div className="shortage-hint"><Lightbulb size={16} />可以减少题量、取消难度筛选或选择更多分项。</div>}<Button className="generate-button" size="lg" icon={WandSparkles} loading={generating} disabled={!available || available.count < count || checking} onClick={generate}>{generating ? '正在锁定题目并排版…' : '生成我的专属题集'}</Button>{generated && <div className="generated-success"><CheckCircle2 size={22} /><div><b>题集已生成</b><p>批次 {generated.id} · {generated.questionIds.length} 道题</p></div><Button variant="secondary" size="sm" icon={Download} onClick={() => download(generated)}>下载 PDF</Button></div>}</article>
      <aside className="practice-side"><article className="card promise-card"><span className="promise-icon"><ShieldCheck size={25} /></span><h3>我们的“不重复”承诺</h3><ul><li><Check size={14} />只从已校对、已上架试题中选题</li><li><Check size={14} />按你的账号排除全部历史导出</li><li><Check size={14} />数据库约束防止并发重复</li><li><Check size={14} />生成失败自动释放题目占用</li></ul><p>变式题会明确标注，不冒充全新题。</p></article><article className="card practice-tip"><Sparkles size={20} /><div><b>练习不是越多越好</b><p>建议先完成一小组，复盘一个错因与一个解法，再决定是否继续。</p></div></article></aside></section>
    <section className="card table-card export-history"><SectionHeader title="我的导出记录" description="题目、筛选条件和文件哈希均可追踪。" action={<Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadExports}>刷新</Button>} />{exports.length ? <div className="export-list">{exports.map(record => <div key={record.id} className="export-row"><span className="pdf-icon"><FileText size={22} /></span><div className="export-name"><b>{record.subject?.name || subject?.name}专项练习</b><span>{date(record.createdAt, true)} · {record.questionIds.length} 道题 · {record.id}</span></div><StatusBadge status={record.status} /><span className="download-count">下载 {record.downloadCount} 次</span><Button variant="ghost" size="sm" icon={Download} disabled={record.status !== 'SUCCESS'} onClick={() => download(record)}>下载</Button></div>)}</div> : <EmptyState icon={FileText} title="还没有生成过题集" description="选择上方的科目与分项，开始第一次专项练习。" />}</section>
  </div>;
}

const examStatusDescription = { AWAITING_CONFIRMATION: 'OCR 演示识别已完成，请确认科目和页序', REVIEW_PENDING: 'AI 已给出评分建议，管理员复核后才会更新成绩', POSTED: '管理员已复核，成绩已作为新评估记录入账', REJECTED: '请查看原因，补图后重新上传' };
export function UploadPage({ bootstrap, notify }) {
  const inputRef = useRef(null); const [files, setFiles] = useState([]); const [subjectId, setSubjectId] = useState(bootstrap.subjects[0]?.id); const [source, setSource] = useState('PRACTICE'); const [occurredAt, setOccurredAt] = useState(today()); const [uploading, setUploading] = useState(false); const [confirming, setConfirming] = useState(false); const [latest, setLatest] = useState(null); const [exams, setExams] = useState([]); const [error, setError] = useState(''); const [dragging, setDragging] = useState(false);
  const load = useCallback(() => api('/api/exams').then(setExams).catch(err => setError(err.message)), []);
  useEffect(() => { load(); }, [load]);
  const addFiles = list => { const incoming = [...list]; const invalid = incoming.find(file => file.size > 10 * 1024 * 1024 || !['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)); if (invalid) { setError(`「${invalid.name}」格式不支持或超过 10 MB`); return; } setFiles(current => [...current, ...incoming].slice(0, 12)); setError(''); };
  const upload = async () => { if (!files.length) { setError('请先选择试卷图片或 PDF'); return; } setUploading(true); setError(''); try { const body = new FormData(); files.forEach(file => body.append('files', file)); body.append('subjectId', subjectId); body.append('source', source); body.append('occurredAt', occurredAt); const exam = await api('/api/exams', { method: 'POST', body }); setLatest(exam); setFiles([]); notify('上传成功，模拟 OCR 已完成，请确认识别信息。'); await load(); } catch (err) { setError(err.message); } finally { setUploading(false); } };
  const confirm = async () => { setConfirming(true); setError(''); try { const exam = await api(`/api/exams/${latest.id}/confirm`, { method: 'POST' }); setLatest(exam); notify('AI 评分建议已生成，仍需管理员复核，正式成绩尚未改变。'); await load(); } catch (err) { setError(err.message); } finally { setConfirming(false); } };
  const move = (index, direction) => { const next = [...files]; const target = index + direction; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target], next[index]]; setFiles(next); };
  return <div className="page-enter"><div className="page-title-row"><div><h1>试卷上传</h1><p>上传已完成作答的试卷，获得可复核的评分建议。</p></div><Badge tone="warning"><Sparkles size={14} />AI 建议，人作决定</Badge></div><div className="ai-boundary-banner"><ShieldCheck size={20} /><div><b>你的正式成绩不会被 AI 直接修改</b><p>当前环境使用本地模拟 OCR / 判卷，不向第三方发送试卷。真实服务接入前仍需完成隐私评审。</p></div></div>
    <section className="upload-layout"><article className="card upload-card"><div className="upload-steps"><span className="active"><i>1</i>上传试卷</span><em /><span className={latest ? 'active' : ''}><i>2</i>确认识别</span><em /><span className={latest?.status === 'REVIEW_PENDING' || latest?.status === 'POSTED' ? 'active' : ''}><i>3</i>AI 初判</span><em /><span className={latest?.status === 'POSTED' ? 'active' : ''}><i>4</i>复核入账</span></div>
      {!latest || latest.status === 'POSTED' ? <>{<div className={cn('drop-zone', dragging && 'dragging')} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }} onClick={() => inputRef.current.click()}><input ref={inputRef} type="file" hidden multiple accept="image/jpeg,image/png,application/pdf" onChange={e => addFiles(e.target.files)} /><span className="upload-illustration"><UploadCloud size={33} /></span><h3>点击选择，或把试卷拖到这里</h3><p>支持 JPG、PNG、PDF · 单文件不超过 10 MB · 最多 12 页</p><Button variant="secondary" size="sm" icon={Plus}>添加试卷页</Button></div>}{files.length > 0 && <div className="file-list">{files.map((file, index) => <div key={`${file.name}-${index}`}><GripVertical size={16} /><span className="file-type-icon">{file.type === 'application/pdf' ? <FileText size={18} /> : <ImagePlus size={18} />}</span><div><b>{file.name}</b><small>第 {index + 1} 页 · {(file.size / 1024 / 1024).toFixed(2)} MB</small></div><button onClick={() => move(index, -1)} disabled={index === 0} aria-label="上移"><ChevronLeft size={15} /></button><button onClick={() => move(index, 1)} disabled={index === files.length - 1} aria-label="下移"><ChevronRight size={15} /></button><button onClick={() => setFiles(files.filter((_, i) => i !== index))} aria-label="删除"><Trash2 size={15} /></button></div>)}</div>}<div className="upload-meta grid-3"><Field label="试卷科目" required><select value={subjectId} onChange={e => setSubjectId(e.target.value)}>{bootstrap.subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select></Field><Field label="成绩来源" required><select value={source} onChange={e => setSource(e.target.value)}><option value="PRACTICE">练习卷</option><option value="STAGE_EXAM">阶段考试</option></select></Field><Field label="作答日期" required><input type="date" max={today()} value={occurredAt} onChange={e => setOccurredAt(e.target.value)} /></Field></div><Button size="lg" className="upload-submit" icon={FolderUp} loading={uploading} onClick={upload}>上传并开始识别</Button></> : <div className="ocr-confirm"><div className="ocr-document"><FileCheck2 size={42} /><span>{latest.originalName}</span><Badge tone="success">模拟 OCR 完成</Badge></div><h3>{latest.status === 'AWAITING_CONFIRMATION' ? '请确认识别信息' : 'AI 评分建议已生成'}</h3><p>{examStatusDescription[latest.status]}</p><div className="ocr-info-grid"><div><span>识别科目</span><b>{bootstrap.subjects.find(item => item.id === latest.subjectId)?.name}</b></div><div><span>上传页数</span><b>{latest.fileCount} 页</b></div><div><span>页序检查</span><b>已按上传顺序排列</b></div><div><span>模型版本</span><b>{latest.aiModel}</b></div></div><div className="ocr-text"><span>识别说明</span><p>{latest.ocrText}</p></div>{latest.items?.length > 0 && <div className="ai-suggestion-summary"><Sparkles size={20} /><div><span>AI 建议总分（非正式成绩）</span><strong>{latest.aiSuggestedTotal} 分</strong></div><Badge tone="warning">待复核</Badge></div>}{latest.status === 'AWAITING_CONFIRMATION' && <div className="ocr-actions"><Button variant="ghost" onClick={() => setLatest(null)}>返回重新选择</Button><Button icon={Sparkles} loading={confirming} onClick={confirm}>确认无误，生成 AI 建议</Button></div>}{latest.status === 'REVIEW_PENDING' && <Button variant="secondary" onClick={() => setLatest(null)}>继续上传另一份</Button>}</div>}{error && <div className="form-error"><Info size={16} />{error}</div>}</article>
      <aside className="card upload-guide"><h3>拍得好，才能判得准</h3><div className="guide-visual"><ImagePlus size={35} /><span /><span /><span /></div><ol><li><b>光线均匀</b><span>避免阴影、反光和模糊</span></li><li><b>页面完整</b><span>保留题号、题目和作答区域</span></li><li><b>一页一张</b><span>上传后检查顺序与缺页</span></li></ol><div className="soft-note"><Info size={15} />低置信内容会被强制标记，管理员需重点确认。</div></aside></section>
    <section className="card table-card"><SectionHeader title="我的试卷记录" description="从上传到入账，每个阶段都清晰可见。" />{exams.length ? <div className="exam-history">{exams.map(exam => <div key={exam.id}><span className="pdf-icon"><FileText size={21} /></span><div><b>{exam.originalName}</b><span>{exam.subject?.name} · {date(exam.occurredAt)} · {sourceName(exam.source)}</span><small>{examStatusDescription[exam.status]}</small></div><div className="exam-score">{exam.status === 'POSTED' ? <><strong>{score(exam.reviewedTotal)}</strong><span>复核成绩</span></> : exam.aiSuggestedTotal != null ? <><strong>{score(exam.aiSuggestedTotal)}</strong><span>AI 建议</span></> : null}</div><StatusBadge status={exam.status} /></div>)}</div> : <EmptyState icon={UploadCloud} title="还没有上传记录" description="完成练习后，拍照或扫描上传。" />}</section>
  </div>;
}

function PeerWrongHelpModal({ wrong, onClose, onSaved }) {
  const [mode, setMode] = useState('TEXT'); const [content, setContent] = useState(''); const [listening, setListening] = useState(false); const [saving, setSaving] = useState(false);
  const recognitionRef = useRef(null);
  const speechSupported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  const stopListening = useCallback(() => { recognitionRef.current?.stop(); setListening(false); }, []);
  useEffect(() => () => stopListening(), [stopListening]);
  const startListening = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;
    const recognition = new SpeechRecognition();
    recognition.lang = 'zh-CN'; recognition.continuous = true; recognition.interimResults = true;
    recognition.onresult = event => { const transcript = Array.from(event.results).map(result => result[0].transcript).join('').trim(); if (transcript) setContent(transcript); };
    recognition.onerror = event => { setListening(false); if (event.error !== 'aborted') return; };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition; recognition.start(); setListening(true);
  };
  const submit = async event => {
    event.preventDefault(); stopListening(); setSaving(true);
    try { await api(`/api/wrong-questions/${wrong.id}/helps`, { method: 'POST', body: { content, inputMode: mode } }); onSaved(); }
    finally { setSaving(false); }
  };
  return <Modal title={`帮助${wrong.owner?.displayName || '同伴'}复盘`} description="给出思路、关键条件和第一步动作；不直接替代同伴思考。" onClose={() => { stopListening(); onClose(); }} footer={<><Button variant="ghost" onClick={() => { stopListening(); onClose(); }}>取消</Button><Button icon={Send} loading={saving} onClick={submit}>发送思路</Button></>}>
    <form className="form-grid" onSubmit={submit}>
      <div className="help-owner-note"><Avatar user={wrong.owner} size="sm" /><div><b>{wrong.subject?.name} · {wrong.question?.knowledge || '待关联知识点'}</b><p>{wrong.question?.stem}</p></div></div>
      <div className="input-mode-tabs"><button type="button" className={mode === 'TEXT' ? 'active' : ''} onClick={() => { stopListening(); setMode('TEXT'); }}>文字输入</button><button type="button" className={mode === 'VOICE' ? 'active' : ''} onClick={() => setMode('VOICE')}>语音输入</button></div>
      <Field label={mode === 'VOICE' ? '语音识别内容' : '思路与解法'} required><textarea rows="5" value={content} onChange={e => setContent(e.target.value)} required placeholder="例如：先找公共边，再证明两个小三角形相似。" /></Field>
      {mode === 'VOICE' && <div className="voice-row">{speechSupported ? <><Button type="button" variant={listening ? 'danger' : 'soft'} icon={Mic} onClick={listening ? stopListening : startListening}>{listening ? '停止听写' : '开始听写'}</Button><small>{listening ? '正在把语音转为文字…' : '浏览器语音识别会把语音转为文字后提交。'}</small></> : <small>当前浏览器不支持语音识别，可直接输入文字。</small>}</div>}
      <div className="soft-note"><ShieldCheck size={16} />内容只写入本小组互助记录，不会发送给第三方。</div>
    </form>
  </Modal>;
}

export function GrowthPage({ bootstrap, notify }) {
  const [tab, setTab] = useState('peer'); const [wrongs, setWrongs] = useState([]); const [peerWrong, setPeerWrong] = useState([]); const [wrongHelps, setWrongHelps] = useState([]); const [loading, setLoading] = useState(true); const [helpTarget, setHelpTarget] = useState(null);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ownData, peerData, helpData] = await Promise.all([api('/api/wrong-questions'), api('/api/peer-wrong-questions'), api('/api/wrong-helps')]);
      setWrongs(ownData); setPeerWrong(peerData); setWrongHelps(helpData);
    } catch (err) { notify(err.message, 'error'); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const updateWrong = async (id, changes) => { try { await api(`/api/wrong-questions/${id}`, { method: 'PATCH', body: changes }); await load(); notify('错题复盘已保存'); } catch (err) { notify(err.message, 'error'); } };
  const toggleFlower = async help => {
    try {
      const result = await api(`/api/wrong-helps/${help.id}/flowers`, { method: 'POST' });
      setWrongHelps(current => current.map(item => item.id === help.id ? { ...item, flowerCount: result.flowerCount, likedByMe: result.likedByMe } : item));
      notify(result.likedByMe ? '已向同伴送出一朵小红花' : '已撤回小红花');
    } catch (err) { notify(err.message, 'error'); }
  };
  const flowersReceived = wrongHelps.filter(help => help.helperId === bootstrap.user.id).reduce((sum, help) => sum + help.flowerCount, 0);
  const helpsSent = wrongHelps.filter(help => help.helperId === bootstrap.user.id).length;
  return <div className="page-enter"><div className="page-title-row"><div><h1>错题与互助</h1><p>看到同伴卡在哪一步，也把同伴的帮助变成成长。</p></div><Badge tone="danger"><Flower2 size={14} />收到 {flowersReceived} 朵小红花</Badge></div>
    <section className="growth-summary">{[<><span>同伴可帮错题</span><b>{peerWrong.length}</b></>, <><span>我给出的帮助</span><b>{helpsSent}</b></>, <><span>我收到的小红花</span><b>{flowersReceived}</b></>].map((content, index) => <article key={index} className="card summary-card">{content}</article>)}</section>
    <div className="growth-principle"><span>不催</span><i>·</i><span>不评价</span><i>·</i><span>不比较</span><p>给思路和关键条件，不直接替代同伴思考。</p></div>
    <div className="segmented page-tabs"><button className={tab === 'peer' ? 'active' : ''} onClick={() => setTab('peer')}>同伴错题 <Badge tone="muted">{peerWrong.length}</Badge></button><button className={tab === 'wrong' ? 'active' : ''} onClick={() => setTab('wrong')}>我的错题 <Badge tone="muted">{wrongs.length}</Badge></button></div>
    {loading ? <PageLoading /> : tab === 'peer' ? <section className="wrong-grid">{peerWrong.length ? peerWrong.map(wrong => {
      const helpsForWrong = wrong.recentHelps || [];
      return <article className="card wrong-card peer-wrong-card" key={wrong.id}><div className="wrong-card-head"><div className="user-cell"><Avatar user={wrong.owner} size="sm" /><b>{wrong.owner?.displayName}</b></div><div><b>{wrong.subject?.name} · {wrong.question?.knowledge || '待关联知识点'}</b><span>{date(wrong.createdAt)} · 失分 {score(wrong.lostScore)} 分</span></div><Badge tone="blue">{wrong.helpCount ? `已收到 ${wrong.helpCount} 条帮助` : '待帮助'}</Badge></div><p className="wrong-stem">{wrong.question?.stem || '此错题来自审核试卷，原题内容待关联。'}</p>{wrong.reason && <div className="peer-reason"><Info size={14} />同伴错因：{wrong.reason}</div>}{helpsForWrong.length > 0 && <div className="wrong-help-list">{helpsForWrong.map(help => <div className="help-reply" key={help.id}><Avatar user={help.helper} size="sm" /><div><b>{help.helper?.displayName}</b><Badge tone="soft">{help.inputMode === 'VOICE' ? '语音输入' : '文字输入'}</Badge><p>{help.content}</p></div></div>)}</div>}<div className="wrong-card-foot"><span><Info size={14} />只给思路和关键条件，不直接替代同伴思考。</span><Button variant="soft" size="sm" icon={MessageCircleHeart} onClick={() => setHelpTarget(wrong)}>{wrong.myHelpCount ? '再补充思路' : '给出思路'}</Button></div></article>;
    }) : <EmptyState icon={BookMarked} title="暂无同伴错题" description="等同伴上传试卷复核入账后，这里会出现可以帮助的题目。" />}</section> : <section className="wrong-grid">{wrongs.length ? wrongs.map(wrong => {
      const helpsForWrong = wrongHelps.filter(help => help.wrong?.id === wrong.id);
      return <article className="card wrong-card" key={wrong.id}><div className="wrong-card-head"><SubjectIcon subject={wrong.subject} /><div><b>{wrong.subject?.name} · {wrong.question?.knowledge || '待关联知识点'}</b><span>{date(wrong.createdAt)} · 失分 {score(wrong.lostScore)} 分</span></div><StatusBadge status={wrong.masteryStatus} /></div><p className="wrong-stem">{wrong.question?.stem || '此错题来自审核试卷，原题内容待关联。'}</p><Field label="我的错因"><select value={wrong.reason || ''} onChange={e => updateWrong(wrong.id, { reason: e.target.value })}><option value={wrong.reason}>{wrong.reason || '请选择错因'}</option><option value="概念不清">概念不清</option><option value="审题不仔细">审题不仔细</option><option value="计算 / 表达">计算 / 表达</option><option value="时间不足">时间不足</option><option value="尚未掌握">尚未掌握</option></select></Field>
      <div className="wrong-help-section"><div className="section-mini-head"><b>同伴帮助</b><Badge tone="muted">{helpsForWrong.length} 条</Badge></div>{helpsForWrong.length ? helpsForWrong.map(help => <div className="help-reply" key={help.id}><Avatar user={help.helper} size="sm" /><div><div className="help-reply-head"><b>{help.helper?.displayName}</b><Badge tone="soft">{help.inputMode === 'VOICE' ? '语音输入' : '文字输入'}</Badge></div><p>{help.content}</p></div>{help.wrong?.ownerId === bootstrap.user.id && <button className={cn('flower-button', help.likedByMe && 'liked')} onClick={() => toggleFlower(help)} aria-label="送一朵小红花"><Flower2 size={16} /><span>{help.flowerCount}</span></button>}</div>) : <p className="empty-mini">还没有同伴给出思路。</p>}</div>
      <div className="wrong-card-foot"><span><Info size={14} />掌握由你确认，不因一次答对自动判定。</span>{wrong.masteryStatus !== 'MASTERED' ? <Button variant="soft" size="sm" onClick={() => updateWrong(wrong.id, { masteryStatus: 'MASTERED' })}>确认已掌握</Button> : <Badge tone="success"><Check size={13} />已完成复盘</Badge>}</div></article>;
    }) : <EmptyState icon={BookMarked} title="错题本还是空的" description="试卷复核入账后，失分题会自动进入错题本。" />}</section>}
    {helpTarget && <PeerWrongHelpModal wrong={helpTarget} onClose={() => setHelpTarget(null)} onSaved={async () => { setHelpTarget(null); notify('思路已发送，同伴可以在自己的错题下看到。'); await load(); }} />}
  </div>;
}

export function SettingsPage({ bootstrap, onUserChange, notify }) {
  const [showAbsolute, setShowAbsolute] = useState(bootstrap.user.showAbsoluteScores !== false); const [form, setForm] = useState({ oldPassword: '', newPassword: '', confirm: '' }); const [saving, setSaving] = useState(false); const [avatarFile, setAvatarFile] = useState(null); const [avatarSaving, setAvatarSaving] = useState(false);
  const preference = async value => { setShowAbsolute(value); try { const result = await api('/api/me/preferences', { method: 'PATCH', body: { showAbsoluteScores: value } }); onUserChange(result.user); notify(value ? '已开启同口径绝对分展示' : '已切换为仅看进步，个人功能不受影响'); } catch (err) { setShowAbsolute(!value); notify(err.message, 'error'); } };
  const changePassword = async event => { event.preventDefault(); if (form.newPassword !== form.confirm) { notify('两次输入的新密码不一致', 'error'); return; } setSaving(true); try { const result = await api('/api/auth/password', { method: 'POST', body: form }); setForm({ oldPassword: '', newPassword: '', confirm: '' }); notify(result.message); } catch (err) { notify(err.message, 'error'); } finally { setSaving(false); } };
  const uploadAvatar = async () => {
    if (!avatarFile) { notify('请先选择一张头像图片', 'error'); return; }
    setAvatarSaving(true);
    try {
      const body = new FormData(); body.append('avatar', avatarFile);
      const user = await api('/api/me/avatar', { method: 'POST', body });
      setAvatarFile(null);
      onUserChange(user);
      notify('头像已更新，所有展示位置同步生效');
    } catch (err) { notify(err.message, 'error'); } finally { setAvatarSaving(false); }
  };
  const resetAvatar = async () => {
    setAvatarSaving(true);
    try {
      const user = await api('/api/me/avatar', { method: 'DELETE' });
      setAvatarFile(null);
      onUserChange(user);
      notify('已恢复默认头像');
    } catch (err) { notify(err.message, 'error'); } finally { setAvatarSaving(false); }
  };
  return <div className="page-enter settings-page"><div className="page-title-row"><div><h1>个人设置</h1><p>管理你的账号、对比偏好和数据边界。</p></div></div><section className="settings-grid"><article className="card profile-card"><div className="profile-cover" /><Avatar user={bootstrap.user} size="xl" /><h2>{bootstrap.user.displayName}</h2><p>@{bootstrap.user.account}</p><Badge tone="soft">{bootstrap.group.name}</Badge><dl><div><dt>当前学期</dt><dd>{bootstrap.group.term}</dd></div><div><dt>账号角色</dt><dd>学生</dd></div><div><dt>周快照</dt><dd>{bootstrap.group.snapshotTime}</dd></div></dl></article><div className="settings-main"><article className="card setting-section"><div className="setting-heading"><span><Users size={20} /></span><div><h3>同伴对比偏好</h3><p>你可以随时暂停绝对分展示，不影响成绩、练习和上传。</p></div></div><label className="switch-row"><span><b>显示同口径同伴绝对分</b><small>关闭后，服务端不会返回同伴的当前分数与满分</small></span><input type="checkbox" checked={showAbsolute} onChange={e => preference(e.target.checked)} /><i /></label><div className="soft-note"><ShieldCheck size={16} /><p>无论是否开启，同伴原始试卷、私人备注和账号信息都不可见。</p></div></article><article className="card setting-section"><div className="setting-heading"><span><ImagePlus size={20} /></span><div><h3>我的头像</h3><p>上传后所有头像展示位置同步更新，也可以随时恢复默认头像。</p></div></div><div className="avatar-editor"><Avatar user={bootstrap.user} size="xl" /><div className="avatar-editor-copy"><b>{bootstrap.user.displayName}</b><small>支持 JPG、PNG、WebP 图片，最大 5 MB。</small><label className="plan-file-input"><input id="avatar-file-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setAvatarFile(event.target.files?.[0] || null)} /><span>{avatarFile ? `已选择：${avatarFile.name}` : '选择新头像图片'}</span></label></div></div><div className="avatar-editor-actions"><Button loading={avatarSaving} icon={ImagePlus} onClick={uploadAvatar}>上传新头像</Button><Button variant="ghost" loading={avatarSaving} onClick={resetAvatar}>恢复默认</Button></div></article><article className="card setting-section"><div className="setting-heading"><span><LockKeyhole size={20} /></span><div><h3>修改登录密码</h3><p>至少 8 位，同时包含字母和数字；修改后其他会话自动退出。</p></div></div><form onSubmit={changePassword} className="form-grid"><Field label="当前密码" required><input type="password" value={form.oldPassword} onChange={e => setForm({ ...form, oldPassword: e.target.value })} required autoComplete="current-password" /></Field><div className="grid-2"><Field label="新密码" required><input type="password" value={form.newPassword} onChange={e => setForm({ ...form, newPassword: e.target.value })} required autoComplete="new-password" /></Field><Field label="确认新密码" required><input type="password" value={form.confirm} onChange={e => setForm({ ...form, confirm: e.target.value })} required autoComplete="new-password" /></Field></div><div><Button type="submit" loading={saving}>保存新密码</Button></div></form></article><article className="card setting-section"><div className="setting-heading"><span><ShieldCheck size={20} /></span><div><h3>数据与 AI 说明</h3><p>最小化收集、可追踪审核、不用于公开排名。</p></div></div><ul className="privacy-list"><li><Check size={14} />成绩以正式来源和发生时间留痕，不用空白代替 0 分</li><li><Check size={14} />AI 仅提供建议，管理员复核后才生成新成绩记录</li><li><Check size={14} />当前为演示环境，OCR/LLM 在本地模拟，不发送外部服务</li></ul></article></div></section></div>;
}

function PointsBoard({ title, rows, meId, metric }) {
  const sorted = [...rows].sort((a, b) => b[metric] - a[metric] || a.displayName.localeCompare(b.displayName, 'zh'));
  return <div className="leaderboard"><h3>{title}</h3>{sorted.map((row, index) => <div key={row.userId} className={cn('leaderboard-row', row.userId === meId && 'self')}><span className="leaderboard-rank">{index + 1}</span><div className="user-cell"><Avatar user={row} size="sm" /><b>{row.displayName}{row.userId === meId ? '（我）' : ''}</b></div><strong className="points-value">{row[metric]} 分</strong></div>)}</div>;
}

const mondayOf = value => {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
};
const weekRangeLabel = weekStart => {
  const start = new Date(`${weekStart}T00:00:00Z`); const end = new Date(start.getTime() + 6 * 86400000);
  const fmt = value => `${String(value.getUTCMonth() + 1).padStart(2, '0')}.${String(value.getUTCDate()).padStart(2, '0')}`;
  return `${fmt(start)} — ${fmt(end)}`;
};
export const thisSaturday = () => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const saturday = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (6 - today.getDay() + 7) % 7);
  return `${saturday.getFullYear()}-${String(saturday.getMonth() + 1).padStart(2, '0')}-${String(saturday.getDate()).padStart(2, '0')}`;
};
export const progressStatus = percent => percent == null || percent <= 0 ? 'PENDING' : percent >= 100 ? 'DONE' : 'DOING';
export const taskStatusName = value => ({ PENDING: '未开始', DOING: '完成中', DONE: '已完成', SUBMITTED: '审核中', STUCK: '不会', REVIEW: '完成需复习' }[value] || value || '未开始');
export const remainingLabel = deadline => {
  const ms = new Date(deadline) - Date.now();
  if (ms <= 0) return '已超期';
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  return days > 0 ? `剩 ${days} 天 ${hours} 小时` : hours > 0 ? `剩 ${hours} 小时 ${minutes} 分` : `剩 ${minutes} 分钟`;
};

function TaskImage({ taskId, index }) {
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

export function TaskPage({ bootstrap, notify }) {
  const me = bootstrap.user;
  const subjects = bootstrap.subjects || [];
  const [tasks, setTasks] = useState(null);
  const [topics, setTopics] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [pSubject, setPSubject] = useState('');
  const [pNote, setPNote] = useState('');
  const [pDeadline, setPDeadline] = useState(thisSaturday());
  const [pFileCount, setPFileCount] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [editTask, setEditTask] = useState(null);
  const [eSubject, setESubject] = useState('');
  const [eNote, setENote] = useState('');
  const [eDeadline, setEDeadline] = useState('');
  const [eFileCount, setEFileCount] = useState(0);
  const [eSaving, setESaving] = useState(false);
  const load = useCallback(async () => {
    try {
      const [taskList, topicList] = await Promise.all([api('/api/tasks'), api('/api/topics')]);
      setTasks(taskList); setTopics(topicList);
    }
    catch (err) { notify(err.message, 'error'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const nowTs = Date.now();
  const [detailId, setDetailId] = useState(null);
  const [showExpired, setShowExpired] = useState(false);
  const detailTask = (tasks || []).find(task => task.id === detailId) || null;
  const byDeadline = (a, b) => new Date(a.deadline || 0) - new Date(b.deadline || 0);
  const allTasks = (tasks || []).slice().sort(byDeadline);
  const weekStartTs = shanghaiWeekStartTime(nowTs);
  const isThisWeekOrLater = task => !task.deadline || new Date(task.deadline).getTime() >= weekStartTs;
  const activeTasks = allTasks.filter(isThisWeekOrLater);
  const expiredTasks = allTasks.filter(task => !isThisWeekOrLater(task));
  const kindBadge = task => task.kind === 'PERSONAL'
    ? <Badge tone="blue" >个</Badge>
    : task.topicId ? <Badge tone="warning">专</Badge> : <Badge tone="soft">共</Badge>;
  const topicNameOf = task => task.topicId ? (topics.find(item => item.id === task.topicId)?.name || '专题') : null;
  const percentOf = (task, userId) => {
    const record = (task.progress || []).find(item => item.userId === userId);
    if (!record) return 0;
    if (typeof record.percent === 'number') return record.percent;
    return record.status === 'DONE' ? 100 : 0;
  };
  const ownerPercentOf = task => percentOf(task, task.kind === 'PERSONAL' ? task.ownerId : me.id);
  const activeGroups = (() => {
    const groups = [];
    const shared = activeTasks.filter(task => task.kind !== 'PERSONAL');
    if (shared.length) groups.push({ key: 'shared', owner: null, title: '公共与专题任务', tasks: shared });
    const byOwner = new Map();
    activeTasks.filter(task => task.kind === 'PERSONAL').forEach(task => {
      const key = task.ownerId || 'unknown';
      if (!byOwner.has(key)) byOwner.set(key, { key, owner: task.owner || null, title: `${task.owner?.displayName || '同窗'}${key === me.id ? '（我）' : ''} 的个人任务`, tasks: [] });
      byOwner.get(key).tasks.push(task);
    });
    const owners = [...byOwner.values()].sort((a, b) => (a.key === me.id ? -1 : b.key === me.id ? 1 : a.title.localeCompare(b.title, 'zh-Hans-CN')));
    return [...groups, ...owners];
  })();
  const expiredGroups = (() => {
    const byWeek = new Map();
    expiredTasks.forEach(task => {
      const weekStart = shanghaiWeekStart(task.deadline);
      if (!byWeek.has(weekStart)) byWeek.set(weekStart, []);
      byWeek.get(weekStart).push(task);
    });
    return [...byWeek.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([weekStart, list]) => {
      const sorted = list.slice().sort(byDeadline);
      const total = sorted.length;
      const done = sorted.filter(task => ownerPercentOf(task) >= 100).length;
      return { weekStart, weekEnd: addDays(weekStart, 6), tasks: sorted, total, done, rate: total ? Math.round((done / total) * 100) : 0 };
    });
  })();
  const saveProgress = async task => {
    const percent = Number(drafts[task.id] ?? percentOf(task, me.id));
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) { notify('完成比例需为 0-100 的整数', 'error'); return; }
    setSaving(task.id);
    try {
      const result = await api(`/api/tasks/${task.id}/progress`, { method: 'POST', body: { percent } });
      setTasks(current => current.map(item => item.id === task.id ? { ...item, progress: [...(item.progress || []).filter(p => p.userId !== me.id), { userId: me.id, percent: result.percent, note: '', updatedAt: result.updatedAt }] } : item));
      setDrafts(current => { const next = { ...current }; delete next[task.id]; return next; });
      notify(`进度已更新：${result.percent}%（${result.status}）`);
    } catch (err) { notify(err.message, 'error'); } finally { setSaving(null); }
  };
  const publishPersonal = async event => {
    event.preventDefault();
    if (!pNote.trim()) { notify('请填写任务说明', 'error'); return; }
    setPublishing(true);
    try {
      const body = new FormData();
      if (pSubject) body.append('subjectId', pSubject);
      body.append('note', pNote);
      if (pDeadline) body.append('deadline', endOfDayIso(pDeadline));
      const input = document.getElementById('personal-task-file-input');
      Array.from(input?.files || []).slice(0, 4).forEach(file => body.append('files', file));
      await api('/api/tasks', { method: 'POST', body });
      setPSubject(''); setPNote(''); setPDeadline(thisSaturday()); setPFileCount(0); setShowForm(false);
      if (input) input.value = '';
      await load();
      notify('个人任务已发布，同伴可以看到你的完成情况');
    } catch (err) { notify(err.message, 'error'); } finally { setPublishing(false); }
  };
  const deleteTask = async task => {
    if (!window.confirm('确定删除这个任务吗？进度记录会一并删除。')) return;
    try { await api(`/api/tasks/${task.id}`, { method: 'DELETE' }); setDetailId(null); await load(); notify('任务已删除'); }
    catch (err) { notify(err.message, 'error'); }
  };
  const openEditTask = task => {
    setDetailId(null);
    setEditTask(task);
    setESubject(task.subjectId || task.subject?.id || '');
    setENote(task.note || '');
    setEDeadline(localDateInput(task.deadline));
    setEFileCount(0);
  };
  const closeEditTask = () => { setEditTask(null); setEFileCount(0); };
  const removeEditFile = async index => {
    if (!editTask) return;
    try {
      const updated = await api(`/api/tasks/${editTask.id}/files/${index}`, { method: 'DELETE' });
      setEditTask(updated);
      setTasks(current => (current || []).map(item => item.id === updated.id ? updated : item));
      notify('任务图片已移除');
    } catch (err) { notify(err.message, 'error'); }
  };
  const saveEditTask = async event => {
    event.preventDefault();
    if (!editTask) return;
    if (!eNote.trim()) { notify('请填写任务说明', 'error'); return; }
    const existingCount = editTask.files?.length || 0;
    const input = document.getElementById('personal-task-edit-file-input');
    const files = Array.from(input?.files || []).slice(0, Math.max(0, 4 - existingCount));
    setESaving(true);
    try {
      await api(`/api/tasks/${editTask.id}`, { method: 'PUT', body: { subjectId: eSubject, note: eNote, deadline: eDeadline ? endOfDayIso(eDeadline) : '' } });
      for (const file of files) {
        const body = new FormData();
        body.append('file', file);
        await api(`/api/tasks/${editTask.id}/files`, { method: 'POST', body });
      }
      closeEditTask();
      await load();
      notify('个人任务已更新');
    } catch (err) { notify(err.message, 'error'); }
    finally { setESaving(false); }
  };
  const toggleLike = async task => {
    try {
      const result = await api(`/api/tasks/${task.id}/like`, { method: 'POST' });
      setTasks(current => current.map(item => item.id === task.id ? { ...item, likeCount: result.likeCount, likedByMe: result.likedByMe } : item));
      notify(result.likedByMe ? `已为同伴的「${task.note || '任务'}」点赞` : '已撤回点赞');
    } catch (err) { notify(err.message, 'error'); }
  };
  const likeButton = task => {
    if (task.ownerId === me.id) return <span className="task-like-muted">—</span>;
    return <button type="button" className={cn('task-like-button', task.likedByMe && 'liked')} onClick={event => { event.stopPropagation(); toggleLike(task); }} aria-label={task.likedByMe ? '取消点赞' : '给同伴任务点赞'}><Heart size={15} fill={task.likedByMe ? 'currentColor' : 'none'} /><span>{task.likeCount || 0}</span></button>;
  };
  const doneRankOf = task => {
    const done = (task.progress || []).filter(item => item.completedAt).sort((a, b) => new Date(a.completedAt) - new Date(b.completedAt));
    return new Map(done.map((item, index) => [item.userId, index + 1]));
  };
  const peerChips = task => {
    const rankOf = doneRankOf(task);
    return task.students.filter(student => student.id !== me.id).map(peer => {
      const pct = percentOf(task, peer.id);
      const record = (task.progress || []).find(item => item.userId === peer.id);
      const rank = rankOf.get(peer.id);
      return <span key={peer.id} className={cn('peer-chip', `st-${progressStatus(pct)}`)}><Avatar user={peer} size="sm" /><b>{peer.displayName}</b><i className="progress-track"><i style={{ width: `${pct}%` }} /></i><em>{pct}%</em>{rank && <small className="chip-done-note">第 {rank} 名 · {date(record.completedAt, true)}</small>}</span>;
    });
  };
  const progressEditor = task => {
    const current = drafts[task.id] ?? percentOf(task, me.id);
    const status = progressStatus(current);
    const myRecord = (task.progress || []).find(item => item.userId === me.id);
    return <div className="progress-control-wrap">
      <div className="progress-control">
        <Badge tone={status === 'DONE' ? 'success' : status === 'DOING' ? 'blue' : 'muted'}>{taskStatusName(status)} · {current}%</Badge>
        <input type="range" min="0" max="100" step="5" value={current} onChange={e => setDrafts(current => ({ ...current, [task.id]: Number(e.target.value) }))} aria-label="完成比例" />
        <Button size="sm" variant="secondary" loading={saving === task.id} disabled={drafts[task.id] === undefined} onClick={() => saveProgress(task)}>更新进度</Button>
      </div>
      {myRecord?.completedAt && <small className="chip-done-note">我于 {date(myRecord.completedAt, true)} 完成</small>}
    </div>;
  };
  const taskTable = list => <div className="table-scroll"><table className="task-table">
    <thead><tr>
      <th>科目</th>
      <th>类型</th>
      <th>进度</th>
      <th>点赞</th>
      <th>任务说明</th>
    </tr></thead>
    <tbody>{list.map(task => {
      const pct = ownerPercentOf(task);
      const overdue = task.deadline && new Date(task.deadline) < nowTs && pct < 100;
      return <tr key={task.id} className={cn(overdue && 'overdue', 'clickable')} onClick={() => setDetailId(task.id)}>
        <td><b className="subject-label">{task.subject?.name || '通用'}</b><small className="table-sub">{task.deadline ? date(task.deadline) : '无截止'}</small></td>
        <td className="type-cell">{kindBadge(task)}<small className="table-sub">{task.topicId ? `专题 · ${topicNameOf(task)}` : task.kind === 'PERSONAL' && task.owner && task.owner.id === me.id ? '我发布' : ''}</small></td>
        <td><b className={cn('progress-value', `pv-${overdue ? 'OVERDUE' : progressStatus(pct)}`)}>{pct}%</b></td>
        <td>{likeButton(task)}</td>
        <td className="note-cell" title={task.note || '点击查看详情'}>{task.note || '查看详情'}</td>
      </tr>;
    })}</tbody>
  </table></div>;
  return <div className="page-enter">
    <div className="page-title-row with-title-icons"><div><h1>任务 · 公共与个人</h1><p>本周与未来的任务按伙伴分组；过往过期任务按周收起，点任务可看详情并更新进度。</p><div className="title-meta"><Badge tone="soft"><ListChecks size={14} />本周进行中 {activeTasks.length} · 过往过期 {expiredTasks.length}</Badge></div></div><div className="title-icon-actions"><IconButton className="title-icon-button" icon={Plus} label="发布个人任务" onClick={() => setShowForm(true)} /></div></div>
    {tasks === null ? <PageLoading /> : <>
      {showForm && <section className="card">
        <SectionHeader title="发布个人任务" description="给自己定一个小目标；可选科目与截止日期（默认最近的一个周六），可附图片，发布后同伴可以看到。" action={<ListChecks size={21} className="accent-icon" />} />
        <form className="form-grid" onSubmit={publishPersonal}>
          <Field label="科目（可选）"><select value={pSubject} onChange={e => setPSubject(e.target.value)}>
            <option value="">通用任务</option>
            {subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></Field>
          <Field label="任务说明" required><textarea rows="2" value={pNote} onChange={e => setPNote(e.target.value)} placeholder="例如：每天背 20 个单词，本周完成 140 个。" /></Field>
          <Field label="截止日期" hint="默认最近的一个周六"><input type="date" value={pDeadline} onChange={e => setPDeadline(e.target.value)} /></Field>
          <label className="plan-file-input"><input id="personal-task-file-input" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e => setPFileCount(Array.from(e.target.files || []).length)} /><span>{pFileCount ? `已选择 ${pFileCount} 张（最多 4 张）` : '附上题目/资料图片（可选，最多 4 张）'}</span></label>
          <div className="form-actions"><Button type="submit" loading={publishing} icon={ListChecks}>发布个人任务</Button><Button type="button" variant="ghost" onClick={() => setShowForm(false)}>取消</Button></div>
        </form>
      </section>}
      <section className="card">
        <SectionHeader title="任务列表" description="公共任务与个人任务统一列表；点「查看」更新完成比例，同伴进度实时可见。" />
        <div className="week-group-label"><b>本周 · 进行中（{activeTasks.length}）</b><i /></div>
        {activeTasks.length ? activeGroups.map(group => <div className="task-peer-group" key={group.key}>
          <div className="task-peer-group-head">{group.owner ? <Avatar user={group.owner} size="sm" /> : <ListChecks size={16} className="accent-icon" />}<b>{group.title}</b><Badge tone="muted">{group.tasks.length} 项</Badge></div>
          {taskTable(group.tasks)}
        </div>) : <EmptyState icon={ListChecks} title="暂无进行中任务" description="新发布的任务会出现在这里。" />}
        {expiredTasks.length > 0 && <div className="week-group-label expired"><button type="button" className="expired-toggle" onClick={() => setShowExpired(current => !current)}>
          {showExpired ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <b>过往过期任务（{expiredTasks.length}）</b>
          <span>{showExpired ? '收起' : '展开查看'}</span>
        </button><i /></div>}
        {showExpired && expiredGroups.map(group => <div className="task-week-group" key={group.weekStart}>
          <div className="task-week-group-head"><b>{shortDate(group.weekStart)} – {shortDate(group.weekEnd)}</b><span>完成 {group.done}/{group.total}</span><Badge tone={group.rate >= 100 ? 'success' : group.rate > 0 ? 'blue' : 'muted'}>{group.rate}%</Badge></div>
          {taskTable(group.tasks)}
        </div>)}
      </section>
      {detailTask && <Modal title={`任务详情 · ${detailTask.subject?.name || '通用'}`} description={detailTask.deadline ? `${date(detailTask.deadline)}${new Date(detailTask.deadline) < nowTs ? ' · 已截止' : ` · ${remainingLabel(detailTask.deadline)}`}` : '未设截止时间'} onClose={() => setDetailId(null)} footer={<><Button variant="ghost" onClick={() => setDetailId(null)}>关闭</Button>{detailTask.kind === 'PERSONAL' && detailTask.ownerId === me.id && <><Button variant="secondary" icon={Pencil} onClick={() => openEditTask(detailTask)}>编辑任务</Button><Button tone="danger" variant="ghost" icon={Trash2} onClick={() => deleteTask(detailTask)}>删除任务</Button></>}</>}>
        <div className="plan-images">{(detailTask.files || []).map((file, index) => <TaskImage key={file.storedName} taskId={detailTask.id} index={index} />)}</div>
        {detailTask.note && <p className="plan-note">{detailTask.note}</p>}
        <div className="task-detail-like"><span>给同伴的任务打气</span>{likeButton(detailTask)}</div>
        {(detailTask.kind !== 'PERSONAL' || detailTask.ownerId === me.id) && progressEditor(detailTask)}
        <div className="task-peers">{peerChips(detailTask)}</div>
      </Modal>}
      {editTask && <Modal title="编辑个人任务" description="修改任务说明、科目、截止日期或图片，保存后同伴看到的内容会同步更新。" onClose={closeEditTask} footer={<><Button variant="ghost" onClick={closeEditTask}>取消</Button><Button type="submit" form="personal-task-edit-form" icon={Save} loading={eSaving}>保存修改</Button></>}>
        <form id="personal-task-edit-form" className="form-grid" onSubmit={saveEditTask}>
          <Field label="科目（可选）"><select value={eSubject} onChange={e => setESubject(e.target.value)}>
            <option value="">通用任务</option>
            {subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></Field>
          <Field label="任务说明" required><textarea rows="2" value={eNote} onChange={e => setENote(e.target.value)} placeholder="例如：每天背 20 个单词，本周完成 140 个。" /></Field>
          <Field label="截止日期" hint="留空表示不设截止时间"><input type="date" value={eDeadline} onChange={e => setEDeadline(e.target.value)} /></Field>
          {!!(editTask.files?.length) && <div>
            <span className="field-label">已有图片（可移除）</span>
            <div className="plan-images">
              {editTask.files.map((file, index) => <div key={file.storedName} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <TaskImage taskId={editTask.id} index={index} />
                <Button type="button" size="sm" variant="ghost" tone="danger" icon={Trash2} onClick={() => removeEditFile(index)}>移除</Button>
              </div>)}
            </div>
          </div>}
          {(editTask.files?.length || 0) < 4 && <label className="plan-file-input"><input id="personal-task-edit-file-input" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e => setEFileCount(Array.from(e.target.files || []).length)} /><span>{eFileCount ? `已选择 ${eFileCount} 张（最多还可加 ${4 - (editTask.files?.length || 0)} 张）` : `追加图片（可选，最多还可加 ${4 - (editTask.files?.length || 0)} 张）`}</span></label>}
        </form>
      </Modal>}
    </>}
  </div>;
}

export function WeeklyPlanPage({ bootstrap, notify }) {
  const [loading, setLoading] = useState(true); const [planData, setPlanData] = useState(null); const [requests, setRequests] = useState([]); const [board, setBoard] = useState(null); const [archive, setArchive] = useState([]);
  const [files, setFiles] = useState([]); const [previews, setPreviews] = useState([]); const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [showUpload, setShowUpload] = useState(false); const [weekChoice, setWeekChoice] = useState('');
  const [detail, setDetail] = useState(null); const [detailPoints, setDetailPoints] = useState(3); const [detailReason, setDetailReason] = useState(''); const [detailSaving, setDetailSaving] = useState(false);
  const me = bootstrap.user;
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [planData, requestList, boardData, archiveData] = await Promise.all([api('/api/weekly-plans'), api('/api/point-requests'), api('/api/points/leaderboard'), api('/api/weekly-plans/archive')]);
      setPlanData(planData); setRequests(requestList); setBoard(boardData); setArchive(archiveData.plans || []);
    } catch (err) { notify(err.message, 'error'); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const urls = files.map(file => URL.createObjectURL(file));
    setPreviews(urls);
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, [files]);
  const weekStart = planData?.weekStart;
  const weekRange = weekStart ? weekRangeLabel(weekStart) : '';
  const weekAnchor = bootstrap.group?.gapPlanStart ? mondayOf(bootstrap.group.gapPlanStart) : null;
  const weekNum = value => weekAnchor ? Math.round((new Date(`${value}T00:00:00Z`) - new Date(`${weekAnchor}T00:00:00Z`)) / 604800000) + 1 : null;
  const weekTitle = value => { const num = weekNum(value); return num != null && num > 0 ? `第 ${num} 周` : weekRangeLabel(value); };
  const myPlan = planData?.plans?.find(item => item.userId === me.id);
  const myRequest = requests.find(item => item.weekStart === weekStart);
  const currentWeekNum = weekStart ? weekNum(weekStart) : null;
  const weekOptions = [];
  if (weekAnchor && weekStart) {
    for (let num = 1; num <= (currentWeekNum || 1) + 10; num++) {
      const start = new Date(`${weekAnchor}T00:00:00Z`);
      start.setUTCDate(start.getUTCDate() + (num - 1) * 7);
      const value = start.toISOString().slice(0, 10);
      weekOptions.push({ num, value, range: weekRangeLabel(value) });
    }
  }
  const deletePlan = async () => {
    if (!myPlan || !window.confirm('确定删除本周计划吗？删除后可以重新上传。')) return;
    setSaving(true);
    try {
      await api(`/api/weekly-plans/${myPlan.id}`, { method: 'DELETE' });
      await load(); notify('本周计划已删除');
    } catch (err) { notify(err.message, 'error'); } finally { setSaving(false); }
  };
  const submitPlan = async event => {
    event.preventDefault();
    if (!files.length) { notify('请选择至少一张计划照片', 'error'); return; }
    setSaving(true);
    try {
      const compressed = await Promise.all(files.map(file => compressImage(file)));
      const before = files.reduce((sum, file) => sum + file.size, 0);
      const after = compressed.reduce((sum, file) => sum + file.size, 0);
      const body = new FormData();
      compressed.forEach(file => body.append('files', file));
      body.append('weekStart', weekChoice || weekStart || '');
      body.append('note', note);
      await api('/api/weekly-plans', { method: 'POST', body });
      setFiles([]); setNote(''); setShowUpload(false); await load();
      notify(after < before ? `本周计划已提交（图片已压缩 ${Math.round((1 - after / before) * 100)}%，加快加载）` : '本周计划已提交，同伴可以看到');
    } catch (err) { notify(err.message, 'error'); } finally { setSaving(false); }
  };
  const submitDetailPoints = async event => {
    event.preventDefault(); setDetailSaving(true);
    try {
      await api('/api/point-requests', { method: 'POST', body: { weekStart: detail.plan.weekStart, points: detailPoints, reason: detailReason } });
      setDetailReason('');
      const requestList = await api('/api/point-requests');
      setRequests(requestList);
      setDetail(current => ({ ...current, request: requestList.find(item => item.weekStart === current.plan.weekStart) }));
      notify('积分申请已提交，等待管理员确认');
    } catch (err) { notify(err.message, 'error'); } finally { setDetailSaving(false); }
  };
  return <div className="page-enter">
    <div className="page-title-row"><div><h1>每周计划与积分</h1><p>上传和爸妈讨论后的计划，同伴互相看见；按周申请 1-5 积分，管理员确认后计入积分榜。</p></div><Badge tone="soft"><CalendarDays size={14} />{weekRange || '本周'}</Badge></div>
    {loading ? <PageLoading /> : <div className="weekly-layout">
      <section className="card">
        <SectionHeader title="我的本周计划" description={myPlan ? '本周计划已提交，重复上传会覆盖本周照片。' : '还没有本周计划，上传和爸妈讨论后的计划照片。'} action={<ImagePlus size={21} className="accent-icon" />} />
        {myPlan && !showUpload ? <>
          <div className="plan-images">{myPlan.files.map((file, index) => <PlanImage key={file.storedName} planId={myPlan.id} index={index} />)}</div>
          {myPlan.note && <p className="plan-note">{myPlan.note}</p>}
          <div className="plan-self-foot">
            {myRequest ? <div className="request-inline"><StatusBadge status={myRequest.status} /><strong>{myRequest.points} 分</strong>{myRequest.reviewReason && <span>管理员说明：{myRequest.reviewReason}</span>}</div> : <Button size="sm" variant="soft" onClick={() => { setDetailPoints(3); setDetailReason(''); setDetail({ plan: myPlan, request: null }); }}>申请本周积分</Button>}
            <Button size="sm" variant="ghost" icon={UploadCloud} onClick={() => setShowUpload(true)}>重新上传</Button>
            <Button size="sm" variant="ghost" icon={Trash2} onClick={deletePlan}>删除本周计划</Button>
          </div>
        </> : <form className="form-grid" onSubmit={submitPlan}>
          <Field label="计划周次" hint="默认当前周，可选择未来周提前上传">
            <select value={weekChoice || weekStart || ''} onChange={e => setWeekChoice(e.target.value)}>
              {weekOptions.map(option => <option key={option.value} value={option.value}>第 {option.num} 周（{option.range}）</option>)}
            </select>
          </Field>
          <label className="plan-file-input"><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e => setFiles(Array.from(e.target.files || []).slice(0, 3))} /><span>{files.length ? `已选择 ${files.length} 张（最多 3 张，上传时自动压缩）` : '选择计划照片（1-3 张，自动压缩）'}</span></label>
          {previews.length > 0 && <div className="plan-images">{previews.map((url, index) => <img key={url} className="plan-image" src={url} alt={`预览 ${index + 1}`} />)}</div>}
          <Field label="计划说明" hint="选填"><textarea rows="2" value={note} onChange={e => setNote(e.target.value)} placeholder="例如：数学每天 30 分钟专项；英语单词打卡。" /></Field>
          <div className="plan-upload-actions"><Button type="submit" loading={saving} icon={UploadCloud}>提交本周计划</Button>{myPlan && <Button type="button" variant="ghost" onClick={() => setShowUpload(false)}>取消</Button>}</div>
        </form>}
      </section>
      <section className="card span-2">
        <SectionHeader title="计划记录 · 我和同伴" description="我和同伴每周的计划归档；点击任意一行查看当周详情。" action={<History size={21} className="accent-icon" />} />
        {archive.length ? <div className="plan-record-list">{archive.map(plan => {
          const request = plan.userId === me.id ? requests.find(item => item.weekStart === plan.weekStart) : null;
          return <div className="plan-record-row" key={plan.id} onClick={() => { setDetailPoints(3); setDetailReason(''); setDetail({ plan, request }); }}>
            <div className="plan-record-user"><Avatar user={plan.user} size="sm" /><div><b>{plan.user.displayName}{plan.userId === me.id ? '（我）' : ''}</b><span>{weekTitle(plan.weekStart)} · {weekRangeLabel(plan.weekStart)}</span></div></div>
            <div className="plan-record-thumbs">{plan.files.slice(0, 3).map((file, index) => <PlanImage key={file.storedName} planId={plan.id} index={index} />)}</div>
            <div className="plan-record-meta"><span>提交 {date(plan.updatedAt, true)}</span><span>{plan.files.length} 张照片</span></div>
            <div className="plan-record-points">{plan.userId === me.id ? (request ? <><StatusBadge status={request.status} /><strong className="points-value">{request.points} 分</strong></> : <Button size="sm" variant="soft" onClick={event => { event.stopPropagation(); setDetailPoints(3); setDetailReason(''); setDetail({ plan, request: null }); }}>申请积分</Button>) : <Badge tone="soft">同伴计划</Badge>}</div>
          </div>;
        })}</div> : <EmptyState icon={CalendarDays} title="还没有计划记录" description="上传第一周的计划后，这里会按周列出我和同伴的记录。" />}
      </section>
      <section className="card span-2">
        <SectionHeader title="积分榜" description="本周榜看这一周的确认积分，累计榜看学期总和。" action={<Trophy size={21} className="accent-icon" />} />
        <div className="leaderboard-grid">
          <PointsBoard title={`本周积分 · ${weekRange}`} rows={board?.rows || []} meId={me.id} metric="weekly" />
          <PointsBoard title="累计积分" rows={board?.rows || []} meId={me.id} metric="total" />
        </div>
      </section>
    </div>}
    {detail && <Modal title={`${detail.plan.userId === me.id ? '' : `${detail.plan.user.displayName} · `}${weekTitle(detail.plan.weekStart)} · 计划详情`} description={weekRangeLabel(detail.plan.weekStart)} onClose={() => setDetail(null)} footer={<Button variant="ghost" onClick={() => setDetail(null)}>关闭</Button>}>
      <div className="plan-images">{detail.plan.files.map((file, index) => <PlanImage key={file.storedName} planId={detail.plan.id} index={index} />)}</div>
      {detail.plan.note && <p className="plan-note">{detail.plan.note}</p>}
      <div className="plan-detail-meta"><span>最近提交：{date(detail.plan.updatedAt, true)}</span><span>{detail.plan.files.length} 张照片</span></div>
      {detail.plan.userId === me.id && <>
      <div className="form-section-title">当周积分</div>
      {detail.request ? <div className="request-status"><div className="request-status-head"><StatusBadge status={detail.request.status} /><strong>{detail.request.points} 分</strong></div><p className="plan-note">{detail.request.reason}</p>{detail.request.reviewReason && <p className="plan-note review">管理员说明：{detail.request.reviewReason}</p>}</div> : <form className="form-grid" onSubmit={submitDetailPoints}>
        <div className="point-options">{[1, 2, 3, 4, 5].map(value => <button type="button" key={value} className={detailPoints === value ? 'active' : ''} onClick={() => setDetailPoints(value)}>{value} 分</button>)}</div>
        <Field label="这周完成情况" required><textarea rows="3" value={detailReason} onChange={e => setDetailReason(e.target.value)} required placeholder="说明这周计划完成情况和进步点，供管理员确认。" /></Field>
        <Button type="submit" loading={detailSaving}>提交积分申请</Button>
      </form>}
      </>}
    </Modal>}
  </div>;
}
