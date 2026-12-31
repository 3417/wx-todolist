const { getStore, TAGS } = require('../../utils/store');
const { fromDateAndTime, formatDate, formatTime, ADVANCE_OPTIONS } = require('../../utils/date');
const { buildPhoneCalendarEvent } = require('../../utils/reminder');

const TAG_PLACEHOLDERS = {
  note: '标题（可不填）',
  todo: '要完成什么？',
  event: '日程名称，如：周五体检'
};

const TAG_CLASS = { '生活': 'tag-life', '工作': 'tag-work', '灵感': 'tag-idea', '健康': 'tag-health', '重要': 'tag-important' };
const TYPES = [
  { key: 'note', label: '随手记' },
  { key: 'todo', label: '待办' },
  { key: 'event', label: '日程提醒' }
];
const TONES = [
  { key: 'plain', label: '米白' },
  { key: 'mint', label: '嫩芽' },
  { key: 'cream', label: '奶油' },
  { key: 'peach', label: '桃粉' }
];

function defaultReminderDate() {
  const d = new Date();
  return formatDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9, 0).getTime());
}

Page({
  data: {
    isEdit: false,
    types: TYPES,
    tags: [],
    tones: TONES,
    advances: ADVANCE_OPTIONS,
    titlePlaceholder: TAG_PLACEHOLDERS.note,
    form: {
      id: '',
      type: 'note',
      title: '',
      content: '',
      tag: '生活',
      tone: 'plain',
      pinned: false,
      done: false,
      advanceMinutes: 0
    },
    hasReminder: false,
    remindDate: '',
    remindTime: '09:00',
    calendarSyncedAt: 0,
    updatedAtText: '',
    saving: false
  },

  onLoad(options = {}) {
    const store = getStore();
    let remindDate = defaultReminderDate();
    let remindTime = '09:00';
    const hasReminder = options.type === 'event';

    if (options.id) {
      const note = store.getNote(options.id);
      if (!note) {
        wx.showToast({ title: '这条记录不存在', icon: 'none' });
        setTimeout(() => wx.navigateBack(), 500);
        return;
      }
      const ts = note.remindAt || new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 1, 9).getTime();
      if (note.remindAt) {
        remindDate = formatDate(note.remindAt);
        remindTime = formatTime(note.remindAt);
      }
      this.setData({
        isEdit: true,
        form: {
          id: note.id,
          type: note.type,
          title: note.title,
          content: note.content,
          tag: note.tag,
          tone: note.tone,
          pinned: note.pinned,
          done: note.done,
          advanceMinutes: note.advanceMinutes
        },
        hasReminder: Boolean(note.remindAt),
        remindDate,
        remindTime,
        calendarSyncedAt: note.calendarSyncedAt,
        updatedAtText: formatDate(note.updatedAt) + ' ' + formatTime(note.updatedAt),
        titlePlaceholder: TAG_PLACEHOLDERS[note.type]
      });
      wx.setNavigationBarTitle({ title: '编辑小事' });
    } else {
      const type = ['note', 'todo', 'event'].includes(options.type) ? options.type : 'note';
      const preset = options.preset ? decodeURIComponent(options.preset) : '';
      const initialForm = Object.assign({}, this.data.form, { type });
      if (type === 'note' && preset) initialForm.content = preset;
      if (type === 'event' && preset) initialForm.title = preset;
      this.setData({
        form: initialForm,
        hasReminder: type === 'event' || hasReminder,
        remindDate,
        remindTime,
        titlePlaceholder: TAG_PLACEHOLDERS[type]
      });
    }
    this.buildTags();
  },

  buildTags() {
    const tags = TAGS.map((name) => ({ name, cls: TAG_CLASS[name] || 'tag-life' }));
    this.setData({ tags });
  },

  setType(e) {
    const type = e.currentTarget.dataset.type;
    const patch = {
      'form.type': type,
      titlePlaceholder: TAG_PLACEHOLDERS[type]
    };
    if (type === 'event' && !this.data.hasReminder) {
      patch.hasReminder = true;
      if (!this.data.remindDate) patch.remindDate = defaultReminderDate();
    }
    this.setData(patch);
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ ['form.' + field]: e.detail.value });
  },

  setTag(e) {
    this.setData({ 'form.tag': e.currentTarget.dataset.tag });
  },

  setTone(e) {
    this.setData({ 'form.tone': e.currentTarget.dataset.tone });
  },

  onPinChange(e) {
    this.setData({ 'form.pinned': e.detail.value });
  },

  onReminderChange(e) {
    const enabled = e.detail.value;
    const patch = { hasReminder: enabled };
    if (enabled && !this.data.remindDate) {
      patch.remindDate = defaultReminderDate();
      patch.remindTime = '09:00';
    }
    this.setData(patch);
  },

  onDateChange(e) {
    this.setData({ remindDate: e.detail.value });
  },

  onTimeChange(e) {
    this.setData({ remindTime: e.detail.value });
  },

  setAdvance(e) {
    this.setData({ 'form.advanceMinutes': Number(e.currentTarget.dataset.value) });
  },

  buildDraft() {
    let remindAt = null;
    if (this.data.hasReminder) {
      remindAt = fromDateAndTime(this.data.remindDate, this.data.remindTime);
      if (!Number.isFinite(remindAt)) throw new Error('请选择有效的提醒日期和时间');
    }
    return Object.assign({}, this.data.form, {
      id: this.data.form.id || undefined,
      remindAt
    });
  },

  saveNote(silent) {
    try {
      const draft = this.buildDraft();
      const saved = getStore().saveNote(draft);
      wx.setStorageSync('yiyu_last_saved_id', saved.id);
      this.setData({ 'form.id': saved.id, isEdit: true });
      if (!silent) {
        this.setData({ saving: true });
        wx.showToast({ title: '已存到本机', icon: 'success' });
        this.goBack();
      }
      return saved;
    } catch (err) {
      this.setData({ saving: false });
      wx.showToast({ title: err.message, icon: 'none' });
      return null;
    }
  },

  saveAndBack() {
    if (this.data.saving) return;
    this.saveNote(false);
  },

  saveAndWriteCalendar() {
    if (this.data.saving) return;
    if (!this.data.hasReminder) {
      wx.showToast({ title: '请先开启时间提醒', icon: 'none' });
      return;
    }
    if (!wx.addPhoneCalendar) {
      wx.showToast({ title: '当前微信版本过低，请升级', icon: 'none' });
      return;
    }
    const saved = this.saveNote(true);
    if (!saved) return;
    this.setData({ saving: true });
    wx.addPhoneCalendar(Object.assign(buildPhoneCalendarEvent(saved), {
      success: () => {
        this.setData({ saving: false, calendarSyncedAt: Date.now() });
        getStore().markCalendarSynced(saved.id);
        wx.showModal({
          title: '已保存并写入手机日历',
          content: '系统日历将负责到点提醒，微信关闭也能收到。',
          showCancel: false,
          confirmText: '返回',
          confirmColor: '#248A3D',
          success: () => this.goBack()
        });
      },
      fail: (err) => {
        this.setData({ saving: false });
        const msg = (err && err.errMsg) || '';
        if (msg.indexOf('cancel') >= 0) {
          wx.showModal({
            title: '记录已保存在本机',
            content: '你取消了日历写入，也可以稍后在提醒页再写入。',
            confirmText: '返回',
            cancelText: '继续编辑',
            confirmColor: '#248A3D',
            success: (res) => { if (res.confirm) this.goBack(); }
          });
        } else if (msg.indexOf('auth') >= 0 || msg.indexOf('permission') >= 0) {
          wx.showModal({
            title: '记录已保存，需开启日历权限',
            content: '允许系统日历权限后，才能写入本地提醒。',
            confirmText: '去设置',
            cancelText: '知道了',
            confirmColor: '#248A3D',
            success: (res) => { if (res.confirm) wx.openSetting(); }
          });
        } else {
          wx.showToast({ title: '记录已保存，日历写入未完成', icon: 'none' });
        }
      }
    }));
  },

  goBack() {
    wx.navigateBack({
      delta: 1,
      fail: () => wx.switchTab({ url: '/pages/index/index' })
    });
  },

  removeNote() {
    const id = this.data.form.id;
    if (!id) return;
    wx.showModal({
      title: '确认删除这条记录？',
      content: '本机数据删除后无法恢复。',
      confirmText: '删除',
      confirmColor: '#C86E60',
      success: (res) => {
        if (res.confirm) {
          getStore().removeNote(id);
          this.goBack();
        }
      }
    });
  }
});
