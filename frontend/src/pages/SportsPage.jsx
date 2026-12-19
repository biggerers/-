import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, ArrowLeft, Award, CalendarDays, ChevronDown, ChevronRight, FolderPlus, Info, Medal, Pencil, Plus, RefreshCw, Save, Target, Trash2, Trophy, Users } from 'lucide-react';
import { api } from '../api.js';
import { cn, date, formatSportValue, isTimeUnit, parseSportValue } from '../utils.js';
import { Avatar, Badge, Button, Drawer, EmptyState, ErrorState, Field, IconButton, Modal, PageLoading, SectionHeader } from '../components/UI.jsx';

const valueLabel = (value, unit) => formatSportValue(value, unit);
const NEW_PROJECT_OPTION = '__new_project__';
const inputValue = (value, unit) => isTimeUnit(unit) ? formatSportValue(value, unit) : String(value);
const changeBadge = (change, higherIsBetter, unit) => {
  if (change == null) return <Badge tone="muted">暂无变化</Badge>;
  const amount = isTimeUnit(unit) ? formatSportValue(Math.abs(change), '秒') : Math.abs(change);
  if (change > 0) return <Badge tone="success">{higherIsBetter ? '进步' : '用时减少'} {amount}</Badge>;
  if (change < 0) return <Badge tone="danger">{higherIsBetter ? '退步' : '用时增加'} {amount}</Badge>;
  return <Badge tone="soft">保持稳定</Badge>;
};

function TrendChart({ records, unit, higherIsBetter }) {
  const points = useMemo(() => records.filter(item => Number.isFinite(item.value)).slice(-10), [records]);
  if (points.length < 2) return <EmptyState icon={Activity} title="至少记录两次才能看到变化" description="每次训练或比赛成绩都会自动加入曲线。" />;
  const values = points.map(item => item.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = points.map((item, index) => ({
    item,
    x: 28 + index * (544 / (points.length - 1)),
    y: 142 - ((item.value - min) / span) * 112
  }));
  const path = coords.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  return <div className="sport-trend">
    <svg viewBox="0 0 600 180" role="img" aria-label="个人成绩变化曲线">
      {[0, 1, 2].map(index => <line key={index} x1="28" x2="572" y1={30 + index * 56} y2={30 + index * 56} className="sport-grid-line" />)}
      <path d={path} className="sport-trend-line" />
      {coords.map(point => <g key={point.item.id}>
        <circle cx={point.x} cy={point.y} r="5" className="sport-trend-dot" />
        <text x={point.x} y={point.y - 13} textAnchor="middle" className="sport-trend-value">{formatSportValue(point.item.value, unit)}</text>
        <text x={point.x} y="168" textAnchor="middle" className="sport-trend-date">{point.item.occurredAt.slice(5)}</text>
      </g>)}
    </svg>
    <p className="sport-trend-note"><Info size={13} />{isTimeUnit(unit) ? '用时越少越好' : higherIsBetter ? '数值越高越好' : '数值越低越好'} · {isTimeUnit(unit) ? '按分秒展示' : `单位 ${unit || '未设置'}`} · 最近 {points.length} 次记录</p>
  </div>;
}

export function SportsPage({ bootstrap, notify }) {
  const [projectId, setProjectId] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [recordForm, setRecordForm] = useState({ projectId: '', value: '', occurredAt: new Date().toISOString().slice(0, 10), note: '' });
  const [projectForm, setProjectForm] = useState({ name: '', unit: '', higherIsBetter: true });
  const [showProject, setShowProject] = useState(false);
  const [showRecord, setShowRecord] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [resumeRecord, setResumeRecord] = useState(false);
  const [showAllRecords, setShowAllRecords] = useState(false);
  const [expandedActivity, setExpandedActivity] = useState({});
  const [refreshPerson, setRefreshPerson] = useState(null);
  const [refreshRecords, setRefreshRecords] = useState([]);
  const [refreshLoading, setRefreshLoading] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [selectedRefreshRecord, setSelectedRefreshRecord] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
      setData(await api(`/api/sports/overview${query}`));
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [projectId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (data?.projects?.length) {
      const defaultProjectId = data.analysis?.project?.id || data.projects[0].id;
      if (!projectId) setProjectId(defaultProjectId);
      if (!recordForm.projectId) setRecordForm(current => ({ ...current, projectId: defaultProjectId }));
    }
  }, [data?.projects, data?.analysis?.project?.id, projectId, recordForm.projectId]);

  const loadRefreshRecords = useCallback(async person => {
    if (!person) return;
    setRefreshLoading(true); setRefreshError('');
    try {
      const month = data?.monthly?.month;
      const query = month ? `?month=${encodeURIComponent(month)}` : '';
      const result = await api(`/api/sports/monthly-refreshes/${person.userId}${query}`);
      setRefreshRecords(result.records || []);
    } catch (err) { setRefreshError(err.message); }
    finally { setRefreshLoading(false); }
  }, [data?.monthly?.month]);
  const openRefreshDrawer = person => {
    setRefreshPerson(person);
    setSelectedRefreshRecord(null);
    setRefreshRecords([]);
    loadRefreshRecords(person);
  };
  const closeRefreshDrawer = useCallback(() => {
    setRefreshPerson(null);
    setSelectedRefreshRecord(null);
    setRefreshRecords([]);
    setRefreshError('');
  }, []);

  const openRecord = () => {
    setEditingRecord(null);
    setRecordForm(current => ({ ...current, projectId: projectId || data?.projects?.[0]?.id || '', value: '', note: '' }));
    setShowRecord(true);
  };
  const closeRecord = () => { setShowRecord(false); setEditingRecord(null); };
  const openEditRecord = record => {
    if (!record || record.source === 'COMPETITION' || (record.userId && record.userId !== bootstrap.user.id)) return;
    setEditingRecord(record);
    setRecordForm({
      projectId: record.projectId,
      value: inputValue(record.value, record.unit),
      occurredAt: record.occurredAt,
      note: record.note || ''
    });
    setShowRecord(true);
  };
  const openProjectFromRecord = () => {
    setResumeRecord(true);
    setShowRecord(false);
    setShowProject(true);
  };
  const closeProject = () => {
    setShowProject(false);
    if (resumeRecord) { setResumeRecord(false); setShowRecord(true); }
  };
  const toggleActivity = userId => setExpandedActivity(current => ({ ...current, [userId]: !current[userId] }));

  const submitRecord = async event => {
    event.preventDefault();
    if (!recordForm.projectId || !recordForm.value) { notify('请选择项目并填写成绩', 'error'); return; }
    const selected = (data?.projects || []).find(item => item.id === recordForm.projectId);
    const value = parseSportValue(recordForm.value, selected?.unit);
    if (!Number.isFinite(value) || value <= 0) {
      notify(isTimeUnit(selected?.unit) ? '请按“3分25秒”或“3:25”填写成绩' : '请填写有效成绩', 'error');
      return;
    }
    setSaving(true);
    try {
      if (editingRecord) {
        await api(`/api/sports/records/${editingRecord.id}`, { method: 'PUT', body: { ...recordForm, value } });
        closeRecord();
        setRecordForm(current => ({ ...current, value: '', note: '' }));
        notify('体育成绩已更新，排名、刷新与趋势已同步。');
      } else {
        await api('/api/sports/records', { method: 'POST', body: { ...recordForm, value } });
        closeRecord();
        setRecordForm(current => ({ ...current, value: '', note: '' }));
        notify('体育成绩已记录，曲线会自动更新。');
      }
      await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const createProject = async event => {
    event.preventDefault();
    if (!projectForm.name.trim()) { notify('请填写项目名称', 'error'); return; }
    setSaving(true);
    try {
      const project = await api('/api/sports/projects', { method: 'POST', body: projectForm });
      setShowProject(false); setProjectForm({ name: '', unit: '', higherIsBetter: true });
      setProjectId(project.id);
      setRecordForm(current => ({ ...current, projectId: project.id }));
      notify('个人体育项目已创建。');
      await load();
      if (resumeRecord) { setResumeRecord(false); setShowRecord(true); }
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  if (loading && !data) return <PageLoading label="正在加载体育数据…" />;
  if (error && !data) return <ErrorState message={error} retry={load} />;
  const analysis = data?.analysis;
  const project = analysis?.project || data?.projects?.find(item => item.id === projectId) || null;
  const bestHighlight = data?.bestStrongholds?.[0] || null;
  const medalCounts = data?.competitionMedals?.counts || {};
  const medalItems = data?.competitionMedals?.items || [];
  const monthly = data?.monthly || {};
  const monthlyLeaderboard = (monthly.leaderboard || []).filter(item => item.refreshCount > 0);
  const myMonthlyRank = monthlyLeaderboard.find(item => item.isSelf)?.rank ?? null;
  const monthlyActivity = (monthly.activity || [])
    .filter(item => item.recordCount > 0)
    .sort((a, b) => b.recordCount - a.recordCount || b.refreshCount - a.refreshCount);
  const history = data?.records || [];
  const visibleHistory = showAllRecords ? history : history.slice(0, 3);
  const differenceLabel = (mine, other, unit) => Number.isFinite(Number(mine)) && Number.isFinite(Number(other))
    ? valueLabel(Math.abs(Number(mine) - Number(other)), unit)
    : null;
  const medalRows = [['second', '第二名', '银'], ['first', '第一名', '金'], ['third', '第三名', '铜']];
  const recordProject = (data?.projects || []).find(item => item.id === recordForm.projectId) || project;

  return <div className="page-enter sports-page student-sports">
    <div className="page-title-row with-title-icons">
      <div><h1>体育成长</h1><p>把每一次突破变成看得见的进步，也看见伙伴的追赶。</p></div>
      <div className="title-icon-actions">
        {!!data?.projects?.length && <IconButton className="title-icon-button" icon={Plus} label="添加成绩" onClick={openRecord} />}
        <IconButton className="title-icon-button" icon={FolderPlus} label="个人项目" onClick={() => setShowProject(true)} />
      </div>
    </div>

    {!data?.projects?.length ? <div className="card"><EmptyState icon={Trophy} title="还没有体育项目" description="点击右上角图标创建个人项目，或等待管理员发布公共项目。" /></div> : <>
      <SectionHeader title="分析总览" description="用排名、奖牌和刷新次数看清你与伙伴的竞争位置。" />
      <div className="sport-analysis-grid">
        <article className="card sport-focus-card sport-focus-lead">
          <div className="sport-focus-top"><span className="sport-focus-icon"><Trophy size={19} /></span><Badge tone="success">个人最好 · 第 1</Badge></div>
          <span className="sport-focus-label">领跑项目</span>
          <h3>{bestHighlight?.name || '暂无领跑项目'}</h3>
          {bestHighlight ? <>
            <strong className="sport-focus-value">{valueLabel(bestHighlight.value, bestHighlight.unit)}</strong>
            <p>{bestHighlight.runnerUp ? `领先 ${bestHighlight.runnerUp.userName} ${differenceLabel(bestHighlight.value, bestHighlight.runnerUp.value, bestHighlight.unit) || ''}` : '你的个人最好成绩暂列第一'}</p>
          </> : <p className="sport-focus-empty">还没有项目的最好成绩排到第一，继续刷新纪录。</p>}
        </article>

        <article className="card sport-medal-card">
          <div className="card-topline"><div><span className="eyebrow">MEDALS</span><h3>比赛奖牌</h3></div><Medal size={18} /></div>
          <div className="sport-medal-grid">
            {medalRows.map(([key, label, tone]) => <div key={key} className={`sport-medal-chip sport-medal-${key}`}>
              <span className="sport-medal-badge"><i className="sport-medal-ribbon" /><span className="sport-medal-disc">{tone}</span></span>
              <b>{medalCounts[key] || 0}</b><small>{label}</small>
            </div>)}
          </div>
          <div className="sport-medal-list">
            {medalItems.length ? medalItems.slice(0, 2).map(item => <div key={item.competitionId} className="sport-medal-row">
              <span className={`sport-rank sport-rank-${item.rank}`}>{item.rank}</span>
              <div><b>{item.name}</b><small>{date(item.occurredAt)} · {item.projectName}</small></div>
              <strong>{valueLabel(item.value, item.unit)}</strong>
            </div>) : <small className="sport-subtle">参加比赛并进入前三名后，这里会留下奖牌。</small>}
          </div>
        </article>

        <article className="card sport-refresh-card">
          <div className="card-topline"><div><span className="eyebrow">MONTHLY BEST</span><h3>{monthly.month ? `${Number(monthly.month.slice(5))}月` : '本月'}刷新纪录</h3></div></div>
          <div className="sport-refresh-summary">
            <strong>{monthly.mine?.refreshCount || 0}</strong>
            <div><span>次刷新个人最好成绩</span><small>{myMonthlyRank ? `伙伴榜第 ${myMonthlyRank} 名` : '暂未上榜'}</small></div>
          </div>
          <div className="sport-refresh-list">
            {monthlyLeaderboard.length ? monthlyLeaderboard.slice(0, 5).map(item => <button type="button" key={item.userId} className={cn('sport-refresh-row', item.isSelf && 'self')} onClick={() => openRefreshDrawer(item)} aria-label={`查看${item.displayName}的本月刷新记录`}>
              <span className={`sport-rank ${item.rank <= 3 ? `sport-rank-${item.rank}` : ''}`}>{item.rank}</span>
              <Avatar user={{ displayName: item.displayName, avatarColor: item.avatarColor }} size="sm" />
              <b>{item.displayName}{item.isSelf ? '（我）' : ''}</b>
              <strong>{item.refreshCount} 次</strong>
              <ChevronRight size={15} />
            </button>) : <small className="sport-subtle">暂无伙伴刷新记录。</small>}
          </div>
        </article>
      </div>

      <SectionHeader title="本月活跃" description="按伙伴分组，默认折叠；点击展开本月全部新记录。" />
      <section className="card sport-activity-card">
        {monthlyActivity.length ? monthlyActivity.map(item => {
          const expanded = Boolean(expandedActivity[item.userId]);
          return <article key={item.userId} className={cn('sport-activity-person', item.isSelf && 'self')}>
            <button className="sport-activity-head" onClick={() => toggleActivity(item.userId)} aria-expanded={expanded}>
              <Avatar user={{ displayName: item.displayName, avatarColor: item.avatarColor }} size="sm" />
              <div className="sport-activity-name"><b>{item.displayName}{item.isSelf ? '（我）' : ''}</b><small>{item.projectCount} 个项目 · {item.recordCount} 条新记录</small></div>
              <span className="sport-activity-refresh"><b>{item.refreshCount}</b><small>刷新纪录</small></span>
              <ChevronDown size={18} className={cn('sport-activity-chevron', expanded && 'open')} />
            </button>
            {expanded && <div className="sport-activity-detail">
              {item.records.length ? item.records.map(record => <div key={record.id} className="sport-activity-record">
                <time>{date(record.occurredAt)}</time>
                <b>{record.projectName}</b>
                <strong>{valueLabel(record.value, record.unit)}</strong>
                <Badge tone={record.source === 'COMPETITION' ? 'blue' : 'soft'}>{record.source === 'COMPETITION' ? record.competitionName || '比赛' : '个人记录'}</Badge>
              </div>) : <small className="sport-subtle">本月暂无新记录。</small>}
            </div>}
          </article>;
        }) : <EmptyState icon={Users} title="本月还没有新记录" description="你和伙伴记录成绩后，会自动按人分组汇总在这里。" />}
      </section>

      <SectionHeader title="项目趋势" description={`${project?.name || '暂无项目'} · 最近 10 次个人成绩变化`} action={(data?.projects?.length || 0) > 1 ? <select aria-label="选择趋势项目" value={project?.id || ''} onChange={event => setProjectId(event.target.value)} style={{ minWidth: 150, height: 36, borderRadius: 9, border: '1px solid #dce6ea', background: '#fff', color: '#3c5465', padding: '0 10px', fontSize: 12 }}>{(data?.projects || []).map(item => <option key={item.id} value={item.id}>{item.name}{item.isPersonal ? '（个人）' : ''}</option>)}</select> : null} />
      <section className="card sport-trend-panel">
        <div className="sport-trend-metrics">
          <div><span>最近成绩</span><strong>{valueLabel(analysis?.last, project?.unit)}</strong></div>
          <div><span>个人最佳</span><strong>{valueLabel(analysis?.best, project?.unit)}</strong></div>
          <div><span>较首次变化</span>{changeBadge(analysis?.change, project?.higherIsBetter, project?.unit)}</div>
        </div>
        <TrendChart records={analysis?.records || []} unit={project?.unit} higherIsBetter={project?.higherIsBetter} />
      </section>

      <section className="card table-card sport-history">
        <SectionHeader title="成绩明细" description="默认显示最近 3 条，可展开全部历史记录。" />
        {history.length ? <>
          <div className="table-scroll"><table className="task-table">
            <thead><tr><th>日期</th><th>项目</th><th>成绩</th><th>来源</th><th>备注</th><th>操作</th></tr></thead>
            <tbody>{visibleHistory.map(item => <tr key={item.id}>
              <td>{date(item.occurredAt)}</td>
              <td><b>{item.projectName}</b></td>
              <td><strong>{valueLabel(item.value, item.unit)}</strong></td>
              <td><Badge tone={item.source === 'COMPETITION' ? 'blue' : 'soft'}>{item.source === 'COMPETITION' ? item.competitionName || '比赛' : '个人记录'}</Badge></td>
              <td>{item.note || '—'}</td>
              <td>{item.source !== 'COMPETITION' && item.userId === bootstrap.user.id ? <Button size="sm" variant="ghost" icon={Pencil} onClick={() => openEditRecord(item)}>编辑</Button> : '—'}</td>
            </tr>)}</tbody>
          </table></div>
          {history.length > 3 && <div className="sport-history-more"><Button variant="ghost" size="sm" icon={showAllRecords ? ChevronDown : ChevronRight} onClick={() => setShowAllRecords(current => !current)}>{showAllRecords ? '收起' : `查看全部 ${history.length} 条`}</Button></div>}
        </> : <EmptyState icon={Target} title="还没有成绩记录" description="点击右上角“+”写下第一条体育成绩。" />}
      </section>
    </>}

    {showRecord && <Modal title={editingRecord ? '编辑成绩记录' : '添加新记录'} description={editingRecord ? '修改项目、成绩、日期或备注，保存后排名、月度刷新与趋势会同步重算。' : '选择项目和日期，保存后排名、月度活跃与趋势会同步更新。'} onClose={closeRecord} footer={<><Button variant="ghost" onClick={closeRecord}>取消</Button><Button type="submit" form="sport-record-form" icon={Save} loading={saving}>{editingRecord ? '保存修改' : '保存记录'}</Button></>}>
      <form id="sport-record-form" className="form-grid" onSubmit={submitRecord}>
        <Field label="体育项目" required>
          <select value={recordForm.projectId} onChange={event => {
            const id = event.target.value;
            if (id === NEW_PROJECT_OPTION) { openProjectFromRecord(); return; }
            setRecordForm(current => ({ ...current, projectId: id, value: '' }));
            setProjectId(id);
          }}>
            {data.projects.map(item => <option key={item.id} value={item.id}>{item.name}{item.isPersonal ? '（个人）' : ''}</option>)}
            <option value={NEW_PROJECT_OPTION}>＋ 新建项目</option>
          </select>
        </Field>
        <Field label={isTimeUnit(recordProject?.unit) ? '成绩（分秒）' : `成绩（${recordProject?.unit || '单位'}）`} required>
          <input
            type={isTimeUnit(recordProject?.unit) ? 'text' : 'number'}
            min={isTimeUnit(recordProject?.unit) ? undefined : '0.1'}
            step={isTimeUnit(recordProject?.unit) ? undefined : '0.1'}
            value={recordForm.value}
            onChange={event => setRecordForm(current => ({ ...current, value: event.target.value }))}
            placeholder={isTimeUnit(recordProject?.unit) ? '例如 3分25秒 或 3:25' : '例如 12.5'}
          />
        </Field>
        <Field label="记录日期" required>
          <input type="date" value={recordForm.occurredAt} onChange={event => setRecordForm(current => ({ ...current, occurredAt: event.target.value }))} />
        </Field>
        <Field label="备注">
          <input value={recordForm.note} onChange={event => setRecordForm(current => ({ ...current, note: event.target.value }))} placeholder="训练状态、天气等" maxLength={200} />
        </Field>
      </form>
    </Modal>}
    {showProject && <Modal title="创建个人体育项目" description="个人项目只有你自己可见，也可用于记录成绩。" onClose={closeProject} footer={<><Button variant="ghost" onClick={closeProject}>取消</Button><Button icon={Save} loading={saving} onClick={createProject}>创建</Button></>}>
      <form className="form-grid" onSubmit={createProject}>
        <Field label="项目名称" required><input value={projectForm.name} onChange={event => setProjectForm(current => ({ ...current, name: event.target.value }))} placeholder="例如 平板支撑" maxLength={40} /></Field>
        <Field label="单位"><input value={projectForm.unit} onChange={event => setProjectForm(current => ({ ...current, unit: event.target.value }))} placeholder="秒 / 次 / 厘米" maxLength={12} /></Field>
        <Field label="成绩方向"><select value={projectForm.higherIsBetter ? 'high' : 'low'} onChange={event => setProjectForm(current => ({ ...current, higherIsBetter: event.target.value === 'high' }))}><option value="high">数值越高越好</option><option value="low">数值越低越好</option></select></Field>
      </form>
    </Modal>}
    {refreshPerson && <Drawer
      title={`${refreshPerson.displayName} · 本月刷新纪录`}
      description={`${monthly.month ? `${Number(monthly.month.slice(5))}月` : '本月'} · 伙伴榜第 ${refreshPerson.rank} 名 · 点击记录查看详细信息`}
      width="620px"
      onClose={closeRefreshDrawer}
      footer={<Button variant="secondary" onClick={closeRefreshDrawer}>关闭抽屉</Button>}
    >
      {refreshLoading ? <PageLoading label="正在加载刷新记录…" />
        : refreshError ? <ErrorState message={refreshError} retry={() => loadRefreshRecords(refreshPerson)} />
        : selectedRefreshRecord ? <div className="sport-refresh-detail">
          <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => setSelectedRefreshRecord(null)}>返回刷新记录</Button>
          <div className="sport-refresh-detail-head">
            <div><span>刷新成绩</span><b>{selectedRefreshRecord.projectName}</b></div>
            <strong>{valueLabel(selectedRefreshRecord.value, selectedRefreshRecord.unit)}</strong>
          </div>
          <dl className="sport-refresh-detail-grid">
            <div><dt>刷新前最好</dt><dd>{selectedRefreshRecord.previousBest == null ? '首次记录' : valueLabel(selectedRefreshRecord.previousBest, selectedRefreshRecord.unit)}</dd></div>
            <div><dt>提升幅度</dt><dd>{selectedRefreshRecord.improvement == null ? '—' : valueLabel(selectedRefreshRecord.improvement, selectedRefreshRecord.unit)}</dd></div>
            <div><dt>记录日期</dt><dd>{date(selectedRefreshRecord.occurredAt)}</dd></div>
            <div><dt>成绩来源</dt><dd>{selectedRefreshRecord.source === 'COMPETITION' ? selectedRefreshRecord.competitionName || '比赛' : '个人记录'}</dd></div>
            <div><dt>录入时间</dt><dd>{date(selectedRefreshRecord.createdAt, true)}</dd></div>
            <div><dt>录入人</dt><dd>{selectedRefreshRecord.createdByName || '—'}</dd></div>
            <div className="sport-refresh-detail-note"><dt>备注</dt><dd>{selectedRefreshRecord.note || '—'}</dd></div>
          </dl>
        </div>
        : <>
          <div className="sport-refresh-drawer-summary">
            <div><span>刷新次数</span><strong>{refreshRecords.length}</strong></div>
            <div><span>涉及项目</span><strong>{new Set(refreshRecords.map(item => item.projectId)).size}</strong></div>
            <div><span>本月排名</span><strong>第 {refreshPerson.rank} 名</strong></div>
          </div>
          {refreshRecords.length ? <div className="sport-refresh-drawer-list">
            {refreshRecords.map(record => <button type="button" key={record.id} className="sport-refresh-drawer-row" onClick={() => setSelectedRefreshRecord(record)} aria-label={`查看${record.projectName}${date(record.occurredAt)}的刷新记录详情`}>
              <div className="sport-refresh-drawer-main">
                <b>{record.projectName}</b>
                <small>{date(record.occurredAt)} · {record.source === 'COMPETITION' ? record.competitionName || '比赛' : '个人记录'}</small>
              </div>
              <div className="sport-refresh-drawer-value">
                <strong>{valueLabel(record.value, record.unit)}</strong>
                <Badge tone={record.previousBest == null ? 'blue' : 'success'}>{record.previousBest == null ? '首次记录' : `${isTimeUnit(record.unit) ? '用时减少' : '提升'} ${valueLabel(record.improvement, record.unit)}`}</Badge>
              </div>
              <ChevronRight size={16} />
            </button>)}
          </div> : <EmptyState icon={Activity} title="本月还没有刷新纪录" description="该成员本月还没有刷新个人最好成绩。" />}
        </>}
    </Drawer>}
  </div>;
}

export function AdminSportsPage({ bootstrap, notify }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [projectForm, setProjectForm] = useState({ name: '', unit: '', higherIsBetter: true });
  const [competitionForm, setCompetitionForm] = useState({ name: '', projectId: '', occurredAt: new Date().toISOString().slice(0, 10), note: '' });
  const [editing, setEditing] = useState(null);
  const [editingProject, setEditingProject] = useState(null);
  const [editDraft, setEditDraft] = useState({ name: '', unit: '', higherIsBetter: true });
  const [resultDraft, setResultDraft] = useState({});

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const result = await api('/api/sports/overview');
      setData(result);
      if (!competitionForm.projectId && result.projects?.length) setCompetitionForm(current => ({ ...current, projectId: result.projects[0].id }));
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [competitionForm.projectId]);
  useEffect(() => { load(); }, [load]);

  const createProject = async event => {
    event.preventDefault();
    if (!projectForm.name.trim()) { notify('请填写项目名称', 'error'); return; }
    setSaving(true);
    try {
      await api('/api/sports/projects', { method: 'POST', body: projectForm });
      setProjectForm({ name: '', unit: '', higherIsBetter: true });
      notify('体育项目已发布。'); await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const openEdit = project => {
    setEditingProject(project);
    setEditDraft({ name: project.name, unit: project.unit || '', higherIsBetter: project.higherIsBetter !== false });
  };
  const saveEdit = async () => {
    if (!editingProject || !editDraft.name.trim()) { notify('请填写项目名称', 'error'); return; }
    setSaving(true);
    try {
      await api(`/api/sports/projects/${editingProject.id}`, { method: 'PUT', body: editDraft });
      setEditingProject(null);
      notify('体育项目已更新。'); await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const deleteProject = async project => {
    if (!window.confirm(`删除「${project.name}」会一并删除该项目下的成绩记录和比赛，确定继续？`)) return;
    setSaving(true);
    try {
      const result = await api(`/api/sports/projects/${project.id}`, { method: 'DELETE' });
      if (competitionForm.projectId === project.id) setCompetitionForm(current => ({ ...current, projectId: '' }));
      notify(`已删除项目，同时清理 ${result.records} 条成绩、${result.competitions} 场比赛。`);
      await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const createCompetition = async event => {
    event.preventDefault();
    if (!competitionForm.name.trim() || !competitionForm.projectId) { notify('请填写比赛名称并选择项目', 'error'); return; }
    setSaving(true);
    try {
      await api('/api/sports/competitions', { method: 'POST', body: competitionForm });
      setCompetitionForm(current => ({ ...current, name: '', note: '' }));
      notify('比赛活动已发起，可继续录入成绩。'); await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const openResults = competition => {
    setEditing(competition);
    setResultDraft(Object.fromEntries((competition.results || []).map(item => [item.userId, inputValue(item.value, competition.unit)])));
  };
  const saveResults = async () => {
    if (!editing) return;
    const results = [];
    for (const student of data?.students || []) {
      const raw = resultDraft[student.id];
      if (raw === '' || raw == null) continue;
      const value = parseSportValue(raw, editing.unit);
      if (!Number.isFinite(value) || value <= 0) {
        notify(`${student.displayName} 的成绩格式无效${isTimeUnit(editing.unit) ? '，请按“3分25秒”或“3:25”填写' : ''}`, 'error');
        return;
      }
      results.push({ userId: student.id, value });
    }
    if (!results.length) { notify('请至少录入一条成绩', 'error'); return; }
    setSaving(true);
    try {
      await api(`/api/sports/competitions/${editing.id}/results`, { method: 'POST', body: { results } });
      setEditing(null); notify('比赛成绩已保存，排名与趋势同步更新。'); await load();
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
  };

  if (loading && !data) return <PageLoading label="正在加载体育管理数据…" />;
  if (error && !data) return <ErrorState message={error} retry={load} />;

  return <div className="page-enter sports-page">
    <div className="page-title-row"><div><h1>体育管理</h1><p>发布项目、发起比赛、录入成绩，学生端会自动生成排名与趋势。</p></div><Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>刷新</Button></div>

    <div className="sport-admin-grid">
      <section className="card">
        <div className="card-topline"><div><span className="eyebrow">PROJECT</span><h3>发布体育项目</h3></div><Trophy size={18} /></div>
        <form className="form-grid" onSubmit={createProject}>
          <Field label="项目名称" required><input value={projectForm.name} onChange={event => setProjectForm(current => ({ ...current, name: event.target.value }))} placeholder="例如 引体向上" maxLength={40} /></Field>
          <Field label="单位"><input value={projectForm.unit} onChange={event => setProjectForm(current => ({ ...current, unit: event.target.value }))} placeholder="次 / 秒 / 米" maxLength={12} /></Field>
          <Field label="成绩方向"><select value={projectForm.higherIsBetter ? 'high' : 'low'} onChange={event => setProjectForm(current => ({ ...current, higherIsBetter: event.target.value === 'high' }))}><option value="high">越高越好</option><option value="low">越低越好</option></select></Field>
          <div className="form-actions"><Button type="submit" icon={Plus} loading={saving}>发布项目</Button></div>
        </form>
      </section>

      <section className="card">
        <div className="card-topline"><div><span className="eyebrow">COMPETITION</span><h3>发起比赛活动</h3></div><CalendarDays size={18} /></div>
        <form className="form-grid" onSubmit={createCompetition}>
          <Field label="比赛名称" required><input value={competitionForm.name} onChange={event => setCompetitionForm(current => ({ ...current, name: event.target.value }))} placeholder="例如 十二月跳绳挑战" maxLength={60} /></Field>
          <Field label="比赛项目" required><select value={competitionForm.projectId} onChange={event => setCompetitionForm(current => ({ ...current, projectId: event.target.value }))}>{data.projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
          <Field label="比赛日期" required><input type="date" value={competitionForm.occurredAt} onChange={event => setCompetitionForm(current => ({ ...current, occurredAt: event.target.value }))} /></Field>
          <Field label="说明"><input value={competitionForm.note} onChange={event => setCompetitionForm(current => ({ ...current, note: event.target.value }))} placeholder="比赛规则、口径说明" maxLength={300} /></Field>
          <div className="form-actions"><Button type="submit" icon={Plus} loading={saving}>发起比赛</Button></div>
        </form>
      </section>
    </div>

    <section className="card table-card">
      <SectionHeader title="体育项目" description="公共项目全体学生可见，个人项目仅创建者可见。" />
      {data.projects?.length ? <div className="table-scroll"><table className="task-table">
        <thead><tr><th>项目名称</th><th>范围</th><th>单位</th><th>成绩方向</th><th>记录数</th><th>操作</th></tr></thead>
        <tbody>{(data.projects || []).map(item => <tr key={item.id}>
          <td><b>{item.name}</b></td>
          <td><Badge tone={item.isPersonal ? 'blue' : 'soft'}>{item.isPersonal ? `${item.ownerName}的个人项目` : '公共项目'}</Badge></td>
          <td>{item.unit || '—'}</td>
          <td>{item.higherIsBetter ? '越高越好' : '越低越好'}</td>
          <td>{item.myRecordCount}</td>
          <td><div className="table-actions"><IconButton icon={Pencil} label={`编辑${item.name}`} onClick={() => openEdit(item)} /><IconButton icon={Trash2} label={`删除${item.name}`} onClick={() => deleteProject(item)} /></div></td>
        </tr>)}</tbody>
      </table></div> : <EmptyState icon={Trophy} title="暂无体育项目" />}
    </section>

    <SectionHeader title={`本周各项目成绩（${data.weekly?.weekStart || '—'} 起）`} description="按项目汇总本周个人记录与比赛成绩，截至今日。" />
    <section className="sport-weekly-grid">
      {data.weekly?.projects?.length ? data.weekly.projects.map(project => <article className="card sport-weekly-card" key={project.id}>
        <div className="card-topline">
          <div><h3>{project.name}</h3><small>{project.isPersonal ? `${project.ownerName || '成员'}的个人项目` : '公共项目'}</small></div>
          <Badge tone="soft">{project.recordCount} 条 · {project.participantCount} 人</Badge>
        </div>
        {project.records?.length ? <div className="sport-weekly-list">
          {project.records.map(record => <div className="sport-weekly-row" key={record.id}>
            <time>{date(record.occurredAt)}</time>
            <Avatar user={{ displayName: record.userName, avatarColor: '#173f5f' }} size="sm" />
            <div className="sport-weekly-person"><b>{record.userName}</b><small>{record.source === 'COMPETITION' ? record.competitionName || '比赛' : '个人记录'}{record.note ? ` · ${record.note}` : ''}</small></div>
            <strong>{valueLabel(record.value, record.unit)}</strong>
          </div>)}
        </div> : <EmptyState icon={Activity} title="本周暂无成绩" description="新的个人记录或比赛录入后会自动出现在这里。" />}
      </article>) : <div className="card"><EmptyState icon={Trophy} title="暂无体育项目" /></div>}
    </section>

    <section className="card table-card">
      <SectionHeader title="比赛活动" description="点击录入成绩为每位学生填写本次比赛结果。" />
      {data.competitions?.length ? <div className="table-scroll"><table className="task-table">
        <thead><tr><th>比赛</th><th>项目</th><th>日期</th><th>参与人数</th><th></th></tr></thead>
        <tbody>{data.competitions.map(item => <tr key={item.id}>
          <td><b>{item.name}</b>{item.note && <small className="table-sub">{item.note}</small>}</td>
          <td>{item.projectName}</td><td>{date(item.occurredAt)}</td><td>{item.participantCount}</td>
          <td><button className="text-button" onClick={() => openResults(item)}>录入成绩<ChevronRight size={14} /></button></td>
        </tr>)}</tbody>
      </table></div> : <EmptyState icon={Award} title="暂无比赛活动" description="从上方发起第一场比赛。" />}
    </section>

    {editing && <Modal title={`录入成绩 · ${editing.name}`} description={`${editing.projectName} · ${date(editing.occurredAt)}`} width="720px" onClose={() => setEditing(null)} footer={<><Button variant="ghost" onClick={() => setEditing(null)}>取消</Button><Button icon={Save} loading={saving} onClick={saveResults}>保存成绩</Button></>}>
      <div className="sport-result-grid">
        {(data.students || []).map(student => <Field key={student.id} label={student.displayName}>
          <div className="input-suffix">
            <input
              type={isTimeUnit(editing.unit) ? 'text' : 'number'}
              min={isTimeUnit(editing.unit) ? undefined : '0.1'}
              step={isTimeUnit(editing.unit) ? undefined : '0.1'}
              value={resultDraft[student.id] ?? ''}
              onChange={event => setResultDraft(current => ({ ...current, [student.id]: event.target.value }))}
              placeholder={isTimeUnit(editing.unit) ? '3分25秒' : '成绩'}
            />
            {!isTimeUnit(editing.unit) && <span>{editing.unit}</span>}
          </div>
        </Field>)}
      </div>
      <p className="sport-form-note"><Info size={14} />{isTimeUnit(editing.unit) ? '秒项目请按“3分25秒”或“3:25”填写，保存时自动换算为秒数。' : '保存时会覆盖该场比赛原有成绩，并按项目方向重新计算排名。'}</p>
    </Modal>}
    {editingProject && <Modal title={`编辑项目 · ${editingProject.name}`} description="修改成绩方向后，排名口径会按新设置重算。" onClose={() => setEditingProject(null)} footer={<><Button variant="ghost" onClick={() => setEditingProject(null)}>取消</Button><Button icon={Save} loading={saving} onClick={saveEdit}>保存修改</Button></>}>
      <div className="form-grid">
        <Field label="项目名称" required><input value={editDraft.name} onChange={event => setEditDraft(current => ({ ...current, name: event.target.value }))} maxLength={40} /></Field>
        <Field label="单位"><input value={editDraft.unit} onChange={event => setEditDraft(current => ({ ...current, unit: event.target.value }))} placeholder="次 / 秒 / 米" maxLength={12} /></Field>
        <Field label="成绩方向"><select value={editDraft.higherIsBetter ? 'high' : 'low'} onChange={event => setEditDraft(current => ({ ...current, higherIsBetter: event.target.value === 'high' }))}><option value="high">越高越好</option><option value="low">越低越好</option></select></Field>
      </div>
    </Modal>}
  </div>;
}

export default SportsPage;
