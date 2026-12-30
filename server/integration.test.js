import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';
import { Store } from './store.js';
import { createSeedData } from './seed.js';
import { weekStartTime } from './services.js';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';

async function startServer(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tongchuang-test-'));
  const app = await createApp({ dataDirectory: directory });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive: true, force: true }); });
  return { base, app };
}

async function request(base, route, { token, ...options } = {}) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const response = await fetch(`${base}${route}`, { ...options, headers });
  const payload = await response.json().catch(() => null);
  return { status: response.status, body: payload, response };
}

async function login(base, account, password) {
  const result = await request(base, '/api/auth/login', { method: 'POST', body: { account, password } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.data.token;
}

test('端到端：权限、成绩申请审核、去重 PDF、偏好和 AI 复核', { timeout: 30000 }, async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const webStudentLogin = await request(base, '/api/auth/login', { method: 'POST', body: { account: 'wangsy', password: '1', portal: 'web' } });
  assert.equal(webStudentLogin.status, 403);
  assert.equal(webStudentLogin.body.error.code, 'ADMIN_WEB_ONLY');
  const webAdminLogin = await request(base, '/api/auth/login', { method: 'POST', body: { account: 'admin', password: 'Admin@2026', portal: 'web' } });
  assert.equal(webAdminLogin.status, 200, JSON.stringify(webAdminLogin.body));
  assert.equal(webAdminLogin.body.data.user.role, 'ADMIN');
  const webStudentMe = await request(base, '/api/auth/me', { token: student, headers: { 'X-Web-Portal': '1' } });
  assert.equal(webStudentMe.status, 403);
  assert.equal(webStudentMe.body.error.code, 'ADMIN_WEB_ONLY');
  const webAdminMe = await request(base, '/api/auth/me', { token: admin, headers: { 'X-Web-Portal': '1' } });
  assert.equal(webAdminMe.status, 200);
  const miniStudentMe = await request(base, '/api/auth/me', { token: student });
  assert.equal(miniStudentMe.status, 200);

  const forbidden = await request(base, '/api/admin/overview', { token: student });
  assert.equal(forbidden.status, 403);
  const dashboard = await request(base, '/api/dashboard', { token: student });
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.data.subjects.find(item => item.code === 'MATH').current, 91);
  assert.equal(dashboard.body.data.weekly.previousGap, dashboard.body.data.weekly.currentGap);
  const burnDown = dashboard.body.data.burnDown;
  assert.ok(dashboard.body.data.gapTrend);
  assert.ok(burnDown);
  assert.equal(burnDown.totalWeeks, 9);
  assert.equal(burnDown.startWeek, '2026-11-20');
  assert.equal(burnDown.points.length, 9);
  assert.equal(burnDown.points[0].type, 'START');
  assert.equal(burnDown.points[0].percent, 0);
  assert.equal(burnDown.points.at(-1).isExamWeek, true);
  assert.equal(burnDown.points.at(-1).gap, 0);
  assert.ok(burnDown.points.every((point, index, list) => index === 0 || point.gap <= list[index - 1].gap));
  assert.ok(burnDown.points.some(point => point.actualGap != null));
  assert.ok(burnDown.points.filter(point => point.actualPercent != null).every(point => point.actualPercent >= 0 && point.actualPercent <= 100));
  assert.ok(burnDown.points.filter(point => point.actualGap != null).every(point => new Date(point.weekStart) <= new Date(dashboard.body.data.generatedAt)));
  assert.equal(dashboard.body.data.actions[0].tags.includes('GAP_RATIO_LOW') || dashboard.body.data.actions[0].tags.includes('BEHIND_PLAN'), true);
  const overview = await request(base, '/api/admin/overview', { token: admin });
  assert.equal(overview.status, 200);
  const gapTrend = overview.body.data.gapTrend;
  assert.ok(gapTrend);
  assert.equal(gapTrend.students.length, 3);
  assert.equal(gapTrend.totalWeeks, 9);
  assert.equal(gapTrend.weeks.length, 9);
  assert.equal(gapTrend.weeks[0].percent, 0);
  assert.equal(gapTrend.weeks.at(-1).percent, 100);
  assert.equal(gapTrend.weeks[0].type, 'START');
  assert.equal(gapTrend.weeks.at(-1).isExamWeek, true);
  assert.equal(gapTrend.days.length, gapTrend.reference.length);
  assert.ok(gapTrend.students.every(student => student.points.length === gapTrend.days.length));
  assert.equal(gapTrend.reference.at(-1).percent, 100);
  assert.equal(gapTrend.reference.find(point => point.date === gapTrend.planStart).percent, 0);
  assert.ok(gapTrend.students.every(student => {
    const actual = student.points.filter(point => point.percent != null);
    return actual.every((point, index, list) => index === 0 || point.percent >= list[index - 1].percent);
  }));

  const requestResult = await request(base, '/api/score-requests', { token: student, method: 'POST', body: { subjectId: 'sub_math', score: 90, source: 'PRACTICE', occurredAt: '2026-11-19', note: '集成测试成绩' } });

  assert.equal(requestResult.status, 201, JSON.stringify(requestResult.body));
  assert.equal(requestResult.body.data.status, 'APPROVED');
  const afterPost = await request(base, '/api/dashboard', { token: student });
  assert.equal(afterPost.body.data.subjects.find(item => item.code === 'MATH').current, 90);
  const duplicateReview = await request(base, `/api/score-requests/${requestResult.body.data.id}/review`, { token: admin, method: 'POST', body: { decision: 'APPROVE' } });
  assert.equal(duplicateReview.status, 409);

  const available = await request(base, '/api/practice/available', { token: student, method: 'POST', body: { subjectId: 'sub_math' } });
  assert.equal(available.body.data.count, 12);
  const first = await request(base, '/api/practice/generate', { token: student, method: 'POST', body: { subjectId: 'sub_math', count: 3 } });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.data.status, 'SUCCESS');
  const second = await request(base, '/api/practice/generate', { token: student, method: 'POST', body: { subjectId: 'sub_math', count: 3 } });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  const firstIds = new Set(first.body.data.questionIds.map(id => app.locals.store.data.questions.find(q => q.id === id).canonicalId));
  const secondIds = second.body.data.questionIds.map(id => app.locals.store.data.questions.find(q => q.id === id).canonicalId);
  assert.equal(secondIds.some(id => firstIds.has(id)), false);
  const download = await fetch(`${base}${first.body.data.downloadUrl}`, { headers: { Authorization: `Bearer ${student}` } });
  assert.equal(download.status, 200);
  assert.equal((await download.arrayBuffer()).byteLength > 1000, true);

  await request(base, '/api/me/preferences', { token: student, method: 'PATCH', body: { showAbsoluteScores: false } });
  const comparison = await request(base, '/api/peer-comparison?subjectId=sub_math', { token: student });
  const other = comparison.body.data.rows.find(row => !row.isSelf);
  assert.equal(other.score, null);
  assert.equal(other.fullScore, null);

  const form = new FormData();
  form.append('files', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'answer.png');
  form.append('subjectId', 'sub_math'); form.append('source', 'PRACTICE'); form.append('occurredAt', '2026-11-19');
  const uploaded = await request(base, '/api/exams', { token: student, method: 'POST', body: form });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  const examId = uploaded.body.data.id;
  const confirmed = await request(base, `/api/exams/${examId}/confirm`, { token: student, method: 'POST' });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.equal(confirmed.body.data.status, 'REVIEW_PENDING');
  const reviewItems = confirmed.body.data.items.map(item => ({ id: item.id, reviewedScore: item.suggestedScore, reviewReason: '' }));
  const reviewed = await request(base, `/api/exams/${examId}/review`, { token: admin, method: 'POST', body: { reason: '集成测试逐题复核', items: reviewItems } });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
  assert.equal(reviewed.body.data.exam.status, 'POSTED');
  const postedAgain = await request(base, `/api/exams/${examId}/review`, { token: admin, method: 'POST', body: { items: reviewItems } });
  assert.equal(postedAgain.status, 409);
});

test('并发组卷不重复，题量不足不偷补，其他用户历史独立', { timeout: 30000 }, async t => {
  const { base, app } = await startServer(t);
  const firstUser = await login(base, 'wangsy', '1');
  const secondUser = await login(base, 'zhangxy', '1');
  const generate = token => request(base, '/api/practice/generate', { token, method: 'POST', body: { subjectId: 'sub_math', count: 6 } });
  const [left, right] = await Promise.all([generate(firstUser), generate(firstUser)]);
  assert.equal(left.status, 201, JSON.stringify(left.body));
  assert.equal(right.status, 201, JSON.stringify(right.body));
  const canonical = id => app.locals.store.data.questions.find(question => question.id === id).canonicalId;
  const leftIds = new Set(left.body.data.questionIds.map(canonical));
  assert.equal(right.body.data.questionIds.map(canonical).some(id => leftIds.has(id)), false);
  const insufficient = await request(base, '/api/practice/generate', { token: firstUser, method: 'POST', body: { subjectId: 'sub_math', count: 1 } });
  assert.equal(insufficient.status, 409);
  assert.equal(insufficient.body.error.details.available, 0);
  const independent = await request(base, '/api/practice/generate', { token: secondUser, method: 'POST', body: { subjectId: 'sub_math', count: 6 } });
  assert.equal(independent.status, 201);
  assert.equal(independent.body.data.questionIds.map(canonical).some(id => leftIds.has(id)), true);
});

test('同伴错题互助支持文字/语音思路和小红花', async t => {
  const { base } = await startServer(t);
  const wang = await login(base, 'wangsy', '1');
  const zhang = await login(base, 'zhangxy', '1');
  const peerWrong = await request(base, '/api/peer-wrong-questions', { token: wang });
  assert.equal(peerWrong.status, 200);
  const target = peerWrong.body.data.find(item => item.ownerId === 'user_zhang');
  assert.ok(target);
  const ownWrong = await request(base, '/api/wrong-questions', { token: wang });
  const ownHelp = await request(base, `/api/wrong-questions/${ownWrong.body.data[0].id}/helps`, { token: wang, method: 'POST', body: { content: '不能帮助自己' } });
  assert.equal(ownHelp.status, 400);
  const help = await request(base, `/api/wrong-questions/${target.id}/helps`, { token: wang, method: 'POST', body: { content: '先比较形容词原级，再看句中有没有 than。', inputMode: 'VOICE' } });
  assert.equal(help.status, 201);
  assert.equal(help.body.data.inputMode, 'VOICE');
  const received = await request(base, '/api/wrong-helps', { token: zhang });
  assert.equal(received.status, 200);
  const targetHelp = received.body.data.find(item => item.id === help.body.data.id);
  assert.equal(targetHelp.wrong.ownerId, 'user_zhang');
  const flower = await request(base, `/api/wrong-helps/${targetHelp.id}/flowers`, { token: zhang, method: 'POST' });
  assert.equal(flower.status, 200);
  assert.equal(flower.body.data.flowerCount, 1);
  assert.equal(flower.body.data.likedByMe, true);
  const helperView = await request(base, '/api/wrong-helps', { token: wang });
  assert.equal(helperView.body.data.find(item => item.id === targetHelp.id).flowerCount, 1);
});

test('PDF 试卷解析、切题和答案预填', { timeout: 20000 }, async t => {
  const { base } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const chunks = [];
  const doc = new PDFDocument({ margin: 50 });
  doc.on('data', chunk => chunks.push(chunk));
  const finished = new Promise(resolve => doc.on('end', resolve));
  doc.font('Helvetica').fontSize(14).text('Autumn Stage Test');
  doc.moveDown().fontSize(11);
  doc.text('1. Solve the equation x + 1 = 2.');
  doc.text('A. 0');
  doc.text('B. 1');
  doc.text('C. 2');
  doc.text('D. 3');
  doc.moveDown();
  doc.text('2. Find the area of a triangle with base 4 and height 3.');
  doc.moveDown();
  doc.text('3. Explain why the angles in a triangle sum to 180 degrees.');
  doc.moveDown();
  doc.text('Answer key:');
  doc.text('1. B');
  doc.text('2. 6');
  doc.text('3. Triangle angle sum theorem.');
  doc.end();
  await finished;
  const form = new FormData();
  form.append('file', new Blob([Buffer.concat(chunks)], { type: 'application/pdf' }), 'stage.pdf');
  form.append('subjectId', 'sub_math');
  form.append('source', 'Autumn Stage Test');
  const result = await request(base, '/api/questions/parse-pdf', { token: admin, method: 'POST', body: form });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const data = result.body.data;
  assert.equal(data.pageCount, 1);
  assert.equal(data.questions.length, 3);
  assert.equal(data.questions[0].options.length, 4);
  assert.equal(data.questions[0].answer, 'B');
  assert.equal(data.questions[1].answer, '6');
  assert.equal(data.questions.every(item => item.subItemId && item.type && item.fullScore > 0), true);
});

test('首页必做任务排除已过期任务且保留未过期口径', async t => {
  const { base, app } = await startServer(t);
  const student = await login(base, 'wangsy', '1');
  const day = 86400000;
  const iso = offset => new Date(Date.now() + offset).toISOString();
  const weekStart = weekStartTime();
  const thisWeekExpired = Math.max(weekStart + 60000, Date.now() - 3600000);
  const task = (id, overrides) => ({
    id, kind: 'PUBLIC', ownerId: 'user_admin', subjectId: 'sub_math', topicId: null,
    subItemIds: [], note: id, deadline: iso(day), recipients: ['user_wang'], files: [],
    createdBy: 'user_admin', createdAt: iso(-day), ...overrides
  });
  app.locals.store.data.tasks.push(
    task('task_own_personal', { kind: 'PERSONAL', ownerId: 'user_wang', createdBy: 'user_wang', note: '自己的个人任务' }),
    task('task_own_expired', { kind: 'PERSONAL', ownerId: 'user_wang', createdBy: 'user_wang', deadline: iso(-day), note: '自己已过期的个人任务' }),
    task('task_peer_active', { kind: 'PERSONAL', ownerId: 'user_zhang', createdBy: 'user_zhang', note: '同伴的个人任务' }),
    task('task_peer_expired', { kind: 'PERSONAL', ownerId: 'user_zhang', createdBy: 'user_zhang', deadline: new Date(weekStart - day).toISOString(), note: '同伴上周已过期个人任务' }),
    task('task_peer_expired_this_week', { kind: 'PERSONAL', ownerId: 'user_zhang', createdBy: 'user_zhang', deadline: new Date(thisWeekExpired).toISOString(), note: '同伴本周已过期个人任务' }),
    task('task_public_expired', { deadline: iso(-day), note: '已过期公共任务' }),
    task('task_public_done', { note: '已完成公共任务' }),
    task('task_no_deadline', { deadline: null, topicId: 'topic_demo', note: '专题任务' })
  );
  app.locals.store.data.taskStatuses ||= [];
  app.locals.store.data.taskStatuses.push({
    taskId: 'task_public_done', userId: 'user_wang', percent: 100, status: 'DONE',
    updatedAt: iso(-day / 2), completedAt: iso(-day / 2)
  });

  const taskPage = await request(base, '/api/tasks', { token: student });
  assert.equal(taskPage.status, 200);
  const visibleIds = taskPage.body.data.map(item => item.id);
  assert.ok(visibleIds.includes('task_own_personal'));
  assert.ok(visibleIds.includes('task_own_expired'));
  assert.ok(visibleIds.includes('task_peer_active'));
  assert.ok(visibleIds.includes('task_peer_expired_this_week'));
  assert.ok(visibleIds.includes('task_peer_expired'));
  assert.ok(visibleIds.includes('task_public_expired'));
  assert.ok(visibleIds.includes('task_no_deadline'));

  const dashboard = await request(base, '/api/dashboard', { token: student });
  assert.equal(dashboard.status, 200);
  const mustIds = dashboard.body.data.mustTasks.map(item => item.id);
  assert.ok(mustIds.includes('task_own_personal'), JSON.stringify(mustIds));
  assert.ok(mustIds.includes('task_peer_active'), JSON.stringify(mustIds));
  assert.ok(mustIds.includes('task_no_deadline'), JSON.stringify(mustIds));
  assert.equal(mustIds.includes('task_own_expired'), false);
  assert.equal(mustIds.includes('task_public_expired'), false);
  assert.equal(mustIds.includes('task_public_done'), false);
  assert.equal(mustIds.includes('task_peer_expired'), false);
  assert.equal(mustIds.includes('task_peer_expired_this_week'), thisWeekExpired >= Date.now());
});

test('体育板块：项目、成绩、比赛排名与个人项目权限', async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const projectResult = await request(base, '/api/sports/projects', { token: admin, method: 'POST', body: { name: '测试跳绳', unit: '次', higherIsBetter: true } });
  assert.equal(projectResult.status, 201, JSON.stringify(projectResult.body));
  const projectId = projectResult.body.data.id;
  assert.equal(projectResult.body.data.ownerId, null);

  const first = await request(base, '/api/sports/records', { token: student, method: 'POST', body: { projectId, value: 100, occurredAt: '2026-12-01', note: '第一次' } });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const second = await request(base, '/api/sports/records', { token: student, method: 'POST', body: { projectId, value: 120, occurredAt: '2026-12-04', note: '第二次' } });
  assert.equal(second.status, 201, JSON.stringify(second.body));

  const competitionResult = await request(base, '/api/sports/competitions', { token: admin, method: 'POST', body: { name: '测试跳绳赛', projectId, occurredAt: '2026-12-06', note: '按次数排名' } });
  assert.equal(competitionResult.status, 201, JSON.stringify(competitionResult.body));
  const competitionId = competitionResult.body.data.id;

  const forbiddenCompetition = await request(base, '/api/sports/competitions', { token: student, method: 'POST', body: { name: '学生不能发起', projectId, occurredAt: '2026-12-06' } });
  assert.equal(forbiddenCompetition.status, 403);
  const forbiddenResults = await request(base, `/api/sports/competitions/${competitionId}/results`, { token: student, method: 'POST', body: { results: [] } });
  assert.equal(forbiddenResults.status, 403);

  const saved = await request(base, `/api/sports/competitions/${competitionId}/results`, { token: admin, method: 'POST', body: { results: [
    { userId: 'user_wang', value: 130 },
    { userId: 'user_zhang', value: 150 },
    { userId: 'user_zhu', value: 140 }
  ] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data.saved, 3);

  const overview = await request(base, `/api/sports/overview?projectId=${projectId}`, { token: student });
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  const analysis = overview.body.data.analysis;
  assert.equal(analysis.first, 100);
  assert.equal(analysis.last, 130);
  assert.equal(analysis.best, 130);
  assert.equal(analysis.change, 30);
  assert.deepEqual(analysis.records.map(item => item.value), [100, 120, 130]);
  assert.equal(analysis.competitions[0].top3.map(item => item.userId).join(','), 'user_zhang,user_zhu,user_wang');
  assert.deepEqual(analysis.competitions[0].top3.map(item => item.rank), [1, 2, 3]);
  assert.equal(analysis.competitions[0].my.rank, 3);

  const strongholds = overview.body.data.bestStrongholds.filter(item => item.projectId === projectId);
  assert.equal(strongholds.length, 0);
  assert.equal(analysis.myBestRank, 3);
  assert.equal(overview.body.data.competitionMedals.counts.third, 1);
  assert.equal(overview.body.data.monthly.mine.refreshByProject[projectId], 3);
  assert.ok(overview.body.data.monthly.mine.refreshCount >= 3);
  assert.equal(overview.body.data.monthly.leaderboard.find(item => item.userId === 'user_wang').rank, 1);
  assert.ok(overview.body.data.monthly.activity.find(item => item.userId === 'user_wang').projectCount >= 1);

  const refreshes = await request(base, '/api/sports/monthly-refreshes/user_wang?month=2026-12', { token: student });
  assert.equal(refreshes.status, 200, JSON.stringify(refreshes.body));
  const refreshRows = refreshes.body.data.records;
  assert.equal(refreshes.body.data.month, '2026-12');
  assert.equal(refreshes.body.data.user.id, 'user_wang');
  assert.equal(refreshes.body.data.refreshCount, refreshRows.length);
  assert.equal(refreshes.body.data.refreshCount, overview.body.data.monthly.mine.refreshCount);
  assert.ok(refreshRows.every((item, index) => index === 0 || refreshRows[index - 1].occurredAt >= item.occurredAt), '刷新记录按日期倒序');
  const ropeRefreshes = refreshRows.filter(item => item.projectId === projectId);
  assert.deepEqual(ropeRefreshes.map(item => item.value), [130, 120, 100]);
  assert.deepEqual(ropeRefreshes.map(item => item.previousBest), [120, 100, null]);
  assert.deepEqual(ropeRefreshes.map(item => item.improvement), [10, 20, null]);
  assert.equal(ropeRefreshes[0].source, 'COMPETITION');
  assert.equal(ropeRefreshes[0].competitionName, '测试跳绳赛');
  assert.equal(ropeRefreshes[2].note, '第一次');

  const highlightProject = await request(base, '/api/sports/projects', { token: admin, method: 'POST', body: { name: '测试亮点项目', unit: '次', higherIsBetter: true } });
  assert.equal(highlightProject.status, 201, JSON.stringify(highlightProject.body));
  const highlightId = highlightProject.body.data.id;
  await request(base, '/api/sports/records', { token: student, method: 'POST', body: { projectId: highlightId, value: 160, occurredAt: '2026-12-08' } });
  await request(base, '/api/sports/records', { token: student, method: 'POST', body: { projectId: highlightId, value: 130, occurredAt: '2026-12-12' } });
  await request(base, '/api/sports/records', { token: peer, method: 'POST', body: { projectId: highlightId, value: 150, occurredAt: '2026-12-10' } });
  const highlightOverview = await request(base, `/api/sports/overview?projectId=${highlightId}`, { token: student });
  assert.equal(highlightOverview.status, 200, JSON.stringify(highlightOverview.body));
  const highlightBest = highlightOverview.body.data.bestStrongholds.find(item => item.projectId === highlightId);
  assert.equal(highlightBest.rank, 1);
  assert.equal(highlightBest.runnerUp.userId, 'user_zhang');
  const highlightLatest = highlightOverview.body.data.latestRunnersUp.find(item => item.projectId === highlightId);
  assert.equal(highlightLatest.rank, 2);
  assert.equal(highlightLatest.leader.userId, 'user_zhang');

  const highlightRefreshes = await request(base, '/api/sports/monthly-refreshes/user_wang?month=2026-12', { token: student });
  assert.equal(highlightRefreshes.status, 200, JSON.stringify(highlightRefreshes.body));
  const highlightRows = highlightRefreshes.body.data.records.filter(item => item.projectId === highlightId);
  assert.deepEqual(highlightRows.map(item => item.value), [160], '退步记录不计入刷新');
  assert.equal(highlightRows[0].previousBest, null);
  assert.equal(highlightRows[0].improvement, null);

  const personal = await request(base, '/api/sports/projects', { token: student, method: 'POST', body: { name: '我的平板支撑', unit: '秒', higherIsBetter: true } });
  assert.equal(personal.status, 201, JSON.stringify(personal.body));
  assert.equal(personal.body.data.ownerId, 'user_wang');
  const personalId = personal.body.data.id;
  const myOverview = await request(base, '/api/sports/overview', { token: student });
  assert.ok(myOverview.body.data.projects.some(item => item.id === personalId));
  const peerOverview = await request(base, '/api/sports/overview', { token: peer });
  assert.equal(peerOverview.body.data.projects.some(item => item.id === personalId), false);
  const forbiddenRecord = await request(base, '/api/sports/records', { token: peer, method: 'POST', body: { projectId: personalId, value: 30, occurredAt: '2026-12-06' } });
  assert.equal(forbiddenRecord.status, 404);

  const personalRecord = await request(base, '/api/sports/records', { token: student, method: 'POST', body: { projectId: personalId, value: 45, occurredAt: '2026-12-11', note: '个人项目记录' } });
  assert.equal(personalRecord.status, 201, JSON.stringify(personalRecord.body));
  const ownRefreshes = await request(base, '/api/sports/monthly-refreshes/user_wang?month=2026-12', { token: student });
  assert.equal(ownRefreshes.status, 200, JSON.stringify(ownRefreshes.body));
  assert.ok(ownRefreshes.body.data.records.some(item => item.projectId === personalId));
  const peerRefreshes = await request(base, '/api/sports/monthly-refreshes/user_wang?month=2026-12', { token: peer });
  assert.equal(peerRefreshes.status, 200, JSON.stringify(peerRefreshes.body));
  assert.equal(peerRefreshes.body.data.records.some(item => item.projectId === personalId), false, '同伴不可见他人的个人项目刷新记录');
  const adminRefreshes = await request(base, '/api/sports/monthly-refreshes/user_wang?month=2026-12', { token: admin });
  assert.equal(adminRefreshes.status, 200, JSON.stringify(adminRefreshes.body));
  assert.equal(adminRefreshes.body.data.records.some(item => item.projectId === personalId), true);
  const emptyMonth = await request(base, '/api/sports/monthly-refreshes/user_wang?month=2026-11', { token: student });
  assert.equal(emptyMonth.status, 200, JSON.stringify(emptyMonth.body));
  assert.equal(emptyMonth.body.data.records.length, 0);
  const missingMember = await request(base, '/api/sports/monthly-refreshes/user_unknown', { token: student });
  assert.equal(missingMember.status, 404);

  const adminOverview = await request(base, `/api/sports/overview?projectId=${projectId}&userId=user_wang`, { token: admin });
  assert.equal(adminOverview.status, 200, JSON.stringify(adminOverview.body));
  assert.equal(adminOverview.body.data.targetUser.id, 'user_wang');
  assert.ok(adminOverview.body.data.competitions[0].results.length >= 3);
  const actions = app.locals.store.data.auditLogs.map(item => item.action);
  assert.ok(actions.includes('SPORT_PROJECT_CREATED'));
  assert.ok(actions.includes('SPORT_RECORD_CREATED'));
  assert.ok(actions.includes('SPORT_COMPETITION_CREATED'));
  assert.ok(actions.includes('SPORT_COMPETITION_RESULTS_SAVED'));
});

test('体育项目删除：管理员可删任意项目，学生仅可删自己项目', async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const publicProject = await request(base, '/api/sports/projects', { token: admin, method: 'POST', body: { name: '测试公共项目', unit: '次' } });
  assert.equal(publicProject.status, 201, JSON.stringify(publicProject.body));
  const publicId = publicProject.body.data.id;
  const competition = await request(base, '/api/sports/competitions', { token: admin, method: 'POST', body: { name: '测试公共项目比赛', projectId: publicId, occurredAt: '2026-12-11' } });
  assert.equal(competition.status, 201, JSON.stringify(competition.body));

  const personalProject = await request(base, '/api/sports/projects', { token: student, method: 'POST', body: { name: '测试个人项目', unit: '秒', higherIsBetter: false } });
  assert.equal(personalProject.status, 201, JSON.stringify(personalProject.body));
  const personalId = personalProject.body.data.id;
  const savedRecord = await request(base, '/api/sports/records', { token: student, method: 'POST', body: { projectId: personalId, value: 30, occurredAt: '2026-12-11' } });
  assert.equal(savedRecord.status, 201, JSON.stringify(savedRecord.body));

  const forbiddenPublic = await request(base, `/api/sports/projects/${publicId}`, { token: student, method: 'DELETE' });
  assert.equal(forbiddenPublic.status, 403);
  const forbiddenPeer = await request(base, `/api/sports/projects/${personalId}`, { token: peer, method: 'DELETE' });
  assert.equal(forbiddenPeer.status, 403);

  const deletedPersonal = await request(base, `/api/sports/projects/${personalId}`, { token: student, method: 'DELETE' });
  assert.equal(deletedPersonal.status, 200, JSON.stringify(deletedPersonal.body));
  assert.equal(deletedPersonal.body.data.deleted, true);
  assert.equal(deletedPersonal.body.data.records, 1);
  const studentOverview = await request(base, '/api/sports/overview', { token: student });
  assert.equal(studentOverview.body.data.projects.some(item => item.id === personalId), false);
  assert.equal(app.locals.store.data.sportRecords.some(item => item.projectId === personalId), false);

  const deletedPublic = await request(base, `/api/sports/projects/${publicId}`, { token: admin, method: 'DELETE' });
  assert.equal(deletedPublic.status, 200, JSON.stringify(deletedPublic.body));
  assert.equal(deletedPublic.body.data.competitions, 1);
  assert.equal(app.locals.store.data.sportCompetitions.some(item => item.id === competition.body.data.id), false);
  const deletes = app.locals.store.data.auditLogs.filter(item => item.action === 'SPORT_PROJECT_DELETED');
  assert.equal(deletes.length, 2);
});

test('体育项目编辑：管理员可编辑任意项目，学生仅可编辑自己项目', async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const publicProject = await request(base, '/api/sports/projects', { token: admin, method: 'POST', body: { name: '测试公共项目', unit: '次' } });
  assert.equal(publicProject.status, 201, JSON.stringify(publicProject.body));
  const publicId = publicProject.body.data.id;
  const personalProject = await request(base, '/api/sports/projects', { token: student, method: 'POST', body: { name: '测试个人项目', unit: '次', higherIsBetter: true } });
  assert.equal(personalProject.status, 201, JSON.stringify(personalProject.body));
  const personalId = personalProject.body.data.id;

  const forbiddenPublic = await request(base, `/api/sports/projects/${publicId}`, { token: student, method: 'PUT', body: { name: '学生改公共项目', unit: '次', higherIsBetter: true } });
  assert.equal(forbiddenPublic.status, 403);
  const forbiddenPeer = await request(base, `/api/sports/projects/${personalId}`, { token: peer, method: 'PUT', body: { name: '同伴改个人项目', unit: '秒', higherIsBetter: false } });
  assert.equal(forbiddenPeer.status, 403);

  const updatedPersonal = await request(base, `/api/sports/projects/${personalId}`, { token: student, method: 'PUT', body: { name: '我的平板支撑', unit: '秒', higherIsBetter: false } });
  assert.equal(updatedPersonal.status, 200, JSON.stringify(updatedPersonal.body));
  assert.equal(updatedPersonal.body.data.name, '我的平板支撑');
  assert.equal(updatedPersonal.body.data.unit, '秒');
  assert.equal(updatedPersonal.body.data.higherIsBetter, false);

  const updatedPublic = await request(base, `/api/sports/projects/${publicId}`, { token: admin, method: 'PUT', body: { name: '公共跳绳', unit: '次', higherIsBetter: true } });
  assert.equal(updatedPublic.status, 200, JSON.stringify(updatedPublic.body));
  assert.equal(updatedPublic.body.data.name, '公共跳绳');

  const studentOverview = await request(base, `/api/sports/overview?projectId=${personalId}`, { token: student });
  const personal = studentOverview.body.data.projects.find(item => item.id === personalId);
  assert.equal(personal.name, '我的平板支撑');
  assert.equal(personal.unit, '秒');
  assert.equal(personal.higherIsBetter, false);
  const updates = app.locals.store.data.auditLogs.filter(item => item.action === 'SPORT_PROJECT_UPDATED');
  assert.equal(updates.length, 2);
});

test('体育本周成绩、个人最好排名与伙伴动态', async t => {
  const { base } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const weekdayIndex = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weekStart = new Date(Date.parse(`${today}T00:00:00Z`) - weekdayIndex * 86400000).toISOString().slice(0, 10);

  const project = await request(base, '/api/sports/projects', { token: admin, method: 'POST', body: { name: '本周跳绳', unit: '次', higherIsBetter: true } });
  assert.equal(project.status, 201, JSON.stringify(project.body));
  const projectId = project.body.data.id;
  for (const [token, value] of [[student, 120], [peer, 130]]) {
    const created = await request(base, '/api/sports/records', { token, method: 'POST', body: { projectId, value, occurredAt: today, note: '本周训练' } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
  }

  const competition = await request(base, '/api/sports/competitions', { token: admin, method: 'POST', body: { name: '本周跳绳赛', projectId, occurredAt: today } });
  assert.equal(competition.status, 201, JSON.stringify(competition.body));
  const saved = await request(base, `/api/sports/competitions/${competition.body.data.id}/results`, { token: admin, method: 'POST', body: { results: [
    { userId: 'user_wang', value: 140 },
    { userId: 'user_zhang', value: 150 },
    { userId: 'user_zhu', value: 130 }
  ] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  const adminOverview = await request(base, '/api/sports/overview', { token: admin });
  assert.equal(adminOverview.status, 200, JSON.stringify(adminOverview.body));
  assert.equal(adminOverview.body.data.weekly.weekStart, weekStart);
  const weeklyProject = adminOverview.body.data.weekly.projects.find(item => item.id === projectId);
  assert.equal(weeklyProject.recordCount, 5);
  assert.equal(weeklyProject.participantCount, 3);
  assert.ok(weeklyProject.records.every(item => item.occurredAt === today));

  const studentOverview = await request(base, `/api/sports/overview?projectId=${projectId}`, { token: student });
  assert.equal(studentOverview.status, 200, JSON.stringify(studentOverview.body));
  const analysis = studentOverview.body.data.analysis;
  assert.equal(analysis.best, 140);
  assert.deepEqual(analysis.bestRanking.map(item => [item.userId, item.value, item.rank]), [
    ['user_zhang', 150, 1],
    ['user_wang', 140, 2],
    ['user_zhu', 130, 3]
  ]);
  assert.equal(analysis.myBestRank, 2);
  assert.equal(analysis.competitionBestRank, 2);
  assert.equal(analysis.competitionBest.name, '本周跳绳赛');
  const feed = studentOverview.body.data.partnerFeed;
  assert.ok(feed.length > 0);
  assert.ok(feed.every(item => item.userId !== 'user_wang'));
  assert.ok(feed.some(item => item.userId === 'user_zhang' && item.projectName === '本周跳绳'));
  assert.ok(feed.length <= 5);
});

test('期末倒计时、本周完成榜与任务点赞', async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const dashboard = await request(base, '/api/dashboard', { token: student });
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.data.examCountdown.date, '2027-01-17');
  assert.match(dashboard.body.data.examCountdown.label, /^(还有 \d+ 天|考试周已开始)$/);
  assert.equal(dashboard.body.data.weeklyCompletion.leaderboard.length, 3);
  assert.equal(dashboard.body.data.weeklyCompletion.mine.userId, 'user_wang');

  const topic = await request(base, '/api/topics', { token: admin, method: 'POST', body: { name: '本周错题专题', subjectId: 'sub_math' } });
  assert.equal(topic.status, 201, JSON.stringify(topic.body));
  const taskBody = new FormData();
  taskBody.append('topicId', topic.body.data.id);
  taskBody.append('note', '本周专题任务：整理错题');
  taskBody.append('deadline', new Date(Date.now() + 7 * 86400000).toISOString());
  const created = await request(base, '/api/tasks', { token: admin, method: 'POST', body: taskBody });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const taskId = created.body.data.id;
  assert.equal(created.body.data.likeCount, 0);
  assert.equal(created.body.data.likedByMe, false);

  const personalBody = new FormData();
  personalBody.append('note', '本周个人任务：读完一章');
  personalBody.append('deadline', new Date(Date.now() + 7 * 86400000).toISOString());
  const personal = await request(base, '/api/tasks', { token: student, method: 'POST', body: personalBody });
  assert.equal(personal.status, 201, JSON.stringify(personal.body));
  const genericBody = new FormData();
  genericBody.append('note', '普通公共任务：不计入本周榜');
  genericBody.append('deadline', new Date(Date.now() + 7 * 86400000).toISOString());
  const generic = await request(base, '/api/tasks', { token: admin, method: 'POST', body: genericBody });
  assert.equal(generic.status, 201, JSON.stringify(generic.body));

  const completedAt = new Date().toISOString();
  app.locals.store.data.taskStatuses.push({ taskId, userId: 'user_wang', percent: 100, note: '', updatedAt: completedAt, completedAt });
  app.locals.store.data.taskStatuses.push({ taskId: personal.body.data.id, userId: 'user_wang', percent: 100, note: '', updatedAt: completedAt, completedAt });
  const completedDashboard = await request(base, '/api/dashboard', { token: student });
  const weekly = completedDashboard.body.data.weeklyCompletion;
  assert.equal(weekly.mine.completedCount, 2);
  assert.equal(weekly.mine.totalCount, 2);
  assert.equal(weekly.mine.topicCount, 1);
  assert.equal(weekly.mine.personalCount, 1);
  assert.equal(weekly.mine.completionRate, 100);
  assert.equal(weekly.leaderboard[0].userId, 'user_wang');
  assert.equal(weekly.leaderboard[0].rank, 1);
  assert.match(weekly.mine.completedTasks[0].title, /整理错题|读完一章/);
  assert.equal(weekly.mine.tasks.length, 2);
  assert.equal(weekly.mine.tasks.filter(item => item.isTopic).length, 1);
  assert.equal(weekly.mine.tasks.filter(item => item.isPersonal).length, 1);
  assert.equal(weekly.mine.tasks.some(item => item.id === generic.body.data.id), false);
  assert.equal(weekly.mine.likedCount, 0);

  const selfCompletionLike = await request(base, `/api/tasks/${taskId}/completion-like`, { token: student, method: 'POST', body: { targetUserId: 'user_wang' } });
  assert.equal(selfCompletionLike.status, 400);
  const incompleteCompletionLike = await request(base, `/api/tasks/${taskId}/completion-like`, { token: student, method: 'POST', body: { targetUserId: 'user_zhang' } });
  assert.equal(incompleteCompletionLike.status, 400);
  const completionLike = await request(base, `/api/tasks/${taskId}/completion-like`, { token: peer, method: 'POST', body: { targetUserId: 'user_wang' } });
  assert.equal(completionLike.status, 200, JSON.stringify(completionLike.body));
  assert.equal(completionLike.body.data.likeCount, 1);
  assert.equal(completionLike.body.data.likedByMe, true);
  const completionLikedDashboard = await request(base, '/api/dashboard', { token: student });
  assert.equal(completionLikedDashboard.body.data.weeklyCompletion.mine.likedCount, 0);
  assert.equal(completionLikedDashboard.body.data.weeklyCompletion.mine.tasks.find(item => item.id === taskId).completionLikeCount, 1);
  const peerDashboard = await request(base, '/api/dashboard', { token: peer });
  assert.equal(peerDashboard.body.data.weeklyCompletion.leaderboard.find(item => item.userId === 'user_wang').likedCount, 0);
  assert.equal(peerDashboard.body.data.weeklyCompletion.leaderboard.find(item => item.userId === 'user_zhang').likedCount, 0);

  const expiredBody = new FormData();
  expiredBody.append('note', '上周截止：不应计入本周');
  expiredBody.append('deadline', new Date(Date.now() - 7 * 86400000).toISOString());
  const expired = await request(base, '/api/tasks', { token: admin, method: 'POST', body: expiredBody });
  assert.equal(expired.status, 201, JSON.stringify(expired.body));
  app.locals.store.data.taskStatuses.push({ taskId: expired.body.data.id, userId: 'user_wang', percent: 100, note: '', updatedAt: completedAt, completedAt });
  const afterExpired = await request(base, '/api/dashboard', { token: student });
  const weeklyAfterExpired = afterExpired.body.data.weeklyCompletion;
  assert.equal(weeklyAfterExpired.mine.totalCount, 2);
  assert.equal(weeklyAfterExpired.mine.completedCount, 2);
  assert.equal(weeklyAfterExpired.mine.completionRate, 100);
  assert.equal(weeklyAfterExpired.mine.tasks.some(item => item.id === expired.body.data.id), false);

  const myList = await request(base, '/api/tasks', { token: student });
  assert.equal(myList.body.data.find(item => item.id === taskId).likedByMe, false);
  const liked = await request(base, `/api/tasks/${taskId}/like`, { token: student, method: 'POST' });
  assert.equal(liked.status, 200, JSON.stringify(liked.body));
  assert.equal(liked.body.data.likeCount, 1);
  assert.equal(liked.body.data.likedByMe, true);
  const likedDashboard = await request(base, '/api/dashboard', { token: student });
  const likedWeekly = likedDashboard.body.data.weeklyCompletion;
  assert.equal(likedWeekly.mine.likedCount, 1);
  assert.equal(likedWeekly.mine.tasks.find(item => item.id === taskId).likeCount, 1);
  assert.equal(likedWeekly.mine.tasks.find(item => item.id === taskId).likedByMe, true);
  const adminLike = await request(base, `/api/tasks/${taskId}/like`, { token: admin, method: 'POST' });
  assert.equal(adminLike.status, 403);
  const peerList = await request(base, '/api/tasks', { token: peer });
  assert.equal(peerList.body.data.find(item => item.id === taskId).likeCount, 1);
  assert.equal(peerList.body.data.find(item => item.id === taskId).likedByMe, false);
  const likedAgain = await request(base, `/api/tasks/${taskId}/like`, { token: student, method: 'POST' });
  assert.equal(likedAgain.body.data.likeCount, 2);
  assert.equal(likedAgain.body.data.likedByMe, true);
  const disliked = await request(base, `/api/tasks/${taskId}/dislike`, { token: student, method: 'POST' });
  assert.equal(disliked.status, 200, JSON.stringify(disliked.body));
  assert.equal(disliked.body.data.dislikeCount, 1);
  assert.equal(disliked.body.data.dislikedByMe, true);
  assert.equal(disliked.body.data.likeCount, 2);
  const dislikedAgain = await request(base, `/api/tasks/${taskId}/dislike`, { token: student, method: 'POST' });
  assert.equal(dislikedAgain.body.data.dislikeCount, 2);
  assert.equal(dislikedAgain.body.data.dislikedByMe, true);
  const peerListAfterDislike = await request(base, '/api/tasks', { token: peer });
  assert.equal(peerListAfterDislike.body.data.find(item => item.id === taskId).dislikeCount, 2);
  assert.equal(peerListAfterDislike.body.data.find(item => item.id === taskId).dislikedByMe, false);
  const adminTaskList = await request(base, '/api/tasks', { token: admin });
  const adminSeenTopic = adminTaskList.body.data.find(item => item.id === taskId);
  assert.equal(adminSeenTopic.canViewReactions, true);
  assert.deepEqual(adminSeenTopic.likeBreakdown.map(item => [item.id, item.count]), [['user_wang', 2]]);
  assert.deepEqual(adminSeenTopic.dislikeBreakdown.map(item => [item.id, item.count]), [['user_wang', 2]]);
  const peerSeenTopic = peerListAfterDislike.body.data.find(item => item.id === taskId);
  assert.equal(peerSeenTopic.canViewReactions, false);
  assert.deepEqual(peerSeenTopic.likeBreakdown, []);
  assert.deepEqual(peerSeenTopic.dislikeBreakdown, []);
  const completionDisliked = await request(base, `/api/tasks/${taskId}/completion-dislike`, { token: peer, method: 'POST', body: { targetUserId: 'user_wang' } });
  assert.equal(completionDisliked.status, 200, JSON.stringify(completionDisliked.body));
  assert.equal(completionDisliked.body.data.dislikeCount, 1);
  assert.equal(completionDisliked.body.data.dislikedByMe, true);
  const selfCompletionDislike = await request(base, `/api/tasks/${taskId}/completion-dislike`, { token: student, method: 'POST', body: { targetUserId: 'user_wang' } });
  assert.equal(selfCompletionDislike.status, 400);
  const completionLikedAgain = await request(base, `/api/tasks/${taskId}/completion-like`, { token: peer, method: 'POST', body: { targetUserId: 'user_wang' } });
  assert.equal(completionLikedAgain.body.data.likeCount, 2);
  const reactedDashboard = await request(base, '/api/dashboard', { token: student });
  assert.equal(reactedDashboard.body.data.weeklyCompletion.mine.likedCount, 2);
  assert.equal(reactedDashboard.body.data.weeklyCompletion.mine.dislikedCount, 2);
  assert.equal(reactedDashboard.body.data.weeklyCompletion.mine.tasks.find(item => item.id === taskId).completionDislikeCount, 1);
  assert.equal(reactedDashboard.body.data.weeklyCompletion.mine.tasks.find(item => item.id === taskId).dislikeCount, 2);
  assert.equal(reactedDashboard.body.data.weeklyCompletion.mine.tasks.find(item => item.id === taskId).dislikedByMe, true);
  const peerReactedDashboard = await request(base, '/api/dashboard', { token: peer });
  assert.equal(peerReactedDashboard.body.data.weeklyCompletion.leaderboard.find(item => item.userId === 'user_wang').dislikedCount, 2);
  const peerLikesPersonal = await request(base, `/api/tasks/${personal.body.data.id}/like`, { token: peer, method: 'POST' });
  assert.equal(peerLikesPersonal.status, 200, JSON.stringify(peerLikesPersonal.body));
  const ownTaskList = await request(base, '/api/tasks', { token: student });
  const ownPersonalTask = ownTaskList.body.data.find(item => item.id === personal.body.data.id);
  assert.equal(ownPersonalTask.canViewReactions, true);
  assert.deepEqual(ownPersonalTask.likeBreakdown.map(item => [item.id, item.count, item.displayName]), [['user_zhang', 1, '张轩翊']]);
  assert.deepEqual(ownPersonalTask.dislikeBreakdown, []);
  const peerSeenPersonal = (await request(base, '/api/tasks', { token: peer })).body.data.find(item => item.id === personal.body.data.id);
  assert.equal(peerSeenPersonal.canViewReactions, false);
  assert.deepEqual(peerSeenPersonal.likeBreakdown, []);
  assert.deepEqual(peerSeenPersonal.dislikeBreakdown, []);
  const summedDashboard = await request(base, '/api/dashboard', { token: student });
  assert.equal(summedDashboard.body.data.weeklyCompletion.mine.likedCount, 3);
  assert.equal(summedDashboard.body.data.weeklyCompletion.mine.tasks.find(item => item.id === personal.body.data.id).likeCount, 1);
  const ownWeeklyTask = summedDashboard.body.data.weeklyCompletion.mine.tasks.find(item => item.id === personal.body.data.id);
  assert.equal(ownWeeklyTask.canViewReactions, true);
  assert.deepEqual(ownWeeklyTask.likeBreakdown.map(item => [item.id, item.count]), [['user_zhang', 1]]);
  const peerSummedDashboard = await request(base, '/api/dashboard', { token: peer });
  assert.equal(peerSummedDashboard.body.data.weeklyCompletion.leaderboard.find(item => item.userId === 'user_wang').likedCount, 3);
  assert.equal(peerSummedDashboard.body.data.weeklyCompletion.leaderboard.find(item => item.userId === 'user_zhang').likedCount, 2);
  const peerWeeklyTask = peerSummedDashboard.body.data.weeklyCompletion.leaderboard.find(item => item.userId === 'user_wang').tasks.find(item => item.id === personal.body.data.id);
  assert.equal(peerWeeklyTask.canViewReactions, false);
  assert.deepEqual(peerWeeklyTask.likeBreakdown, []);

  const topicStatus = app.locals.store.data.taskStatuses.find(item => item.taskId === taskId && item.userId === 'user_wang');
  topicStatus.percent = 50;
  topicStatus.completedAt = null;
  const averagedDashboard = await request(base, '/api/dashboard', { token: student });
  const averaged = averagedDashboard.body.data.weeklyCompletion.mine;
  assert.equal(averaged.totalCount, 2);
  assert.equal(averaged.completedCount, 1);
  assert.equal(averaged.completionRate, 75);
  assert.equal(averaged.tasks.find(item => item.id === taskId).percent, 50);
  assert.equal(averaged.tasks.find(item => item.id === personal.body.data.id).percent, 100);
  assert.equal(averagedDashboard.body.data.weeklyCompletion.leaderboard.find(item => item.userId === 'user_wang').completionRate, 75);
});

test('阅读板块：管理员推荐、学生发布、点赞与点评', async t => {
  const { base } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const initial = await request(base, '/api/books', { token: student });
  assert.equal(initial.status, 200);
  assert.equal(initial.body.data.find(book => book.source === 'ADMIN').title, '被讨厌的勇气');
  const peerBook = initial.body.data.find(book => book.id === 'book_wang_1');
  assert.equal(peerBook.owner.id, 'user_wang');
  assert.equal(peerBook.likeCount, 1);

  const selfLike = await request(base, `/api/books/${peerBook.id}/like`, { token: student, method: 'POST' });
  assert.equal(selfLike.status, 400);
  const adminPublished = await request(base, '/api/books', { token: admin, method: 'POST', body: { title: '认知觉醒', author: '周岭', category: '自我提升', recommendation: '把长期目标拆成每天能完成的小行动。' } });
  assert.equal(adminPublished.status, 201, JSON.stringify(adminPublished.body));
  assert.equal(adminPublished.body.data.source, 'ADMIN');
  assert.equal(adminPublished.body.data.owner, null);

  const studentPublished = await request(base, '/api/books', { token: student, method: 'POST', body: { title: '学会提问', author: '尼尔·布朗', category: '思维方法', recommendation: '读完后我发现，先问证据再下判断。' } });
  assert.equal(studentPublished.status, 201, JSON.stringify(studentPublished.body));
  assert.equal(studentPublished.body.data.source, 'STUDENT');
  assert.equal(studentPublished.body.data.owner.id, 'user_wang');

  const bookId = studentPublished.body.data.id;
  const selfComment = await request(base, `/api/books/${bookId}/comments`, { token: student, method: 'POST', body: { content: '自己的书不能自评' } });
  assert.equal(selfComment.status, 400);
  const liked = await request(base, `/api/books/${bookId}/like`, { token: peer, method: 'POST' });
  assert.equal(liked.status, 200, JSON.stringify(liked.body));
  assert.equal(liked.body.data.likeCount, 1);
  assert.equal(liked.body.data.likedByMe, true);
  const commented = await request(base, `/api/books/${bookId}/comments`, { token: peer, method: 'POST', body: { content: '这本我也准备读，推荐很具体。' } });
  assert.equal(commented.status, 201, JSON.stringify(commented.body));

  const after = await request(base, '/api/books', { token: student });
  const book = after.body.data.find(item => item.id === bookId);
  assert.equal(book.likeCount, 1);
  assert.equal(book.likedByMe, false);
  assert.equal(book.comments.length, 1);
  assert.equal(book.comments[0].user.id, 'user_zhang');
  assert.equal(book.comments[0].content, '这本我也准备读，推荐很具体。');

  const coverForm = new FormData();
  coverForm.append('title', '带封面的书');
  coverForm.append('author', '测试作者');
  coverForm.append('category', '其他');
  coverForm.append('recommendation', '上传封面后仍可正常编辑和删除。');
  coverForm.append('cover', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'cover.png');
  const withCover = await request(base, '/api/books', { token: peer, method: 'POST', body: coverForm });
  assert.equal(withCover.status, 201, JSON.stringify(withCover.body));
  assert.match(withCover.body.data.coverUrl, /^\/api\/books\/book_/);
  const coverResponse = await fetch(`${base}${withCover.body.data.coverUrl}`, { headers: { Authorization: `Bearer ${peer}` } });
  assert.equal(coverResponse.status, 200);
  const coverId = withCover.body.data.id;
  const forbiddenEdit = await request(base, `/api/books/${coverId}`, { token: student, method: 'PUT', body: { title: '无权修改' } });
  assert.equal(forbiddenEdit.status, 403);
  const edited = await request(base, `/api/books/${coverId}`, { token: peer, method: 'PUT', body: { title: '带封面的书（已编辑）', author: '测试作者', category: '其他', recommendation: '编辑后封面保留。' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.data.title, '带封面的书（已编辑）');
  assert.match(edited.body.data.coverUrl, /^\/api\/books\/book_/);
  const removed = await request(base, `/api/books/${coverId}`, { token: peer, method: 'DELETE' });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  const afterDelete = await request(base, '/api/books', { token: peer });
  assert.equal(afterDelete.body.data.some(item => item.id === coverId), false);
});

test('项目板块：我的项目、伙伴项目、过程更新与评论', async t => {
  const { base } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const adminForbidden = await request(base, '/api/projects', { token: admin });
  assert.equal(adminForbidden.status, 403);
  const seeded = await request(base, '/api/projects', { token: student });
  assert.equal(seeded.status, 200);
  assert.equal(seeded.body.data.length, 3);
  assert.equal(seeded.body.data.filter(item => item.isMine).length, 2);
  const peerProject = seeded.body.data.find(item => !item.isMine);
  assert.equal(peerProject.owner.displayName, '张轩翊');
  assert.equal(peerProject.updates.length, 1);

  const missing = await request(base, '/api/projects', { token: student, method: 'POST', body: { name: '只有名称' } });
  assert.equal(missing.status, 400);

  const created = await request(base, '/api/projects', { token: student, method: 'POST', body: { name: '阅读《学会提问》', description: '每天读两章并写一条笔记。', plannedAt: '2026-12-20' } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.plannedAt, '2026-12-20');
  assert.equal(created.body.data.closed, false);
  assert.equal(created.body.data.isMine, true);
  const id = created.body.data.id;

  const peerPatch = await request(base, `/api/projects/${id}`, { token: peer, method: 'PATCH', body: { closed: true } });
  assert.equal(peerPatch.status, 404);
  const peerDelete = await request(base, `/api/projects/${id}`, { token: peer, method: 'DELETE' });
  assert.equal(peerDelete.status, 404);
  const peerUpdate = await request(base, `/api/projects/${id}/updates`, { token: peer, method: 'POST', body: { content: '越权更新' } });
  assert.equal(peerUpdate.status, 404);

  const emptyUpdate = await request(base, `/api/projects/${id}/updates`, { token: student, method: 'POST', body: { content: '   ' } });
  assert.equal(emptyUpdate.status, 400);

  const textUpdate = await request(base, `/api/projects/${id}/updates`, { token: student, method: 'POST', body: { content: '读完第一章，记了三条笔记。' } });
  assert.equal(textUpdate.status, 201, JSON.stringify(textUpdate.body));
  assert.equal(textUpdate.body.data.updateCount, 1);
  assert.equal(textUpdate.body.data.updates[0].content, '读完第一章，记了三条笔记。');

  const form = new FormData();
  form.append('content', '第二章配图');
  form.append('images', new Blob([Buffer.from('project-image-bytes')], { type: 'image/png' }), 'note.png');
  const imageUpdate = await request(base, `/api/projects/${id}/updates`, { token: student, method: 'POST', body: form });
  assert.equal(imageUpdate.status, 201, JSON.stringify(imageUpdate.body));
  const latest = imageUpdate.body.data.updates[0];
  assert.equal(latest.images.length, 1);
  const image = await fetch(`${base}${latest.images[0].url}`, { headers: { Authorization: `Bearer ${student}` } });
  assert.equal(image.status, 200);

  const ownComment = await request(base, `/api/projects/${id}/comments`, { token: student, method: 'POST', body: { content: '自评' } });
  assert.equal(ownComment.status, 400);
  const peerComment = await request(base, `/api/projects/${id}/comments`, { token: peer, method: 'POST', body: { content: '坚持得不错！' } });
  assert.equal(peerComment.status, 201, JSON.stringify(peerComment.body));
  assert.equal(peerComment.body.data.comments[0].user.displayName, '张轩翊');

  const closed = await request(base, `/api/projects/${id}`, { token: student, method: 'PATCH', body: { closed: true } });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  assert.equal(closed.body.data.closed, true);
  assert.ok(closed.body.data.closedAt);
  const afterClose = await request(base, `/api/projects/${id}/updates`, { token: student, method: 'POST', body: { content: '结项后更新' } });
  assert.equal(afterClose.status, 400);

  const removedUpdate = await request(base, `/api/projects/${id}/updates/${latest.id}`, { token: student, method: 'DELETE' });
  assert.equal(removedUpdate.status, 200, JSON.stringify(removedUpdate.body));
  assert.equal(removedUpdate.body.data.updateCount, 1);

  const removed = await request(base, `/api/projects/${id}`, { token: student, method: 'DELETE' });
  assert.equal(removed.status, 200);
  const after = await request(base, '/api/projects', { token: student });
  assert.equal(after.body.data.some(item => item.id === id), false);
});

test('线上旧库迁移：我正在做事项转为项目且不重复', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tongchuang-legacy-projects-'));
  t.after(async () => { await fs.rm(directory, { recursive: true, force: true }); });
  const legacy = createSeedData();
  legacy.projects = [];
  legacy.projectUpdates = [];
  legacy.projectComments = [];
  legacy.workItems = [
    { id: 'work_legacy_1', userId: 'user_wang', title: '旧事项', description: '旧说明', plannedAt: '2026-12-18', status: 'DONE', createdAt: '2026-12-01T08:00:00.000Z', completedAt: '2026-12-05T08:00:00.000Z' },
    { id: 'work_legacy_2', userId: 'user_zhang', title: '伙伴旧事项', description: '伙伴说明', plannedAt: '2026-12-19', status: 'DOING', createdAt: '2026-12-02T08:00:00.000Z', completedAt: null }
  ];
  await fs.writeFile(path.join(directory, 'db.json'), JSON.stringify(legacy), 'utf8');

  const store = await new Store(directory).init();
  assert.equal(store.data.projects.length, 2);
  const migrated = store.data.projects.find(item => item.id === 'work_legacy_1');
  assert.equal(migrated.name, '旧事项');
  assert.equal(migrated.ownerId, 'user_wang');
  assert.equal(migrated.closed, true);
  assert.equal(store.data.workItems.length, 0);

  await new Store(directory).init();
  assert.equal(store.data.projects.length, 2);
});

test('用户头像：默认头像、上传与恢复默认', async t => {
  const { base } = await startServer(t);
  const student = await login(base, 'wangsy', '1');
  const bootstrap = await request(base, '/api/bootstrap', { token: student });
  assert.equal(bootstrap.body.data.user.avatarUrl, '/avatars/wang-sheng-yu.jpg');

  const form = new FormData();
  form.append('avatar', new Blob([Buffer.from('avatar-bytes')], { type: 'image/png' }), 'avatar.png');
  const uploaded = await request(base, '/api/me/avatar', { token: student, method: 'POST', body: form });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  assert.match(uploaded.body.data.avatarUrl, /^\/api\/users\/user_wang\/avatar\?v=/);
  assert.equal(uploaded.body.data.avatarFileName, undefined);

  const image = await fetch(`${base}${uploaded.body.data.avatarUrl}`);
  assert.equal(image.status, 200);
  assert.match(image.headers.get('content-type') || '', /image\/png/);

  const afterUpload = await request(base, '/api/bootstrap', { token: student });
  assert.equal(afterUpload.body.data.user.avatarUrl, uploaded.body.data.avatarUrl);

  const reset = await request(base, '/api/me/avatar', { token: student, method: 'DELETE' });
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.equal(reset.body.data.avatarUrl, '/avatars/wang-sheng-yu.jpg');
  const missingImage = await fetch(`${base}${uploaded.body.data.avatarUrl}`);
  assert.equal(missingImage.status, 404);
});

test('历史与道法纳入科目体系、成绩目标和斩杀线图', async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const expectations = {
    user_wang: { history: [48, 60], morality: [32, 40] },
    user_zhang: { history: [51, 62], morality: [34, 45] },
    user_zhu: { history: [62, 68], morality: [40, 45] }
  };
  for (const [userId, expected] of Object.entries(expectations)) {
    const result = await request(base, `/api/dashboard?userId=${userId}`, { token: admin });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const subjects = result.body.data.subjects;
    assert.equal(subjects.length, 6);
    const history = subjects.find(item => item.code === 'HISTORY');
    const morality = subjects.find(item => item.code === 'MORALITY');
    assert.equal(history.baseline, expected.history[0]);
    assert.equal(history.target, expected.history[1]);
    assert.equal(morality.baseline, expected.morality[0]);
    assert.equal(morality.target, expected.morality[1]);
    const trendStudent = result.body.data.gapTrend.students.find(item => item.userId === userId);
    assert.ok(trendStudent);
    assert.ok(trendStudent.points.some(point => point.percent != null));
  }
  const overview = await request(base, '/api/admin/overview', { token: admin });
  assert.equal(overview.body.data.gapTrend.students.length, 3);
  assert.equal(app.locals.store.data.questions.filter(item => item.subjectId === 'sub_history').length, 6);
  assert.equal(app.locals.store.data.questions.filter(item => item.subjectId === 'sub_morality').length, 6);
  const student = await login(base, 'wangsy', '1');
  const historyQuestions = await request(base, '/api/practice/available', { token: student, method: 'POST', body: { subjectId: 'sub_history' } });
  const moralityQuestions = await request(base, '/api/practice/available', { token: student, method: 'POST', body: { subjectId: 'sub_morality' } });
  assert.equal(historyQuestions.body.data.count, 6);
  assert.equal(moralityQuestions.body.data.count, 6);
});

test('线上旧库迁移补齐历史与道法题库且不重复', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tongchuang-legacy-'));
  t.after(async () => { await fs.rm(directory, { recursive: true, force: true }); });
  const legacy = createSeedData();
  const codeBySubjectId = new Map(legacy.subjects.map(subject => [subject.id, subject.code]));
  legacy.questions = legacy.questions.filter(question => !['HISTORY', 'MORALITY'].includes(codeBySubjectId.get(question.subjectId)));
  legacy.migrations = { ...(legacy.migrations || {}), historyMoralitySubjects: '2026-12-12' };
  await fs.writeFile(path.join(directory, 'db.json'), JSON.stringify(legacy), 'utf8');

  const store = await new Store(directory).init();
  const countQuestions = () => store.data.questions.filter(question => ['sub_history', 'sub_morality'].includes(question.subjectId)).length;
  assert.equal(countQuestions(), 12);
  assert.equal(store.data.migrations.historyMoralityQuestionBank, '2026-12-12');
  const subItemsBySubject = new Map(store.data.subjects.map(subject => [subject.id, subject.subItems]));
  assert.ok(store.data.questions
    .filter(question => ['sub_history', 'sub_morality'].includes(question.subjectId))
    .every(question => subItemsBySubject.get(question.subjectId).some(item => item.id === question.subItemId)));

  await new Store(directory).init();
  assert.equal(countQuestions(), 12);
});

test('小程序微信登录与账号绑定：同一账号最多绑定 3 个微信并支持逐个解绑', { timeout: 30000 }, async t => {
  const { base } = await startServer(t);
  const first = await request(base, '/api/auth/wechat/login', { method: 'POST', body: { code: 'dev:student-a' } });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.data.bound, false);
  assert.ok(first.body.data.bindTicket);
  assert.equal(first.body.data.token, undefined);

  const wrong = await request(base, '/api/auth/wechat/bind', { method: 'POST', body: { ticket: first.body.data.bindTicket, account: 'wangsy', password: 'wrong' } });
  assert.equal(wrong.status, 401);

  const bound = await request(base, '/api/auth/wechat/bind', { method: 'POST', body: { ticket: first.body.data.bindTicket, account: 'wangsy', password: '1' } });
  assert.equal(bound.status, 200, JSON.stringify(bound.body));
  assert.equal(bound.body.data.token.length, 64);
  assert.equal(bound.body.data.user.wechatBound, true);
  assert.equal(bound.body.data.user.wechatBindingCount, 1);
  assert.equal(bound.body.data.user.wechatBindingLimit, 3);
  assert.equal(bound.body.data.user.wechatBindings.length, 1);
  assert.equal(bound.body.data.user.wechatBindings[0].openid, undefined);
  assert.equal(bound.body.data.user.wechatOpenId, undefined);

  const reused = await request(base, '/api/auth/wechat/bind', { method: 'POST', body: { ticket: first.body.data.bindTicket, account: 'wangsy', password: '1' } });
  assert.equal(reused.status, 400);

  const auto = await request(base, '/api/auth/wechat/login', { method: 'POST', body: { code: 'dev:student-a' } });
  assert.equal(auto.status, 200, JSON.stringify(auto.body));
  assert.equal(auto.body.data.bound, true);
  const token = auto.body.data.token;

  const second = await request(base, '/api/me/wechat/bind', { method: 'POST', token, body: { code: 'dev:student-b' } });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.data.user.wechatBindingCount, 2);
  assert.equal(second.body.data.user.wechatBound, true);

  const third = await request(base, '/api/me/wechat/bind', { method: 'POST', token, body: { code: 'dev:student-c' } });
  assert.equal(third.status, 200, JSON.stringify(third.body));
  assert.equal(third.body.data.user.wechatBindingCount, 3);

  const fourth = await request(base, '/api/me/wechat/bind', { method: 'POST', token, body: { code: 'dev:student-d' } });
  assert.equal(fourth.status, 409);
  assert.equal(fourth.body.error.code, 'WECHAT_BINDING_LIMIT');

  const peerToken = await login(base, 'zhangxy', '1');
  const peerBind = await request(base, '/api/me/wechat/bind', { method: 'POST', token: peerToken, body: { code: 'dev:student-x' } });
  assert.equal(peerBind.status, 200, JSON.stringify(peerBind.body));
  const conflict = await request(base, '/api/me/wechat/bind', { method: 'POST', token, body: { code: 'dev:student-x' } });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'WECHAT_ALREADY_BOUND');

  const repeat = await request(base, '/api/me/wechat/bind', { method: 'POST', token, body: { code: 'dev:student-a' } });
  assert.equal(repeat.status, 200, JSON.stringify(repeat.body));
  assert.equal(repeat.body.data.user.wechatBindingCount, 3);

  for (const code of ['dev:student-a', 'dev:student-b', 'dev:student-c']) {
    const signIn = await request(base, '/api/auth/wechat/login', { method: 'POST', body: { code } });
    assert.equal(signIn.status, 200, JSON.stringify(signIn.body));
    assert.equal(signIn.body.data.bound, true);
    assert.equal(signIn.body.data.user.id, 'user_wang');
  }

  const bindings = repeat.body.data.user.wechatBindings;
  const unbindOne = await request(base, `/api/me/wechat?id=${encodeURIComponent(bindings[0].id)}`, { method: 'DELETE', token });
  assert.equal(unbindOne.status, 200, JSON.stringify(unbindOne.body));
  assert.equal(unbindOne.body.data.user.wechatBound, true);
  assert.equal(unbindOne.body.data.user.wechatBindingCount, 2);
  assert.equal(unbindOne.body.data.user.wechatBindings.length, 2);

  const removedLogin = await request(base, '/api/auth/wechat/login', { method: 'POST', body: { code: 'dev:student-a' } });
  assert.equal(removedLogin.status, 200);
  assert.equal(removedLogin.body.data.bound, false);
  assert.ok(removedLogin.body.data.bindTicket);
  const stillLogin = await request(base, '/api/auth/wechat/login', { method: 'POST', body: { code: 'dev:student-b' } });
  assert.equal(stillLogin.status, 200, JSON.stringify(stillLogin.body));
  assert.equal(stillLogin.body.data.bound, true);

  const missing = await request(base, '/api/me/wechat?id=wb_missing', { method: 'DELETE', token });
  assert.equal(missing.status, 404);

  const unbindAll = await request(base, '/api/me/wechat', { method: 'DELETE', token });
  assert.equal(unbindAll.status, 200, JSON.stringify(unbindAll.body));
  assert.equal(unbindAll.body.data.user.wechatBound, false);
  assert.equal(unbindAll.body.data.user.wechatBindingCount, 0);
  assert.equal(unbindAll.body.data.user.wechatBindings.length, 0);
  assert.equal(unbindAll.body.data.user.wechatOpenId, undefined);

  const rebind = await request(base, '/api/me/wechat/bind', { method: 'POST', token, body: { code: 'dev:student-b' } });
  assert.equal(rebind.status, 200, JSON.stringify(rebind.body));
  assert.equal(rebind.body.data.user.wechatBound, true);
  assert.equal(rebind.body.data.user.wechatBindingCount, 1);

  const loginAgain = await request(base, '/api/auth/wechat/login', { method: 'POST', body: { code: 'dev:student-b' } });
  assert.equal(loginAgain.status, 200, JSON.stringify(loginAgain.body));
  assert.equal(loginAgain.body.data.bound, true);
});

test('旧库单个微信绑定迁移为多绑定数组且不重复', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tongchuang-wechat-migrate-'));
  t.after(async () => { await fs.rm(directory, { recursive: true, force: true }); });
  const legacy = createSeedData();
  const target = legacy.users.find(item => item.id === 'user_wang');
  target.wechatOpenId = 'wx_legacy_openid';
  target.wechatUnionId = 'uni_legacy';
  target.wechatBoundAt = '2026-12-01T08:00:00.000Z';
  await fs.writeFile(path.join(directory, 'db.json'), JSON.stringify(legacy), 'utf8');

  const store = await new Store(directory).init();
  const migrated = store.data.users.find(item => item.id === 'user_wang');
  assert.equal(migrated.wechatBindings.length, 1);
  assert.equal(migrated.wechatBindings[0].openid, 'wx_legacy_openid');
  assert.equal(migrated.wechatBindings[0].unionid, 'uni_legacy');
  assert.equal(migrated.wechatBindings[0].boundAt, '2026-12-01T08:00:00.000Z');
  assert.ok(migrated.wechatBindings[0].id);
  assert.equal(migrated.wechatOpenId, 'wx_legacy_openid');
  assert.equal(store.data.migrations.wechatMultiBindings, '2026-12-18');

  const reopened = await new Store(directory).init();
  assert.equal(reopened.data.users.find(item => item.id === 'user_wang').wechatBindings.length, 1);
});

test('任务二次编辑：学生可编辑本人个人任务，越权与管理员权限保持', async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const personalBody = new FormData();
  personalBody.append('note', '原始个人任务说明');
  personalBody.append('deadline', new Date(Date.now() + 7 * 86400000).toISOString());
  personalBody.append('subjectId', 'sub_math');
  const personal = await request(base, '/api/tasks', { token: student, method: 'POST', body: personalBody });
  assert.equal(personal.status, 201, JSON.stringify(personal.body));
  const taskId = personal.body.data.id;

  const peerBody = new FormData();
  peerBody.append('note', '同伴的个人任务');
  peerBody.append('deadline', new Date(Date.now() + 7 * 86400000).toISOString());
  const peerTask = await request(base, '/api/tasks', { token: peer, method: 'POST', body: peerBody });
  assert.equal(peerTask.status, 201, JSON.stringify(peerTask.body));

  const adminBody = new FormData();
  adminBody.append('note', '管理员公共任务');
  adminBody.append('deadline', new Date(Date.now() + 7 * 86400000).toISOString());
  const adminTask = await request(base, '/api/tasks', { token: admin, method: 'POST', body: adminBody });
  assert.equal(adminTask.status, 201, JSON.stringify(adminTask.body));

  const forbiddenPeer = await request(base, `/api/tasks/${taskId}`, { token: peer, method: 'PUT', body: { note: '同伴篡改' } });
  assert.equal(forbiddenPeer.status, 403);
  const forbiddenOtherPersonal = await request(base, `/api/tasks/${peerTask.body.data.id}`, { token: student, method: 'PUT', body: { note: '篡改他人任务' } });
  assert.equal(forbiddenOtherPersonal.status, 403);
  const forbiddenPublic = await request(base, `/api/tasks/${adminTask.body.data.id}`, { token: student, method: 'PUT', body: { note: '篡改公共任务' } });
  assert.equal(forbiddenPublic.status, 403);

  const newDeadline = new Date(Date.now() + 9 * 86400000).toISOString();
  const updated = await request(base, `/api/tasks/${taskId}`, { token: student, method: 'PUT', body: { note: '更正后的个人任务说明', deadline: newDeadline, subjectId: '', recipients: ['user_zhang'] } });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.data.note, '更正后的个人任务说明');
  assert.equal(updated.body.data.deadline, newDeadline);
  assert.equal(updated.body.data.subject, null);
  assert.equal(updated.body.data.subjectId, null);
  assert.deepEqual(updated.body.data.recipients, ['user_wang']);

  const invalidSubject = await request(base, `/api/tasks/${taskId}`, { token: student, method: 'PUT', body: { subjectId: 'sub_unknown' } });
  assert.equal(invalidSubject.status, 400);
  const emptyNote = await request(base, `/api/tasks/${taskId}`, { token: student, method: 'PUT', body: { note: '   ' } });
  assert.equal(emptyNote.status, 400);

  const addForm = new FormData();
  addForm.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'task.png');
  const addedFile = await request(base, `/api/tasks/${taskId}/files`, { token: student, method: 'POST', body: addForm });
  assert.equal(addedFile.status, 201, JSON.stringify(addedFile.body));
  assert.equal(addedFile.body.data.files.length, 1);
  const forbiddenRemoveFile = await request(base, `/api/tasks/${taskId}/files/0`, { token: peer, method: 'DELETE' });
  assert.equal(forbiddenRemoveFile.status, 403);
  const removedFile = await request(base, `/api/tasks/${taskId}/files/0`, { token: student, method: 'DELETE' });
  assert.equal(removedFile.status, 200, JSON.stringify(removedFile.body));
  assert.equal(removedFile.body.data.files.length, 0);

  const adminEdit = await request(base, `/api/tasks/${peerTask.body.data.id}`, { token: admin, method: 'PUT', body: { note: '管理员修订同伴任务', recipients: ['user_wang'] } });
  assert.equal(adminEdit.status, 200, JSON.stringify(adminEdit.body));
  assert.equal(adminEdit.body.data.note, '管理员修订同伴任务');
  assert.deepEqual(adminEdit.body.data.recipients, ['user_wang']);

  const audits = app.locals.store.data.auditLogs.filter(item => item.action === 'TASK_UPDATED' && item.entityId === taskId);
  assert.equal(audits.length, 1);
  assert.ok(app.locals.store.data.auditLogs.some(item => item.action === 'TASK_FILE_REMOVED' && item.entityId === taskId));
});

test('体育成绩二次编辑：本人可修改，越权与比赛成绩不可改', async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const project = await request(base, '/api/sports/projects', { token: admin, method: 'POST', body: { name: '可编辑跳绳', unit: '次', higherIsBetter: true } });
  assert.equal(project.status, 201, JSON.stringify(project.body));
  const projectId = project.body.data.id;
  const secondProject = await request(base, '/api/sports/projects', { token: admin, method: 'POST', body: { name: '可编辑跑步', unit: '秒', higherIsBetter: false } });
  assert.equal(secondProject.status, 201, JSON.stringify(secondProject.body));
  const secondProjectId = secondProject.body.data.id;

  const original = await request(base, '/api/sports/records', { token: student, method: 'POST', body: { projectId, value: 100, occurredAt: '2026-12-01', note: '原始备注' } });
  assert.equal(original.status, 201, JSON.stringify(original.body));
  const recordId = original.body.data.id;
  const peerRecord = await request(base, '/api/sports/records', { token: peer, method: 'POST', body: { projectId, value: 150, occurredAt: '2026-12-02' } });
  assert.equal(peerRecord.status, 201, JSON.stringify(peerRecord.body));

  const forbiddenByPeer = await request(base, `/api/sports/records/${recordId}`, { token: peer, method: 'PUT', body: { projectId, value: 999, occurredAt: '2026-12-03', note: '越权' } });
  assert.equal(forbiddenByPeer.status, 403);
  const forbiddenOther = await request(base, `/api/sports/records/${peerRecord.body.data.id}`, { token: student, method: 'PUT', body: { projectId, value: 20, occurredAt: '2026-12-03' } });
  assert.equal(forbiddenOther.status, 403);

  const invalidValue = await request(base, `/api/sports/records/${recordId}`, { token: student, method: 'PUT', body: { projectId, value: 0, occurredAt: '2026-12-03' } });
  assert.equal(invalidValue.status, 400);
  const invalidDate = await request(base, `/api/sports/records/${recordId}`, { token: student, method: 'PUT', body: { projectId, value: 120, occurredAt: '2026/12/03' } });
  assert.equal(invalidDate.status, 400);

  const updated = await request(base, `/api/sports/records/${recordId}`, { token: student, method: 'PUT', body: { projectId: secondProjectId, value: 120, occurredAt: '2026-12-05', note: '更正后的成绩' } });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.data.projectId, secondProjectId);
  assert.equal(updated.body.data.value, 120);
  assert.equal(updated.body.data.occurredAt, '2026-12-05');
  assert.equal(updated.body.data.note, '更正后的成绩');
  assert.equal(updated.body.data.source, 'SELF');
  assert.equal(updated.body.data.createdAt, original.body.data.createdAt);
  assert.ok(updated.body.data.updatedAt);

  const overview = await request(base, `/api/sports/overview?projectId=${secondProjectId}`, { token: student });
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  assert.deepEqual(overview.body.data.analysis.records.map(item => item.value), [120]);
  assert.equal(overview.body.data.analysis.last, 120);
  assert.equal(overview.body.data.analysis.best, 120);
  assert.equal(overview.body.data.records.find(item => item.id === recordId).note, '更正后的成绩');

  const competition = await request(base, '/api/sports/competitions', { token: admin, method: 'POST', body: { name: '编辑测试赛', projectId, occurredAt: '2026-12-06' } });
  assert.equal(competition.status, 201, JSON.stringify(competition.body));
  const results = await request(base, `/api/sports/competitions/${competition.body.data.id}/results`, { token: admin, method: 'POST', body: { results: [{ userId: 'user_wang', value: 140 }] } });
  assert.equal(results.status, 200, JSON.stringify(results.body));
  const competitionRecord = app.locals.store.data.sportRecords.find(item => item.competitionId === competition.body.data.id && item.userId === 'user_wang');
  assert.ok(competitionRecord);
  const forbiddenCompetition = await request(base, `/api/sports/records/${competitionRecord.id}`, { token: student, method: 'PUT', body: { projectId, value: 200, occurredAt: '2026-12-06' } });
  assert.equal(forbiddenCompetition.status, 403);

  const audits = app.locals.store.data.auditLogs.filter(item => item.action === 'SPORT_RECORD_UPDATED' && item.entityId === secondProjectId);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].before.projectId, projectId);
  assert.equal(audits[0].before.value, 100);
  assert.equal(audits[0].after.value, 120);
});

test('体育项目趋势：默认展示最近更新记录的项目，可切换其他项目', async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');

  const firstProject = await request(base, '/api/sports/projects', { token: admin, method: 'POST', body: { name: '趋势项目A', unit: '次', higherIsBetter: true } });
  assert.equal(firstProject.status, 201, JSON.stringify(firstProject.body));
  const secondProject = await request(base, '/api/sports/projects', { token: admin, method: 'POST', body: { name: '趋势项目B', unit: '次', higherIsBetter: true } });
  assert.equal(secondProject.status, 201, JSON.stringify(secondProject.body));
  const projectA = firstProject.body.data.id;
  const projectB = secondProject.body.data.id;

  const recordAResult = await request(base, '/api/sports/records', { token: student, method: 'POST', body: { projectId: projectA, value: 10, occurredAt: '2026-12-01', note: 'A 记录' } });
  assert.equal(recordAResult.status, 201, JSON.stringify(recordAResult.body));
  const recordBResult = await request(base, '/api/sports/records', { token: student, method: 'POST', body: { projectId: projectB, value: 20, occurredAt: '2026-12-02', note: 'B 记录' } });
  assert.equal(recordBResult.status, 201, JSON.stringify(recordBResult.body));

  for (const item of app.locals.store.data.sportRecords) {
    if (item.id === recordAResult.body.data.id) item.createdAt = new Date(Date.now() - 2000).toISOString();
    if (item.id === recordBResult.body.data.id) item.createdAt = new Date(Date.now() - 1000).toISOString();
  }
  const defaultOverview = await request(base, '/api/sports/overview', { token: student });
  assert.equal(defaultOverview.status, 200, JSON.stringify(defaultOverview.body));
  assert.equal(defaultOverview.body.data.analysis.project.id, projectB);
  assert.equal(defaultOverview.body.data.analysis.project.name, '趋势项目B');
  assert.deepEqual(defaultOverview.body.data.analysis.records.map(item => item.value), [20]);

  const edited = await request(base, `/api/sports/records/${recordAResult.body.data.id}`, { token: student, method: 'PUT', body: { projectId: projectA, value: 12, occurredAt: '2026-12-01', note: 'A 更正' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const afterEdit = await request(base, '/api/sports/overview', { token: student });
  assert.equal(afterEdit.status, 200, JSON.stringify(afterEdit.body));
  assert.equal(afterEdit.body.data.analysis.project.id, projectA);
  assert.deepEqual(afterEdit.body.data.analysis.records.map(item => item.value), [12]);

  const explicit = await request(base, `/api/sports/overview?projectId=${projectB}`, { token: student });
  assert.equal(explicit.status, 200, JSON.stringify(explicit.body));
  assert.equal(explicit.body.data.analysis.project.id, projectB);
  assert.deepEqual(explicit.body.data.analysis.records.map(item => item.value), [20]);
});

test('体育成绩记录：同伴赞踩不限次数累加', async t => {
  const { base } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');
  const recordId = 'sportrec_demo_1';

  const selfLike = await request(base, `/api/sports/records/${recordId}/like`, { token: student, method: 'POST' });
  assert.equal(selfLike.status, 400);
  const selfDislike = await request(base, `/api/sports/records/${recordId}/dislike`, { token: student, method: 'POST' });
  assert.equal(selfDislike.status, 400);
  const adminLike = await request(base, `/api/sports/records/${recordId}/like`, { token: admin, method: 'POST' });
  assert.equal(adminLike.status, 403);
  const missingLike = await request(base, '/api/sports/records/not_exists/like', { token: peer, method: 'POST' });
  assert.equal(missingLike.status, 404);

  const firstLike = await request(base, `/api/sports/records/${recordId}/like`, { token: peer, method: 'POST' });
  assert.equal(firstLike.status, 200, JSON.stringify(firstLike.body));
  assert.equal(firstLike.body.data.likeCount, 1);
  assert.equal(firstLike.body.data.likedByMe, true);
  const secondLike = await request(base, `/api/sports/records/${recordId}/like`, { token: peer, method: 'POST' });
  assert.equal(secondLike.body.data.likeCount, 2);
  const firstDislike = await request(base, `/api/sports/records/${recordId}/dislike`, { token: peer, method: 'POST' });
  assert.equal(firstDislike.status, 200, JSON.stringify(firstDislike.body));
  assert.equal(firstDislike.body.data.likeCount, 2);
  assert.equal(firstDislike.body.data.dislikeCount, 1);
  assert.equal(firstDislike.body.data.dislikedByMe, true);
  const secondDislike = await request(base, `/api/sports/records/${recordId}/dislike`, { token: peer, method: 'POST' });
  assert.equal(secondDislike.body.data.dislikeCount, 2);

  const studentOverview = await request(base, '/api/sports/overview', { token: student });
  const ownRecord = studentOverview.body.data.records.find(item => item.id === recordId);
  assert.equal(ownRecord.likeCount, 2);
  assert.equal(ownRecord.likedByMe, false);
  assert.equal(ownRecord.dislikeCount, 2);
  assert.equal(ownRecord.dislikedByMe, false);

  const peerOverview = await request(base, '/api/sports/overview', { token: peer });
  const feedRecord = peerOverview.body.data.partnerFeed.find(item => item.id === recordId);
  assert.equal(feedRecord.likeCount, 2);
  assert.equal(feedRecord.likedByMe, true);
  assert.equal(feedRecord.dislikeCount, 2);
  assert.equal(feedRecord.dislikedByMe, true);
});

test('线下活动：成员发布、创建者与管理员管理、文字图片回忆与 test 隔离', { timeout: 60000 }, async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');
  const imageBlob = () => new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' });
  const videoBlob = () => new Blob([Buffer.from('00000018667479706d703432', 'hex')], { type: 'video/mp4' });

  const initial = await request(base, '/api/activities', { token: student });
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.ok(Array.isArray(initial.body.data.thisWeek));
  assert.ok(Array.isArray(initial.body.data.upcoming));
  assert.ok(Array.isArray(initial.body.data.past));
  assert.ok(initial.body.data.weekStart);
  assert.equal(initial.body.data.canPublish, true);
  for (const type of ['运动', '桌游', '亲子游学', '读书会', '社交聚会', '娱乐休闲', '旅行']) {
    assert.ok(initial.body.data.types.includes(type), `missing activity type ${type}`);
  }

  const incompleteCreate = await request(base, '/api/activities', { token: student, method: 'POST', body: { title: '缺少必填字段' } });
  assert.equal(incompleteCreate.status, 400);
  assert.equal(incompleteCreate.body.error.code, 'MISSING_FIELDS');

  const startsAt = new Date().toISOString();
  const createForm = new FormData();
  createForm.append('title', '周末徒步');
  createForm.append('description', '一起爬山看风景');
  createForm.append('startsAt', startsAt);
  createForm.append('locationName', '塘朗山');
  createForm.append('address', '深圳市南山区');
  createForm.append('latitude', '22.57');
  createForm.append('longitude', '113.99');
  const posterBuffer = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#2f8f86' } }).png().toBuffer();
  createForm.append('poster', new Blob([posterBuffer], { type: 'image/png' }), 'poster.png');
  createForm.append('attachments', imageBlob(), 'a.png');
  createForm.append('attachments', imageBlob(), 'b.png');
  const created = await request(base, '/api/activities', { token: admin, method: 'POST', body: createForm });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const activity = created.body.data;
  assert.equal(activity.title, '周末徒步');
  assert.equal(activity.type, '运动');
  assert.equal(activity.locationName, '塘朗山');
  assert.equal(activity.latitude, 22.57);
  assert.equal(activity.longitude, 113.99);
  assert.ok(activity.posterUrl);
  assert.match(activity.posterUrl, /\?v=[0-9a-f]{10}$/);
  assert.equal(activity.images.length, 2);
  assert.match(activity.images[0].url, /\?v=[0-9a-f]{10}$/);
  assert.equal(activity.canManage, true);
  const studentCreatedNotice = await request(base, '/api/notifications', { token: student });
  assert.equal(studentCreatedNotice.status, 200, JSON.stringify(studentCreatedNotice.body));
  assert.ok(studentCreatedNotice.body.data.items.some(item => item.type === 'activity' && item.targetType === 'activity' && item.targetId === activity.id && item.content.includes('发布了新活动')));
  const peerCreatedNotice = await request(base, '/api/notifications', { token: peer });
  assert.ok(peerCreatedNotice.body.data.items.some(item => item.type === 'activity' && item.targetType === 'activity' && item.targetId === activity.id));

  const studentView = await request(base, '/api/activities', { token: student });
  const inWeek = studentView.body.data.thisWeek.find(item => item.id === activity.id);
  assert.ok(inWeek, 'new activity should be in thisWeek');
  assert.equal(inWeek.type, '运动');
  assert.equal(inWeek.posts.length, 0);
  assert.equal(inWeek.canViewMemories, true);
  assert.equal('comments' in inWeek, false);
  assert.equal(inWeek.commentCount, undefined);
  assert.equal(inWeek.canManage, false);

  const studentActivityRes = await request(base, '/api/activities', { token: student, method: 'POST', body: { title: '学生发起的周末读书会', type: '读书会', description: '一起读一本书，交换彼此的批注', startsAt, locationName: '图书馆三楼', address: '深圳市南山区', latitude: 22.56, longitude: 113.98 } });
  assert.equal(studentActivityRes.status, 201, JSON.stringify(studentActivityRes.body));
  const studentActivity = studentActivityRes.body.data;
  assert.equal(studentActivity.createdBy, 'user_wang');
  assert.equal(studentActivity.canManage, true);
  assert.equal(studentActivity.latitude, 22.56);
  const adminPublishedNotice = await request(base, '/api/notifications', { token: admin });
  assert.ok(adminPublishedNotice.body.data.items.some(item => item.type === 'activity' && item.targetType === 'activity' && item.targetId === studentActivity.id && item.content.includes('发布了新活动')));
  const studentOwnView = await request(base, '/api/activities', { token: student });
  assert.equal(studentOwnView.body.data.thisWeek.find(item => item.id === studentActivity.id).canManage, true);
  const adminStudentActivityView = await request(base, '/api/activities', { token: admin });
  assert.equal(adminStudentActivityView.body.data.thisWeek.find(item => item.id === studentActivity.id).canManage, true);
  const peerStudentActivityView = await request(base, '/api/activities', { token: peer });
  assert.equal(peerStudentActivityView.body.data.thisWeek.find(item => item.id === studentActivity.id).canManage, false);

  const forbiddenEditAdminActivity = await request(base, `/api/activities/${activity.id}`, { token: student, method: 'PUT', body: { title: '越权编辑管理员活动' } });
  assert.equal(forbiddenEditAdminActivity.status, 403);
  assert.equal(forbiddenEditAdminActivity.body.error.code, 'FORBIDDEN');
  const forbiddenDeleteAdminActivity = await request(base, `/api/activities/${activity.id}`, { token: student, method: 'DELETE' });
  assert.equal(forbiddenDeleteAdminActivity.status, 403);
  assert.equal(forbiddenDeleteAdminActivity.body.error.code, 'FORBIDDEN');
  const forbiddenPeerEdit = await request(base, `/api/activities/${studentActivity.id}`, { token: peer, method: 'PUT', body: { title: '同伴越权编辑' } });
  assert.equal(forbiddenPeerEdit.status, 403);
  const forbiddenPeerDelete = await request(base, `/api/activities/${studentActivity.id}`, { token: peer, method: 'DELETE' });
  assert.equal(forbiddenPeerDelete.status, 403);
  const studentImageForm = new FormData();
  studentImageForm.append('images', imageBlob(), 'student.png');
  const forbiddenPeerImages = await request(base, `/api/activities/${studentActivity.id}/images`, { token: peer, method: 'POST', body: studentImageForm });
  assert.equal(forbiddenPeerImages.status, 403);
  const ownStudentImage = await request(base, `/api/activities/${studentActivity.id}/images`, { token: student, method: 'POST', body: studentImageForm });
  assert.equal(ownStudentImage.status, 201, JSON.stringify(ownStudentImage.body));
  assert.equal(ownStudentImage.body.data.images.length, 1);
  const studentEdited = await request(base, `/api/activities/${studentActivity.id}`, { token: student, method: 'PUT', body: { title: '学生发起的周末读书会 · 改期', type: '读书会', description: '一起读一本书，交换彼此的批注', startsAt, locationName: '图书馆三楼' } });
  assert.equal(studentEdited.status, 200, JSON.stringify(studentEdited.body));
  assert.equal(studentEdited.body.data.title, '学生发起的周末读书会 · 改期');
  assert.equal(studentEdited.body.data.createdBy, 'user_wang');
  assert.equal(studentEdited.body.data.canManage, true);
  assert.equal(studentEdited.body.data.images.length, 1);
  const adminEditedStudent = await request(base, `/api/activities/${studentActivity.id}`, { token: admin, method: 'PUT', body: { title: '学生发起的周末读书会 · 管理员补充' } });
  assert.equal(adminEditedStudent.status, 200, JSON.stringify(adminEditedStudent.body));
  assert.equal(adminEditedStudent.body.data.title, '学生发起的周末读书会 · 管理员补充');
  assert.equal(adminEditedStudent.body.data.createdBy, 'user_wang');
  assert.equal(adminEditedStudent.body.data.canManage, true);
  const forbiddenPeerDeleteImage = await request(base, `/api/activities/${studentActivity.id}/images/0`, { token: peer, method: 'DELETE' });
  assert.equal(forbiddenPeerDeleteImage.status, 403);
  const studentDeletedImage = await request(base, `/api/activities/${studentActivity.id}/images/0`, { token: student, method: 'DELETE' });
  assert.equal(studentDeletedImage.status, 200, JSON.stringify(studentDeletedImage.body));
  assert.equal(studentDeletedImage.body.data.images.length, 0);

  const poster = await fetch(`${base}${activity.posterUrl}`, { headers: { Authorization: `Bearer ${student}` } });
  assert.equal(poster.status, 200);
  assert.ok((await poster.arrayBuffer()).byteLength > 0);
  assert.match(poster.headers.get('cache-control') || '', /private/);
  assert.match(poster.headers.get('cache-control') || '', /immutable/);
  assert.match(poster.headers.get('vary') || '', /Authorization/i);
  const posterThumb = await fetch(`${base}${activity.posterUrl}&w=480`, { headers: { Authorization: `Bearer ${student}` } });
  assert.equal(posterThumb.status, 200);
  assert.equal(posterThumb.headers.get('content-type'), 'image/jpeg');
  assert.match(posterThumb.headers.get('cache-control') || '', /immutable/);
  assert.ok((await posterThumb.arrayBuffer()).byteLength > 0);
  const posterNoAuth = await fetch(`${base}${activity.posterUrl}`);
  assert.equal(posterNoAuth.status, 401);
  const posterThumbNoAuth = await fetch(`${base}${activity.posterUrl}&w=480`);
  assert.equal(posterThumbNoAuth.status, 401);
  const image = await fetch(`${base}${activity.images[0].url}`, { headers: { Authorization: `Bearer ${student}` } });
  assert.equal(image.status, 200);
  const fallbackImage = await fetch(`${base}${activity.images[0].url}&w=480`, { headers: { Authorization: `Bearer ${student}` } });
  assert.equal(fallbackImage.status, 200);
  assert.equal(fallbackImage.headers.get('content-type'), 'image/png');

  const postForm = new FormData();
  postForm.append('content', '山顶的风好舒服');
  postForm.append('images', imageBlob(), '1.png');
  postForm.append('images', imageBlob(), '2.png');
  postForm.append('videos', videoBlob(), 'clip.mp4');
  const posted = await request(base, `/api/activities/${activity.id}/posts`, { token: student, method: 'POST', body: postForm });
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  assert.equal(posted.body.data.posts.length, 1);
  const post = posted.body.data.posts[0];
  assert.equal(post.content, '山顶的风好舒服');
  assert.equal(post.images.length, 2);
  assert.equal(post.videos.length, 1);
  assert.equal(post.isMine, true);
  const peerMemoryNotice = await request(base, '/api/notifications', { token: peer });
  assert.equal(peerMemoryNotice.status, 200, JSON.stringify(peerMemoryNotice.body));
  assert.ok(peerMemoryNotice.body.data.items.some(item => item.type === 'comment' && item.targetType === 'activity' && item.targetId === activity.id && item.content.includes('分享了新回忆')));
  const postImage = await fetch(`${base}${post.images[0].url}`, { headers: { Authorization: `Bearer ${student}` } });
  assert.equal(postImage.status, 200);
  const postVideo = await fetch(`${base}${post.videos[0].url}`, { headers: { Authorization: `Bearer ${student}` } });
  assert.equal(postVideo.status, 200);
  assert.equal(postVideo.headers.get('content-type'), 'video/mp4');
  assert.equal((await postVideo.arrayBuffer()).byteLength > 0, true);
  const postVideoNoAuth = await fetch(`${base}${post.videos[0].url}`);
  assert.equal(postVideoNoAuth.status, 401);
  const duplicatePostVideoForm = new FormData();
  duplicatePostVideoForm.append('video', videoBlob(), 'extra.mp4');
  const duplicatePostVideo = await request(base, `/api/activities/${activity.id}/posts/${post.id}/videos`, { token: student, method: 'POST', body: duplicatePostVideoForm });
  assert.equal(duplicatePostVideo.status, 400, JSON.stringify(duplicatePostVideo.body));
  const invalidVideoForm = new FormData();
  invalidVideoForm.append('videos', new Blob([Buffer.from('not-a-video')], { type: 'text/plain' }), 'bad.txt');
  const invalidVideo = await request(base, `/api/activities/${activity.id}/posts`, { token: student, method: 'POST', body: invalidVideoForm });
  assert.equal(invalidVideo.status, 400, JSON.stringify(invalidVideo.body));
  assert.equal(invalidVideo.body.error.code, 'INVALID_FILE_TYPE');

  const emptyPost = await request(base, `/api/activities/${activity.id}/posts`, { token: student, method: 'POST', body: { content: '   ' } });
  assert.equal(emptyPost.status, 400, JSON.stringify(emptyPost.body));

  const adminText = await request(base, `/api/activities/${activity.id}/posts`, { token: admin, method: 'POST', body: { content: '管理员补充的文字回忆' } });
  assert.equal(adminText.status, 201, JSON.stringify(adminText.body));
  assert.equal(adminText.body.data.posts.length, 2);
  const adminMemory = adminText.body.data.posts.find(item => item.content === '管理员补充的文字回忆');
  assert.ok(adminMemory, '管理员应能补充纯文字回忆');
  assert.equal(adminMemory.images.length, 0);
  assert.equal(adminMemory.isMine, true);
  assert.equal(adminMemory.canDelete, true);
  const adminPostId = adminMemory.id;

  const miniForm = new FormData();
  miniForm.append('images', imageBlob(), 'first.png');
  const miniPost = await request(base, `/api/activities/${activity.id}/posts`, { token: peer, method: 'POST', body: miniForm });
  assert.equal(miniPost.status, 201, JSON.stringify(miniPost.body));
  const miniPostId = miniPost.body.data.posts.find(item => item.isMine).id;
  const appendForm = new FormData();
  appendForm.append('image', imageBlob(), 'second.png');
  const appended = await request(base, `/api/activities/${activity.id}/posts/${miniPostId}/images`, { token: peer, method: 'POST', body: appendForm });
  assert.equal(appended.status, 201, JSON.stringify(appended.body));
  const appendedPost = appended.body.data.posts.find(item => item.id === miniPostId);
  assert.equal(appendedPost.images.length, 2);
  assert.equal(appendedPost.isMine, true);
  const appendVideoForm = new FormData();
  appendVideoForm.append('video', videoBlob(), 'mini.mp4');
  const appendedVideo = await request(base, `/api/activities/${activity.id}/posts/${miniPostId}/videos`, { token: peer, method: 'POST', body: appendVideoForm });
  assert.equal(appendedVideo.status, 201, JSON.stringify(appendedVideo.body));
  const appendedVideoPost = appendedVideo.body.data.posts.find(item => item.id === miniPostId);
  assert.equal(appendedVideoPost.videos.length, 1);
  const miniVideo = await fetch(`${base}${appendedVideoPost.videos[0].url}`, { headers: { Authorization: `Bearer ${student}` } });
  assert.equal(miniVideo.status, 200);
  assert.equal((await miniVideo.arrayBuffer()).byteLength > 0, true);
  const appendedDuplicateVideo = await request(base, `/api/activities/${activity.id}/posts/${miniPostId}/videos`, { token: peer, method: 'POST', body: appendVideoForm });
  assert.equal(appendedDuplicateVideo.status, 400);

  const forbiddenDeletePost = await request(base, `/api/activities/${activity.id}/posts/${post.id}`, { token: peer, method: 'DELETE' });
  assert.equal(forbiddenDeletePost.status, 403);
  const removedGuestbook = await request(base, `/api/activities/${activity.id}/comments`, { token: peer, method: 'POST', body: { content: '留言板已移除' } });
  assert.equal(removedGuestbook.status, 404);
  const removedGuestbookDelete = await request(base, `/api/activities/${activity.id}/comments/any`, { token: admin, method: 'DELETE' });
  assert.equal(removedGuestbookDelete.status, 404);

  const updateForm = new FormData();
  updateForm.append('title', '周末徒步 · 山顶看日落');
  updateForm.append('type', '桌游');
  updateForm.append('description', '一起爬山看风景，傍晚看日落');
  updateForm.append('startsAt', startsAt);
  updateForm.append('locationName', '塘朗山山顶');
  updateForm.append('address', '深圳市南山区');
  updateForm.append('latitude', '22.58');
  updateForm.append('longitude', '113.98');
  updateForm.append('removePoster', 'true');
  updateForm.append('attachments', imageBlob(), 'c.png');
  const updated = await request(base, `/api/activities/${activity.id}`, { token: admin, method: 'PUT', body: updateForm });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.data.title, '周末徒步 · 山顶看日落');
  assert.equal(updated.body.data.type, '桌游');
  assert.equal(updated.body.data.posterUrl, null);
  assert.equal(updated.body.data.images.length, 3);
  const blankTypeForm = new FormData();
  blankTypeForm.append('type', '   ');
  const blankType = await request(base, `/api/activities/${activity.id}`, { token: admin, method: 'PUT', body: blankTypeForm });
  assert.equal(blankType.status, 400);
  const reservedTypeForm = new FormData();
  reservedTypeForm.append('type', '其他类型');
  const reservedType = await request(base, `/api/activities/${activity.id}`, { token: admin, method: 'PUT', body: reservedTypeForm });
  assert.equal(reservedType.status, 400);
  const customTypeForm = new FormData();
  customTypeForm.append('type', '露营');
  const customTyped = await request(base, `/api/activities/${activity.id}`, { token: admin, method: 'PUT', body: customTypeForm });
  assert.equal(customTyped.status, 200, JSON.stringify(customTyped.body));
  assert.equal(customTyped.body.data.type, '露营');
  const customTypesView = await request(base, '/api/activities', { token: admin });
  assert.ok(customTypesView.body.data.types.includes('露营'));
  const removedImage = await request(base, `/api/activities/${activity.id}/images/0`, { token: admin, method: 'DELETE' });
  assert.equal(removedImage.status, 200, JSON.stringify(removedImage.body));
  assert.equal(removedImage.body.data.images.length, 2);

  const invalidCoordForm = new FormData();
  invalidCoordForm.append('latitude', '22.5');
  const invalidCoord = await request(base, `/api/activities/${activity.id}`, { token: admin, method: 'PUT', body: invalidCoordForm });
  assert.equal(invalidCoord.status, 400);

  const pastForm = new FormData();
  pastForm.append('startsAt', '2026-01-10T02:00:00.000Z');
  const movedPast = await request(base, `/api/activities/${activity.id}`, { token: admin, method: 'PUT', body: pastForm });
  assert.equal(movedPast.status, 200, JSON.stringify(movedPast.body));
  assert.equal(movedPast.body.data.startsAt, '2026-01-10T02:00:00.000Z');
  const pastView = await request(base, '/api/activities', { token: student });
  assert.equal(pastView.body.data.thisWeek.some(item => item.id === activity.id), false);
  assert.ok(pastView.body.data.past.some(item => item.id === activity.id));

  const missingLike = await request(base, '/api/activities/not_exists/like', { token: student, method: 'POST' });
  assert.equal(missingLike.status, 404);
  const firstLike = await request(base, `/api/activities/${activity.id}/like`, { token: student, method: 'POST' });
  assert.equal(firstLike.status, 200, JSON.stringify(firstLike.body));
  assert.equal(firstLike.body.data.id, activity.id);
  assert.equal(firstLike.body.data.likeCount, 1);
  assert.equal(firstLike.body.data.likedByMe, true);
  assert.deepEqual(firstLike.body.data.likers, [{ id: 'user_wang', displayName: '王声与', count: 1 }]);
  const adminLikeNotice = await request(base, '/api/notifications', { token: admin });
  assert.equal(adminLikeNotice.status, 200, JSON.stringify(adminLikeNotice.body));
  assert.equal(adminLikeNotice.body.data.items.some(item => item.type === 'like' && item.targetType === 'activity' && item.targetId === activity.id), false);
  const peerLikeNotice = await request(base, '/api/notifications', { token: peer });
  assert.equal(peerLikeNotice.body.data.items.some(item => item.type === 'like' && item.targetType === 'activity' && item.targetId === activity.id), false);
  const likedView = await request(base, '/api/activities', { token: student });
  const likedItem = likedView.body.data.past.find(item => item.id === activity.id);
  assert.equal(likedItem.likeCount, 1);
  assert.equal(likedItem.likedByMe, true);
  assert.deepEqual(likedItem.likers, [{ id: 'user_wang', displayName: '王声与', count: 1 }]);
  assert.equal(likedItem.canLike, true);

  const creatorLike = await request(base, `/api/activities/${activity.id}/like`, { token: admin, method: 'POST' });
  assert.equal(creatorLike.status, 200, JSON.stringify(creatorLike.body));
  assert.equal(creatorLike.body.data.likeCount, 2);
  assert.equal(creatorLike.body.data.likedByMe, true);
  const peerLike = await request(base, `/api/activities/${activity.id}/like`, { token: peer, method: 'POST' });
  assert.equal(peerLike.status, 200, JSON.stringify(peerLike.body));
  assert.equal(peerLike.body.data.likeCount, 3);
  assert.equal(peerLike.body.data.likedByMe, true);
  const repeatLike = await request(base, `/api/activities/${activity.id}/like`, { token: student, method: 'POST' });
  assert.equal(repeatLike.status, 200, JSON.stringify(repeatLike.body));
  assert.equal(repeatLike.body.data.likeCount, 4);
  assert.equal(repeatLike.body.data.likedByMe, true);
  assert.equal(repeatLike.body.data.likers.length, 3);
  assert.deepEqual(repeatLike.body.data.likers.find(item => item.id === 'user_wang'), { id: 'user_wang', displayName: '王声与', count: 2 });
  const repeatedLikeNotice = await request(base, '/api/notifications', { token: admin });
  assert.equal(repeatedLikeNotice.status, 200, JSON.stringify(repeatedLikeNotice.body));
  assert.equal(repeatedLikeNotice.body.data.items.some(item => item.type === 'like' && item.targetType === 'activity' && item.targetId === activity.id), false);
  const peerLikedView = await request(base, '/api/activities', { token: peer });
  const peerLikedItem = peerLikedView.body.data.past.find(item => item.id === activity.id);
  assert.equal(peerLikedItem.likeCount, 4);
  assert.equal(peerLikedItem.likedByMe, true);
  assert.equal(peerLikedItem.likers.length, 3);
  assert.equal(peerLikedItem.likers.find(item => item.id === 'user_wang').count, 2);

  const createdTestUser = await request(base, '/api/users', { token: admin, method: 'POST', body: { account: 'test', displayName: '测试用户', role: 'STUDENT', initialPassword: 'Test@1234' } });
  assert.equal(createdTestUser.status, 201, JSON.stringify(createdTestUser.body));
  const testUser = createdTestUser.body.data.user;
  const test = await login(base, 'test', 'Test@1234');
  const testPostForm = new FormData();
  testPostForm.append('images', imageBlob(), 'test.png');
  const testPost = await request(base, `/api/activities/${activity.id}/posts`, { token: test, method: 'POST', body: testPostForm });
  assert.equal(testPost.status, 403);
  assert.equal(testPost.body.error.code, 'TEST_READ_ONLY');
  const testTextPost = await request(base, `/api/activities/${activity.id}/posts`, { token: test, method: 'POST', body: { content: 'test 的文字回忆' } });
  assert.equal(testTextPost.status, 403);
  assert.equal(testTextPost.body.error.code, 'TEST_READ_ONLY');
  const testLike = await request(base, `/api/activities/${activity.id}/like`, { token: test, method: 'POST' });
  assert.equal(testLike.status, 403);
  assert.equal(testLike.body.error.code, 'TEST_READ_ONLY');
  const testCreateActivity = await request(base, '/api/activities', { token: test, method: 'POST', body: { title: 'test 发布活动', type: '运动', description: '不允许发布', startsAt, locationName: '测试地点' } });
  assert.equal(testCreateActivity.status, 403);
  assert.equal(testCreateActivity.body.error.code, 'TEST_READ_ONLY');
  const testEditStudentActivity = await request(base, `/api/activities/${studentActivity.id}`, { token: test, method: 'PUT', body: { title: 'test 越权编辑' } });
  assert.equal(testEditStudentActivity.status, 403);
  assert.equal(testEditStudentActivity.body.error.code, 'TEST_READ_ONLY');
  const testDeleteStudentActivity = await request(base, `/api/activities/${studentActivity.id}`, { token: test, method: 'DELETE' });
  assert.equal(testDeleteStudentActivity.status, 403);
  assert.equal(testDeleteStudentActivity.body.error.code, 'TEST_READ_ONLY');
  const testStudentImagesForm = new FormData();
  testStudentImagesForm.append('images', imageBlob(), 'test-student-activity.png');
  const testStudentActivityImages = await request(base, `/api/activities/${studentActivity.id}/images`, { token: test, method: 'POST', body: testStudentImagesForm });
  assert.equal(testStudentActivityImages.status, 403);
  assert.equal(testStudentActivityImages.body.error.code, 'TEST_READ_ONLY');
  await app.locals.store.transaction(data => {
    data.activityPosts.push({ id: 'activitypost_test_visible', activityId: activity.id, userId: testUser.id, content: 'test 的隐藏回忆记录', images: [], createdAt: new Date().toISOString() });
  });
  const studentCheck = await request(base, '/api/activities', { token: student });
  const studentActivityView = studentCheck.body.data.past.find(item => item.id === activity.id);
  assert.ok(studentActivityView);
  assert.equal(studentActivityView.canViewMemories, true);
  assert.equal(studentActivityView.canViewStats, true);
  assert.equal(studentActivityView.canLike, true);
  assert.equal(studentActivityView.likeCount, 4);
  assert.equal(studentActivityView.likedByMe, true);
  assert.equal(studentActivityView.likers.length, 3);
  assert.equal(studentActivityView.likers.find(item => item.id === 'user_wang').count, 2);
  assert.ok(studentActivityView.posts.some(item => item.id === post.id));
  assert.ok(studentActivityView.posts.some(item => item.id === adminPostId));
  assert.equal(studentActivityView.posts.some(item => item.id === 'activitypost_test_visible'), false);
  assert.equal('comments' in studentActivityView, false);
  assert.equal(JSON.stringify(studentCheck.body.data).includes('test 的隐藏'), false);
  const testView = await request(base, '/api/activities', { token: test });
  assert.equal(testView.body.data.canPublish, false);
  const testActivity = testView.body.data.past.find(item => item.id === activity.id);
  assert.ok(testActivity);
  assert.equal(testActivity.canManage, false);
  assert.equal(testView.body.data.thisWeek.find(item => item.id === studentActivity.id).canManage, false);
  assert.equal(testActivity.title, '周末徒步 · 山顶看日落');
  assert.equal(testActivity.description, '一起爬山看风景，傍晚看日落');
  assert.equal(testActivity.canViewMemories, false);
  assert.equal(testActivity.canViewStats, false);
  assert.equal(testActivity.canLike, false);
  assert.equal(testActivity.likeCount, 0);
  assert.equal(testActivity.likedByMe, false);
  assert.deepEqual(testActivity.likers, []);
  assert.equal(testActivity.postCount, 0);
  assert.deepEqual(testActivity.posts, []);
  assert.equal('comments' in testActivity, false);
  assert.equal(JSON.stringify(testView.body.data).includes('test 的隐藏回忆记录'), false);
  assert.equal(JSON.stringify(testView.body.data).includes('山顶的风好舒服'), false);
  assert.equal(JSON.stringify(testView.body.data).includes('管理员补充的文字回忆'), false);
  const testPostImage = await fetch(`${base}${post.images[0].url}`, { headers: { Authorization: `Bearer ${test}` } });
  assert.equal(testPostImage.status, 404);
  const testPostVideo = await fetch(`${base}${post.videos[0].url}`, { headers: { Authorization: `Bearer ${test}` } });
  assert.equal(testPostVideo.status, 404);
  const remainingImageUrl = removedImage.body.data.images[0].url;
  const testActivityImage = await fetch(`${base}${remainingImageUrl}`, { headers: { Authorization: `Bearer ${test}` } });
  assert.equal(testActivityImage.status, 200);
  const testAppendForm = new FormData();
  testAppendForm.append('image', imageBlob(), 'test-append.png');
  const testAppend = await request(base, `/api/activities/${activity.id}/posts/${post.id}/images`, { token: test, method: 'POST', body: testAppendForm });
  assert.equal(testAppend.status, 403);
  assert.equal(testAppend.body.error.code, 'TEST_READ_ONLY');
  const testDeletePost = await request(base, `/api/activities/${activity.id}/posts/activitypost_test_visible`, { token: test, method: 'DELETE' });
  assert.equal(testDeletePost.status, 403);
  assert.equal(testDeletePost.body.error.code, 'TEST_READ_ONLY');

  const batchActivityImages = new FormData();
  batchActivityImages.append('images', imageBlob(), 'batch-a.png');
  batchActivityImages.append('images', imageBlob(), 'batch-b.png');
  const forbiddenActivityBatch = await request(base, `/api/activities/${activity.id}/images`, { token: student, method: 'POST', body: batchActivityImages });
  assert.equal(forbiddenActivityBatch.status, 403);
  const appendedActivityBatch = await request(base, `/api/activities/${activity.id}/images`, { token: admin, method: 'POST', body: batchActivityImages });
  assert.equal(appendedActivityBatch.status, 201, JSON.stringify(appendedActivityBatch.body));
  assert.equal(appendedActivityBatch.body.data.images.length, 4);
  await app.locals.store.transaction(data => {
    const target = data.activities.find(item => item.id === activity.id);
    while (target.attachments.length < 299) target.attachments.push({ storedName: `${activity.id}_fake_${target.attachments.length}`, mimeType: 'image/png' });
  });
  const overflowActivityForm = new FormData();
  overflowActivityForm.append('images', imageBlob(), 'overflow-a.png');
  overflowActivityForm.append('images', imageBlob(), 'overflow-b.png');
  const overflowActivity = await request(base, `/api/activities/${activity.id}/images`, { token: admin, method: 'POST', body: overflowActivityForm });
  assert.equal(overflowActivity.status, 400, JSON.stringify(overflowActivity.body));
  assert.equal(overflowActivity.body.error.code, 'FILE_LIMIT');
  const lastActivityForm = new FormData();
  lastActivityForm.append('images', imageBlob(), 'last.png');
  const lastActivityImage = await request(base, `/api/activities/${activity.id}/images`, { token: admin, method: 'POST', body: lastActivityForm });
  assert.equal(lastActivityImage.status, 201, JSON.stringify(lastActivityImage.body));
  assert.equal(lastActivityImage.body.data.images.length, 300);
  const fullActivity = await request(base, `/api/activities/${activity.id}/images`, { token: admin, method: 'POST', body: lastActivityForm });
  assert.equal(fullActivity.status, 400, JSON.stringify(fullActivity.body));

  const batchPostImages = new FormData();
  batchPostImages.append('images', imageBlob(), 'post-batch-a.png');
  batchPostImages.append('images', imageBlob(), 'post-batch-b.png');
  const appendedPostBatch = await request(base, `/api/activities/${activity.id}/posts/${miniPostId}/images`, { token: peer, method: 'POST', body: batchPostImages });
  assert.equal(appendedPostBatch.status, 201, JSON.stringify(appendedPostBatch.body));
  assert.equal(appendedPostBatch.body.data.posts.find(item => item.id === miniPostId).images.length, 4);
  await app.locals.store.transaction(data => {
    const target = data.activityPosts.find(item => item.id === miniPostId);
    while (target.images.length < 299) target.images.push({ storedName: `${miniPostId}_fake_${target.images.length}`, mimeType: 'image/png' });
  });
  const overflowPostBatch = await request(base, `/api/activities/${activity.id}/posts/${miniPostId}/images`, { token: peer, method: 'POST', body: batchPostImages });
  assert.equal(overflowPostBatch.status, 400, JSON.stringify(overflowPostBatch.body));
  assert.equal(overflowPostBatch.body.error.code, 'FILE_LIMIT');
  const lastPostForm = new FormData();
  lastPostForm.append('image', imageBlob(), 'post-last.png');
  const lastPostImage = await request(base, `/api/activities/${activity.id}/posts/${miniPostId}/images`, { token: peer, method: 'POST', body: lastPostForm });
  assert.equal(lastPostImage.status, 201, JSON.stringify(lastPostImage.body));
  assert.equal(lastPostImage.body.data.posts.find(item => item.id === miniPostId).images.length, 300);
  const fullPost = await request(base, `/api/activities/${activity.id}/posts/${miniPostId}/images`, { token: peer, method: 'POST', body: lastPostForm });
  assert.equal(fullPost.status, 400, JSON.stringify(fullPost.body));

  const uploadsBefore = await fs.readdir(path.join(app.locals.store.directory, 'uploads'));
  assert.ok(uploadsBefore.some(name => name.startsWith(`${activity.id}_`)));
  const deleted = await request(base, `/api/activities/${activity.id}`, { token: admin, method: 'DELETE' });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal((app.locals.store.data.activityLikes || []).filter(item => item.activityId === activity.id).length, 0);
  const afterDelete = await request(base, '/api/activities', { token: student });
  assert.equal(afterDelete.body.data.past.some(item => item.id === activity.id), false);
  assert.equal(afterDelete.body.data.thisWeek.some(item => item.id === activity.id), false);
  const uploadsAfter = await fs.readdir(path.join(app.locals.store.directory, 'uploads'));
  assert.equal(uploadsAfter.some(name => name.startsWith(`${activity.id}_`) || name.startsWith(`${post.id}_`) || name.startsWith(`${miniPostId}_`)), false);
  const posterGone = await request(base, `/api/activities/${activity.id}/poster`, { token: student });
  assert.equal(posterGone.status, 404);
  const studentActivityDelete = await request(base, `/api/activities/${studentActivity.id}`, { token: student, method: 'DELETE' });
  assert.equal(studentActivityDelete.status, 200, JSON.stringify(studentActivityDelete.body));
  const afterStudentDelete = await request(base, '/api/activities', { token: student });
  assert.equal(afterStudentDelete.body.data.thisWeek.some(item => item.id === studentActivity.id), false);
});

test('特殊测试账号 test：内容隔离与跨用户查看规则', { timeout: 60000 }, async t => {
  const { base } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const peerTaskForm = new FormData();
  peerTaskForm.append('note', '张轩翊的公开个人任务');
  peerTaskForm.append('deadline', new Date(Date.now() + 3 * 86400000).toISOString());
  const peerTaskRes = await request(base, '/api/tasks', { token: peer, method: 'POST', body: peerTaskForm });
  assert.equal(peerTaskRes.status, 201, JSON.stringify(peerTaskRes.body));
  const peerTaskId = peerTaskRes.body.data.id;

  const createdUser = await request(base, '/api/users', { token: admin, method: 'POST', body: { account: 'test', displayName: '测试用户', role: 'STUDENT', initialPassword: 'Test@1234' } });
  assert.equal(createdUser.status, 201, JSON.stringify(createdUser.body));
  const testUser = createdUser.body.data.user;
  assert.equal(testUser.account, 'test');
  const test = await login(base, 'test', 'Test@1234');

  const testTaskForm = new FormData();
  testTaskForm.append('note', 'test 的隔离任务');
  testTaskForm.append('deadline', new Date(Date.now() + 3 * 86400000).toISOString());
  const testTaskRes = await request(base, '/api/tasks', { token: test, method: 'POST', body: testTaskForm });
  assert.equal(testTaskRes.status, 201, JSON.stringify(testTaskRes.body));
  const testTaskId = testTaskRes.body.data.id;

  const testBookRes = await request(base, '/api/books', { token: test, method: 'POST', body: { title: 'test 的阅读记录', author: '测试', category: '其他', recommendation: '只有 test 自己可以看到这本书。' } });
  assert.equal(testBookRes.status, 201, JSON.stringify(testBookRes.body));
  const testBookId = testBookRes.body.data.id;
  assert.equal(testBookRes.body.data.ownerId, testUser.id);

  const testProjectRes = await request(base, '/api/projects', { token: test, method: 'POST', body: { name: 'test 的项目', description: '只有 test 自己可以看到这个项目。', plannedAt: '2026-12-25' } });
  assert.equal(testProjectRes.status, 201, JSON.stringify(testProjectRes.body));
  const testProjectId = testProjectRes.body.data.id;

  const testSportProjectRes = await request(base, '/api/sports/projects', { token: test, method: 'POST', body: { name: 'test 专属体育项目', unit: '次', higherIsBetter: true } });
  assert.equal(testSportProjectRes.status, 201, JSON.stringify(testSportProjectRes.body));
  const testSportProjectId = testSportProjectRes.body.data.id;
  assert.equal(testSportProjectRes.body.data.ownerId, testUser.id);

  const testSportRecordRes = await request(base, '/api/sports/records', { token: test, method: 'POST', body: { projectId: 'sport_running', value: 188, occurredAt: '2026-12-12', note: 'test 记录' } });
  assert.equal(testSportRecordRes.status, 201, JSON.stringify(testSportRecordRes.body));

  const testScoreRes = await request(base, '/api/score-requests', { token: test, method: 'POST', body: { subjectId: 'sub_math', score: 80, source: 'PRACTICE', occurredAt: '2026-12-12', note: 'test 成绩' } });
  assert.equal(testScoreRes.status, 201, JSON.stringify(testScoreRes.body));

  const expectTestReadOnly = res => {
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'TEST_READ_ONLY');
  };
  expectTestReadOnly(await request(base, `/api/tasks/${peerTaskId}/like`, { token: test, method: 'POST' }));
  expectTestReadOnly(await request(base, `/api/tasks/${peerTaskId}/dislike`, { token: test, method: 'POST' }));
  expectTestReadOnly(await request(base, `/api/tasks/${peerTaskId}/feedback`, { token: test, method: 'POST', body: { content: 'test 的私下建议' } }));
  expectTestReadOnly(await request(base, `/api/tasks/${peerTaskId}/completion-like`, { token: test, method: 'POST', body: { targetUserId: 'user_wang' } }));
  expectTestReadOnly(await request(base, `/api/tasks/${peerTaskId}/completion-dislike`, { token: test, method: 'POST', body: { targetUserId: 'user_wang' } }));
  expectTestReadOnly(await request(base, '/api/sports/records/sportrec_demo_1/like', { token: test, method: 'POST' }));
  expectTestReadOnly(await request(base, '/api/sports/records/sportrec_demo_1/dislike', { token: test, method: 'POST' }));
  expectTestReadOnly(await request(base, '/api/sports/records/sportrec_demo_1/feedback', { token: test, method: 'POST', body: { content: 'test 的体育建议' } }));
  expectTestReadOnly(await request(base, '/api/wrong-questions/wrong_demo_1/helps', { token: test, method: 'POST', body: { content: 'test 的错题帮助' } }));
  expectTestReadOnly(await request(base, '/api/wrong-helps/whelp_demo_1/flowers', { token: test, method: 'POST' }));

  // 其他用户（学生与管理员）看不到任何 test 相关内容
  const adminUsers = await request(base, '/api/users', { token: admin });
  assert.equal(adminUsers.status, 200);
  assert.equal(adminUsers.body.data.some(user => user.account === 'test' || user.id === testUser.id), false);

  for (const token of [admin, student]) {
    const boot = await request(base, '/api/bootstrap', { token });
    assert.equal(boot.status, 200);
    assert.equal(boot.body.data.students.some(user => user.id === testUser.id || user.account === 'test'), false);

    const tasks = await request(base, '/api/tasks', { token });
    assert.equal(tasks.status, 200);
    assert.equal(tasks.body.data.some(task => task.id === testTaskId || task.owner?.id === testUser.id), false);
    const peerTask = tasks.body.data.find(task => task.id === peerTaskId);
    assert.equal(peerTask.likeCount, 0);

    const books = await request(base, '/api/books', { token });
    assert.equal(books.status, 200);
    assert.equal(books.body.data.some(book => book.id === testBookId), false);

    const sports = await request(base, '/api/sports/overview', { token });
    assert.equal(sports.status, 200);
    assert.equal(sports.body.data.projects.some(project => project.id === testSportProjectId), false);
    assert.equal(JSON.stringify(sports.body.data).includes(testUser.id), false);

    const scoreRequests = await request(base, '/api/score-requests', { token });
    assert.equal(scoreRequests.status, 200);
    assert.equal(scoreRequests.body.data.some(item => item.userId === testUser.id || item.user?.account === 'test'), false);
  }

  const adminAudit = await request(base, '/api/audit-logs', { token: admin });
  assert.equal(adminAudit.status, 200);
  assert.equal(adminAudit.body.data.some(log => log.actorId === testUser.id || log.actor?.account === 'test'), false);

  const studentProjects = await request(base, '/api/projects', { token: student });
  assert.equal(studentProjects.status, 200);
  assert.equal(studentProjects.body.data.some(project => project.id === testProjectId), false);

  const studentNotifications = await request(base, '/api/notifications', { token: student });
  assert.equal(studentNotifications.status, 200);
  assert.equal(studentNotifications.body.data.items.some(item => item.actor?.account === 'test'), false);

  const peerNotifications = await request(base, '/api/notifications', { token: peer });
  assert.equal(peerNotifications.status, 200);
  assert.equal(peerNotifications.body.data.items.some(item => item.actor?.account === 'test'), false);
  assert.equal(peerNotifications.body.data.items.some(item => item.targetId === peerTaskId), false);

  const adminOverview = await request(base, '/api/admin/overview', { token: admin });
  assert.equal(adminOverview.status, 200);
  assert.equal(adminOverview.body.data.students.some(item => item.user.id === testUser.id || item.user.account === 'test'), false);
  assert.equal(JSON.stringify(adminOverview.body.data).includes(testUser.id), false);

  const adminTestDashboard = await request(base, `/api/dashboard?userId=${testUser.id}`, { token: admin });
  assert.equal(adminTestDashboard.status, 404);
  const adminTestScores = await request(base, `/api/scores?userId=${testUser.id}`, { token: admin });
  assert.equal(adminTestScores.status, 200);
  assert.deepEqual(adminTestScores.body.data, []);
  const adminPatchTest = await request(base, `/api/users/${testUser.id}`, { token: admin, method: 'PATCH', body: { status: 'DISABLED' } });
  assert.equal(adminPatchTest.status, 404);
  const adminResetTest = await request(base, `/api/users/${testUser.id}/reset-password`, { token: admin, method: 'POST' });
  assert.equal(adminResetTest.status, 404);
  const adminDeleteTestTask = await request(base, `/api/tasks/${testTaskId}`, { token: admin, method: 'DELETE' });
  assert.equal(adminDeleteTestTask.status, 404);

  const studentLikeTestTask = await request(base, `/api/tasks/${testTaskId}/like`, { token: student, method: 'POST' });
  assert.equal(studentLikeTestTask.status, 404);
  const studentAccessTestProject = await request(base, `/api/projects/${testProjectId}/comments`, { token: student, method: 'POST', body: { content: '越权评论' } });
  assert.equal(studentAccessTestProject.status, 404);
  const studentEditTestBook = await request(base, `/api/books/${testBookId}`, { token: student, method: 'PUT', body: { title: '越权编辑' } });
  assert.equal(studentEditTestBook.status, 404);

  const studentPeer = await request(base, '/api/peer-comparison?subjectId=sub_math', { token: student });
  assert.equal(studentPeer.status, 200);
  assert.equal(studentPeer.body.data.rows.some(row => row.userId === testUser.id), false);

  // test 可以看到其他人的任务、成绩、体育
  const testTasks = await request(base, '/api/tasks', { token: test });
  assert.equal(testTasks.status, 200);
  assert.ok(testTasks.body.data.some(task => task.id === testTaskId));
  assert.ok(testTasks.body.data.some(task => task.id === peerTaskId));
  const likedPeerTaskForTest = testTasks.body.data.find(task => task.id === peerTaskId);
  assert.equal(likedPeerTaskForTest.likeCount, 0);
  assert.equal(likedPeerTaskForTest.likedByMe, false);
  assert.equal(likedPeerTaskForTest.canViewReactions, false);
  assert.deepEqual(likedPeerTaskForTest.likeBreakdown, []);
  const studentSports = await request(base, '/api/sports/overview', { token: student });
  const demoRecord = studentSports.body.data.records.find(record => record.id === 'sportrec_demo_1');
  assert.equal(demoRecord.likeCount, 0);
  assert.equal(demoRecord.likedByMe, false);

  const testPeer = await request(base, '/api/peer-comparison?subjectId=sub_math', { token: test });
  assert.equal(testPeer.status, 200);
  const otherScoreRow = testPeer.body.data.rows.find(row => row.userId === 'user_wang');
  assert.ok(otherScoreRow);
  assert.equal(otherScoreRow.isSelf, false);
  assert.equal(typeof otherScoreRow.score, 'number');
  assert.equal(testPeer.body.data.rows.some(row => row.userId === 'user_zhang'), true);

  const testSports = await request(base, '/api/sports/overview', { token: test });
  assert.equal(testSports.status, 200);
  assert.ok(testSports.body.data.projects.some(project => project.id === testSportProjectId));
  assert.ok(testSports.body.data.records.some(record => record.userId === testUser.id));
  assert.ok(testSports.body.data.partnerFeed.some(record => record.userId === 'user_wang'));
  assert.ok(testSports.body.data.monthly.activity.some(item => item.userId === 'user_wang'));

  // test 的阅读与项目只能看到自己的，不能看到同伴的
  const testBooks = await request(base, '/api/books', { token: test });
  assert.equal(testBooks.status, 200);
  assert.equal(testBooks.body.data.length, 1);
  assert.equal(testBooks.body.data[0].id, testBookId);
  const testProjects = await request(base, '/api/projects', { token: test });
  assert.equal(testProjects.status, 200);
  assert.equal(testProjects.body.data.length, 1);
  assert.equal(testProjects.body.data[0].id, testProjectId);
  const testLikePeerBook = await request(base, '/api/books/book_wang_1/like', { token: test, method: 'POST' });
  assert.equal(testLikePeerBook.status, 404);
  const testCommentPeerProject = await request(base, '/api/projects/project_demo_3/comments', { token: test, method: 'POST', body: { content: '越权评论同伴项目' } });
  assert.equal(testCommentPeerProject.status, 404);
});

test('同窗问题：发布、解答、采纳、权限与 test 隔离', async t => {
  const { base, app } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const missing = await request(base, '/api/peer-questions', { token: student, method: 'POST', body: { title: '', description: '' } });
  assert.equal(missing.status, 400);
  const created = await request(base, '/api/peer-questions', { token: student, method: 'POST', body: { title: '周末计划总落空怎么办？', description: '每次都列很多计划，到了周末只想躺着，怎么调整？' } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const questionId = created.body.data.id;
  assert.equal(created.body.data.author.id, 'user_wang');
  assert.equal(created.body.data.status, 'OPEN');
  assert.equal(created.body.data.isMine, true);
  assert.equal(created.body.data.answerCount, 0);

  const peerNotifs = await request(base, '/api/notifications', { token: peer });
  assert.equal(peerNotifs.status, 200);
  const publishNotice = peerNotifs.body.data.items.find(item => item.targetType === 'peerQuestion' && item.targetId === questionId);
  assert.ok(publishNotice, '其他伙伴应收到发布问题的消息提醒');
  assert.equal(publishNotice.type, 'peerQuestion');
  assert.ok(publishNotice.content.includes('周末计划总落空怎么办'));
  const authorNotifs = await request(base, '/api/notifications', { token: student });
  assert.equal(authorNotifs.body.data.items.some(item => item.targetType === 'peerQuestion' && item.targetId === questionId), false);

  const peerList = await request(base, '/api/peer-questions', { token: peer });
  assert.equal(peerList.status, 200);
  const peerQuestion = peerList.body.data.find(item => item.id === questionId);
  assert.ok(peerQuestion);
  assert.equal(peerQuestion.isMine, false);
  assert.equal(peerQuestion.answers.length, 0);

  const selfAnswer = await request(base, `/api/peer-questions/${questionId}/answers`, { token: student, method: 'POST', body: { content: '自己回答自己' } });
  assert.equal(selfAnswer.status, 400);
  const answered = await request(base, `/api/peer-questions/${questionId}/answers`, { token: peer, method: 'POST', body: { content: '先只定两件必须完成的事，其余作为加分项，降低启动难度。' } });
  assert.equal(answered.status, 201, JSON.stringify(answered.body));
  assert.equal(answered.body.data.answerCount, 1);
  assert.equal(answered.body.data.answers.length, 1);
  const answerId = answered.body.data.answers[0].id;
  assert.equal(answered.body.data.answers[0].user.id, 'user_zhang');
  assert.equal(answered.body.data.answers[0].accepted, false);
  assert.equal(answered.body.data.answers[0].mine, true);
  assert.equal(answered.body.data.answers[0].usefulCount, 0);
  assert.equal(answered.body.data.answers[0].uselessCount, 0);
  assert.equal(answered.body.data.answers[0].myFeedback, null);

  const studentNotifs = await request(base, '/api/notifications', { token: student });
  const answerNotice = studentNotifs.body.data.items.find(item => item.type === 'peerQuestionAnswer' && item.targetId === questionId);
  assert.ok(answerNotice, '提问者应收到伙伴解答的消息提醒');
  assert.equal(answerNotice.refId, answerId);
  assert.ok(answerNotice.content.includes('解答了你的问题'));
  const adminAnswerNotifs = await request(base, '/api/notifications', { token: admin });
  const peerAnswerNotice = adminAnswerNotifs.body.data.items.find(item => item.type === 'peerQuestionAnswer' && item.targetId === questionId);
  assert.ok(peerAnswerNotice, '其他伙伴也应收到解答的消息提醒');
  assert.ok(peerAnswerNotice.content.includes('解答了问题'));

  const studentView = await request(base, '/api/peer-questions', { token: student });
  assert.equal(studentView.body.data[0].answers[0].mine, false);
  const studentDeletePeerAnswer = await request(base, `/api/peer-questions/${questionId}/answers/${answerId}`, { token: student, method: 'DELETE' });
  assert.equal(studentDeletePeerAnswer.status, 403);
  const peerAccept = await request(base, `/api/peer-questions/${questionId}/answers/${answerId}/accept`, { token: peer, method: 'POST' });
  assert.equal(peerAccept.status, 403);
  const accepted = await request(base, `/api/peer-questions/${questionId}/answers/${answerId}/accept`, { token: student, method: 'POST' });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.data.status, 'SOLVED');
  assert.equal(accepted.body.data.solved, true);
  assert.equal(accepted.body.data.acceptedAnswerId, answerId);
  assert.equal(accepted.body.data.acceptedAnswer.id, answerId);
  assert.equal(accepted.body.data.answers.find(item => item.id === answerId).accepted, true);

  const feedbackUrl = `/api/peer-questions/${questionId}/answers/${answerId}/feedback`;
  const invalidFeedback = await request(base, feedbackUrl, { token: student, method: 'POST', body: { useful: 'yes' } });
  assert.equal(invalidFeedback.status, 400);
  assert.equal(invalidFeedback.body.error.code, 'INVALID_FEEDBACK');
  const selfFeedback = await request(base, feedbackUrl, { token: peer, method: 'POST', body: { useful: false } });
  assert.equal(selfFeedback.status, 400);
  assert.equal(selfFeedback.body.error.code, 'INVALID_TARGET');
  const usefulFeedback = await request(base, feedbackUrl, { token: student, method: 'POST', body: { useful: true } });
  assert.equal(usefulFeedback.status, 200, JSON.stringify(usefulFeedback.body));
  let feedbackAnswer = usefulFeedback.body.data.answers.find(item => item.id === answerId);
  assert.equal(feedbackAnswer.usefulCount, 1);
  assert.equal(feedbackAnswer.uselessCount, 0);
  assert.equal(feedbackAnswer.myFeedback, true);
  const usefulFeedbackAsAdmin = await request(base, feedbackUrl, { token: admin, method: 'POST', body: { useful: false } });
  assert.equal(usefulFeedbackAsAdmin.status, 200);
  feedbackAnswer = usefulFeedbackAsAdmin.body.data.answers.find(item => item.id === answerId);
  assert.equal(feedbackAnswer.usefulCount, 1);
  assert.equal(feedbackAnswer.uselessCount, 1);
  assert.equal(feedbackAnswer.myFeedback, false);
  const switchedFeedback = await request(base, feedbackUrl, { token: admin, method: 'POST', body: { useful: true } });
  assert.equal(switchedFeedback.status, 200);
  feedbackAnswer = switchedFeedback.body.data.answers.find(item => item.id === answerId);
  assert.equal(feedbackAnswer.usefulCount, 2);
  assert.equal(feedbackAnswer.uselessCount, 0);
  assert.equal(feedbackAnswer.myFeedback, true);
  const cancelledFeedback = await request(base, feedbackUrl, { token: admin, method: 'POST', body: { useful: true } });
  assert.equal(cancelledFeedback.status, 200);
  feedbackAnswer = cancelledFeedback.body.data.answers.find(item => item.id === answerId);
  assert.equal(feedbackAnswer.usefulCount, 1);
  assert.equal(feedbackAnswer.uselessCount, 0);
  assert.equal(feedbackAnswer.myFeedback, null);

  const peerQuestionCreated = await request(base, '/api/peer-questions', { token: peer, method: 'POST', body: { title: '怎么和同学开口道歉？', description: '之前语气不好，现在想和好但不知道怎么开头。' } });
  assert.equal(peerQuestionCreated.status, 201, JSON.stringify(peerQuestionCreated.body));
  const peerQuestionId = peerQuestionCreated.body.data.id;
  const studentDeletePeerQuestion = await request(base, `/api/peer-questions/${peerQuestionId}`, { token: student, method: 'DELETE' });
  assert.equal(studentDeletePeerQuestion.status, 403);

  const createdUser = await request(base, '/api/users', { token: admin, method: 'POST', body: { account: 'test', displayName: '测试用户', role: 'STUDENT', initialPassword: 'Test@1234' } });
  assert.equal(createdUser.status, 201, JSON.stringify(createdUser.body));
  const testUserId = createdUser.body.data.user.id;
  const test = await login(base, 'test', 'Test@1234');
  const testQuestion = await request(base, '/api/peer-questions', { token: test, method: 'POST', body: { title: 'test 不能发布问题', description: '测试账号只能查看已发出的问题。' } });
  assert.equal(testQuestion.status, 403);
  assert.equal(testQuestion.body.error.code, 'TEST_READ_ONLY');
  const legacyTestQuestionId = 'peerquestion_legacy_test';
  const legacyNow = new Date().toISOString();
  await app.locals.store.transaction(data => {
    data.peerQuestions.push({ id: legacyTestQuestionId, title: 'test 的历史问题', description: '普通账号不应看到测试账号提出的问题。', authorId: testUserId, acceptedAnswerId: null, createdAt: legacyNow, updatedAt: legacyNow });
  });
  const testList = await request(base, '/api/peer-questions', { token: test });
  assert.equal(testList.status, 200);
  assert.ok(testList.body.data.some(item => item.id === peerQuestionId));
  assert.ok(testList.body.data.some(item => item.id === legacyTestQuestionId));
  const maskedQuestion = testList.body.data.find(item => item.id === questionId);
  assert.ok(maskedQuestion);
  assert.equal(maskedQuestion.answers.length, 0);
  assert.equal(maskedQuestion.answerCount, 0);
  assert.equal(maskedQuestion.acceptedAnswer, null);
  assert.equal(maskedQuestion.acceptedAnswerId, null);
  assert.equal(maskedQuestion.solved, false);
  assert.equal(maskedQuestion.status, 'OPEN');
  const studentList = await request(base, '/api/peer-questions', { token: student });
  assert.equal(studentList.body.data.some(item => item.id === legacyTestQuestionId), false);
  const testAnswerPeer = await request(base, `/api/peer-questions/${questionId}/answers`, { token: test, method: 'POST', body: { content: '越权解答' } });
  assert.equal(testAnswerPeer.status, 403);
  assert.equal(testAnswerPeer.body.error.code, 'TEST_READ_ONLY');
  const testFeedbackPeer = await request(base, feedbackUrl, { token: test, method: 'POST', body: { useful: true } });
  assert.equal(testFeedbackPeer.status, 404);

  const deleted = await request(base, `/api/peer-questions/${questionId}`, { token: student, method: 'DELETE' });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  const afterDelete = await request(base, '/api/peer-questions', { token: student });
  assert.equal(afterDelete.body.data.some(item => item.id === questionId), false);
  assert.equal(app.locals.store.data.peerAnswers.some(item => item.questionId === questionId), false);
  assert.equal(app.locals.store.data.peerAnswerFeedbacks.some(item => item.questionId === questionId), false);
});

test('语音识别接口：鉴权、test 隔离、文件校验与微信识别流程', { timeout: 30000 }, async t => {
  const { base } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const student = await login(base, 'wangsy', '1');
  const createdUser = await request(base, '/api/users', { token: admin, method: 'POST', body: { account: 'test', displayName: '测试用户', role: 'STUDENT', initialPassword: 'Test@1234' } });
  assert.equal(createdUser.status, 201, JSON.stringify(createdUser.body));
  const testToken = await login(base, 'test', 'Test@1234');

  const unauthorized = await request(base, '/api/speech/recognize', { method: 'POST' });
  assert.equal(unauthorized.status, 401);

  const testForm = new FormData();
  testForm.append('file', new Blob([Buffer.alloc(2048)], { type: 'audio/mpeg' }), 'voice.mp3');
  const testDenied = await request(base, '/api/speech/recognize', { token: testToken, method: 'POST', body: testForm });
  assert.equal(testDenied.status, 403);
  assert.equal(testDenied.body.error.code, 'TEST_READ_ONLY');

  const noFile = await request(base, '/api/speech/recognize', { token: student, method: 'POST' });
  assert.equal(noFile.status, 400);
  assert.equal(noFile.body.error.code, 'AUDIO_REQUIRED');

  const savedAppId = process.env.WECHAT_MINI_APPID;
  const savedSecret = process.env.WECHAT_MINI_SECRET;
  delete process.env.WECHAT_MINI_APPID;
  delete process.env.WECHAT_MINI_SECRET;
  const restoreEnv = () => {
    if (savedAppId === undefined) delete process.env.WECHAT_MINI_APPID; else process.env.WECHAT_MINI_APPID = savedAppId;
    if (savedSecret === undefined) delete process.env.WECHAT_MINI_SECRET; else process.env.WECHAT_MINI_SECRET = savedSecret;
  };
  t.after(restoreEnv);

  const audioForm = () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(2048)], { type: 'audio/mpeg' }), 'voice.mp3');
    return form;
  };
  const unconfigured = await request(base, '/api/speech/recognize', { token: student, method: 'POST', body: audioForm() });
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfigured.body.error.code, 'SPEECH_NOT_CONFIGURED');

  process.env.WECHAT_MINI_APPID = 'wx_speech_test';
  process.env.WECHAT_MINI_SECRET = 'wx_speech_secret';
  const originalFetch = globalThis.fetch;
  const calls = [];
  let queryResult = { result: '周末计划总落空怎么办', is_end: true };
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    calls.push(href);
    if (href.includes('/cgi-bin/token')) {
      return new Response(JSON.stringify({ access_token: 'speech_token_1', expires_in: 7200 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (href.includes('addvoicetorecofortext')) {
      return new Response(JSON.stringify({ errcode: 0, errmsg: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (href.includes('queryrecoresultfortext')) {
      return new Response(JSON.stringify(queryResult), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(url, options);
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const ok = await request(base, '/api/speech/recognize', { token: student, method: 'POST', body: audioForm() });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.data.text, '周末计划总落空怎么办');
  assert.ok(calls.some(url => url.includes('addvoicetorecofortext') && url.includes('format=mp3') && url.includes('lang=zh_CN')));
  assert.ok(calls.some(url => url.includes('queryrecoresultfortext')));
  const tokenCalls = () => calls.filter(url => url.includes('/cgi-bin/token')).length;
  assert.equal(tokenCalls(), 1);

  const cached = await request(base, '/api/speech/recognize', { token: student, method: 'POST', body: audioForm() });
  assert.equal(cached.status, 200);
  assert.equal(tokenCalls(), 1);

  queryResult = { result: '', is_end: true };
  const empty = await request(base, '/api/speech/recognize', { token: student, method: 'POST', body: audioForm() });
  assert.equal(empty.status, 422);
  assert.equal(empty.body.error.code, 'SPEECH_EMPTY');

  const tooLargeForm = new FormData();
  tooLargeForm.append('file', new Blob([Buffer.alloc(1024 * 1024 + 16)], { type: 'audio/mpeg' }), 'voice.mp3');
  const tooLarge = await request(base, '/api/speech/recognize', { token: student, method: 'POST', body: tooLargeForm });
  assert.equal(tooLarge.status, 400);
  assert.equal(tooLarge.body.error.code, 'AUDIO_TOO_LARGE');
});

test('权限加固：互助请求仅可指向其他在校学生，组卷可用题校验目标学生', async t => {
  const { base } = await startServer(t);
  const admin = await login(base, 'admin', 'Admin@2026');
  const wang = await login(base, 'wangsy', '1');
  const zhang = await login(base, 'zhangxy', '1');

  const missingTarget = await request(base, '/api/help-requests', { token: wang, method: 'POST', body: { toUserId: 'user_unknown', subjectId: 'sub_math', question: '几何辅助线怎么找？', attempted: '已经标出已知边。' } });
  assert.equal(missingTarget.status, 400);
  assert.equal(missingTarget.body.error.code, 'INVALID_TARGET');
  const selfTarget = await request(base, '/api/help-requests', { token: wang, method: 'POST', body: { toUserId: 'user_wang', subjectId: 'sub_math', question: '几何辅助线怎么找？', attempted: '已经标出已知边。' } });
  assert.equal(selfTarget.status, 400);
  assert.equal(selfTarget.body.error.code, 'INVALID_TARGET');
  const invalidSubject = await request(base, '/api/help-requests', { token: wang, method: 'POST', body: { toUserId: 'user_zhang', subjectId: 'sub_unknown', question: '几何辅助线怎么找？', attempted: '已经标出已知边。' } });
  assert.equal(invalidSubject.status, 400);
  assert.equal(invalidSubject.body.error.code, 'INVALID_SUBJECT');

  const created = await request(base, '/api/help-requests', { token: wang, method: 'POST', body: { toUserId: 'user_zhang', subjectId: 'sub_math', question: '几何辅助线怎么找？', attempted: '已经标出已知边。' } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.toUserId, 'user_zhang');
  const helpId = created.body.data.id;
  const nonTargetPatch = await request(base, `/api/help-requests/${helpId}`, { token: wang, method: 'PATCH', body: { status: 'ACCEPTED', responseHint: '自己回应' } });
  assert.equal(nonTargetPatch.status, 404);
  const targetPatch = await request(base, `/api/help-requests/${helpId}`, { token: zhang, method: 'PATCH', body: { status: 'ACCEPTED', responseHint: '先连中点试试' } });
  assert.equal(targetPatch.status, 200, JSON.stringify(targetPatch.body));
  assert.equal(targetPatch.body.data.status, 'ACCEPTED');

  const createdUser = await request(base, '/api/users', { token: admin, method: 'POST', body: { account: 'test', displayName: '测试用户', role: 'STUDENT', initialPassword: 'Test@1234' } });
  assert.equal(createdUser.status, 201, JSON.stringify(createdUser.body));
  const testUser = createdUser.body.data.user;
  const test = await login(base, 'test', 'Test@1234');
  const testHelp = await request(base, '/api/help-requests', { token: test, method: 'POST', body: { toUserId: 'user_zhang', subjectId: 'sub_math', question: '测试提问', attempted: '测试尝试' } });
  assert.equal(testHelp.status, 403);
  assert.equal(testHelp.body.error.code, 'TEST_READ_ONLY');

  const adminAvailableUnknown = await request(base, '/api/practice/available', { token: admin, method: 'POST', body: { userId: 'user_unknown', subjectId: 'sub_math' } });
  assert.equal(adminAvailableUnknown.status, 404);
  assert.equal(adminAvailableUnknown.body.error.code, 'NOT_FOUND');
  const adminAvailableTest = await request(base, '/api/practice/available', { token: admin, method: 'POST', body: { userId: testUser.id, subjectId: 'sub_math' } });
  assert.equal(adminAvailableTest.status, 404);
  const adminAvailable = await request(base, '/api/practice/available', { token: admin, method: 'POST', body: { userId: 'user_wang', subjectId: 'sub_math' } });
  assert.equal(adminAvailable.status, 200, JSON.stringify(adminAvailable.body));
  assert.ok(adminAvailable.body.data.count > 0);
  const studentAvailable = await request(base, '/api/practice/available', { token: wang, method: 'POST', body: { userId: 'user_zhang', subjectId: 'sub_math' } });
  assert.equal(studentAvailable.status, 200);
  assert.ok(studentAvailable.body.data.count > 0);
});
