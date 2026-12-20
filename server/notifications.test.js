import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './app.js';

async function startServer(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tongchuang-notif-'));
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
  return { status: response.status, body: payload };
}

async function login(base, account, password) {
  const result = await request(base, '/api/auth/login', { method: 'POST', body: { account, password } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.data.token;
}

test('互动通知、私下建议、评论回复与订阅配额', { timeout: 30000 }, async t => {
  const { base } = await startServer(t);
  const student = await login(base, 'wangsy', '1');
  const peer = await login(base, 'zhangxy', '1');

  const taskBody = new FormData();
  taskBody.append('note', '本周个人任务：整理错题');
  taskBody.append('deadline', new Date(Date.now() + 3 * 86400000).toISOString());
  const created = await request(base, '/api/tasks', { token: peer, method: 'POST', body: taskBody });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const taskId = created.body.data.id;

  const liked = await request(base, `/api/tasks/${taskId}/like`, { token: student, method: 'POST' });
  assert.equal(liked.status, 200, JSON.stringify(liked.body));
  const disliked = await request(base, `/api/tasks/${taskId}/dislike`, { token: student, method: 'POST' });
  assert.equal(disliked.status, 200, JSON.stringify(disliked.body));
  const suggestion = await request(base, `/api/tasks/${taskId}/feedback`, { token: student, method: 'POST', body: { content: '可以拆成两天完成，压力更小。' } });
  assert.equal(suggestion.status, 201, JSON.stringify(suggestion.body));
  const selfSuggestion = await request(base, `/api/tasks/${taskId}/feedback`, { token: peer, method: 'POST', body: { content: '自己不能提建议' } });
  assert.equal(selfSuggestion.status, 400);

  const inbox = await request(base, '/api/notifications', { token: peer });
  assert.equal(inbox.status, 200, JSON.stringify(inbox.body));
  assert.equal(inbox.body.data.unreadCount, 1);
  assert.equal(inbox.body.data.items.length, 1);
  assert.equal(inbox.body.data.items.some(item => item.type === 'like'), false);
  assert.ok(inbox.body.data.items.some(item => item.type === 'feedback' && item.content.includes('私下建议')));

  const firstId = inbox.body.data.items[0].id;
  const read = await request(base, '/api/notifications/read', { token: peer, method: 'POST', body: { ids: [firstId] } });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.data.unreadCount, 0);
  const boot = await request(base, '/api/bootstrap', { token: peer });
  assert.equal(boot.body.data.notificationsUnread, 0);

  const book = await request(base, '/api/books', { token: student, method: 'POST', body: { title: '测试书', author: '作者', category: '其他', recommendation: '值得一读。' } });
  assert.equal(book.status, 201, JSON.stringify(book.body));
  const bookId = book.body.data.id;
  const comment = await request(base, `/api/books/${bookId}/comments`, { token: peer, method: 'POST', body: { content: '推荐理由很具体。' } });
  assert.equal(comment.status, 201, JSON.stringify(comment.body));
  const reply = await request(base, `/api/books/${bookId}/comments`, { token: student, method: 'POST', body: { content: '谢谢点评', replyToCommentId: comment.body.data.id } });
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  assert.equal(reply.body.data.replyToName, '张轩翊');
  const selfReply = await request(base, `/api/books/${bookId}/comments`, { token: peer, method: 'POST', body: { content: '自己回复自己', replyToCommentId: comment.body.data.id } });
  assert.equal(selfReply.status, 400);

  const peerInbox = await request(base, '/api/notifications', { token: peer });
  assert.ok(peerInbox.body.data.items.some(item => item.type === 'reply' && item.targetType === 'book'));
  const books = await request(base, '/api/books', { token: student });
  const savedBook = books.body.data.find(item => item.id === bookId);
  assert.equal(savedBook.comments.find(item => item.id === reply.body.data.id).replyToName, '张轩翊');

  const sub = await request(base, '/api/subscriptions', { token: peer, method: 'POST', body: { kinds: ['interaction', 'score', 'invalid'] } });
  assert.equal(sub.status, 200, JSON.stringify(sub.body));
  assert.equal(sub.body.data.quota.interaction, 1);
  assert.equal(sub.body.data.quota.score, 1);
});
