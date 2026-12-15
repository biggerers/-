const score = value => value == null || value === '' ? '—' : Number.isInteger(Number(value)) ? String(Number(value)) : Number(value).toFixed(1);
const percent = value => value == null ? '—' : `${score(value)}%`;

function date(value, withTime = false) {
  if (!value) return '—';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split('-');
    return withTime ? `${y}/${m}/${d}` : `${y}/${m}/${d}`;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return raw;
  const shifted = new Date(parsed.getTime() + 8 * 60 * 60 * 1000);
  const pad = n => String(n).padStart(2, '0');
  const day = `${shifted.getUTCFullYear()}/${pad(shifted.getUTCMonth() + 1)}/${pad(shifted.getUTCDate())}`;
  return withTime ? `${day} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}` : day;
}

const today = () => {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
};
const monthDay = value => {
  if (!value) return '—';
  const shifted = new Date(new Date(value).getTime() + 8 * 60 * 60 * 1000);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(shifted.getUTCMonth() + 1)}/${pad(shifted.getUTCDate())}`;
};

const sourceName = value => ({ MIDTERM: '期中考试', STAGE_EXAM: '阶段考试', PRACTICE: '练习卷', AI_REVIEW: 'AI 复核入账', MANUAL: '手工校准' }[value] || value || '—');
const statusName = value => ({ PENDING: '待审核', APPROVED: '已通过', REJECTED: '已驳回', WITHDRAWN: '已撤回', AWAITING_CONFIRMATION: '待我确认', REVIEW_PENDING: '待管理员复核', POSTED: '已入账', PUBLISHED: '已上架', DRAFT: '待校对', DISABLED: '已停用', ACTIVE: '正常', SUCCESS: '生成成功', FAILED: '生成失败', GENERATING: '生成中', OPEN: '等待回应', ACCEPTED: '已接受', COMPLETED: '已完成', IGNORED: '已忽略', MASTERED: '已掌握', RETRAINING: '待重练' }[value] || value || '—');
const statusTone = value => ({ PENDING: 'warning', REVIEW_PENDING: 'warning', AWAITING_CONFIRMATION: 'blue', APPROVED: 'success', POSTED: 'success', PUBLISHED: 'success', ACTIVE: 'success', SUCCESS: 'success', COMPLETED: 'success', MASTERED: 'success', REJECTED: 'danger', FAILED: 'danger', DISABLED: 'muted', WITHDRAWN: 'muted', DRAFT: 'muted', GENERATING: 'blue', OPEN: 'blue', RETRAINING: 'warning' }[value] || 'muted');
const progressStatus = value => value == null || value <= 0 ? 'PENDING' : value >= 100 ? 'DONE' : 'DOING';
const taskStatusName = value => ({ PENDING: '未开始', DOING: '完成中', DONE: '已完成', SUBMITTED: '审核中', STUCK: '不会', REVIEW: '完成需复习' }[value] || value || '未开始');
const remainingLabel = deadline => {
  const ms = new Date(deadline).getTime() - Date.now();
  if (ms <= 0) return '已超期';
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  return days > 0 ? `剩 ${days} 天 ${hours} 小时` : hours > 0 ? `剩 ${hours} 小时 ${minutes} 分` : `剩 ${minutes} 分钟`;
};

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
const weekRangeLabel = weekStart => `${shortDate(weekStart)} – ${shortDate(addDays(weekStart, 6))}`;
const mondayOf = value => {
  const d = new Date(`${value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
};

const isTimeUnit = unit => String(unit || '').trim() === '秒';
const formatSportValue = (value, unit) => {
  if (value == null || value === '') return '—';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  if (!isTimeUnit(unit)) return `${numeric}${unit || ''}`;
  const minutes = Math.floor(numeric / 60);
  const seconds = Math.round((numeric - minutes * 60) * 10) / 10;
  return `${minutes}分${seconds}秒`;
};
const parseSportValue = (input, unit) => {
  const raw = String(input == null ? '' : input).trim();
  if (!raw) return NaN;
  if (!isTimeUnit(unit)) {
    const numeric = Number(raw);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : NaN;
  }
  const colon = raw.match(/^(\d+)\s*[:：]\s*(\d{1,2}(?:\.\d+)?)$/);
  if (colon) {
    const seconds = Number(colon[2]);
    return seconds < 60 ? Number(colon[1]) * 60 + seconds : NaN;
  }
  const chinese = raw.match(/^(?:(\d+)\s*分)?\s*(\d+(?:\.\d+)?)\s*秒?$/);
  if (chinese) {
    const seconds = Number(chinese[2]);
    if (seconds < 60) return Number(chinese[1] || 0) * 60 + seconds;
    if (!chinese[1]) {
      const plain = Number(raw);
      return Number.isFinite(plain) && plain > 0 ? plain : NaN;
    }
    return NaN;
  }
  const plain = Number(raw);
  return Number.isFinite(plain) && plain > 0 ? plain : NaN;
};

const DEFAULT_AVATARS = {
  李想: '/avatars/li-xiang.jpg', lixiang: '/avatars/li-xiang.jpg',
  张轩翊: '/avatars/zhang-xuan-yi.jpg', zhangxy: '/avatars/zhang-xuan-yi.jpg',
  朱墨: '/avatars/zhu-mo.jpg', zhumo: '/avatars/zhu-mo.jpg',
  王声与: '/avatars/wang-sheng-yu.jpg', wangsy: '/avatars/wang-sheng-yu.jpg'
};
const avatarUrlOf = user => {
  if (!user) return '';
  if (user.avatarUrl) return user.avatarUrl;
  return DEFAULT_AVATARS[user.displayName] || DEFAULT_AVATARS[String(user.account || '').toLowerCase()] || '';
};

module.exports = { score, percent, date, today, monthDay, sourceName, statusName, statusTone, progressStatus, taskStatusName, remainingLabel, shanghaiWeekStart, shanghaiWeekStartTime, addDays, shortDate, weekRangeLabel, mondayOf, isTimeUnit, formatSportValue, parseSportValue, avatarUrlOf };
