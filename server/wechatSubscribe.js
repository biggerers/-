// 微信订阅消息发送封装。未配置模板 ID 或用户未授权时安全跳过，不影响主流程。
import { wechatBindingsOf } from './wechatBindings.js';

let tokenCache = { value: '', expiresAt: 0 };

const appId = () => process.env.WECHAT_MINI_APPID || process.env.WECHAT_APPID || '';
const appSecret = () => process.env.WECHAT_MINI_SECRET || process.env.WECHAT_SECRET || '';

export function templateIdOf(kind) {
  const map = {
    interaction: process.env.WECHAT_SUBSCRIBE_TEMPLATE_INTERACTION,
    score: process.env.WECHAT_SUBSCRIBE_TEMPLATE_SCORE,
    task: process.env.WECHAT_SUBSCRIBE_TEMPLATE_TASK
  };
  return map[kind] || process.env.WECHAT_SUBSCRIBE_TEMPLATE_ID || '';
}

async function accessToken() {
  if (tokenCache.value && tokenCache.expiresAt > Date.now()) return tokenCache.value;
  if (!appId() || !appSecret()) return '';
  const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
  url.searchParams.set('grant_type', 'client_credential');
  url.searchParams.set('appid', appId());
  url.searchParams.set('secret', appSecret());
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const payload = await response.json().catch(() => ({}));
  if (!payload.access_token) return '';
  tokenCache = { value: payload.access_token, expiresAt: Date.now() + Math.max(60, Number(payload.expires_in || 7200) - 300) * 1000 };
  return tokenCache.value;
}

const clip = (value, max) => {
  const text = String(value || '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export async function sendSubscribeMessage(store, user, kind, payload = {}) {
  try {
    const templateId = templateIdOf(kind);
    const openids = wechatBindingsOf(user).map(binding => binding.openid).filter(Boolean);
    if (!templateId || !openids.length) return false;
    const quota = Number(user.subscribeQuota?.[kind] || 0);
    if (quota <= 0) return false;
    const token = await accessToken();
    if (!token) return false;
    const time = new Date(Date.now() + 8 * 3600000).toISOString().replace('T', ' ').slice(0, 16);
    let sent = false;
    for (const openid of [...openids].reverse()) {
      try {
        const response = await fetch(`https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            touser: openid,
            template_id: templateId,
            page: payload.page || 'pages/dashboard/dashboard',
            miniprogram_state: process.env.WECHAT_SUBSCRIBE_STATE || 'formal',
            lang: 'zh_CN',
            data: {
              thing1: { value: clip(payload.title || '同窗进阶', 20) },
              thing2: { value: clip(payload.content || '你有新的成长提醒', 20) },
              time3: { value: time }
            }
          })
        });
        const result = await response.json().catch(() => ({}));
        if (!result.errcode) { sent = true; break; }
      } catch {
        // 当前微信发送失败时继续尝试其他已绑定微信
      }
    }
    if (!sent) return false;
    await store.transaction(data => {
      const target = data.users.find(item => item.id === user.id);
      if (!target) return;
      target.subscribeQuota ||= {};
      target.subscribeQuota[kind] = Math.max(0, Number(target.subscribeQuota[kind] || 0) - 1);
    }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}
