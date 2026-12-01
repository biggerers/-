import { useState } from 'react';
import { cn, score } from '../utils.js';
import { Badge, SectionHeader } from './UI.jsx';

const LINE_DEFS = [['aPlus', 'A+', '#c65353'], ['a', 'A', '#ee9b49'], ['bPlus', 'B+', '#3979c9'], ['b', 'B', '#7c8f9c']];
const gradeTone = grade => ({ 'A+': 'danger', A: 'warning', 'B+': 'blue', B: 'muted' }[grade] || 'muted');
const gradeOf = (value, line) => !line ? null : value >= line.aPlus ? 'A+' : value >= line.a ? 'A' : value >= line.bPlus ? 'B+' : value >= line.b ? 'B' : 'B 以下';

export default function ScoreLineCard({ scoreTrend }) {
  const [tab, setTab] = useState('total');
  if (!scoreTrend || !scoreTrend.weeks?.length) return null;
  const { subjects, lines, weeks, days = [], totalFull } = scoreTrend;
  const options = [{ id: 'total', name: '总体（4 门）', fullScore: totalFull }, ...subjects];
  const active = options.find(item => item.id === tab) || options[0];
  const line = lines[active.id];
  const width = 720; const height = 300; const padL = 40; const padR = 52; const padT = 16; const padB = 28;
  const values = days.map(item => item.scores[active.id]).filter(value => value != null);
  const yMax = Math.ceil(Math.max(active.fullScore * 1.02, line ? line.aPlus * 1.05 : 0, ...values, 1) / 10) * 10;
  const y = value => padT + (1 - value / yMax) * (height - padT - padB);
  const startMs = days.length ? new Date(`${days[0].date}T00:00:00Z`).getTime() : new Date(`${weeks[0].date}T00:00:00Z`).getTime();
  const endMs = new Date(`${weeks[weeks.length - 1].date}T00:00:00Z`).getTime() + 6 * 86400000;
  const x = date => padL + Math.max(0, Math.min(1, (new Date(`${date}T00:00:00Z`).getTime() - startMs) / (endMs - startMs))) * (width - padL - padR);
  const points = days.filter(item => item.scores[active.id] != null).map(item => ({ date: item.date, value: item.scores[active.id] }));
  const path = points.map((point, index) => `${index ? 'L' : 'M'}${x(point.date).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
  const dots = points.filter((point, index) => index === points.length - 1 || index === 0 || point.value !== points[index - 1].value);
  const latest = points.at(-1);
  return <section className="card score-line-card">
    <SectionHeader title="中考分数线对照" description={scoreTrend.note || '周为大节点、逐日描点；成绩线画到今天，随新成绩持续生长。'} />
    <div className="chart-tabs">{options.map(item => <button key={item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}>{item.name}</button>)}</div>
    <div className="trend-scroll">
      <svg className="trend-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="成绩与中考分数线对照图">
        {[0, 0.25, 0.5, 0.75, 1].map(ratio => {
          const tick = Math.round(yMax * ratio);
          return <g key={tick}>
            <line x1={padL} x2={width - padR} y1={y(tick)} y2={y(tick)} className="trend-grid" />
            <text x={padL - 6} y={y(tick) + 3} textAnchor="end" className="trend-tick">{tick}</text>
          </g>;
        })}
        {weeks.map(week => <g key={week.date}>
          <line x1={x(week.date)} x2={x(week.date)} y1={padT} y2={height - padB} className="trend-grid" strokeDasharray="2 4" />
          <text x={x(week.date)} y={height - 8} textAnchor="middle" className="trend-tick">{week.label}</text>
        </g>)}
        {line && LINE_DEFS.map(([key, name, color]) => <g key={key}>
          <line x1={padL} x2={width - padR} y1={y(line[key])} y2={y(line[key])} stroke={color} strokeWidth="1.2" strokeDasharray="5 4" opacity="0.75" />
          <text x={width - padR + 5} y={y(line[key]) + 3.5} fontSize="10" fontWeight="700" fill={color}>{name}</text>
        </g>)}
        {points.length > 1 && <path d={path} fill="none" stroke="var(--teal)" strokeWidth="2.4" strokeLinejoin="round" />}
        {dots.map(point => <circle key={point.date} cx={x(point.date).toFixed(1)} cy={y(point.value).toFixed(1)} r={point === latest ? 5.4 : 3.8} className={cn('trend-dot', point === latest && 'last')} fill="var(--teal)">
          <title>{`${point.date}：${score(point.value)} 分 · ${gradeOf(point.value, line)} 档`}</title>
        </circle>)}
      </svg>
    </div>
    <div className="score-line-foot">
      {latest ? <span>最新（{latest.date}）：<b>{score(latest.value)}</b> / {active.fullScore} 分 <Badge tone={gradeTone(gradeOf(latest.value, line))}>{gradeOf(latest.value, line)} 档</Badge></span> : <span className="muted">暂无成绩记录，录分后此处会按天生长。</span>}
      {line && <span className="muted">档位线：A+ {line.aPlus} · A {line.a} · B+ {line.bPlus} · B {line.b}</span>}
    </div>
  </section>;
}
