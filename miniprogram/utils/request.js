const config = require('./config.js');
const TOKEN_KEY = 'tc_token';

const getToken = () => wx.getStorageSync(TOKEN_KEY) || '';
const pendingGet = new Map();
const downloadCache = new Map();
const downloadPending = new Map();
const setToken = token => {
  const next = token || '';
  if (getToken() !== next) {
    downloadCache.clear();
    downloadPending.clear();
    pendingGet.clear();
  }
  return next ? wx.setStorageSync(TOKEN_KEY, next) : wx.removeStorageSync(TOKEN_KEY);
};
let redirecting = false;

function handleUnauthorized(path) {
  if (redirecting) return;
  redirecting = true;
  setToken('');
  pendingGet.clear();
  const app = getApp();
  if (app && typeof app.resetSessionState === 'function') app.resetSessionState();
  else if (app && app.globalData) { app.globalData.user = null; app.globalData.dashboard = null; }
  wx.reLaunch({
    url: '/pages/login/login',
    complete: () => { setTimeout(() => { redirecting = false; }, 600); }
  });
}

function normalizeError(statusCode, payload) {
  const error = new Error((payload && payload.error && payload.error.message) || '网络请求失败，请稍后重试');
  error.code = payload && payload.error && payload.error.code;
  error.status = statusCode;
  return error;
}

function requestOnce(path, options, attempt) {
  const method = options.method || 'GET';
  const header = { ...(options.header || {}) };
  const token = getToken();
  if (token) header.Authorization = `Bearer ${token}`;
  if (method !== 'GET' && !header['Content-Type']) header['Content-Type'] = 'application/json';
  return new Promise((resolve, reject) => {
    wx.request({
      url: config.baseUrl + path,
      method,
      data: options.data,
      header,
      timeout: options.timeout || 20000,
      success(res) {
        const payload = res.data || {};
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(payload.data);
          return;
        }
        if (res.statusCode === 401 && !options.skipAuthRedirect) handleUnauthorized(path);
        reject(normalizeError(res.statusCode, payload));
      },
      fail() {
        if (method === 'GET' && attempt < 1) {
          setTimeout(() => { requestOnce(path, options, attempt + 1).then(resolve, reject); }, 320);
          return;
        }
        const error = new Error('网络请求失败，请检查网络连接');
        error.code = 'NETWORK_ERROR';
        reject(error);
      }
    });
  });
}

function request(path, options = {}) {
  const method = options.method || 'GET';
  if (method !== 'GET') return requestOnce(path, options, 0);
  const key = `${path}::${JSON.stringify(options.data || null)}`;
  if (pendingGet.has(key)) return pendingGet.get(key);
  const promise = requestOnce(path, options, 0).finally(() => { pendingGet.delete(key); });
  pendingGet.set(key, promise);
  return promise;
}

function uploadFile(path, options = {}) {
  const token = getToken();
  const header = { ...(options.header || {}) };
  if (token) header.Authorization = `Bearer ${token}`;
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: config.baseUrl + path,
      filePath: options.filePath,
      name: options.name || 'file',
      formData: options.formData || {},
      header,
      timeout: options.timeout || 60000,
      success(res) {
        let payload = {};
        try { payload = typeof res.data === 'string' ? JSON.parse(res.data) : (res.data || {}); } catch (error) { payload = {}; }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(payload.data);
          return;
        }
        if (res.statusCode === 401) handleUnauthorized(path);
        reject(normalizeError(res.statusCode, payload));
      },
      fail() {
        reject(new Error('文件上传失败，请稍后重试'));
      }
    });
  });
}

function absoluteUrl(url) {
  if (!url) return '';
  if (url.indexOf('http://') === 0 || url.indexOf('https://') === 0 || url.indexOf('wxfile://') === 0) return url;
  return config.baseUrl + url;
}

function downloadFile(path, timeout = 30000) {
  const token = getToken();
  const key = `${token}::${path}`;
  if (downloadCache.has(key)) return Promise.resolve(downloadCache.get(key));
  if (downloadPending.has(key)) return downloadPending.get(key);
  const promise = new Promise((resolve, reject) => {
    wx.downloadFile({
      url: (path.indexOf('http://') === 0 || path.indexOf('https://') === 0) ? path : config.baseUrl + path,
      header: token ? { Authorization: `Bearer ${token}` } : {},
      timeout,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          downloadCache.set(key, res.tempFilePath);
          resolve(res.tempFilePath);
        } else reject(new Error('图片加载失败'));
      },
      fail() { reject(new Error('图片加载失败')); }
    });
  }).finally(() => { downloadPending.delete(key); });
  downloadPending.set(key, promise);
  return promise;
}

async function downloadFiles(paths, concurrency = 4) {
  const list = Array.from(paths || []);
  const results = new Array(list.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const index = cursor;
      cursor += 1;
      try { results[index] = await downloadFile(list[index]); } catch (error) { results[index] = ''; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return results;
}

function clearDownloadCache() { downloadCache.clear(); }

function chooseWechatCode() {
  if (config.wechatMock) {
    let id = wx.getStorageSync('tc_dev_wechat_id');
    if (!id) {
      id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      wx.setStorageSync('tc_dev_wechat_id', id);
    }
    return Promise.resolve(`dev:${id}`);
  }
  return new Promise((resolve, reject) => {
    wx.login({
      success(res) { if (res.code) resolve(res.code); else reject(new Error('获取微信登录凭证失败')); },
      fail() { reject(new Error('微信登录失败，请稍后重试')); }
    });
  });
}

module.exports = { request, uploadFile, downloadFile, downloadFiles, clearDownloadCache, absoluteUrl, getToken, setToken, chooseWechatCode, config };
