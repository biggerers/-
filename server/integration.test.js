import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';
import PDFDocument from 'pdfkit';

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
  const task = (id, overrides) => ({
    id, kind: 'PUBLIC', ownerId: 'user_admin', subjectId: 'sub_math', topicId: null,
    subItemIds: [], note: id, deadline: iso(day), recipients: ['user_wang'], files: [],
    createdBy: 'user_admin', createdAt: iso(-day), ...overrides
  });
  app.locals.store.data.tasks.push(
    task('task_own_personal', { kind: 'PERSONAL', ownerId: 'user_wang', createdBy: 'user_wang', note: '自己的个人任务' }),
    task('task_own_expired', { kind: 'PERSONAL', ownerId: 'user_wang', createdBy: 'user_wang', deadline: iso(-day), note: '自己已过期的个人任务' }),
    task('task_peer_active', { kind: 'PERSONAL', ownerId: 'user_zhang', createdBy: 'user_zhang', note: '同伴的个人任务' }),
    task('task_peer_expired', { kind: 'PERSONAL', ownerId: 'user_zhang', createdBy: 'user_zhang', deadline: iso(-day), note: '同伴已过期个人任务' }),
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
  assert.equal(visibleIds.includes('task_peer_expired'), false);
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
