const { formatDate, formatTime, isValidTime, weekdayShort } = require('./date');

function dueAlertWindow(dueTs, advanceMinutes, now) {
  const alertAt = dueTs - Number(advanceMinutes || 0) * 60000;
  const lateWindow = 60 * 60 * 1000;
  return now >= alertAt && now <= dueTs + lateWindow;
}

function findDueReminders(notes, settings, now = Date.now()) {
  const result = [];
  notes.forEach((note) => {
    if (note.done || !note.remindAt) return;
    const notifyKey = String(note.remindAt);
    if (note.lastNotifiedKey === notifyKey) return;
    if (dueAlertWindow(note.remindAt, note.advanceMinutes, now)) {
      result.push({
        id: note.id,
        source: 'note',
        title: note.title || note.content.slice(0, 30),
        content: note.content && note.title ? note.content.slice(0, 60) : '',
        dueTs: note.remindAt,
        notifyKey
      });
    }
  });

  const commute = settings && settings.commute;
  if (commute) {
    const d = new Date(now);
    const weekday = d.getDay();
    if (commute.days.includes(weekday)) {
      ['morning', 'evening'].forEach((slot) => {
        const config = commute[slot];
        if (!config || !config.enabled || !isValidTime(config.time)) return;
        const [h, m] = config.time.split(':').map(Number);
        const dueTs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0).getTime();
        const notifyKey = formatDate(now) + '-' + slot;
        if (commute.lastNotified[slot] === notifyKey) return;
        if (dueAlertWindow(dueTs, commute.advanceMinutes, now)) {
          result.push({
            id: 'commute-' + slot,
            slot,
            source: 'commute',
            title: config.title,
            content: config.note || (formatTime(dueTs) + ' 的通勤提醒'),
            dueTs,
            notifyKey
          });
        }
      });
    }
  }
  return result.sort((a, b) => a.dueTs - b.dueTs);
}

function shortTitle(text) {
  return String(text || '小记提醒').replace(/\s+/g, ' ').trim().slice(0, 30) || '小记提醒';
}

function buildPhoneCalendarEvent(note) {
  const startTime = Math.floor(Number(note.remindAt) / 1000);
  return {
    title: shortTitle(note.title || note.content),
    startTime,
    endTime: startTime + 30 * 60,
    allDay: false,
    description: '来自有记可循的本机提醒，详情请在小程序内查看（正文不写入日历）。',
    location: '',
    alarm: true,
    alarmOffset: Number(note.advanceMinutes || 0) * 60
  };
}

function nextWeekdayAt(weekday, timeStr, fromTs) {
  const [h, m] = timeStr.split(':').map(Number);
  const base = new Date(fromTs);
  let candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m, 0, 0);
  let delta = (weekday - candidate.getDay() + 7) % 7;
  candidate = new Date(candidate.getTime() + delta * 86400000);
  if (candidate.getTime() <= fromTs) {
    candidate = new Date(candidate.getTime() + 7 * 86400000);
  }
  return candidate.getTime();
}

function buildCommuteQueue(commute, slotName, fromTs = Date.now()) {
  const slot = commute[slotName];
  if (!slot || !slot.enabled || !isValidTime(slot.time)) return [];
  return commute.days.slice().sort().map((weekday) => {
    const occurrence = nextWeekdayAt(weekday, slot.time, fromTs);
    const startTime = Math.floor(occurrence / 1000);
    return {
      key: `${slotName}-${weekday}`,
      label: `每${weekdayShort(occurrence)} ${slot.time}`,
      params: {
        title: shortTitle(slot.title),
        startTime,
        endTime: startTime + 15 * 60,
        allDay: false,
        description: '有记可循 · 每周重复通勤提醒',
        location: '',
        alarm: true,
        alarmOffset: Number(commute.advanceMinutes || 0) * 60,
        repeatInterval: 'week'
      }
    };
  });
}

module.exports = {
  findDueReminders,
  buildPhoneCalendarEvent,
  nextWeekdayAt,
  buildCommuteQueue
};
