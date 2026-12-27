import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { connectPhone, newSecret, readLink } from '../phone.mjs';
import { startServer } from '../server.mjs';
import { applyMessage, parseMessage, startWalk } from '../walk.mjs';

const message = (over = {}) => ({
  type: 'update', session: 'walk-1', seq: 0, steps: 10, today: 100, cadence: 1.8,
  startedAt: 1000, sampleAt: 1000, background: false, ...over,
});

let server;
let logDir;
let phone;
before(async () => {
  logDir = await mkdtemp(path.join(os.tmpdir(), 'pocket-steps-'));
  server = await startServer({
    httpPort: 0, phonePort: 0, advertise: false, logDir, dataDir: path.join(logDir, 'data'), log() {},
  });
  const { fingerprint, code } = readLink(server.state().pairingLink);
  phone = { port: server.phonePort, fingerprint, secret: newSecret() };
  (await connectPhone({ ...phone, code })).socket.destroy();
});
after(async () => {
  await server.stop();
  await rm(logDir, { recursive: true });
});

const connect = () => connectPhone(phone);

test('tracks the longest gap, separately for the background', () => {
  let walk = startWalk(message(), 0);
  walk = applyMessage(walk, message({ seq: 0 }), 0);
  walk = applyMessage(walk, message({ seq: 1 }), 9000);
  walk = applyMessage(walk, message({ seq: 2, background: true }), 11000);
  walk = applyMessage(walk, message({ seq: 3, background: true, steps: 20 }), 15000);
  assert.equal(walk.longestGapMs, 9000);
  assert.equal(walk.longestBackgroundGapMs, 4000);
  assert.equal(walk.backgroundMs, 6000);
  assert.equal(walk.lastStepAt, 15000);
});

test('notices when messages arrive but new steps do not', () => {
  let walk = startWalk(message(), 0);
  walk = applyMessage(walk, message({ seq: 0, steps: 0 }), 0);
  walk = applyMessage(walk, message({ seq: 1, steps: 5 }), 20000);
  assert.equal(walk.longestStepGapMs, 0);
  for (let i = 1; i <= 5; i++) walk = applyMessage(walk, message({ seq: 1 + i, steps: 5 }), 20000 + i * 2000);
  walk = applyMessage(walk, message({ seq: 9, steps: 9 }), 32000);
  assert.equal(walk.longestStepGapMs, 12000);
});

test('ignores repeated and late messages', () => {
  let walk = applyMessage(startWalk(message(), 0), message({ seq: 5, steps: 50 }), 0);
  assert.equal(applyMessage(walk, message({ seq: 5, steps: 50 }), 1), null);
  assert.equal(applyMessage(walk, message({ seq: 4, steps: 40 }), 1), null);
});

test('rejects malformed messages', () => {
  assert.equal(parseMessage('not json'), null);
  assert.equal(parseMessage('null'), null);
  assert.equal(parseMessage(JSON.stringify(message({ session: '../../etc' }))), null);
  assert.equal(parseMessage(JSON.stringify(message({ steps: -1 }))), null);
  assert.equal(parseMessage(JSON.stringify(message({ steps: '5' }))), null);
  const past = (over) => parseMessage(JSON.stringify({ type: 'history', seq: 1, days: { '2026-12-26': 5000.4 }, ...over }));
  const run = { kind: 'Run', start: 1000, seconds: 60 };
  assert.deepEqual(past({}), { type: 'history', seq: 1, id: null, days: { '2026-12-26': 5000 }, hours: {}, workouts: null, walks: [] });
  assert.deepEqual(past({ workouts: [{ ...run, extra: 1 }] }).workouts, [run]);
  assert.equal(past({ days: { yesterday: 1 } }), null);
  assert.equal(past({ days: { '2026-12-26': -1 } }), null);
  assert.equal(past({ days: Object.fromEntries(Array.from({ length: 401 }, (_, i) => [`${2000 + i}-01-01`, i])) }), null);
  assert.equal(past({ workouts: [{ ...run, kind: 'x'.repeat(41) }] }), null);
  assert.equal(past({ workouts: [{ ...run, seconds: '60' }] }), null);
  assert.equal(past({ workouts: {} }), null);
  assert.deepEqual(past({ walks: [{ ...run, steps: 90.2 }] }).walks, [{ start: 1000, seconds: 60, steps: 90 }]);
  assert.equal(past({ walks: [run] }), null);
  const hours = Array(24).fill(1);
  assert.deepEqual(past({ hours: { '2026-12-26': hours } }).hours, { '2026-12-26': hours });
  assert.equal(past({ hours: { '2026-12-26': [1, 2] } }), null);
  assert.equal(past({ hours: { '2026-12-26': hours.with(3, -1) } }), null);
  assert.equal(past({ hours: { today: hours } }), null);
  assert.equal(parseMessage(JSON.stringify(message({ day: 'today' }))).day, null);
});

test('carries a walk across a reconnect and logs it', async () => {
  const first = await connect();
  assert.deepEqual(await first.send(message({ seq: 0 })), { ack: 0, history: true });
  const second = await connect();
  await second.send(message({ seq: 1, steps: 30 }));
  assert.equal(server.state().phoneConnected, true);
  assert.equal(server.state().walk.steps, 30);
  await second.send(message({ type: 'end', seq: 2, steps: 34 }));
  assert.equal(server.state().walk.ended, true);
  second.socket.destroy();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(server.state().phoneConnected, false);
  const csv = (await readFile(path.join(logDir, 'walk-1.csv'), 'utf8')).trim().split('\n');
  assert.equal(csv.length, 4);
});

test('ends a walk when the end message was lost', async () => {
  const { send, socket } = await connect();
  await send(message({ session: 'walk-2', seq: 1 }));
  assert.equal(server.state().walk.ended, false);
  await send({ type: 'ping', seq: 3 });
  assert.equal(server.state().walk.ended, true);
  socket.destroy();
});

test('a late ending corrects the count but never replaces a newer walk', async () => {
  const { socket, send } = await connect();
  await send(message({ session: 'late-1', startedAt: 5000, steps: 260 }));
  await send(message({ type: 'end', session: 'late-1', startedAt: 5000, seq: 1, steps: 760, endedAt: 9000 }));
  assert.equal(server.state().walk.steps, 760);
  assert.equal(server.state().walk.endedAt, 9000);
  // The time spent out of range isn't part of the walk.
  assert.ok(server.state().walk.longestGapMs < 1000);
  await send(message({ session: 'late-2', startedAt: 10000, seq: 2, steps: 5 }));
  await send(message({ type: 'end', session: 'late-1', startedAt: 5000, seq: 3, steps: 760, endedAt: 9000 }));
  assert.equal(server.state().walk.id, 'late-2');
  assert.equal(server.state().walk.ended, false);
  socket.destroy();
});

test('serves the page only to this Mac', async () => {
  const status = (host) =>
    new Promise((resolve) => {
      http.get({ port: server.httpPort, host: '127.0.0.1', headers: { host } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
    });
  assert.equal(await status('evil.example'), 403);
  assert.equal(await status(`localhost:${server.httpPort}`), 200);
});
