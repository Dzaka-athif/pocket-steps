import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGround } from '../public/ground.js';

const make = () => createGround(60, 120, 0.5, 0.16);
const most = (values) => values.reduce((top, value) => Math.max(top, Math.abs(value)), 0);

test('ground that is struck ripples outwards, then settles', () => {
  const ground = make();
  ground.strike(60, 10, 0.8, -16);
  ground.advance(0.1);
  assert.ok(ground.lift[10 * 120 + 60] < -0.2);
  assert.ok(Math.abs(ground.lift[30 * 120 + 60]) < 0.001, 'far ground has not felt it yet');
  ground.advance(12);
  assert.ok(ground.isResting());
});

test('ground being held goes to the finger', () => {
  const ground = make();
  for (let i = 0; i < 60; i++) ground.advance(1 / 60, { col: 60, row: 10, radius: 1, lift: 2 });
  assert.ok(Math.abs(ground.lift[10 * 120 + 60] - 2) < 0.15);
});

test('frantic striking with uneven frames never flies apart', () => {
  const ground = make();
  for (let i = 0; i < 600; i++) {
    ground.strike((i * 37) % 120, (i * 13) % 60, 0.6, i % 2 ? 16 : -16);
    ground.advance(i % 3 ? 0.008 : 0.05);
  }
  assert.ok(most(ground.lift) <= 4);
  assert.ok(ground.speed.every(Number.isFinite));
  ground.advance(20);
  assert.ok(ground.isResting());
});

test('walking brings ripples a row closer', () => {
  const ground = make();
  ground.lift[5 * 120 + 7] = 1;
  ground.approach();
  assert.equal(ground.lift[4 * 120 + 7], 1);
  assert.equal(most(ground.lift.slice(-120)), 0);
});

test('ground that was pulled can be pulled again at once, and soon settles', () => {
  const ground = make();
  const finger = { col: 60, row: 10, radius: 1, lift: 6 };
  const center = 10 * 120 + 60;
  const heights = [];
  for (let pull = 0; pull < 4; pull++) {
    for (let i = 0; i < 20; i++) ground.advance(1 / 60, finger);
    heights.push(ground.lift[center]);
    assert.ok(ground.pulled[center] > 0.9);
    for (let i = 0; i < 9; i++) ground.advance(1 / 60);
  }
  assert.ok(Math.min(...heights) > 4.8 && Math.max(...heights) - Math.min(...heights) < 0.1, `each goes as high: ${heights}`);
  ground.advance(3);
  assert.ok(most(ground.lift) < 0.2);
  for (let i = 0; i < 600; i++) ground.advance(1 / 60);
  assert.ok(ground.isResting());
});
