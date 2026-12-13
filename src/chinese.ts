// Chinese date / weekday / period formatting helpers.
// The device clock already uses the device's own timezone, so we read
// local time straight from `new Date()` — no utcOffset math needed.

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

const CN_DIGITS = ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

/**
 * Chinese numeral for a day-of-month or month number.
 *   1  -> "一"
 *  10  -> "十"
 *  15  -> "十五"
 *  20  -> "二十"
 *  23  -> "二十三"
 *  31  -> "三十一"
 * 100+  -> falls back to Arabic digits (only months up to 12 occur in practice).
 */
export function chineseNumber(n: number): string {
  if (n <= 0 || n >= 100) return String(n);
  if (n < 10) return CN_DIGITS[n];
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  const tensPart = tens === 1 ? "十" : `${CN_DIGITS[tens]}十`;
  return ones === 0 ? tensPart : `${tensPart}${CN_DIGITS[ones]}`;
}

/** "2026年12月13日" — year in Arabic digits keeps it short on the LED strip. */
export function formatChineseDate(d: Date): string {
  return `${d.getFullYear()}年${chineseNumber(d.getMonth() + 1)}月${chineseNumber(d.getDate())}日`;
}

/** "星期六" / "星期三" */
export function formatChineseWeekday(d: Date): string {
  return WEEKDAYS[d.getDay()];
}

/** "上午" / "下午" / "凌晨" / "中午" / "深夜" */
export function formatDayPeriod(d: Date): string {
  const h = d.getHours();
  if (h < 5) return "深夜";
  if (h < 9) return "早上";
  if (h < 12) return "上午";
  if (h < 14) return "中午";
  if (h < 18) return "下午";
  if (h < 23) return "晚上";
  return "深夜";
}

/** "14:32" — Arabic digits keep the clock legible at 72px width. */
export function formatClock(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
