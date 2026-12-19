// 小程序接口地址与微信登录配置。
// 线上环境通过 HTTPS 域名访问后端并使用真实微信登录。
// 订阅消息模板 ID 由管理员在微信公众平台申请后填写；留空时自动隐藏订阅入口，站内消息中心仍可用。
module.exports = {
  baseUrl: 'https://quna.online:3000',
  wechatMock: false,
  subscribeTemplates: {
    interaction: '',
    score: '',
    task: ''
  }
};
