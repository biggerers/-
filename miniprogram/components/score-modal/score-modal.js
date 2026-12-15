const { request } = require('../../utils/request.js');
const { score, today } = require('../../utils/format.js');

Component({
  properties: {
    show: { type: Boolean, value: false },
    subject: { type: Object, value: null }
  },
  data: {
    occurredAt: '',
    note: '',
    subScores: {},
    total: 0,
    currentTotal: 0,
    baselineTotal: 0,
    saving: false,
    error: ''
  },
  observers: {
    'show, subject': function (show, subject) {
      if (!show || !subject) return;
      const subItems = subject.subItems || [];
      const subScores = {};
      subItems.forEach(item => { subScores[item.id] = item.current == null ? '' : String(item.current); });
      this.setData({
        occurredAt: today(),
        note: '',
        subScores,
        total: subItems.reduce((sum, item) => sum + (Number(item.current) || 0), 0),
        currentTotal: subItems.reduce((sum, item) => sum + (Number(item.current) || 0), 0),
        baselineTotal: subItems.reduce((sum, item) => sum + (Number(item.baseline) || 0), 0),
        error: '',
        saving: false
      });
    }
  },
  methods: {
    close() { if (!this.data.saving) this.triggerEvent('close'); },
    noop() {},
    onDateChange(event) { this.setData({ occurredAt: event.detail.value }); },
    onNoteInput(event) { this.setData({ note: event.detail.value }); },
    onScoreInput(event) {
      const id = event.currentTarget.dataset.id;
      const value = event.detail.value;
      const subScores = { ...this.data.subScores, [id]: value };
      const total = Object.values(subScores).reduce((sum, item) => sum + (Number(item) || 0), 0);
      this.setData({ subScores, total });
    },
    async submit() {
      const { subject, occurredAt, note, subScores, total, saving } = this.data;
      if (!subject || saving) return;
      const subItems = subject.subItems || [];
      const missing = subItems.some(item => subScores[item.id] === '' || subScores[item.id] == null);
      if (missing) { this.setData({ error: '请填写全部分项得分' }); return; }
      this.setData({ saving: true, error: '' });
      try {
        await request('/api/score-requests', {
          method: 'POST',
          data: { subjectId: subject.subjectId, subItemScores: subScores, score: total, occurredAt, note }
        });
        this.triggerEvent('success');
      } catch (error) {
        this.setData({ error: error.message });
      } finally {
        this.setData({ saving: false });
      }
    }
  }
});
