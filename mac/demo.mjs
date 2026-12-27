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
let hasSentDays = false;
const send = async (type) => {
  const message = { type, session, seq: seq++, steps, today: 3120 + steps, day: dateHere(), cadence: 1.7, startedAt, sampleAt, background: true };
  const answer = await phone.send(message).catch(() => ({}));
  // Like the iPhone, only send earlier days once this Mac has joined the leaderboard.
  if (answer.days && !hasSentDays) {
    const earlier = Array.from({ length: 40 }, (_, ago) => [dateHere(ago + 1), 3000 + ((ago * 2711) % 6000)]);
    phone.send({ type: 'days', seq: seq++, days: Object.fromEntries(earlier) }).catch(() => {});
  }
  hasSentDays = Boolean(answer.days);
};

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
