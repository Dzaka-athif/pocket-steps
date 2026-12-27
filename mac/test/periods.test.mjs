import assert from 'node:assert/strict';
import { test } from 'node:test';
import { periodOf, plus, spanOf, step } from '../public/periods.js';

const today = '2026-12-27'; // a Sunday
const at = (day, hour, minute = 0) => new Date(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`).getTime();
const history = (over) => ({ days: {}, hours: {}, workouts: [], ...over });
const show = (over, metric, range, day = today) => periodOf(history(over), { metric, range, day, today });
const values = (period) => period.bars.map((bar) => bar.value ?? 0);

test('knows which days each range covers', () => {
  const days = (range, day = today) => { const { first, last } = spanOf(range, day); return [first, last]; };
  assert.deepEqual(days('day'), [today, today]);
  assert.deepEqual(days('week'), ['2026-12-21', today], 'Weeks start on Monday');
  assert.deepEqual(days('week', '2026-12-21'), ['2026-12-21', today]);
  assert.deepEqual(days('month', '2028-02-10'), ['2028-02-01', '2028-02-29']);
  assert.deepEqual(days('half'), ['2026-06-29', today]);
  assert.deepEqual(days('year'), ['2026-01-01', '2026-12-31']);
});

test('goes back and returns to where it was', () => {
  for (const range of ['day', 'week', 'month', 'half', 'year']) {
    const here = spanOf(range, today);
    const before = spanOf(range, step(range, today, -1));
    assert.equal(plus(before.last, 1) >= here.first, true, `${range} leaves no gap`);
    assert.equal(before.last < here.first, true, `${range} doesn't overlap`);
    assert.deepEqual(spanOf(range, step(range, before.last, 1)), here, range);
  }
});

test('averages leave out today, because it is not over', () => {
  const days = { '2026-12-25': 8000, '2026-12-26': 10000, [today]: 100 };
  assert.equal(show({ days }, 'steps', 'week').value, 9000);
  assert.equal(show({ days }, 'steps', 'year').bars.at(-1).value, 9000);
  assert.equal(show({ days: { [today]: 100 } }, 'steps', 'week').value, 100, 'Unless today is all there is');
});

test('gives a day its hours', () => {
  const hours = Array(24).fill(0).with(8, 500).with(23, 900);
  const day = show({ days: { [today]: 1400 }, hours: { [today]: hours } }, 'steps', 'day');
  assert.deepEqual(values(day), hours);
  assert.equal(day.value, 1400);
  assert.doesNotMatch(day.bars[23].name, /1970/);
  assert.match(show({ days: { [today]: 1400 } }, 'steps', 'day').empty, /hours/);
});

test('splits a workout over the hours it covers', () => {
  const workouts = [{ kind: 'Walk', start: at(today, 9, 40), seconds: 3600 }];
  const day = show({ workouts }, 'workouts', 'day');
  assert.deepEqual([day.bars[9].value, day.bars[10].value], [1200, 2400]);
  assert.equal(day.value, 3600);
});

test('has a bar for each part, and somewhere to go from it', () => {
  const days = { '2026-02-03': 4000, '2026-12-26': 10000 };
  const into = (range) => { const { bars } = show({ days }, 'steps', range); return [bars.length, bars[0].into]; };
  assert.deepEqual(into('week'), [7, 'day']);
  assert.deepEqual(into('month'), [31, 'day']);
  assert.deepEqual(into('half'), [26, 'week']);
  assert.deepEqual(into('year'), [12, 'month']);
});

test('stops at the oldest day and at today', () => {
  const days = { '2026-02-03': 4000, [today]: 10 };
  assert.deepEqual([show({ days }, 'steps', 'month').canGoBack, show({ days }, 'steps', 'month').canGoOn], [true, false]);
  const oldest = show({ days }, 'steps', 'month', '2026-02-28');
  assert.deepEqual([oldest.canGoBack, oldest.canGoOn], [false, true]);
});

test('the lines always reach above the tallest bar', () => {
  for (const steps of [1, 30, 999, 5001, 20001, 61000]) {
    const { lines } = show({ days: { '2026-12-26': steps } }, 'steps', 'week');
    assert.ok(lines.at(-1).at >= steps && lines.length <= 4, `${steps}`);
  }
});

test('says when the oldest period is only there in part', () => {
  const days = { '2026-12-10': 4000, '2026-12-26': 10 };
  assert.match(show({ days }, 'steps', 'month').since, /10/);
  assert.equal(show({ days }, 'steps', 'week').since, '');
});
