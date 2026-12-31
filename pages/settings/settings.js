const { getStore } = require('../../utils/store');

const FAQS = [
  {
    q: '数据存在哪里，会被上传吗？',
    a: '所有笔记和设置都保存在微信为本小程序分配的本地缓存空间（Storage）中，按微信用户和小程序隔离，其他小程序无法读取。代码中没有任何网络上传接口、统计 SDK 或广告插件。'
  },
  {
    q: '为什么后台提醒依赖手机系统日历？',
    a: '微信小程序被关闭后不能自行弹窗推送。微信订阅消息虽然能推送，但必须通过服务器发送，不适合“零云端、纯私密”。系统日历由手机本机直接通知，最契合本机隐私路线。'
  },
  {
    q: '卸载小程序或清理微信数据会怎样？',
    a: '本小程序内的记录会随微信数据清理而删除，不会自动同步到新手机。请定期使用“导出备份”。已写入系统日历的事件属于手机日历，清理小程序缓存不会删除它们。'
  },
  {
    q: '适合保存银行卡密码吗？',
    a: '不建议。本机存储隔离能防止其他小程序读取，但不是带独立密码的加密保险箱。请勿在本应用中存放支付密码、身份证密码等高度敏感凭据。'
  }
];

Page({
  data: {
    noteCount: 0,
    todoPending: 0,
    usedKB: 0,
    usagePercent: 0,
    calendarAuthText: '写入时询问',
    faqs: FAQS.map((item) => Object.assign({}, item, { open: false })),
    exportModal: { visible: false, jsonSize: 0 },
    importModal: { visible: false, text: '', mode: 'merge' },
    privacyModal: false
  },

  onShow() {
    this.refresh();
    this.loadCalendarAuth();
  },

  refresh() {
    const store = getStore();
    const notes = store.getNotes();
    const storage = store.getStorageInfo();
    const percent = storage.usedKB > 0 ? Math.max(1, Math.min(100, Math.round((storage.usedKB / storage.limitKB) * 100))) : 0;
    this.setData({
      noteCount: notes.length,
      todoPending: notes.filter((n) => n.type === 'todo' && !n.done).length,
      usedKB: storage.usedKB,
      usagePercent: percent
    });
  },

  loadCalendarAuth() {
    if (!wx.getSetting) return;
    wx.getSetting({
      success: (res) => {
        const value = res.authSetting && res.authSetting['scope.addPhoneCalendar'];
        this.setData({
          calendarAuthText: value === true ? '已允许' : value === false ? '已拒绝' : '写入时询问'
        });
      }
    });
  },

  openCalendarSetting() {
    wx.openSetting({
      success: () => this.loadCalendarAuth()
    });
  },

  toggleFaq(e) {
    const index = Number(e.currentTarget.dataset.index);
    const faqs = this.data.faqs.map((item, i) => Object.assign({}, item, { open: i === index ? !item.open : item.open }));
    this.setData({ faqs });
  },

  openExportModal() {
    const json = getStore().exportBackup();
    const bytes = unescape(encodeURIComponent(json)).length;
    this.setData({ exportModal: { visible: true, jsonSize: Math.max(1, Math.ceil(bytes / 1024)) } });
  },

  closeExportModal() {
    this.setData({ 'exportModal.visible': false });
  },

  copyJsonBackup() {
    const data = getStore().exportBackup();
    wx.setClipboardData({
      data,
      success: () => {
        this.setData({ 'exportModal.visible': false });
        wx.showModal({
          title: '已复制备份',
          content: '请把剪贴板内容粘贴到手机本地备忘录或文件里妥善保存。换机或清理缓存后可随时粘贴导入。',
          showCancel: false,
          confirmText: '知道了',
          confirmColor: '#248A3D'
        });
      },
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' })
    });
  },

  copyPlainText() {
    wx.setClipboardData({
      data: getStore().exportPlainText(),
      success: () => {
        this.setData({ 'exportModal.visible': false });
        wx.showToast({ title: '纯文本已复制', icon: 'success' });
      }
    });
  },

  openImportModal() {
    this.setData({ importModal: { visible: true, text: '', mode: 'merge' } });
  },

  closeImportModal() {
    this.setData({ 'importModal.visible': false });
  },

  onImportText(e) {
    this.setData({ 'importModal.text': e.detail.value });
  },

  setImportMode(e) {
    this.setData({ 'importModal.mode': e.currentTarget.dataset.mode });
  },

  submitImport() {
    const modal = this.data.importModal;
    const doImport = () => {
      try {
        const count = getStore().importBackup(modal.text, modal.mode);
        this.setData({ 'importModal.visible': false });
        this.refresh();
        wx.showModal({
          title: '导入完成',
          content: `本机当前共有 ${count} 条记录。`,
          showCancel: false,
          confirmText: '好的',
          confirmColor: '#248A3D'
        });
      } catch (err) {
        wx.showToast({ title: err.message, icon: 'none' });
      }
    };

    if (modal.mode === 'replace') {
      wx.showModal({
        title: '确认用备份覆盖当前记录？',
        content: '覆盖后，当前手机里不在备份中的记录会被替换掉。',
        confirmText: '确认覆盖',
        confirmColor: '#C86E60',
        success: (res) => { if (res.confirm) doImport(); }
      });
    } else {
      doImport();
    }
  },

  openPrivacyModal() {
    this.setData({ privacyModal: true });
  },

  closePrivacyModal() {
    this.setData({ privacyModal: false });
  },

  clearAllData() {
    wx.showModal({
      title: '清空本机全部数据？',
      content: '将删除本小程序中的所有记事与通勤设置，此操作不可恢复。建议先导出备份。系统日历中已添加的事件不受影响。',
      confirmText: '确认清空',
      confirmColor: '#C86E60',
      success: (res) => {
        if (res.confirm) {
          getStore().clearAll();
          this.refresh();
          wx.showToast({ title: '已清空本机数据', icon: 'success' });
        }
      }
    });
  },

  noop() {}
});
