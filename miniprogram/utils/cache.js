const PREFIX = 'tc_cache_';

const get = key => {
  try {
    const raw = wx.getStorageSync(PREFIX + key);
    if (!raw) return null;
    const entry = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return entry && typeof entry === 'object' && 'data' in entry ? entry : null;
  } catch (error) { return null; }
};
const set = (key, data) => {
  try { wx.setStorageSync(PREFIX + key, { data, savedAt: Date.now() }); } catch (error) { /* 存储空间不足时忽略 */ }
};
const remove = key => { try { wx.removeStorageSync(PREFIX + key); } catch (error) {} };
const clear = () => {
  try {
    const info = wx.getStorageInfoSync();
    (info.keys || []).forEach(key => { if (String(key).indexOf(PREFIX) === 0) wx.removeStorageSync(key); });
  } catch (error) {}
};
const peek = key => {
  const entry = get(key);
  return entry ? { data: entry.data, savedAt: entry.savedAt } : null;
};

module.exports = { get, set, remove, clear, peek };
