// The history view: a day, week, month, half year or year of steps or workouts, standing
// on the horizon. Point at a bar to read it, click it to go into it.
// The sums are in periods.js, and everything stays on this computer.

import { dateOf, periodOf, spanOf, step } from './periods.js';
import { readHistory } from './source.js';
import { onView, viewNow } from './views.js';

const $ = (id) => document.getElementById(id);
const REFRESH_MS = 10_000;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

let history = null;
let metric = 'steps';
let range = 'month';
let day = null; // any day in the period on screen, or null to stay with today
let period = null;
let picked = null; // the bar being read
let drawn = ''; // what the bars were drawn from
let tops = null; // how tall they were, so the next ones can grow from there
let trail = []; // the periods this one was opened from: { name, range, day }
let isPushed = false; // the browser's Back leads to the last of them
let still = null; // where the pointer was when a bar was opened
let isTouch = false; // a finger can't point, so its first tap reads a bar and the second opens it
let isQuiet = false; // the page is moving the focus, not a person
let onGrow = () => {};

const set = (id, text) => {
  if ($(id).textContent !== text) $(id).textContent = text;
};
const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

/** The big figure, with its units smaller: "17,129" or "4 h 20 min". */
function writeFigure(text) {
  if ($('figure').dataset.text === text) return;
  $('figure').dataset.text = text;
  $('figure').classList.toggle('one', text.startsWith('1'));
  $('figure').replaceChildren(...text.split(/([a-z]+)/).filter(Boolean).map((part) => (/[a-z]/.test(part) ? make('small', '', part.trim()) : make('span', '', part.trim()))));
}

function headline() {
  const bar = picked === null ? null : period.bars[picked];
  writeFigure((bar ?? period).figure);
  set('figure-unit', (bar ?? period).unit);
  set('figure-when', bar ? (range === 'day' ? `${period.title}, ${bar.name}` : bar.name) : period.title + period.since);
  $('chart').classList.toggle('reading', Boolean(bar));
  for (const [i, column] of [...$('bars').children].entries()) column.classList.toggle('picked', i === picked);
}
function pick(index) {
  if (index === picked) return;
  picked = index;
  headline();
}

function go(next) {
  if (next.metric) metric = next.metric;
  if (next.range) range = next.range;
  if (next.day) day = next.day < dateOf(Date.now()) ? next.day : null;
  picked = null;
  render(true);
  window.history.replaceState(here(), '');
}
/** What the browser remembers, so Back returns to the same period. */
const here = () => ({ metric, range, day, trail, isPushed });
/** Goes into a bar or a day. Back, Escape and the button come out again. */
function open(next) {
  window.history.replaceState(here(), '');
  trail = [...trail, { name: period.title, range, day }];
  isPushed = true;
  window.history.pushState(null, '');
  go(next);
}
function restore() {
  const past = window.history.state;
  if (past?.range) ({ metric, range, day, trail, isPushed } = past);
  else isPushed = false; // came by the menu, so still where you left it
}
/** Shows an earlier period again, with the keyboard on the bar you had opened. */
function comeOut(change) {
  const opened = period?.span.last;
  const hadFocus = document.activeElement?.closest('#bars, #back');
  picked = null;
  change();
  const index = period?.bars.findIndex((bar) => bar.value !== null && bar.first <= opened && opened <= bar.last) ?? -1;
  if (index < 0) {
    if (hadFocus) focusQuietly($('bars').querySelector('[tabindex="0"]'));
    return;
  }
  for (const [i, it] of [...$('bars').children].entries()) it.tabIndex = i === index ? 0 : -1;
  focusQuietly($('bars').children[index]);
}
function focusQuietly(element) {
  isQuiet = true;
  element?.focus({ preventScroll: true });
  isQuiet = false;
}
let isLeaving = false; // until the browser has gone back, or a second Back would leave History
function goBack() {
  if (isLeaving) return;
  if (isPushed) {
    isLeaving = true;
    return window.history.back();
  }
  const { range: to, day: when } = trail.at(-1);
  trail = trail.slice(0, -1);
  comeOut(() => go({ range: to, day: when ?? dateOf(Date.now()) }));
}
/** Back to now. */
function goToday(next = {}) {
  trail = [];
  isPushed = false;
  go({ ...next, day: dateOf(Date.now()) });
}

/** New things come in gently. */
function arrive(...elements) {
  if (reduced.matches) return;
  for (const it of elements) it.animate([{ opacity: 0, transform: 'translateY(0.5rem)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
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
  const tick = make('b', '', bar.tick);
  if (bar.short) tick.dataset.short = bar.short;
  it.append(fill, tick);
  return it;
}

/** A figure at the bottom. The ones that belong to a day open it. */
function stat({ name, value, detail, day: date }) {
  const it = make('div', '');
  const figure = make('dd', '');
  const inside = date ? make('button', '') : figure;
  if (date) {
    inside.type = 'button';
    inside.addEventListener('click', () => {
      open({ range: 'day', day: date });
      focusQuietly($('back'));
    });
    figure.append(inside);
  }
  inside.append(value);
  if (detail) inside.append(make('small', '', detail));
  it.append(make('dt', '', name), figure);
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
  const shownDay = day ?? today;
  period = periodOf(history, { metric, range, day: shownDay, today });
  const isEmpty = !Object.keys(history.days).length && !history.workouts.length;
  $('history-view').classList.remove('unread');
  $('history-view').classList.toggle('nothing', isEmpty);
  $('history-view').classList.toggle('with-list', metric === 'workouts' && !isEmpty);
  $('history-view').dataset.range = range;
  document.querySelector(`[name=metric][value=${metric}]`).checked = true;
  document.querySelector(`[name=range][value=${range}]`).checked = true;
  const stats = isEmpty ? [] : period.stats;
  if ($('history-stats').dataset.shown !== JSON.stringify(stats)) {
    const wasOn = $('history-stats').contains(document.activeElement);
    $('history-stats').dataset.shown = JSON.stringify(stats);
    $('history-stats').replaceChildren(...stats.map(stat));
    if (wasOn) $('history-stats').querySelector('button')?.focus();
  }
  $('welcome').hidden = !isEmpty;
  $('back').hidden = !trail.length || isEmpty;
  if (trail.length) set('back-to', ` to ${trail.at(-1).name}`);
  // The keyboard mustn't be left on a button that has just turned off.
  const pagers = [[$('earlier'), period.canGoBack, $('later')], [$('later'), period.canGoOn, $('earlier')]];
  const focusedPager = pagers.find(([button]) => button === document.activeElement);
  for (const [button, isOn] of pagers) button.disabled = !isOn;
  if (focusedPager && !focusedPager[1]) focusedPager[2].focus();

  // Rebuilt only when something changed, or a bar would vanish under the pointer.
  const looks = JSON.stringify([metric, period.span, period.bars, period.rows, period.lines, period.empty]);
  if (looks !== drawn) {
    drawn = looks;
    const focused = [...$('bars').children].indexOf(document.activeElement);
    const highest = period.lines.at(-1).at;
    $('bars').replaceChildren(...period.bars.map((bar, i) => column(bar, highest, i / period.bars.length)));
    // From Steps to Workouts it's the same days, so each bar moves from where it was.
    const shares = period.bars.map((bar) => (bar.value ?? 0) / highest);
    const isSame = tops?.key === `${range} ${period.span.first}`;
    if (isSame) for (const [i, it] of [...$('bars').children].entries()) it.firstChild.style.setProperty('--from', shares[i] ? tops.shares[i] / shares[i] : 0);
    tops = { key: `${range} ${period.span.first}`, shares };
    $('bars').classList.toggle('growing', isNew && !reduced.matches);
    if (picked !== null && picked >= period.bars.length) picked = null;
    const start = period.bars.findLastIndex((bar) => bar.value !== null);
    if (start >= 0) $('bars').children[start].tabIndex = 0;
    if (focused >= 0 && !isNew) $('bars').children[Math.min(focused, period.bars.length - 1)].focus();
    $('lines').replaceChildren(...(period.empty ? [] : period.lines).map(({ at, name }) => {
      const line = make('span', '', name);
      line.style.setProperty('--share', at / highest);
      return line;
    }));
    $('workout-rows').replaceChildren(...period.rows.map(row));
    if (isNew) {
      $('workout-list').scrollTop = 0;
      arrive($('figure'), $('history-stats'), $('workout-rows'));
    }
  }
  set('chart-empty', isEmpty || metric === 'workouts' ? '' : period.empty);
  set('no-workouts', metric === 'workouts' ? period.empty : '');
  $('workout-list').hidden = metric !== 'workouts' || isEmpty;
  headline();
  // The hills and the sunrise grow with the steps being looked at.
  onGrow(isEmpty ? 0 : periodOf(history, { metric: 'steps', range, day: shownDay, today }).value ?? 0);
}

async function refresh() {
  const answer = await readHistory();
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
    tops = null;
    if (view !== 'history') return;
    restore();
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
addEventListener('popstate', () => {
  isLeaving = false;
  if (location.hash !== '#history' || viewNow() !== 'history') return;
  // Only the period comes back. Steps or Workouts stays as you left it.
  const chosen = metric;
  comeOut(() => {
    restore();
    metric = chosen;
    render(true);
  });
});
$('back').addEventListener('click', goBack);
// Choosing what's already chosen goes to now.
$('past').addEventListener('click', (event) => {
  if (viewNow() !== 'history' || !history || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  goToday();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && viewNow() === 'history' && trail.length && !document.querySelector(':popover-open')) goBack();
});
for (const choice of document.querySelectorAll('[name=range]')) {
  choice.addEventListener('click', () => {
    if (choice.value === range && (day !== null || trail.length)) goToday();
  });
  choice.addEventListener('change', () => {
    // From July, "Week" should open a week in July.
    const today = dateOf(Date.now());
    const { last } = spanOf(range, day ?? today, today);
    trail = [];
    isPushed = false;
    go({ range: choice.value, day: last });
  });
}
$('earlier').addEventListener('click', () => go({ day: step(range, day ?? dateOf(Date.now()), -1) }));
$('later').addEventListener('click', () => go({ day: step(range, day ?? dateOf(Date.now()), 1) }));

const columnOf = (target) => [...$('bars').children].indexOf(target.closest?.('.column'));
function read(event) {
  if (event.pointerType === 'touch') return;
  // After opening a bar, another one is under the pointer. Nobody asked for that one yet.
  if (still && Math.hypot(event.clientX - still.x, event.clientY - still.y) < 8) return;
  still = null;
  const index = columnOf(event.target);
  if (index >= 0 && period?.bars[index]?.value !== null) pick(index);
  else pick(null);
}
$('bars').addEventListener('pointerover', read);
$('bars').addEventListener('pointermove', read);
$('bars').addEventListener('pointerleave', (event) => event.pointerType === 'touch' || pick(null));
document.addEventListener('pointerdown', (event) => {
  isTouch = event.pointerType === 'touch';
  if (isTouch && period && !event.target.closest?.('#bars')) pick(null);
});
$('bars').addEventListener('focusin', (event) => {
  if (!isQuiet && event.target.matches(':focus-visible')) pick(columnOf(event.target));
});
$('bars').addEventListener('focusout', () => pick(null));
$('bars').addEventListener('click', (event) => {
  const bar = period?.bars[columnOf(event.target)];
  const hadKeyboard = event.detail === 0;
  if (isTouch && !hadKeyboard && period && picked !== columnOf(event.target)) return pick(bar?.value == null ? null : columnOf(event.target));
  if (!bar?.into || bar.value === null) return;
  still = hadKeyboard ? null : { x: event.clientX, y: event.clientY };
  open({ range: bar.into, day: bar.last });
  if (!hadKeyboard) return;
  focusQuietly($('bars').querySelector('[tabindex="0"]'));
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
