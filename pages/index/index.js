const { getStore } = require('../../utils/store');
const { formatHeaderDate, greeting, formatTime, dayLabel, advanceLabel } = require('../../utils/date');
const { buildPhoneCalendarEvent } = require('../../utils/reminder');

const TAG_CLASS = { '生活': 'tag-life', '工作': 'tag-work', '灵感': 'tag-idea', '健康': 'tag-health', '重要': 'tag-important' };
const TAG_COLOR = { '生活': '#4CAF7D', '工作': '#5B8DEF', '灵感': '#E3A32E', '健康': '#3AA89C', '重要': '#E57462' };
const TYPE_LABEL = { note: '随手记', todo: '待办', event: '日程' };
const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'todo', label: '待办' },
  { key: 'note', label: '随手记' },
  { key: 'event', label: '日程' }
];

function handleCalendarError(err) {
  const msg = (err && err.errMsg) || '';
  if (msg.indexOf('cancel') >= 0) return;
  if (msg.indexOf('auth') >= 0 || msg.indexOf('permission') >= 0) {
    wx.showModal({
      title: '需要日历写入权限',
      content: '允许写入系统日历后，即使微信关闭，手机也能按时提醒你。',
      confirmText: '去设置',
      confirmColor: '#248A3D',
      success: (res) => { if (res.confirm) wx.openSetting(); }
    });
  } else {
    wx.showToast({ title: '写入日历未完成，请重试', icon: 'none' });
  }
}

function decorate(note, now) {
  const plainNote = note.type === 'note' && !note.title;
  const rawTitle = note.title || note.content;
  const rawBody = note.title ? note.content : '';
  return Object.assign({}, note, {
    typeLabel: TYPE_LABEL[note.type],
    tagClass: TAG_CLASS[note.tag] || 'tag-life',
    tagColor: TAG_COLOR[note.tag] || TAG_COLOR['生活'],
    shortDate: dayLabel(note.updatedAt || note.createdAt, now),
    plainNote,
    safeId: String(note.id).replace(/[^a-zA-Z0-9_-]/g, '-'),
    displayTitle: plainNote ? rawTitle.slice(0, 96) + (rawTitle.length > 96 ? '…' : '') : rawTitle.slice(0, 56) + (rawTitle.length > 56 ? '…' : ''),
    bodyText: rawBody.length > 110 ? rawBody.slice(0, 110) + '…' : rawBody,
    timeLabel: note.remindAt ? `${dayLabel(note.remindAt, now)} ${formatTime(note.remindAt)}` : '',
    advanceText: advanceLabel(note.advanceMinutes),
    overdue: Boolean(note.remindAt && note.remindAt < now && !note.done)
  });
}

Page({
  data: {
    headerDate: '',
    greetingText: '',
    quickText: '',
    quickType: 'note',
    filters: FILTERS,
    activeFilter: 'all',
    filterIndex: 0,
    searchText: '',
    notes: [],
    totalCount: 0,
    todoSummary: '',
    nextReminder: null,
    enteringId: '',
    leavingId: '',
    swipeWidthPx: 75,
    openRowId: '',
    listSwitching: false
  },

  onLoad() {
    const width = (wx.getSystemInfoSync && wx.getSystemInfoSync().windowWidth) || 375;
    this.deleteWidthPx = (150 * width) / 750;
    this._timers = [];
    this._suppressTapUntil = 0;
    this.setData({ swipeWidthPx: Math.round(this.deleteWidthPx) });
  },

  onUnload() {
    (this._timers || []).forEach((t) => clearTimeout(t));
    this._timers = [];
  },

  _later(fn, ms) {
    const timer = setTimeout(fn, ms);
    this._timers = this._timers || [];
    this._timers.push(timer);
    return timer;
  },

  _lightVibrate() {
    if (!wx.vibrateShort) return;
    try { wx.vibrateShort({ type: 'light', fail: () => {} }); } catch (e) {}
  },

  onSwipeRowState(params) {
    const info = (params && params.id !== undefined) ? params : ((params && params.detail) || {});
    if (!info.id) return;
    if (info.moved) this._suppressTapUntil = Date.now() + 320;
    const nextOpenId = info.open ? info.id : '';
    if (nextOpenId !== this.data.openRowId) this.setData({ openRowId: nextOpenId });
  },

  onShow() {
    const savedId = wx.getStorageSync('yiyu_last_saved_id');
    if (savedId) {
      wx.removeStorageSync('yiyu_last_saved_id');
      const target = getStore().getNote(savedId);
      if (target) {
        if (this.data.activeFilter !== 'all' && this.data.activeFilter !== target.type) {
          this.setData({ activeFilter: 'all', filterIndex: 0 });
        }
        this.refresh();
        this.setData({ enteringId: target.id });
        this._later(() => {
          if (this.data.enteringId === target.id) this.setData({ enteringId: '' });
        }, 560);
        return;
      }
    }
    this.refresh();
  },

  refresh() {
    const store = getStore();
    const now = Date.now();
    const all = store.getNotes();
    const activeFilter = this.data.activeFilter;
    const keyword = this.data.searchText.trim().toLowerCase();

    let list = all.filter((item) => {
      if (activeFilter !== 'all' && item.type !== activeFilter) return false;
      if (keyword && !(`${item.title} ${item.content} ${item.tag}`.toLowerCase().includes(keyword))) return false;
      return true;
    });

    const todos = all.filter((item) => item.type === 'todo');
    const todoDone = todos.filter((item) => item.done).length;
    const upcoming = all
      .filter((item) => item.remindAt && !item.done && item.remindAt >= now - 30 * 60000)
      .sort((a, b) => a.remindAt - b.remindAt)[0];

    this.setData({
      headerDate: formatHeaderDate(now),
      greetingText: greeting(now),
      totalCount: all.length,
      notes: list.map((item) => decorate(item, now)),
      todoSummary: todos.length ? `共 ${todos.length} 件待办 · 已完成 ${todoDone} 件` : '',
      nextReminder: upcoming ? decorate(upcoming, now) : null
    });
  },

  onQuickInput(e) {
    this.setData({ quickText: e.detail.value });
  },

  setQuickType(e) {
    this.setData({ quickType: e.currentTarget.dataset.type });
  },

  submitQuick() {
    const text = this.data.quickText.trim();
    if (!text || this.data.leavingId) {
      if (!text) wx.showToast({ title: '先写点什么吧', icon: 'none' });
      return;
    }
    try {
      const saved = getStore().saveNote({
        type: this.data.quickType,
        title: this.data.quickType === 'todo' ? text.slice(0, 60) : '',
        content: this.data.quickType === 'todo' ? '' : text,
        tag: '生活'
      });
      const patch = { openRowId: '', quickText: '', enteringId: saved.id };
      if (this.data.activeFilter !== 'all' && this.data.activeFilter !== saved.type) {
        patch.activeFilter = 'all';
        patch.filterIndex = 0;
      }
      this.setData(patch);
      this.refresh();
      this._lightVibrate();
      this._later(() => {
        if (this.data.enteringId === saved.id) this.setData({ enteringId: '' });
      }, 520);
      wx.showToast({ title: '已记下', icon: 'none', duration: 1100 });
    } catch (err) {
      wx.showToast({ title: err.message, icon: 'none' });
    }
  },

  openReminderFromQuick() {
    const text = this.data.quickText.trim();
    const query = text ? `?type=event&preset=${encodeURIComponent(text)}` : '?type=event';
    wx.navigateTo({ url: '/pages/edit/edit' + query });
  },

  onSearchInput(e) {
    this._closeAllSwipeRows();
    this.setData({ searchText: e.detail.value, listSwitching: false });
    this.refresh();
  },

  clearSearch() {
    this._closeAllSwipeRows();
    this.setData({ searchText: '' });
    this.refresh();
  },

  switchFilter(e) {
    const key = e.currentTarget.dataset.key;
    const index = FILTERS.findIndex((f) => f.key === key);
    if (key === this.data.activeFilter || this.data.leavingId) {
      this._closeAllSwipeRows();
      return;
    }
    const patch = {
      activeFilter: key,
      filterIndex: index < 0 ? 0 : index,
      listSwitching: false,
      openRowId: ''
    };
    this.setData(patch);
    this.refresh();
    this._later(() => {
      if (this.data.activeFilter === key) this.setData({ listSwitching: true });
    }, 30);
    this._later(() => this.setData({ listSwitching: false }), 340);
  },

  openEditor(e) {
    const id = e.currentTarget.dataset.id;
    if (this.data.leavingId) return;
    if (this.data.openRowId) {
      this._closeAllSwipeRows();
      return;
    }
    if (Date.now() < (this._suppressTapUntil || 0)) return;
    wx.navigateTo({ url: '/pages/edit/edit?id=' + id });
  },

  openCreate() {
    const type = this.data.activeFilter === 'all' ? 'note' : this.data.activeFilter;
    wx.navigateTo({ url: '/pages/edit/edit?type=' + type });
  },

  goSchedule() {
    wx.switchTab({ url: '/pages/schedule/schedule' });
  },

  onToggleTodo(e) {
    const id = e.currentTarget.dataset.id;
    if (this.data.leavingId) return;
    this._lightVibrate();
    this._closeAllSwipeRows();
    const updated = getStore().toggleTodo(id);
    this.refresh();
    if (updated && updated.done && this.data.activeFilter === 'todo') {
      this._later(() => this._playRowExit(id, null), 460);
    }
  },

  _closeAllSwipeRows() {
    if (this.data.openRowId) this.setData({ openRowId: '' });
  },

  _playRowExit(id, commit) {
    if (!id || this.data.leavingId) return;
    this._suppressTapUntil = Date.now() + 380;
    this.setData({ leavingId: id, openRowId: '' });
    this._later(() => {
      if (commit) commit();
      else getStore().removeNote(id);
      this._lightVibrate();
      this.setData({ leavingId: '' });
      this.refresh();
    }, 360);
  },

  confirmDeleteNote(id) {
    if (!id || this.data.leavingId) return;
    this._closeAllSwipeRows();
    wx.showModal({
      title: '删除这条记录？',
      content: '只存在这台手机里的内容，删除后无法恢复。',
      confirmText: '删除',
      confirmColor: '#FF3B30',
      success: (res) => {
        if (res.confirm) this._playRowExit(id, null);
      }
    });
  },

  tapDeleteRow(e) {
    this.confirmDeleteNote(e.currentTarget.dataset.id);
  },

  onMore(e) {
    if (this.data.leavingId) return;
    this._suppressTapUntil = 0;
    const id = e.currentTarget.dataset.id;
    const note = getStore().getNote(id);
    if (!note) return;

    const actions = [];
    actions.push({ key: 'pin', label: note.pinned ? '取消置顶' : '置顶这条' });
    if (note.type === 'todo') {
      actions.push({ key: 'done', label: note.done ? '恢复为未完成' : '标记为已完成' });
    }
    if (note.remindAt) {
      actions.push({ key: 'calendar', label: '同步到手机日历' });
    }
    actions.push({ key: 'delete', label: '删除' });

    wx.showActionSheet({
      itemList: actions.map((item) => item.label),
      itemColor: '#27332B',
      success: (res) => {
        const selected = actions[res.tapIndex];
        if (!selected) return;
        this._closeAllSwipeRows();
        if (selected.key === 'pin') {
          getStore().togglePin(id);
          this.setData({ enteringId: id });
          this.refresh();
          this._lightVibrate();
          this._later(() => {
            if (this.data.enteringId === id) this.setData({ enteringId: '' });
          }, 520);
        } else if (selected.key === 'done') {
          getStore().toggleTodo(id);
          this.refresh();
        } else if (selected.key === 'calendar') {
          this.syncCalendar(note);
        } else if (selected.key === 'delete') {
          this.confirmDeleteNote(id);
        }
      }
    });
  },

  syncCalendar(note) {
    if (!note.remindAt) return;
    if (!wx.addPhoneCalendar) {
      wx.showToast({ title: '当前微信版本过低，请升级后重试', icon: 'none' });
      return;
    }
    const params = buildPhoneCalendarEvent(note);
    wx.addPhoneCalendar(Object.assign({}, params, {
      success: () => {
        getStore().markCalendarSynced(note.id);
        wx.showToast({ title: '已写入手机日历', icon: 'success' });
      },
      fail: (err) => handleCalendarError(err)
    }));
  }
});
