const WEEKDAYS_SHORT = ['日', '一', '二', '三', '四', '五', '六'];
const WEEKDAYS_FULL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const ADVANCE_OPTIONS = [
  { label: '准时', value: 0 },
  { label: '提前10分钟', value: 10 },
  { label: '提前30分钟', value: 30 },
  { label: '提前1小时', value: 60 },
  { label: '提前1天', value: 1440 }
];

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

function formatDate(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatTime(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatMonthDay(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function fromDateAndTime(dateStr, timeStr) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(String(timeStr || ''));
  if (!dateMatch || !timeMatch) return NaN;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]) - 1;
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (hour > 23 || minute > 59) return NaN;
  const result = new Date(year, month, day, hour, minute, 0, 0);
  if (result.getFullYear() !== year || result.getMonth() !== month || result.getDate() !== day) {
    return NaN;
  }
  return result.getTime();
}

function toDateAndTime(ts) {
  return { date: formatDate(ts), time: formatTime(ts) };
}

function isValidTime(timeStr) {
  if (!/^\d{2}:\d{2}$/.test(String(timeStr || ''))) return false;
  const [h, m] = timeStr.split(':').map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

function startOfDay(ts) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function addDays(ts, days) {
  return startOfDay(ts) + days * 24 * 60 * 60 * 1000;
}

function dayLabel(ts, now = Date.now()) {
  const targetDay = startOfDay(ts);
  const today = startOfDay(now);
  const diff = Math.round((targetDay - today) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  const d = new Date(ts);
  const yearPrefix = d.getFullYear() !== new Date(now).getFullYear() ? `${d.getFullYear()}年` : '';
  return `${yearPrefix}${d.getMonth() + 1}月${d.getDate()}日`;
}

function weekdayShort(ts) {
  return '周' + WEEKDAYS_SHORT[new Date(ts).getDay()];
}

function weekdayFull(ts) {
  return WEEKDAYS_FULL[new Date(ts).getDay()];
}

function formatHeaderDate(ts) {
  return `${formatMonthDay(ts)} · ${weekdayFull(ts)}`;
}

function greeting(ts) {
  const hour = new Date(ts).getHours();
  if (hour >= 5 && hour < 11) return '早上好，把小事轻轻记下';
  if (hour >= 11 && hour < 14) return '中午好，记得休息一下';
  if (hour >= 14 && hour < 18) return '下午好，慢慢来也很好';
  if (hour >= 18 && hour < 23) return '晚上好，今天辛苦了';
  return '夜深了，好梦也值得记下';
}

function advanceLabel(minutes) {
  const found = ADVANCE_OPTIONS.find((item) => item.value === Number(minutes));
  return found ? found.label : '准时';
}

function reminderText(remindAt, advanceMinutes, now = Date.now()) {
  if (!remindAt) return '';
  return `${dayLabel(remindAt, now)} ${formatTime(remindAt)}`;
}

module.exports = {
  WEEKDAYS_SHORT,
  WEEKDAYS_FULL,
  ADVANCE_OPTIONS,
  pad,
  formatDate,
  formatTime,
  formatMonthDay,
  fromDateAndTime,
  toDateAndTime,
  isValidTime,
  startOfDay,
  addDays,
  dayLabel,
  weekdayShort,
  weekdayFull,
  formatHeaderDate,
  greeting,
  advanceLabel,
  reminderText
};
