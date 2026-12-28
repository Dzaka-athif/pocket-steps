import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openLeaderboard } from '../leaderboard.mjs';
import { connectPhone, newSecret, readLink } from '../phone.mjs';
import { dateHere, startPretendDatabase } from '../pretend-database.mjs';
import { startServer } from '../server.mjs';

const MINUTE = 60_000;
const walkOf = (over = {}) => ({
  id: randomUUID(), steps: 100, today: 1100, day: '2026-12-27', startedAt: Date.now() - 5 * MINUTE, endedAt: null, ended: false, lastMessageAt: Date.now(), ...over,
});
const until = async (isDone) => {
  for (let i = 0; i < 200; i++) {
    if (isDone()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('Waited too long');
};

/** Runs with a pretend database and a folder of its own. */
async function withBoard(run, options = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pocket-steps-'));
  const database = await startPretendDatabase();
  const opened = [];
  const open = async (more = {}) => {
    const board = await openLeaderboard({ dir, project: database.project, sendEvery: 20, log() {}, ...options, ...more });
    opened.push(board);
    return board;
  };
  try {
    await run({ board: await open(), open, database, dir });
  } finally {
    for (const board of opened) await board.stop();
    await database.stop();
    await rm(dir, { recursive: true });
  }
}
const sent = (database) => database.requests.filter((r) => r.path.endsWith('/save_steps')).map((r) => r.body);

test('sends nothing before you join', () =>
  withBoard(async ({ board, database }) => {
    board.follow(walkOf());
    board.follow(walkOf({ ended: true, endedAt: Date.now() }));
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(await board.read(), { me: null });
    assert.equal(database.requests.length, 0);
  }));

test('joining sends the walk on screen, then only new messages', () =>
  withBoard(async ({ board, database, dir }) => {
    const walk = walkOf();
    board.follow(walk);
    await board.join('  Dza  k ');
    assert.equal((await board.read()).me.nickname, 'Dza k');
    assert.deepEqual(sent(database), [{ days: { '2026-12-27': 1100 }, live_steps: 100, live_since: new Date(walk.startedAt).toISOString() }]);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sent(database).length, 1, 'A phone that went quiet must not stay live');
    board.follow({ ...walk, steps: 120, today: 1120, lastMessageAt: walk.lastMessageAt + 1 });
    await until(() => sent(database).at(-1).live_steps === 120);
    assert.equal(database.days.get('2026-12-27'), 1120);
    assert.equal((await stat(path.join(dir, 'leaderboard.json'))).mode & 0o777, 0o600);
  }));

test('keeps the totals until they get through', () =>
  withBoard(async ({ board, database }) => {
    await board.join('Dza');
    database.breakWith(503);
    const walk = walkOf();
    board.addDays({ '2026-12-01': 8000, '2026-12-26': 5000 });
    board.follow(walk);
    await until(() => sent(database).length > 1);
    const ended = { ...walk, today: 1900, ended: true, endedAt: Date.now() };
    board.follow(ended);
    database.breakWith(null);
    await until(() => database.days.size === 3);
    assert.deepEqual(Object.fromEntries(database.days), { '2026-12-01': 8000, '2026-12-26': 5000, '2026-12-27': 1900 });
    assert.equal(sent(database).at(-1).live_steps, null, 'A finished walk must not stay live');
    // The phone keeps saying hello after a walk. That's nothing new.
    const before = database.requests.length;
    for (let i = 0; i < 4; i++) {
      board.follow(ended);
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(database.requests.length, before);
  }));

test('drops totals the rules refuse instead of sending them forever', () =>
  withBoard(async ({ board, database }) => {
    await board.join('Dza');
    database.breakWith(400);
    board.addDays({ '2026-12-26': 5000 });
    await until(() => sent(database).length === 1);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sent(database).length, 1);
    database.breakWith(null);
    board.addDays({ '2026-12-26': 6000 });
    await until(() => database.days.get('2026-12-26') === 6000);
  }));

test('follows you to another time zone', () => {
  let zone = 'Australia/Sydney';
  return withBoard(async ({ board, database }) => {
    await board.join('Dza');
    zone = 'Asia/Jakarta';
    await until(() => database.requests.some((r) => r.body.time_zone === 'Asia/Jakarta'));
  }, { timeZone: () => zone });
});

test('refuses bad input before it leaves the Mac', () =>
  withBoard(async ({ board, database }) => {
    await assert.rejects(board.join(' \u200b '), /Pick a nickname/);
    await assert.rejects(board.join('x'.repeat(25)), /24 characters/);
    await assert.rejects(board.join({}), /Pick a nickname/);
    await assert.rejects(board.join('0b1209e83bf546f5a25aa9e0'), /invite code/);
    assert.equal(database.requests.length, 0);
    await assert.rejects(board.join('sam'), /already has/);
    assert.deepEqual(await board.read(), { me: null });
    await board.join('Dza');
    await assert.rejects(board.joinGroup('../x'), /invite code/);
    await assert.rejects(board.joinGroup(`${'a'.repeat(25)}`), /invite code/);
    await assert.rejects(board.read({ period: 'year' }), /doesn’t exist/);
  }));

test('deleting yourself leaves nothing behind', () =>
  withBoard(async ({ board, database, dir }) => {
    await board.join('Dza');
    await board.deleteMe();
    assert.deepEqual(await board.read(), { me: null });
    await assert.rejects(stat(path.join(dir, 'leaderboard.json')));
    const before = database.requests.length;
    board.follow(walkOf());
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(database.requests.length, before);
  }));

test('passes on only this month and last month, and only after joining', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pocket-steps-'));
  const database = await startPretendDatabase();
  const server = await startServer({
    httpPort: 0, phonePort: 0, advertise: false, logDir: dir, dataDir: path.join(dir, 'data'), leaderboard: { project: database.project, sendEvery: 20 }, log() {},
  });
  const home = `http://localhost:${server.httpPort}`;
  const post = (action, body = {}) => fetch(`${home}/leaderboard/${action}`, { method: 'POST', headers: { origin: home }, body: JSON.stringify(body) });
  const { fingerprint, code } = readLink(server.state().pairingLink);
  const phone = await connectPhone({ port: server.phonePort, fingerprint, code, secret: newSecret() });
  const walk = { type: 'update', session: randomUUID(), steps: 40, startedAt: Date.now() - MINUTE, sampleAt: Date.now() };
  try {
    assert.deepEqual(await phone.send({ type: 'ping', seq: 1 }), { ack: 1, history: true });
    await phone.send({ ...walk, seq: 2, today: 3040, day: dateHere() });
    await phone.send({ type: 'history', seq: 3, days: { [dateHere(1)]: 7000, [dateHere()]: 3010, [dateHere(100)]: 9000 }, workouts: [] });
    assert.equal(server.state().walk.ended, false, 'Sending history must not end the walk');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(database.requests.length, 0);
    await post('join', { nickname: 'Dza' });
    await until(() => database.days.size === 2);
    assert.deepEqual(Object.fromEntries(database.days), { [dateHere(1)]: 7000, [dateHere()]: 3040 });
    // Just after midnight the phone has no count for the new day yet.
    await phone.send({ ...walk, seq: 5, steps: 44 });
    assert.deepEqual([server.state().walk.today, server.state().walk.day], [3040, dateHere()]);
    // Joining again after deleting brings the days back.
    await post('delete');
    assert.equal(database.days.size, 0);
    await post('join', { nickname: 'Dza' });
    await until(() => database.days.get(dateHere(1)) === 7000);
  } finally {
    phone.socket.destroy();
    await server.stop();
    await database.stop();
    await rm(dir, { recursive: true });
  }
});

test('only the page on this Mac can use it', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pocket-steps-'));
  const database = await startPretendDatabase();
  const server = await startServer({
    httpPort: 0, phonePort: 0, advertise: false, logDir: dir, dataDir: path.join(dir, 'data'), leaderboard: { project: database.project }, log() {},
  });
  const home = `http://localhost:${server.httpPort}`;
  const post = (action, body, origin = home) => fetch(`${home}/leaderboard/${action}`, { method: 'POST', headers: { origin }, body });
  try {
    assert.deepEqual(await (await fetch(`${home}/leaderboard`)).json(), { me: null });
    assert.equal((await post('join', '{"nickname":"Dza"}', 'https://example.com')).status, 403);
    assert.equal((await post('constructor', '{}')).status, 404);
    assert.equal((await fetch(`${home}/leaderboard/join`)).status, 404);
    assert.equal((await post('join', 'null')).status, 400);
    assert.equal((await post('join', 'x'.repeat(9000))).status, 400);
    assert.equal(database.requests.length, 0);
    assert.equal((await post('join', '{"nickname":"Dza"}')).status, 200);
    const board = await (await fetch(`${home}/leaderboard?period=week`)).json();
    assert.equal(board.rows.find((row) => row.isMe).nickname, 'Dza');
    assert.deepEqual(await (await fetch(`${home}/leaderboard?period=year`)).json(), { error: 'That board doesn’t exist.' });
  } finally {
    await server.stop();
    await database.stop();
    await rm(dir, { recursive: true });
  }
});

test('hides and reports people, and brings them back', () =>
  withBoard(async ({ board, database }) => {
    await board.join('Ana');
    const names = async () => (await board.read()).rows.map((row) => row.nickname);
    assert.ok((await names()).includes('Sam'));
    await board.hide('Sam');
    await board.report('Priya', 'steps');
    assert.deepEqual(database.requests.find((r) => r.path.endsWith('/report_person')).body, { nickname: 'Priya', reason: 'steps' });
    assert.ok(!(await names()).some((name) => name === 'Sam' || name === 'Priya'));
    assert.equal((await board.read()).hidden, 2);
    await assert.rejects(board.hide('Nobody'), /isn’t here/);
    await board.showEveryone();
    assert.ok((await names()).includes('Sam'));
    assert.equal((await board.read()).hidden, 0);
  }));

test('a pretend walk never reaches the leaderboard', () =>
  withBoard(async ({ board, database }) => {
    await board.join('Ana');
    const before = sent(database).length;
    board.follow(walkOf({ pretend: true, steps: 5000, today: null, day: null }));
    board.follow(walkOf({ pretend: true, steps: 5000, today: null, day: null, ended: true, endedAt: Date.now() }));
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sent(database).length, before);
  }));
