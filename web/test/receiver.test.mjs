import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterEach, test } from 'node:test';
import { dateHere, pretendYear, startPretendDatabase } from '../../mac/pretend-database.mjs';
import { openReceiver } from './receiver-for-node.mjs';
import { fromBase64URL, isPageOf, newPair } from '../link.js';
import { openPretendPhone } from '../pretend-phone.mjs';

/** Stands in for Supabase Realtime: passes messages on, and remembers what it saw. */
function pretendRealtime() {
  const sockets = new Set();
  const seen = [];
  const it = { seen, isOff: false, hangUp: () => [...sockets].forEach((s) => s.close()) };
  it.Socket = class {
    readyState = 0;
    joined = new Set();
    constructor() {
      setTimeout(() => {
        if (it.isOff) return this.close();
        this.readyState = 1;
        sockets.add(this);
        this.onopen?.();
      });
    }
    send(data) {
      const { topic, event, payload, ref } = JSON.parse(data);
      const answer = (m, to = this) => setTimeout(() => to.readyState === 1 && to.onmessage?.({ data: JSON.stringify(m) }));
      if (event === 'broadcast') {
        seen.push({ topic, box: payload.payload.b });
        for (const other of sockets) if (other !== this && other.joined.has(topic)) answer({ topic, event, payload, ref: null }, other);
        return;
      }
      if (event === 'phx_join') this.joined.add(topic);
      if (event === 'phx_leave') this.joined.delete(topic);
      answer({ topic, event: 'phx_reply', payload: { status: 'ok', response: {} }, ref });
      if (event === 'phx_leave') answer({ topic, event: 'phx_close', payload: {}, ref: 'old' });
    }
    close() {
      sockets.delete(this);
      if (this.readyState === 3) return;
      this.readyState = 3;
      setTimeout(() => this.onclose?.());
    }
  };
  return it;
}
const memoryStore = () => {
  const kept = new Map();
  return { kept, get: async (n) => structuredClone(kept.get(n)), set: async (n, v) => void kept.set(n, structuredClone(v)), remove: async (n) => void kept.delete(n) };
};

const cleanups = [];
afterEach(async () => {
  for (const run of cleanups.splice(0).reverse()) await run();
});
async function setup() {
  const relay = pretendRealtime();
  const database = await startPretendDatabase();
  cleanups.push(() => database.stop());
  const openPage = async (store = memoryStore(), more = {}) => {
    const page = { store, state: null, isUp: null };
    page.receiver = await openReceiver({
      project: database.project, store, Socket: relay.Socket,
      onState: (state) => (page.state = structuredClone(state)), onUp: () => (page.isUp = true), onDown: () => (page.isUp = false), ...more,
    });
    const timer = setInterval(() => page.receiver.tick(), 20);
    cleanups.push(() => { clearInterval(timer); return page.receiver.stop(); });
    return page;
  };
  const openPhone = async (more) => {
    const phone = await openPretendPhone({ project: database.project, Socket: relay.Socket, ...more });
    cleanups.push(() => phone.stop());
    return phone;
  };
  return { relay, database, openPage, openPhone };
}
const walkOf = (over = {}) => ({ type: 'update', session: randomUUID(), steps: 100, today: 4000, day: dateHere(), cadence: 1.7, startedAt: Date.now() - 60_000, sampleAt: Date.now(), background: true, ...over });
const joinedAs = async (page) => (await page.receiver.readBoard({ period: 'today' })).me;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

test('pairs by code, then shows the walk', async () => {
  const { relay, openPage, openPhone } = await setup();
  const page = await openPage();
  assert.equal(page.state.paired, false);
  assert.match(page.state.pairingLink, /^pocketsteps:\/\/pair\?v=2&k=[\w-]{43}$/);
  const phone = await openPhone();
  await phone.pair(page.state.pairingLink);
  assert.equal(page.state.paired, false, 'not before the iPhone proves it has the key');
  const walk = walkOf();
  await phone.send(walk);
  await phone.until(() => page.state.walk?.steps === 100);
  assert.equal(page.state.paired, true);
  assert.equal(page.state.pairingLink, null);
  assert.equal(page.state.phoneConnected, true);
  await phone.until(() => phone.heard.some((m) => m?.type === 'here'));
  await phone.send({ ...walk, type: 'end', steps: 120, endedAt: Date.now() });
  await phone.until(() => page.state.walk.ended);
  assert.equal(page.state.walk.steps, 120);
  assert.equal(page.state.today.steps, 4000);
  // Steps from the rest of the day count too, once the iPhone sends them.
  await phone.send({ type: 'history', id: 'day', days: { [dateHere()]: 4300 }, hours: {}, workouts: [], walks: [] });
  await phone.until(() => page.state.today.steps === 4300);
  // Supabase never sees anything readable.
  for (const { topic, box } of relay.seen) {
    assert.match(topic, /^realtime:[0-9a-f]{32}$/);
    assert.doesNotMatch(Buffer.from(box, 'base64url').toString('latin1'), /steps|session|hello|key/);
  }
});

test('a photo of the code can’t open the line afterwards', async () => {
  const { openPage, openPhone } = await setup();
  const page = await openPage();
  const code = page.state.pairingLink;
  const phone = await openPhone();
  await phone.pair(code);
  await phone.send(walkOf());
  await phone.until(() => page.state.paired);
  const stranger = await openPhone();
  await assert.rejects(stranger.pair(code), /didn’t answer/);
  assert.equal(page.state.walk.steps, 100);
});

test('ignores repeats, forgeries and anything not from the iPhone', async () => {
  const { openPage, openPhone, relay } = await setup();
  const page = await openPage();
  const phone = await openPhone();
  await phone.pair(page.state.pairingLink);
  const old = walkOf({ steps: 9000 });
  const box = await phone.send(old);
  await phone.until(() => page.state.walk?.steps === 9000);
  const later = walkOf({ steps: 5, startedAt: Date.now() });
  await phone.send(later);
  await phone.until(() => page.state.walk.steps === 5);
  await phone.send(null, box); // the old walk again
  await phone.send(null, box.slice(0, -4) + 'AAAA');
  await phone.send(null, 'not even base64 !');
  // What the page itself said, sent back to it.
  await phone.send(null, relay.seen.findLast((it) => it.topic.endsWith(phone.keys.channel)).box);
  await wait(60);
  assert.equal(page.state.walk.steps, 5);
  // Also after opening the page again.
  const again = await openPage(page.store);
  await phone.until(() => again.receiver && again.state.paired);
  await wait(60);
  await phone.send(null, box);
  await wait(60);
  assert.equal(again.state.walk.steps, 5);
});

test('remembers the iPhone, the walk and the year after closing the page', async () => {
  const { openPage, openPhone } = await setup();
  const page = await openPage();
  const phone = await openPhone();
  await phone.pair(page.state.pairingLink);
  await phone.send(walkOf());
  const year = pretendYear();
  const walks = [{ kind: 'Walk', start: Date.now() - 86_400_000, seconds: 600, steps: 999 }];
  await phone.send({ type: 'history', id: 'one', ...year, walks });
  await phone.until(() => phone.heard.some((m) => m?.history === 'one'));
  const again = await openPage(page.store);
  assert.equal(again.state.paired, true);
  assert.equal(again.state.walk.steps, 100);
  const read = await again.receiver.readHistory();
  assert.equal(Object.keys(read.days).length, 366);
  assert.equal(read.days[dateHere(3)], year.days[dateHere(3)]);
  assert.ok(read.workouts.some((w) => w.steps === 999));
  // Keys can be used but not read out.
  await assert.rejects(crypto.subtle.exportKey('raw', page.store.kept.get('link').fromPhone));
});

test('comes back by itself, and only mentions longer breaks', async () => {
  const { relay, openPage, openPhone } = await setup();
  let skew = 0;
  const page = await openPage(memoryStore(), { now: () => Date.now() + skew });
  const phone = await openPhone();
  await phone.pair(page.state.pairingLink);
  const walk = walkOf();
  await phone.send(walk);
  await phone.until(() => page.state.walk);
  relay.isOff = true;
  relay.hangUp();
  await wait(60);
  assert.equal(page.isUp, true);
  skew += 6000;
  await phone.until(() => page.isUp === false);
  relay.isOff = false;
  skew += 20_000;
  await phone.until(() => page.isUp && phone.line.isUp);
  await phone.send({ ...walk, steps: 300 });
  await phone.until(() => page.state.walk.steps === 300);
});

test('pairing another iPhone replaces the first and clears its history', async () => {
  const { openPage, openPhone } = await setup();
  const page = await openPage();
  const first = await openPhone();
  await first.pair(page.state.pairingLink);
  await first.send(walkOf());
  await first.send({ type: 'history', id: 'one', ...pretendYear(), walks: [] });
  await first.until(() => first.heard.some((m) => m?.history === 'one'));
  await page.receiver.startPairing();
  assert.equal(page.state.paired, true);
  const second = await openPhone();
  await second.pair(page.state.pairingLink);
  await second.send({ type: 'ping' });
  await second.until(() => first.heard.some((m) => m?.type === 'forget'));
  await second.until(() => page.state.pairingLink === null);
  assert.equal(page.state.walk, null);
  assert.deepEqual((await page.receiver.readHistory()).days, {});
  await first.send(walkOf({ steps: 777 }));
  await wait(60);
  assert.equal(page.state.walk, null);
  // The iPhone forgets the page: it offers a code again.
  await second.send({ type: 'forget' });
  await second.until(() => page.state.pairingLink);
  assert.equal(page.state.paired, false);
  assert.equal(page.store.kept.has('link'), false);
});

test('sends steps to the leaderboard only after joining', async () => {
  const { openPage, openPhone } = await setup();
  const page = await openPage();
  const phone = await openPhone();
  await phone.pair(page.state.pairingLink);
  await phone.send(walkOf());
  await phone.until(() => page.state.walk);
  assert.deepEqual(await page.receiver.readBoard({ period: 'today' }), { me: null });
  await page.receiver.changeBoard('join', { nickname: 'Ana' });
  const board = await page.receiver.readBoard({ period: 'today' });
  assert.equal(board.me.nickname, 'Ana');
  assert.equal(board.rows.find((row) => row.isMe).steps, 4000);
  await assert.rejects(page.receiver.changeBoard('join', { nickname: ' ' }), /Pick a nickname/);
  assert.equal((await (await openPage(page.store)).receiver.readBoard({ period: 'today' })).me.nickname, 'Ana');
});

test('pairs the same iPhone again on the first scan, with two tabs open', async () => {
  const { openPage, openPhone } = await setup();
  const store = memoryStore();
  const tabs = [];
  const share = (at) => ({ tell: (what) => tabs.forEach((tab, i) => i !== at && setTimeout(() => tab.receiver.reload(what))) });
  tabs.push(await openPage(store, share(0)));
  tabs.push(await openPage(store, share(1)));
  const phone = await openPhone();
  for (const at of [0, 1]) {
    await tabs[at].receiver.startPairing();
    await phone.pair(tabs[at].state.pairingLink);
    await phone.send(walkOf({ steps: 100 + at }));
    await phone.until(() => tabs.every((tab) => tab.state.paired && !tab.state.pairingLink));
    await phone.send(walkOf({ steps: 200 + at }));
    await phone.until(() => tabs.every((tab) => tab.state.walk?.steps === 200 + at));
    assert.equal(store.kept.get('link').channel, phone.keys.channel);
  }
});

test('disconnecting on the page clears everything the iPhone sent', async () => {
  const { openPage, openPhone } = await setup();
  const page = await openPage();
  const phone = await openPhone();
  await phone.pair(page.state.pairingLink);
  await phone.send(walkOf());
  await phone.send({ type: 'history', id: 'one', ...pretendYear(), walks: [] });
  await phone.until(() => phone.heard.some((m) => m?.history === 'one'));
  await page.receiver.disconnect();
  await phone.until(() => phone.heard.some((m) => m?.type === 'forget'));
  assert.deepEqual([...page.store.kept.keys()], []);
  assert.equal(page.state.walk, null);
  assert.ok(page.state.pairingLink);
});

test('nobody who only sees the code can pose as the page', async () => {
  const { openPage } = await setup();
  const page = await openPage();
  const code = fromBase64URL(new URL(page.state.pairingLink).searchParams.get('k'));
  assert.equal(code.length, 32);
  assert.equal(await isPageOf(code, (await newPair()).open), false);
});

test('someone else’s steps wait until they say whose they are', async () => {
  const { openPage, openPhone } = await setup();
  const page = await openPage();
  const ana = await openPhone({ id: 'ana' });
  await ana.pair(page.state.pairingLink);
  await ana.send(walkOf());
  await ana.until(() => page.state.walk);
  await page.receiver.changeBoard('join', { nickname: 'Ana' });
  await page.receiver.startPairing();
  const other = await openPhone({ id: 'other' });
  await other.pair(page.state.pairingLink);
  await other.send(walkOf({ today: 23456 }));
  await other.until(() => page.state.walk?.today === 23456);
  assert.equal((await joinedAs(page)).isPaused, true);
  const mine = async () => (await page.receiver.readBoard({ period: 'today' })).rows.find((row) => row.isMe).steps;
  await page.receiver.changeBoard('join', { nickname: 'Ana B' }); // also sends what's waiting
  assert.equal(await mine(), 4000);
  await page.receiver.changeBoard('keep');
  assert.equal(await mine(), 23456);
  assert.equal((await joinedAs(page)).isPaused, false);
  // The same iPhone again is fine without asking.
  await page.receiver.startPairing();
  await other.pair(page.state.pairingLink);
  await other.send(walkOf());
  await other.until(() => page.state.walk);
  assert.equal((await joinedAs(page)).isPaused, false);
});

test('two tabs are one person on the leaderboard', async () => {
  const { openPage } = await setup();
  const store = memoryStore();
  const first = await openPage(store);
  const second = await openPage(store); // still offers to join
  await first.receiver.changeBoard('join', { nickname: 'Ana' });
  await second.receiver.changeBoard('join', { nickname: 'Ana again' });
  assert.equal((await joinedAs(first)).nickname, 'Ana again');
  assert.equal((await joinedAs(second)).nickname, 'Ana again');
});

test('a hidden tab without an iPhone lets go, and shows a new code when you’re back', async () => {
  const { openPage, openPhone } = await setup();
  let skew = 0;
  let isHidden = true;
  const page = await openPage(memoryStore(), { now: () => Date.now() + skew, isHidden: () => isHidden });
  const phone = await openPhone();
  const old = page.state.pairingLink;
  skew += 6 * 60_000;
  await phone.until(() => page.state.pairingLink === null);
  skew += 60_000;
  await wait(60);
  assert.equal(page.isUp, true);
  isHidden = false;
  await phone.until(() => page.state.pairingLink);
  assert.notEqual(page.state.pairingLink, old);
  await phone.pair(page.state.pairingLink);
  await phone.send(walkOf());
  await phone.until(() => page.state.walk);
});

test('answers the iPhone only as often as it needs, and says when nobody is looking', async () => {
  const { openPage, openPhone } = await setup();
  let skew = 0;
  let isHidden = false;
  const page = await openPage(memoryStore(), { now: () => Date.now() + skew, isHidden: () => isHidden });
  const phone = await openPhone();
  await phone.pair(page.state.pairingLink);
  const walk = walkOf();
  const answers = () => phone.heard.filter((m) => m?.type === 'here');
  const send = async (steps, after) => {
    skew += after;
    await phone.send({ ...walk, steps, quiet: 60 });
    await phone.until(() => page.state.walk?.steps === steps);
    await wait(40);
  };
  await send(100, 0);
  const first = answers().length;
  assert.equal(answers().at(-1).away, false);
  for (let steps = 101; steps <= 106; steps++) await send(steps, 2600);
  assert.equal(answers().length, first, 'answered sooner than every 20 seconds');
  await send(110, 6000);
  assert.equal(answers().length, first + 1);
  assert.ok(page.state.walk.longestStepGapMs >= 5900);

  // Behind another tab for a while, steps come every 10 seconds. That isn't a wait worth reporting.
  isHidden = true;
  for (let steps = 120; steps <= 180; steps += 10) await send(steps, 10_000);
  assert.equal(answers().at(-1).away, true);
  const longest = page.state.walk.longestStepGapMs;
  await send(200, 20_000);
  assert.equal(page.state.walk.longestStepGapMs, longest);

  // Coming back asks for the count straight away.
  const before = answers().length;
  isHidden = false;
  page.receiver.hurry();
  await phone.until(() => answers().length > before);
  assert.equal(answers().at(-1).away, false);
});
