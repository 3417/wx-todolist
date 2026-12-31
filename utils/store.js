const { isValidTime } = require('./date');

const NOTES_KEY = 'yiyu_notes_v1';
const SETTINGS_KEY = 'yiyu_settings_v1';
const MAX_SINGLE_KEY_BYTES = 900 * 1024;

const TAGS = ['生活', '工作', '灵感', '健康', '重要'];
const TONES = ['plain', 'mint', 'cream', 'peach'];
const TYPES = ['note', 'todo', 'event'];
const ADVANCES = [0, 10, 30, 60, 1440];

const DEFAULT_SETTINGS = {
  commute: {
    days: [1, 2, 3, 4, 5],
    advanceMinutes: 0,
    morning: { enabled: true, time: '08:20', title: '上班提醒', note: '出门记得带工牌和钥匙' },
    evening: { enabled: true, time: '18:30', title: '下班提醒', note: '下班啦，记得带随身物品' },
    lastNotified: {}
  },
  calendarSyncedAt: 0
};

function utf8Bytes(str) {
  return unescape(encodeURIComponent(str)).length;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function makeDefaultSettings() {
  return clone(DEFAULT_SETTINGS);
}

function normalizeCommute(input = {}) {
  const base = makeDefaultSettings().commute;
  const days = Array.isArray(input.days)
    ? Array.from(new Set(input.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort()
    : base.days;
  const advance = ADVANCES.includes(Number(input.advanceMinutes)) ? Number(input.advanceMinutes) : base.advanceMinutes;
  const normalizeSlot = (slot, fallback) => ({
    enabled: typeof slot.enabled === 'boolean' ? slot.enabled : fallback.enabled,
    time: isValidTime(slot.time) ? slot.time : fallback.time,
    title: String(slot.title || fallback.title).trim().slice(0, 40) || fallback.title,
    note: String(typeof slot.note === 'string' ? slot.note : fallback.note).trim().slice(0, 80)
  });
  const lastNotified = input.lastNotified && typeof input.lastNotified === 'object' ? input.lastNotified : {};
  return {
    days: days.length ? days : base.days,
    advanceMinutes: advance,
    morning: normalizeSlot(input.morning || {}, base.morning),
    evening: normalizeSlot(input.evening || {}, base.evening),
    lastNotified
  };
}

function normalizeSettings(input = {}) {
  return {
    commute: normalizeCommute(input.commute),
    calendarSyncedAt: Number(input.calendarSyncedAt) || 0
  };
}

function normalizeNote(input = {}, now = Date.now()) {
  const type = TYPES.includes(input.type) ? input.type : 'note';
  const tag = TAGS.includes(input.tag) ? input.tag : '生活';
  const tone = TONES.includes(input.tone) ? input.tone : 'plain';
  const remindAt = Number.isFinite(Number(input.remindAt)) && Number(input.remindAt) > 0
    ? Number(input.remindAt)
    : null;
  const createdAt = Number(input.createdAt) || now;
  return {
    id: String(input.id || createId()),
    type,
    title: String(input.title || '').trim().slice(0, 120),
    content: String(input.content || '').trim().slice(0, 5000),
    tag,
    tone,
    pinned: Boolean(input.pinned),
    done: Boolean(input.done),
    remindAt,
    advanceMinutes: ADVANCES.includes(Number(input.advanceMinutes)) ? Number(input.advanceMinutes) : 0,
    calendarSyncedAt: Number(input.calendarSyncedAt) || 0,
    lastNotifiedKey: String(input.lastNotifiedKey || ''),
    createdAt,
    updatedAt: Number(input.updatedAt) || now
  };
}

function noteSort(a, b) {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  if (a.done !== b.done && a.type === 'todo' && b.type === 'todo') return a.done ? 1 : -1;
  return b.updatedAt - a.updatedAt;
}

function createStore(wxApi) {
  let notesCache = null;
  let settingsCache = null;

  function persistNotes(notes) {
    const raw = JSON.stringify(notes);
    if (utf8Bytes(raw) > MAX_SINGLE_KEY_BYTES) {
      throw new Error('本地记录已接近容量上限，请先导出备份并清理部分旧记录');
    }
    try {
      wxApi.setStorageSync(NOTES_KEY, notes);
    } catch (err) {
      throw new Error('保存失败：本机存储空间不足，请清理后重试');
    }
    notesCache = clone(notes);
  }

  function persistSettings(settings) {
    try {
      wxApi.setStorageSync(SETTINGS_KEY, settings);
    } catch (err) {
      throw new Error('设置保存失败，请稍后重试');
    }
    settingsCache = clone(settings);
  }

  return {
    init() {
      this.getSettings();
      this.getNotes();
    },

    getNotes() {
      if (notesCache) return clone(notesCache);
      const raw = wxApi.getStorageSync(NOTES_KEY);
      const list = Array.isArray(raw) ? raw.map((item) => normalizeNote(item)).sort(noteSort) : [];
      notesCache = list;
      return clone(list);
    },

    getNote(id) {
      return this.getNotes().find((item) => item.id === id) || null;
    },

    saveNote(draft) {
      const now = Date.now();
      const notes = this.getNotes();
      const existingIndex = notes.findIndex((item) => item.id === draft.id);
      const merged = existingIndex >= 0 ? Object.assign({}, notes[existingIndex], draft) : Object.assign({}, draft);
      const note = normalizeNote(merged, now);
      if (!note.title && !note.content) {
        throw new Error('至少写一点内容再保存吧');
      }
      if (note.type === 'event' && !note.title) {
        note.title = note.content.slice(0, 40);
      }
      note.updatedAt = now;
      if (existingIndex >= 0) {
        note.createdAt = notes[existingIndex].createdAt;
        notes.splice(existingIndex, 1, note);
      } else {
        note.createdAt = now;
        notes.unshift(note);
      }
      persistNotes(notes);
      return note;
    },

    toggleTodo(id) {
      const note = this.getNote(id);
      if (!note) return null;
      note.done = !note.done;
      note.updatedAt = Date.now();
      return this.saveNote(note);
    },

    togglePin(id) {
      const note = this.getNote(id);
      if (!note) return null;
      note.pinned = !note.pinned;
      note.updatedAt = Date.now();
      return this.saveNote(note);
    },

    removeNote(id) {
      const notes = this.getNotes().filter((item) => item.id !== id);
      persistNotes(notes);
    },

    markRemindersNotified(items) {
      const notes = this.getNotes();
      const settings = this.getSettings();
      const noteMap = {};
      notes.forEach((n) => { noteMap[n.id] = n; });
      let noteChanged = false;
      let settingChanged = false;
      items.forEach((item) => {
        if (item.source === 'commute') {
          const key = item.slot === 'morning' ? 'morning' : 'evening';
          settings.commute.lastNotified[key] = item.notifyKey;
          settingChanged = true;
        } else if (noteMap[item.id] && noteMap[item.id].lastNotifiedKey !== item.notifyKey) {
          noteMap[item.id].lastNotifiedKey = item.notifyKey;
          noteChanged = true;
        }
      });
      if (noteChanged) persistNotes(Object.keys(noteMap).map((k) => noteMap[k]).sort(noteSort));
      if (settingChanged) persistSettings(settings);
    },

    getSettings() {
      if (settingsCache) return clone(settingsCache);
      const raw = wxApi.getStorageSync(SETTINGS_KEY);
      settingsCache = normalizeSettings(raw && typeof raw === 'object' ? raw : {});
      return clone(settingsCache);
    },

    updateCommute(patch) {
      const settings = this.getSettings();
      settings.commute = normalizeCommute(Object.assign({}, settings.commute, patch));
      persistSettings(settings);
      return settings.commute;
    },

    updateSlot(slotName, patch) {
      const settings = this.getSettings();
      if (slotName !== 'morning' && slotName !== 'evening') return settings.commute;
      const next = Object.assign({}, settings.commute[slotName], patch);
      settings.commute = normalizeCommute(Object.assign({}, settings.commute, { [slotName]: next }));
      persistSettings(settings);
      return settings.commute;
    },

    markCalendarSynced(noteId) {
      const settings = this.getSettings();
      settings.calendarSyncedAt = Date.now();
      persistSettings(settings);
      if (noteId) {
        const note = this.getNote(noteId);
        if (note) {
          note.calendarSyncedAt = settings.calendarSyncedAt;
          this.saveNote(note);
        }
      }
    },

    exportBackup() {
      return JSON.stringify({
        app: 'yiyu-notes',
        version: 1,
        exportedAt: Date.now(),
        notes: this.getNotes(),
        settings: {
          commute: Object.assign({}, this.getSettings().commute, { lastNotified: {} })
        }
      }, null, 2);
    },

    exportPlainText() {
      const notes = this.getNotes();
      const lines = [`有记可循备份（${notes.length} 条）`, ''];
      notes.forEach((item, index) => {
        const typeLabel = item.type === 'todo' ? '待办' : item.type === 'event' ? '日程' : '随手记';
        const status = item.type === 'todo' ? (item.done ? '[已完成] ' : '[未完成] ') : '';
        lines.push(`${index + 1}. ${status}${item.title || item.content.slice(0, 30)}（${typeLabel} · ${item.tag}）`);
        if (item.title && item.content) lines.push(`   ${item.content}`);
        if (item.remindAt) {
          const d = new Date(item.remindAt);
          const pad = (n) => (n < 10 ? '0' + n : String(n));
          lines.push(`   提醒：${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`);
        }
        lines.push('');
      });
      return lines.join('\n');
    },

    importBackup(text, mode = 'merge') {
      if (!text || !String(text).trim()) throw new Error('请先粘贴备份内容');
      if (utf8Bytes(String(text)) > 4 * 1024 * 1024) throw new Error('备份文件过大，无法导入');
      let data;
      try {
        data = JSON.parse(String(text));
      } catch (err) {
        throw new Error('备份格式不正确，请粘贴完整的 JSON 备份内容');
      }
      if (!data || data.app !== 'yiyu-notes' || !Array.isArray(data.notes)) {
        throw new Error('这不是有记可循的备份文件');
      }
      const importedNotes = data.notes
        .filter((item) => item && typeof item === 'object' && (item.title || item.content))
        .map((item) => normalizeNote(item));
      let finalNotes;
      if (mode === 'replace') {
        finalNotes = importedNotes;
      } else {
        const map = {};
        this.getNotes().concat(importedNotes).forEach((item) => {
          if (!map[item.id] || map[item.id].updatedAt <= item.updatedAt) map[item.id] = item;
        });
        finalNotes = Object.keys(map).map((k) => map[k]);
      }
      finalNotes.sort(noteSort);
      persistNotes(finalNotes);
      if (data.settings && data.settings.commute) {
        const nextSettings = normalizeSettings({ commute: data.settings.commute });
        persistSettings(nextSettings);
      }
      return finalNotes.length;
    },

    clearAll() {
      wxApi.removeStorageSync(NOTES_KEY);
      wxApi.removeStorageSync(SETTINGS_KEY);
      notesCache = null;
      settingsCache = null;
    },

    getStorageInfo() {
      try {
        const info = wxApi.getStorageInfoSync();
        return { usedKB: info.currentSize || 0, limitKB: info.limitSize || 10240 };
      } catch (err) {
        return { usedKB: 0, limitKB: 10240 };
      }
    }
  };
}

let defaultInstance = null;
function getStore() {
  if (!defaultInstance) {
    defaultInstance = createStore(wx);
  }
  return defaultInstance;
}

module.exports = { TAGS, TONES, TYPES, DEFAULT_SETTINGS, createStore, getStore };
