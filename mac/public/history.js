// The history panel: a year of steps and workouts, a month at a time.
// Everything in it comes from this Mac's own files.

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat();
// Days are dates, not moments, so they're read and shown without a time zone.
const format = (options) => new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' });
const [fullMonth, letter, dayName, dayAndMonth] = [
  { month: 'long', year: 'numeric' }, { month: 'narrow' }, { weekday: 'short', day: 'numeric' }, { day: 'numeric', month: 'long' },
].map(format);
const moment = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

let history = null;
let show = 'steps';
let month = null; // like "2026-12"

const set = (id, text) => {
  if ($(id).textContent !== text) $(id).textContent = text;
};
const two = (n) => String(n).padStart(2, '0');
const dateOf = (time) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};
const plural = (count, one, many) => `${number.format(count)} ${count === 1 ? one : many}`;
const sum = (list) => list.reduce((total, n) => total + n, 0);
const length = (seconds) => {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${Math.max(minutes, 1)} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
};

/** The months to show, oldest first, up to this one. */
function months(first) {
  const list = [];
  const now = new Date();
  const from = new Date(`${first}T00:00`);
  for (let date = new Date(from.getFullYear(), from.getMonth(), 1); date <= now; date.setMonth(date.getMonth() + 1)) {
    list.push(dateOf(date).slice(0, 7));
  }
  return list;
}

/** Steps: what each month and row says. Today isn't over, so it's left out of averages. */
function stepsView() {
  const today = dateOf(Date.now());
  const days = Object.entries(history.days).sort(([a], [b]) => (a < b ? 1 : -1));
  const finished = days.filter(([day]) => day !== today);
  const average = (list) => Math.round(sum(list.map(([, steps]) => steps)) / Math.max(list.length, 1));
  const best = days.reduce((top, day) => (day[1] > top[1] ? day : top), ['', 0]);
  // The phone's own sensor only knows a week.
  const isPartial = days.length <= 8;
  return {
    first: days.at(-1)?.[0],
    summary: !days.length ? '' : isPartial
      ? `${plural(average(finished), 'step', 'steps')} a day over the last ${plural(days.length, 'day', 'days')}.`
      : `${plural(sum(days.map(([, steps]) => steps)), 'step', 'steps')} in the past year, ${number.format(average(finished))} a day. Best day: ${number.format(best[1])} on ${dayAndMonth.format(new Date(best[0]))}.`,
    note: isPartial ? 'For the whole year, open Pocket Steps on your iPhone and tap “Allow steps and workouts from Health”.' : 'Only on your iPhone and this Mac.',
    empty: 'No steps yet. Open Pocket Steps on your iPhone.',
    names: ['Day', 'Steps'],
    of(key) {
      const list = days.filter(([day]) => day.startsWith(key));
      const done = list.filter(([day]) => day !== today);
      const value = average(done);
      return {
        value,
        text: done.length ? `${number.format(value)} steps a day` : 'Not a full day yet',
        rows: list.map(([day, steps]) => ({
          name: day === today ? 'Today' : dayName.format(new Date(day)), value: number.format(steps), share: steps / (best[1] || 1),
        })),
      };
    },
  };
}

/** Workouts: the same, with time instead of steps. */
function workoutsView() {
  const list = history.workouts.map((w) => ({ ...w, day: dateOf(w.start) }));
  const time = (some) => sum(some.map((w) => w.seconds));
  return {
    first: [list.at(-1)?.day, Object.keys(history.days).sort()[0]].filter(Boolean).sort()[0],
    summary: list.length ? `${plural(list.length, 'workout', 'workouts')} in the past year, ${length(time(list))} in all.` : '',
    note: 'From Health and Pocket Steps. Only on your iPhone and this Mac.',
    empty: 'No workouts yet. Walks you finish with Pocket Steps show up here. For the others, open the iPhone app and allow workouts from Health.',
    names: ['Workout', 'Time'],
    of(key) {
      const some = list.filter((w) => w.day.startsWith(key));
      return {
        value: time(some),
        text: some.length ? `${plural(some.length, 'workout', 'workouts')}, ${length(time(some))}` : 'No workouts',
        rows: some.map((w) => ({
          name: w.kind, detail: moment.format(w.start) + (w.steps ? `, ${plural(w.steps, 'step', 'steps')}` : ''), value: length(w.seconds),
        })),
      };
    },
  };
}

const monthDate = (key) => new Date(`${key}-01`);

function row({ name, detail, value, share }) {
  const line = document.createElement('tr');
  const head = document.createElement('th');
  head.scope = 'row';
  const text = document.createElement('span');
  text.textContent = name;
  head.append(text);
  if (detail) {
    const more = document.createElement('small');
    more.textContent = detail;
    head.append(more);
  }
  const middle = document.createElement('td');
  if (share !== undefined) {
    const bar = document.createElement('i');
    bar.style.setProperty('--share', share);
    middle.append(bar);
  }
  middle.setAttribute('aria-hidden', 'true');
  const end = document.createElement('td');
  end.className = 'value';
  end.textContent = value;
  line.append(head, middle, end);
  return line;
}

function render() {
  const view = show === 'steps' ? stepsView() : workoutsView();
  const isEmpty = !view.summary;
  set('history-summary', isEmpty ? view.empty : view.summary);
  set('history-note', isEmpty ? '' : view.note);
  $('months').hidden = isEmpty;
  $('history-list').hidden = isEmpty;
  set('month-hint', isEmpty ? '' : hint());
  if (isEmpty) return;

  const keys = months(view.first);
  if (!keys.includes(month)) month = keys.at(-1);
  const all = keys.map((key) => ({ key, ...view.of(key) }));
  const highest = Math.max(...all.map(({ value }) => value), 1);
  const hadFocus = $('months').contains(document.activeElement);
  $('months').replaceChildren($('months').firstElementChild, ...all.map(({ key, value, text }) => {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'month', value: key, checked: key === month });
    const says = `${fullMonth.format(monthDate(key))}: ${text}`;
    input.setAttribute('aria-label', says);
    input.addEventListener('change', () => {
      month = key;
      render();
      $('history-list').scrollTop = 0;
    });
    const bar = document.createElement('i');
    bar.style.setProperty('--share', value / highest);
    const under = document.createElement('b');
    under.textContent = letter.format(monthDate(key));
    label.append(input, bar, under);
    label.addEventListener('pointerenter', () => set('month-hint', says));
    label.addEventListener('pointerleave', () => set('month-hint', hint()));
    return label;
  }));
  if (hadFocus) $('months').querySelector(':checked').focus();

  const chosen = all.find(({ key }) => key === month);
  set('month-name', fullMonth.format(monthDate(month)));
  set('month-summary', chosen.text);
  set('what-name', view.names[0]);
  set('value-name', view.names[1]);
  $('history-rows').replaceChildren(...chosen.rows.map(row));
}
const hint = () => (show === 'steps' ? 'Average steps a day in each month' : 'Time spent in each month');

async function refresh() {
  const answer = await fetch('/history').then((response) => (response.ok ? response.json() : null)).catch(() => null);
  set('history-problem', answer ? '' : history ? 'Couldn’t update this. It may be out of date.' : 'Couldn’t read your history. Try again.');
  if (answer) history = answer;
  if (history) render();
}

for (const choice of document.querySelectorAll('[name=show]')) {
  choice.addEventListener('change', () => {
    show = choice.value;
    if (history) render();
    $('history-list').scrollTop = 0;
  });
}
$('history').addEventListener('toggle', (event) => {
  if (event.newState === 'open') refresh();
});
