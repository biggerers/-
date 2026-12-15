// 小程序接口地址与微信登录配置。
// 预览/本地开发默认指向本机后端；正式发布前改为已在小程序后台配置的 HTTPS 合法域名，
// 并在服务端配置 WECHAT_MINI_APPID / WECHAT_MINI_SECRET 后将 wechatMock 改为 false。
module.exports = {
  baseUrl: 'http://localhost:3000',
  wechatMock: true
};
