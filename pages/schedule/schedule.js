const { getStore } = require('../../utils/store');
const {
  WEEKDAYS_SHORT,
  ADVANCE_OPTIONS,
  formatTime,
  dayLabel,
  advanceLabel,
  startOfDay
} = require('../../utils/date');
const { buildPhoneCalendarEvent, buildCommuteQueue } = require('../../utils/reminder');

const DAY_OPTIONS = [
  { day: 1, label: '一' },
  { day: 2, label: '二' },
  { day: 3, label: '三' },
  { day: 4, label: '四' },
  { day: 5, label: '五' },
  { day: 6, label: '六' },
  { day: 0, label: '日' }
];

function handleCalendarError(err, onRetryHint) {
  const msg = (err && err.errMsg) || '';
  if (msg.indexOf('cancel') >= 0) {
    wx.showToast({ title: '已取消本次日历确认', icon: 'none' });
    return;
  }
  if (msg.indexOf('auth') >= 0 || msg.indexOf('permission') >= 0) {
    wx.showModal({
      title: '需要日历写入权限',
      content: '允许后可将提醒写入手机系统日历，全程不会上传到本小程序的任何服务器。',
      confirmText: '去设置',
      confirmColor: '#248A3D',
      success: (res) => { if (res.confirm) wx.openSetting(); }
    });
  } else if (onRetryHint) {
    onRetryHint();
  } else {
    wx.showToast({ title: '写入日历未完成，请重试', icon: 'none' });
  }
}

Page({
  data: {
    commute: null,
    dayOptions: [],
    advanceLabels: ADVANCE_OPTIONS.map((item) => item.label),
    advanceIndex: 0,
    guideExpanded: false,
    scheduleTab: 'upcoming',
    events: [],
    upcomingCount: 0,
    syncModal: {
      visible: false,
      items: [],
      index: 0,
      currentLabel: '',
      currentTitle: '',
      done: false,
      syncing: false
    }
  },

  onShow() {
    this.refresh();
  },

  refresh() {
    const store = getStore();
    const now = Date.now();
    const commute = store.getSettings().commute;
    const dayOptions = DAY_OPTIONS.map((item) => Object.assign({}, item, {
      active: commute.days.includes(item.day)
    }));

    const allEvents = store.getNotes().filter((item) => item.type === 'event' || item.remindAt);
    const upcoming = allEvents.filter((item) => !item.done && (!item.remindAt || item.remindAt >= startOfDay(now)));
    const source = this.data.scheduleTab === 'upcoming' ? upcoming : allEvents;
    const sorted = source.slice().sort((a, b) => {
      const ta = a.remindAt || Number.MAX_SAFE_INTEGER;
      const tb = b.remindAt || Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return b.updatedAt - a.updatedAt;
    });

    this.setData({
      commute,
      dayOptions,
      advanceIndex: ADVANCE_OPTIONS.findIndex((item) => item.value === commute.advanceMinutes),
      upcomingCount: upcoming.length,
      events: sorted.map((item) => {
        const ts = item.remindAt;
        const d = ts ? new Date(ts) : null;
        return Object.assign({}, item, {
          displayTitle: item.title || item.content.slice(0, 36),
          dayText: ts ? dayLabel(ts, now) : '未设日期',
          timeText: ts ? formatTime(ts) : '--:--',
          monthDay: d ? `${d.getMonth() + 1}/${d.getDate()}` : '待定',
          weekdayText: d ? WEEKDAYS_SHORT[d.getDay()] : '',
          advanceText: advanceLabel(item.advanceMinutes),
          overdue: Boolean(ts && ts < now && !item.done)
        });
      })
    });
  },

  toggleGuide() {
    this.setData({ guideExpanded: !this.data.guideExpanded });
  },

  onSlotSwitch(e) {
    const slot = e.currentTarget.dataset.slot;
    getStore().updateSlot(slot, { enabled: e.detail.value });
    this.refresh();
  },

  onSlotTime(e) {
    const slot = e.currentTarget.dataset.slot;
    getStore().updateSlot(slot, { time: e.detail.value });
    this.refresh();
  },

  onSlotNote(e) {
    const slot = e.currentTarget.dataset.slot;
    getStore().updateSlot(slot, { note: e.detail.value });
  },

  onAdvanceChange(e) {
    const option = ADVANCE_OPTIONS[Number(e.detail.value)];
    if (!option) return;
    getStore().updateCommute({ advanceMinutes: option.value });
    this.refresh();
  },

  onToggleDay(e) {
    const day = Number(e.currentTarget.dataset.day);
    const commute = this.data.commute;
    let days = commute.days.includes(day) ? commute.days.filter((d) => d !== day) : commute.days.concat(day).sort();
    if (!days.length) {
      wx.showToast({ title: '至少保留一天重复', icon: 'none' });
      return;
    }
    days = days.map(Number);
    getStore().updateCommute({ days });
    this.refresh();
  },

  switchScheduleTab(e) {
    this.setData({ scheduleTab: e.currentTarget.dataset.tab });
    this.refresh();
  },

  createEvent() {
    wx.navigateTo({ url: '/pages/edit/edit?type=event' });
  },

  openEdit(e) {
    wx.navigateTo({ url: '/pages/edit/edit?id=' + e.currentTarget.dataset.id });
  },

  onToggleDone(e) {
    getStore().toggleTodo(e.currentTarget.dataset.id);
    this.refresh();
  },

  onSyncEvent(e) {
    const note = getStore().getNote(e.currentTarget.dataset.id);
    if (!note) return;
    if (!note.remindAt) {
      wx.navigateTo({ url: '/pages/edit/edit?id=' + note.id });
      wx.showToast({ title: '请先设置提醒时间', icon: 'none' });
      return;
    }
    if (!wx.addPhoneCalendar) {
      wx.showToast({ title: '当前微信版本过低，请升级', icon: 'none' });
      return;
    }
    wx.addPhoneCalendar(Object.assign(buildPhoneCalendarEvent(note), {
      success: () => {
        getStore().markCalendarSynced(note.id);
        wx.showToast({ title: '已写入手机日历', icon: 'success' });
        this.refresh();
      },
      fail: (err) => handleCalendarError(err)
    }));
  },

  startCommuteSync(e) {
    const slotName = e.currentTarget.dataset.slot;
    const commute = getStore().getSettings().commute;
    const items = buildCommuteQueue(commute, slotName);
    if (!items.length) {
      wx.showToast({ title: '请先开启这个提醒', icon: 'none' });
      return;
    }
    this.openSyncModal(items);
  },

  openSyncModal(items) {
    this.setData({
      syncModal: {
        visible: true,
        items,
        index: 0,
        currentLabel: items[0].label,
        currentTitle: items[0].params.title,
        done: false,
        syncing: false
      }
    });
  },

  closeSyncModal() {
    if (this.data.syncModal.syncing) return;
    this.setData({ 'syncModal.visible': false });
  },

  skipSyncItem() {
    const modal = this.data.syncModal;
    this.advanceSyncModal(modal.index + 1);
  },

  advanceSyncModal(nextIndex) {
    const modal = this.data.syncModal;
    const done = nextIndex >= modal.items.length;
    this.setData({
      'syncModal.index': nextIndex,
      'syncModal.done': done,
      'syncModal.syncing': false,
      'syncModal.currentLabel': done ? '' : modal.items[nextIndex].label,
      'syncModal.currentTitle': done ? '' : modal.items[nextIndex].params.title
    });
    if (done) {
      getStore().markCalendarSynced();
      this.refresh();
    }
  },

  addCurrentCalendarItem() {
    const modal = this.data.syncModal;
    if (modal.syncing || modal.done) return;
    const item = modal.items[modal.index];
    if (!item || !wx.addPhoneRepeatCalendar) {
      wx.showToast({ title: '当前微信版本过低，请升级', icon: 'none' });
      return;
    }
    this.setData({ 'syncModal.syncing': true });
    wx.addPhoneRepeatCalendar(Object.assign({}, item.params, {
      success: () => {
        this.advanceSyncModal(modal.index + 1);
      },
      fail: (err) => {
        this.setData({ 'syncModal.syncing': false });
        handleCalendarError(err);
      }
    }));
  },

  finishSyncModal() {
    this.setData({ 'syncModal.visible': false });
  },

  noop() {}
});
