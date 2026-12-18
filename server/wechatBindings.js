export const MAX_WECHAT_BINDINGS = 3;

export function wechatBindingsOf(user) {
  if (!user) return [];
  const list = Array.isArray(user.wechatBindings) ? user.wechatBindings.filter(item => item && item.openid) : [];
  if (list.length) return list;
  if (user.wechatOpenId) {
    return [{ id: 'legacy', openid: user.wechatOpenId, unionid: user.wechatUnionId || null, boundAt: user.wechatBoundAt || null }];
  }
  return [];
}
