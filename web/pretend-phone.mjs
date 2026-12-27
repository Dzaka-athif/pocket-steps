// The iPhone's half of link.js, for tests and for trying the website without an iPhone:
//   node web/pretend-phone.mjs 'pocketsteps://pair?v=2&k=…'
// ios/PocketSteps/WebLink.swift is the real one.

import { fileURLToPath } from 'node:url';
import { PROJECT } from '../mac/boards.mjs';
import { agree, codeKeys, fromBase64URL, isPageOf, newPair, openLine, seal, toBase64URL, unseal } from './link.js';

export async function openPretendPhone({ project = PROJECT, Socket, now = Date.now, id = crypto.randomUUID() } = {}) {
  let keys = null;
  let sent = 0;
  const heard = [];
  const line = openLine({ project, Socket, now });
  const timer = setInterval(() => line.tick(), 200);
  const next = () => (sent = Math.max(sent + 1, now()));
  const until = async (check, ms = 8000) => {
    const end = Date.now() + ms;
    while (!check()) {
      if (Date.now() > end) throw new Error('The page didn’t answer');
      await new Promise((done) => setTimeout(done, 20));
    }
  };
  return {
    heard,
    line,
    get keys() {
      return keys;
    },
    until,
    async pair(link) {
      const secret = fromBase64URL(new URL(link).searchParams.get('k'));
      const [first, mine] = await Promise.all([codeKeys(secret), newPair()]);
      let page = null;
      line.listen(first.channel, async (box) => {
        const m = await unseal(first.fromPage, box);
        if (m?.type === 'welcome' && m.to === toBase64URL(mine.open) && (await isPageOf(secret, fromBase64URL(m.key)))) page = fromBase64URL(m.key);
      });
      const hello = async () => line.send(first.channel, await seal(first.fromPhone, { type: 'hello', key: toBase64URL(mine.open), phone: id, seq: next() }));
      const again = setInterval(hello, 500);
      try {
        await until(() => page);
      } finally {
        clearInterval(again);
      }
      line.leave(first.channel);
      if (keys) await this.send({ type: 'forget' });
      keys = await agree({ secret, mine: mine.privateKey, theirs: page, phone: mine.open, page });
      line.listen(keys.channel, async (box) => heard.push(await unseal(keys.fromPage, box)));
      await until(() => line.isUp);
    },
    /** `raw` sends exactly these bytes, to try sending something twice. */
    async send(message, raw) {
      const box = raw ?? (await seal(keys.fromPhone, { ...message, seq: message.seq ?? next() }));
      line.send(keys.channel, box);
      return box;
    },
    stop() {
      clearInterval(timer);
      line.stop();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { pretendYear, dateHere } = await import('../mac/pretend-database.mjs');
  const phone = await openPretendPhone();
  await phone.pair(process.argv[2]);
  console.log('Paired. Walking until you press Control-C.');
  const session = crypto.randomUUID();
  const startedAt = Date.now();
  let steps = Number(process.argv[3] ?? 0);
  let sampleAt = null;
  const send = (type) =>
    phone.send({ type, session, steps, today: 3120 + steps, day: dateHere(), cadence: 1.7, startedAt, sampleAt, background: true, ...(type === 'end' && { endedAt: Date.now() }) });
  await send('update');
  await phone.send({ type: 'history', id: 'pretend', ...pretendYear(), walks: [] });
  setInterval(() => {
    steps += 4 + Math.floor(Math.random() * 3);
    sampleAt = Date.now();
    send('update');
  }, 2600);
  process.on('SIGINT', async () => {
    await send('end');
    setTimeout(() => process.exit(0), 300);
  });
}
