const haptic = (type = 'light') => { try { wx.vibrateShort({ type }); } catch (error) {} };
const toast = (title, icon = 'none') => wx.showToast({ title, icon, duration: 1800 });
const prompt = ({ title, placeholderText = '', confirmText = '发送', maxlength = 200 }) => new Promise(resolve => {
  wx.showModal({
    title,
    editable: true,
    placeholderText,
    confirmText,
    success: res => resolve(res.confirm ? String(res.content || '').trim().slice(0, maxlength) : null),
    fail: () => resolve(null)
  });
});
module.exports = { haptic, toast, prompt };
