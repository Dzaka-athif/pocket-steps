// Does in the browser what mac/server.mjs does on a Mac: pairs with one iPhone, follows its
// walk, and keeps the past year and the leaderboard up to date. source.js connects it to the page.

import { openBoards, Refusal } from './boards.js';
import { agree, codeKeys, fromBase64URL, newCode, newPair, openLine, pairingLink, seal, toBase64URL, unseal } from './link.js';
import { applyMessage, parseMessage, startWalk } from './walk.js';
import { addToYear, emptyYear, recentDays, stepsToday, wholeYear } from './year.js';

const CODE_MS = 5 * 60_000;
const QUIET_MS = 25_000; // the iPhone says something at least every 10 seconds while it hears this page
const AWAY_MS = 60_000; // and at once when there are new steps, until nobody has looked for this long
const OLD_WALK_MS = 12 * 60 * 60_000;
const PERIODIC_MS = 2000;
const PATIENCE_MS = 5000; // a short break in the connection isn't worth mentioning

const optionalSeconds = (n) => (Number.isFinite(n) && n > 0 && n <= 600 ? n : 0);

/**
 * `store` remembers things in this browser, `tell` lets other tabs know something changed.
 * Call `tick` about once a second.
 */
export async function openReceiver({ project, store, onState, onUp, onDown, tell = () => {}, alone, isHidden = () => false, Socket, now = Date.now, log = () => {} }) {
  let link = (await store.get('link')) ?? null; // { channel, fromPhone, fromPage, phone }
  let year = (await store.get('year')) ?? { ...emptyYear(), walks: [], id: '' };
  let walk = (await store.get('walk')) ?? null;
  if (walk && now() - walk.lastMessageAt > OLD_WALK_MS) walk = null;
  let lastSeq = (await store.get('seq')) ?? 0; // the newest message from this iPhone
  let sent = 0;
  let code = null; // { secret, keys, pair, until, joining: Map }
  let isMaking = false;
  let heardAt = 0;
  let saidAt = 0;
  let hereEvery = 5000; // the iPhone says how long it waits for an answer
  let watchedAt = now();
  let publishedAt = 0;
  let handling = Promise.resolve();
  const repeats = new Set();

  const boards = await openBoards({
    project,
    alone,
    log,
    changed: () => tell('account'),
    store: { load: () => store.get('account'), save: (account) => (account ? store.set('account', account) : store.remove('account')) },
    every(run, ms) {
      const it = { run, ms, at: now() };
      repeats.add(it);
      return () => repeats.delete(it);
    },
  });

  let downSince = now(); // null while connected
  let saysDown = false;
  boards.setOwner(link?.phone);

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
      today: stepsToday(year, walk),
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
    return say(link, { type: 'here', history: year.id, last: lastSeq, away: isHidden() });
  };

  // ---- Pairing

  const showCode = async () => {
    hideCode();
    const pair = await newPair();
    const secret = await newCode(pair.open);
    const keys = await codeKeys(secret);
    hideCode(); // It may have been asked for twice.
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
      // Tells this iPhone from someone else's, for the leaderboard.
      keys.phone = typeof message.phone === 'string' ? message.phone.slice(0, 64) : null;
      mine.joining.set(message.key, keys);
      line.listen(keys.channel, (box) => inOrder(async () => {
        if (link === keys) return receive(await unseal(keys.fromPhone, box));
        const first = await unseal(keys.fromPhone, box);
        if (code === mine && first) await paired(mine, keys, first);
      }), () => link === keys && sayHere());
    }
    await say(mine.keys, { type: 'welcome', key: toBase64URL(mine.pair.open), to: message.key });
  };
  const paired = async (mine, keys, first) => {
    const old = link;
    mine.joining.forEach((it, key) => it === keys && mine.joining.delete(key));
    hideCode();
    link = keys;
    if (old) {
      await say(old, { type: 'forget' });
      line.leave(old.channel);
    }
    // It may be someone else's iPhone. Its own history is on the way.
    forgetWalks();
    boards.setOwner(keys.phone);
    await cleared();
    await store.set('link', { channel: keys.channel, fromPhone: keys.fromPhone, fromPage: keys.fromPage, phone: keys.phone });
    tell('link');
    receive(first);
    await sayHere();
  };
  const forgetWalks = () => {
    walk = null;
    lastSeq = 0;
    year = { ...emptyYear(), walks: [], id: '' };
    boards.clear();
  };
  const cleared = () => Promise.all(['walk', 'year', 'seq'].map((name) => store.remove(name)));
  const forgetPhone = async () => {
    const { channel } = link;
    line.leave(channel);
    link = null;
    heardAt = 0;
    forgetWalks();
    // Another tab may have paired again already.
    const saved = await store.get('link');
    if (saved && saved.channel !== channel) return;
    await cleared();
    await store.remove('link');
    tell('link');
  };
  const follow = () => {
    if (!link) return;
    const keys = link;
    line.listen(keys.channel, (box) => inOrder(async () => link === keys && receive(await unseal(keys.fromPhone, box))), sayHere);
  };

  // ---- What the iPhone says

  const receive = (raw) => {
    if (!raw || !Number.isFinite(raw.seq)) return;
    hereEvery = Math.max(5000, (optionalSeconds(raw.quiet) * 1000) / 3);
    // Numbers must keep rising for the iPhone too, even if this computer's clock went back.
    if (Number.isSafeInteger(raw.last)) sent = Math.max(sent, raw.last);
    if (raw.seq <= lastSeq) {
      // Old news. If the iPhone's clock went back, this tells it where the numbers were.
      if (now() - saidAt >= 5000) sayHere();
      return;
    }
    lastSeq = raw.seq;
    const m = parseMessage(JSON.stringify(raw));
    if (!m) return;
    const isBack = !isConnected();
    heardAt = now();
    if (m.type === 'forget') {
      return say(link, { type: 'bye' })
        .then(forgetPhone)
        .then(() => (code ? publish() : showCode())); // It may be scanning the code on screen.
    }
    if (m.type === 'history') keepYear(m);
    else if (m.type === 'ping') {
      // Not on a walk, so the ending got lost.
      if (walk && !walk.ended) keepWalk({ ...walk, ended: true, endedAt: walk.lastMessageAt });
    } else followWalk(m);
    if (isBack || m.type === 'history' || now() - saidAt >= hereEvery) sayHere();
    publish();
  };
  const followWalk = (m) => {
    if (walk && walk.id !== m.session && m.type === 'end' && m.startedAt < walk.startedAt) return;
    const before = walk?.id === m.session ? walk : startWalk(m, (m.type === 'end' && m.endedAt) || now());
    const after = applyMessage(before, m, now());
    if (!after) return;
    // Steps come in less often while nobody looks, which isn't the wait this measures.
    const isAway = now() - watchedAt > AWAY_MS - 10_000;
    keepWalk(isAway ? { ...after, longestStepGapMs: before.longestStepGapMs } : after);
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
    hide: ({ nickname }) => boards.hide(nickname),
    'show-everyone': () => boards.showEveryone(),
    report: ({ nickname, reason }) => boards.report(nickname, reason),
    keep: () => boards.keep(),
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
    /** Forgets the iPhone and everything it sent. */
    disconnect: () =>
      inOrder(async () => {
        if (!link) return;
        await say(link, { type: 'forget' });
        await forgetPhone();
        if (!code) await showCode();
      }),
    readHistory: async () => wholeYear(year, walk, year.walks),
    readBoard: ({ period, group }) => boards.read({ period, group: group || undefined }).catch(sorry),
    changeBoard: async (action, body) => (await Promise.resolve(actions[action](body)).catch(sorry)) ?? {},
    /** Another tab changed the leaderboard account, or paired or unpaired an iPhone. */
    reload: (what) => inOrder(async () => {
      if (what === 'account') return boards.reload();
      const saved = (await store.get('link')) ?? null;
      if (saved?.channel === link?.channel) return;
      if (link) line.leave(link.channel);
      hideCode();
      link = saved;
      forgetWalks();
      boards.setOwner(link?.phone);
      year = (await store.get('year')) ?? { ...emptyYear(), walks: [], id: '' };
      heardAt = 0;
      follow();
      if (link) publish();
      else await showCode();
    }),
    /** This computer went offline, so don't blame the iPhone. */
    offline() {
      line.cut();
      if (saysDown || (!link && !code)) return;
      saysDown = true;
      onDown();
    },
    /** Someone is looking again, or this computer is back online. */
    hurry() {
      line.hurry();
      if (link && !isHidden() && line.isUp) sayHere();
    },
    tick() {
      if (!isHidden()) watchedAt = now();
      line.tick();
      const quiet = now() - heardAt;
      if (link && quiet > 12_000 && quiet < 25_000) line.check();
      if ((link || code) && downSince !== null && !saysDown && now() - downSince > PATIENCE_MS) {
        saysDown = true;
        onDown();
      }
      if (code && now() >= code.until) {
        if (link || isHidden()) {
          hideCode();
          publish();
        } else showCode();
      }
      // A forgotten tab lets go of the connection. The code is back when you are.
      if (!link && !code && !isMaking && !isHidden()) {
        isMaking = true;
        showCode().finally(() => (isMaking = false));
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
