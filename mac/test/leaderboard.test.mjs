import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openLeaderboard } from '../leaderboard.mjs';
import { startPretendDatabase } from '../pretend-database.mjs';
import { startServer } from '../server.mjs';

const MINUTE = 60_000;
const walkOf = (over = {}) => ({
  id: randomUUID(), steps: 100, startedAt: Date.now() - 5 * MINUTE, endedAt: null, ended: false, lastMessageAt: Date.now(), ...over,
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
const sent = (database) => database.requests.filter((r) => r.path.endsWith('/save_walk')).map((r) => r.body);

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
    assert.deepEqual(sent(database).map((w) => w.steps), [100]);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(sent(database).length, 1, 'A phone that went quiet must not stay live');
    board.follow({ ...walk, steps: 120, lastMessageAt: walk.lastMessageAt + 1 });
    await until(() => sent(database).at(-1).steps === 120);
    assert.equal((await stat(path.join(dir, 'leaderboard.json'))).mode & 0o777, 0o600);
  }));

test('keeps a finished walk until it gets through, even across a restart', () =>
  withBoard(async ({ board, open, database, dir }) => {
    await board.join('Dza');
    database.breakWith(503);
    const walk = walkOf({ steps: 900, ended: true, endedAt: Date.now() });
    board.follow(walk);
    board.follow(walk);
    await until(() => sent(database).length > 1);
    await board.stop();
    assert.equal(JSON.parse(await readFile(path.join(dir, 'leaderboard.json'), 'utf8')).unsent.length, 1);
    database.breakWith(null);
    await open();
    await until(() => database.walks.size === 1);
    assert.equal([...database.walks.values()][0].steps, 900);
  }));

test('sends a finished walk before the next one', () =>
  withBoard(async ({ board, database }) => {
    await board.join('Dza');
    database.breakWith(503);
    const first = walkOf({ ended: true, endedAt: Date.now() });
    const second = walkOf({ startedAt: Date.now() });
    board.follow(first);
    board.follow(second);
    await until(() => sent(database).length > 0);
    database.breakWith(null);
    await until(() => database.walks.size === 2);
    assert.deepEqual([...database.walks.keys()], [first.id, second.id]);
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
    assert.equal(database.requests.length, 0);
    await assert.rejects(board.join('sam'), /already has/);
    assert.deepEqual(await board.read(), { me: null });
    await board.join('Dza');
    await assert.rejects(board.joinGroup('../x'), /invite code/);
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
