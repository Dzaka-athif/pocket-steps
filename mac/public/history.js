// The history view: a day, week, month, half year or year of steps or workouts, standing
// on the horizon. Point at a bar to read it, click it to go into it.
// The sums are in periods.js, and everything comes from this Mac's own files.

import { dateOf, periodOf, spanOf, step } from '/periods.js';
import { onView, viewNow } from '/views.js';

const $ = (id) => document.getElementById(id);
const REFRESH_MS = 10_000;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

let history = null;
let metric = 'steps';
let range = 'month';
let day = dateOf(Date.now()); // any day in the period on screen
let period = null;
let picked = null; // the bar being read
let drawn = ''; // what the bars were drawn from
let onGrow = () => {};

const set = (id, text) => {
  if ($(id).textContent !== text) $(id).textContent = text;
};
const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

/** The big figure, with its units smaller: "17,129" or "4 h 20 min". */
function writeFigure(text) {
  if ($('figure').dataset.text === text) return;
  $('figure').dataset.text = text;
  $('figure').replaceChildren(...text.split(/([a-z]+)/).filter(Boolean).map((part) => (/[a-z]/.test(part) ? make('small', '', part.trim()) : make('span', '', part.trim()))));
}

function headline() {
  const bar = picked === null ? null : period.bars[picked];
  writeFigure((bar ?? period).figure);
  set('figure-unit', (bar ?? period).unit);
  set('figure-when', bar ? (range === 'day' ? `${period.title}, ${bar.name}` : bar.name) : period.title);
  $('chart').classList.toggle('reading', Boolean(bar));
  for (const [i, column] of [...$('bars').children].entries()) column.classList.toggle('picked', i === picked);
}
function pick(index) {
  picked = index;
  headline();
}

function go(next) {
  if (next.metric) metric = next.metric;
  if (next.range) range = next.range;
  if (next.day) day = next.day;
  const today = dateOf(Date.now());
  if (day > today) day = today;
  picked = null;
  render(true);
}

function column(bar, highest, order) {
  const canOpen = Boolean(bar.into) && bar.value !== null;
  const it = make(canOpen ? 'button' : 'div', 'column');
  if (canOpen) it.type = 'button';
  else it.setAttribute('role', 'img');
  it.setAttribute('aria-label', `${bar.name}: ${bar.text}`);
  it.tabIndex = -1;
  const fill = make('i', '');
  fill.style.setProperty('--share', (bar.value ?? 0) / highest);
  fill.style.setProperty('--order', order);
  fill.hidden = bar.value === null;
  it.append(fill, make('b', '', bar.tick));
  return it;
}

function row({ kind, day: date, at, steps, length }) {
  const item = make('li', '');
  const what = make('p', '');
  what.append(make('strong', '', kind), make('span', '', [date, at, steps].filter(Boolean).join(' · ')));
  item.append(what, make('p', 'length', length));
  return item;
}

function render(isNew = false) {
  if (!history || viewNow() !== 'history') return;
  const today = dateOf(Date.now());
  period = periodOf(history, { metric, range, day, today });
  const isEmpty = !Object.keys(history.days).length && !history.workouts.length;
  $('history-view').classList.remove('unread');
  $('history-view').classList.toggle('nothing', isEmpty);
  $('history-view').classList.toggle('with-list', metric === 'workouts' && period.rows.length > 0);
  $('history-view').dataset.range = range;
  document.querySelector(`[name=metric][value=${metric}]`).checked = true;
  document.querySelector(`[name=range][value=${range}]`).checked = true;
  $('history-stats').replaceChildren(...(isEmpty ? [] : period.stats).map(([name, value, detail]) => {
    const it = make('div', '');
    const figure = make('dd', '', value);
    if (detail) figure.append(make('small', '', detail));
    it.append(make('dt', '', name), figure);
    return it;
  }));
  $('welcome').hidden = !isEmpty;
  $('earlier').disabled = !period.canGoBack;
  $('later').disabled = !period.canGoOn;

  // Rebuilt only when something changed, or a bar would vanish under the pointer.
  const looks = JSON.stringify([metric, period.span, period.bars, period.rows, period.lines, period.empty]);
  if (looks !== drawn) {
    drawn = looks;
    const focused = [...$('bars').children].indexOf(document.activeElement);
    const highest = period.lines.at(-1).at;
    $('bars').replaceChildren(...period.bars.map((bar, i) => column(bar, highest, i / period.bars.length)));
    $('bars').classList.toggle('growing', isNew && !reduced.matches);
    if (picked !== null && picked >= period.bars.length) picked = null;
    const start = period.bars.findLastIndex((bar) => bar.value !== null);
    if (start >= 0) $('bars').children[start].tabIndex = 0;
    if (focused >= 0) $('bars').children[Math.min(focused, period.bars.length - 1)].focus();
    $('lines').replaceChildren(...(period.empty ? [] : period.lines).map(({ at, name }) => {
      const line = make('span', '', name);
      line.style.setProperty('--share', at / highest);
      return line;
    }));
    $('workout-rows').replaceChildren(...period.rows.map(row));
    if (isNew) $('workout-list').scrollTop = 0;
  }
  set('chart-empty', isEmpty ? '' : period.empty);
  $('workout-list').hidden = metric !== 'workouts' || isEmpty || !period.rows.length;
  headline();
  // The hills and the sunrise grow with the steps being looked at.
  onGrow(isEmpty ? 0 : periodOf(history, { metric: 'steps', range, day, today }).value ?? 0);
}

async function refresh() {
  const answer = await fetch('/history').then((response) => (response.ok ? response.json() : null)).catch(() => null);
  set('history-problem', answer ? '' : history ? 'Couldn’t update this. It may be out of date.' : 'Couldn’t read your history. Trying again…');
  const isFirst = !history;
  if (answer) history = answer;
  render(isFirst);
}

/** `grow` is told how many steps the hills should stand for. */
export function startHistory(grow) {
  onGrow = grow;
  onView((view) => {
    picked = null;
    drawn = '';
    if (view !== 'history') return;
    render(true);
    refresh();
  });
}
setInterval(() => {
  if (viewNow() === 'history' && !document.hidden) refresh();
}, REFRESH_MS);
document.addEventListener('visibilitychange', () => {
  if (viewNow() === 'history' && !document.hidden) refresh();
});

for (const choice of document.querySelectorAll('[name=metric]')) choice.addEventListener('change', () => go({ metric: choice.value }));
for (const choice of document.querySelectorAll('[name=range]')) {
  choice.addEventListener('change', () => {
    // From July, "Week" should open a week in July.
    const { last } = spanOf(range, day);
    go({ range: choice.value, day: last });
  });
}
$('earlier').addEventListener('click', () => go({ day: step(range, day, -1) }));
$('later').addEventListener('click', () => go({ day: step(range, day, 1) }));

const columnOf = (target) => [...$('bars').children].indexOf(target.closest?.('.column'));
$('bars').addEventListener('pointerover', (event) => {
  const index = columnOf(event.target);
  if (index >= 0 && period?.bars[index].value !== null) pick(index);
  else pick(null);
});
$('bars').addEventListener('pointerleave', () => pick(null));
$('bars').addEventListener('focusin', (event) => {
  if (event.target.matches(':focus-visible')) pick(columnOf(event.target));
});
$('bars').addEventListener('focusout', () => pick(null));
$('bars').addEventListener('click', (event) => {
  const bar = period?.bars[columnOf(event.target)];
  if (!bar?.into || bar.value === null) return;
  const hadKeyboard = event.detail === 0;
  go({ range: bar.into, day: bar.last });
  if (hadKeyboard) $('bars').querySelector('[tabindex="0"]')?.focus();
});
$('bars').addEventListener('keydown', (event) => {
  const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!by) return;
  event.preventDefault();
  let index = columnOf(event.target) + by;
  while (period.bars[index]?.value === null) index += by;
  if (!period.bars[index]) return;
  for (const it of $('bars').children) it.tabIndex = -1;
  $('bars').children[index].tabIndex = 0;
  $('bars').children[index].focus();
});
