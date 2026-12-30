// The past year: steps for each day and hour, and workouts, as the iPhone sends them.
// Runs on the Mac (history.mjs) and in the browser (web/source.js).
//   { days: { '2026-12-27': 8123 }, hours: { '2026-12-27': [24 counts] }, workouts: [{ kind, start, seconds }] }

/** The date here, like "2026-12-27". */
export const dateOf = (time) => {
  const date = new Date(time);
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};
export const yearAgo = () => {
  const date = new Date();
  return new Date(date.getFullYear() - 1, date.getMonth(), date.getDate()).getTime();
};
const since = (first, days) => Object.fromEntries(Object.entries(days).filter(([day]) => day >= first));

export const emptyYear = () => ({ days: {}, hours: {}, workouts: [] });

/** Adds what the phone sent. `workouts` is null when it couldn't read them, and sometimes empty. */
export function addToYear(saved, { days, hours = {}, workouts }) {
  const first = dateOf(yearAgo());
  const all = { ...saved.days };
  const byHour = { ...saved.hours };
  // While the phone is locked it only knows its own steps, so never go down.
  for (const [day, steps] of Object.entries(days)) {
    if (hours[day] && (steps >= (all[day] ?? 0) || !byHour[day])) byHour[day] = hours[day];
    all[day] = Math.max(all[day] ?? 0, steps);
  }
  return {
    days: since(first, all),
    hours: since(first, byHour),
    workouts: workouts?.length ? workouts : saved.workouts,
    sentAt: Date.now(),
  };
}

/** The days a leaderboard can show: this month and last month. */
export function recentDays(saved) {
  const now = new Date();
  return since(dateOf(new Date(now.getFullYear(), now.getMonth() - 1, 1)), saved.days);
}

/** Steps so far today and when they were counted, like { steps: 8123, at: 1798592400000 }. From whichever
    knows more: the day the phone sent or the walk on the page. Null until one of them is about today. */
export function stepsToday(saved, current) {
  const today = dateOf(Date.now());
  const counts = [];
  // A year saved before these times were kept has none.
  if (saved.sentAt && Number.isFinite(saved.days[today])) counts.push({ steps: saved.days[today], at: saved.sentAt });
  if (current?.day === today && Number.isFinite(current.today)) counts.push({ steps: current.today, at: current.lastMessageAt });
  if (!counts.length) return null;
  return { steps: Math.max(...counts.map((it) => it.steps)), at: Math.max(...counts.map((it) => it.at)) };
}

/** Everything to show. `current` is the walk on the page, and `walks` the ones counted by StepHum. */
export function wholeYear(saved, current, walks) {
  const days = { ...saved.days };
  const hours = { ...saved.hours };
  if (current?.day && current.today !== null) {
    const { day } = current;
    days[day] = Math.max(days[day] ?? 0, current.today);
    // Steps since the phone last sent its hours belong to the hour they arrived in.
    const counts = [...(hours[day] ?? Array(24).fill(0))];
    const missing = days[day] - counts.reduce((total, n) => total + n, 0);
    if (current.lastStepAt && missing > 0) counts[new Date(current.lastStepAt).getHours()] += missing;
    hours[day] = counts;
  }
  const recorded = walks
    .filter((walk) => walk.steps > 0 && walk.start >= yearAgo())
    .map(({ start, seconds, steps }) => ({ kind: 'Walk', start, seconds, steps }));
  // A watch or another app may have recorded the same walk. Ours knows the steps.
  const others = saved.workouts.filter((w) => w.kind !== 'Walk' || !recorded.some((walk) => isSame(walk, w)));
  return { days, hours, workouts: [...others, ...recorded].sort((a, b) => b.start - a.start) };
}

/** Two recordings of one walk: they share at least half of the shorter one. */
const isSame = (a, b) => {
  const shared = Math.min(a.start + a.seconds * 1000, b.start + b.seconds * 1000) - Math.max(a.start, b.start);
  return shared > 0 && shared >= Math.min(a.seconds, b.seconds) * 500;
};
