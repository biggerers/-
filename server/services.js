import { calculateProgress, totalProgress, weeklyShrink, comparisonMode, scoreRate, gapBurnDownPlan, round1 } from './domain.js';
import { MAX_WECHAT_BINDINGS, wechatBindingsOf } from './wechatBindings.js';
import { isTestAccount } from './visibility.js';

export function publicUser(user) {
  if (!user) return null;
  const { passwordHash, avatarFileName, wechatOpenId, wechatUnionId, wechatBindings, ...safe } = user;
  const bindings = wechatBindingsOf(user).map(binding => ({ id: binding.id, boundAt: binding.boundAt || null }));
  return {
    ...safe,
    wechatBound: bindings.length > 0,
    wechatBindingCount: bindings.length,
    wechatBindingLimit: MAX_WECHAT_BINDINGS,
    wechatBindings: bindings
  };
}

export function weekStartTime(date = new Date()) {
  const shifted = new Date(new Date(date).getTime() + 8 * 60 * 60 * 1000);
  const day = (shifted.getUTCDay() + 6) % 7;
  shifted.setUTCDate(shifted.getUTCDate() - day);
  shifted.setUTCHours(0, 0, 0, 0);
  return shifted.getTime() - 8 * 60 * 60 * 1000;
}

export function taskVisibleToUser(task, user) {
  if (!user) return false;
  if (user.role === 'ADMIN' || isTestAccount(user)) return true;
  if (user.role !== 'STUDENT') return false;
  if ((task.kind || 'PUBLIC') === 'PERSONAL') return task.ownerId === user.id || !task.deadline || new Date(task.deadline).getTime() >= weekStartTime();
  return !task.recipients?.length || task.recipients.includes(user.id);
}

export function taskProgressPercent(record) {
  if (!record) return 0;
  if (typeof record.percent === 'number') return record.percent;
  return record.status === 'DONE' ? 100 : record.status === 'SUBMITTED' ? 50 : 0;
}

export function currentAssessment(data, userId, subjectId) {
  return data.assessments
    .filter(item => item.userId === userId && item.subjectId === subjectId && item.status === 'EFFECTIVE' && item.kind !== 'BASELINE')
    .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt) || new Date(b.createdAt) - new Date(a.createdAt))[0] || null;
}

export function activeTarget(data, userId, subjectId) {
  return data.targets
    .filter(item => item.userId === userId && item.subjectId === subjectId && item.status === 'ACTIVE')
    .sort((a, b) => new Date(b.effectiveAt) - new Date(a.effectiveAt) || b.version - a.version)[0] || null;
}

function baselineAssessment(data, userId, subjectId) {
  return data.assessments
    .filter(item => item.userId === userId && item.subjectId === subjectId && item.kind === 'BASELINE' && item.status === 'EFFECTIVE')
    .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt) || new Date(b.createdAt) - new Date(a.createdAt))[0] || null;
}

function buildSubItemRows(data, userId, subject, target) {
  const baseline = baselineAssessment(data, userId, subject.id);
  const current = currentAssessment(data, userId, subject.id);
  const baselineSource = target?.subItemBaselines?.length ? target.subItemBaselines : baseline?.subItemScores;
  const baselineScores = new Map((baselineSource || []).map(item => [item.subItemId, item.score]));
  const currentScores = new Map((current?.subItemScores || []).map(item => [item.subItemId, item.score]));
  const targetScores = new Map((target?.subItemTargets || []).map(item => [item.subItemId, item.score]));
  return subject.subItems.filter(item => item.status === 'ENABLED').map(item => {
    const baselineScore = baselineScores.get(item.id) ?? null;
    const currentScore = currentScores.get(item.id) ?? null;
    const targetScore = targetScores.get(item.id) ?? null;
    const gain = baselineScore != null && currentScore != null ? round1(Number(currentScore) - Number(baselineScore)) : null;
    const gap = currentScore != null && targetScore != null ? round1(Number(targetScore) - Number(currentScore)) : null;
    return { id: item.id, name: item.name, fullScore: item.fullScore, baseline: baselineScore, current: currentScore, target: targetScore, gain, gap, improved: gain != null && gain > 0 };
  });
}

export function subjectProgress(data, userId, subject) {
  const target = activeTarget(data, userId, subject.id);
  const assessment = currentAssessment(data, userId, subject.id);
  const baseline = target?.baselineScore ?? null;
  const current = assessment?.score ?? null;
  const targetScore = target?.targetScore ?? null;
  const progress = calculateProgress(baseline, current, targetScore);
  const weakness = { CHINESE: '现代文阅读', MATH: '综合与实践', ENGLISH: '阅读理解', PHYSICS: '实验探究' }[subject.code] || subject.subItems[0]?.name;
  return {
    subjectId: subject.id,
    code: subject.code,
    name: subject.name,
    color: subject.color,
    icon: subject.icon,
    fullScore: assessment?.fullScore ?? subject.fullScore,
    baseline,
    current,
    target: targetScore,
    targetVersion: target?.version ?? null,
    targetReason: target?.reason ?? null,
    source: assessment?.source ?? null,
    occurredAt: assessment?.occurredAt ?? null,
    updatedAt: assessment?.createdAt ?? null,
    comparisonGroup: assessment?.comparisonGroup ?? null,
    weakSubItem: weakness,
    subItems: buildSubItemRows(data, userId, subject, target),
    ...progress
  };
}

function validPlanWindow(startValue, endValue) {
  const start = new Date(startValue);
  return !Number.isNaN(start.getTime()) && !Number.isNaN(endValue.getTime()) && endValue > start;
}

function buildBurnDown(data, userId, summary) {
  const initialGap = summary.baseline != null && summary.target != null ? Math.max(0, Number(summary.target) - Number(summary.baseline)) : null;
  const plan = gapBurnDownPlan(initialGap, {
    startDate: data.group.gapPlanStart || '2026-11-20',
    totalWeeks: data.group.gapPlanWeeks || 9,
    examWeekEnd: data.group.examWeekEnd || '2027-01-17'
  });
  if (!plan) return null;
  const subjects = data.subjects.filter(item => item.status === 'ENABLED');
  const targets = new Map(subjects.map(subject => [subject.id, activeTarget(data, userId, subject.id)]));
  const subjectBaselines = new Map(subjects.map(subject => {
    const baseline = baselineAssessment(data, userId, subject.id);
    const target = targets.get(subject.id);
    return [subject.id, baseline ? Number(baseline.score) : (target?.baselineScore != null ? Number(target.baselineScore) : null)];
  }));
  const today = new Date();
  const points = plan.points.map(point => {
    if (new Date(point.weekStart) > today) return { ...point, actualGap: null, actualPercent: null, rawActualPercent: null };
    let actualGap = 0; let baselineTotal = 0; let currentTotal = 0; let targetTotal = 0; let complete = true;
    for (const subject of subjects) {
      const target = targets.get(subject.id);
      const baselineScore = subjectBaselines.get(subject.id);
      if (!target || baselineScore == null || target.targetScore == null) { complete = false; break; }
      const latest = data.assessments
        .filter(item => item.userId === userId && item.subjectId === subject.id && item.status === 'EFFECTIVE' && item.kind !== 'BASELINE')
        .filter(item => new Date(item.occurredAt) <= new Date(`${point.weekStart}T23:59:59.000Z`))
        .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt) || new Date(b.createdAt) - new Date(a.createdAt))[0];
      const score = latest?.score ?? baselineScore;
      if (!Number.isFinite(Number(score))) { complete = false; break; }
      actualGap += Math.max(0, Number(target.targetScore) - Number(score));
      baselineTotal += baselineScore;
      currentTotal += Number(score);
      targetTotal += Number(target.targetScore);
    }
    const actualGapValue = complete ? round1(actualGap) : null;
    const denominator = targetTotal - baselineTotal;
    const rawPercent = complete && denominator > 0 ? round1((currentTotal - baselineTotal) / denominator * 100) : null;
    return {
      ...point,
      actualGap: actualGapValue,
      rawActualPercent: rawPercent,
      actualPercent: rawPercent == null ? null : Math.max(0, Math.min(100, rawPercent))
    };
  });
  const currentActual = points.filter(point => point.actualGap != null).at(-1);
  return {
    ...plan,
    currentGap: summary.gap,
    currentPercent: currentActual?.actualPercent ?? null,
    points
  };
}

function shanghaiDateOf(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function buildExamCountdown(data) {
  const date = data.group?.examWeekEnd || '2027-01-17';
  const target = Date.parse(`${date}T23:59:59+08:00`);
  const daysLeft = Number.isFinite(target) ? Math.max(0, Math.ceil((target - Date.now()) / 86400000)) : null;
  return { date, daysLeft, label: daysLeft == null ? '考试周待定' : daysLeft > 0 ? `还有 ${daysLeft} 天` : '考试周已开始' };
}

export function buildWeeklyCompletion(data, userId) {
  const today = shanghaiDateOf(new Date());
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const weekStart = new Date(Date.parse(`${today}T00:00:00Z`) - ((weekday + 6) % 7) * 86400000).toISOString().slice(0, 10);
  const students = (data.users || []).filter(user => user.role === 'STUDENT' && user.status === 'ACTIVE');
  const subjectNameOf = id => (data.subjects || []).find(subject => subject.id === id)?.name || null;
  const userNameOf = id => (data.users || []).find(user => user.id === id)?.displayName || null;
  const topicNameOf = id => (data.topics || []).find(topic => topic.id === id)?.name || null;
  const inWeeklyScope = task => !task.deadline || shanghaiDateOf(task.deadline) >= weekStart;
  const weeklyTasksOf = studentId => {
    const assignedTopics = (data.tasks || []).filter(task => (task.kind || 'PUBLIC') !== 'PERSONAL' && Boolean(task.topicId) && (!task.recipients?.length || task.recipients.includes(studentId)));
    const ownPersonal = (data.tasks || []).filter(task => (task.kind || 'PUBLIC') === 'PERSONAL' && task.ownerId === studentId);
    return [...assignedTopics, ...ownPersonal].filter(inWeeklyScope);
  };
  const statusesOf = id => (data.taskStatuses || []).filter(record => record.userId === id);
  const likesOf = taskId => (data.taskLikes || []).filter(record => record.taskId === taskId);
  const dislikesOf = taskId => (data.taskDislikes || []).filter(record => record.taskId === taskId);
  const completionLikesOf = (taskId, studentId) => (data.taskCompletionLikes || []).filter(record => record.taskId === taskId && record.targetUserId === studentId);
  const completionDislikesOf = (taskId, studentId) => (data.taskCompletionDislikes || []).filter(record => record.taskId === taskId && record.targetUserId === studentId);
  const reactionBreakdownOf = records => {
    const counts = new Map();
    (records || []).forEach(record => {
      const existing = counts.get(record.userId);
      if (existing) existing.count += 1;
      else counts.set(record.userId, { id: record.userId, count: 1 });
    });
    return [...counts.values()].map(entry => {
      const user = (data.users || []).find(item => item.id === entry.id);
      return {
        id: entry.id,
        displayName: user?.displayName || '同窗',
        avatarColor: user?.avatarColor || '',
        avatarUrl: user?.avatarUrl || '',
        count: entry.count
      };
    }).sort((a, b) => b.count - a.count || a.displayName.localeCompare(b.displayName, 'zh-Hans-CN'));
  };
  const completedTasksOf = (id, weeklyTasks) => {
    const weeklyIds = new Set(weeklyTasks.map(task => task.id));
    return statusesOf(id).filter(record => {
      if (!weeklyIds.has(record.taskId) || taskProgressPercent(record) < 100) return false;
      return shanghaiDateOf(record.completedAt || record.updatedAt) >= weekStart;
    });
  };
  const likedCountOf = (studentId, weeklyTasks) => weeklyTasks.reduce((sum, task) => sum + likesOf(task.id).length, 0);
  const dislikedCountOf = (studentId, weeklyTasks) => weeklyTasks.reduce((sum, task) => sum + dislikesOf(task.id).length, 0);
  const taskRowsOf = (studentId, weeklyTasks) => {
    const statuses = statusesOf(studentId);
    return weeklyTasks.map(task => {
      const status = statuses.find(record => record.taskId === task.id);
      const percent = taskProgressPercent(status);
      const completedAt = status?.completedAt || status?.updatedAt || null;
      const completedThisWeek = percent >= 100 && Boolean(completedAt) && shanghaiDateOf(completedAt) >= weekStart;
      const isPersonal = (task.kind || 'PUBLIC') === 'PERSONAL';
      const likes = likesOf(task.id);
      const dislikes = dislikesOf(task.id);
      const completionLikes = completionLikesOf(task.id, studentId);
      const completionDislikes = completionDislikesOf(task.id, studentId);
      const ownPersonal = isPersonal && task.ownerId === userId && studentId === userId;
      return {
        id: task.id,
        title: task.note || subjectNameOf(task.subjectId) || '任务',
        subjectName: subjectNameOf(task.subjectId),
        note: task.note || '',
        topicId: task.topicId || null,
        topicName: task.topicId ? topicNameOf(task.topicId) : null,
        kind: task.kind || 'PUBLIC',
        isTopic: Boolean(task.topicId) && !isPersonal,
        isPersonal,
        ownerId: task.ownerId || null,
        ownerName: isPersonal ? userNameOf(task.ownerId) : null,
        recipientIds: task.recipients || [],
        files: task.files || [],
        deadline: task.deadline || null,
        percent,
        status: percent >= 100 ? (completedThisWeek ? 'DONE' : 'DONE_BEFORE_WEEK') : percent > 0 ? 'SUBMITTED' : 'PENDING',
        completedAt,
        completedThisWeek,
        likeCount: likes.length,
        likedByMe: likes.some(record => record.userId === userId),
        dislikeCount: dislikes.length,
        dislikedByMe: dislikes.some(record => record.userId === userId),
        completionLikeCount: completionLikes.length,
        completionLikedByMe: completionLikes.some(record => record.userId === userId),
        completionDislikeCount: completionDislikes.length,
        completionDislikedByMe: completionDislikes.some(record => record.userId === userId),
        canViewReactions: ownPersonal,
        likeBreakdown: ownPersonal ? reactionBreakdownOf(likes) : [],
        dislikeBreakdown: ownPersonal ? reactionBreakdownOf(dislikes) : []
      };
    }).sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999'));
  };
  const ranked = students.map(student => {
    const weeklyTasks = weeklyTasksOf(student.id);
    const completed = completedTasksOf(student.id, weeklyTasks);
    const tasks = taskRowsOf(student.id, weeklyTasks);
    const topicCount = weeklyTasks.filter(task => (task.kind || 'PUBLIC') !== 'PERSONAL' && Boolean(task.topicId)).length;
    const completionRate = tasks.length ? round1(tasks.reduce((sum, task) => sum + task.percent, 0) / tasks.length) : null;
    return {
      userId: student.id,
      displayName: student.displayName,
      avatarColor: student.avatarColor,
      completedCount: completed.length,
      totalCount: weeklyTasks.length,
      topicCount,
      personalCount: weeklyTasks.length - topicCount,
      completionRate,
      likedCount: likedCountOf(student.id, weeklyTasks),
      dislikedCount: dislikedCountOf(student.id, weeklyTasks),
      completedTasks: completed.slice(0, 3).map(record => {
        const task = (data.tasks || []).find(item => item.id === record.taskId);
        return { id: record.taskId, title: task?.note || subjectNameOf(task?.subjectId) || '任务', completedAt: record.completedAt || record.updatedAt };
      }),
      tasks
    };
  }).sort((a, b) => b.completedCount - a.completedCount || (b.completionRate ?? 0) - (a.completionRate ?? 0) || a.displayName.localeCompare(b.displayName, 'zh-Hans-CN'));
  const leaderboard = ranked.map((item, index) => ({ ...item, rank: index + 1 }));
  const mine = leaderboard.find(item => item.userId === userId) || { userId, completedCount: 0, totalCount: 0, topicCount: 0, personalCount: 0, completionRate: null, likedCount: 0, dislikedCount: 0, rank: leaderboard.length + 1, completedTasks: [], tasks: [] };
  const myStatuses = statusesOf(userId);
  const myWeeklyTasks = weeklyTasksOf(userId);
  const statusOf = taskId => myStatuses.find(record => record.taskId === taskId);
  const pending = myWeeklyTasks.filter(task => taskProgressPercent(statusOf(task.id)) < 100);
  const overdue = pending.filter(task => task.deadline && new Date(task.deadline) < Date.now());
  return {
    weekStart,
    today,
    leaderboard,
    mine: { ...mine, pendingCount: pending.length, overdueCount: overdue.length, totalVisible: myWeeklyTasks.length }
  };
}

export function buildDashboard(data, userId) {
  const user = data.users.find(item => item.id === userId);
  const gapTrendData = buildGapTrend(data);
  const referenceToday = gapTrendData.reference.find(item => item.date === gapTrendData.today)?.percent ?? null;
  const myToday = (gapTrendData.students.find(item => item.userId === userId)?.points || []).filter(point => point.percent != null).at(-1)?.percent ?? null;
  const subjects = data.subjects.filter(item => item.status === 'ENABLED').sort((a, b) => a.sort - b.sort);
  const rows = subjects.map(subject => subjectProgress(data, userId, subject));
  const summary = totalProgress(rows);
  const snapshot = data.snapshots.filter(item => item.userId === userId).sort((a, b) => b.weekStart.localeCompare(a.weekStart))[0];
  const previousGap = snapshot?.gap ?? null;
  const shrinkRate = weeklyShrink(previousGap, summary.gap);
  const postedCount = data.exams.filter(exam => exam.userId === userId && exam.status === 'POSTED').length;
  const burnDown = buildBurnDown(data, userId, summary);
  const progressShare = row => row.target != null && row.baseline != null && row.current != null && Number(row.target) > Number(row.baseline)
    ? (Number(row.current) - Number(row.baseline)) / (Number(row.target) - Number(row.baseline))
    : null;
  const lowestProgressRow = [...rows]
    .filter(row => progressShare(row) != null)
    .sort((a, b) => progressShare(a) - progressShare(b) || (b.gap ?? 0) - (a.gap ?? 0))[0] || null;
  const planEnd = new Date(`${data.group.examWeekEnd || '2027-01-17'}T23:59:59.000Z`);
  const behindPlan = row => {
    const target = activeTarget(data, userId, row.subjectId);
    if (!target?.effectiveAt || !validPlanWindow(target.effectiveAt, planEnd)) return false;
    const elapsed = Date.now() - new Date(target.effectiveAt).getTime();
    const total = planEnd.getTime() - new Date(target.effectiveAt).getTime();
    const plannedGap = Math.max(0, ((row.target ?? 0) - (row.baseline ?? 0)) * (1 - elapsed / total));
    return row.gap != null && row.gap > plannedGap + 0.05;
  };
  const weeklyRows = [...new Set([lowestProgressRow, ...rows.filter(behindPlan)].filter(Boolean))]
    .sort((a, b) => progressShare(a) - progressShare(b) || (b.gap ?? 0) - (a.gap ?? 0))
    .slice(0, 3)
    .map(row => {
      const tags = [];
      if (row === lowestProgressRow) tags.push('GAP_RATIO_LOW');
      if (behindPlan(row)) tags.push('BEHIND_PLAN');
      return {
        id: `weekly_${row.subjectId}`,
        subjectId: row.subjectId,
        title: row.name,
        description: `分项建议：${row.weakSubItem}`,
        subjectName: row.name,
        weakSubItem: row.weakSubItem,
        progressRate: progressShare(row) == null ? null : round1(progressShare(row) * 100),
        tags,
        done: false
      };
    });
  const actions = weeklyRows;
  const deadlineTime = value => {
    const time = value ? new Date(value).getTime() : NaN;
    return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
  };
  const mustTasks = (data.tasks || [])
    .filter(task => taskVisibleToUser(task, user || { id: userId, role: 'STUDENT' }))
    .map(task => {
      const subject = data.subjects.find(item => item.id === task.subjectId);
      const myPercent = (data.taskStatuses || []).find(item => item.taskId === task.id && item.userId === userId);
      const percent = taskProgressPercent(myPercent);
      const isPersonal = (task.kind || 'PUBLIC') === 'PERSONAL';
      return {
        id: task.id,
        kind: task.kind || 'PUBLIC',
        isPersonal,
        ownerId: task.ownerId || null,
        ownerName: task.ownerId ? data.users.find(item => item.id === task.ownerId)?.displayName || null : null,
        subjectName: subject?.name || '通用任务',
        subItemNames: (task.subItemIds || []).map(id => subject?.subItems.find(item => item.id === id)?.name).filter(Boolean),
        note: task.note || '',
        deadline: task.deadline || null,
        fileCount: task.files?.length || 0,
        percent,
        myStatus: percent === 0 ? 'PENDING' : percent >= 100 ? 'DONE' : 'DOING'
      };
    })
    .filter(task => task.percent < 100)
    .filter(task => deadlineTime(task.deadline) >= Date.now())
    .sort((a, b) => deadlineTime(a.deadline) - deadlineTime(b.deadline));
  return {
    user: publicUser(user),
    group: data.group,
    summary,
    subjects: rows,
    weekly: { previousGap, currentGap: summary.gap, shrinkRate, closureCount: postedCount + 1, weekStart: snapshot?.weekStart ?? null },
    examCountdown: buildExamCountdown(data),
    weeklyCompletion: buildWeeklyCompletion(data, userId),
    burnDown,
    gapTrend: gapTrendData,
    killLine: {
      today: gapTrendData.today,
      referencePercent: referenceToday,
      myPercent: myToday,
      ahead: myToday != null && referenceToday != null ? myToday >= referenceToday : null,
      diff: myToday != null && referenceToday != null ? round1(myToday - referenceToday) : null
    },
    focusSubject: lowestProgressRow ? { subjectId: lowestProgressRow.subjectId, name: lowestProgressRow.name, color: lowestProgressRow.color, rate: lowestProgressRow.rate, weakSubItem: lowestProgressRow.weakSubItem } : null,
    actions,
    mustTasks,
    pendingRequests: data.scoreRequests.filter(item => item.userId === userId && item.status === 'PENDING').length,
    recentAssessments: data.assessments.filter(item => item.userId === userId && item.kind !== 'BASELINE').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6),
    scoreTrend: buildScoreTrend(data, userId),
    generatedAt: new Date().toISOString()
  };
}

export function buildScoreTrend(data, userId) {
  const raw = data.scoreLines || {};
  const subjects = data.subjects.filter(item => item.status === 'ENABLED' && raw[item.id]);
  if (!subjects.length) return null;
  const shanghaiDay = value => new Date(new Date(value).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const today = shanghaiDay(new Date());
  const gradeOf = (score, line) => !line ? null : score >= line.aPlus ? 'A+' : score >= line.a ? 'A' : score >= line.bPlus ? 'B+' : score >= line.b ? 'B' : 'B 以下';
  const lines = {};
  for (const subject of subjects) lines[subject.id] = { ...raw[subject.id] };
  const round1 = value => Math.round(value * 10) / 10;
  lines.total = ['aPlus', 'a', 'bPlus', 'b'].reduce((acc, key) => { acc[key] = round1(subjects.reduce((sum, item) => sum + Number(raw[item.id][key] || 0), 0)); return acc; }, {});
  const totalFull = round1(subjects.reduce((sum, item) => sum + Number(item.fullScore), 0));
  lines.total.fullScore = totalFull;
  const weekPoints = (gapBurnDownPlan(100, {
    startDate: data.group.gapPlanStart || '2026-11-20',
    totalWeeks: data.group.gapPlanWeeks || 9,
    examWeekEnd: data.group.examWeekEnd || '2027-01-17'
  })?.points || []).map(point => ({ date: point.weekStart, label: point.label, isExamWeek: point.isExamWeek }));
  const scoreOn = (subjectId, asOf) => {
    const latest = data.assessments
      .filter(item => item.userId === userId && item.subjectId === subjectId && item.status === 'EFFECTIVE' && item.kind !== 'BASELINE' && item.occurredAt && item.occurredAt.slice(0, 10) <= asOf)
      .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt) || b.createdAt.localeCompare(a.createdAt))[0];
    return latest ? Number(latest.score) : null;
  };
  const dayScores = date => {
    const scores = {}; let complete = true; let totalScore = 0;
    for (const subject of subjects) {
      const value = scoreOn(subject.id, date);
      scores[subject.id] = value;
      if (value == null) complete = false; else totalScore += value;
    }
    scores.total = complete ? round1(totalScore) : null;
    return scores;
  };
  const weeks = weekPoints.map(point => {
    const endMs = new Date(`${point.date}T00:00:00Z`).getTime() + 6 * 86400000;
    const asOf = new Date(endMs).toISOString().slice(0, 10) > today ? today : new Date(endMs).toISOString().slice(0, 10);
    const scores = dayScores(asOf);
    const grades = {};
    for (const key of Object.keys(scores)) grades[key] = scores[key] == null ? null : gradeOf(scores[key], key === 'total' ? lines.total : raw[key]);
    return { ...point, asOf, scores, grades };
  });
  const days = [];
  if (weekPoints.length && today >= weekPoints[0].date) {
    const span = Math.min(400, Math.round((new Date(`${today}T00:00:00Z`) - new Date(`${weekPoints[0].date}T00:00:00Z`)) / 86400000));
    for (let index = 0; index <= span; index++) {
      const date = new Date(new Date(`${weekPoints[0].date}T00:00:00Z`).getTime() + index * 86400000).toISOString().slice(0, 10);
      days.push({ date, scores: dayScores(date) });
    }
  }
  return {
    subjects: subjects.map(item => ({ id: item.id, name: item.name, fullScore: item.fullScore })),
    lines,
    weeks,
    days,
    today,
    totalFull,
    note: raw.note || null
  };
}

export function buildGapTrend(data) {
  const examWeekEnd = data.group.examWeekEnd || '2027-01-17';
  const planStart = data.group.gapPlanStart || '2026-11-20';
  const totalWeeks = data.group.gapPlanWeeks || 9;
  const shanghaiDay = value => new Date(new Date(value).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const today = shanghaiDay(new Date());
  const weeks = (gapBurnDownPlan(100, { startDate: planStart, totalWeeks, examWeekEnd })?.points || [])
    .map(point => ({ week: point.week, weekStart: point.weekStart, label: point.label, type: point.type, isExamWeek: point.isExamWeek, percent: point.percent }));
  const days = [];
  for (let cursor = new Date(`${planStart}T00:00:00Z`); cursor.toISOString().slice(0, 10) <= examWeekEnd; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const date = cursor.toISOString().slice(0, 10);
    days.push({ date, label: date.slice(5).replace('-', '.') });
  }
  const planDays = Math.max(1, Math.round((new Date(`${examWeekEnd}T00:00:00Z`) - new Date(`${planStart}T00:00:00Z`)) / 86400000));
  const weekStartSet = new Map(weeks.map(item => [item.weekStart, item]));
  const reference = days.map(day => {
    if (day.date < planStart) return { ...day, percent: null, week: null };
    const ratio = (new Date(`${day.date}T00:00:00Z`) - new Date(`${planStart}T00:00:00Z`)) / 86400000 / planDays;
    return { ...day, week: weekStartSet.get(day.date) || null, percent: Math.round(Math.min(100, Math.max(0, ratio)) * 1000) / 10 };
  });
  const students = data.users.filter(user => user.role === 'STUDENT' && user.status === 'ACTIVE').map(user => {
    const subjects = data.subjects.filter(item => item.status === 'ENABLED');
    const targets = new Map(subjects.map(subject => [subject.id, activeTarget(data, user.id, subject.id)]));
    const subjectBaselines = new Map(subjects.map(subject => {
      const baseline = baselineAssessment(data, user.id, subject.id);
      const target = targets.get(subject.id);
      return [subject.id, baseline ? Number(baseline.score) : (target?.baselineScore != null ? Number(target.baselineScore) : null)];
    }));
    return {
      userId: user.id,
      displayName: user.displayName,
      color: user.avatarColor || '#0b8f87',
      points: days.map(day => {
        if (day.date > today) return { ...day, percent: null, week: weekStartSet.get(day.date) || null };
        let baselineTotal = 0; let currentTotal = 0; let targetTotal = 0; let complete = true;
        for (const subject of subjects) {
          const target = targets.get(subject.id);
          const baselineScore = subjectBaselines.get(subject.id);
          if (!target || baselineScore == null || target.targetScore == null) { complete = false; break; }
          const latest = data.assessments
            .filter(item => item.userId === user.id && item.subjectId === subject.id && item.status === 'EFFECTIVE' && item.kind !== 'BASELINE' && shanghaiDay(item.createdAt) <= day.date)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
          const score = latest?.score ?? baselineScore;
          if (!Number.isFinite(Number(score))) { complete = false; break; }
          baselineTotal += baselineScore;
          currentTotal += Number(score);
          targetTotal += Number(target.targetScore);
        }
        const denominator = targetTotal - baselineTotal;
        return { ...day, week: weekStartSet.get(day.date) || null, percent: complete && denominator > 0 ? Math.max(0, Math.min(100, round1((currentTotal - baselineTotal) / denominator * 100))) : null };
      })
    };
  });
  return { planStart, examWeekEnd, today, totalWeeks: weeks.length, days, weeks, reference, students };
}

export function availableQuestions(data, userId, filters = {}) {
  const used = new Set(data.exportItems.filter(item => item.userId === userId).map(item => item.canonicalId));
  const subject = data.subjects.find(item => item.id === filters.subjectId);
  if (!subject) return [];
  const enabledSubItems = new Set(subject.subItems.filter(item => item.status === 'ENABLED').map(item => item.id));
  const requestedSubItems = Array.isArray(filters.subItemIds) && filters.subItemIds.length ? new Set(filters.subItemIds) : null;
  const unique = new Map();
  data.questions
    .filter(question => question.subjectId === filters.subjectId && question.qualityStatus === 'PUBLISHED')
    .filter(question => enabledSubItems.has(question.subItemId))
    .filter(question => !requestedSubItems || requestedSubItems.has(question.subItemId))
    .filter(question => !filters.type || question.type === filters.type)
    .filter(question => !filters.difficulty || String(question.difficulty) === String(filters.difficulty))
    .filter(question => !used.has(question.canonicalId))
    .forEach(question => { if (!unique.has(question.canonicalId)) unique.set(question.canonicalId, question); });
  return [...unique.values()];
}

export function buildPeerComparison(data, requester, subjectId) {
  const subject = data.subjects.find(item => item.id === subjectId);
  if (!subject) return null;
  const requesterAssessment = currentAssessment(data, requester.id, subjectId);
  const students = data.users.filter(user => user.role === 'STUDENT' && user.status === 'ACTIVE');
  const rows = students.map(student => {
    const progress = subjectProgress(data, student.id, subject);
    const assessment = currentAssessment(data, student.id, subjectId);
    const ownSubject = { ...subject, fullScore: requesterAssessment?.fullScore ?? subject.fullScore };
    const otherSubject = { ...subject, fullScore: assessment?.fullScore ?? subject.fullScore };
    const comparison = student.id === requester.id
      ? { comparable: true, mode: 'RAW', reason: '本人数据' }
      : comparisonMode(ownSubject, otherSubject, requesterAssessment, assessment);
    const snapshot = data.snapshots.find(item => item.userId === student.id && item.subjectGaps?.[subjectId] != null);
    const lastWeekGap = snapshot?.subjectGaps?.[subjectId] ?? null;
    const shrinkRate = weeklyShrink(lastWeekGap, progress.gap);
    const hideAbsolute = student.id !== requester.id && (!requester.showAbsoluteScores || !data.group.showAbsoluteScores || comparison.mode === 'STANDARDIZED');
    return {
      userId: student.id,
      displayName: student.displayName,
      avatarColor: student.avatarColor,
      isSelf: student.id === requester.id,
      score: hideAbsolute ? null : progress.current,
      fullScore: hideAbsolute ? null : progress.fullScore,
      scoreRate: scoreRate(progress.current, progress.fullScore),
      progressRate: progress.rate,
      displayRate: progress.displayRate,
      targetGap: progress.gap,
      lastWeekGap,
      shrinkRate,
      comparable: comparison.comparable,
      mode: comparison.mode,
      reason: comparison.reason,
      source: assessment?.source ?? null,
      occurredAt: assessment?.occurredAt ?? null
    };
  });
  return { subject: { id: subject.id, name: subject.name, code: subject.code, fullScore: subject.fullScore }, rows, showAbsoluteScores: Boolean(requester.showAbsoluteScores && data.group.showAbsoluteScores), sortedBy: '小组约定顺序（非排名）' };
}

export function adminOverview(data) {
  const students = data.users.filter(user => user.role === 'STUDENT' && user.status === 'ACTIVE').map(user => {
    const dashboard = buildDashboard(data, user.id);
    return { user: publicUser(user), summary: dashboard.summary, weekly: dashboard.weekly, subjects: dashboard.subjects, generatedAt: dashboard.generatedAt };
  });
  const gapTrend = buildGapTrend(data);
  return {
    students,
    gapTrend,
    pending: {
      scoreRequests: data.scoreRequests.filter(item => item.status === 'PENDING').length,
      exams: data.exams.filter(item => item.status === 'REVIEW_PENDING').length,
      draftQuestions: data.questions.filter(item => item.qualityStatus !== 'PUBLISHED').length
    },
    alerts: students.flatMap(student => student.subjects.filter(subject => subject.rate != null && subject.rate < 0).map(subject => ({ userId: student.user.id, displayName: student.user.displayName, subjectName: subject.name, type: 'REGRESSION', message: `${subject.name}低于期中基准，请先核查数据与学习负担` }))),
    group: data.group
  };
}

export function sportProjectVisibleTo(project, user) {
  if (!project || project.status !== 'ACTIVE') return false;
  if (user.role === 'ADMIN' || isTestAccount(user)) return true;
  return !project.ownerId || project.ownerId === user.id;
}

function sportRanked(records, higherIsBetter) {
  const sorted = records.slice().sort((a, b) => higherIsBetter ? b.value - a.value : a.value - b.value);
  let rank = 0;
  let previous = null;
  return sorted.map((item, index) => {
    if (index === 0 || item.value !== previous) rank = index + 1;
    previous = item.value;
    return { ...item, rank };
  });
}

export function buildSportsOverview(data, user, requestedProjectId = null, targetUserId = null) {
  const nameOf = id => data.users.find(item => item.id === id)?.displayName || null;
  const shanghaiDay = value => new Date(new Date(value).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const today = shanghaiDay(new Date());
  const weekdayIndex = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weekStart = new Date(Date.parse(`${today}T00:00:00Z`) - weekdayIndex * 86400000).toISOString().slice(0, 10);
  const isThisWeek = record => record.occurredAt >= weekStart && record.occurredAt <= today;
  const projects = (data.sportProjects || [])
    .filter(project => sportProjectVisibleTo(project, user))
    .map(project => {
      const mine = (data.sportRecords || []).filter(item => item.projectId === project.id && item.userId === user.id);
      const latest = mine.slice().sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt))[0];
      return {
        ...project,
        ownerName: project.ownerId ? nameOf(project.ownerId) : null,
        isPersonal: Boolean(project.ownerId),
        myRecordCount: mine.length,
        latestValue: latest?.value ?? null,
        bestValue: mine.length ? (project.higherIsBetter ? Math.max(...mine.map(item => item.value)) : Math.min(...mine.map(item => item.value))) : null
      };
    })
    .sort((a, b) => Number(a.isPersonal) - Number(b.isPersonal) || a.createdAt.localeCompare(b.createdAt));
  const analysisUserId = user.role === 'ADMIN' ? (targetUserId || null) : user.id;
  const visibleProjectIds = new Set(projects.map(item => item.id));
  const allRecords = (data.sportRecords || []).filter(item => visibleProjectIds.has(item.projectId));
  const latestUpdatedProjectId = (() => {
    const rows = allRecords.filter(item => !analysisUserId || item.userId === analysisUserId);
    const latest = rows.slice().sort((a, b) => {
      const stampDiff = (b.updatedAt || b.createdAt || b.occurredAt || '').localeCompare(a.updatedAt || a.createdAt || a.occurredAt || '');
      if (stampDiff) return stampDiff;
      return (b.occurredAt || '').localeCompare(a.occurredAt || '') || (b.createdAt || '').localeCompare(a.createdAt || '');
    })[0];
    return latest?.projectId || null;
  })();
  const selected = (requestedProjectId && projects.find(item => item.id === requestedProjectId))
    || (latestUpdatedProjectId && projects.find(item => item.id === latestUpdatedProjectId))
    || projects[0] || null;
  const decorate = record => {
    const project = projects.find(item => item.id === record.projectId);
    const competition = (data.sportCompetitions || []).find(item => item.id === record.competitionId);
    const likes = (data.sportRecordLikes || []).filter(item => item.recordId === record.id);
    const dislikes = (data.sportRecordDislikes || []).filter(item => item.recordId === record.id);
    return {
      ...record,
      userName: nameOf(record.userId),
      projectName: project?.name || null,
      unit: project?.unit || '',
      competitionName: competition?.name || null,
      likeCount: likes.length,
      likedByMe: likes.some(item => item.userId === user.id),
      dislikeCount: dislikes.length,
      dislikedByMe: dislikes.some(item => item.userId === user.id)
    };
  };
  const activeStudents = data.users.filter(item => item.role === 'STUDENT' && item.status === 'ACTIVE');
  const weekly = projects.map(project => {
    const rows = allRecords
      .filter(item => item.projectId === project.id && isThisWeek(item))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt))
      .map(decorate);
    return {
      id: project.id,
      name: project.name,
      unit: project.unit,
      isPersonal: project.isPersonal,
      ownerName: project.ownerName,
      weekStart,
      today,
      recordCount: rows.length,
      participantCount: new Set(rows.map(item => item.userId)).size,
      records: rows
    };
  });
  const bestRankingFor = (project, viewerId) => {
    const rows = activeStudents.map(student => {
      const values = allRecords
        .filter(item => item.projectId === project.id && item.userId === student.id)
        .map(item => Number(item.value))
        .filter(Number.isFinite);
      if (!values.length) return null;
      return {
        userId: student.id,
        userName: student.displayName,
        value: project.higherIsBetter ? Math.max(...values) : Math.min(...values),
        isSelf: student.id === viewerId
      };
    }).filter(Boolean);
    return sportRanked(rows, project.higherIsBetter);
  };
  const latestRankingFor = (project, viewerId) => {
    const rows = activeStudents.map(student => {
      const latest = allRecords
        .filter(item => item.projectId === project.id && item.userId === student.id)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt))[0];
      const value = Number(latest?.value);
      if (!latest || !Number.isFinite(value)) return null;
      return {
        userId: student.id,
        userName: student.displayName,
        value,
        occurredAt: latest.occurredAt,
        isSelf: student.id === viewerId
      };
    }).filter(Boolean);
    return sportRanked(rows, project.higherIsBetter);
  };
  const partnerFeed = user.role === 'ADMIN' ? [] : allRecords
    .filter(item => item.userId !== user.id && activeStudents.some(student => student.id === item.userId))
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5)
    .map(item => {
      const record = decorate(item);
      return {
        id: record.id,
        userId: record.userId,
        userName: record.userName,
        projectId: record.projectId,
        projectName: record.projectName,
        value: record.value,
        unit: record.unit,
        occurredAt: record.occurredAt,
        source: record.source,
        competitionName: record.competitionName,
        note: record.note,
        likeCount: record.likeCount,
        likedByMe: record.likedByMe,
        dislikeCount: record.dislikeCount,
        dislikedByMe: record.dislikedByMe
      };
    });
  const records = allRecords
    .filter(record => user.role === 'ADMIN' || record.userId === user.id)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt))
    .map(decorate);
  const competitions = (data.sportCompetitions || [])
    .filter(item => visibleProjectIds.has(item.projectId))
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt))
    .map(competition => {
      const project = projects.find(item => item.id === competition.projectId);
      const ranked = sportRanked(allRecords.filter(item => item.competitionId === competition.id && item.projectId === competition.projectId).map(decorate), project.higherIsBetter);
      return {
        ...competition,
        projectName: project.name,
        unit: project.unit,
        higherIsBetter: project.higherIsBetter,
        participantCount: ranked.length,
        top3: ranked.slice(0, 3),
        results: user.role === 'ADMIN' ? ranked : undefined,
        my: analysisUserId ? ranked.find(item => item.userId === analysisUserId) || null : null
      };
    });
  const month = today.slice(0, 7);
  const isThisMonth = record => record.occurredAt.slice(0, 7) === month && record.occurredAt <= today;
  const monthlyRefreshFor = studentId => {
    const byProject = {};
    let count = 0;
    projects.forEach(project => {
      const rows = allRecords
        .filter(item => item.projectId === project.id && item.userId === studentId)
        .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.createdAt.localeCompare(b.createdAt));
      let best = null;
      rows.forEach(record => {
        const value = Number(record.value);
        const improved = best == null || (project.higherIsBetter ? value > best : value < best);
        if (!improved) return;
        best = value;
        if (!isThisMonth(record)) return;
        count += 1;
        byProject[project.id] = (byProject[project.id] || 0) + 1;
      });
    });
    return { count, byProject };
  };
  const monthlyActivity = activeStudents.map(student => {
    const rows = allRecords
      .filter(item => item.userId === student.id && isThisMonth(item))
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt))
      .map(decorate);
    const refresh = monthlyRefreshFor(student.id);
    return {
      userId: student.id,
      displayName: student.displayName,
      avatarColor: student.avatarColor,
      isSelf: student.id === user.id,
      recordCount: rows.length,
      projectCount: new Set(rows.map(item => item.projectId)).size,
      refreshCount: refresh.count,
      refreshByProject: refresh.byProject,
      records: rows.map(item => ({
        id: item.id,
        projectId: item.projectId,
        projectName: item.projectName,
        unit: item.unit,
        value: item.value,
        occurredAt: item.occurredAt,
        source: item.source,
        competitionName: item.competitionName,
        note: item.note,
        likeCount: item.likeCount,
        likedByMe: item.likedByMe,
        dislikeCount: item.dislikeCount,
        dislikedByMe: item.dislikedByMe
      }))
    };
  });
  const monthlyRanking = monthlyActivity
    .slice()
    .sort((a, b) => b.refreshCount - a.refreshCount || b.recordCount - a.recordCount || a.displayName.localeCompare(b.displayName, 'zh-Hans-CN'));
  let refreshRank = 0;
  let previousRefreshCount = null;
  const monthlyLeaderboard = monthlyRanking.map((item, index) => {
    if (index === 0 || item.refreshCount !== previousRefreshCount) refreshRank = index + 1;
    previousRefreshCount = item.refreshCount;
    return { userId: item.userId, displayName: item.displayName, avatarColor: item.avatarColor, isSelf: item.isSelf, refreshCount: item.refreshCount, recordCount: item.recordCount, rank: refreshRank };
  });
  const highlightUserId = analysisUserId || user.id;
  const bestStrongholds = projects.map(project => {
    const ranking = bestRankingFor(project, highlightUserId);
    const mine = ranking.find(item => item.isSelf);
    if (!mine || mine.rank !== 1) return null;
    const runnerUp = ranking.find(item => item.rank === 2) || null;
    return {
      projectId: project.id,
      name: project.name,
      unit: project.unit,
      value: mine.value,
      rank: mine.rank,
      participantCount: ranking.length,
      runnerUp: runnerUp ? { userId: runnerUp.userId, userName: runnerUp.userName, value: runnerUp.value } : null
    };
  }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
  const latestRunnersUp = projects.map(project => {
    const ranking = latestRankingFor(project, highlightUserId);
    const mine = ranking.find(item => item.isSelf);
    if (!mine || mine.rank !== 2) return null;
    const leader = ranking.find(item => item.rank === 1) || null;
    return {
      projectId: project.id,
      name: project.name,
      unit: project.unit,
      value: mine.value,
      occurredAt: mine.occurredAt,
      rank: mine.rank,
      participantCount: ranking.length,
      leader: leader ? { userId: leader.userId, userName: leader.userName, value: leader.value, occurredAt: leader.occurredAt } : null
    };
  }).filter(Boolean).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  const medalItems = competitions
    .filter(item => item.my && item.my.rank <= 3)
    .map(item => ({ competitionId: item.id, name: item.name, occurredAt: item.occurredAt, projectName: item.projectName, unit: item.unit, value: item.my.value, rank: item.my.rank }));
  const competitionMedals = {
    counts: {
      first: medalItems.filter(item => item.rank === 1).length,
      second: medalItems.filter(item => item.rank === 2).length,
      third: medalItems.filter(item => item.rank === 3).length
    },
    items: medalItems
  };
  let analysis = null;
  if (selected && analysisUserId) {
    const mine = allRecords
      .filter(item => item.projectId === selected.id && item.userId === analysisUserId)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.createdAt.localeCompare(b.createdAt))
      .map(decorate);
    const values = mine.map(item => item.value);
    const first = values[0] ?? null;
    const last = values.at(-1) ?? null;
    const bestRanking = bestRankingFor(selected, analysisUserId);
    const competitionRanks = competitions
      .filter(item => item.projectId === selected.id && item.my)
      .map(item => ({ competitionId: item.id, name: item.name, occurredAt: item.occurredAt, value: item.my.value, rank: item.my.rank }));
    const competitionBest = competitionRanks.length
      ? competitionRanks.reduce((best, item) => item.rank < best.rank || (item.rank === best.rank && item.occurredAt > best.occurredAt) ? item : best)
      : null;
    analysis = {
      project: selected,
      records: mine,
      first,
      last,
      best: values.length ? (selected.higherIsBetter ? Math.max(...values) : Math.min(...values)) : null,
      change: first != null && last != null ? round1((last - first) * (selected.higherIsBetter ? 1 : -1)) : null,
      bestRanking,
      myBestRank: bestRanking.find(item => item.userId === analysisUserId)?.rank ?? null,
      competitionBest,
      competitionBestRank: competitionBest?.rank ?? null,
      competitions: competitions.filter(item => item.projectId === selected.id).map(item => ({ id: item.id, name: item.name, occurredAt: item.occurredAt, note: item.note, participantCount: item.participantCount, top3: item.top3, my: item.my }))
    };
  }
  return {
    projects,
    records,
    competitions,
    analysis,
    weekly: { weekStart, today, projects: weekly },
    bestStrongholds,
    latestRunnersUp,
    competitionMedals,
    monthly: { month, mine: monthlyActivity.find(item => item.isSelf) || null, leaderboard: monthlyLeaderboard, activity: monthlyActivity },
    partnerFeed,
    targetUser: analysisUserId ? publicUser(data.users.find(item => item.id === analysisUserId)) : null,
    students: user.role === 'ADMIN' ? activeStudents.map(publicUser) : []
  };
}

export function buildSportRefreshRecords(data, viewer, targetUserId, requestedMonth = null) {
  const shanghaiDay = value => new Date(new Date(value).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const today = shanghaiDay(new Date());
  const month = /^\d{4}-\d{2}$/.test(String(requestedMonth || '')) ? String(requestedMonth) : today.slice(0, 7);
  const student = (data.users || []).find(item => item.id === targetUserId && item.role === 'STUDENT' && item.status === 'ACTIVE');
  if (!student) return null;
  const nameOf = id => (data.users || []).find(item => item.id === id)?.displayName || null;
  const competitions = data.sportCompetitions || [];
  const records = [];
  (data.sportProjects || []).filter(project => sportProjectVisibleTo(project, viewer)).forEach(project => {
    let best = null;
    (data.sportRecords || [])
      .filter(item => item.projectId === project.id && item.userId === student.id)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.createdAt.localeCompare(b.createdAt))
      .forEach(record => {
        const value = Number(record.value);
        if (!Number.isFinite(value)) return;
        const improved = best == null || (project.higherIsBetter ? value > best : value < best);
        if (!improved) return;
        const previousBest = best;
        best = value;
        if (record.occurredAt.slice(0, 7) !== month || record.occurredAt > today) return;
        const competition = competitions.find(item => item.id === record.competitionId);
        records.push({
          id: record.id,
          userId: student.id,
          userName: student.displayName,
          avatarColor: student.avatarColor,
          projectId: project.id,
          projectName: project.name,
          unit: project.unit || '',
          higherIsBetter: Boolean(project.higherIsBetter),
          value: round1(value),
          previousBest: previousBest == null ? null : round1(previousBest),
          improvement: previousBest == null ? null : round1(Math.abs(value - previousBest)),
          occurredAt: record.occurredAt,
          createdAt: record.createdAt,
          source: record.source,
          competitionId: record.competitionId || null,
          competitionName: competition?.name || null,
          note: record.note || '',
          createdByName: nameOf(record.createdBy)
        });
      });
  });
  records.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt));
  return {
    month,
    today,
    user: publicUser(student),
    refreshCount: records.length,
    projectCount: new Set(records.map(item => item.projectId)).size,
    records
  };
}
