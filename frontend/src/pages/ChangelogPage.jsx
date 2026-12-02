import { useCallback, useEffect, useState } from 'react';
import { GitCommitVertical, History, RefreshCw } from 'lucide-react';
import { api } from '../api.js';
import { date } from '../utils.js';
import { Badge, Button, EmptyState, PageLoading, SectionHeader } from '../components/UI.jsx';

export default function ChangelogPage({ notify }) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    try { setData(await api('/api/changelog')); }
    catch (err) { notify(err.message, 'error'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return <div className="page-enter">
    <div className="page-title-row"><div><h1>更新日志</h1><p>每次提交到 Git 并部署后自动生成；学生登录时会弹窗看到上次以来的新变化。</p></div><Button size="sm" variant="ghost" icon={RefreshCw} onClick={load}>刷新</Button></div>
    <section className="card">
      <SectionHeader title="版本历史" description={`共 ${data?.entries.length ?? 0} 条记录，来自 Git 提交。`} action={<History size={21} className="accent-icon" />} />
      {data === null ? <PageLoading /> : data.entries.length ? <div className="changelog-list">
        {data.entries.map((item, index) => <div className="changelog-item" key={`${item.id}-${index}`}>
          <span className="changelog-dot"><GitCommitVertical size={15} /></span>
          <div className="changelog-body">
            <div className="changelog-meta"><Badge tone="soft">{date(item.committedAt)}</Badge><b>{item.title || item.message}</b></div>
            {item.details?.length ? <ul className="changelog-details">{item.details.map((detail, detailIndex) => <li key={detailIndex}>{detail}</li>)}</ul> : null}
          </div>
        </div>)}
      </div> : <EmptyState icon={History} title="还没有更新日志" description="提交代码并部署后会自动生成。" />}
    </section>
  </div>;
}
