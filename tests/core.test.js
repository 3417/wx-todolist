const test = require('node:test');
const assert = require('node:assert/strict');

const dateUtils = require('../utils/date');
const { createStore } = require('../utils/store');
const {
  findDueReminders,
  buildPhoneCalendarEvent,
  nextWeekdayAt,
  buildCommuteQueue
} = require('../utils/reminder');

function makeWxMock() {
  const data = new Map();
  return {
    data,
    getStorageSync(key) { return data.has(key) ? data.get(key) : ''; },
    setStorageSync(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    removeStorageSync(key) { data.delete(key); },
    getStorageInfoSync() { return { currentSize: 12, limitSize: 10240 }; }
  };
}

test('日期工具：严格校验本地日期时间并输出自然日标签', () => {
  const ts = dateUtils.fromDateAndTime('2026-12-31', '08:20');
  assert.equal(Number.isFinite(ts), true);
  assert.equal(dateUtils.formatTime(ts), '08:20');
  assert.ok(Number.isNaN(dateUtils.fromDateAndTime('2026-02-30', '09:00')));
  assert.ok(Number.isNaN(dateUtils.fromDateAndTime('2026-01-01', '25:00')));
  assert.equal(dateUtils.isValidTime('7:05'), false);
  assert.equal(dateUtils.dayLabel(ts, ts - 3600000), '今天');
  assert.equal(dateUtils.dayLabel(ts + 86400000, ts), '明天');
  assert.equal(dateUtils.advanceLabel(30), '提前30分钟');
});

test('本地存储：增删改查、置顶排序、完成切换与跨实例持久化', () => {
  const wxMock = makeWxMock();
  const store = createStore(wxMock);
  store.init();

  assert.throws(() => store.saveNote({ title: '', content: '  ' }), /至少写一点内容/);
  const event = store.saveNote({ type: 'event', content: '周五去体检抽血', remindAt: Date.now() + 3600000 });
  assert.equal(event.title, '周五去体检抽血');
  const todo = store.saveNote({ type: 'todo', title: '取快递', tag: '生活' });

  store.togglePin(todo.id);
  let notes = store.getNotes();
  assert.equal(notes[0].id, todo.id);

  store.toggleTodo(todo.id);
  assert.equal(store.getNote(todo.id).done, true);

  const reloaded = createStore(wxMock);
  assert.equal(reloaded.getNotes().length, 2);
  assert.equal(reloaded.getNote(todo.id).pinned, true);

  store.removeNote(event.id);
  assert.equal(store.getNotes().length, 1);
});

test('本机设置与通勤参数归一化', () => {
  const wxMock = makeWxMock();
  const store = createStore(wxMock);
  const initial = store.getSettings();
  assert.deepEqual(initial.commute.days, [1, 2, 3, 4, 5]);

  store.updateSlot('morning', { time: '25:99', note: '  带伞  ' });
  const afterInvalid = store.getSettings().commute;
  assert.equal(afterInvalid.morning.time, '08:20');
  assert.equal(afterInvalid.morning.note, '带伞');

  store.updateSlot('morning', { time: '07:50' });
  assert.equal(store.getSettings().commute.morning.time, '07:50');

  store.updateCommute({ days: [0, 7, 1, 1, 3] });
  assert.deepEqual(store.getSettings().commute.days, [0, 1, 3]);
});

test('备份导出/导入支持合并去重与覆盖，并拒绝非法文件', () => {
  const wx1 = makeWxMock();
  const s1 = createStore(wx1);
  const saved = s1.saveNote({ type: 'todo', title: '给妈妈打电话' });
  const backup = s1.exportBackup();

  const s2 = createStore(makeWxMock());
  s2.saveNote({ type: 'note', title: '另一条现有记录' });
  s2.importBackup(backup, 'merge');
  assert.equal(s2.getNotes().length, 2);
  s2.importBackup(backup, 'merge');
  assert.equal(s2.getNotes().length, 2);

  s2.importBackup(backup, 'replace');
  assert.equal(s2.getNotes().length, 1);
  assert.equal(s2.getNotes()[0].id, saved.id);

  assert.throws(() => s2.importBackup('not json'), /JSON/);
  assert.throws(() => s2.importBackup('{"hello":1}'), /不是有记可循/);
  assert.match(s2.exportPlainText(), /给妈妈打电话/);
});

test('容量接近单 key 上限时给出友好提示而非崩溃', () => {
  const store = createStore(makeWxMock());
  store.init();
  let threw = false;
  try {
    for (let i = 0; i < 90; i++) {
      store.saveNote({ type: 'note', title: '记录' + i, content: '字'.repeat(4900) });
    }
  } catch (err) {
    threw = true;
    assert.match(err.message, /容量上限|存储空间不足/);
  }
  assert.equal(threw, true);
});

test('前台到期提醒：提前量窗口、已完成过滤与防重复通知', () => {
  const now = new Date(2026, 11, 31, 8, 0, 0).getTime();
  const store = createStore(makeWxMock());
  store.saveNote({
    type: 'event',
    title: '项目周会',
    remindAt: now + 45 * 60000,
    advanceMinutes: 60
  });
  store.saveNote({
    type: 'todo',
    title: '已完成的事',
    done: true,
    remindAt: now + 5 * 60000,
    advanceMinutes: 60
  });
  store.saveNote({
    type: 'note',
    title: '很久以后',
    remindAt: now + 5 * 3600000
  });

  const due = findDueReminders(store.getNotes(), store.getSettings(), now);
  assert.equal(due.length, 1);
  assert.equal(due[0].title, '项目周会');
  store.markRemindersNotified(due);
  assert.equal(findDueReminders(store.getNotes(), store.getSettings(), now).length, 0);
});

test('通勤提醒仅在所选星期和提前时间窗口内触发', () => {
  const now = new Date(2026, 11, 31, 8, 20, 0);
  const store = createStore(makeWxMock());
  const settings = store.getSettings();
  assert.equal(now.getDay(), 4);
  let due = findDueReminders([], settings, now.getTime());
  assert.equal(due.length, 1);
  assert.equal(due[0].slot, 'morning');

  store.markRemindersNotified(due);
  const settingsAfter = store.getSettings();
  assert.equal(findDueReminders([], settingsAfter, now.getTime()).length, 0);

  store.updateSlot('evening', { enabled: false });
  const nextMorningPlusEvening = new Date(2026, 11, 31, 18, 31, 0).getTime();
  const eveningDue = findDueReminders([], store.getSettings(), nextMorningPlusEvening);
  assert.equal(eveningDue.some((item) => item.slot === 'evening'), false);
});

test('系统日历参数使用秒级时间戳且不携带私密正文', () => {
  const ts = dateUtils.fromDateAndTime('2027-01-05', '14:00');
  const params = buildPhoneCalendarEvent({ title: '年度体检', content: '非常私密的病情细节', remindAt: ts, advanceMinutes: 30 });
  assert.equal(params.startTime, Math.floor(ts / 1000));
  assert.equal(params.alarmOffset, 1800);
  assert.ok(!params.description.includes('非常私密'));
  assert.equal(params.alarm, true);

  const nextMonday = nextWeekdayAt(1, '08:20', dateUtils.fromDateAndTime('2026-12-31', '12:00'));
  assert.equal(new Date(nextMonday).getDay(), 1);
  assert.equal(dateUtils.formatTime(nextMonday), '08:20');
  assert.ok(nextMonday > dateUtils.fromDateAndTime('2026-12-31', '12:00'));

  const queue = buildCommuteQueue({
    days: [1, 3, 5],
    advanceMinutes: 10,
    morning: { enabled: true, time: '08:00', title: '上班提醒' }
  }, 'morning', dateUtils.fromDateAndTime('2026-12-31', '12:00'));
  assert.equal(queue.length, 3);
  assert.equal(queue[0].params.repeatInterval, 'week');
  assert.equal(queue[0].params.alarmOffset, 600);
});
