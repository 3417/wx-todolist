const { getStore } = require('./utils/store');
const { findDueReminders } = require('./utils/reminder');

App({
  globalData: {
    lastPromptAt: 0
  },

  onLaunch() {
    getStore().init();
  },

  onShow() {
    this.checkForegroundReminders();
  },

  checkForegroundReminders() {
    const now = Date.now();
    if (now - this.globalData.lastPromptAt < 8000) return;
    const pages = getCurrentPages();
    const current = pages.length ? pages[pages.length - 1].route : '';
    if (current === 'pages/edit/edit') return;

    setTimeout(() => {
      const store = getStore();
      const due = findDueReminders(store.getNotes(), store.getSettings(), Date.now());
      if (!due.length) return;
      this.globalData.lastPromptAt = Date.now();
      store.markRemindersNotified(due);

      const first = due[0];
      const more = due.length > 1 ? ` 等 ${due.length} 条提醒` : '';
      if (wx.vibrateShort) {
        wx.vibrateShort({ type: 'light' });
      }
      wx.showModal({
        title: first.title,
        content: `${first.content || '到时间啦，记得查看这条安排。'}${more}`,
        confirmText: '去看看',
        cancelText: '知道了',
        confirmColor: '#248A3D',
        success: (res) => {
          if (res.confirm) {
            wx.switchTab({ url: '/pages/schedule/schedule' });
          }
        }
      });
    }, 900);
  }
});
