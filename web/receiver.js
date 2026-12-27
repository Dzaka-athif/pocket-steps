// Does in the browser what mac/server.mjs does on a Mac: pairs with one iPhone, follows its
// walk, and keeps the past year and the leaderboard up to date. source.js connects it to the page.

import { openBoards, Refusal } from './boards.js';
import { agree, codeKeys, fromBase64URL, newPair, openLine, pairingLink, seal, toBase64URL, unseal } from './link.js';
import { applyMessage, parseMessage, startWalk } from './walk.js';
import { addToYear, emptyYear, recentDays, wholeYear } from './year.js';

const CODE_MS = 5 * 60_000;
const QUIET_MS = 15_000; // the iPhone says something at least every 5 seconds while it hears this page
const HERE_MS = 5000;
const OLD_WALK_MS = 12 * 60 * 60_000;
const PERIODIC_MS = 2000;
const PATIENCE_MS = 5000; // a short break in the connection isn't worth mentioning

/**
 * `store` remembers things in this browser, `tell` lets other tabs know something changed.
 * Call `tick` about once a second.
 */
export async function openReceiver({ project, store, onState, onUp, onDown, tell = () => {}, alone, Socket, now = Date.now, log = () => {} }) {
  let link = (await store.get('link')) ?? null; // { channel, fromPhone, fromPage }
  let year = (await store.get('year')) ?? { ...emptyYear(), walks: [], id: '' };
  let walk = (await store.get('walk')) ?? null;
  if (walk && now() - walk.lastMessageAt > OLD_WALK_MS) walk = null;
  let lastSeq = (await store.get('seq')) ?? 0; // the newest message from this iPhone
  let sent = 0;
  let code = null; // { secret, keys, pair, until, joining: Map }
  let heardAt = 0;
  let saidAt = 0;
  let publishedAt = 0;
  let handling = Promise.resolve();
  const repeats = new Set();

  const boards = await openBoards({
    project,
    alone,
    log,
    store: { load: () => store.get('account'), save: (account) => (account ? store.set('account', account) : store.remove('account')) },
    every(run, ms) {
      const it = { run, ms, at: now() };
      repeats.add(it);
      return () => repeats.delete(it);
    },
  });

  let downSince = now(); // null while connected
  let saysDown = false;
  const line = openLine({
    project, Socket, now,
    onChange(isUp) {
      downSince = isUp ? null : now();
      if (isUp && saysDown) onUp();
      if (isUp) saysDown = false;
    },
  });
  onUp();
  /** One at a time and in order, although unsealing takes a moment. */
  const inOrder = (run) => (handling = handling.then(run).catch((error) => log(`Dropped a message: ${error.message}`)));

  const isConnected = () => link !== null && now() - heardAt < QUIET_MS;
  const publish = () => {
    publishedAt = now();
    onState({
      phoneConnected: isConnected(),
      walk,
      paired: link !== null,
      hasLeaderboard: true,
      hasHistory: true,
      pairingLink: code && pairingLink(code.secret),
    });
  };
  /** Several tabs may talk to the same iPhone, so numbers come from the clock. */
  const next = () => (sent = Math.max(sent + 1, now()));
  const say = async (keys, message) => line.send(keys.channel, await seal(keys.fromPage, { ...message, seq: next() }));
  const sayHere = () => {
    saidAt = now();
    return say(link, { type: 'here', history: year.id, last: lastSeq });
  };

  // ---- Pairing

  const showCode = async () => {
    hideCode();
    const secret = crypto.getRandomValues(new Uint8Array(32));
    const [keys, pair] = await Promise.all([codeKeys(secret), newPair()]);
    const mine = { secret, keys, pair, until: now() + CODE_MS, joining: new Map() };
    code = mine;
    line.listen(keys.channel, (box) => inOrder(async () => code === mine && welcome(mine, await unseal(keys.fromPhone, box))));
    publish();
  };
  const hideCode = () => {
    if (!code) return;
    line.leave(code.keys.channel);
    for (const keys of code.joining.values()) line.leave(keys.channel);
    code = null;
  };
  /** An iPhone scanned the code. It's paired once it proves it has the shared key. */
  const welcome = async (mine, message) => {
    if (message?.type !== 'hello' || typeof message.key !== 'string' || message.key.length > 100) return;
    if (!mine.joining.has(message.key)) {
      if (mine.joining.size >= 5) return;
      const phone = fromBase64URL(message.key);
      const keys = await agree({ secret: mine.secret, mine: mine.pair.privateKey, theirs: phone, phone, page: mine.pair.open });
      if (code !== mine) return;
      mine.joining.set(message.key, keys);
      line.listen(keys.channel, (box) => inOrder(async () => {
        if (link === keys) return receive(await unseal(keys.fromPhone, box));
        const first = await unseal(keys.fromPhone, box);
        if (code === mine && first) await paired(keys, first);
      }), () => link === keys && sayHere());
    }
    await say(mine.keys, { type: 'welcome', key: toBase64URL(mine.pair.open), to: message.key });
  };
  const paired = async (keys, first) => {
    const old = link;
    if (old) {
      await say(old, { type: 'forget' });
      line.leave(old.channel);
    }
    code.joining.forEach((it, key) => it === keys && code.joining.delete(key));
    hideCode();
    link = keys;
    lastSeq = 0;
    // It may be someone else's iPhone. Its own history is on the way.
    await forgetWalks();
    await store.set('link', { channel: keys.channel, fromPhone: keys.fromPhone, fromPage: keys.fromPage });
    tell('link');
    receive(first);
    await sayHere();
  };
  const forgetWalks = async () => {
    walk = null;
    year = { ...emptyYear(), walks: [], id: '' };
    await Promise.all([store.remove('walk'), store.remove('year'), store.remove('seq')]);
  };
  const forgetPhone = async () => {
    line.leave(link.channel);
    link = null;
    heardAt = 0;
    await store.remove('link');
    await forgetWalks();
  };
  const follow = () => {
    if (!link) return;
    const keys = link;
    line.listen(keys.channel, (box) => inOrder(async () => link === keys && receive(await unseal(keys.fromPhone, box))), sayHere);
  };

  // ---- What the iPhone says

  const receive = (raw) => {
    if (!raw || !Number.isFinite(raw.seq)) return;
    if (raw.seq <= lastSeq) {
      // Old news. If the iPhone's clock went back, this tells it where the numbers were.
      if (now() - saidAt >= HERE_MS) sayHere();
      return;
    }
    lastSeq = raw.seq;
    const m = parseMessage(JSON.stringify(raw));
    if (!m) return;
    const isBack = !isConnected();
    heardAt = now();
    if (m.type === 'forget') return forgetPhone().then(() => { tell('link'); return showCode(); });
    if (m.type === 'history') keepYear(m);
    else if (m.type === 'ping') {
      // Not on a walk, so the ending got lost.
      if (walk && !walk.ended) keepWalk({ ...walk, ended: true, endedAt: walk.lastMessageAt });
    } else followWalk(m);
    if (isBack || m.type === 'history' || now() - saidAt >= HERE_MS) sayHere();
    publish();
  };
  const followWalk = (m) => {
    if (walk && walk.id !== m.session && m.type === 'end' && m.startedAt < walk.startedAt) return;
    const before = walk?.id === m.session ? walk : startWalk(m, (m.type === 'end' && m.endedAt) || now());
    const after = applyMessage(before, m, now());
    if (after) keepWalk(after);
  };
  const keepWalk = (after) => {
    walk = after;
    boards.follow(walk);
    store.set('walk', walk).then(() => store.set('seq', lastSeq)).catch(() => {});
  };
  const keepYear = ({ id, walks, ...m }) => {
    year = { ...addToYear(year, m), walks, id: id ?? '' };
    boards.addDays(recentDays(year));
    store.set('year', year).catch(() => {});
  };

  follow();
  if (!link) await showCode();
  else publish();

  const actions = {
    join({ nickname }) {
      boards.addDays(recentDays(year));
      return boards.join(nickname);
    },
    global: ({ isOn }) => boards.setGlobal(isOn),
    'create-group': ({ name }) => boards.createGroup(name),
    'join-group': ({ invite }) => boards.joinGroup(invite),
    'leave-group': ({ group }) => boards.leaveGroup(group),
    delete: () => boards.deleteMe(),
  };
  const sorry = (error) => {
    if (!(error instanceof Refusal)) log(`Leaderboard: ${error.message}`);
    throw error instanceof Refusal ? error : new Error('Something went wrong. Try again.');
  };

  return {
    startPairing: showCode,
    cancelPairing() {
      if (!link) return;
      hideCode();
      publish();
    },
    readHistory: async () => wholeYear(year, walk, year.walks),
    readBoard: ({ period, group }) => boards.read({ period, group: group || undefined }).catch(sorry),
    changeBoard: async (action, body) => (await Promise.resolve(actions[action](body)).catch(sorry)) ?? {},
    /** Another tab paired or unpaired an iPhone. */
    async reload() {
      if (link) line.leave(link.channel);
      hideCode();
      link = (await store.get('link')) ?? null;
      year = (await store.get('year')) ?? { ...emptyYear(), walks: [], id: '' };
      walk = null;
      lastSeq = 0;
      heardAt = 0;
      follow();
      if (link) publish();
      else await showCode();
    },
    hurry: () => line.hurry(),
    tick() {
      line.tick();
      const quiet = now() - heardAt;
      if (link && quiet > 8000 && quiet < 20_000) line.check();
      if (downSince !== null && !saysDown && now() - downSince > PATIENCE_MS) {
        saysDown = true;
        onDown();
      }
      if (code && now() >= code.until) {
        if (link) {
          hideCode();
          publish();
        } else showCode();
      }
      for (const it of repeats) {
        if (now() - it.at < it.ms) continue;
        it.at = now();
        it.run();
      }
      if (now() - publishedAt >= PERIODIC_MS) publish();
    },
    /** For the tests. */
    settled: () => handling,
    stop() {
      line.stop();
      return boards.stop();
    },
  };
}
