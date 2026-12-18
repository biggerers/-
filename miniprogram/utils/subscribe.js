const config = require('./config.js');
const { request } = require('./request.js');

const templates = () => config.subscribeTemplates || {};
const hasTemplates = () => Object.keys(templates()).some(kind => Boolean(templates()[kind]));

function requestSubscribe(kinds) {
  const ids = kinds.map(kind => templates()[kind]).filter(Boolean);
  if (!ids.length) return Promise.resolve({ supported: false, accepted: [] });
  return new Promise(resolve => {
    wx.requestSubscribeMessage({
      tmplIds: ids,
      success: async res => {
        const accepted = kinds.filter(kind => templates()[kind] && res[templates()[kind]] === 'accept');
        if (accepted.length) {
          try { await request('/api/subscriptions', { method: 'POST', data: { kinds: accepted } }); } catch (error) {}
        }
        resolve({ supported: true, accepted });
      },
      fail: () => resolve({ supported: true, accepted: [] })
    });
  });
}

module.exports = { hasTemplates, requestSubscribe };
