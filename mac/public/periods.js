// What a day, week, month, half year or year of history says: its bars, its headline
// and its figures. Only sums and words, nothing on screen. Period.swift on the iPhone
// works them out the same way, so change both together.

import { locale } from './locale.js';

export const RANGES = { day: 'Day', week: 'Week', month: 'Month', half: '6 months', year: 'Year' };
const DAY = 86_400_000;
const WEEKS = 26; // in half a year

// Days are dates like "2026-12-27", not moments, so all the sums are in UTC.
const time = (day) => Date.parse(day);
export const plus = (day, days) => new Date(time(day) + days * DAY).toISOString().slice(0, 10);
const monthStart = (day, months = 0) => {
  const date = new Date(time(day));
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1)).toISOString().slice(0, 10);
};
const monthEnd = (day) => plus(monthStart(day, 1), -1);
const monday = (day) => plus(day, -((new Date(time(day)).getUTCDay() + 6) % 7));
const earlier = (a, b) => (a < b ? a : b);
/** The date where you are. */
export const dateOf = (moment) => {
  const date = new Date(moment);
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())).toISOString().slice(0, 10);
};

/**
 * The first and last day to show for `day`. A week ends with it, and a month that isn't
 * over ends with today, or a new one would be almost empty.
 */
export function spanOf(range, day, today) {
  if (range === 'day') return { first: day, last: day };
  if (range === 'week') return { first: plus(day, -6), last: day };
  if (range === 'month') return monthEnd(day) < today ? { first: monthStart(day), last: monthEnd(day) } : { first: plus(today, -30), last: today };
  if (range === 'half') return { first: plus(monday(day), -7 * (WEEKS - 1)), last: plus(monday(day), 6) };
  return { first: monthStart(day, -11), last: monthEnd(day) };
}
/** The last day of the period before (-1) or after (1). */
export function step(range, day, by) {
  if (range === 'day') return plus(day, by);
  if (range === 'week') return plus(day, 7 * by);
  if (range === 'month') return monthEnd(monthStart(day, by));
  if (range === 'half') return plus(monday(day), 7 * WEEKS * by + 6);
  return monthEnd(monthStart(day, 12 * by));
}

const formatters = new Map();
const words = (options) => {
  const key = JSON.stringify(options);
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }));
  return formatters.get(key);
};
const number = new Intl.NumberFormat(locale);
const sum = (list) => list.reduce((total, n) => total + n, 0);

export function lengthOf(seconds) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return seconds > 0 ? `${Math.max(minutes, 1)} min` : '0 min';
  return minutes % 60 ? `${number.format(Math.floor(minutes / 60))} h ${minutes % 60} min` : `${number.format(minutes / 60)} h`;
}
// "6 AM" says it's a time, but "06" doesn't, so that needs its minutes.
const hourStyle = /^\d+$/.test(words({ hour: 'numeric' }).format(0)) ? { hour: '2-digit', minute: '2-digit' } : { hour: 'numeric' };
const hourName = (hour) => words(hourStyle).format(hour * 3_600_000);
const hoursName = (hour) => `${hourName(hour)} – ${hourName((hour + 1) % 24)}`;

function dayName(day, today) {
  if (day === today) return 'Today';
  if (day === plus(today, -1)) return 'Yesterday';
  return words({ weekday: 'long', day: 'numeric', month: 'long' }).format(time(day));
}
function spanName(range, { first, last }, today) {
  if (range === 'day') return dayName(first, today);
  if (range === 'month' && first === monthStart(last) && last === monthEnd(last)) return words({ month: 'long', year: 'numeric' }).format(time(first));
  const options = range === 'week' ? { day: 'numeric', month: 'long' } : range === 'half' || range === 'month' ? { day: 'numeric', month: 'short', year: 'numeric' } : { month: 'short', year: 'numeric' };
  // Half a year ends with this week, and nobody wants to read about days to come.
  return words(options).formatRange(time(first), time(range === 'half' ? earlier(last, today) : last));
}

/** The days, weeks or months that each get a bar. */
function parts(range, { first, last }, today) {
  const list = [];
  if (range === 'day') {
    for (let hour = 0; hour < 24; hour++) list.push({ hour, name: hoursName(hour), tick: hour % 6 ? '' : hourName(hour) });
  } else if (range === 'half') {
    for (let day = first; day <= last; day = plus(day, 7)) {
      const end = plus(day, 6);
      // Named where a month starts.
      const starts = end.slice(8) <= '07' && monthStart(end) <= today;
      list.push({ first: day, last: end, into: 'week', name: words({ day: 'numeric', month: 'long' }).formatRange(time(day), time(end)), tick: starts ? words({ month: 'short' }).format(time(end)) : '' });
    }
  } else if (range === 'year') {
    for (let day = first; day <= last; day = monthStart(day, 1)) {
      list.push({ first: day, last: monthEnd(day), into: 'month', name: words({ month: 'long', year: 'numeric' }).format(time(day)), tick: words({ month: 'short' }).format(time(day)), short: words({ month: 'narrow' }).format(time(day)) });
    }
  } else {
    for (let day = first; day <= last; day = plus(day, 1)) {
      const date = Number(day.slice(8));
      // Not the 29th, or it would touch the next 1.
      const tick = range === 'week' ? words({ weekday: 'short' }).format(time(day)) : [1, 8, 15, 22].includes(date) ? String(date) : '';
      list.push({ first: day, last: day, into: 'day', name: words({ weekday: 'long', day: 'numeric', month: 'long' }).format(time(day)), tick });
    }
  }
  return list;
}

/** Round numbers for the lines across the chart, at most four above zero. */
function linesFor(highest, sizes) {
  const size = sizes.find((it) => highest <= it * 4) ?? sizes.at(-1);
  const count = Math.max(1, Math.ceil(highest / size));
  return Array.from({ length: count }, (_, i) => size * (i + 1));
}
const STEP_SIZES = [1, 2, 3, 4, 5, 6].flatMap((power) => [1, 2, 2.5, 5].map((n) => n * 10 ** power)).filter((n) => n >= 25);
const TIME_SIZES = [5, 10, 15, 20, 30, 60, 120, 180, 300, 600, 1200, 3000].map((minutes) => minutes * 60);

/** Today isn't over, so averages leave it out unless it's all there is. */
const averageOf = (days, today) => {
  const finished = days.filter(([day]) => day !== today);
  const used = finished.length ? finished : days;
  return used.length ? Math.round(sum(used.map(([, steps]) => steps)) / used.length) : null;
};

/**
 * Everything to show for one period.
 * history: { days: { "2026-12-27": 8123 }, hours: { "2026-12-27": [24 counts] }, workouts: [{ kind, start, seconds, steps }] }
 */
export function periodOf(history, { metric, range, day, today }) {
  const span = spanOf(range, day, today);
  const within = (from, to) => (it) => it >= from && it <= to;
  const title = spanName(range, span, today);
  const all = Object.keys(history.days).concat(history.workouts.map((w) => dateOf(w.start)));
  const oldest = all.reduce(earlier, today);
  // The oldest period may only be there in part.
  const since = range !== 'day' && oldest > span.first && oldest <= span.last ? `, from ${words({ day: 'numeric', month: 'short' }).format(time(oldest))}` : '';
  const common = { range, span, title, since, canGoBack: span.first > oldest, canGoOn: span.last < today };
  return { ...common, ...(metric === 'steps' ? stepsIn : workoutsIn)(history, { range, span, today, within }) };
}

function stepsIn(history, { range, span, today, within }) {
  const days = Object.entries(history.days).filter(([day]) => within(span.first, span.last)(day));
  const hours = history.hours[span.first];
  const say = (value) => (value === null ? 'No steps' : `${number.format(value)} ${value === 1 ? 'step' : 'steps'}${range === 'half' || range === 'year' ? ' a day' : ''}`);
  const bars = parts(range, span, today).map((part) => {
    const value = range === 'day' ? (hours?.[part.hour] || null) : averageOf(days.filter(([day]) => within(part.first, part.last)(day)), today);
    return { ...part, value, text: say(value), figure: number.format(value ?? 0), unit: range === 'half' || range === 'year' ? 'steps a day' : 'steps' };
  });
  const total = sum(days.map(([, steps]) => steps));
  const best = days.reduce((top, it) => (it[1] > top[1] ? it : top), ['', 0]);
  const value = range === 'day' ? total : averageOf(days, today);
  // Each hour of the clock, over all these days together.
  const byHour = Array.from({ length: 24 }, (_, hour) => sum(days.map(([day]) => history.hours[day]?.[hour] ?? 0)));
  const most = Math.max(...byHour);
  const stats = [];
  if (days.length && range !== 'day') {
    stats.push({ name: 'Total', value: number.format(total) });
    stats.push({ name: 'Best day', value: number.format(best[1]), detail: words({ weekday: 'short', day: 'numeric', month: 'short' }).format(time(best[0])), day: best[0] });
  }
  if (most > 0) stats.push({ name: 'Busiest hour', value: hourName(byHour.indexOf(most)), detail: range === 'day' ? say(most) : '' });
  // Said out loud, or the average and the total wouldn't add up.
  const leavesOutToday = days.length > 1 && days.some(([day]) => day === today);
  return {
    bars, stats,
    value, figure: number.format(value ?? 0), unit: range === 'day' ? 'steps' : leavesOutToday ? 'steps a day, up to yesterday' : 'steps a day',
    lines: linesFor(Math.max(...bars.map((bar) => bar.value ?? 0)), STEP_SIZES).map((at) => ({ at, name: number.format(at) })),
    empty: !days.length ? 'No steps' : range === 'day' && !hours ? 'No hours for this day yet. They arrive when you open StepHum on your iPhone.' : '',
    rows: [],
  };
}

function workoutsIn(history, { range, span, today, within }) {
  const list = history.workouts.map((w) => ({ ...w, day: dateOf(w.start) })).filter((w) => within(span.first, span.last)(w.day));
  const timeOf = (some) => sum(some.map((w) => w.seconds));
  const bars = parts(range, span, today).map((part) => {
    const value = range === 'day' ? timeInHour(list, part.hour) : timeOf(list.filter((w) => within(part.first, part.last)(w.day)));
    return { ...part, value: value || null, text: value ? lengthOf(value) : 'No workouts', figure: lengthOf(value), unit: 'of workouts' };
  });
  const total = timeOf(list);
  const longest = list.reduce((top, w) => (w.seconds > (top?.seconds ?? 0) ? w : top), null);
  const stats = !list.length ? [] : [
    { name: 'Workouts', value: number.format(list.length) },
    { name: 'Longest', value: lengthOf(longest.seconds), detail: longest.kind, day: range === 'day' ? undefined : longest.day },
  ];
  return {
    bars, stats,
    value: total, figure: lengthOf(total), unit: 'of workouts',
    lines: linesFor(Math.max(...bars.map((bar) => bar.value ?? 0)), TIME_SIZES).map((at) => ({ at, name: lengthOf(at) })),
    empty: list.length ? '' : 'No workouts',
    rows: list.sort((a, b) => b.start - a.start).map((w) => ({
      kind: w.kind,
      day: w.day === today ? 'Today' : w.day === plus(today, -1) ? 'Yesterday' : words({ weekday: 'short', day: 'numeric', month: 'short' }).format(time(w.day)),
      at: new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(w.start),
      steps: w.steps ? `${number.format(w.steps)} steps` : '',
      length: lengthOf(w.seconds),
    })),
  };
}

/** Seconds of the workouts that fall in one hour of their day. */
function timeInHour(list, hour) {
  return Math.round(sum(list.map((w) => {
    const from = new Date(w.start);
    const begin = from.getHours() * 3600 + from.getMinutes() * 60 + from.getSeconds();
    return Math.max(0, Math.min(begin + w.seconds, (hour + 1) * 3600) - Math.max(begin, hour * 3600));
  })));
}
