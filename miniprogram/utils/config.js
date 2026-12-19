// 小程序接口地址与微信登录配置。
// 线上环境当前临时通过 80 端口 HTTP 访问后端并使用真实微信登录。
// 微信小程序正式发布要求 HTTPS 合法域名；恢复 HTTPS 后需同步更新此处与微信后台合法域名。
// 订阅消息模板 ID 由管理员在微信公众平台申请后填写；留空时自动隐藏订阅入口，站内消息中心仍可用。
module.exports = {
  baseUrl: 'http://quna.online',
  wechatMock: false,
  subscribeTemplates: {
    interaction: '',
    score: '',
    task: ''
  }
};
