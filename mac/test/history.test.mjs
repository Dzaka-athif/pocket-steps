import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { dateOf, openHistory } from '../history.mjs';
import { connectPhone, newSecret, readLink } from '../phone.mjs';
import { startPretendDatabase } from '../pretend-database.mjs';
import { startServer } from '../server.mjs';
import { stepsToday } from '../year.mjs';

const DAY = 86_400_000;
const ago = (days) => dateOf(new Date().setHours(12) - days * DAY);
const hours = (some) => Array.from({ length: 24 }, (_, hour) => some[hour] ?? 0);
const HEADER = 'received_at,seq,steps,today,app_in_background,ms_since_last_message,ms_since_step_was_counted\n';

async function withHistory(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pocket-steps-'));
  const logDir = path.join(dir, 'logs');
  await mkdir(logDir);
  const open = () => openHistory({ dir: path.join(dir, 'data'), logDir });
  try {
    await run({ history: await open(), open, logDir, file: path.join(dir, 'data', 'history.json') });
  } finally {
    await rm(dir, { recursive: true });
  }
}

test('keeps a year, across a restart, readable only by you', () =>
  withHistory(async ({ history, open, file }) => {
    const run = { kind: 'Run', start: Date.now() - 3 * DAY, seconds: 1800 };
    await history.keep({ days: { [ago(0)]: 900, [ago(1)]: 5000, [ago(300)]: 7000, [ago(400)]: 9000 }, workouts: [run] });
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const again = await open();
    assert.deepEqual(again.today(null), history.today(null));
    assert.equal(again.today(null).steps, 900);
    const { days, workouts } = await again.read(null);
    assert.deepEqual(days, { [ago(0)]: 900, [ago(1)]: 5000, [ago(300)]: 7000 });
    assert.deepEqual(workouts, [run]);
  }));

test('a locked phone, which knows less, takes nothing away', () =>
  withHistory(async ({ history }) => {
    const run = { kind: 'Run', start: Date.now() - 3 * DAY, seconds: 1800 };
    await history.keep({ days: { [ago(1)]: 9000, [ago(200)]: 7000 }, workouts: [run] });
    await history.keep({ days: { [ago(1)]: 6000 }, workouts: null });
    assert.deepEqual(await history.read(null), { days: { [ago(1)]: 9000, [ago(200)]: 7000 }, hours: {}, workouts: [run] });
    await history.keep({ days: {}, workouts: [] });
    assert.deepEqual((await history.read(null)).workouts, [run], 'Health sometimes answers with nothing');
    const walk = { kind: 'Walk', start: Date.now() - 2 * DAY, seconds: 600 };
    await history.keep({ days: {}, workouts: [walk] });
    assert.deepEqual((await history.read(null)).workouts, [walk], 'A workout deleted in Health should go');
  }));

test('today is the higher of the phone’s day and the walk’s, and never another day’s', () => {
  const days = (steps, sentAt = 20) => ({ days: { [ago(1)]: 9000, ...(steps && { [ago(0)]: steps }) }, sentAt });
  const walk = (day, today, lastMessageAt = 10) => ({ day, today, lastMessageAt });
  assert.deepEqual(stepsToday(days(4200), walk(ago(0), 4000)), { steps: 4200, at: 20 });
  assert.deepEqual(stepsToday(days(3900), walk(ago(0), 4000)), { steps: 4000, at: 20 }, 'Asked again, and nothing new');
  assert.deepEqual(stepsToday(days(3900), walk(ago(0), 4000, 30)), { steps: 4000, at: 30 });
  assert.deepEqual(stepsToday(days(), walk(ago(0), 4000)), { steps: 4000, at: 10 });
  assert.deepEqual(stepsToday(days(300), walk(ago(1), 9500, 30)), { steps: 300, at: 20 });
  assert.equal(stepsToday({ days: { [ago(0)]: 300 } }, null), null, 'Nobody knows when that was');
  assert.equal(stepsToday(days(), walk(ago(1), 9500)), null);
  assert.equal(stepsToday(days(), walk(null, null)), null);
  assert.equal(stepsToday(days(), null), null);
});

test('only shares days a leaderboard can show', () =>
  withHistory(async ({ history }) => {
    await history.keep({ days: { [ago(0)]: 1, [ago(100)]: 2 }, workouts: null });
    assert.deepEqual(history.recentDays(), { [ago(0)]: 1 });
  }));

test('lists finished walks from the logs, and today as it grows', () =>
  withHistory(async ({ history, logDir }) => {
    const start = Date.now() - 2 * DAY;
    const at = (seconds) => new Date(start + seconds * 1000).toISOString();
    // The ending arrived two hours late, but the last step was counted after 10 minutes.
    await writeFile(path.join(logDir, 'done.csv'), `${HEADER}${at(0)},1,0,,false,0,\n${at(60)},2,100,,true,2000,0\n${at(7800)},3,900,,true,0,7200000\n`);
    await writeFile(path.join(logDir, 'empty.csv'), HEADER);
    await writeFile(path.join(logDir, 'still.csv'), `${HEADER}${at(0)},1,0,,false,0,\n`);
    await writeFile(path.join(logDir, 'now.csv'), `${HEADER}${at(9000)},1,50,,false,0,0\n`);
    await history.keep({ days: { [ago(0)]: 4000 }, hours: { [ago(0)]: hours({ 8: 4000 }) }, workouts: null });
    const walk = { id: 'now', ended: false, day: ago(0), today: 4200, lastStepAt: new Date().setHours(9, 30) };
    const first = await history.read(walk);
    assert.deepEqual(first, { days: { [ago(0)]: 4200 }, hours: { [ago(0)]: hours({ 8: 4000, 9: 200 }) }, workouts: [{ kind: 'Walk', start, seconds: 600, steps: 900 }] });
    assert.equal((await history.read({ ...walk, ended: true })).workouts.length, 2);
  }));

test('shows a walk once when a watch recorded it too', () =>
  withHistory(async ({ history, logDir }) => {
    const start = Date.now() - 2 * DAY;
    const at = (seconds) => new Date(start + seconds * 1000).toISOString();
    await writeFile(path.join(logDir, 'done.csv'), `${HEADER}${at(0)},1,0,,false,0,\n${at(1800)},2,3000,,true,0,0\n`);
    const watch = { kind: 'Walk', start: start + 60_000, seconds: 1700 };
    const later = { kind: 'Walk', start: start + 7_200_000, seconds: 1700 };
    const yoga = { kind: 'Yoga', start, seconds: 1800 };
    await history.keep({ days: {}, workouts: [watch, later, yoga] });
    const { workouts } = await history.read(null);
    assert.deepEqual(new Set(workouts), new Set([later, yoga, { kind: 'Walk', start, seconds: 1800, steps: 3000 }]));
  }));

test('keeps the hours that go with the higher count', () =>
  withHistory(async ({ history }) => {
    await history.keep({ days: { [ago(1)]: 900 }, hours: { [ago(1)]: hours({ 7: 900 }) }, workouts: null });
    await history.keep({ days: { [ago(1)]: 500 }, hours: { [ago(1)]: hours({ 7: 500 }) }, workouts: null });
    assert.deepEqual((await history.read(null)).hours[ago(1)], hours({ 7: 900 }));
  }));

test('belongs to the paired iPhone, and only this Mac can read it', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pocket-steps-'));
  const database = await startPretendDatabase();
  const server = await startServer({
    httpPort: 0, phonePort: 0, advertise: false, logDir: path.join(dir, 'logs'), dataDir: path.join(dir, 'data'), leaderboard: { project: database.project }, log() {},
  });
  const home = `http://localhost:${server.httpPort}`;
  const days = async () => (await (await fetch(`${home}/history`)).json()).days;
  const pair = async () => {
    const { fingerprint, code } = readLink(server.state().pairingLink);
    return connectPhone({ port: server.phonePort, fingerprint, code, secret: newSecret() });
  };
  let phone;
  try {
    phone = await pair();
    // As long as the longest one a phone sends.
    const workouts = Array.from({ length: 1000 }, (_, i) => ({ kind: 'Strength training', start: Date.now() - i * 60_000, seconds: 3600 }));
    const year = Object.fromEntries(Array.from({ length: 366 }, (_, i) => [ago(i), 12345]));
    const byHour = Object.fromEntries(Object.keys(year).map((day) => [day, Array(24).fill(12345)]));
    assert.deepEqual(await phone.send({ type: 'history', seq: 1, days: year, hours: byHour, workouts }), { ack: 1, history: true });
    assert.ok(Object.keys(await days()).length >= 365);
    const status = await new Promise((resolve) => {
      http.get({ port: server.httpPort, host: '127.0.0.1', path: '/history', headers: { host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
    });
    assert.equal(status, 403);
    assert.equal(database.requests.length, 0, 'History must not go online by itself');

    // Another iPhone starts with nothing.
    await fetch(`${home}/pair`, { method: 'POST', headers: { origin: home } });
    phone.socket.destroy();
    phone = await pair();
    assert.deepEqual(await days(), {});
    await phone.send({ type: 'history', seq: 1, days: { [ago(1)]: 5 } });
    phone.send({ type: 'forget', seq: 2 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(await days(), {});
    await assert.rejects(readFile(path.join(dir, 'data', 'history.json')));
  } finally {
    phone?.socket.destroy();
    await server.stop();
    await database.stop();
    await rm(dir, { recursive: true });
  }
});
