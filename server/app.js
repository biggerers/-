import express from 'express';
import compression from 'compression';
import cors from 'cors';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, uid, now } from './store.js';
import { validateScore, clampScore, distributeSubItemScores, round1 } from './domain.js';
import { publicUser, currentAssessment, activeTarget, buildDashboard, availableQuestions, buildPeerComparison, adminOverview, taskVisibleToUser as taskVisibleTo, taskProgressPercent as progressPercentOf, sportProjectVisibleTo, buildSportsOverview, buildSportRefreshRecords } from './services.js';
import { defaultAvatarUrl } from './seed.js';
import { createPracticePdf } from './pdf.js';
import { parsePaperPdf } from './paperParser.js';
import { sendSubscribeMessage } from './wechatSubscribe.js';
import { MAX_WECHAT_BINDINGS, wechatBindingsOf } from './wechatBindings.js';
import { isTestAccount, scopeDataForViewer } from './visibility.js';
import { ensureThumbnail, isThumbnailSource, normalizeThumbnailWidth, removeThumbnails, LIST_THUMBNAIL_WIDTH, POSTER_THUMBNAIL_WIDTH } from './thumbnails.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
class HttpError extends Error {
  constructor(status, message, code = 'BAD_REQUEST', details = null) {
    super(message); this.status = status; this.code = code; this.details = details;
  }
}
const fail = (status, message, code, details) => { throw new HttpError(status, message, code, details); };
const forbidTestPeerInteraction = (user, ownerId) => {
  if (isTestAccount(user) && ownerId !== user.id) fail(403, '测试账号不能给其他伙伴点赞或评论', 'TEST_READ_ONLY');
};
const text = (value, max = 500) => String(value ?? '').trim().slice(0, max);
const dateValue = (value, max = 30) => {
  const raw = text(value, max);
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) fail(400, '日期格式不正确', 'INVALID_DATE');
  return parsed.toISOString();
};
const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 }, fileFilter: (req, file, callback) => {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  callback(allowed.includes(file.mimetype) ? null : new HttpError(400, '头像仅支持 JPG、PNG 或 WebP 图片', 'INVALID_FILE_TYPE'), allowed.includes(file.mimetype));
} });
const speechUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });
const bookUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 }, fileFilter: (req, file, callback) => {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  callback(allowed.includes(file.mimetype) ? null : new HttpError(400, '封面仅支持 JPG、PNG 或 WebP 图片', 'INVALID_FILE_TYPE'), allowed.includes(file.mimetype));
} });
const projectUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 6 }, fileFilter: (req, file, callback) => {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  callback(allowed.includes(file.mimetype) ? null : new HttpError(400, '项目图片仅支持 JPG、PNG 或 WebP 图片', 'INVALID_FILE_TYPE'), allowed.includes(file.mimetype));
} });
const MAX_ACTIVITY_IMAGES = 300;
const MAX_POST_IMAGES = 300;
const ACTIVITY_IMAGE_BATCH = 9;
const activityUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 10 }, fileFilter: (req, file, callback) => {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  callback(allowed.includes(file.mimetype) ? null : new HttpError(400, '活动图片仅支持 JPG、PNG 或 WebP 图片', 'INVALID_FILE_TYPE'), allowed.includes(file.mimetype));
} });
const activityPhotoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 9 }, fileFilter: (req, file, callback) => {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  callback(allowed.includes(file.mimetype) ? null : new HttpError(400, '活动照片仅支持 JPG、PNG 或 WebP 图片', 'INVALID_FILE_TYPE'), allowed.includes(file.mimetype));
} });
const activityImageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const activityVideoTypes = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'];
const activityMemoryUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 10 }, fileFilter: (req, file, callback) => {
  if (file.fieldname === 'videos') {
    const allowed = activityVideoTypes.includes(file.mimetype);
    callback(allowed ? null : new HttpError(400, '回忆视频仅支持 MP4、WebM 或 MOV 格式', 'INVALID_FILE_TYPE'), allowed);
    return;
  }
  if (file.fieldname === 'images') {
    const allowed = activityImageTypes.includes(file.mimetype);
    callback(allowed ? null : new HttpError(400, '回忆图片仅支持 JPG、PNG 或 WebP 图片', 'INVALID_FILE_TYPE'), allowed);
    return;
  }
  callback(new HttpError(400, '不支持的回忆文件类型', 'INVALID_FILE_TYPE'), false);
} });
const activityVideoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 }, fileFilter: (req, file, callback) => {
  const allowed = activityVideoTypes.includes(file.mimetype);
  callback(allowed ? null : new HttpError(400, '回忆视频仅支持 MP4、WebM 或 MOV 格式', 'INVALID_FILE_TYPE'), allowed);
} });
const parseActivityStartsAt = value => {
  const raw = text(value, 40);
  if (!raw) fail(400, '请填写活动时间', 'MISSING_FIELDS');
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00+08:00` : raw;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) fail(400, '活动时间格式不正确', 'INVALID_DATE');
  return parsed.toISOString();
};
const parseOptionalCoordinate = (value, min, max, label) => {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) fail(400, `${label}格式不正确`, 'INVALID_COORDINATE');
  return numeric;
};
const ACTIVITY_TYPES = ['运动', '桌游', '亲子游学', '读书会', '社交聚会', '娱乐休闲', '旅行'];
const DEFAULT_ACTIVITY_TYPE = ACTIVITY_TYPES[0];
const OTHER_ACTIVITY_TYPE = '其他类型';
const parseActivityType = value => {
  const type = text(value, 20);
  if (!type || type === OTHER_ACTIVITY_TYPE) fail(400, '请选择或填写活动类型', 'MISSING_ACTIVITY_TYPE');
  return type;
};
const readActivityInput = (body, existing = null) => {
  const title = body.title !== undefined ? text(body.title, 80) : existing?.title;
  const description = body.description !== undefined ? text(body.description, 2000) : existing?.description;
  const type = body.type !== undefined ? parseActivityType(body.type) : (existing?.type || DEFAULT_ACTIVITY_TYPE);
  const startsAt = body.startsAt !== undefined ? parseActivityStartsAt(body.startsAt) : existing?.startsAt;
  const locationName = body.locationName !== undefined ? text(body.locationName, 120) : existing?.locationName;
  const address = body.address !== undefined ? text(body.address, 200) : (existing?.address || '');
  let latitude = existing?.latitude ?? null;
  let longitude = existing?.longitude ?? null;
  if (body.latitude !== undefined || body.longitude !== undefined) {
    latitude = parseOptionalCoordinate(body.latitude, -90, 90, '纬度');
    longitude = parseOptionalCoordinate(body.longitude, -180, 180, '经度');
    if ((latitude == null) !== (longitude == null)) fail(400, '纬度和经度需要同时填写', 'INVALID_COORDINATE');
  }
  if (!title || !description || !startsAt || !locationName) fail(400, '请填写活动主题、时间、地点和活动介绍', 'MISSING_FIELDS');
  return { title, description, type, startsAt, locationName, address, latitude, longitude };
};
const normalizeSubItemScores = (subject, values, total) => {
  const entries = Array.isArray(values) ? values
    : values && typeof values === 'object' ? Object.entries(values).map(([subItemId, score]) => ({ subItemId, score }))
    : null;
  if (!entries || !entries.length) return distributeSubItemScores(subject, total);
  const enabled = subject.subItems.filter(item => item.status === 'ENABLED');
  const ids = new Set(enabled.map(item => item.id));
  const normalized = entries.map(item => ({ subItemId: text(item.subItemId), score: Number(item.score) }));
  if (normalized.some(item => !ids.has(item.subItemId) || !Number.isFinite(item.score) || item.score < 0)) fail(400, '分项分数格式不正确', 'INVALID_SUB_ITEM_SCORES');
  const subItemTotal = normalized.reduce((sum, item) => sum + item.score, 0);
  if (Math.abs(subItemTotal - Number(total)) > 0.05) fail(400, '分项分数合计需要等于总分', 'INVALID_SUB_ITEM_TOTAL');
  return normalized;
};
const send = (res, data, status = 200) => res.status(status).json({ data });
const weekStartOf = (date = new Date()) => {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const day = (shifted.getUTCDay() + 6) % 7;
  shifted.setUTCDate(shifted.getUTCDate() - day);
  return shifted.toISOString().slice(0, 10);
};

function addAudit(data, actorId, action, entityType, entityId, reason = '', before = null, after = null) {
  data.auditLogs.push({ id: uid('audit'), actorId, action, entityType, entityId, reason: text(reason, 300), before, after, createdAt: now() });
}

function addNotification(data, { userId, actorId = null, type, content, targetType = '', targetId = '', refId = null }) {
  if (!userId || userId === actorId) return;
  const actor = actorId ? (data.users || []).find(user => user.id === actorId) : null;
  const target = (data.users || []).find(user => user.id === userId);
  if (isTestAccount(actor) && !isTestAccount(target)) return;
  data.notifications ||= [];
  data.notifications.push({ id: uid('notif'), userId, actorId, type, content: text(content, 300), targetType, targetId, refId, createdAt: now(), readAt: null });
  if (data.notifications.length > 4000) data.notifications.splice(0, data.notifications.length - 4000);
}

function publicQuestion(question, privileged = false) {
  if (!question) return null;
  if (privileged) return question;
  const { answer, analysis, rubric, reviewerId, ...safe } = question;
  return safe;
}

function publicExam(exam, privileged = false) {
  const { files, ...safe } = exam;
  return { ...safe, fileCount: files?.length || 0, files: privileged ? files.map(file => ({ name: file.originalName, size: file.size, mimeType: file.mimeType })) : undefined };
}

export async function createApp(options = {}) {
  const store = await new Store(options.dataDirectory).init();
  const app = express();
  const viewOf = req => scopeDataForViewer(store.data, req.user);
  const pushSubscribe = (userId, kind, payload, actorId = null) => {
    const target = store.data.users.find(item => item.id === userId);
    if (!target) return;
    const actor = actorId ? store.data.users.find(item => item.id === actorId) : null;
    if (isTestAccount(actor) && !isTestAccount(target)) return;
    sendSubscribeMessage(store, target, kind, payload).catch(() => {});
  };
  const activityAudience = (data, actorId) => (data.users || [])
    .filter(user => user.id !== actorId && user.status === 'ACTIVE' && !isTestAccount(user))
    .map(user => user.id);
  const peerAudience = (data, actorId, exclude = []) => (data.users || [])
    .filter(user => user.id !== actorId && !exclude.includes(user.id) && user.status === 'ACTIVE' && !isTestAccount(user))
    .map(user => user.id);
  const notifyActivityAudience = (data, activity, actor, payload) => {
    const recipients = activityAudience(data, actor.id);
    recipients.forEach(userId => addNotification(data, {
      userId,
      actorId: actor.id,
      type: payload.type,
      content: payload.content,
      targetType: 'activity',
      targetId: activity.id
    }));
    return recipients;
  };
  const pushActivityAudience = (recipientIds, actorId, payload) => {
    recipientIds.forEach(userId => pushSubscribe(userId, 'interaction', { ...payload, page: 'pages/activities/activities' }, actorId));
  };
  const unreadNotifications = (userId, data = store.data) => ((data.notifications || []).filter(item => item.userId === userId && !item.readAt && !isTestAccount((data.users || []).find(user => user.id === item.actorId))).length);
  const serializeNotification = (item, data = store.data) => ({
    ...item,
    actor: item.actorId ? publicUser((data.users || []).find(user => user.id === item.actorId)) : null
  });
  const sessions = new Map();
  const attempts = new Map();
  const wechatBindTickets = new Map();
  const wechatAppId = () => process.env.WECHAT_MINI_APPID || process.env.WECHAT_APPID || '';
  const wechatSecret = () => process.env.WECHAT_MINI_SECRET || process.env.WECHAT_SECRET || '';
  const resolveWechatIdentity = async rawCode => {
    const code = text(rawCode, 256);
    if (!code) fail(400, '缺少微信登录凭证', 'MISSING_WECHAT_CODE');
    const appid = wechatAppId(); const secret = wechatSecret();
    if (!appid || !secret) {
      const devAllowed = process.env.NODE_ENV !== 'production' || process.env.WECHAT_MOCK === '1';
      if (!devAllowed) fail(503, '小程序微信登录尚未配置，请联系管理员', 'WECHAT_NOT_CONFIGURED');
      if (!code.startsWith('dev:')) fail(400, '当前未配置微信小程序凭据，仅支持开发模式登录', 'WECHAT_NOT_CONFIGURED');
      const suffix = code.slice(4).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || crypto.randomBytes(8).toString('hex');
      return { openid: `wxdev_${suffix}`, unionid: null };
    }
    let response;
    try {
      const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
      url.searchParams.set('appid', appid);
      url.searchParams.set('secret', secret);
      url.searchParams.set('js_code', code);
      url.searchParams.set('grant_type', 'authorization_code');
      response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    } catch {
      fail(502, '微信登录服务暂时不可用，请稍后重试', 'WECHAT_UNAVAILABLE');
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.errcode || !payload.openid) fail(502, `微信登录失败：${payload.errmsg || '无法获取用户标识'}`, 'WECHAT_AUTH_FAILED');
    return { openid: payload.openid, unionid: payload.unionid || null };
  };
  let speechAccessToken = { token: '', expiresAt: 0 };
  const fetchWechatAccessToken = async force => {
    const appid = wechatAppId(); const secret = wechatSecret();
    if (!appid || !secret) fail(503, '语音识别服务尚未配置，请联系管理员', 'SPEECH_NOT_CONFIGURED');
    if (!force && speechAccessToken.token && Date.now() < speechAccessToken.expiresAt) return speechAccessToken.token;
    let response;
    try {
      const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
      url.searchParams.set('grant_type', 'client_credential');
      url.searchParams.set('appid', appid);
      url.searchParams.set('secret', secret);
      response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    } catch {
      fail(502, '语音识别服务暂时不可用，请稍后重试', 'SPEECH_UNAVAILABLE');
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.access_token) {
      console.error('[speech] access_token failed', payload.errcode, payload.errmsg);
      fail(502, '语音识别服务暂时不可用，请稍后重试', 'SPEECH_UNAVAILABLE');
    }
    const ttl = Math.max(60, (Number(payload.expires_in) || 7200) - 300);
    speechAccessToken = { token: payload.access_token, expiresAt: Date.now() + ttl * 1000 };
    return speechAccessToken.token;
  };
  const recognizeSpeech = async buffer => {
    const voiceId = crypto.randomBytes(12).toString('hex');
    const uploadAudio = async token => {
      const url = new URL('https://api.weixin.qq.com/cgi-bin/media/voice/addvoicetorecofortext');
      url.searchParams.set('access_token', token);
      url.searchParams.set('format', 'mp3');
      url.searchParams.set('voice_id', voiceId);
      url.searchParams.set('lang', 'zh_CN');
      const form = new FormData();
      form.append('media', new Blob([buffer], { type: 'audio/mpeg' }), `${voiceId}.mp3`);
      return fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(15000) });
    };
    let token = await fetchWechatAccessToken(false);
    let response;
    try {
      response = await uploadAudio(token);
    } catch {
      fail(502, '语音识别服务暂时不可用，请稍后重试', 'SPEECH_UNAVAILABLE');
    }
    let payload = await response.json().catch(() => ({}));
    if (payload.errcode === 40001 || payload.errcode === 42001) {
      token = await fetchWechatAccessToken(true);
      try {
        response = await uploadAudio(token);
      } catch {
        fail(502, '语音识别服务暂时不可用，请稍后重试', 'SPEECH_UNAVAILABLE');
      }
      payload = await response.json().catch(() => ({}));
    }
    if (!response.ok || (payload.errcode && payload.errcode !== 0)) {
      console.error('[speech] add voice failed', payload.errcode, payload.errmsg);
      if (payload.errcode === 40010) fail(400, '录音文件不符合要求，请缩短后重试', 'SPEECH_AUDIO_INVALID');
      fail(502, '语音识别失败，请重试', 'SPEECH_FAILED');
    }
    const deadline = Date.now() + 9500;
    let recognized = '';
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 400));
      let result = null;
      try {
        const url = new URL('https://api.weixin.qq.com/cgi-bin/media/voice/queryrecoresultfortext');
        url.searchParams.set('access_token', token);
        url.searchParams.set('voice_id', voiceId);
        url.searchParams.set('lang', 'zh_CN');
        const queryResponse = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(6000) });
        result = await queryResponse.json().catch(() => ({}));
      } catch {
        continue;
      }
      if (result && result.errcode === 40001) {
        try {
          token = await fetchWechatAccessToken(true);
        } catch {
          break;
        }
        continue;
      }
      if (result && typeof result.result === 'string' && result.result.trim()) recognized = result.result.trim();
      if (result && result.is_end) break;
    }
    return recognized;
  };
  const startSession = async user => {
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { userId: user.id, createdAt: Date.now() });
    await store.transaction(data => {
      const target = data.users.find(item => item.id === user.id);
      if (target) target.lastLoginAt = now();
    });
    return token;
  };
  const syncWechatFields = user => {
    const bindings = Array.isArray(user.wechatBindings)
      ? user.wechatBindings.filter(item => item && item.openid)
      : wechatBindingsOf(user);
    user.wechatBindings = bindings;
    const latest = bindings[bindings.length - 1] || null;
    user.wechatOpenId = latest ? latest.openid : null;
    user.wechatUnionId = latest ? (latest.unionid || null) : null;
    user.wechatBoundAt = latest ? (latest.boundAt || null) : null;
  };
  const newWechatBinding = (openid, unionid, boundAt) => ({
    id: `wb_${crypto.randomBytes(6).toString('hex')}`,
    openid,
    unionid: unionid || null,
    boundAt: boundAt || now()
  });
  const wechatBoundToOther = (openid, userId) => store.data.users.some(item => item.id !== userId && wechatBindingsOf(item).some(binding => binding.openid === openid));
  app.locals.store = store;
  app.locals.sessions = sessions;
  app.disable('x-powered-by');
  app.use(cors({ origin: true, credentials: false }));
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use((req, res, next) => { req.requestId = crypto.randomUUID().slice(0, 8); res.setHeader('X-Request-Id', req.requestId); next(); });

  const isWebPortal = req => req.get('x-web-portal') === '1' || req.body?.portal === 'web';
  const auth = (req, res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    const session = token && sessions.get(token);
    if (!session) return next(new HttpError(401, '登录状态已失效，请重新登录', 'UNAUTHORIZED'));
    const user = store.data.users.find(item => item.id === session.userId && item.status === 'ACTIVE');
    if (!user) { sessions.delete(token); return next(new HttpError(401, '账号不可用，请联系管理员', 'ACCOUNT_DISABLED')); }
    if (isWebPortal(req) && user.role !== 'ADMIN') {
      return next(new HttpError(403, '网页端仅面向管理员，学生请使用微信小程序登录', 'ADMIN_WEB_ONLY'));
    }
    req.user = user; req.token = token; next();
  };
  const adminOnly = (req, res, next) => req.user.role === 'ADMIN' ? next() : next(new HttpError(403, '当前角色无管理权限', 'FORBIDDEN'));
  const ownsOrAdmin = (req, userId) => req.user.role === 'ADMIN' || req.user.id === userId;
  const canManageActivity = (user, activity) => Boolean(user && activity) && !isTestAccount(user) && (user.role === 'ADMIN' || (Boolean(activity.createdBy) && activity.createdBy === user.id));
  const rejectTestActivityWrite = (req, res, next) => isTestAccount(req.user) ? next(new HttpError(403, '测试账号仅可查看活动内容', 'TEST_READ_ONLY')) : next();

  app.get('/api/health', (req, res) => send(res, { status: 'ok', service: '同窗进阶 API', time: now(), aiMode: 'mock' }));

  app.post('/api/auth/login', asyncRoute(async (req, res) => {
    const account = text(req.body.account, 32).toLowerCase();
    const key = `${req.ip}:${account}`;
    const attempt = attempts.get(key);
    if (attempt && attempt.count >= 5 && Date.now() - attempt.startedAt < 10 * 60 * 1000) fail(429, '登录尝试过多，请 10 分钟后再试', 'LOGIN_RATE_LIMIT');
    const user = store.data.users.find(item => item.account.toLowerCase() === account && item.status === 'ACTIVE');
    if (!user || !await bcrypt.compare(String(req.body.password ?? ''), user.passwordHash)) {
      const current = attempt && Date.now() - attempt.startedAt < 10 * 60 * 1000 ? attempt : { count: 0, startedAt: Date.now() };
      current.count += 1; attempts.set(key, current);
      fail(401, '账号或密码不正确', 'INVALID_CREDENTIALS');
    }
    if (isWebPortal(req) && user.role !== 'ADMIN') fail(403, '网页端仅面向管理员，学生请使用微信小程序登录', 'ADMIN_WEB_ONLY');
    attempts.delete(key);
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { userId: user.id, createdAt: Date.now() });
    await store.transaction(data => {
      const target = data.users.find(item => item.id === user.id);
      target.lastLoginAt = now();
    });
    send(res, { token, user: publicUser(store.data.users.find(item => item.id === user.id)) });
  }));

  app.post('/api/auth/wechat/login', asyncRoute(async (req, res) => {
    const { openid, unionid } = await resolveWechatIdentity(req.body.code);
    const boundUser = store.data.users.find(item => wechatBindingsOf(item).some(binding => binding.openid === openid));
    if (boundUser) {
      if (boundUser.status !== 'ACTIVE') fail(403, '账号不可用，请联系管理员', 'ACCOUNT_DISABLED');
      if (boundUser.role !== 'STUDENT') fail(403, '小程序仅面向学生使用，管理端请访问网页', 'STUDENT_ONLY');
      const token = await startSession(boundUser);
      send(res, { bound: true, token, user: publicUser(store.data.users.find(item => item.id === boundUser.id)) });
      return;
    }
    const ticket = crypto.randomBytes(24).toString('hex');
    const current = Date.now();
    for (const [key, value] of wechatBindTickets) if (value.expiresAt <= current) wechatBindTickets.delete(key);
    wechatBindTickets.set(ticket, { openid, unionid, expiresAt: current + 10 * 60 * 1000 });
    send(res, { bound: false, bindTicket: ticket, expiresIn: 600 });
  }));
  app.post('/api/auth/wechat/bind', asyncRoute(async (req, res) => {
    const ticket = text(req.body.ticket, 128);
    const pending = wechatBindTickets.get(ticket);
    if (!pending || pending.expiresAt <= Date.now()) fail(400, '绑定请求已过期，请重新发起微信登录', 'WECHAT_TICKET_EXPIRED');
    const account = text(req.body.account, 32).toLowerCase();
    const key = `${req.ip}:${account}`;
    const attempt = attempts.get(key);
    if (attempt && attempt.count >= 5 && Date.now() - attempt.startedAt < 10 * 60 * 1000) fail(429, '登录尝试过多，请 10 分钟后再试', 'LOGIN_RATE_LIMIT');
    const user = store.data.users.find(item => item.account.toLowerCase() === account && item.status === 'ACTIVE' && item.role === 'STUDENT');
    if (!user || !await bcrypt.compare(String(req.body.password ?? ''), user.passwordHash)) {
      const current = attempt && Date.now() - attempt.startedAt < 10 * 60 * 1000 ? attempt : { count: 0, startedAt: Date.now() };
      current.count += 1; attempts.set(key, current);
      fail(401, '账号或密码不正确', 'INVALID_CREDENTIALS');
    }
    attempts.delete(key);
    if (wechatBoundToOther(pending.openid, user.id)) fail(409, '该微信已绑定其他账号', 'WECHAT_ALREADY_BOUND');
    const bindings = wechatBindingsOf(user);
    if (bindings.length >= MAX_WECHAT_BINDINGS && !bindings.some(binding => binding.openid === pending.openid)) fail(409, '同一账号最多绑定 3 个微信，请先解绑后再绑定', 'WECHAT_BINDING_LIMIT');
    const binding = newWechatBinding(pending.openid, pending.unionid, now());
    await store.transaction(data => {
      const target = data.users.find(item => item.id === user.id);
      const list = wechatBindingsOf(target);
      if (!list.some(item => item.openid === pending.openid)) list.push(binding);
      target.wechatBindings = list;
      syncWechatFields(target);
      target.lastLoginAt = now();
      addAudit(data, user.id, 'WECHAT_BOUND', 'USER', user.id, `小程序绑定微信（${target.wechatBindings.length}/${MAX_WECHAT_BINDINGS}）`);
    });
    wechatBindTickets.delete(ticket);
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { userId: user.id, createdAt: Date.now() });
    send(res, { bound: true, token, user: publicUser(store.data.users.find(item => item.id === user.id)) });
  }));
  app.post('/api/me/wechat/bind', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '小程序仅面向学生使用，管理端请访问网页', 'STUDENT_ONLY');
    const { openid, unionid } = await resolveWechatIdentity(req.body.code);
    if (wechatBoundToOther(openid, req.user.id)) fail(409, '该微信已绑定其他账号', 'WECHAT_ALREADY_BOUND');
    const bindings = wechatBindingsOf(req.user);
    const already = bindings.some(binding => binding.openid === openid);
    if (!already && bindings.length >= MAX_WECHAT_BINDINGS) fail(409, '同一账号最多绑定 3 个微信，请先解绑后再绑定', 'WECHAT_BINDING_LIMIT');
    if (!already) {
      const binding = newWechatBinding(openid, unionid, now());
      await store.transaction(data => {
        const user = data.users.find(item => item.id === req.user.id);
        const list = wechatBindingsOf(user);
        if (!list.some(item => item.openid === openid)) list.push(binding);
        user.wechatBindings = list;
        syncWechatFields(user);
        addAudit(data, req.user.id, 'WECHAT_BOUND', 'USER', req.user.id, `绑定微信（${user.wechatBindings.length}/${MAX_WECHAT_BINDINGS}）`);
      });
    }
    send(res, { user: publicUser(store.data.users.find(item => item.id === req.user.id)), message: already ? '该微信已绑定当前账号' : '微信已绑定' });
  }));
  app.delete('/api/me/wechat', auth, asyncRoute(async (req, res) => {
    const bindings = wechatBindingsOf(req.user);
    if (!bindings.length) fail(400, '当前账号尚未绑定微信', 'WECHAT_NOT_BOUND');
    const bindingId = text(req.query?.id ?? req.body?.id, 64);
    if (bindingId && !bindings.some(binding => binding.id === bindingId)) fail(404, '未找到对应的微信绑定', 'WECHAT_BINDING_NOT_FOUND');
    await store.transaction(data => {
      const user = data.users.find(item => item.id === req.user.id);
      const list = wechatBindingsOf(user);
      user.wechatBindings = bindingId ? list.filter(binding => binding.id !== bindingId) : [];
      syncWechatFields(user);
      addAudit(data, req.user.id, 'WECHAT_UNBOUND', 'USER', req.user.id, bindingId ? `解绑一个微信（剩余 ${user.wechatBindings.length}/${MAX_WECHAT_BINDINGS}）` : '解绑全部微信');
    });
    send(res, { user: publicUser(store.data.users.find(item => item.id === req.user.id)), message: bindingId ? '微信已解绑' : '已解绑全部微信' });
  }));

  app.get('/api/auth/me', auth, (req, res) => send(res, { user: publicUser(req.user) }));
  app.post('/api/auth/logout', auth, (req, res) => { sessions.delete(req.token); send(res, { success: true }); });
  app.post('/api/auth/password', auth, asyncRoute(async (req, res) => {
    const oldPassword = String(req.body.oldPassword ?? '');
    const newPassword = String(req.body.newPassword ?? '');
    if (!await bcrypt.compare(oldPassword, req.user.passwordHash)) fail(400, '当前密码不正确', 'INVALID_PASSWORD');
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) fail(400, '新密码至少 8 位，且同时包含字母和数字', 'WEAK_PASSWORD');
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await store.transaction(data => {
      data.users.find(item => item.id === req.user.id).passwordHash = passwordHash;
      addAudit(data, req.user.id, 'PASSWORD_CHANGED', 'USER', req.user.id, '用户主动修改密码');
    });
    for (const [token, session] of sessions) if (session.userId === req.user.id && token !== req.token) sessions.delete(token);
    send(res, { success: true, message: '密码已更新，其他会话已退出' });
  }));

  app.get('/api/users/:id/avatar', (req, res) => {
    const user = store.data.users.find(item => item.id === req.params.id);
    if (!user?.avatarFileName) fail(404, '头像不存在', 'NOT_FOUND');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(path.join(store.directory, 'uploads', path.basename(user.avatarFileName)));
  });
  app.post('/api/me/avatar', auth, avatarUpload.single('avatar'), asyncRoute(async (req, res) => {
    if (!req.file) fail(400, '请选择头像图片', 'MISSING_FILE');
    const extension = req.file.mimetype === 'image/png' ? '.png' : req.file.mimetype === 'image/webp' ? '.webp' : '.jpg';
    const storedName = `${req.user.id}_avatar_${crypto.randomUUID()}${extension}`;
    const previousName = req.user.avatarFileName;
    await fsPromises.writeFile(path.join(store.directory, 'uploads', storedName), req.file.buffer);
    await store.transaction(data => {
      const user = data.users.find(item => item.id === req.user.id);
      user.avatarFileName = storedName;
      user.avatarUrl = `/api/users/${user.id}/avatar?v=${Date.now()}`;
      user.avatarUpdatedAt = now();
      addAudit(data, req.user.id, 'AVATAR_UPLOADED', 'USER', user.id, '用户上传新头像');
    });
    if (previousName) await fsPromises.unlink(path.join(store.directory, 'uploads', path.basename(previousName))).catch(() => {});
    send(res, publicUser(store.data.users.find(item => item.id === req.user.id)));
  }));
  app.delete('/api/me/avatar', auth, asyncRoute(async (req, res) => {
    const previousName = req.user.avatarFileName;
    await store.transaction(data => {
      const user = data.users.find(item => item.id === req.user.id);
      user.avatarFileName = null;
      user.avatarUrl = defaultAvatarUrl(user);
      user.avatarUpdatedAt = now();
      addAudit(data, req.user.id, 'AVATAR_RESET', 'USER', user.id, '用户恢复默认头像');
    });
    if (previousName) await fsPromises.unlink(path.join(store.directory, 'uploads', path.basename(previousName))).catch(() => {});
    send(res, publicUser(store.data.users.find(item => item.id === req.user.id)));
  }));

  app.get('/api/bootstrap', auth, (req, res) => {
    const data = viewOf(req);
    const students = data.users.filter(user => user.role === 'STUDENT' && user.status === 'ACTIVE').map(publicUser);
    send(res, { user: publicUser(req.user), group: data.group, subjects: data.subjects.filter(item => item.status === 'ENABLED').sort((a, b) => a.sort - b.sort), students, notificationsUnread: unreadNotifications(req.user.id, data), dashboard: req.user.role === 'STUDENT' ? buildDashboard(data, req.user.id) : null });
  });
  app.get('/api/dashboard', auth, (req, res) => {
    const data = viewOf(req);
    const requestedUserId = req.user.role === 'ADMIN' ? text(req.query.userId || data.users.find(user => user.role === 'STUDENT' && user.status === 'ACTIVE')?.id) : req.user.id;
    if (req.user.role === 'ADMIN' && req.query.userId && !data.users.some(user => user.id === requestedUserId && user.role === 'STUDENT')) fail(404, '学生不存在或无权查看', 'NOT_FOUND');
    const userId = requestedUserId;
    if (!ownsOrAdmin(req, userId)) fail(403, '不可查看其他学生的详细成绩', 'FORBIDDEN');
    send(res, buildDashboard(data, userId));
  });
  app.get('/api/admin/overview', auth, adminOnly, (req, res) => send(res, adminOverview(viewOf(req))));
  app.get('/api/peer-comparison', auth, (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '请使用学生账号查看个人同伴视图', 'FORBIDDEN');
    const comparison = buildPeerComparison(viewOf(req), req.user, text(req.query.subjectId));
    if (!comparison) fail(404, '科目不存在', 'NOT_FOUND');
    send(res, comparison);
  });
  app.patch('/api/me/preferences', auth, asyncRoute(async (req, res) => {
    await store.transaction(data => {
      const user = data.users.find(item => item.id === req.user.id);
      if (typeof req.body.showAbsoluteScores === 'boolean') user.showAbsoluteScores = req.body.showAbsoluteScores;
      addAudit(data, req.user.id, 'PEER_PREFERENCE_CHANGED', 'USER', req.user.id, '修改同伴对比偏好');
    });
    send(res, { user: publicUser(store.data.users.find(item => item.id === req.user.id)) });
  }));

  app.get('/api/notifications', auth, (req, res) => {
    const data = viewOf(req);
    const records = (data.notifications || [])
      .filter(item => item.userId === req.user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    send(res, { items: records.slice(0, 100).map(item => serializeNotification(item, data)), unreadCount: records.filter(item => !item.readAt).length });
  });
  app.post('/api/notifications/read', auth, asyncRoute(async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(String) : null;
    await store.transaction(data => {
      (data.notifications || []).forEach(item => {
        if (item.userId !== req.user.id || item.readAt) return;
        if (!ids || ids.includes(item.id)) item.readAt = now();
      });
    });
    send(res, { success: true, unreadCount: unreadNotifications(req.user.id, viewOf(req)) });
  }));
  app.post('/api/subscriptions', auth, asyncRoute(async (req, res) => {
    const allowed = new Set(['interaction', 'score', 'task']);
    const kinds = Array.isArray(req.body.kinds) ? req.body.kinds.filter(kind => allowed.has(kind)) : [];
    await store.transaction(data => {
      const user = data.users.find(item => item.id === req.user.id);
      if (!user) return;
      user.subscribeQuota ||= {};
      kinds.forEach(kind => { user.subscribeQuota[kind] = Math.min(99, Number(user.subscribeQuota[kind] || 0) + 1); });
      if (kinds.length) addAudit(data, req.user.id, 'SUBSCRIBE_QUOTA_ADDED', 'USER', req.user.id, `订阅消息授权：${kinds.join(',')}`);
    });
    send(res, { success: true, quota: store.data.users.find(item => item.id === req.user.id)?.subscribeQuota || {} });
  }));

  app.get('/api/users', auth, adminOnly, (req, res) => send(res, viewOf(req).users.map(publicUser)));
  app.post('/api/users', auth, adminOnly, asyncRoute(async (req, res) => {
    const account = text(req.body.account, 32).toLowerCase();
    const displayName = text(req.body.displayName, 30);
    const role = req.body.role === 'ADMIN' ? 'ADMIN' : 'STUDENT';
    const initialPassword = String(req.body.initialPassword || `Tc${crypto.randomBytes(5).toString('hex')}26`);
    if (!/^[a-zA-Z0-9_]{4,32}$/.test(account)) fail(400, '账号需为 4–32 位字母、数字或下划线', 'INVALID_ACCOUNT');
    if (!displayName) fail(400, '请填写展示姓名', 'INVALID_NAME');
    if (initialPassword.length < 8) fail(400, '初始密码至少 8 位', 'WEAK_PASSWORD');
    if (store.data.users.some(user => user.account.toLowerCase() === account)) fail(409, '账号已存在', 'DUPLICATE_ACCOUNT');
    const id = uid('user');
    await store.transaction(data => {
      data.users.push({ id, groupId: data.group.id, account, displayName, role, status: 'ACTIVE', passwordHash: bcrypt.hashSync(initialPassword, 10), avatarColor: ['#e88c65', '#4b83c9', '#24a397', '#9a7bd0'][data.users.length % 4], avatarUrl: defaultAvatarUrl({ account, displayName }), showAbsoluteScores: true, createdAt: now(), lastLoginAt: null });
      addAudit(data, req.user.id, 'USER_CREATED', 'USER', id, '管理员创建账号', null, { account, displayName, role });
    });
    send(res, { user: publicUser(store.data.users.find(user => user.id === id)), initialPassword }, 201);
  }));
  app.patch('/api/users/:id', auth, adminOnly, asyncRoute(async (req, res) => {
    const id = req.params.id;
    if (!viewOf(req).users.some(user => user.id === id)) fail(404, '用户不存在', 'NOT_FOUND');
    if (id === req.user.id && req.body.status === 'DISABLED') fail(400, '不能停用当前登录的管理员账号', 'INVALID_OPERATION');
    await store.transaction(data => {
      const user = data.users.find(item => item.id === id);
      const before = publicUser(user);
      if (req.body.displayName != null) {
        user.displayName = text(req.body.displayName, 30);
        if (!user.avatarFileName) user.avatarUrl = defaultAvatarUrl(user);
      }
      if (['ACTIVE', 'DISABLED'].includes(req.body.status)) user.status = req.body.status;
      if (['STUDENT', 'ADMIN'].includes(req.body.role)) user.role = req.body.role;
      addAudit(data, req.user.id, 'USER_UPDATED', 'USER', id, text(req.body.reason || '管理员更新账号'), before, publicUser(user));
    });
    for (const [token, session] of sessions) if (session.userId === id && store.data.users.find(user => user.id === id).status === 'DISABLED') sessions.delete(token);
    send(res, publicUser(store.data.users.find(user => user.id === id)));
  }));
  app.post('/api/users/:id/reset-password', auth, adminOnly, asyncRoute(async (req, res) => {
    const id = req.params.id;
    if (!viewOf(req).users.some(user => user.id === id)) fail(404, '用户不存在', 'NOT_FOUND');
    const initialPassword = `Tc${crypto.randomBytes(6).toString('hex')}26`;
    await store.transaction(data => {
      data.users.find(user => user.id === id).passwordHash = bcrypt.hashSync(initialPassword, 10);
      addAudit(data, req.user.id, 'PASSWORD_RESET', 'USER', id, '管理员重置密码');
    });
    for (const [token, session] of sessions) if (session.userId === id) sessions.delete(token);
    send(res, { initialPassword, message: '密码已重置，旧会话已全部失效' });
  }));

  app.get('/api/subjects', auth, (req, res) => send(res, store.data.subjects.sort((a, b) => a.sort - b.sort)));
  app.post('/api/subjects', auth, adminOnly, asyncRoute(async (req, res) => {
    const name = text(req.body.name, 30); const code = text(req.body.code, 20).toUpperCase();
    const fullScore = Number(req.body.fullScore); const subItems = Array.isArray(req.body.subItems) ? req.body.subItems : [];
    if (!name || !/^[A-Z][A-Z0-9_]{1,19}$/.test(code)) fail(400, '请填写科目名称和有效编码', 'INVALID_SUBJECT');
    if (!Number.isFinite(fullScore) || fullScore <= 0) fail(400, '科目总分必须为正数', 'INVALID_SCORE');
    const sum = subItems.filter(item => item.status !== 'DISABLED').reduce((total, item) => total + Number(item.fullScore || 0), 0);
    if (subItems.length && Math.abs(sum - fullScore) > 0.001) fail(400, `启用分项合计为 ${sum}，与科目总分相差 ${Math.abs(fullScore - sum)}`, 'SUBITEM_TOTAL_MISMATCH');
    const id = uid('sub');
    await store.transaction(data => {
      if (data.subjects.some(subject => subject.code === code)) fail(409, '科目编码已存在', 'DUPLICATE_SUBJECT');
      data.subjects.push({ id, code, name, fullScore, color: req.body.color || '#4d83cf', icon: 'BookOpen', sort: data.subjects.length + 1, version: 1, status: 'ENABLED', createdAt: now(), subItems: subItems.map((item, index) => ({ id: uid('item'), name: text(item.name, 30), fullScore: Number(item.fullScore), sort: index + 1, status: 'ENABLED' })) });
      addAudit(data, req.user.id, 'SUBJECT_CREATED', 'SUBJECT', id, '创建科目结构');
    });
    send(res, store.data.subjects.find(subject => subject.id === id), 201);
  }));
  app.put('/api/subjects/:id', auth, adminOnly, asyncRoute(async (req, res) => {
    const id = req.params.id;
    const existing = store.data.subjects.find(subject => subject.id === id);
    if (!existing) fail(404, '科目不存在', 'NOT_FOUND');
    const fullScore = Number(req.body.fullScore ?? existing.fullScore);
    const subItems = Array.isArray(req.body.subItems) ? req.body.subItems : existing.subItems;
    const sum = subItems.filter(item => item.status !== 'DISABLED').reduce((total, item) => total + Number(item.fullScore || 0), 0);
    if (!Number.isFinite(fullScore) || fullScore <= 0) fail(400, '科目总分必须为正数', 'INVALID_SCORE');
    if (subItems.length && Math.abs(sum - fullScore) > 0.001) fail(400, `启用分项合计为 ${sum}，与科目总分相差 ${Math.abs(fullScore - sum)}`, 'SUBITEM_TOTAL_MISMATCH');
    await store.transaction(data => {
      const subject = data.subjects.find(item => item.id === id);
      const before = structuredClone(subject);
      subject.name = text(req.body.name ?? subject.name, 30);
      subject.fullScore = fullScore;
      subject.status = ['ENABLED', 'DISABLED'].includes(req.body.status) ? req.body.status : subject.status;
      subject.subItems = subItems.map((item, index) => ({ id: item.id || uid('item'), name: text(item.name, 30), fullScore: Number(item.fullScore), sort: index + 1, status: item.status || 'ENABLED' }));
      subject.version += 1;
      addAudit(data, req.user.id, 'SUBJECT_VERSION_CREATED', 'SUBJECT', id, text(req.body.reason || '调整科目结构'), before, subject);
    });
    send(res, store.data.subjects.find(subject => subject.id === id));
  }));

  app.get('/api/scores', auth, (req, res) => {
    const userId = req.user.role === 'ADMIN' ? text(req.query.userId) : req.user.id;
    if (userId && !ownsOrAdmin(req, userId)) fail(403, '不可查看其他学生成绩', 'FORBIDDEN');
    const records = viewOf(req).assessments.filter(item => !userId || item.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    send(res, records);
  });
  app.post('/api/scores', auth, adminOnly, asyncRoute(async (req, res) => {
    const userId = text(req.body.userId); const subjectId = text(req.body.subjectId);
    const user = viewOf(req).users.find(item => item.id === userId && item.role === 'STUDENT');
    const subject = store.data.subjects.find(item => item.id === subjectId);
    if (!user || !subject) fail(404, '学生或科目不存在', 'NOT_FOUND');
    const error = validateScore(req.body.score, subject.fullScore); if (error) fail(400, error, 'INVALID_SCORE');
    const occurredAt = text(req.body.occurredAt, 30); const source = text(req.body.source, 40) || 'STAGE_EXAM';
    if (!occurredAt) fail(400, '请填写作答日期', 'MISSING_SOURCE');
    const id = uid('assessment');
    await store.transaction(data => {
      data.assessments.push({ id, userId, subjectId, subjectVersion: subject.version, score: Number(req.body.score), fullScore: subject.fullScore, subItemScores: normalizeSubItemScores(subject, req.body.subItemScores, Number(req.body.score)), source, kind: 'CURRENT', status: 'EFFECTIVE', occurredAt: new Date(occurredAt).toISOString(), createdAt: now(), comparisonGroup: text(req.body.comparisonGroup || source, 80), reviewerId: req.user.id, note: text(req.body.note, 500), originalRecordId: req.body.originalRecordId || null });
      addAudit(data, req.user.id, 'SCORE_POSTED', 'ASSESSMENT', id, text(req.body.note || '管理员录入并生效'), null, { userId, subjectId, score: Number(req.body.score), source, occurredAt });
    });
    send(res, store.data.assessments.find(item => item.id === id), 201);
  }));
  app.get('/api/targets', auth, (req, res) => {
    const userId = req.user.role === 'ADMIN' ? text(req.query.userId) : req.user.id;
    if (userId && !ownsOrAdmin(req, userId)) fail(403, '不可查看其他学生目标', 'FORBIDDEN');
    send(res, viewOf(req).targets.filter(item => !userId || item.userId === userId).sort((a, b) => b.version - a.version));
  });
  app.post('/api/targets', auth, adminOnly, asyncRoute(async (req, res) => {
    const { userId, subjectId } = req.body;
    const subject = store.data.subjects.find(item => item.id === subjectId);
    const user = viewOf(req).users.find(item => item.id === userId && item.role === 'STUDENT');
    if (!subject || !user) fail(404, '学生或科目不存在', 'NOT_FOUND');
    const error = validateScore(req.body.targetScore, subject.fullScore); if (error) fail(400, error, 'INVALID_SCORE');
    if (!text(req.body.reason)) fail(400, '目标调整必须填写原因', 'MISSING_REASON');
    const baselineEntries = Array.isArray(req.body.subItemBaselines) ? req.body.subItemBaselines
      : req.body.subItemBaselines && typeof req.body.subItemBaselines === 'object' ? Object.entries(req.body.subItemBaselines).map(([subItemId, itemScore]) => ({ subItemId, score: itemScore }))
      : null;
    const subItemBaselines = baselineEntries ? normalizeSubItemScores(subject, baselineEntries, round1(baselineEntries.reduce((sum, item) => sum + Number(item.score), 0))) : [];
    const baselineTotal = subItemBaselines.length ? round1(subItemBaselines.reduce((sum, item) => sum + item.score, 0)) : null;
    if (subItemBaselines.length) {
      const baselineError = validateScore(baselineTotal, subject.fullScore); if (baselineError) fail(400, baselineError, 'INVALID_BASELINE');
    }
    const previous = activeTarget(store.data, userId, subjectId);
    const baselineScore = subItemBaselines.length ? baselineTotal : (req.body.baselineScore != null ? Number(req.body.baselineScore) : previous?.baselineScore);
    if (!Number.isFinite(baselineScore)) fail(400, '请先补录有效的期中基准', 'MISSING_BASELINE');
    if (Number(req.body.targetScore) < baselineScore && !req.body.confirmReverse) fail(400, '目标低于期中基准，请确认目标口径', 'REVERSE_TARGET');
    const id = uid('target');
    await store.transaction(data => {
      data.targets.filter(item => item.userId === userId && item.subjectId === subjectId && item.status === 'ACTIVE').forEach(item => { item.status = 'SUPERSEDED'; });
      data.targets.push({ id, userId, subjectId, baselineAssessmentId: previous?.baselineAssessmentId || null, baselineScore, targetScore: Number(req.body.targetScore), subItemTargets: normalizeSubItemScores(subject, req.body.subItemTargets, Number(req.body.targetScore)), subItemBaselines: subItemBaselines.length ? subItemBaselines : previous?.subItemBaselines || null, version: (previous?.version || 0) + 1, effectiveAt: req.body.effectiveAt ? new Date(req.body.effectiveAt).toISOString() : now(), createdAt: now(), reason: text(req.body.reason, 500), status: 'ACTIVE' });
      if (subItemBaselines.length) {
        const baselineRecord = data.assessments.find(item => item.userId === userId && item.subjectId === subjectId && item.kind === 'BASELINE' && item.status === 'EFFECTIVE');
        if (baselineRecord) { baselineRecord.score = baselineScore; baselineRecord.subItemScores = subItemBaselines; }
      }
      addAudit(data, req.user.id, 'TARGET_VERSION_CREATED', 'TARGET', id, req.body.reason, previous, { targetScore: Number(req.body.targetScore), baselineScore, subItemBaselines: subItemBaselines.length ? subItemBaselines : undefined });
    });
    send(res, store.data.targets.find(item => item.id === id), 201);
  }));

  app.get('/api/score-requests', auth, (req, res) => {
    const data = viewOf(req);
    const records = data.scoreRequests.filter(item => req.user.role === 'ADMIN' || item.userId === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    send(res, records.map(item => ({ ...item, user: publicUser(data.users.find(user => user.id === item.userId)), subject: data.subjects.find(subject => subject.id === item.subjectId) })));
  });
  app.post('/api/score-requests', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '管理员请使用直接录入接口', 'FORBIDDEN');
    const subject = store.data.subjects.find(item => item.id === req.body.subjectId && item.status === 'ENABLED');
    if (!subject) fail(404, '科目不存在', 'NOT_FOUND');
    const error = validateScore(req.body.score, subject.fullScore); if (error) fail(400, error, 'INVALID_SCORE');
    const occurredAt = text(req.body.occurredAt, 30);
    if (!occurredAt) fail(400, '请填写作答日期', 'MISSING_SOURCE');
    const id = uid('request');
    const assessmentId = uid('assessment');
    const subItemScores = normalizeSubItemScores(subject, req.body.subItemScores, Number(req.body.score));
    await store.transaction(data => {
      const previous = data.assessments.filter(item => item.userId === req.user.id && item.subjectId === subject.id && item.status === 'EFFECTIVE' && item.kind !== 'BASELINE').sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt) || b.createdAt.localeCompare(a.createdAt))[0];
      data.scoreRequests.push({ id, userId: req.user.id, subjectId: subject.id, requestedScore: Number(req.body.score), subItemScores, source: text(req.body.source, 40) || 'STAGE_EXAM', occurredAt, comparisonGroup: text(req.body.comparisonGroup || req.body.source, 80) || 'STAGE_EXAM', note: text(req.body.note, 500), status: 'APPROVED', version: 1, createdAt: now(), reviewedAt: now(), reviewReason: '提交即生效' });
      data.assessments.push({ id: assessmentId, userId: req.user.id, subjectId: subject.id, subjectVersion: subject.version, score: Number(req.body.score), fullScore: subject.fullScore, subItemScores, source: text(req.body.source, 40) || 'STAGE_EXAM', kind: 'CURRENT', status: 'EFFECTIVE', occurredAt: new Date(occurredAt).toISOString(), createdAt: now(), comparisonGroup: text(req.body.comparisonGroup || req.body.source, 80) || 'STAGE_EXAM', note: text(req.body.note, 500), scoreRequestId: id });
      addAudit(data, req.user.id, 'SCORE_POSTED', 'SCORE_REQUEST', id, `学生提交成绩，直接生效${previous ? `（此前有效分 ${previous.score}）` : '（首条成绩）'}`, previous ? { score: previous.score, occurredAt: previous.occurredAt, source: previous.source } : null, { subjectId: subject.id, score: Number(req.body.score), occurredAt, assessmentId });
    });
    send(res, { ...viewOf(req).scoreRequests.find(item => item.id === id), assessmentId }, 201);
  }));
  app.delete('/api/score-requests/:id', auth, adminOnly, asyncRoute(async (req, res) => {
    const data = viewOf(req);
    const existing = data.scoreRequests.find(item => item.id === req.params.id);
    if (!existing) fail(404, '成绩记录不存在', 'NOT_FOUND');
    const linkedAssessments = (data.assessments || []).filter(item => item.scoreRequestId === existing.id);
    await store.transaction(data => {
      data.scoreRequests = data.scoreRequests.filter(item => item.id !== existing.id);
      const assessmentIds = new Set(linkedAssessments.map(item => item.id));
      data.assessments = (data.assessments || []).filter(item => !assessmentIds.has(item.id));
      addAudit(data, req.user.id, 'SCORE_RECORD_DELETED', 'SCORE_REQUEST', existing.id, text(req.body?.reason, 300) || '管理员删除成绩记录', { user: existing.userId, subjectId: existing.subjectId, score: existing.requestedScore, occurredAt: existing.occurredAt, linkedAssessments: linkedAssessments.length }, null);
    });
    send(res, { id: existing.id, deleted: true, linkedAssessments: linkedAssessments.length });
  }));
  app.post('/api/score-requests/:id/withdraw', auth, asyncRoute(async (req, res) => {
    const request = (viewOf(req).scoreRequests || []).find(item => item.id === req.params.id);
    if (!request || !ownsOrAdmin(req, request.userId)) fail(404, '申请不存在', 'NOT_FOUND');
    if (request.status !== 'PENDING') fail(409, '申请已处理，不能撤回', 'INVALID_STATE');
    await store.transaction(data => {
      const target = data.scoreRequests.find(item => item.id === request.id);
      if (target.status !== 'PENDING') fail(409, '申请已被处理，请刷新', 'CONCURRENT_MODIFICATION');
      target.status = 'WITHDRAWN'; target.withdrawnAt = now();
      addAudit(data, req.user.id, 'SCORE_CHANGE_WITHDRAWN', 'SCORE_REQUEST', request.id, '学生撤回申请');
    });
    send(res, { success: true });
  }));
  app.post('/api/score-requests/:id/review', auth, adminOnly, asyncRoute(async (req, res) => {
    const existing = (viewOf(req).scoreRequests || []).find(item => item.id === req.params.id);
    if (!existing) fail(404, '申请不存在', 'NOT_FOUND');
    if (existing.status !== 'PENDING') fail(409, '该申请已被处理，请刷新查看最新结果', 'CONCURRENT_MODIFICATION');
    const decision = req.body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    if (decision === 'REJECTED' && !text(req.body.reason)) fail(400, '驳回申请必须填写原因', 'MISSING_REASON');
    let assessmentId = null;
    await store.transaction(data => {
      const request = data.scoreRequests.find(item => item.id === existing.id);
      if (request.status !== 'PENDING') fail(409, '该申请已被处理，不能重复审核', 'CONCURRENT_MODIFICATION');
      request.status = decision; request.reviewerId = req.user.id; request.reviewedAt = now(); request.reviewReason = text(req.body.reason, 500);
      if (decision === 'APPROVED') {
        const subject = data.subjects.find(item => item.id === request.subjectId);
        assessmentId = uid('assessment');
        data.assessments.push({ id: assessmentId, userId: request.userId, subjectId: request.subjectId, subjectVersion: subject.version, score: request.requestedScore, fullScore: subject.fullScore, subItemScores: request.subItemScores || distributeSubItemScores(subject, request.requestedScore), source: request.source, kind: 'CURRENT', status: 'EFFECTIVE', occurredAt: new Date(request.occurredAt).toISOString(), createdAt: now(), comparisonGroup: request.comparisonGroup, reviewerId: req.user.id, note: request.note, scoreRequestId: request.id });
      }
      addAudit(data, req.user.id, decision === 'APPROVED' ? 'SCORE_CHANGE_APPROVED' : 'SCORE_CHANGE_REJECTED', 'SCORE_REQUEST', request.id, req.body.reason, { status: 'PENDING' }, { status: decision, assessmentId });
      const subjectName = data.subjects.find(item => item.id === request.subjectId)?.name || '成绩';
      addNotification(data, { userId: request.userId, actorId: req.user.id, type: 'score', content: `你的${subjectName}更新申请已${decision === 'APPROVED' ? '通过' : `被驳回：${text(req.body.reason, 40)}`}`, targetType: 'score', targetId: request.id });
    });
    pushSubscribe(existing.userId, 'score', { title: '成绩申请有结果了', content: decision === 'APPROVED' ? '你的成绩更新申请已通过' : '你的成绩更新申请被驳回', page: 'pages/scores/scores' }, req.user.id);
    send(res, { request: (viewOf(req).scoreRequests || []).find(item => item.id === existing.id), assessmentId });
  }));

  const pdfUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 }, fileFilter: (req, file, callback) => callback(file.mimetype === 'application/pdf' ? null : new HttpError(400, '请上传 PDF 格式的试卷文件', 'INVALID_FILE_TYPE'), file.mimetype === 'application/pdf') });
  app.post('/api/questions/parse-pdf', auth, adminOnly, pdfUpload.single('file'), asyncRoute(async (req, res) => {
    const subject = store.data.subjects.find(item => item.id === req.body.subjectId && item.status === 'ENABLED');
    if (!subject) fail(404, '科目不存在', 'NOT_FOUND');
    if (!req.file || req.file.buffer.subarray(0, 5).toString() !== '%PDF-') fail(400, '请上传真实的 PDF 试卷文件', 'INVALID_FILE_SIGNATURE');
    const parsed = await parsePaperPdf(req.file.buffer, { subject, source: text(req.body.source, 120), copyrightStatus: text(req.body.copyrightStatus, 30) || 'PENDING' });
    if (!parsed.questions.length) fail(422, '未能从 PDF 中识别出题号和题干；请确认这是文字版试卷，扫描件需先转成可复制文本', 'PDF_QUESTIONS_NOT_FOUND', { pageCount: parsed.pageCount, textLength: parsed.textLength });
    send(res, { pageCount: parsed.pageCount, textLength: parsed.textLength, questions: parsed.questions });
  }));

  app.get('/api/questions', auth, (req, res) => {
    const privileged = req.user.role === 'ADMIN';
    let questions = store.data.questions.filter(question => privileged || question.qualityStatus === 'PUBLISHED');
    for (const key of ['subjectId', 'subItemId', 'type', 'qualityStatus', 'source']) if (req.query[key]) questions = questions.filter(question => String(question[key]) === String(req.query[key]));
    if (req.query.difficulty) questions = questions.filter(question => String(question.difficulty) === String(req.query.difficulty));
    if (req.query.keyword) { const keyword = text(req.query.keyword).toLowerCase(); questions = questions.filter(question => question.stem.toLowerCase().includes(keyword) || question.knowledge.toLowerCase().includes(keyword)); }
    send(res, questions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(question => publicQuestion(question, privileged)));
  });
  app.post('/api/questions', auth, adminOnly, asyncRoute(async (req, res) => {
    const subject = store.data.subjects.find(item => item.id === req.body.subjectId);
    if (!subject) fail(404, '科目不存在', 'NOT_FOUND');
    const stem = text(req.body.stem, 5000); const answer = text(req.body.answer, 5000);
    if (!stem || !text(req.body.subItemId) || !text(req.body.type)) fail(400, '题干、科目、分项和题型必填', 'MISSING_FIELDS');
    const fullScore = Number(req.body.fullScore);
    if (!Number.isFinite(fullScore) || fullScore <= 0 || fullScore > subject.fullScore) fail(400, '题目分值必须大于 0 且不超过科目满分', 'INVALID_SCORE');
    const contentHash = crypto.createHash('sha256').update(stem.replace(/\s/g, '').toLowerCase()).digest('hex');
    const duplicate = store.data.questions.find(question => question.contentHash === contentHash);
    if (duplicate && !req.body.allowDuplicate) fail(409, '发现相同题干的试题，请合并、设为变式或确认保留', 'POSSIBLE_DUPLICATE', { duplicateId: duplicate.id, canonicalId: duplicate.canonicalId });
    const qualityStatus = req.body.qualityStatus === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT';
    if (qualityStatus === 'PUBLISHED' && (!answer || !text(req.body.copyrightStatus))) fail(400, '无答案或未确认版权的试题不能上架', 'QUALITY_GATE');
    const id = uid('question');
    await store.transaction(data => {
      data.questions.push({ id, canonicalId: req.body.canonicalId || uid('canon'), variantGroupId: req.body.variantGroupId || null, subjectId: subject.id, subItemId: text(req.body.subItemId), stem, options: Array.isArray(req.body.options) ? req.body.options.map(item => text(item, 500)) : [], answer, analysis: text(req.body.analysis, 5000), rubric: text(req.body.rubric || req.body.analysis, 5000), knowledge: text(req.body.knowledge, 100), type: text(req.body.type, 30), difficulty: Math.min(3, Math.max(1, Number(req.body.difficulty) || 1)), fullScore, source: text(req.body.source, 200), copyrightStatus: text(req.body.copyrightStatus || 'PENDING'), qualityStatus, version: 1, contentHash, reviewerId: qualityStatus === 'PUBLISHED' ? req.user.id : null, reviewedAt: qualityStatus === 'PUBLISHED' ? now() : null, createdAt: now(), updatedAt: now() });
      addAudit(data, req.user.id, 'QUESTION_CREATED', 'QUESTION', id, '管理员录入试题', null, { subjectId: subject.id, qualityStatus, contentHash });
    });
    send(res, store.data.questions.find(item => item.id === id), 201);
  }));
  app.patch('/api/questions/:id', auth, adminOnly, asyncRoute(async (req, res) => {
    const existing = store.data.questions.find(item => item.id === req.params.id);
    if (!existing) fail(404, '试题不存在', 'NOT_FOUND');
    if (req.body.version != null && Number(req.body.version) !== existing.version) fail(409, '试题已被他人修改，请刷新后再保存', 'CONCURRENT_MODIFICATION');
    const nextStatus = req.body.qualityStatus || existing.qualityStatus;
    if (nextStatus === 'PUBLISHED' && (!text(req.body.answer ?? existing.answer) || !Number(req.body.fullScore ?? existing.fullScore) || !text(req.body.copyrightStatus ?? existing.copyrightStatus) || (req.body.copyrightStatus ?? existing.copyrightStatus) === 'PENDING')) fail(400, '上架前必须补齐答案、分值并确认版权状态', 'QUALITY_GATE');
    await store.transaction(data => {
      const question = data.questions.find(item => item.id === existing.id);
      const before = { qualityStatus: question.qualityStatus, version: question.version };
      for (const key of ['stem', 'answer', 'analysis', 'rubric', 'knowledge', 'type', 'source', 'copyrightStatus', 'subItemId']) if (req.body[key] != null) question[key] = text(req.body[key], 5000);
      if (req.body.options != null) question.options = Array.isArray(req.body.options) ? req.body.options : [];
      if (req.body.difficulty != null) question.difficulty = Number(req.body.difficulty);
      if (req.body.fullScore != null) question.fullScore = Number(req.body.fullScore);
      question.qualityStatus = nextStatus;
      question.version += 1; question.updatedAt = now();
      if (nextStatus === 'PUBLISHED') { question.reviewerId = req.user.id; question.reviewedAt = now(); }
      addAudit(data, req.user.id, 'QUESTION_UPDATED', 'QUESTION', existing.id, text(req.body.reason || '试题校对/状态变更'), before, { qualityStatus: question.qualityStatus, version: question.version });
    });
    send(res, store.data.questions.find(item => item.id === existing.id));
  }));

  app.post('/api/practice/available', auth, (req, res) => {
    const requestedUserId = text(req.body.userId, 40);
    if (req.user.role === 'ADMIN' && requestedUserId && !(viewOf(req).users || []).some(user => user.id === requestedUserId && user.role === 'STUDENT')) fail(404, '学生不存在', 'NOT_FOUND');
    const userId = req.user.role === 'ADMIN' ? (requestedUserId || req.user.id) : req.user.id;
    const questions = availableQuestions(viewOf(req), userId, req.body);
    send(res, { count: questions.length, totalScore: questions.reduce((sum, question) => sum + Number(question.fullScore), 0), questions: questions.map(question => publicQuestion(question, req.user.role === 'ADMIN')) });
  });
  app.post('/api/practice/generate', auth, asyncRoute(async (req, res) => {
    const userId = req.user.role === 'ADMIN' ? text(req.body.userId) : req.user.id;
    if (req.user.role === 'ADMIN' && !userId) fail(400, '请选择练习所属学生', 'MISSING_USER');
    const student = viewOf(req).users.find(user => user.id === userId && user.role === 'STUDENT');
    const subject = store.data.subjects.find(item => item.id === req.body.subjectId && item.status === 'ENABLED');
    if (!student || !subject) fail(404, '学生或科目不存在', 'NOT_FOUND');
    const count = Math.min(50, Math.max(1, Number(req.body.count) || 10));
    let batch;
    await store.transaction(data => {
      const candidates = availableQuestions(data, userId, req.body);
      if (candidates.length < count) fail(409, `当前还有 ${candidates.length} 道未导出题，距离所需 ${count} 道差 ${count - candidates.length} 道；可扩大分项或减少题量`, 'INSUFFICIENT_QUESTIONS', { available: candidates.length, requested: count, shortage: count - candidates.length });
      const selected = [...candidates].sort(() => Math.random() - 0.5).slice(0, count);
      batch = { id: uid('batch'), userId, subjectId: subject.id, filters: { subItemIds: req.body.subItemIds || [], type: req.body.type || null, difficulty: req.body.difficulty || null, count }, questionIds: selected.map(question => question.id), status: 'GENERATING', fileHash: null, downloadCount: 0, includeAnswers: false, createdAt: now(), createdBy: req.user.id };
      data.exports.push(batch);
      selected.forEach(question => {
        if (data.exportItems.some(item => item.userId === userId && item.canonicalId === question.canonicalId)) fail(409, '检测到并发导出冲突，请安全重试', 'CONCURRENT_EXPORT');
        data.exportItems.push({ id: uid('export_item'), exportId: batch.id, userId, questionId: question.id, canonicalId: question.canonicalId, variant: Boolean(question.variantGroupId), createdAt: now() });
      });
      addAudit(data, req.user.id, 'PAPER_EXPORT_REQUESTED', 'PAPER_EXPORT', batch.id, '生成不重复专项练习', null, { userId, subjectId: subject.id, count });
    });
    const questions = batch.questionIds.map(id => store.data.questions.find(question => question.id === id));
    const subItems = subject.subItems.filter(item => batch.filters.subItemIds.includes(item.id));
    const filePath = path.join(store.directory, 'exports', `${batch.id}.pdf`);
    try {
      await createPracticePdf({ filePath, student, subject, subItems, questions, batchId: batch.id });
      const fileHash = crypto.createHash('sha256').update(await fsPromises.readFile(filePath)).digest('hex');
      await store.transaction(data => {
        const target = data.exports.find(item => item.id === batch.id);
        target.status = 'SUCCESS'; target.fileHash = fileHash; target.completedAt = now();
        addAudit(data, req.user.id, 'PAPER_EXPORT_SUCCEEDED', 'PAPER_EXPORT', batch.id, 'PDF 生成成功');
      });
    } catch (error) {
      await store.transaction(data => {
        const target = data.exports.find(item => item.id === batch.id);
        target.status = 'FAILED'; target.error = 'PDF 生成失败，可重新生成'; target.completedAt = now();
        data.exportItems = data.exportItems.filter(item => item.exportId !== batch.id);
        addAudit(data, req.user.id, 'PAPER_EXPORT_FAILED', 'PAPER_EXPORT', batch.id, 'PDF 生成失败并释放题目占用');
      });
      fail(500, 'PDF 生成失败，题目占用已释放，请重试', 'PDF_GENERATION_FAILED');
    }
    send(res, { ...store.data.exports.find(item => item.id === batch.id), downloadUrl: `/api/practice/exports/${batch.id}/download` }, 201);
  }));
  app.get('/api/practice/exports', auth, (req, res) => {
    const data = viewOf(req);
    const records = data.exports.filter(item => req.user.role === 'ADMIN' || item.userId === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(item => ({ ...item, user: publicUser(data.users.find(user => user.id === item.userId)), subject: data.subjects.find(subject => subject.id === item.subjectId) }));
    send(res, records);
  });
  app.get('/api/practice/exports/:id/download', auth, asyncRoute(async (req, res) => {
    const record = (viewOf(req).exports || []).find(item => item.id === req.params.id);
    if (!record || !ownsOrAdmin(req, record.userId)) fail(404, '导出记录不存在', 'NOT_FOUND');
    if (record.status !== 'SUCCESS') fail(409, '文件尚未生成成功', 'INVALID_STATE');
    const filePath = path.join(store.directory, 'exports', `${record.id}.pdf`);
    if (!fs.existsSync(filePath)) fail(404, '文件不存在，请重新生成', 'FILE_NOT_FOUND');
    await store.transaction(data => { data.exports.find(item => item.id === record.id).downloadCount += 1; });
    const subject = store.data.subjects.find(item => item.id === record.subjectId);
    res.download(filePath, `同窗进阶_${subject.name}_${record.id}.pdf`);
  }));

  const planUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 3 }, fileFilter: (req, file, callback) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    callback(allowed.includes(file.mimetype) ? null : new HttpError(400, '仅支持 JPG、PNG、WebP 图片', 'INVALID_FILE_TYPE'), allowed.includes(file.mimetype));
  } });
  app.post('/api/weekly-plans', auth, planUpload.array('files', 3), asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可提交每周计划', 'FORBIDDEN');
    if (!req.files?.length) fail(400, '请至少上传一张与家长讨论后的计划照片', 'MISSING_FILE');
    const requestedWeek = text(req.body.weekStart, 10);
    const weekStart = requestedWeek && /^\d{4}-\d{2}-\d{2}$/.test(requestedWeek) ? weekStartOf(new Date(`${requestedWeek}T00:00:00Z`)) : weekStartOf();
    const id = uid('plan');
    const savedFiles = [];
    for (const file of req.files) {
      const extension = file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
      const storedName = `${id}_${crypto.randomUUID()}${extension}`;
      await fsPromises.writeFile(path.join(store.directory, 'uploads', storedName), file.buffer);
      savedFiles.push({ storedName, originalName: file.originalname, size: file.size, mimeType: file.mimetype, sort: savedFiles.length + 1 });
    }
    await store.transaction(data => {
      data.weeklyPlans ||= [];
      const existing = data.weeklyPlans.find(item => item.userId === req.user.id && item.weekStart === weekStart);
      if (existing) {
        existing.files = savedFiles;
        existing.note = text(req.body.note, 300);
        existing.updatedAt = now();
      } else {
        data.weeklyPlans.push({ id, userId: req.user.id, weekStart, note: text(req.body.note, 300), files: savedFiles, createdAt: now(), updatedAt: now() });
      }
      addAudit(data, req.user.id, 'WEEKLY_PLAN_UPLOADED', 'WEEKLY_PLAN', existing?.id || id, '上传每周计划照片', null, { weekStart, fileCount: savedFiles.length });
    });
    const saved = store.data.weeklyPlans.find(item => item.userId === req.user.id && item.weekStart === weekStart);
    send(res, { ...saved, user: publicUser(req.user) }, 201);
  }));
  app.delete('/api/weekly-plans/:id', auth, asyncRoute(async (req, res) => {
    const plan = (viewOf(req).weeklyPlans || []).find(item => item.id === req.params.id);
    if (!plan) fail(404, '每周计划不存在', 'NOT_FOUND');
    if (plan.userId !== req.user.id) fail(403, '只能删除自己的每周计划', 'FORBIDDEN');
    await store.transaction(data => {
      data.weeklyPlans = data.weeklyPlans.filter(item => item.id !== plan.id);
      addAudit(data, req.user.id, 'WEEKLY_PLAN_DELETED', 'WEEKLY_PLAN', plan.id, '删除每周计划照片', null, { weekStart: plan.weekStart });
    });
    await Promise.all((plan.files || []).map(file => fsPromises.rm(path.join(store.directory, 'uploads', file.storedName), { force: true })));
    send(res, { id: plan.id, deleted: true });
  }));
  app.get('/api/weekly-plans', auth, (req, res) => {
    const data = viewOf(req);
    const weekStart = text(req.query.week, 10) || weekStartOf();
    const records = data.weeklyPlans
      .filter(item => item.weekStart === weekStart)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(plan => ({ ...plan, user: publicUser(data.users.find(user => user.id === plan.userId)) }));
    send(res, { weekStart, plans: records });
  });
  app.get('/api/weekly-plans/history/:userId', auth, (req, res) => {
    if (!ownsOrAdmin(req, req.params.userId)) fail(404, '每周计划不存在或无权查看', 'NOT_FOUND');
    const data = viewOf(req);
    const user = data.users.find(item => item.id === req.params.userId);
    if (!user) fail(404, '用户不存在', 'NOT_FOUND');
    const records = data.weeklyPlans
      .filter(item => item.userId === req.params.userId)
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart));
    send(res, { user: publicUser(user), plans: records });
  });
  app.get('/api/weekly-plans/archive', auth, (req, res) => {
    const data = viewOf(req);
    const records = data.weeklyPlans
      .filter(item => data.users.find(user => user.id === item.userId)?.role === 'STUDENT')
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || b.updatedAt.localeCompare(a.updatedAt))
      .map(plan => ({ ...plan, user: publicUser(data.users.find(user => user.id === plan.userId)) }));
    send(res, { plans: records });
  });

  const readChangelog = async () => {
    try { const list = JSON.parse(await fsPromises.readFile(path.join(here, 'changelog.json'), 'utf8')); return Array.isArray(list) ? list : []; }
    catch { return []; }
  };
  app.get('/api/changelog', auth, asyncRoute(async (req, res) => {
    const entries = await readChangelog();
    const lastSeenAt = req.user.changelogSeenAt || null;
    const unread = lastSeenAt ? entries.filter(item => item.committedAt > lastSeenAt) : entries;
    send(res, { entries, lastSeenAt, unread: unread.slice(0, 12), unreadCount: unread.length });
  }));
  app.post('/api/changelog/seen', auth, asyncRoute(async (req, res) => {
    await store.transaction(data => {
      const target = data.users.find(item => item.id === req.user.id);
      if (target) target.changelogSeenAt = now();
    });
    send(res, { seenAt: now() });
  }));

  app.get('/api/topics', auth, (req, res) => {
    const nameOf = id => store.data.subjects.find(item => item.id === id)?.name || null;
    const topics = (store.data.topics || [])
      .filter(item => req.user.role === 'ADMIN' || item.status !== 'ARCHIVED')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(topic => ({ ...topic, subjectName: nameOf(topic.subjectId) }));
    send(res, topics);
  });
  app.post('/api/topics', auth, adminOnly, asyncRoute(async (req, res) => {
    const name = text(req.body.name, 60);
    if (!name) fail(400, '请填写专题名称', 'MISSING_NAME');
    if (req.body.subjectId && !store.data.subjects.find(item => item.id === req.body.subjectId)) fail(400, '科目不存在', 'INVALID_SUBJECT');
    const id = uid('topic');
    await store.transaction(data => {
      data.topics ||= [];
      data.topics.push({ id, name, description: text(req.body.description, 300), subjectId: req.body.subjectId || null, status: 'ACTIVE', createdBy: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'TOPIC_CREATED', 'TOPIC', id, '创建专题', null, { name });
    });
    send(res, store.data.topics.find(item => item.id === id), 201);
  }));
  app.put('/api/topics/:id', auth, adminOnly, asyncRoute(async (req, res) => {
    const topic = (store.data.topics || []).find(item => item.id === req.params.id);
    if (!topic) fail(404, '专题不存在', 'NOT_FOUND');
    const name = text(req.body.name, 60) || topic.name;
    if (req.body.subjectId && !store.data.subjects.find(item => item.id === req.body.subjectId)) fail(400, '科目不存在', 'INVALID_SUBJECT');
    await store.transaction(data => {
      const target = data.topics.find(item => item.id === topic.id);
      const before = { ...target };
      target.name = name;
      target.description = text(req.body.description, 300);
      target.subjectId = req.body.subjectId || null;
      if (req.body.status === 'ARCHIVED') target.status = 'ARCHIVED';
      addAudit(data, req.user.id, 'TOPIC_UPDATED', 'TOPIC', topic.id, '编辑专题', before, { ...target });
    });
    send(res, store.data.topics.find(item => item.id === topic.id));
  }));
  app.delete('/api/topics/:id', auth, adminOnly, asyncRoute(async (req, res) => {
    const topic = (store.data.topics || []).find(item => item.id === req.params.id);
    if (!topic) fail(404, '专题不存在', 'NOT_FOUND');
    const bound = (viewOf(req).tasks || []).filter(item => item.topicId === topic.id).length;
    if (bound) fail(409, `该专题下还有 ${bound} 个任务，请先处理后再删除专题`, 'TOPIC_IN_USE');
    await store.transaction(data => {
      data.topics = data.topics.filter(item => item.id !== topic.id);
      addAudit(data, req.user.id, 'TOPIC_DELETED', 'TOPIC', topic.id, '删除专题', { ...topic }, null);
    });
    send(res, { id: topic.id, deleted: true });
  }));

  app.get('/api/sports/overview', auth, (req, res) => {
    const projectId = text(req.query.projectId || '', 40);
    const userId = req.user.role === 'ADMIN' ? text(req.query.userId || '', 40) : null;
    send(res, buildSportsOverview(viewOf(req), req.user, projectId, userId));
  });
  app.get('/api/sports/monthly-refreshes/:userId', auth, (req, res) => {
    const result = buildSportRefreshRecords(viewOf(req), req.user, req.params.userId, text(req.query.month || '', 7));
    if (!result) fail(404, '成员不存在或无权查看', 'NOT_FOUND');
    send(res, result);
  });
  app.post('/api/sports/projects', auth, asyncRoute(async (req, res) => {
    const name = text(req.body.name, 40);
    if (!name) fail(400, '请填写体育项目名称', 'MISSING_NAME');
    const unit = text(req.body.unit, 12);
    const higherIsBetter = req.body.higherIsBetter !== false;
    const id = uid('sport');
    const ownerId = req.user.role === 'ADMIN' ? null : req.user.id;
    await store.transaction(data => {
      data.sportProjects ||= [];
      data.sportProjects.push({ id, name, unit, higherIsBetter, ownerId, status: 'ACTIVE', createdBy: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'SPORT_PROJECT_CREATED', 'SPORT_PROJECT', id, ownerId ? '创建个人体育项目' : '发布体育项目', null, { name, unit, higherIsBetter, ownerId });
    });
    send(res, store.data.sportProjects.find(item => item.id === id), 201);
  }));
  app.put('/api/sports/projects/:id', auth, asyncRoute(async (req, res) => {
    const existing = (viewOf(req).sportProjects || []).find(item => item.id === req.params.id);
    if (!existing) fail(404, '体育项目不存在', 'NOT_FOUND');
    const allowed = req.user.role === 'ADMIN' || (req.user.role === 'STUDENT' && existing.ownerId === req.user.id);
    if (!allowed) fail(403, '只能编辑自己创建的体育项目', 'FORBIDDEN');
    const name = text(req.body.name, 40);
    if (!name) fail(400, '请填写体育项目名称', 'MISSING_NAME');
    const unit = text(req.body.unit, 12);
    const higherIsBetter = typeof req.body.higherIsBetter === 'boolean' ? req.body.higherIsBetter : existing.higherIsBetter;
    let updated = null;
    await store.transaction(data => {
      const project = data.sportProjects.find(item => item.id === existing.id);
      const before = { name: project.name, unit: project.unit, higherIsBetter: project.higherIsBetter };
      project.name = name;
      project.unit = unit;
      project.higherIsBetter = higherIsBetter;
      project.updatedAt = now();
      updated = { ...project };
      addAudit(data, req.user.id, 'SPORT_PROJECT_UPDATED', 'SPORT_PROJECT', project.id, project.ownerId ? '编辑个人体育项目' : '编辑公共体育项目', before, { name, unit, higherIsBetter });
    });
    send(res, updated);
  }));
  app.delete('/api/sports/projects/:id', auth, asyncRoute(async (req, res) => {
    const existing = (viewOf(req).sportProjects || []).find(item => item.id === req.params.id);
    if (!existing) fail(404, '体育项目不存在', 'NOT_FOUND');
    const allowed = req.user.role === 'ADMIN' || (req.user.role === 'STUDENT' && existing.ownerId === req.user.id);
    if (!allowed) fail(403, '只能删除自己创建的体育项目', 'FORBIDDEN');
    let removed = { records: 0, competitions: 0 };
    await store.transaction(data => {
      const project = data.sportProjects.find(item => item.id === existing.id);
      removed = {
        records: (data.sportRecords || []).filter(item => item.projectId === project.id).length,
        competitions: (data.sportCompetitions || []).filter(item => item.projectId === project.id).length
      };
      const deletedRecordIds = new Set((data.sportRecords || []).filter(item => item.projectId === project.id).map(item => item.id));
      data.sportProjects = data.sportProjects.filter(item => item.id !== project.id);
      data.sportRecords = (data.sportRecords || []).filter(item => item.projectId !== project.id);
      data.sportRecordLikes = (data.sportRecordLikes || []).filter(item => !deletedRecordIds.has(item.recordId));
      data.sportRecordDislikes = (data.sportRecordDislikes || []).filter(item => !deletedRecordIds.has(item.recordId));
      data.sportCompetitions = (data.sportCompetitions || []).filter(item => item.projectId !== project.id);
      addAudit(data, req.user.id, 'SPORT_PROJECT_DELETED', 'SPORT_PROJECT', project.id, project.ownerId ? '删除个人体育项目' : '删除公共体育项目', { name: project.name, unit: project.unit, ownerId: project.ownerId }, removed);
    });
    send(res, { id: existing.id, deleted: true, ...removed });
  }));
  app.post('/api/sports/records', auth, asyncRoute(async (req, res) => {
    const project = (viewOf(req).sportProjects || []).find(item => item.id === req.body.projectId);
    if (!project || !sportProjectVisibleTo(project, req.user)) fail(404, '体育项目不存在或无权记录', 'NOT_FOUND');
    const value = Number(req.body.value);
    if (!Number.isFinite(value) || value <= 0 || value > 100000) fail(400, '成绩需为大于 0 的数字', 'INVALID_VALUE');
    const occurredAt = text(req.body.occurredAt, 10) || now().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredAt)) fail(400, '日期格式无效', 'INVALID_DATE');
    const id = uid('sportrec');
    await store.transaction(data => {
      data.sportRecords ||= [];
      data.sportRecords.push({ id, userId: req.user.id, projectId: project.id, value: round1(value), note: text(req.body.note, 200), occurredAt, source: 'SELF', competitionId: null, createdBy: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'SPORT_RECORD_CREATED', 'SPORT_PROJECT', project.id, `记录 ${project.name} 成绩 ${round1(value)}${project.unit || ''}`, null, { value: round1(value), occurredAt });
    });
    send(res, store.data.sportRecords.find(item => item.id === id), 201);
  }));
  app.put('/api/sports/records/:id', auth, asyncRoute(async (req, res) => {
    const existing = (viewOf(req).sportRecords || []).find(item => item.id === req.params.id);
    if (!existing) fail(404, '成绩记录不存在', 'NOT_FOUND');
    if (existing.userId !== req.user.id) fail(403, '只能编辑自己提交的体育成绩', 'FORBIDDEN');
    if (existing.source !== 'SELF' || existing.competitionId) fail(403, '比赛成绩由管理员录入，不能自行修改', 'FORBIDDEN');
    const projectId = text(req.body.projectId, 40) || existing.projectId;
    const project = (viewOf(req).sportProjects || []).find(item => item.id === projectId);
    if (!project || !sportProjectVisibleTo(project, req.user)) fail(404, '体育项目不存在或无权记录', 'NOT_FOUND');
    const value = Number(req.body.value);
    if (!Number.isFinite(value) || value <= 0 || value > 100000) fail(400, '成绩需为大于 0 的数字', 'INVALID_VALUE');
    const occurredAt = text(req.body.occurredAt, 10) || existing.occurredAt;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredAt)) fail(400, '日期格式无效', 'INVALID_DATE');
    const note = 'note' in req.body ? text(req.body.note, 200) : (existing.note || '');
    let updated = null;
    await store.transaction(data => {
      const record = data.sportRecords.find(item => item.id === existing.id);
      const before = { projectId: record.projectId, value: record.value, occurredAt: record.occurredAt, note: record.note || '' };
      record.projectId = project.id;
      record.value = round1(value);
      record.occurredAt = occurredAt;
      record.note = note;
      record.updatedAt = now();
      updated = { ...record };
      addAudit(data, req.user.id, 'SPORT_RECORD_UPDATED', 'SPORT_PROJECT', project.id, `修改 ${project.name} 成绩 ${round1(value)}${project.unit || ''}`, before, { projectId: project.id, value: round1(value), occurredAt, note });
    });
    send(res, updated);
  }));
  app.post('/api/sports/records/:id/like', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可以给同伴成绩点赞', 'FORBIDDEN');
    const record = (viewOf(req).sportRecords || []).find(item => item.id === req.params.id);
    const project = record && (viewOf(req).sportProjects || []).find(item => item.id === record.projectId);
    if (!record || !sportProjectVisibleTo(project, req.user)) fail(404, '成绩记录不存在或无权查看', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, record.userId);
    if (record.userId === req.user.id) fail(400, '不能给自己的成绩点赞', 'INVALID_TARGET');
    await store.transaction(data => {
      data.sportRecordLikes ||= [];
      data.sportRecordLikes.push({ recordId: record.id, userId: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'SPORT_RECORD_LIKE_ADDED', 'SPORT_PROJECT', record.projectId, '给同伴体育成绩点赞', null, { recordId: record.id });
    });
    const data = viewOf(req);
    const likes = (data.sportRecordLikes || []).filter(item => item.recordId === record.id);
    const dislikes = (data.sportRecordDislikes || []).filter(item => item.recordId === record.id);
    send(res, { id: record.id, likeCount: likes.length, likedByMe: true, dislikeCount: dislikes.length, dislikedByMe: dislikes.some(item => item.userId === req.user.id) });
  }));
  app.post('/api/sports/records/:id/dislike', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可以给同伴成绩点踩', 'FORBIDDEN');
    const record = (viewOf(req).sportRecords || []).find(item => item.id === req.params.id);
    const project = record && (viewOf(req).sportProjects || []).find(item => item.id === record.projectId);
    if (!record || !sportProjectVisibleTo(project, req.user)) fail(404, '成绩记录不存在或无权查看', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, record.userId);
    if (record.userId === req.user.id) fail(400, '不能给自己的成绩点踩', 'INVALID_TARGET');
    await store.transaction(data => {
      data.sportRecordDislikes ||= [];
      data.sportRecordDislikes.push({ recordId: record.id, userId: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'SPORT_RECORD_DISLIKE_ADDED', 'SPORT_PROJECT', record.projectId, '给同伴体育成绩点踩', null, { recordId: record.id });
    });
    const data = viewOf(req);
    const likes = (data.sportRecordLikes || []).filter(item => item.recordId === record.id);
    const dislikes = (data.sportRecordDislikes || []).filter(item => item.recordId === record.id);
    send(res, { id: record.id, likeCount: likes.length, likedByMe: likes.some(item => item.userId === req.user.id), dislikeCount: dislikes.length, dislikedByMe: true });
  }));
  app.post('/api/sports/records/:id/feedback', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可以给同伴成绩提建议', 'FORBIDDEN');
    const record = (viewOf(req).sportRecords || []).find(item => item.id === req.params.id);
    const project = record && (viewOf(req).sportProjects || []).find(item => item.id === record.projectId);
    if (!record || !sportProjectVisibleTo(project, req.user)) fail(404, '成绩记录不存在或无权查看', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, record.userId);
    if (record.userId === req.user.id) fail(400, '不能给自己的成绩提建议', 'INVALID_TARGET');
    const content = text(req.body.content, 200);
    if (!content) fail(400, '请填写建议内容', 'MISSING_CONTENT');
    const id = uid('sportfeedback');
    await store.transaction(data => {
      data.sportRecordFeedbacks ||= [];
      data.sportRecordFeedbacks.push({ id, recordId: record.id, userId: req.user.id, content, createdAt: now() });
      addAudit(data, req.user.id, 'SPORT_RECORD_FEEDBACK_ADDED', 'SPORT_PROJECT', record.projectId, '给同伴体育成绩提出私下建议', null, { recordId: record.id });
      addNotification(data, { userId: record.userId, actorId: req.user.id, type: 'feedback', content: `${req.user.displayName} 给你的体育记录「${project?.name || '体育项目'}」提了一条私下建议`, targetType: 'sport', targetId: record.id, refId: id });
    });
    pushSubscribe(record.userId, 'interaction', { title: '收到一条私下建议', content: `${req.user.displayName} 给你的体育记录提了建议`, page: 'pages/sports/sports' }, req.user.id);
    send(res, { id, success: true }, 201);
  }));
  app.post('/api/sports/competitions', auth, adminOnly, asyncRoute(async (req, res) => {
    const name = text(req.body.name, 60);
    if (!name) fail(400, '请填写比赛名称', 'MISSING_NAME');
    const project = (viewOf(req).sportProjects || []).find(item => item.id === req.body.projectId);
    if (!project) fail(400, '请选择有效比赛项目', 'INVALID_PROJECT');
    const occurredAt = text(req.body.occurredAt, 10) || now().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredAt)) fail(400, '比赛日期格式无效', 'INVALID_DATE');
    const id = uid('sportcomp');
    await store.transaction(data => {
      data.sportCompetitions ||= [];
      data.sportCompetitions.push({ id, name, projectId: project.id, occurredAt, note: text(req.body.note, 300), status: 'ACTIVE', createdBy: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'SPORT_COMPETITION_CREATED', 'SPORT_COMPETITION', id, '发起体育比赛', null, { name, projectId: project.id, occurredAt });
    });
    send(res, (viewOf(req).sportCompetitions || []).find(item => item.id === id), 201);
  }));
  app.post('/api/sports/competitions/:id/results', auth, adminOnly, asyncRoute(async (req, res) => {
    const competition = (viewOf(req).sportCompetitions || []).find(item => item.id === req.params.id);
    if (!competition) fail(404, '比赛活动不存在', 'NOT_FOUND');
    const rows = Array.isArray(req.body.results) ? req.body.results : [];
    const prepared = [];
    for (const row of rows) {
      const userId = text(row.userId, 40);
      const value = Number(row.value);
      if (!viewOf(req).users.some(item => item.id === userId && item.role === 'STUDENT' && item.status === 'ACTIVE')) fail(400, '比赛成员无效', 'INVALID_STUDENT');
      if (row.value === '' || row.value == null || !Number.isFinite(value) || value <= 0 || value > 100000) fail(400, '比赛成绩需为大于 0 的数字', 'INVALID_VALUE');
      prepared.push({ userId, value: round1(value) });
    }
    await store.transaction(data => {
      data.sportRecords ||= [];
      data.sportRecords = data.sportRecords.filter(item => !(item.competitionId === competition.id && item.source === 'COMPETITION'));
      prepared.forEach(item => data.sportRecords.push({ id: uid('sportrec'), userId: item.userId, projectId: competition.projectId, value: item.value, note: '', occurredAt: competition.occurredAt, source: 'COMPETITION', competitionId: competition.id, createdBy: req.user.id, createdAt: now() }));
      addAudit(data, req.user.id, 'SPORT_COMPETITION_RESULTS_SAVED', 'SPORT_COMPETITION', competition.id, '录入比赛成绩', { count: rows.length }, { count: prepared.length, results: prepared });
    });
    send(res, { id: competition.id, saved: prepared.length });
  }));

  app.get('/api/score-lines', auth, (req, res) => {
    const raw = store.data.scoreLines || {};
    const round1 = value => Math.round(value * 10) / 10;
    const subjects = store.data.subjects.filter(item => item.status === 'ENABLED' && raw[item.id]).map(item => ({ id: item.id, name: item.name, fullScore: item.fullScore, lines: raw[item.id] }));
    const total = subjects.length ? ['aPlus', 'a', 'bPlus', 'b'].reduce((acc, key) => { acc[key] = round1(subjects.reduce((sum, item) => sum + Number(item.lines[key] || 0), 0)); return acc; }, {}) : null;
    send(res, { subjects, total: total ? { ...total, fullScore: round1(subjects.reduce((sum, item) => sum + item.fullScore, 0)) } : null, note: raw.note || null });
  });
  app.put('/api/score-lines', auth, adminOnly, asyncRoute(async (req, res) => {
    const subject = store.data.subjects.find(item => item.id === req.body.subjectId);
    if (!subject) fail(404, '科目不存在', 'NOT_FOUND');
    const lines = {};
    for (const key of ['aPlus', 'a', 'bPlus', 'b']) {
      const value = Number(req.body[key]);
      if (!Number.isFinite(value) || value < 0 || value > subject.fullScore) fail(400, `分数线需在 0 到 ${subject.fullScore} 之间`, 'INVALID_LINE');
      lines[key] = value;
    }
    await store.transaction(data => {
      data.scoreLines ||= {};
      data.scoreLines[subject.id] = lines;
      addAudit(data, req.user.id, 'SCORE_LINES_UPDATED', 'SUBJECT', subject.id, '更新中考分数线', null, lines);
    });
    send(res, { subjectId: subject.id, lines });
  }));

  const taskUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 4 }, fileFilter: (req, file, callback) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    callback(allowed.includes(file.mimetype) ? null : new HttpError(400, '仅支持 JPG、PNG、WebP 图片', 'INVALID_FILE_TYPE'), allowed.includes(file.mimetype));
  } });
  const taskStudentsOf = (task, data = store.data) => data.users.filter(user => user.role === 'STUDENT' && user.status === 'ACTIVE' && (task.kind === 'PERSONAL' ? user.id === task.ownerId : (!task.recipients?.length || task.recipients.includes(user.id))));
  const taskReactionBreakdown = (records, data = store.data) => {
    const counts = new Map();
    (records || []).forEach(item => {
      const existing = counts.get(item.userId);
      if (existing) existing.count += 1;
      else counts.set(item.userId, { id: item.userId, count: 1 });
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
  const taskSummary = (task, viewerId = null, data = store.data) => {
    const subject = data.subjects.find(item => item.id === task.subjectId);
    const progress = (data.taskStatuses || []).filter(item => item.taskId === task.id).map(item => ({ userId: item.userId, percent: progressPercentOf(item), note: item.note || '', updatedAt: item.updatedAt, completedAt: item.completedAt || (progressPercentOf(item) >= 100 ? item.updatedAt : null) }));
    const likes = (data.taskLikes || []).filter(item => item.taskId === task.id);
    const dislikes = (data.taskDislikes || []).filter(item => item.taskId === task.id);
    const viewer = viewerId ? (data.users || []).find(item => item.id === viewerId) : null;
    const canViewReactions = Boolean(viewer && (viewer.id === task.ownerId || viewer.role === 'ADMIN'));
    return {
      ...task,
      subject: subject ? { id: subject.id, name: subject.name, color: subject.color } : null,
      subItems: (task.subItemIds || []).map(id => {
        const subItem = subject?.subItems.find(item => item.id === id);
        return subItem ? { id: subItem.id, name: subItem.name } : null;
      }).filter(Boolean),
      kind: task.kind || 'PUBLIC',
      owner: task.ownerId ? publicUser(data.users.find(user => user.id === task.ownerId)) : null,
      progress,
      likeCount: likes.length,
      likedByMe: viewerId ? likes.some(item => item.userId === viewerId) : false,
      dislikeCount: dislikes.length,
      dislikedByMe: viewerId ? dislikes.some(item => item.userId === viewerId) : false,
      canViewReactions,
      likeBreakdown: canViewReactions ? taskReactionBreakdown(likes, data) : [],
      dislikeBreakdown: canViewReactions ? taskReactionBreakdown(dislikes, data) : [],
      students: taskStudentsOf(task, data).map(user => publicUser(user))
    };
  };
  app.post('/api/tasks', auth, taskUpload.array('files', 4), asyncRoute(async (req, res) => {
    const isPersonal = req.user.role !== 'ADMIN';
    let subject = null;
    if (req.body.subjectId) {
      subject = store.data.subjects.find(item => item.id === req.body.subjectId);
      if (!subject) fail(400, '请选择有效科目', 'INVALID_SUBJECT');
    }
    let subItemIds = [];
    try { subItemIds = JSON.parse(req.body.subItemIds || '[]'); } catch { subItemIds = []; }
    const validSubItems = Array.isArray(subItemIds) && subject ? subItemIds.filter(id => subject.subItems.some(item => item.id === id && item.status === 'ENABLED')) : [];
    if (isPersonal && !text(req.body.note, 300)) fail(400, '请填写个人任务说明', 'MISSING_NOTE');
    let topic = null;
    const topicId = text(req.body.topicId, 40);
    if (topicId && !isPersonal) {
      topic = (store.data.topics || []).find(item => item.id === topicId && item.status === 'ACTIVE');
      if (!topic) fail(400, '请选择有效专题', 'INVALID_TOPIC');
    }
    if (topic?.subjectId) {
      const topicSubject = store.data.subjects.find(item => item.id === topic.subjectId);
      if (topicSubject) subject = topicSubject;
    }
    const deadlineRaw = text(req.body.deadline, 30);
    const deadline = deadlineRaw ? new Date(deadlineRaw) : null;
    if (deadlineRaw && (!deadline || Number.isNaN(deadline.getTime()))) fail(400, '截止时间无效', 'INVALID_DEADLINE');
    if (!isPersonal && !deadline && !topic) fail(400, '请设置有效的截止时间（专题任务可不设）', 'INVALID_DEADLINE');
    let recipients = [];
    try { recipients = JSON.parse(req.body.recipients || '[]'); } catch { recipients = []; }
    recipients = Array.isArray(recipients) ? recipients.filter(id => viewOf(req).users.some(user => user.id === id && user.role === 'STUDENT')) : [];
    if (isPersonal) recipients = [req.user.id];
    const id = uid('task');
    const savedFiles = [];
    for (const file of req.files || []) {
      const extension = file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
      const storedName = `${id}_${crypto.randomUUID()}${extension}`;
      await fsPromises.writeFile(path.join(store.directory, 'uploads', storedName), file.buffer);
      savedFiles.push({ storedName, originalName: file.originalname, size: file.size, mimeType: file.mimetype, sort: savedFiles.length + 1 });
    }
    const record = { id, kind: isPersonal ? 'PERSONAL' : 'PUBLIC', ownerId: req.user.id, subjectId: subject?.id || null, topicId: !isPersonal && topic ? topic.id : null, subItemIds: validSubItems, note: text(req.body.note, 300), deadline: deadline ? deadline.toISOString() : null, recipients, files: savedFiles, createdBy: req.user.id, createdAt: now() };
    await store.transaction(data => {
      data.tasks ||= [];
      data.tasks.push(record);
      addAudit(data, req.user.id, 'TASK_PUBLISHED', 'TASK', id, topic ? '发布专题任务' : isPersonal ? '发布个人任务' : '发布公共任务', isPersonal ? req.user.id : null, { kind: record.kind, topicId: record.topicId, subjectId: record.subjectId, subItems: validSubItems.length, recipients: recipients.length || '全部学生', deadline: record.deadline });
    });
    send(res, taskSummary(store.data.tasks.find(item => item.id === id), req.user.id, viewOf(req)), 201);
  }));
  app.put('/api/tasks/:id', auth, asyncRoute(async (req, res) => {
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task) fail(404, '任务不存在', 'NOT_FOUND');
    const isAdmin = req.user.role === 'ADMIN';
    const isOwnerPersonal = task.kind === 'PERSONAL' && task.ownerId === req.user.id;
    if (!isAdmin && !isOwnerPersonal) fail(403, '无权编辑该任务', 'FORBIDDEN');
    let deadline = task.deadline;
    if ('deadline' in req.body) {
      const raw = text(req.body.deadline, 30);
      if (raw) {
        const parsed = new Date(raw);
        if (!parsed || Number.isNaN(parsed.getTime())) fail(400, '截止时间无效', 'INVALID_DEADLINE');
        deadline = parsed.toISOString();
      } else deadline = null;
      if (!isOwnerPersonal && !deadline && !task.topicId) fail(400, '公共任务需要截止时间（专题任务可不设）', 'INVALID_DEADLINE');
    }
    let recipients = task.recipients || [];
    if (isAdmin && Array.isArray(req.body.recipients)) recipients = req.body.recipients.filter(id => viewOf(req).users.some(user => user.id === id && user.role === 'STUDENT'));
    let subjectId = task.subjectId || null;
    let subject = subjectId ? store.data.subjects.find(item => item.id === subjectId) : null;
    if ('subjectId' in req.body) {
      const rawSubjectId = text(req.body.subjectId, 40);
      if (rawSubjectId) {
        subject = store.data.subjects.find(item => item.id === rawSubjectId);
        if (!subject) fail(400, '请选择有效科目', 'INVALID_SUBJECT');
        subjectId = subject.id;
      } else { subject = null; subjectId = null; }
    }
    let subItemIds = Array.isArray(task.subItemIds) ? task.subItemIds : [];
    if ('subjectId' in req.body || 'subItemIds' in req.body) {
      let requestedSubItemIds = subItemIds;
      if ('subItemIds' in req.body) {
        const rawSubItems = req.body.subItemIds;
        if (Array.isArray(rawSubItems)) requestedSubItemIds = rawSubItems;
        else {
          try { requestedSubItemIds = JSON.parse(rawSubItems || '[]'); } catch { requestedSubItemIds = []; }
        }
      }
      subItemIds = subject && Array.isArray(requestedSubItemIds)
        ? requestedSubItemIds.filter(id => (subject.subItems || []).some(item => item.id === id && item.status === 'ENABLED'))
        : [];
    }
    const note = 'note' in req.body ? text(req.body.note, 300) : task.note;
    if (isOwnerPersonal && 'note' in req.body && !note) fail(400, '请填写个人任务说明', 'MISSING_NOTE');
    const before = { deadline: task.deadline, note: task.note, recipients: task.recipients, subjectId: task.subjectId || null, subItemIds: task.subItemIds || [] };
    await store.transaction(data => {
      const target = data.tasks.find(item => item.id === task.id);
      if ('deadline' in req.body) target.deadline = deadline;
      if ('note' in req.body) target.note = note;
      if (isAdmin && Array.isArray(req.body.recipients)) target.recipients = recipients;
      if ('subjectId' in req.body) target.subjectId = subjectId;
      if ('subjectId' in req.body || 'subItemIds' in req.body) target.subItemIds = subItemIds;
      addAudit(data, req.user.id, 'TASK_UPDATED', 'TASK', task.id, isOwnerPersonal && !isAdmin ? '学生编辑本人个人任务' : '编辑任务', before, { deadline: target.deadline, note: target.note, recipients: target.recipients, subjectId: target.subjectId || null, subItemIds: target.subItemIds || [] });
    });
    send(res, taskSummary(store.data.tasks.find(item => item.id === task.id), req.user.id, viewOf(req)));
  }));
  app.get('/api/tasks', auth, (req, res) => {
    const data = viewOf(req);
    const records = data.tasks.filter(task => taskVisibleTo(task, req.user))
      .sort((a, b) => new Date(a.deadline) - new Date(b.deadline))
      .map(task => taskSummary(task, req.user.id, data));
    send(res, records);
  });
  app.post('/api/tasks/:id/like', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可以给同伴任务点赞', 'FORBIDDEN');
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task || !taskVisibleTo(task, req.user)) fail(404, '任务不存在或无权查看', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, task.ownerId);
    if (task.ownerId === req.user.id) fail(400, '不能给自己的任务点赞', 'INVALID_TARGET');
    await store.transaction(data => {
      data.taskLikes ||= [];
      data.taskLikes.push({ taskId: task.id, userId: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'TASK_LIKE_ADDED', 'TASK', task.id, '给同伴任务点赞');
    });
    const data = viewOf(req);
    const likeCount = (data.taskLikes || []).filter(item => item.taskId === task.id).length;
    const dislikes = (data.taskDislikes || []).filter(item => item.taskId === task.id);
    send(res, { id: task.id, likeCount, likedByMe: true, dislikeCount: dislikes.length, dislikedByMe: dislikes.some(item => item.userId === req.user.id) });
  }));
  app.post('/api/tasks/:id/dislike', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可以给同伴任务点踩', 'FORBIDDEN');
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task || !taskVisibleTo(task, req.user)) fail(404, '任务不存在或无权查看', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, task.ownerId);
    if (task.ownerId === req.user.id) fail(400, '不能给自己的任务点踩', 'INVALID_TARGET');
    await store.transaction(data => {
      data.taskDislikes ||= [];
      data.taskDislikes.push({ taskId: task.id, userId: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'TASK_DISLIKE_ADDED', 'TASK', task.id, '给同伴任务点踩');
    });
    const data = viewOf(req);
    const likes = (data.taskLikes || []).filter(item => item.taskId === task.id);
    const dislikeCount = (data.taskDislikes || []).filter(item => item.taskId === task.id).length;
    send(res, { id: task.id, likeCount: likes.length, likedByMe: likes.some(item => item.userId === req.user.id), dislikeCount, dislikedByMe: true });
  }));
  app.post('/api/tasks/:id/feedback', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可以给同伴任务提建议', 'FORBIDDEN');
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task || !taskVisibleTo(task, req.user)) fail(404, '任务不存在或无权查看', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, task.ownerId);
    if (task.ownerId === req.user.id) fail(400, '不能给自己的任务提建议', 'INVALID_TARGET');
    const content = text(req.body.content, 200);
    if (!content) fail(400, '请填写建议内容', 'MISSING_CONTENT');
    const id = uid('taskfeedback');
    await store.transaction(data => {
      data.taskFeedbacks ||= [];
      data.taskFeedbacks.push({ id, taskId: task.id, userId: req.user.id, content, createdAt: now() });
      addAudit(data, req.user.id, 'TASK_FEEDBACK_ADDED', 'TASK', task.id, '给同伴任务提出私下建议');
      addNotification(data, { userId: task.ownerId, actorId: req.user.id, type: 'feedback', content: `${req.user.displayName} 给你的任务提了一条私下建议`, targetType: 'task', targetId: task.id, refId: id });
    });
    pushSubscribe(task.ownerId, 'interaction', { title: '收到一条私下建议', content: `${req.user.displayName} 给你的任务提了建议`, page: 'pages/tasks/tasks' }, req.user.id);
    send(res, { id, success: true }, 201);
  }));
  app.post('/api/tasks/:id/completion-like', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可以给同伴完成情况点赞', 'FORBIDDEN');
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task || !taskVisibleTo(task, req.user)) fail(404, '任务不存在或无权查看', 'NOT_FOUND');
    const targetUserId = text(req.body.targetUserId, 40);
    const target = viewOf(req).users.find(user => user.id === targetUserId && user.role === 'STUDENT');
    if (!target) fail(400, '请选择有效的点赞对象', 'INVALID_TARGET');
    forbidTestPeerInteraction(req.user, targetUserId);
    if (targetUserId === req.user.id) fail(400, '不能给自己的完成情况点赞', 'INVALID_TARGET');
    const status = (viewOf(req).taskStatuses || []).find(item => item.taskId === task.id && item.userId === targetUserId);
    if (!status || progressPercentOf(status) < 100) fail(400, '只能给已完成的任务点赞', 'TASK_NOT_COMPLETED');
    await store.transaction(data => {
      data.taskCompletionLikes ||= [];
      data.taskCompletionLikes.push({ taskId: task.id, targetUserId, userId: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'TASK_COMPLETION_LIKE_ADDED', 'TASK', task.id, '给同伴完成情况点赞', targetUserId, null);
    });
    const likeCount = (viewOf(req).taskCompletionLikes || []).filter(item => item.taskId === task.id && item.targetUserId === targetUserId).length;
    send(res, { id: task.id, targetUserId, likeCount, likedByMe: true });
  }));
  app.post('/api/tasks/:id/completion-dislike', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可以给同伴完成情况点踩', 'FORBIDDEN');
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task || !taskVisibleTo(task, req.user)) fail(404, '任务不存在或无权查看', 'NOT_FOUND');
    const targetUserId = text(req.body.targetUserId, 40);
    const target = viewOf(req).users.find(user => user.id === targetUserId && user.role === 'STUDENT');
    if (!target) fail(400, '请选择有效的点踩对象', 'INVALID_TARGET');
    forbidTestPeerInteraction(req.user, targetUserId);
    if (targetUserId === req.user.id) fail(400, '不能给自己的完成情况点踩', 'INVALID_TARGET');
    const status = (viewOf(req).taskStatuses || []).find(item => item.taskId === task.id && item.userId === targetUserId);
    if (!status || progressPercentOf(status) < 100) fail(400, '只能给已完成的任务点踩', 'TASK_NOT_COMPLETED');
    await store.transaction(data => {
      data.taskCompletionDislikes ||= [];
      data.taskCompletionDislikes.push({ taskId: task.id, targetUserId, userId: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'TASK_COMPLETION_DISLIKE_ADDED', 'TASK', task.id, '给同伴完成情况点踩', targetUserId, null);
    });
    const dislikeCount = (viewOf(req).taskCompletionDislikes || []).filter(item => item.taskId === task.id && item.targetUserId === targetUserId).length;
    send(res, { id: task.id, targetUserId, dislikeCount, dislikedByMe: true });
  }));
  app.get('/api/tasks/:id/files/:fileIndex', auth, (req, res) => {
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task || !taskVisibleTo(task, req.user)) fail(404, '任务不存在或无权查看', 'NOT_FOUND');
    const file = task.files?.[Number(req.params.fileIndex)];
    if (!file) fail(404, '任务图片不存在', 'NOT_FOUND');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(path.join(store.directory, 'uploads', file.storedName));
  });
  app.post('/api/tasks/:id/files', auth, taskUpload.single('file'), asyncRoute(async (req, res) => {
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task) fail(404, '任务不存在', 'NOT_FOUND');
    const isOwnerPersonal = task.kind === 'PERSONAL' && task.ownerId === req.user.id;
    if (!isOwnerPersonal && req.user.role !== 'ADMIN') fail(403, '无权为该任务添加图片', 'FORBIDDEN');
    if (!req.file) fail(400, '请选择图片', 'MISSING_FILE');
    if ((task.files || []).length >= 4) fail(400, '每个任务最多 4 张图片', 'FILE_LIMIT');
    const extension = req.file.mimetype === 'image/png' ? '.png' : req.file.mimetype === 'image/webp' ? '.webp' : '.jpg';
    const storedName = `${task.id}_${crypto.randomUUID()}${extension}`;
    await fsPromises.writeFile(path.join(store.directory, 'uploads', storedName), req.file.buffer);
    await store.transaction(data => {
      const target = data.tasks.find(item => item.id === task.id);
      target.files ||= [];
      target.files.push({ storedName, originalName: req.file.originalname, size: req.file.size, mimeType: req.file.mimetype, sort: target.files.length + 1 });
      addAudit(data, req.user.id, 'TASK_FILE_ADDED', 'TASK', task.id, '为任务追加图片');
    });
    send(res, taskSummary(store.data.tasks.find(item => item.id === task.id), req.user.id, viewOf(req)), 201);
  }));
  app.delete('/api/tasks/:id/files/:fileIndex', auth, asyncRoute(async (req, res) => {
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task) fail(404, '任务不存在', 'NOT_FOUND');
    const isOwnerPersonal = task.kind === 'PERSONAL' && task.ownerId === req.user.id;
    if (!isOwnerPersonal && req.user.role !== 'ADMIN') fail(403, '无权移除该任务图片', 'FORBIDDEN');
    const index = Number(req.params.fileIndex);
    if (!Number.isInteger(index) || index < 0 || index >= (task.files || []).length) fail(404, '任务图片不存在', 'NOT_FOUND');
    let removed = null;
    await store.transaction(data => {
      const target = data.tasks.find(item => item.id === task.id);
      target.files ||= [];
      removed = target.files.splice(index, 1)[0];
      target.files.forEach((file, fileIndex) => { file.sort = fileIndex + 1; });
      addAudit(data, req.user.id, 'TASK_FILE_REMOVED', 'TASK', task.id, '移除任务图片', null, { originalName: removed?.originalName || '', remaining: target.files.length });
    });
    if (removed?.storedName) await fsPromises.rm(path.join(store.directory, 'uploads', removed.storedName), { force: true });
    send(res, taskSummary(store.data.tasks.find(item => item.id === task.id), req.user.id, viewOf(req)));
  }));
  app.post('/api/tasks/:id/progress', auth, asyncRoute(async (req, res) => {
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task || !taskVisibleTo(task, req.user)) fail(404, '任务不存在或无权操作', 'NOT_FOUND');
    if (task.kind === 'PERSONAL' && task.ownerId !== req.user.id) fail(403, '只能更新自己的个人任务进度', 'FORBIDDEN');
    if (task.kind !== 'PERSONAL' && !(req.user.role === 'ADMIN' || !task.recipients?.length || task.recipients.includes(req.user.id))) fail(403, '不在任务接收范围内', 'FORBIDDEN');
    const percent = Number(req.body.percent);
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) fail(400, '完成比例需为 0-100 的整数', 'INVALID_PERCENT');
    const note = text(req.body.note, 200);
    const status = percent === 0 ? '未开始' : percent >= 100 ? '已完成' : '正在完成中';
    await store.transaction(data => {
      data.taskStatuses ||= [];
      const existing = data.taskStatuses.find(item => item.taskId === task.id && item.userId === req.user.id);
      if (existing) {
        existing.percent = percent;
        if (note) existing.note = note;
        existing.updatedAt = now();
        existing.completedAt = percent >= 100 ? (existing.completedAt || now()) : null;
      } else {
        data.taskStatuses.push({ taskId: task.id, userId: req.user.id, percent, note, updatedAt: now(), completedAt: percent >= 100 ? now() : null });
      }
      addAudit(data, req.user.id, 'TASK_PROGRESS', 'TASK', task.id, `更新完成比例 ${percent}%`, req.user.id, { percent });
    });
    send(res, { taskId: task.id, userId: req.user.id, percent, status, updatedAt: now() });
  }));
  app.delete('/api/tasks/:id', auth, asyncRoute(async (req, res) => {
    const task = (viewOf(req).tasks || []).find(item => item.id === req.params.id);
    if (!task) fail(404, '任务不存在', 'NOT_FOUND');
    const allowed = req.user.role === 'ADMIN' || (task.kind === 'PERSONAL' && task.ownerId === req.user.id);
    if (!allowed) fail(403, '无权删除该任务', 'FORBIDDEN');
    await store.transaction(data => {
      data.tasks = data.tasks.filter(item => item.id !== task.id);
      data.taskStatuses = (data.taskStatuses || []).filter(item => item.taskId !== task.id);
      addAudit(data, req.user.id, 'TASK_DELETED', 'TASK', task.id, task.kind === 'PERSONAL' ? '删除个人任务' : '删除公共任务', task.kind === 'PERSONAL' ? task.ownerId : null, { subjectId: task.subjectId });
    });
    await Promise.all((task.files || []).map(file => fsPromises.rm(path.join(store.directory, 'uploads', file.storedName), { force: true })));
    send(res, { id: task.id, deleted: true });
  }));
  app.get('/api/weekly-plans/:id/files/:fileIndex', auth, (req, res) => {
    const plan = (viewOf(req).weeklyPlans || []).find(item => item.id === req.params.id);
    if (!plan) fail(404, '每周计划不存在', 'NOT_FOUND');
    const file = plan.files?.[Number(req.params.fileIndex)];
    if (!file) fail(404, '计划图片不存在', 'NOT_FOUND');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(path.join(store.directory, 'uploads', file.storedName));
  });
  app.post('/api/point-requests', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可申请积分', 'FORBIDDEN');
    const points = Number(req.body.points);
    if (!Number.isInteger(points) || points < 1 || points > 5) fail(400, '申请积分需为 1-5 的整数', 'INVALID_POINTS');
    const reason = text(req.body.reason, 300);
    if (!reason) fail(400, '请填写本周完成情况的申请理由', 'MISSING_REASON');
    const requestedWeek = text(req.body.weekStart, 10);
    const weekStart = requestedWeek && /^\d{4}-\d{2}-\d{2}$/.test(requestedWeek) ? weekStartOf(new Date(`${requestedWeek}T00:00:00Z`)) : weekStartOf();
    if (weekStart > weekStartOf()) fail(400, '不能为未来周申请积分', 'INVALID_WEEK');
    const existing = store.data.pointRequests.find(item => item.userId === req.user.id && item.weekStart === weekStart && ['PENDING', 'APPROVED'].includes(item.status));
    if (existing) fail(409, existing.status === 'PENDING' ? '本周申请已在等待管理员确认' : '本周积分已确认，不能重复申请', 'DUPLICATE_REQUEST');
    const id = uid('point');
    await store.transaction(data => {
      data.pointRequests ||= [];
      data.pointRequests.push({ id, userId: req.user.id, weekStart, points, reason, status: 'PENDING', reviewerId: null, reviewReason: '', reviewedAt: null, createdAt: now() });
      addAudit(data, req.user.id, 'POINT_REQUEST_SUBMITTED', 'POINT_REQUEST', id, reason, null, { weekStart, points });
    });
    send(res, viewOf(req).pointRequests.find(item => item.id === id), 201);
  }));
  app.get('/api/point-requests', auth, (req, res) => {
    const data = viewOf(req);
    const records = data.pointRequests
      .filter(item => req.user.role === 'ADMIN' || item.userId === req.user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(item => ({ ...item, user: publicUser(data.users.find(user => user.id === item.userId)) }));
    send(res, records);
  });
  app.delete('/api/point-requests/:id', auth, adminOnly, asyncRoute(async (req, res) => {
    const existing = viewOf(req).pointRequests.find(item => item.id === req.params.id);
    if (!existing) fail(404, '积分申请不存在', 'NOT_FOUND');
    await store.transaction(data => {
      data.pointRequests = data.pointRequests.filter(item => item.id !== existing.id);
      addAudit(data, req.user.id, 'POINT_REQUEST_DELETED', 'POINT_REQUEST', existing.id, '删除积分记录（脏数据清理）', null, { userId: existing.userId, points: existing.points, weekStart: existing.weekStart, status: existing.status });
    });
    send(res, { id: existing.id, deleted: true });
  }));
  app.post('/api/point-requests/:id/review', auth, adminOnly, asyncRoute(async (req, res) => {
    const existing = viewOf(req).pointRequests.find(item => item.id === req.params.id);
    if (!existing) fail(404, '积分申请不存在', 'NOT_FOUND');
    if (existing.status !== 'PENDING') fail(409, '该申请已处理', 'INVALID_STATE');
    const decision = req.body.decision === 'APPROVE' ? 'APPROVED' : req.body.decision === 'REJECT' ? 'REJECTED' : null;
    if (!decision) fail(400, '审核决定无效', 'INVALID_DECISION');
    if (decision === 'REJECTED' && !text(req.body.reason)) fail(400, '驳回必须填写原因', 'MISSING_REASON');
    await store.transaction(data => {
      const request = data.pointRequests.find(item => item.id === existing.id);
      request.status = decision;
      request.reviewerId = req.user.id;
      request.reviewReason = text(req.body.reason, 300);
      request.reviewedAt = now();
      addAudit(data, req.user.id, decision === 'APPROVED' ? 'POINT_REQUEST_APPROVED' : 'POINT_REQUEST_REJECTED', 'POINT_REQUEST', request.id, request.reviewReason || request.reason, null, { userId: request.userId, points: request.points, weekStart: request.weekStart });
    });
    const data = viewOf(req);
    send(res, { ...data.pointRequests.find(item => item.id === existing.id), user: publicUser(data.users.find(user => user.id === existing.userId)) });
  }));
  app.get('/api/points/leaderboard', auth, (req, res) => {
    const weekStart = weekStartOf();
    const data = viewOf(req);
    const rows = data.users
      .filter(user => user.role === 'STUDENT' && user.status === 'ACTIVE')
      .map(user => {
        const approved = data.pointRequests.filter(item => item.userId === user.id && item.status === 'APPROVED');
        return {
          userId: user.id,
          displayName: user.displayName,
          avatarColor: user.avatarColor,
          weekly: approved.filter(item => item.weekStart === weekStart).reduce((sum, item) => sum + item.points, 0),
          total: approved.reduce((sum, item) => sum + item.points, 0)
        };
      })
      .sort((a, b) => b.weekly - a.weekly || b.total - a.total || a.displayName.localeCompare(b.displayName, 'zh'));
    send(res, { weekStart, rows });
  });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 12 }, fileFilter: (req, file, callback) => {
    const allowed = ['image/jpeg', 'image/png', 'application/pdf'];
    callback(allowed.includes(file.mimetype) ? null : new HttpError(400, '仅支持 JPG、PNG、PDF 文件', 'INVALID_FILE_TYPE'), allowed.includes(file.mimetype));
  } });
  app.post('/api/exams', auth, upload.array('files', 12), asyncRoute(async (req, res) => {
    const userId = req.user.role === 'ADMIN' ? text(req.body.userId) : req.user.id;
    const student = viewOf(req).users.find(user => user.id === userId && user.role === 'STUDENT');
    const subject = store.data.subjects.find(item => item.id === req.body.subjectId && item.status === 'ENABLED');
    if (!student || !subject) fail(404, '学生或科目不存在', 'NOT_FOUND');
    if (!req.files?.length) fail(400, '请至少上传一页试卷', 'MISSING_FILE');
    if (!text(req.body.source) || !text(req.body.occurredAt)) fail(400, '成绩来源与作答日期必填', 'MISSING_SOURCE');
    for (const file of req.files) {
      const bytes = file.buffer;
      const validSignature = file.mimetype === 'application/pdf'
        ? bytes.subarray(0, 5).toString() === '%PDF-'
        : file.mimetype === 'image/png'
          ? bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
          : bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      if (!validSignature) fail(400, `「${file.originalname}」的真实文件内容与格式不符`, 'INVALID_FILE_SIGNATURE');
    }
    const id = uid('exam'); const savedFiles = [];
    for (const file of req.files) {
      const extension = file.mimetype === 'application/pdf' ? '.pdf' : file.mimetype === 'image/png' ? '.png' : '.jpg';
      const storedName = `${id}_${crypto.randomUUID()}${extension}`;
      await fsPromises.writeFile(path.join(store.directory, 'uploads', storedName), file.buffer);
      savedFiles.push({ storedName, originalName: file.originalname, size: file.size, mimeType: file.mimetype, sort: savedFiles.length + 1 });
    }
    await store.transaction(data => {
      data.exams.push({ id, userId, subjectId: subject.id, source: text(req.body.source, 40), occurredAt: text(req.body.occurredAt, 30), originalName: savedFiles[0].originalName, files: savedFiles, status: 'AWAITING_CONFIRMATION', version: 1, ocrText: '演示 OCR 已完成：请确认科目与页序。当前为本地模拟识别，不调用第三方模型。', aiModel: 'MOCK-OCR-1.0', promptVersion: 'demo-v1', aiSuggestedTotal: null, reviewedTotal: null, items: [], createdAt: now() });
      addAudit(data, req.user.id, 'PAPER_UPLOADED', 'EXAM', id, '上传试卷并完成模拟 OCR', null, { userId, subjectId: subject.id, fileCount: savedFiles.length });
    });
    send(res, publicExam(viewOf(req).exams.find(item => item.id === id), req.user.role === 'ADMIN'), 201);
  }));
  app.get('/api/exams', auth, (req, res) => {
    const data = viewOf(req);
    const records = data.exams.filter(item => req.user.role === 'ADMIN' || item.userId === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(exam => ({ ...publicExam(exam), user: publicUser(data.users.find(user => user.id === exam.userId)), subject: data.subjects.find(subject => subject.id === exam.subjectId) }));
    send(res, records);
  });
  app.get('/api/exams/:id', auth, (req, res) => {
    const data = viewOf(req);
    const exam = data.exams.find(item => item.id === req.params.id);
    if (!exam || !ownsOrAdmin(req, exam.userId)) fail(404, '试卷不存在或无权查看', 'NOT_FOUND');
    send(res, { ...publicExam(exam, req.user.role === 'ADMIN'), user: publicUser(data.users.find(user => user.id === exam.userId)), subject: data.subjects.find(subject => subject.id === exam.subjectId) });
  });
  app.get('/api/exams/:id/files/:fileIndex', auth, (req, res) => {
    const exam = (viewOf(req).exams || []).find(item => item.id === req.params.id);
    if (!exam || !ownsOrAdmin(req, exam.userId)) fail(404, '试卷文件不存在或无权查看', 'NOT_FOUND');
    const file = exam.files?.[Number(req.params.fileIndex)];
    if (!file) fail(404, '试卷页不存在', 'NOT_FOUND');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(path.join(store.directory, 'uploads', file.storedName));
  });
  app.post('/api/exams/:id/confirm', auth, asyncRoute(async (req, res) => {
    const existing = viewOf(req).exams.find(item => item.id === req.params.id);
    if (!existing || !ownsOrAdmin(req, existing.userId)) fail(404, '试卷不存在', 'NOT_FOUND');
    if (existing.status !== 'AWAITING_CONFIRMATION') fail(409, '当前状态不可重复确认', 'INVALID_STATE');
    await store.transaction(data => {
      const exam = data.exams.find(item => item.id === existing.id);
      const subject = data.subjects.find(item => item.id === exam.subjectId);
      const parts = [0.3, 0.3, 0.4].map(ratio => Math.round(subject.fullScore * ratio));
      parts[2] += subject.fullScore - parts.reduce((sum, value) => sum + value, 0);
      const suggestions = [0.9, 0.8, 0.8];
      exam.items = parts.map((fullScore, index) => ({ id: uid('exam_item'), number: String(index + 1), recognizedText: ['客观题作答已识别', '过程题步骤已识别', '部分字迹模糊，请核对'][index], standardAnswer: '请对照原卷与评分标准复核', fullScore, suggestedScore: Math.round(fullScore * suggestions[index]), reviewedScore: null, confidence: index === 2 ? 'LOW' : index === 1 ? 'MEDIUM' : 'HIGH', rationale: index === 2 ? '低置信结果，仅提供评分建议，须重点人工确认。' : '依据演示评分点生成建议，未复核不计入正式成绩。', reviewReason: '' }));
      exam.aiSuggestedTotal = exam.items.reduce((sum, item) => sum + item.suggestedScore, 0);
      exam.status = 'REVIEW_PENDING'; exam.aiModel = 'MOCK-GRADER-1.0'; exam.aiCompletedAt = now(); exam.version += 1;
      addAudit(data, req.user.id, 'OCR_CONFIRMED_AND_AI_GRADED', 'EXAM', exam.id, '学生确认页序，模拟 AI 初判完成');
    });
    send(res, publicExam(viewOf(req).exams.find(item => item.id === existing.id), req.user.role === 'ADMIN'));
  }));
  app.post('/api/exams/:id/review', auth, adminOnly, asyncRoute(async (req, res) => {
    const existing = viewOf(req).exams.find(item => item.id === req.params.id);
    if (!existing) fail(404, '试卷不存在', 'NOT_FOUND');
    if (existing.status !== 'REVIEW_PENDING') fail(409, '试卷已入账或状态已变化，请刷新', 'CONCURRENT_MODIFICATION');
    if (!Array.isArray(req.body.items) || !req.body.items.length) fail(400, '请逐题确认评分', 'MISSING_REVIEW');
    let assessmentId;
    await store.transaction(data => {
      const exam = data.exams.find(item => item.id === existing.id);
      if (exam.status !== 'REVIEW_PENDING') fail(409, '其他管理员已处理该试卷', 'CONCURRENT_MODIFICATION');
      const subject = data.subjects.find(item => item.id === exam.subjectId);
      const reviewedItems = exam.items.map(item => {
        const input = req.body.items.find(value => value.id === item.id);
        if (!input) fail(400, `请确认第 ${item.number} 题评分`, 'MISSING_REVIEW');
        let reviewedScore;
        try { reviewedScore = clampScore(input.reviewedScore, item.fullScore); } catch (error) { fail(400, `第 ${item.number} 题：${error.message}`, 'INVALID_SCORE'); }
        const changed = reviewedScore !== item.suggestedScore;
        if (changed && !text(input.reviewReason)) fail(400, `第 ${item.number} 题改分须填写理由`, 'MISSING_REASON');
        return { ...item, recognizedText: text(input.recognizedText ?? item.recognizedText, 5000), reviewedScore, reviewReason: text(input.reviewReason, 500), reviewerId: req.user.id, reviewedAt: now() };
      });
      const reviewedTotal = reviewedItems.reduce((sum, item) => sum + item.reviewedScore, 0);
      if (reviewedTotal > subject.fullScore) fail(400, '复核总分超过科目满分', 'INVALID_SCORE');
      assessmentId = uid('assessment');
      exam.items = reviewedItems; exam.reviewedTotal = reviewedTotal; exam.status = 'POSTED'; exam.reviewerId = req.user.id; exam.reviewedAt = now(); exam.reviewReason = text(req.body.reason, 500); exam.assessmentId = assessmentId; exam.version += 1;
      data.assessments.push({ id: assessmentId, userId: exam.userId, subjectId: exam.subjectId, subjectVersion: subject.version, score: reviewedTotal, fullScore: subject.fullScore, source: 'AI_REVIEW', kind: 'CURRENT', status: 'EFFECTIVE', occurredAt: new Date(exam.occurredAt).toISOString(), createdAt: now(), comparisonGroup: exam.source, reviewerId: req.user.id, note: exam.reviewReason || 'AI 建议经人工复核后入账', examId: exam.id });
      reviewedItems.filter(item => item.reviewedScore < item.fullScore).forEach((item, index) => {
        const question = data.questions.find(question => question.subjectId === exam.subjectId && question.qualityStatus === 'PUBLISHED');
        data.wrongQuestions.push({ id: uid('wrong'), userId: exam.userId, questionId: question?.id || null, examId: exam.id, examItemId: item.id, subjectId: exam.subjectId, lostScore: item.fullScore - item.reviewedScore, reason: item.reviewReason || item.rationale, masteryStatus: 'PENDING', createdAt: now() });
      });
      addAudit(data, req.user.id, 'AI_REVIEW_COMPLETED', 'EXAM', exam.id, exam.reviewReason || '逐题复核并原子入账', { aiSuggestedTotal: exam.aiSuggestedTotal }, { reviewedTotal, assessmentId });
    });
    send(res, { exam: publicExam(viewOf(req).exams.find(item => item.id === existing.id), true), assessmentId });
  }));
  app.post('/api/exams/:id/reject', auth, adminOnly, asyncRoute(async (req, res) => {
    const existing = viewOf(req).exams.find(item => item.id === req.params.id);
    if (!existing) fail(404, '试卷不存在', 'NOT_FOUND');
    if (!['REVIEW_PENDING', 'AWAITING_CONFIRMATION'].includes(existing.status)) fail(409, '当前状态不可驳回', 'INVALID_STATE');
    if (!text(req.body.reason)) fail(400, '请填写驳回原因与补图建议', 'MISSING_REASON');
    await store.transaction(data => {
      const exam = data.exams.find(item => item.id === existing.id);
      exam.status = 'REJECTED'; exam.rejectReason = text(req.body.reason, 500); exam.reviewerId = req.user.id; exam.reviewedAt = now(); exam.version += 1;
      addAudit(data, req.user.id, 'EXAM_REJECTED', 'EXAM', exam.id, exam.rejectReason);
    });
    send(res, publicExam(viewOf(req).exams.find(item => item.id === existing.id), true));
  }));

  app.get('/api/wrong-questions', auth, (req, res) => {
    const data = viewOf(req);
    const records = data.wrongQuestions.filter(item => req.user.role === 'ADMIN' || item.userId === req.user.id).map(item => ({ ...item, question: publicQuestion(data.questions.find(question => question.id === item.questionId), req.user.role === 'ADMIN'), subject: data.subjects.find(subject => subject.id === item.subjectId) }));
    send(res, records);
  });
  app.get('/api/peer-wrong-questions', auth, (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '请使用学生账号查看同伴错题', 'FORBIDDEN');
    const data = viewOf(req);
    const students = data.users.filter(user => user.role === 'STUDENT' && user.status === 'ACTIVE' && user.id !== req.user.id);
    const records = data.wrongQuestions
      .filter(item => students.some(student => student.id === item.userId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(item => {
        const helps = data.wrongHelps?.filter(help => help.wrongQuestionId === item.id) || [];
        return {
          id: item.id,
          ownerId: item.userId,
          owner: publicUser(data.users.find(user => user.id === item.userId)),
          subject: data.subjects.find(subject => subject.id === item.subjectId),
          question: publicQuestion(data.questions.find(question => question.id === item.questionId)),
          lostScore: item.lostScore,
          reason: item.reason,
          masteryStatus: item.masteryStatus,
          createdAt: item.createdAt,
          helpCount: helps.length,
          myHelpCount: helps.filter(help => help.helperId === req.user.id).length,
          recentHelps: helps.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3).map(help => ({ id: help.id, helper: publicUser(data.users.find(user => user.id === help.helperId)), content: help.content, inputMode: help.inputMode, flowerCount: help.flowers?.length || 0 }))
        };
      });
    send(res, records);
  });
  app.get('/api/wrong-helps', auth, (req, res) => {
    const data = viewOf(req);
    const records = (data.wrongHelps || [])
      .filter(help => req.user.role === 'ADMIN' || help.helperId === req.user.id || data.wrongQuestions.find(wrong => wrong.id === help.wrongQuestionId)?.userId === req.user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(help => {
        const wrong = data.wrongQuestions.find(item => item.id === help.wrongQuestionId);
        return {
          ...help,
          helper: publicUser(data.users.find(user => user.id === help.helperId)),
          wrong: wrong ? { id: wrong.id, ownerId: wrong.userId, owner: publicUser(data.users.find(user => user.id === wrong.userId)), subjectId: wrong.subjectId, lostScore: wrong.lostScore, reason: wrong.reason, question: publicQuestion(data.questions.find(question => question.id === wrong.questionId)), subject: data.subjects.find(subject => subject.id === wrong.subjectId) } : null,
          flowerCount: help.flowers?.length || 0,
          likedByMe: help.flowers?.some(flower => flower.userId === req.user.id) || false
        };
      });
    send(res, records);
  });
  app.post('/api/wrong-questions/:id/helps', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可帮助同伴', 'FORBIDDEN');
    const wrong = (viewOf(req).wrongQuestions || []).find(item => item.id === req.params.id);
    if (!wrong) fail(404, '错题不存在', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, wrong.userId);
    if (wrong.userId === req.user.id) fail(400, '不能给自己的错题提供帮助', 'INVALID_TARGET');
    const content = text(req.body.content, 1200);
    if (!content) fail(400, '请填写思路或解法', 'MISSING_FIELDS');
    const inputMode = req.body.inputMode === 'VOICE' ? 'VOICE' : 'TEXT';
    const id = uid('whelp');
    await store.transaction(data => {
      data.wrongHelps ||= [];
      data.wrongHelps.push({ id, wrongQuestionId: wrong.id, helperId: req.user.id, content, inputMode, flowers: [], createdAt: now() });
      addAudit(data, req.user.id, 'WRONG_HELP_SENT', 'WRONG_QUESTION', wrong.id, '同伴为错题提供思路', null, { inputMode });
    });
    send(res, (viewOf(req).wrongHelps || []).find(item => item.id === id), 201);
  }));
  app.post('/api/wrong-helps/:id/flowers', auth, asyncRoute(async (req, res) => {
    const help = (viewOf(req).wrongHelps || []).find(item => item.id === req.params.id);
    const wrong = help && (viewOf(req).wrongQuestions || []).find(item => item.id === help.wrongQuestionId);
    if (!help || !wrong) fail(404, '帮助记录不存在', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, help.helperId);
    if (wrong.userId !== req.user.id && req.user.role !== 'ADMIN') fail(403, '只有错题主人可以送小红花', 'FORBIDDEN');
    await store.transaction(data => {
      const target = data.wrongHelps.find(item => item.id === help.id);
      target.flowers ||= [];
      const index = target.flowers.findIndex(flower => flower.userId === req.user.id);
      if (index >= 0) target.flowers.splice(index, 1);
      else target.flowers.push({ userId: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, index >= 0 ? 'WRONG_HELP_FLOWER_REMOVED' : 'WRONG_HELP_FLOWER_SENT', 'WRONG_HELP', target.id, index >= 0 ? '撤回小红花' : '向帮助自己的同伴送小红花');
    });
    const target = (viewOf(req).wrongHelps || []).find(item => item.id === help.id);
    send(res, { id: target.id, flowerCount: target.flowers?.length || 0, likedByMe: target.flowers?.some(flower => flower.userId === req.user.id) || false });
  }));
  app.patch('/api/wrong-questions/:id', auth, asyncRoute(async (req, res) => {
    const existing = (viewOf(req).wrongQuestions || []).find(item => item.id === req.params.id);
    if (!existing || !ownsOrAdmin(req, existing.userId)) fail(404, '错题不存在', 'NOT_FOUND');
    await store.transaction(data => {
      const wrong = data.wrongQuestions.find(item => item.id === existing.id);
      if (req.body.reason != null) wrong.reason = text(req.body.reason, 300);
      if (['PENDING', 'RETRAINING', 'MASTERED'].includes(req.body.masteryStatus)) wrong.masteryStatus = req.body.masteryStatus;
      wrong.confirmedAt = now();
      addAudit(data, req.user.id, 'WRONG_QUESTION_CONFIRMED', 'WRONG_QUESTION', wrong.id, '学生确认错因与掌握状态');
    });
    send(res, (viewOf(req).wrongQuestions || []).find(item => item.id === existing.id));
  }));
  app.get('/api/help-requests', auth, (req, res) => {
    const data = viewOf(req);
    const records = data.helpRequests.filter(item => req.user.role === 'ADMIN' || item.fromUserId === req.user.id || item.toUserId === req.user.id).map(item => ({ ...item, fromUser: publicUser(data.users.find(user => user.id === item.fromUserId)), toUser: publicUser(data.users.find(user => user.id === item.toUserId)), subject: data.subjects.find(subject => subject.id === item.subjectId) }));
    send(res, records);
  });
  app.post('/api/help-requests', auth, asyncRoute(async (req, res) => {
    if (req.user.role !== 'STUDENT') fail(403, '仅学生可发起同伴互助', 'FORBIDDEN');
    if (!text(req.body.question) || !text(req.body.attempted)) fail(400, '请填写问题和已经尝试的方法', 'MISSING_FIELDS');
    const toUserId = text(req.body.toUserId, 40);
    const toUser = (viewOf(req).users || []).find(user => user.id === toUserId && user.role === 'STUDENT' && user.status === 'ACTIVE');
    if (!toUser) fail(400, '请选择需要帮助的同学', 'INVALID_TARGET');
    if (toUserId === req.user.id) fail(400, '不能向自己发起互助请求', 'INVALID_TARGET');
    forbidTestPeerInteraction(req.user, toUserId);
    const subjectId = text(req.body.subjectId, 40);
    if (subjectId && !store.data.subjects.some(subject => subject.id === subjectId && subject.status === 'ENABLED')) fail(400, '请选择有效科目', 'INVALID_SUBJECT');
    const id = uid('help');
    await store.transaction(data => {
      data.helpRequests.push({ id, fromUserId: req.user.id, toUserId: toUser.id, subjectId, question: text(req.body.question, 1000), attempted: text(req.body.attempted, 1000), hintWanted: text(req.body.hintWanted, 1000), showQuestion: Boolean(req.body.showQuestion), status: 'OPEN', createdAt: now() });
      addAudit(data, req.user.id, 'HELP_REQUESTED', 'HELP_REQUEST', id, '发起结构化同伴互助');
    });
    send(res, (viewOf(req).helpRequests || []).find(item => item.id === id), 201);
  }));
  app.patch('/api/help-requests/:id', auth, asyncRoute(async (req, res) => {
    const existing = (viewOf(req).helpRequests || []).find(item => item.id === req.params.id);
    if (!existing || (existing.toUserId !== req.user.id && req.user.role !== 'ADMIN')) fail(404, '互助任务不存在或不可处理', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, existing.fromUserId);
    await store.transaction(data => {
      const help = data.helpRequests.find(item => item.id === existing.id);
      help.status = req.body.status === 'COMPLETED' ? 'COMPLETED' : req.body.status === 'IGNORED' ? 'IGNORED' : 'ACCEPTED';
      help.responseHint = text(req.body.responseHint, 1000); help.respondedAt = now();
      addAudit(data, req.user.id, 'HELP_RESPONDED', 'HELP_REQUEST', help.id, '同伴回应互助请求');
    });
    send(res, (viewOf(req).helpRequests || []).find(item => item.id === existing.id));
  }));

  const bookSummary = (book, viewerId, data = store.data) => {
    const likes = (data.bookLikes || []).filter(item => item.bookId === book.id);
    const comments = (data.bookComments || [])
      .filter(item => item.bookId === book.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(item => {
        const replyUser = item.replyToUserId ? data.users.find(user => user.id === item.replyToUserId) : null;
        return { id: item.id, content: item.content, createdAt: item.createdAt, replyToCommentId: item.replyToCommentId || null, replyToName: replyUser?.displayName || '', user: publicUser(data.users.find(user => user.id === item.userId)) };
      });
    return {
      ...book,
      owner: book.ownerId ? publicUser(data.users.find(user => user.id === book.ownerId)) : null,
      coverUrl: book.coverFileName ? `/api/books/${book.id}/cover` : null,
      likeCount: likes.length,
      likedByMe: likes.some(item => item.userId === viewerId),
      comments
    };
  };
  const bookCoverExtension = file => file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
  app.get('/api/books/:id/cover', auth, (req, res) => {
    const book = (viewOf(req).books || []).find(item => item.id === req.params.id && item.status === 'ACTIVE' && item.coverFileName);
    if (!book) fail(404, '封面不存在', 'NOT_FOUND');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(path.join(store.directory, 'uploads', path.basename(book.coverFileName)));
  });
  app.get('/api/books', auth, (req, res) => {
    const data = viewOf(req);
    const books = (data.books || [])
      .filter(book => book.status === 'ACTIVE')
      .sort((a, b) => (a.source === 'ADMIN' ? -1 : 1) - (b.source === 'ADMIN' ? -1 : 1) || b.createdAt.localeCompare(a.createdAt))
      .map(book => bookSummary(book, req.user.id, data));
    send(res, books);
  });
  app.post('/api/books', auth, bookUpload.single('cover'), asyncRoute(async (req, res) => {
    if (!['ADMIN', 'STUDENT'].includes(req.user.role)) fail(403, '当前账号不能发布书籍', 'FORBIDDEN');
    const title = text(req.body.title, 80);
    const author = text(req.body.author, 60);
    const category = text(req.body.category, 30) || '其他';
    const recommendation = text(req.body.recommendation, 1200);
    if (!title || !author || !recommendation) fail(400, '请填写书名、作者和读书推荐', 'MISSING_FIELDS');
    const isAdmin = req.user.role === 'ADMIN';
    const id = uid('book');
    const coverFileName = req.file ? `${id}_${crypto.randomUUID()}${bookCoverExtension(req.file)}` : null;
    if (req.file) await fsPromises.writeFile(path.join(store.directory, 'uploads', coverFileName), req.file.buffer);
    await store.transaction(data => {
      data.books ||= [];
      data.books.push({ id, title, author, category, source: isAdmin ? 'ADMIN' : 'STUDENT', ownerId: isAdmin ? null : req.user.id, recommendation, coverFileName, status: 'ACTIVE', createdBy: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'BOOK_PUBLISHED', 'BOOK', id, isAdmin ? '管理员发布推荐新书' : '学生发布读完的书与推荐', null, { cover: Boolean(coverFileName) });
    });
    send(res, bookSummary(store.data.books.find(book => book.id === id), req.user.id, viewOf(req)), 201);
  }));
  app.put('/api/books/:id', auth, bookUpload.single('cover'), asyncRoute(async (req, res) => {
    const existing = (viewOf(req).books || []).find(item => item.id === req.params.id && item.status === 'ACTIVE');
    if (!existing) fail(404, '书籍不存在', 'NOT_FOUND');
    if (req.user.role !== 'ADMIN' && existing.ownerId !== req.user.id) fail(403, '只能编辑自己记录的书', 'FORBIDDEN');
    const title = req.body.title !== undefined ? text(req.body.title, 80) : existing.title;
    const author = req.body.author !== undefined ? text(req.body.author, 60) : existing.author;
    const category = req.body.category !== undefined ? (text(req.body.category, 30) || '其他') : existing.category;
    const recommendation = req.body.recommendation !== undefined ? text(req.body.recommendation, 1200) : existing.recommendation;
    if (!title || !author || !recommendation) fail(400, '请填写书名、作者和读书推荐', 'MISSING_FIELDS');
    const previousCover = existing.coverFileName || null;
    let coverFileName = previousCover;
    if (req.file) coverFileName = `${existing.id}_${crypto.randomUUID()}${bookCoverExtension(req.file)}`;
    else if (req.body.removeCover === 'true') coverFileName = null;
    if (req.file) await fsPromises.writeFile(path.join(store.directory, 'uploads', coverFileName), req.file.buffer);
    await store.transaction(data => {
      const book = data.books.find(item => item.id === existing.id);
      Object.assign(book, { title, author, category, recommendation, coverFileName, updatedBy: req.user.id, updatedAt: now() });
      addAudit(data, req.user.id, 'BOOK_UPDATED', 'BOOK', book.id, '编辑书籍记录', { coverFileName: previousCover }, { coverFileName });
    });
    if (previousCover && previousCover !== coverFileName) await fsPromises.unlink(path.join(store.directory, 'uploads', path.basename(previousCover))).catch(() => {});
    send(res, bookSummary(store.data.books.find(book => book.id === existing.id), req.user.id, viewOf(req)));
  }));
  app.post('/api/books/:id/cover', auth, bookUpload.single('cover'), asyncRoute(async (req, res) => {
    const existing = (viewOf(req).books || []).find(item => item.id === req.params.id && item.status === 'ACTIVE');
    if (!existing) fail(404, '书籍不存在', 'NOT_FOUND');
    if (req.user.role !== 'ADMIN' && existing.ownerId !== req.user.id) fail(403, '只能编辑自己记录的书', 'FORBIDDEN');
    if (!req.file) fail(400, '请选择封面图片', 'MISSING_FILE');
    const previousCover = existing.coverFileName || null;
    const coverFileName = `${existing.id}_${crypto.randomUUID()}${bookCoverExtension(req.file)}`;
    await fsPromises.writeFile(path.join(store.directory, 'uploads', coverFileName), req.file.buffer);
    await store.transaction(data => {
      const book = data.books.find(item => item.id === existing.id);
      book.coverFileName = coverFileName;
      book.updatedBy = req.user.id;
      book.updatedAt = now();
      addAudit(data, req.user.id, 'BOOK_COVER_UPDATED', 'BOOK', book.id, '更新书籍封面', { coverFileName: previousCover }, { coverFileName });
    });
    if (previousCover && previousCover !== coverFileName) await fsPromises.unlink(path.join(store.directory, 'uploads', path.basename(previousCover))).catch(() => {});
    send(res, bookSummary(store.data.books.find(book => book.id === existing.id), req.user.id, viewOf(req)));
  }));
  app.delete('/api/books/:id', auth, asyncRoute(async (req, res) => {
    const existing = (viewOf(req).books || []).find(item => item.id === req.params.id && item.status === 'ACTIVE');
    if (!existing) fail(404, '书籍不存在', 'NOT_FOUND');
    if (req.user.role !== 'ADMIN' && existing.ownerId !== req.user.id) fail(403, '只能删除自己记录的书', 'FORBIDDEN');
    await store.transaction(data => {
      data.books = (data.books || []).filter(item => item.id !== existing.id);
      data.bookLikes = (data.bookLikes || []).filter(item => item.bookId !== existing.id);
      data.bookComments = (data.bookComments || []).filter(item => item.bookId !== existing.id);
      addAudit(data, req.user.id, 'BOOK_DELETED', 'BOOK', existing.id, '删除书籍记录', { title: existing.title }, null);
    });
    if (existing.coverFileName) await fsPromises.unlink(path.join(store.directory, 'uploads', path.basename(existing.coverFileName))).catch(() => {});
    send(res, { id: existing.id, deleted: true });
  }));
  app.post('/api/books/:id/like', auth, asyncRoute(async (req, res) => {
    const book = (viewOf(req).books || []).find(item => item.id === req.params.id && item.status === 'ACTIVE');
    if (!book) fail(404, '书籍不存在', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, book.ownerId);
    if (book.ownerId === req.user.id) fail(400, '不能给自己的书点赞', 'INVALID_TARGET');
    let likedByMe = false;
    await store.transaction(data => {
      data.bookLikes ||= [];
      const index = data.bookLikes.findIndex(item => item.bookId === book.id && item.userId === req.user.id);
      if (index >= 0) {
        data.bookLikes.splice(index, 1);
        addAudit(data, req.user.id, 'BOOK_LIKE_REMOVED', 'BOOK', book.id, '撤回书籍点赞');
      } else {
        data.bookLikes.push({ id: uid('booklike'), bookId: book.id, userId: req.user.id, createdAt: now() });
        addAudit(data, req.user.id, 'BOOK_LIKE_ADDED', 'BOOK', book.id, '给书籍点赞');
      }
      likedByMe = index < 0;
    });
    const likeCount = (viewOf(req).bookLikes || []).filter(item => item.bookId === book.id).length;
    send(res, { id: book.id, likeCount, likedByMe });
  }));
  app.post('/api/books/:id/comments', auth, asyncRoute(async (req, res) => {
    const data = viewOf(req);
    const book = (data.books || []).find(item => item.id === req.params.id && item.status === 'ACTIVE');
    if (!book) fail(404, '书籍不存在', 'NOT_FOUND');
    const replyToId = text(req.body.replyToCommentId, 60);
    const parent = replyToId ? (data.bookComments || []).find(item => item.id === replyToId && item.bookId === book.id) : null;
    if (replyToId && !parent) fail(400, '回复的点评不存在或已删除', 'INVALID_REPLY_TARGET');
    forbidTestPeerInteraction(req.user, parent ? parent.userId : book.ownerId);
    if (!parent && book.ownerId === req.user.id) fail(400, '不能点评自己的书', 'INVALID_TARGET');
    if (parent && parent.userId === req.user.id) fail(400, '不能回复自己的点评', 'INVALID_TARGET');
    const content = text(req.body.content, 1000);
    if (!content) fail(400, '请填写点评内容', 'MISSING_CONTENT');
    const id = uid('bookcomment');
    const parentAuthor = parent ? data.users.find(user => user.id === parent.userId) : null;
    await store.transaction(data => {
      data.bookComments ||= [];
      data.bookComments.push({ id, bookId: book.id, userId: req.user.id, content, replyToCommentId: parent?.id || null, replyToUserId: parent?.userId || null, createdAt: now() });
      addAudit(data, req.user.id, 'BOOK_COMMENTED', 'BOOK', book.id, parent ? '回复书籍点评' : '发表书籍点评');
      if (parent) addNotification(data, { userId: parent.userId, actorId: req.user.id, type: 'reply', content: `${req.user.displayName} 回复了你在《${book.title}》下的点评`, targetType: 'book', targetId: book.id, refId: parent.id });
      else addNotification(data, { userId: book.ownerId, actorId: req.user.id, type: 'comment', content: `${req.user.displayName} 点评了你的书籍推荐《${book.title}》`, targetType: 'book', targetId: book.id, refId: id });
    });
    if (parent) pushSubscribe(parent.userId, 'interaction', { title: '收到新回复', content: `${req.user.displayName} 回复了你的点评`, page: 'pages/reading/reading' }, req.user.id);
    else pushSubscribe(book.ownerId, 'interaction', { title: '收到新点评', content: `${req.user.displayName} 点评了你的书籍推荐`, page: 'pages/reading/reading' }, req.user.id);
    const saved = (viewOf(req).bookComments || []).find(item => item.id === id);
    send(res, { ...saved, replyToName: parentAuthor ? parentAuthor.displayName : '' }, 201);
  }));

  const requireStudent = user => { if (user.role !== 'STUDENT') fail(403, '请使用学生账号操作', 'FORBIDDEN'); };
  const projectInput = (body, existing) => {
    const name = body.name !== undefined ? text(body.name, 100) : existing?.name;
    const description = body.description !== undefined ? text(body.description, 2000) : existing?.description;
    const plannedAt = body.plannedAt !== undefined ? dateValue(body.plannedAt) : existing?.plannedAt;
    const closed = body.closed !== undefined ? Boolean(body.closed) : Boolean(existing?.closed);
    if (!name || !description || !plannedAt) fail(400, '请填写项目名称、项目说明和计划完成时间', 'MISSING_FIELDS');
    return { name, description, plannedAt, closed };
  };
  const projectImageExtension = file => file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
  const projectSummary = (project, viewerId, data = store.data) => {
    const updates = (data.projectUpdates || [])
      .filter(item => item.projectId === project.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(item => ({
        id: item.id,
        content: item.content,
        createdAt: item.createdAt,
        images: (item.images || []).map((image, index) => ({ index, url: `/api/projects/${project.id}/updates/${item.id}/images/${index}` }))
      }));
    const comments = (data.projectComments || [])
      .filter(item => item.projectId === project.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(item => {
        const replyUser = item.replyToUserId ? data.users.find(user => user.id === item.replyToUserId) : null;
        return { id: item.id, content: item.content, createdAt: item.createdAt, replyToCommentId: item.replyToCommentId || null, replyToName: replyUser?.displayName || '', user: publicUser(data.users.find(user => user.id === item.userId)) };
      });
    return {
      id: project.id,
      name: project.name,
      description: project.description,
      plannedAt: project.plannedAt,
      closed: Boolean(project.closed),
      closedAt: project.closedAt || null,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt || null,
      ownerId: project.ownerId,
      owner: publicUser(data.users.find(user => user.id === project.ownerId)),
      isMine: project.ownerId === viewerId,
      updateCount: updates.length,
      commentCount: comments.length,
      updates,
      comments
    };
  };
  const projectImagePaths = projectId => (store.data.projectUpdates || [])
    .filter(item => item.projectId === projectId)
    .flatMap(item => (item.images || []).map(image => path.join(store.directory, 'uploads', path.basename(image.storedName))));
  app.get('/api/projects', auth, (req, res) => {
    requireStudent(req.user);
    const data = viewOf(req);
    const projects = (data.projects || [])
      .filter(item => data.users.some(user => user.id === item.ownerId))
      .sort((a, b) => (a.closed ? 1 : 0) - (b.closed ? 1 : 0) || a.plannedAt.localeCompare(b.plannedAt) || b.createdAt.localeCompare(a.createdAt))
      .map(item => projectSummary(item, req.user.id, data));
    send(res, projects);
  });
  app.post('/api/projects', auth, asyncRoute(async (req, res) => {
    requireStudent(req.user);
    const input = projectInput(req.body, null);
    const id = uid('project');
    await store.transaction(data => {
      data.projects ||= [];
      data.projects.push({ id, ownerId: req.user.id, ...input, closedAt: input.closed ? now() : null, createdAt: now(), updatedAt: null });
      addAudit(data, req.user.id, 'PROJECT_CREATED', 'PROJECT', id, '创建项目', null, input);
    });
    send(res, projectSummary(store.data.projects.find(item => item.id === id), req.user.id, viewOf(req)), 201);
  }));
  app.patch('/api/projects/:id', auth, asyncRoute(async (req, res) => {
    requireStudent(req.user);
    const existing = (viewOf(req).projects || []).find(item => item.id === req.params.id && item.ownerId === req.user.id);
    if (!existing) fail(404, '项目不存在或无权操作', 'NOT_FOUND');
    const input = projectInput(req.body, existing);
    await store.transaction(data => {
      const project = data.projects.find(item => item.id === existing.id);
      const before = { ...project };
      Object.assign(project, input);
      project.closedAt = input.closed ? (project.closedAt || now()) : null;
      project.updatedAt = now();
      addAudit(data, req.user.id, 'PROJECT_UPDATED', 'PROJECT', project.id, input.closed ? '项目结项' : '更新项目信息', before, { ...project });
    });
    send(res, projectSummary(store.data.projects.find(item => item.id === existing.id), req.user.id, viewOf(req)));
  }));
  app.delete('/api/projects/:id', auth, asyncRoute(async (req, res) => {
    requireStudent(req.user);
    const existing = (viewOf(req).projects || []).find(item => item.id === req.params.id && item.ownerId === req.user.id);
    if (!existing) fail(404, '项目不存在或无权操作', 'NOT_FOUND');
    const files = projectImagePaths(existing.id);
    await store.transaction(data => {
      data.projects = (data.projects || []).filter(item => item.id !== existing.id);
      data.projectUpdates = (data.projectUpdates || []).filter(item => item.projectId !== existing.id);
      data.projectComments = (data.projectComments || []).filter(item => item.projectId !== existing.id);
      addAudit(data, req.user.id, 'PROJECT_DELETED', 'PROJECT', existing.id, '删除项目', existing, null);
    });
    await Promise.all(files.map(file => fsPromises.rm(file, { force: true })));
    send(res, { id: existing.id, deleted: true });
  }));
  app.post('/api/projects/:id/updates', auth, projectUpload.array('images', 6), asyncRoute(async (req, res) => {
    requireStudent(req.user);
    const existing = (viewOf(req).projects || []).find(item => item.id === req.params.id && item.ownerId === req.user.id);
    if (!existing) fail(404, '项目不存在或无权操作', 'NOT_FOUND');
    if (existing.closed) fail(400, '项目已结项，重新打开后才能继续更新', 'PROJECT_CLOSED');
    const content = text(req.body.content, 2000);
    const files = req.files || [];
    if (!content && !files.length) fail(400, '请填写更新内容或上传图片', 'MISSING_CONTENT');
    const id = uid('projectupdate');
    const images = files.map((file, index) => ({ storedName: `${id}_${index}_${crypto.randomUUID()}${projectImageExtension(file)}`, mimeType: file.mimetype }));
    await Promise.all(files.map((file, index) => fsPromises.writeFile(path.join(store.directory, 'uploads', images[index].storedName), file.buffer)));
    await store.transaction(data => {
      data.projectUpdates ||= [];
      data.projectUpdates.push({ id, projectId: existing.id, authorId: req.user.id, content, images, createdAt: now() });
      const project = data.projects.find(item => item.id === existing.id);
      project.updatedAt = now();
      addAudit(data, req.user.id, 'PROJECT_UPDATE_ADDED', 'PROJECT', existing.id, '添加项目过程更新', null, { updateId: id, images: images.length });
    });
    send(res, projectSummary(store.data.projects.find(item => item.id === existing.id), req.user.id, viewOf(req)), 201);
  }));
  app.delete('/api/projects/:id/updates/:updateId', auth, asyncRoute(async (req, res) => {
    requireStudent(req.user);
    const existing = (viewOf(req).projects || []).find(item => item.id === req.params.id && item.ownerId === req.user.id);
    if (!existing) fail(404, '项目不存在或无权操作', 'NOT_FOUND');
    const update = (viewOf(req).projectUpdates || []).find(item => item.id === req.params.updateId && item.projectId === existing.id);
    if (!update) fail(404, '更新记录不存在', 'NOT_FOUND');
    const files = (update.images || []).map(image => path.join(store.directory, 'uploads', path.basename(image.storedName)));
    await store.transaction(data => {
      data.projectUpdates = (data.projectUpdates || []).filter(item => item.id !== update.id);
      addAudit(data, req.user.id, 'PROJECT_UPDATE_DELETED', 'PROJECT', existing.id, '删除项目过程更新', { updateId: update.id }, null);
    });
    await Promise.all(files.map(file => fsPromises.rm(file, { force: true })));
    send(res, projectSummary(store.data.projects.find(item => item.id === existing.id), req.user.id, viewOf(req)));
  }));
  app.get('/api/projects/:id/updates/:updateId/images/:index', auth, (req, res) => {
    const update = (viewOf(req).projectUpdates || []).find(item => item.id === req.params.updateId && item.projectId === req.params.id);
    const image = update?.images?.[Number(req.params.index)];
    if (!image) fail(404, '图片不存在', 'NOT_FOUND');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(path.join(store.directory, 'uploads', path.basename(image.storedName)));
  });
  app.post('/api/projects/:id/updates/:updateId/images', auth, projectUpload.single('image'), asyncRoute(async (req, res) => {
    requireStudent(req.user);
    const existing = (viewOf(req).projects || []).find(item => item.id === req.params.id && item.ownerId === req.user.id);
    if (!existing) fail(404, '项目不存在或无权操作', 'NOT_FOUND');
    if (existing.closed) fail(400, '项目已结项，重新打开后才能继续更新', 'PROJECT_CLOSED');
    const update = (viewOf(req).projectUpdates || []).find(item => item.id === req.params.updateId && item.projectId === existing.id);
    if (!update) fail(404, '更新记录不存在', 'NOT_FOUND');
    if (!req.file) fail(400, '请选择图片', 'MISSING_FILE');
    if ((update.images || []).length >= 6) fail(400, '每次更新最多 6 张图片', 'FILE_LIMIT');
    const storedName = `${update.id}_${(update.images || []).length}_${crypto.randomUUID()}${projectImageExtension(req.file)}`;
    await fsPromises.writeFile(path.join(store.directory, 'uploads', storedName), req.file.buffer);
    await store.transaction(data => {
      const target = data.projectUpdates.find(item => item.id === update.id);
      target.images ||= [];
      target.images.push({ storedName, mimeType: req.file.mimetype });
      data.projects.find(item => item.id === existing.id).updatedAt = now();
      addAudit(data, req.user.id, 'PROJECT_UPDATE_IMAGE_ADDED', 'PROJECT', existing.id, '为过程更新追加图片', { updateId: update.id }, null);
    });
    send(res, projectSummary(store.data.projects.find(item => item.id === existing.id), req.user.id, viewOf(req)), 201);
  }));
  app.post('/api/projects/:id/comments', auth, asyncRoute(async (req, res) => {
    requireStudent(req.user);
    const data = viewOf(req);
    const project = (data.projects || []).find(item => item.id === req.params.id);
    if (!project) fail(404, '项目不存在', 'NOT_FOUND');
    const replyToId = text(req.body.replyToCommentId, 60);
    const parent = replyToId ? (data.projectComments || []).find(item => item.id === replyToId && item.projectId === project.id) : null;
    if (replyToId && !parent) fail(400, '回复的评论不存在或已删除', 'INVALID_REPLY_TARGET');
    forbidTestPeerInteraction(req.user, parent ? parent.userId : project.ownerId);
    if (!parent && project.ownerId === req.user.id) fail(400, '不能评论自己的项目', 'INVALID_TARGET');
    if (parent && parent.userId === req.user.id) fail(400, '不能回复自己的评论', 'INVALID_TARGET');
    const content = text(req.body.content, 1000);
    if (!content) fail(400, '请填写评论内容', 'MISSING_CONTENT');
    const id = uid('projectcomment');
    await store.transaction(data => {
      data.projectComments ||= [];
      data.projectComments.push({ id, projectId: project.id, userId: req.user.id, content, replyToCommentId: parent?.id || null, replyToUserId: parent?.userId || null, createdAt: now() });
      addAudit(data, req.user.id, 'PROJECT_COMMENTED', 'PROJECT', project.id, parent ? '回复项目评论' : '评论伙伴项目');
      if (parent) addNotification(data, { userId: parent.userId, actorId: req.user.id, type: 'reply', content: `${req.user.displayName} 回复了你在项目「${project.name}」下的评论`, targetType: 'project', targetId: project.id, refId: parent.id });
      else addNotification(data, { userId: project.ownerId, actorId: req.user.id, type: 'comment', content: `${req.user.displayName} 评论了你的项目「${project.name}」`, targetType: 'project', targetId: project.id, refId: id });
    });
    if (parent) pushSubscribe(parent.userId, 'interaction', { title: '收到新回复', content: `${req.user.displayName} 回复了你的项目评论`, page: 'pages/projects/projects' }, req.user.id);
    else pushSubscribe(project.ownerId, 'interaction', { title: '收到新评论', content: `${req.user.displayName} 评论了你的项目`, page: 'pages/projects/projects' }, req.user.id);
    send(res, projectSummary(store.data.projects.find(item => item.id === project.id), req.user.id, viewOf(req)), 201);
  }));

  const activityImageExtension = file => file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
  const activityVideoExtension = file => file.mimetype === 'video/webm' ? '.webm' : file.mimetype === 'video/quicktime' ? '.mov' : file.mimetype === 'video/x-m4v' ? '.m4v' : '.mp4';
  const rememberActivityType = (data, type) => {
    if (!type || ACTIVITY_TYPES.includes(type)) return;
    data.activityTypes ||= [];
    if (!data.activityTypes.includes(type)) data.activityTypes.push(type);
  };
  const activityTypeList = data => {
    const custom = [];
    [...(data.activityTypes || []), ...(data.activities || []).map(activity => activity.type)].forEach(type => {
      if (!type || ACTIVITY_TYPES.includes(type) || type === OTHER_ACTIVITY_TYPE || custom.includes(type)) return;
      custom.push(type);
    });
    return [...ACTIVITY_TYPES, ...custom];
  };
  const fileVersion = fileName => crypto.createHash('sha1').update(String(fileName || '')).digest('hex').slice(0, 10);
  const activityLikeBreakdown = (likes, data = store.data) => {
    const counts = new Map();
    (likes || []).forEach(item => {
      const existing = counts.get(item.userId);
      if (existing) existing.count += 1;
      else counts.set(item.userId, { id: item.userId, count: 1 });
    });
    return [...counts.values()].map(entry => {
      const user = (data.users || []).find(item => item.id === entry.id);
      return { id: entry.id, displayName: user?.displayName || '同窗', count: entry.count };
    });
  };
  const activitySummary = (activity, viewer, data = store.data) => {
    const canViewMemories = !isTestAccount(viewer);
    const canViewStats = !isTestAccount(viewer);
    const likes = (data.activityLikes || []).filter(item => item.activityId === activity.id);
    const posts = canViewMemories
      ? (data.activityPosts || [])
        .filter(item => item.activityId === activity.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(post => ({
          id: post.id,
          content: post.content || '',
          createdAt: post.createdAt,
          user: publicUser((data.users || []).find(user => user.id === post.userId)),
          isMine: post.userId === viewer.id,
          canDelete: viewer.role === 'ADMIN' || post.userId === viewer.id,
          images: (post.images || []).map((image, index) => ({ index, url: `/api/activities/${activity.id}/posts/${post.id}/images/${index}?v=${fileVersion(image.storedName)}` })),
          videos: (post.videos || []).map((video, index) => ({
            index,
            url: `/api/activities/${activity.id}/posts/${post.id}/videos/${index}?v=${fileVersion(video.storedName)}`,
            mimeType: video.mimeType || 'video/mp4'
          }))
        }))
      : [];
    return {
      id: activity.id,
      title: activity.title,
      type: activity.type || DEFAULT_ACTIVITY_TYPE,
      description: activity.description,
      startsAt: activity.startsAt,
      locationName: activity.locationName,
      address: activity.address || '',
      latitude: activity.latitude ?? null,
      longitude: activity.longitude ?? null,
      posterUrl: activity.posterFileName ? `/api/activities/${activity.id}/poster?v=${fileVersion(activity.posterFileName)}` : null,
      images: (activity.attachments || []).map((image, index) => ({ index, url: `/api/activities/${activity.id}/images/${index}?v=${fileVersion(image.storedName)}` })),
      createdBy: activity.createdBy || null,
      canManage: canManageActivity(viewer, activity),
      canViewMemories,
      canViewStats,
      canLike: canViewStats,
      likeCount: canViewStats ? likes.length : 0,
      likedByMe: canViewStats ? likes.some(item => item.userId === viewer.id) : false,
      likers: canViewStats ? activityLikeBreakdown(likes, data) : [],
      createdAt: activity.createdAt,
      updatedAt: activity.updatedAt || null,
      postCount: posts.length,
      posts
    };
  };
  const uploadsDirectory = path.join(store.directory, 'uploads');
  const thumbnailsDirectory = path.join(store.directory, 'thumbnails');
  const prewarmStoredImages = (fileNames, widths = [LIST_THUMBNAIL_WIDTH, POSTER_THUMBNAIL_WIDTH]) => {
    for (const fileName of fileNames) {
      if (!fileName || !isThumbnailSource(fileName)) continue;
      for (const width of widths) {
        ensureThumbnail({ uploadsDirectory, thumbnailsDirectory, sourceName: fileName, width }).catch(() => {});
      }
    }
  };
  const sendStoredActivityFile = async (req, res, fileName, notFoundMessage = '文件不存在') => {
    if (!fileName) fail(404, notFoundMessage, 'NOT_FOUND');
    const safeName = path.basename(fileName);
    const filePath = path.join(uploadsDirectory, safeName);
    if (!fs.existsSync(filePath)) fail(404, notFoundMessage, 'NOT_FOUND');
    const width = isThumbnailSource(safeName) ? normalizeThumbnailWidth(req.query.w) : null;
    let servedPath = filePath;
    if (width) {
      try {
        servedPath = await ensureThumbnail({ uploadsDirectory, thumbnailsDirectory, sourceName: safeName, width });
      } catch (error) {
        console.warn(`[thumbnail] 生成失败，回退原图：${safeName}@${width}`, error?.message || error);
        servedPath = filePath;
      }
    }
    res.vary('Authorization');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.sendFile(servedPath);
  };
  const activityCollectionResponse = (viewer, data) => {
    const weekStart = weekStartOf(new Date());
    const startMs = new Date(`${weekStart}T00:00:00+08:00`).getTime();
    const nextStartMs = startMs + 7 * 86400000;
    const weekEndDate = new Date(`${weekStart}T00:00:00Z`);
    weekEndDate.setUTCDate(weekEndDate.getUTCDate() + 6);
    const weekEnd = weekEndDate.toISOString().slice(0, 10);
    const buckets = { thisWeek: [], upcoming: [], past: [] };
    (data.activities || [])
      .slice()
      .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
      .forEach(activity => {
        const time = new Date(activity.startsAt).getTime();
        const summary = activitySummary(activity, viewer, data);
        if (time < startMs) buckets.past.push(summary);
        else if (time < nextStartMs) buckets.thisWeek.push(summary);
        else buckets.upcoming.push(summary);
      });
    buckets.past.reverse();
    return { weekStart, weekEnd, canPublish: !isTestAccount(viewer), types: activityTypeList(data), ...buckets };
  };

  app.get('/api/activities', auth, (req, res) => {
    const data = viewOf(req);
    send(res, activityCollectionResponse(req.user, data));
  });
  app.post('/api/activities/:id/like', auth, asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(403, '测试账号仅可查看活动内容', 'TEST_READ_ONLY');
    const activity = (viewOf(req).activities || []).find(item => item.id === req.params.id);
    if (!activity) fail(404, '活动不存在', 'NOT_FOUND');
    await store.transaction(data => {
      data.activityLikes ||= [];
      data.activityLikes.push({ id: uid('activitylike'), activityId: activity.id, userId: req.user.id, createdAt: now() });
      addAudit(data, req.user.id, 'ACTIVITY_LIKE_ADDED', 'ACTIVITY', activity.id, `给活动「${activity.title}」点赞`);
    });
    const view = viewOf(req);
    const likes = (view.activityLikes || []).filter(item => item.activityId === activity.id);
    send(res, { id: activity.id, likeCount: likes.length, likedByMe: true, likers: activityLikeBreakdown(likes, view) });
  }));
  app.post('/api/activities', auth, rejectTestActivityWrite, activityUpload.fields([{ name: 'poster', maxCount: 1 }, { name: 'attachments', maxCount: ACTIVITY_IMAGE_BATCH }]), asyncRoute(async (req, res) => {
    const input = readActivityInput(req.body, null);
    const posterFile = req.files?.poster?.[0] || null;
    const attachmentFiles = req.files?.attachments || [];
    if (attachmentFiles.length > ACTIVITY_IMAGE_BATCH || attachmentFiles.length > MAX_ACTIVITY_IMAGES) fail(400, `活动附件最多 ${MAX_ACTIVITY_IMAGES} 张图片`, 'FILE_LIMIT');
    const id = uid('activity');
    const posterFileName = posterFile ? `${id}_poster_${crypto.randomUUID()}${activityImageExtension(posterFile)}` : null;
    const attachments = attachmentFiles.map((file, index) => ({
      storedName: `${id}_img_${index}_${crypto.randomUUID()}${activityImageExtension(file)}`,
      mimeType: file.mimetype
    }));
    if (posterFile) await fsPromises.writeFile(path.join(store.directory, 'uploads', posterFileName), posterFile.buffer);
    await Promise.all(attachmentFiles.map((file, index) => fsPromises.writeFile(path.join(store.directory, 'uploads', attachments[index].storedName), file.buffer)));
    let recipients = [];
    await store.transaction(data => {
      data.activities ||= [];
      data.activities.push({ id, ...input, posterFileName, attachments, createdBy: req.user.id, createdAt: now(), updatedAt: null });
      rememberActivityType(data, input.type);
      addAudit(data, req.user.id, 'ACTIVITY_PUBLISHED', 'ACTIVITY', id, `发布活动「${input.title}」`, null, { type: input.type, startsAt: input.startsAt, locationName: input.locationName, poster: Boolean(posterFileName), attachments: attachments.length });
      recipients = notifyActivityAudience(data, { id }, req.user, {
        type: 'activity',
        content: `${req.user.displayName} 发布了新活动「${input.title}」`
      });
    });
    prewarmStoredImages([posterFileName, ...attachments.map(item => item.storedName)]);
    pushActivityAudience(recipients, req.user.id, { title: '有新活动发布', content: `${req.user.displayName} 发布了活动「${input.title}」` });
    const data = viewOf(req);
    send(res, activitySummary(data.activities.find(item => item.id === id), req.user, data), 201);
  }));
  app.put('/api/activities/:id', auth, rejectTestActivityWrite, activityUpload.fields([{ name: 'poster', maxCount: 1 }, { name: 'attachments', maxCount: ACTIVITY_IMAGE_BATCH }]), asyncRoute(async (req, res) => {
    const existing = (viewOf(req).activities || []).find(item => item.id === req.params.id);
    if (!existing) fail(404, '活动不存在', 'NOT_FOUND');
    if (!canManageActivity(req.user, existing)) fail(403, '只能编辑自己发布的活动', 'FORBIDDEN');
    const input = readActivityInput(req.body, existing);
    const posterFile = req.files?.poster?.[0] || null;
    const attachmentFiles = req.files?.attachments || [];
    const existingAttachments = existing.attachments || [];
    if (attachmentFiles.length > ACTIVITY_IMAGE_BATCH) fail(400, `每次最多补充 ${ACTIVITY_IMAGE_BATCH} 张活动照片`, 'FILE_LIMIT');
    if (existingAttachments.length + attachmentFiles.length > MAX_ACTIVITY_IMAGES) fail(400, `活动附件最多 ${MAX_ACTIVITY_IMAGES} 张图片`, 'FILE_LIMIT');
    let posterFileName = existing.posterFileName || null;
    let previousPoster = null;
    if (posterFile) {
      previousPoster = posterFileName;
      posterFileName = `${existing.id}_poster_${crypto.randomUUID()}${activityImageExtension(posterFile)}`;
      await fsPromises.writeFile(path.join(store.directory, 'uploads', posterFileName), posterFile.buffer);
    } else if (['true', '1', 'yes'].includes(String(req.body.removePoster || '').toLowerCase())) {
      previousPoster = posterFileName;
      posterFileName = null;
    }
    const newAttachments = attachmentFiles.map((file, index) => ({
      storedName: `${existing.id}_img_${existingAttachments.length + index}_${crypto.randomUUID()}${activityImageExtension(file)}`,
      mimeType: file.mimetype
    }));
    await Promise.all(attachmentFiles.map((file, index) => fsPromises.writeFile(path.join(store.directory, 'uploads', newAttachments[index].storedName), file.buffer)));
    await store.transaction(data => {
      const activity = (data.activities || []).find(item => item.id === existing.id);
      if (!activity) fail(404, '活动不存在', 'NOT_FOUND');
      const before = { title: activity.title, type: activity.type || DEFAULT_ACTIVITY_TYPE, startsAt: activity.startsAt, locationName: activity.locationName, posterFileName: activity.posterFileName, attachmentCount: (activity.attachments || []).length };
      Object.assign(activity, input, { posterFileName });
      activity.attachments = [...(activity.attachments || []), ...newAttachments];
      activity.updatedBy = req.user.id;
      activity.updatedAt = now();
      rememberActivityType(data, input.type);
      addAudit(data, req.user.id, 'ACTIVITY_UPDATED', 'ACTIVITY', activity.id, `更新活动「${input.title}」`, before, { type: input.type, startsAt: input.startsAt, locationName: input.locationName, posterFileName, attachmentCount: activity.attachments.length });
    });
    if (previousPoster && previousPoster !== posterFileName) {
      await fsPromises.rm(path.join(uploadsDirectory, path.basename(previousPoster)), { force: true }).catch(() => {});
      await removeThumbnails(thumbnailsDirectory, previousPoster);
    }
    prewarmStoredImages([posterFile ? posterFileName : null, ...newAttachments.map(item => item.storedName)]);
    const data = viewOf(req);
    send(res, activitySummary(data.activities.find(item => item.id === existing.id), req.user, data));
  }));
  app.post('/api/activities/:id/images', auth, rejectTestActivityWrite, activityPhotoUpload.array('images', ACTIVITY_IMAGE_BATCH), asyncRoute(async (req, res) => {
    const files = req.files || [];
    if (!files.length) fail(400, '请选择活动照片', 'MISSING_FILE');
    const data = viewOf(req);
    const existing = (data.activities || []).find(item => item.id === req.params.id);
    if (!existing) fail(404, '活动不存在', 'NOT_FOUND');
    if (!canManageActivity(req.user, existing)) fail(403, '只能为自己发布的活动添加照片', 'FORBIDDEN');
    if (files.length > ACTIVITY_IMAGE_BATCH) fail(400, `每次最多补充 ${ACTIVITY_IMAGE_BATCH} 张活动照片`, 'FILE_LIMIT');
    const existingAttachments = existing.attachments || [];
    if (existingAttachments.length + files.length > MAX_ACTIVITY_IMAGES) fail(400, `活动附件最多 ${MAX_ACTIVITY_IMAGES} 张图片`, 'FILE_LIMIT');
    const newAttachments = files.map((file, index) => ({
      storedName: `${existing.id}_img_${existingAttachments.length + index}_${crypto.randomUUID()}${activityImageExtension(file)}`,
      mimeType: file.mimetype
    }));
    try {
      await Promise.all(files.map((file, index) => fsPromises.writeFile(path.join(store.directory, 'uploads', newAttachments[index].storedName), file.buffer)));
      await store.transaction(data => {
        const activity = (data.activities || []).find(item => item.id === existing.id);
        if (!activity) fail(404, '活动不存在', 'NOT_FOUND');
        activity.attachments ||= [];
        if (activity.attachments.length + newAttachments.length > MAX_ACTIVITY_IMAGES) fail(400, `活动附件最多 ${MAX_ACTIVITY_IMAGES} 张图片`, 'FILE_LIMIT');
        activity.attachments = [...activity.attachments, ...newAttachments];
        activity.updatedBy = req.user.id;
        activity.updatedAt = now();
        addAudit(data, req.user.id, 'ACTIVITY_IMAGE_APPENDED', 'ACTIVITY', activity.id, `为活动「${activity.title}」补充 ${newAttachments.length} 张照片`, null, { attached: newAttachments.length, total: activity.attachments.length });
      });
    } catch (error) {
      await Promise.all(newAttachments.map(item => fsPromises.rm(path.join(uploadsDirectory, path.basename(item.storedName)), { force: true }).catch(() => {})));
      throw error;
    }
    prewarmStoredImages(newAttachments.map(item => item.storedName));
    const fresh = viewOf(req);
    send(res, activitySummary((fresh.activities || []).find(item => item.id === existing.id), req.user, fresh), 201);
  }));
  app.delete('/api/activities/:id/images/:index', auth, rejectTestActivityWrite, asyncRoute(async (req, res) => {
    const existing = (viewOf(req).activities || []).find(item => item.id === req.params.id);
    if (!existing) fail(404, '活动不存在', 'NOT_FOUND');
    if (!canManageActivity(req.user, existing)) fail(403, '只能删除自己发布的活动照片', 'FORBIDDEN');
    const index = Number(req.params.index);
    const attachments = existing.attachments || [];
    if (!Number.isInteger(index) || index < 0 || index >= attachments.length) fail(404, '活动图片不存在', 'NOT_FOUND');
    const removed = attachments[index];
    await store.transaction(data => {
      const activity = (data.activities || []).find(item => item.id === existing.id);
      const list = activity?.attachments || [];
      if (!list[index]) fail(404, '活动图片不存在', 'NOT_FOUND');
      list.splice(index, 1);
      activity.attachments = list;
      activity.updatedBy = req.user.id;
      activity.updatedAt = now();
      addAudit(data, req.user.id, 'ACTIVITY_IMAGE_DELETED', 'ACTIVITY', activity.id, `删除活动「${activity.title}」的附件图片`, { index }, null);
    });
    await fsPromises.rm(path.join(uploadsDirectory, path.basename(removed.storedName)), { force: true }).catch(() => {});
    await removeThumbnails(thumbnailsDirectory, removed.storedName);
    const data = viewOf(req);
    send(res, activitySummary(data.activities.find(item => item.id === existing.id), req.user, data));
  }));
  app.delete('/api/activities/:id', auth, rejectTestActivityWrite, asyncRoute(async (req, res) => {
    const data = viewOf(req);
    const existing = (data.activities || []).find(item => item.id === req.params.id);
    if (!existing) fail(404, '活动不存在', 'NOT_FOUND');
    if (!canManageActivity(req.user, existing)) fail(403, '只能删除自己发布的活动', 'FORBIDDEN');
    const posts = (data.activityPosts || []).filter(item => item.activityId === existing.id);
    const files = [
      ...(existing.posterFileName ? [existing.posterFileName] : []),
      ...(existing.attachments || []).map(item => item.storedName),
      ...posts.flatMap(post => [
        ...(post.images || []).map(image => image.storedName),
        ...(post.videos || []).map(video => video.storedName)
      ])
    ];
    await store.transaction(data => {
      data.activities = (data.activities || []).filter(item => item.id !== existing.id);
      data.activityPosts = (data.activityPosts || []).filter(item => item.activityId !== existing.id);
      data.activityLikes = (data.activityLikes || []).filter(item => item.activityId !== existing.id);
      addAudit(data, req.user.id, 'ACTIVITY_DELETED', 'ACTIVITY', existing.id, `删除活动「${existing.title}」`, { title: existing.title, startsAt: existing.startsAt }, null);
    });
    await Promise.all(files.map(name => fsPromises.rm(path.join(uploadsDirectory, path.basename(name)), { force: true }).catch(() => {})));
    await Promise.all([existing.posterFileName, ...(existing.attachments || []).map(item => item.storedName), ...posts.flatMap(post => (post.images || []).map(image => image.storedName))].map(name => removeThumbnails(thumbnailsDirectory, name)));
    send(res, { id: existing.id, deleted: true });
  }));
  app.get('/api/activities/:id/poster', auth, asyncRoute(async (req, res) => {
    const activity = (viewOf(req).activities || []).find(item => item.id === req.params.id);
    if (!activity?.posterFileName) fail(404, '活动海报不存在', 'NOT_FOUND');
    await sendStoredActivityFile(req, res, activity.posterFileName, '活动海报不存在');
  }));
  app.get('/api/activities/:id/images/:index', auth, asyncRoute(async (req, res) => {
    const activity = (viewOf(req).activities || []).find(item => item.id === req.params.id);
    const index = Number(req.params.index);
    const image = Number.isInteger(index) ? activity?.attachments?.[index] : null;
    if (!image) fail(404, '活动图片不存在', 'NOT_FOUND');
    await sendStoredActivityFile(req, res, image.storedName, '活动图片不存在');
  }));
  app.post('/api/activities/:id/posts', auth, activityMemoryUpload.fields([{ name: 'images', maxCount: ACTIVITY_IMAGE_BATCH }, { name: 'videos', maxCount: 1 }]), asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(403, '测试账号仅可查看活动内容', 'TEST_READ_ONLY');
    const data = viewOf(req);
    const activity = (data.activities || []).find(item => item.id === req.params.id);
    if (!activity) fail(404, '活动不存在', 'NOT_FOUND');
    const imageFiles = req.files?.images || [];
    const videoFiles = req.files?.videos || [];
    if (imageFiles.length > ACTIVITY_IMAGE_BATCH) fail(400, `每次最多上传 ${ACTIVITY_IMAGE_BATCH} 张图片，更多图片可在发布后继续补充`, 'FILE_LIMIT');
    if (videoFiles.length > 1) fail(400, '每条回忆最多上传 1 个视频', 'FILE_LIMIT');
    if (imageFiles.some(file => file.size > 10 * 1024 * 1024)) fail(400, '单张回忆图片不能超过 10 MB', 'FILE_LIMIT');
    const content = text(req.body.content, 1000);
    if (!content && !imageFiles.length && !videoFiles.length) fail(400, '请填写回忆内容或至少选择图片、视频', 'MISSING_CONTENT');
    const id = uid('activitypost');
    const images = imageFiles.map((file, index) => ({ storedName: `${id}_${index}_${crypto.randomUUID()}${activityImageExtension(file)}`, mimeType: file.mimetype }));
    const videos = videoFiles.map((file, index) => ({ storedName: `${id}_video_${index}_${crypto.randomUUID()}${activityVideoExtension(file)}`, mimeType: file.mimetype }));
    await Promise.all([
      ...imageFiles.map((file, index) => fsPromises.writeFile(path.join(uploadsDirectory, images[index].storedName), file.buffer)),
      ...videoFiles.map((file, index) => fsPromises.writeFile(path.join(uploadsDirectory, videos[index].storedName), file.buffer))
    ]);
    let recipients = [];
    await store.transaction(data => {
      data.activityPosts ||= [];
      data.activityPosts.push({ id, activityId: activity.id, userId: req.user.id, content, images, videos, createdAt: now() });
      const mediaSummary = [images.length ? `${images.length} 张图片` : '', videos.length ? `${videos.length} 个视频` : ''].filter(Boolean).join('、');
      addAudit(data, req.user.id, 'ACTIVITY_PHOTO_POSTED', 'ACTIVITY', activity.id, `在活动「${activity.title}」补充回忆记录${mediaSummary ? `（${mediaSummary}）` : ''}`, null, { postId: id, images: images.length, videos: videos.length });
      recipients = notifyActivityAudience(data, activity, req.user, {
        type: 'comment',
        content: `${req.user.displayName} 在活动「${activity.title}」分享了新回忆`
      });
    });
    prewarmStoredImages(images.map(item => item.storedName));
    pushActivityAudience(recipients, req.user.id, { title: '活动有新回忆', content: `${req.user.displayName} 在活动「${activity.title}」分享回忆` });
    const fresh = viewOf(req);
    send(res, activitySummary((fresh.activities || []).find(item => item.id === activity.id), req.user, fresh), 201);
  }));
  app.post('/api/activities/:id/posts/:postId/images', auth, activityPhotoUpload.fields([{ name: 'image', maxCount: 1 }, { name: 'images', maxCount: ACTIVITY_IMAGE_BATCH }]), asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(403, '测试账号仅可查看活动内容', 'TEST_READ_ONLY');
    const data = viewOf(req);
    const activity = (data.activities || []).find(item => item.id === req.params.id);
    if (!activity) fail(404, '活动不存在', 'NOT_FOUND');
    const post = (data.activityPosts || []).find(item => item.id === req.params.postId && item.activityId === activity.id);
    if (!post) fail(404, '回忆记录不存在', 'NOT_FOUND');
    if (post.userId !== req.user.id && req.user.role !== 'ADMIN') fail(403, '只能补充自己的回忆记录', 'FORBIDDEN');
    const files = [...(req.files?.images || []), ...(req.files?.image || [])];
    if (!files.length) fail(400, '请选择活动图片', 'MISSING_FILE');
    if (files.length > ACTIVITY_IMAGE_BATCH) fail(400, `每次最多补充 ${ACTIVITY_IMAGE_BATCH} 张图片`, 'FILE_LIMIT');
    const existingImages = post.images || [];
    if (existingImages.length + files.length > MAX_POST_IMAGES) fail(400, `每条回忆最多 ${MAX_POST_IMAGES} 张图片`, 'FILE_LIMIT');
    const images = files.map((file, index) => ({
      storedName: `${post.id}_${existingImages.length + index}_${crypto.randomUUID()}${activityImageExtension(file)}`,
      mimeType: file.mimetype
    }));
    try {
      await Promise.all(files.map((file, index) => fsPromises.writeFile(path.join(uploadsDirectory, images[index].storedName), file.buffer)));
      await store.transaction(data => {
        const target = (data.activityPosts || []).find(item => item.id === post.id);
        if (!target) fail(404, '回忆记录不存在', 'NOT_FOUND');
        target.images ||= [];
        if (target.images.length + images.length > MAX_POST_IMAGES) fail(400, `每条回忆最多 ${MAX_POST_IMAGES} 张图片`, 'FILE_LIMIT');
        target.images.push(...images);
        addAudit(data, req.user.id, 'ACTIVITY_PHOTO_APPENDED', 'ACTIVITY', activity.id, `为活动「${activity.title}」的回忆记录补充 ${images.length} 张图片`, null, { postId: post.id, images: images.length, total: target.images.length });
      });
    } catch (error) {
      await Promise.all(images.map(item => fsPromises.rm(path.join(uploadsDirectory, path.basename(item.storedName)), { force: true }).catch(() => {})));
      throw error;
    }
    prewarmStoredImages(images.map(item => item.storedName));
    const fresh = viewOf(req);
    send(res, activitySummary((fresh.activities || []).find(item => item.id === activity.id), req.user, fresh), 201);
  }));
  app.post('/api/activities/:id/posts/:postId/videos', auth, activityVideoUpload.single('video'), asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(403, '测试账号仅可查看活动内容', 'TEST_READ_ONLY');
    const data = viewOf(req);
    const activity = (data.activities || []).find(item => item.id === req.params.id);
    if (!activity) fail(404, '活动不存在', 'NOT_FOUND');
    const post = (data.activityPosts || []).find(item => item.id === req.params.postId && item.activityId === activity.id);
    if (!post) fail(404, '回忆记录不存在', 'NOT_FOUND');
    if (post.userId !== req.user.id && req.user.role !== 'ADMIN') fail(403, '只能补充自己的回忆记录', 'FORBIDDEN');
    if (!req.file) fail(400, '请选择回忆视频', 'MISSING_FILE');
    if ((post.videos || []).length >= 1) fail(400, '每条回忆最多上传 1 个视频', 'FILE_LIMIT');
    const storedName = `${post.id}_video_${(post.videos || []).length}_${crypto.randomUUID()}${activityVideoExtension(req.file)}`;
    await fsPromises.writeFile(path.join(store.directory, 'uploads', storedName), req.file.buffer);
    await store.transaction(data => {
      const target = (data.activityPosts || []).find(item => item.id === post.id);
      if (!target) fail(404, '回忆记录不存在', 'NOT_FOUND');
      target.videos ||= [];
      if (target.videos.length >= 1) fail(400, '每条回忆最多上传 1 个视频', 'FILE_LIMIT');
      target.videos.push({ storedName, mimeType: req.file.mimetype });
      addAudit(data, req.user.id, 'ACTIVITY_VIDEO_APPENDED', 'ACTIVITY', activity.id, `为活动「${activity.title}」的回忆记录补充视频`, null, { postId: post.id });
    });
    const fresh = viewOf(req);
    send(res, activitySummary((fresh.activities || []).find(item => item.id === activity.id), req.user, fresh), 201);
  }));
  app.delete('/api/activities/:id/posts/:postId', auth, asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(403, '测试账号仅可查看活动内容', 'TEST_READ_ONLY');
    const data = viewOf(req);
    const activity = (data.activities || []).find(item => item.id === req.params.id);
    if (!activity) fail(404, '活动不存在', 'NOT_FOUND');
    const post = (data.activityPosts || []).find(item => item.id === req.params.postId && item.activityId === activity.id);
    if (!post) fail(404, '回忆记录不存在', 'NOT_FOUND');
    if (post.userId !== req.user.id && req.user.role !== 'ADMIN') fail(403, '只能删除自己补充的回忆记录', 'FORBIDDEN');
    const imageFiles = (post.images || []).map(image => image.storedName);
    const videoFiles = (post.videos || []).map(video => video.storedName);
    const files = [...imageFiles, ...videoFiles];
    await store.transaction(data => {
      data.activityPosts = (data.activityPosts || []).filter(item => item.id !== post.id);
      addAudit(data, req.user.id, 'ACTIVITY_PHOTO_DELETED', 'ACTIVITY', activity.id, `删除活动「${activity.title}」的一条回忆记录`, { postId: post.id, images: imageFiles.length, videos: videoFiles.length }, null);
    });
    await Promise.all(files.map(name => fsPromises.rm(path.join(uploadsDirectory, path.basename(name)), { force: true }).catch(() => {})));
    await Promise.all(imageFiles.map(name => removeThumbnails(thumbnailsDirectory, name)));
    const fresh = viewOf(req);
    send(res, activitySummary((fresh.activities || []).find(item => item.id === activity.id), req.user, fresh));
  }));
  app.get('/api/activities/:id/posts/:postId/images/:index', auth, asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(404, '活动照片不存在', 'NOT_FOUND');
    const data = viewOf(req);
    const post = (data.activityPosts || []).find(item => item.id === req.params.postId && item.activityId === req.params.id);
    const index = Number(req.params.index);
    const image = Number.isInteger(index) ? post?.images?.[index] : null;
    if (!image) fail(404, '活动照片不存在', 'NOT_FOUND');
    await sendStoredActivityFile(req, res, image.storedName, '活动照片不存在');
  }));
  app.get('/api/activities/:id/posts/:postId/videos/:index', auth, asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(404, '活动视频不存在', 'NOT_FOUND');
    const data = viewOf(req);
    const post = (data.activityPosts || []).find(item => item.id === req.params.postId && item.activityId === req.params.id);
    const index = Number(req.params.index);
    const video = Number.isInteger(index) ? post?.videos?.[index] : null;
    if (!video) fail(404, '活动视频不存在', 'NOT_FOUND');
    await sendStoredActivityFile(req, res, video.storedName, '活动视频不存在');
  }));

  const peerQuestionSummary = (question, viewerId, data = store.data) => {
    const viewer = (data.users || []).find(user => user.id === viewerId);
    const hideAnswers = isTestAccount(viewer);
    const feedbacksByAnswer = new Map();
    (data.peerAnswerFeedbacks || []).filter(item => item.questionId === question.id).forEach(item => {
      if (!feedbacksByAnswer.has(item.answerId)) feedbacksByAnswer.set(item.answerId, []);
      feedbacksByAnswer.get(item.answerId).push(item);
    });
    const answers = hideAnswers ? [] : (data.peerAnswers || [])
      .filter(item => item.questionId === question.id)
      .sort((a, b) => (b.id === question.acceptedAnswerId ? 1 : 0) - (a.id === question.acceptedAnswerId ? 1 : 0) || a.createdAt.localeCompare(b.createdAt))
      .map(item => {
        const feedbacks = feedbacksByAnswer.get(item.id) || [];
        const mine = feedbacks.find(feedback => feedback.userId === viewerId);
        return {
          id: item.id,
          questionId: item.questionId,
          content: item.content,
          createdAt: item.createdAt,
          accepted: item.id === question.acceptedAnswerId,
          mine: item.userId === viewerId,
          usefulCount: feedbacks.filter(feedback => feedback.useful).length,
          uselessCount: feedbacks.filter(feedback => !feedback.useful).length,
          myFeedback: mine ? Boolean(mine.useful) : null,
          user: publicUser(data.users.find(user => user.id === item.userId))
        };
      });
    const acceptedAnswer = answers.find(item => item.accepted) || null;
    const lastActivityAt = answers.reduce((latest, item) => item.createdAt > latest ? item.createdAt : latest, question.createdAt);
    return {
      id: question.id,
      title: question.title,
      description: question.description || '',
      author: publicUser(data.users.find(user => user.id === question.authorId)),
      createdAt: question.createdAt,
      updatedAt: question.updatedAt || question.createdAt,
      status: !hideAnswers && question.acceptedAnswerId ? 'SOLVED' : 'OPEN',
      solved: !hideAnswers && Boolean(question.acceptedAnswerId),
      acceptedAnswerId: hideAnswers ? null : (question.acceptedAnswerId || null),
      acceptedAnswer,
      answers,
      answerCount: answers.length,
      lastActivityAt,
      isMine: question.authorId === viewerId
    };
  };
  const sortedPeerQuestions = (req, data = viewOf(req)) => (data.peerQuestions || [])
    .map(question => peerQuestionSummary(question, req.user.id, data))
    .sort((a, b) => Number(a.solved) - Number(b.solved) || b.lastActivityAt.localeCompare(a.lastActivityAt) || b.createdAt.localeCompare(a.createdAt));
  app.get('/api/peer-questions', auth, (req, res) => {
    send(res, sortedPeerQuestions(req));
  });
  app.post('/api/peer-questions', auth, asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(403, '测试账号仅可查看问题，不能提出问题', 'TEST_READ_ONLY');
    const title = text(req.body.title, 60);
    const description = text(req.body.description, 1000);
    if (!title) fail(400, '请填写问题标题', 'MISSING_TITLE');
    if (!description) fail(400, '请描述具体遇到的问题', 'MISSING_DESCRIPTION');
    const id = uid('peerquestion');
    let recipients = [];
    await store.transaction(data => {
      data.peerQuestions ||= [];
      data.peerQuestions.push({ id, title, description, authorId: req.user.id, acceptedAnswerId: null, createdAt: now(), updatedAt: now() });
      recipients = peerAudience(data, req.user.id);
      recipients.forEach(userId => addNotification(data, {
        userId,
        actorId: req.user.id,
        type: 'peerQuestion',
        content: `${req.user.displayName} 提出了新问题「${title}」，一起帮 Ta 出出主意`,
        targetType: 'peerQuestion',
        targetId: id
      }));
      addAudit(data, req.user.id, 'PEER_QUESTION_PUBLISHED', 'PEER_QUESTION', id, '提出问题，等待伙伴解答', null, { title });
    });
    recipients.forEach(userId => pushSubscribe(userId, 'interaction', { title: '同窗问题有新问题', content: `${req.user.displayName} 提出了「${title}」`, page: 'pages/questions/questions' }, req.user.id));
    send(res, peerQuestionSummary(store.data.peerQuestions.find(item => item.id === id), req.user.id, store.data), 201);
  }));
  app.post('/api/peer-questions/:id/answers', auth, asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(403, '测试账号仅可查看问题，不能回答', 'TEST_READ_ONLY');
    const data = viewOf(req);
    const question = (data.peerQuestions || []).find(item => item.id === req.params.id);
    if (!question) fail(404, '问题不存在', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, question.authorId);
    if (question.authorId === req.user.id) fail(400, '不能回答自己提出的问题，把机会留给同伴吧', 'INVALID_TARGET');
    const content = text(req.body.content, 1000);
    if (!content) fail(400, '请填写解答内容', 'MISSING_CONTENT');
    const id = uid('peeranswer');
    let recipients = [];
    await store.transaction(data => {
      data.peerAnswers ||= [];
      data.peerAnswers.push({ id, questionId: question.id, userId: req.user.id, content, createdAt: now() });
      const target = data.peerQuestions.find(item => item.id === question.id);
      if (target) target.updatedAt = now();
      addNotification(data, {
        userId: question.authorId,
        actorId: req.user.id,
        type: 'peerQuestionAnswer',
        content: `${req.user.displayName} 解答了你的问题「${question.title}」`,
        targetType: 'peerQuestion',
        targetId: question.id,
        refId: id
      });
      recipients = [question.authorId];
      peerAudience(data, req.user.id, [question.authorId]).forEach(userId => {
        recipients.push(userId);
        addNotification(data, {
          userId,
          actorId: req.user.id,
          type: 'peerQuestionAnswer',
          content: `${req.user.displayName} 解答了问题「${question.title}」，或许也能帮到你`,
          targetType: 'peerQuestion',
          targetId: question.id,
          refId: id
        });
      });
      addAudit(data, req.user.id, 'PEER_QUESTION_ANSWERED', 'PEER_QUESTION', question.id, '回答同伴提出的问题', null, { answerId: id });
    });
    recipients.forEach(userId => pushSubscribe(userId, 'interaction', { title: '同窗问题有新解答', content: `${req.user.displayName} 解答了问题「${question.title}」`, page: 'pages/questions/questions' }, req.user.id));
    const fresh = viewOf(req);
    send(res, peerQuestionSummary((fresh.peerQuestions || []).find(item => item.id === question.id), req.user.id, fresh), 201);
  }));
  app.post('/api/peer-questions/:id/answers/:answerId/feedback', auth, asyncRoute(async (req, res) => {
    const data = viewOf(req);
    const question = (data.peerQuestions || []).find(item => item.id === req.params.id);
    if (!question) fail(404, '问题不存在', 'NOT_FOUND');
    const answer = (data.peerAnswers || []).find(item => item.id === req.params.answerId && item.questionId === question.id);
    if (!answer) fail(404, '解答不存在', 'NOT_FOUND');
    forbidTestPeerInteraction(req.user, answer.userId);
    if (answer.userId === req.user.id) fail(400, '不能给自己的解答反馈', 'INVALID_TARGET');
    if (typeof req.body.useful !== 'boolean') fail(400, '请选择有用或无用', 'INVALID_FEEDBACK');
    const useful = req.body.useful;
    await store.transaction(data => {
      data.peerAnswerFeedbacks ||= [];
      const existing = data.peerAnswerFeedbacks.find(item => item.answerId === answer.id && item.userId === req.user.id);
      let action;
      let next = useful;
      if (existing && existing.useful === useful) {
        data.peerAnswerFeedbacks = data.peerAnswerFeedbacks.filter(item => item.id !== existing.id);
        action = '取消对解答的反馈';
        next = null;
      } else if (existing) {
        existing.useful = useful;
        existing.updatedAt = now();
        action = useful ? '将解答反馈改为有用' : '将解答反馈改为无用';
      } else {
        data.peerAnswerFeedbacks.push({ id: uid('peerfeedback'), questionId: question.id, answerId: answer.id, userId: req.user.id, useful, createdAt: now(), updatedAt: now() });
        action = useful ? '反馈解答有用' : '反馈解答无用';
      }
      addAudit(data, req.user.id, 'PEER_ANSWER_FEEDBACK', 'PEER_QUESTION', question.id, action, null, { answerId: answer.id, useful: next });
    });
    const fresh = viewOf(req);
    send(res, peerQuestionSummary((fresh.peerQuestions || []).find(item => item.id === question.id), req.user.id, fresh));
  }));
  app.post('/api/peer-questions/:id/answers/:answerId/accept', auth, asyncRoute(async (req, res) => {
    const data = viewOf(req);
    const question = (data.peerQuestions || []).find(item => item.id === req.params.id);
    if (!question) fail(404, '问题不存在', 'NOT_FOUND');
    if (question.authorId !== req.user.id && req.user.role !== 'ADMIN') fail(403, '只有提问者可以采纳解答', 'FORBIDDEN');
    const answer = (data.peerAnswers || []).find(item => item.id === req.params.answerId && item.questionId === question.id);
    if (!answer) fail(404, '解答不存在', 'NOT_FOUND');
    await store.transaction(data => {
      const target = data.peerQuestions.find(item => item.id === question.id);
      const next = target.acceptedAnswerId === answer.id ? null : answer.id;
      target.acceptedAnswerId = next;
      target.updatedAt = now();
      addAudit(data, req.user.id, next ? 'PEER_QUESTION_ACCEPTED' : 'PEER_QUESTION_ACCEPT_REVOKED', 'PEER_QUESTION', question.id, next ? '采纳同伴的解答' : '取消采纳解答', { acceptedAnswerId: question.acceptedAnswerId || null }, { acceptedAnswerId: next });
    });
    const fresh = viewOf(req);
    send(res, peerQuestionSummary((fresh.peerQuestions || []).find(item => item.id === question.id), req.user.id, fresh));
  }));
  app.delete('/api/peer-questions/:id/answers/:answerId', auth, asyncRoute(async (req, res) => {
    const data = viewOf(req);
    const question = (data.peerQuestions || []).find(item => item.id === req.params.id);
    if (!question) fail(404, '问题不存在', 'NOT_FOUND');
    const answer = (data.peerAnswers || []).find(item => item.id === req.params.answerId && item.questionId === question.id);
    if (!answer) fail(404, '解答不存在', 'NOT_FOUND');
    if (answer.userId !== req.user.id && req.user.role !== 'ADMIN') fail(403, '只能删除自己的解答', 'FORBIDDEN');
    await store.transaction(data => {
      data.peerAnswers = (data.peerAnswers || []).filter(item => item.id !== answer.id);
      data.peerAnswerFeedbacks = (data.peerAnswerFeedbacks || []).filter(item => item.answerId !== answer.id);
      const target = data.peerQuestions.find(item => item.id === question.id);
      if (target) {
        if (target.acceptedAnswerId === answer.id) target.acceptedAnswerId = null;
        target.updatedAt = now();
      }
      addAudit(data, req.user.id, 'PEER_QUESTION_ANSWER_DELETED', 'PEER_QUESTION', question.id, '删除问题解答', { answerId: answer.id }, null);
    });
    const fresh = viewOf(req);
    send(res, peerQuestionSummary((fresh.peerQuestions || []).find(item => item.id === question.id), req.user.id, fresh));
  }));
  app.delete('/api/peer-questions/:id', auth, asyncRoute(async (req, res) => {
    if (isTestAccount(req.user)) fail(403, '测试账号仅可查看问题，不能删除', 'TEST_READ_ONLY');
    const data = viewOf(req);
    const question = (data.peerQuestions || []).find(item => item.id === req.params.id);
    if (!question) fail(404, '问题不存在', 'NOT_FOUND');
    if (question.authorId !== req.user.id && req.user.role !== 'ADMIN') fail(403, '只能删除自己提出的问题', 'FORBIDDEN');
    const answerIds = new Set((data.peerAnswers || []).filter(item => item.questionId === question.id).map(item => item.id));
    const answerCount = answerIds.size;
    await store.transaction(data => {
      data.peerQuestions = (data.peerQuestions || []).filter(item => item.id !== question.id);
      data.peerAnswers = (data.peerAnswers || []).filter(item => item.questionId !== question.id);
      data.peerAnswerFeedbacks = (data.peerAnswerFeedbacks || []).filter(item => item.questionId !== question.id && !answerIds.has(item.answerId));
      addAudit(data, req.user.id, 'PEER_QUESTION_DELETED', 'PEER_QUESTION', question.id, '删除问题', { title: question.title, answers: answerCount }, null);
    });
    send(res, { id: question.id, deleted: true });
  }));

  app.post('/api/speech/recognize', auth, (req, res, next) => {
    if (isTestAccount(req.user)) return next(new HttpError(403, '测试账号仅可查看问题，不能使用语音输入', 'TEST_READ_ONLY'));
    return next();
  }, speechUpload.single('file'), asyncRoute(async (req, res) => {
    const file = req.file;
    if (!file || !file.buffer || !file.buffer.length) fail(400, '请先录音后再提交', 'AUDIO_REQUIRED');
    if (file.size > 1024 * 1024) fail(400, '录音时间过长，请缩短后重试', 'AUDIO_TOO_LARGE');
    const recognized = await recognizeSpeech(file.buffer);
    if (!recognized) fail(422, '没有听清，请再说一次', 'SPEECH_EMPTY');
    send(res, { text: recognized });
  }));

  app.get('/api/audit-logs', auth, adminOnly, (req, res) => {
    const data = viewOf(req);
    const logs = [...data.auditLogs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 300).map(log => ({ ...log, actor: publicUser(data.users.find(user => user.id === log.actorId)) }));
    send(res, logs);
  });

  const dist = path.resolve(here, '../frontend/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, {
      maxAge: '1h',
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
    }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      return res.sendFile(path.join(dist, 'index.html'));
    });
  } else {
    app.get('/', (req, res) => res.json({ name: '同窗进阶 API', health: '/api/health', frontend: '请先运行 npm run build 或启动 Vite 开发服务' }));
  }

  app.use((req, res, next) => next(new HttpError(404, '请求的接口不存在', 'NOT_FOUND')));
  app.use((error, req, res, next) => {
    const status = error.status || (error instanceof multer.MulterError ? 400 : 500);
    const message = error instanceof multer.MulterError
      ? (error.code === 'LIMIT_FILE_SIZE'
        ? (error.field === 'videos' || error.field === 'video' ? '单个视频不能超过 50 MB' : '单个文件不能超过 10 MB')
        : error.field === 'videos' ? '每条回忆最多上传 1 个视频' : '上传文件不符合限制')
      : status === 500 ? '系统暂时无法处理，请稍后重试' : error.message;
    if (status === 500) console.error(`[${req.requestId}]`, error);
    res.status(status).json({ error: { code: error.code || 'INTERNAL_ERROR', message, details: error.details || null, requestId: req.requestId } });
  });
  return app;
}
