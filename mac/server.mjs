// Receives live steps from the iPhone app over Wi-Fi and shows them in a browser tab.
//   Phone -> this Mac:  one JSON message per line over TLS 1.3, found through Bonjour
//                       (pairing.mjs decides which phone may connect)
//   This Mac -> page:   server-sent events, reachable from this Mac only
//   The past year of steps and workouts stays on this Mac (history.mjs)
//   This Mac -> online: steps for the leaderboard, only after joining it (leaderboard.mjs)

import { spawn } from 'node:child_process';
import { appendFile, chmod, mkdir, readFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { openHistory } from './history.mjs';
import { openLeaderboard, Refusal } from './leaderboard.mjs';
import { openPairing, pairingLink } from './pairing.mjs';
import { applyMessage, parseMessage, startWalk } from './walk.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_LINE = 4096;
const MAX_LINE_SIGNED_IN = 256 * 1024; // a year of days and workouts is one line
const PHONE_TIMEOUT_MS = 15_000;
const SIGN_IN_TIMEOUT_MS = 10_000;
const MAX_WAITING_PER_DEVICE = 5;

export async function startServer({
  httpPort = 4747,
  phonePort = 4748,
  advertise = true,
  logDir = path.join(here, 'logs'),
  dataDir,
  leaderboard: leaderboardOptions = {},
  log = console.log,
} = {}) {
  const pairing = await openPairing({ dir: dataDir });
  const leaderboard = await openLeaderboard({ dir: dataDir, log, ...leaderboardOptions });
  const history = await openHistory({ dir: dataDir, logDir });
  const macName = os.hostname().replace(/\.local$/, '');
  let phone = null;
  let walk = null;
  const pages = new Set();

  const state = () => {
    const code = pairing.currentCode();
    const address = lanAddress(phoneServer.address()?.port ?? phonePort);
    return {
      phoneConnected: phone !== null,
      walk,
      today: history.today(walk),
      paired: pairing.isPaired,
      phoneName: pairing.phoneName,
      hasLeaderboard: true,
      hasHistory: true,
      pairingLink:
        code && pairingLink({ name: macName, address, fingerprint: pairing.fingerprint, code }),
    };
  };
  const publish = () => {
    const event = `data: ${JSON.stringify(state())}\n\n`;
    for (const page of pages) page.write(event);
  };

  await mkdir(logDir, { recursive: true });
  await chmod(logDir, 0o700);
  let writing = Promise.resolve();
  const record = (m, gap, now) => {
    if (m.pretend) return;
    const file = path.join(logDir, `${m.session}.csv`);
    const delay = m.sampleAt === null ? '' : Math.round(now - m.sampleAt);
    const header =
      'received_at,seq,steps,today,app_in_background,ms_since_last_message,ms_since_step_was_counted\n';
    const row = [new Date(now).toISOString(), m.seq, m.steps, m.today ?? '', m.background, gap, delay];
    writing = writing
      .then(async () => {
        const isNew = await readFile(file).then(() => false, () => true);
        await appendFile(file, (isNew ? header : '') + row.join(',') + '\n', { mode: 0o600 });
      })
      .catch((error) => log(`Could not write the walk log: ${error.message}`));
  };

  const receive = (m) => {
    const now = Date.now();
    if (m.type === 'history') {
      history.keep(m).catch((error) => log(`Could not save your history: ${error.message}`));
      return leaderboard.addDays(history.recentDays());
    }
    if (m.type === 'ping') {
      // A ping means the phone isn't on a walk, so its "end" message got lost.
      if (walk && !walk.ended) walk = { ...walk, ended: true, endedAt: walk.lastMessageAt };
      return leaderboard.follow(walk);
    }
    // An ending that arrives late, after the next walk has started: only log it.
    if (walk && walk.id !== m.session && m.type === 'end' && m.startedAt < walk.startedAt) return record(m, 0, now);
    if (walk?.id !== m.session) {
      walk = startWalk(m, now);
      log('Walk started');
    }
    const previousAt = walk.lastMessageAt;
    const next = applyMessage(walk, m, now);
    if (!next) return;
    walk = next;
    leaderboard.follow(walk);
    record(m, walk.lastMessageAt - previousAt, now);
    if (walk.ended) {
      log(
        `Walk finished: ${walk.steps} steps. Longest wait for new steps ${seconds(walk.longestStepGapMs)}. ` +
          `Longest silence from the app ${seconds(walk.longestGapMs)}, ` +
          `or ${seconds(walk.longestBackgroundGapMs)} while in the background.`,
      );
    }
  };

  const connected = (socket) => {
    phone = socket;
    log('iPhone connected');
    publish();
  };

  // Connections that haven't signed in yet. Limited in time and per device, so
  // nobody on the Wi-Fi can keep the real phone out by holding connections open.
  const sockets = new Set();
  const waiting = new Map();
  const deviceOf = (socket) => `${socket.remoteAddress} ${socket.remotePort}`;

  const phoneServer = tls.createServer({ ...pairing.tls, minVersion: 'TLSv1.3' }, (socket) => {
    const device = deviceOf(socket);
    let signedIn = false;
    let turnedAway = false;
    let buffer = '';
    let handling = Promise.resolve();
    const say = (reply) => socket.write(`${JSON.stringify(reply)}\n`);

    const handle = async (line) => {
      if (socket.destroyed || turnedAway) return;
      if (!signedIn) {
        const message = parseJson(line);
        const answer = await pairing.signIn(message);
        if (answer !== 'ok') {
          turnedAway = true;
          socket.end(`${JSON.stringify({ refused: answer })}\n`);
          return;
        }
        waiting.delete(device);
        // It may be someone else's iPhone. Its own history is on the way.
        if (message.type === 'pair') await history.forget();
        // Even if this phone is already gone, a phone it replaced must not stay.
        phone?.destroy();
        if (socket.destroyed) return;
        signedIn = true;
        say({ ok: true });
        connected(socket);
        return;
      }
      const m = parseMessage(line);
      // A replaced phone may still have messages on the way.
      if (!m || phone !== socket) return void socket.destroy();
      if (m.type === 'forget') {
        await pairing.forgetPhone();
        await history.forget();
        socket.end();
        return;
      }
      receive(m);
      // Tells the phone this version can show the past year.
      say({ ack: m.seq, history: true });
      publish();
    };

    socket.setEncoding('utf8');
    socket.setNoDelay(true);
    socket.setTimeout(PHONE_TIMEOUT_MS, () => socket.destroy());
    socket.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      if (buffer.length > (signedIn ? MAX_LINE_SIGNED_IN : MAX_LINE)) return socket.destroy();
      for (const line of lines) {
        handling = handling.then(() => handle(line)).catch((error) => {
          log(`Dropped a connection: ${error.message}`);
          socket.destroy();
        });
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      if (phone !== socket) return;
      phone = null;
      log('iPhone disconnected');
      publish();
    });
  });
  phoneServer.on('tlsClientError', (_, socket) => socket.destroy());
  phoneServer.on('connection', (socket) => {
    const device = deviceOf(socket);
    const sameDevice = [...waiting.values()].filter((other) => other.remoteAddress === socket.remoteAddress);
    if (sameDevice.length >= MAX_WAITING_PER_DEVICE) return socket.destroy();
    sockets.add(socket);
    waiting.set(device, socket);
    const deadline = setTimeout(() => {
      if (waiting.get(device) === socket) socket.destroy();
    }, SIGN_IN_TIMEOUT_MS);
    socket.on('close', () => {
      clearTimeout(deadline);
      sockets.delete(socket);
      if (waiting.get(device) === socket) waiting.delete(device);
    });
  });

  const files = {
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/page.js': ['page.js', 'text/javascript; charset=utf-8'],
    '/page.css': ['page.css', 'text/css; charset=utf-8'],
    '/landscape.js': ['landscape.js', 'text/javascript; charset=utf-8'],
    '/ground.js': ['ground.js', 'text/javascript; charset=utf-8'],
    '/digits.js': ['digits.js', 'text/javascript; charset=utf-8'],
    '/grain.svg': ['grain.svg', 'image/svg+xml'],
    '/board.js': ['board.js', 'text/javascript; charset=utf-8'],
    '/views.js': ['views.js', 'text/javascript; charset=utf-8'],
    '/periods.js': ['periods.js', 'text/javascript; charset=utf-8'],
    '/history.js': ['history.js', 'text/javascript; charset=utf-8'],
    '/float.js': ['float.js', 'text/javascript; charset=utf-8'],
    '/sound.js': ['sound.js', 'text/javascript; charset=utf-8'],
    '/source.js': ['source.js', 'text/javascript; charset=utf-8'],
    '/qr.js': ['qr.js', 'text/javascript; charset=utf-8'],
    '/locale.js': ['locale.js', 'text/javascript; charset=utf-8'],
    '/icon.svg': ['icon.svg', 'image/svg+xml'],
    '/icon-lost.svg': ['icon-lost.svg', 'image/svg+xml'],
  };
  // What the page can ask for. Anything else is refused.
  const actions = {
    join: ({ nickname }) => {
      leaderboard.addDays(history.recentDays());
      return leaderboard.join(nickname);
    },
    global: ({ isOn }) => leaderboard.setGlobal(isOn),
    'create-group': ({ name }) => leaderboard.createGroup(name),
    'join-group': ({ invite }) => leaderboard.joinGroup(invite),
    'leave-group': ({ group }) => leaderboard.leaveGroup(group),
    delete: () => leaderboard.deleteMe(),
    hide: ({ nickname }) => leaderboard.hide(nickname),
    'show-everyone': () => leaderboard.showEveryone(),
    report: ({ nickname, reason }) => leaderboard.report(nickname, reason),
  };
  const pageServer = http.createServer(async (req, res) => {
    // Only answer to this Mac's own names, so other websites can't read your steps.
    res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (host !== 'localhost' && host !== '127.0.0.1') return res.writeHead(403).end();
    if (req.method === 'POST' && (req.url === '/pair' || req.url === '/pair/cancel')) {
      // Browsers always say which site a POST comes from.
      if (req.headers.origin !== `http://${req.headers.host}`) return res.writeHead(403).end();
      if (req.url === '/pair') pairing.startPairing();
      else pairing.cancelPairing();
      publish();
      return res.writeHead(204).end();
    }
    const [pathname, query] = req.url.split('?');
    const searchParams = new URLSearchParams(query);
    if (pathname === '/leaderboard' || pathname.startsWith('/leaderboard/')) {
      const reply = (status, answer) =>
        res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(answer ?? {}));
      try {
        if (req.method === 'GET' && pathname === '/leaderboard') {
          return reply(200, await leaderboard.read({ group: searchParams.get('group') ?? undefined, period: searchParams.get('period') ?? undefined }));
        }
        const action = pathname.slice('/leaderboard/'.length);
        if (req.method !== 'POST' || !Object.hasOwn(actions, action)) return res.writeHead(404).end();
        if (req.headers.origin !== `http://${req.headers.host}`) return res.writeHead(403).end();
        return reply(200, await actions[action](await readJson(req)));
      } catch (error) {
        if (!(error instanceof Refusal)) log(`Leaderboard: ${error.message}`);
        return reply(400, { error: error instanceof Refusal ? error.message : 'Something went wrong. Try again.' });
      }
    }
    if (req.url === '/history') {
      const answer = await history.read(walk).catch((error) => log(`Could not read your history: ${error.message}`));
      res.writeHead(answer ? 200 : 500, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(answer ?? {}));
    }
    if (req.url === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(`retry: 1000\ndata: ${JSON.stringify(state())}\n\n`);
      pages.add(res);
      req.on('close', () => pages.delete(res));
      return;
    }
    const file = files[req.url];
    if (!file) return res.writeHead(404).end();
    const body = await readFile(path.join(here, 'public', file[0]));
    res.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-store' }).end(body);
  });

  await listen(phoneServer, phonePort);
  await listen(pageServer, httpPort, '127.0.0.1');

  // Browsers slow down timers in a hidden tab but not messages, so this is what lets
  // the tab title say the phone went quiet. It also renews a pairing code that ran out.
  const refresh = setInterval(publish, 2000);

  let bonjour = null;
  if (advertise) {
    const name = `StepHum on ${macName}`;
    const port = String(phoneServer.address().port);
    // Lets the phone pick the Mac it is paired with.
    const id = `id=${pairing.fingerprint.slice(0, 16)}`;
    bonjour = spawn('/usr/bin/dns-sd', ['-R', name, '_pocketsteps._tcp', 'local', port, id], {
      stdio: 'ignore',
    });
    bonjour.on('error', () =>
      log('Automatic discovery is off. If the iPhone cannot find this Mac, pair it again.'),
    );
  }

  return {
    httpPort: pageServer.address().port,
    phonePort: phoneServer.address().port,
    state,
    async stop() {
      clearInterval(refresh);
      bonjour?.kill();
      for (const socket of sockets) socket.destroy();
      for (const page of pages) page.end();
      pageServer.closeAllConnections();
      await Promise.all([
        new Promise((done) => pageServer.close(done)),
        new Promise((done) => phoneServer.close(done)),
      ]);
      await writing;
      await Promise.all([leaderboard.stop(), history.stop()]);
    },
  };
}

const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** A small JSON message from the page. */
async function readJson(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_LINE) throw new Refusal('That’s too long.');
  }
  const value = parseJson(text);
  return typeof value === 'object' && value !== null ? value : {};
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
}

function lanAddress(port) {
  const all = Object.entries(os.networkInterfaces())
    .filter(([name]) => name.startsWith('en'))
    .flatMap(([, addresses]) => addresses);
  const found = all.find((a) => a.family === 'IPv4' && !a.internal);
  return found ? `${found.address}:${port}` : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const server = await startServer();
    console.log(`Open http://localhost:${server.httpPort} and leave the tab open.`);
    const quit = () => server.stop().then(() => process.exit(0));
    process.on('SIGINT', quit);
    process.on('SIGTERM', quit);
  } catch (error) {
    console.error(
      error.code === 'EADDRINUSE'
        ? `Port ${error.port} is in use. StepHum may already be running in another window.`
        : error,
    );
    process.exit(1);
  }
}
