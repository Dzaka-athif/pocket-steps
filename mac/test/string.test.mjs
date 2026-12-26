import assert from 'node:assert/strict';
import test from 'node:test';
import { createString } from '../public/string.js';

const tallest = (string) => {
  let most = 0;
  for (let i = 0; i < string.points; i++) most = Math.max(most, Math.abs(string.at(i * 6)));
  return most;
};
// Real screens never deliver perfectly even frames.
const frames = [1 / 60, 1 / 120, 0.0213, 0.05, 0.0071, 1 / 61];

test('a struck line stays on screen and settles, however uneven the frames are', () => {
  for (const points of [66, 215, 430]) {
    const string = createString(points);
    string.strike(150, 1100);
    let peak = 0;
    for (let time = 0, i = 0; time < 6; i++) {
      const seconds = frames[i % frames.length];
      string.advance(seconds);
      time += seconds;
      peak = Math.max(peak, tallest(string));
    }
    assert.ok(peak > 10 && peak < 110, `peak was ${peak}`);
    assert.ok(string.isResting(), `still ${tallest(string)} from rest`);
  }
});

test('a held line follows the pointer, then settles when let go', () => {
  const string = createString(215);
  for (let i = 0; i < 60; i++) string.advance(frames[i % frames.length], { x: 600, reach: 80 });
  assert.ok(Math.abs(string.at(600) - 80) < 6, `held at ${string.at(600)}`);
  for (let i = 0; i < 400; i++) string.advance(frames[i % frames.length]);
  assert.ok(string.isResting());
});

test('a pluck stops the line carrying the wave, which then comes back', () => {
  const string = createString(68);
  assert.equal(string.slackAt(200), 0);
  string.strike(200, 1300);
  for (let i = 0; i < 18; i++) string.advance(1 / 60);
  assert.ok(string.slackAt(200) > 0.8, `only ${string.slackAt(200)} slack after a pluck`);
  for (let i = 0; i < 240; i++) string.advance(1 / 60);
  assert.ok(string.slackAt(200) < 0.15, `still ${string.slackAt(200)} slack after 4 seconds`);
});
