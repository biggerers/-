const { absoluteUrl } = require('../../utils/request.js');
const { avatarUrlOf } = require('../../utils/format.js');

Component({
  properties: {
    user: { type: Object, value: null },
    size: { type: String, value: 'sm' }
  },
  data: { src: '', text: '' },
  observers: {
    'user': function (user) {
      const raw = avatarUrlOf(user);
      this.setData({ src: raw ? absoluteUrl(raw) : '', text: (user && user.displayName ? user.displayName.slice(-2) : '同窗') });
    }
  },
  methods: {
    onError() { this.setData({ src: '' }); }
  }
});
