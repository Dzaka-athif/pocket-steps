// Shows the page with a pretend walk, without an iPhone. Uses its own ports and a
// temporary folder, so it never touches your real walks, your paired iPhone or the
// real leaderboard.
// Steps arrive in small batches, the way iOS delivers them.

import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { connectPhone, newSecret, readLink } from './phone.mjs';
import { dateHere, startPretendDatabase } from './pretend-database.mjs';
import { startServer } from './server.mjs';

const dir = await mkdtemp(path.join(os.tmpdir(), 'pocket-steps-demo-'));
const database = await startPretendDatabase();
const server = await startServer({
  leaderboard: { project: database.project, sendEvery: 2000 },
  httpPort: 4757, phonePort: 0, advertise: false, logDir: path.join(dir, 'logs'), dataDir: path.join(dir, 'data'),
});
const { fingerprint, code } = readLink(server.state().pairingLink);
const phone = await connectPhone({ port: server.phonePort, fingerprint, code, secret: newSecret() });

const session = randomUUID();
const startedAt = Date.now();
let seq = 0;
let steps = 0;
let sampleAt = null;
let hasSentHistory = false;
const send = async (type) => {
  const message = { type, session, seq: seq++, steps, today: 3120 + steps, day: dateHere(), cadence: 1.7, startedAt, sampleAt, background: true };
  const answer = await phone.send(message).catch(() => ({}));
  if (answer.history && !hasSentHistory) {
    hasSentHistory = true;
    phone.send({ type: 'history', seq: seq++, ...pretendYear() }).catch(() => {});
  }
};
/** Walks a little more in summer than in winter, with the odd big day. */
function pretendYear() {
  const kinds = ['Run', 'Strength training', 'Walk', 'Cycling', 'Yoga'];
  const days = {};
  const hours = {};
  const workouts = [];
  // How busy each hour usually is, with a walk before work and another after it.
  const shape = [0, 0, 0, 0, 0, 1, 4, 14, 9, 5, 5, 6, 9, 6, 4, 5, 7, 12, 19, 13, 6, 3, 2, 0];
  for (let ago = 0; ago <= 365; ago++) {
    const season = 1 + 0.35 * Math.sin((ago / 365) * 2 * Math.PI);
    const total = ago ? (4200 + ((ago * 2711) % 7000)) * season * (ago % 37 ? 1 : 2.1) : 3120;
    const now = ago ? 24 : new Date().getHours() + 1;
    const weights = shape.map((n, hour) => (hour < now ? n * (0.4 + ((ago * 7 + hour * 13) % 12) / 9) : 0));
    const whole = weights.reduce((a, b) => a + b, 0) || 1;
    hours[dateHere(ago)] = weights.map((n) => Math.round((n / whole) * total));
    days[dateHere(ago)] = hours[dateHere(ago)].reduce((a, b) => a + b, 0);
    if (ago % 4 === 1) {
      const start = new Date(Date.now() - ago * 86_400_000).setHours(7 + (ago % 11), (ago * 7) % 60, 0, 0);
      workouts.push({ kind: kinds[ago % 5], start, seconds: 1200 + ((ago * 977) % 3600) });
    }
  }
  return { days, hours, workouts };
}

send('update');
const timers = [
  setInterval(() => send('update'), 2000),
  setInterval(() => {
    steps += 4 + Math.floor(Math.random() * 3);
    sampleAt = Date.now();
    send('update');
  }, 2800),
];
console.log(`Open http://localhost:${server.httpPort} to see a pretend walk. Press Control-C to stop.`);
process.on('SIGINT', async () => {
  timers.forEach(clearInterval);
  await send('end');
  phone.socket.destroy();
  await server.stop();
  await database.stop();
  await rm(dir, { recursive: true });
  process.exit(0);
});
