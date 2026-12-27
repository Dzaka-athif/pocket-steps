import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import tls from 'node:tls';
import { CODE_SHOWN_MS, openPairing } from '../pairing.mjs';
import { connectPhone, newSecret, readLink } from '../phone.mjs';
import { startServer } from '../server.mjs';

const update = { type: 'update', session: 'walk-1', seq: 0, steps: 10, startedAt: 1000 };

let dir;
let server;
const start = () =>
  startServer({
    httpPort: 0, phonePort: 0, advertise: false, log() {},
    logDir: path.join(dir, 'logs'), dataDir: path.join(dir, 'data'),
  });
const link = () => readLink(server.state().pairingLink);
const pair = async (secret = newSecret()) => {
  const { fingerprint, code } = link();
  const phone = await connectPhone({ port: server.phonePort, fingerprint, secret, code });
  return { ...phone, secret, fingerprint };
};
const post = (origin, url = '/pair') =>
  new Promise((resolve, reject) => {
    const headers = { host: `localhost:${server.httpPort}`, ...(origin && { origin }) };
    const req = http.request(
      { method: 'POST', path: url, port: server.httpPort, host: '127.0.0.1', headers },
      (res) => resolve(res.resume().statusCode),
    );
    req.on('error', reject).end();
  });

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'pocket-steps-'));
  server = await start();
});
afterEach(async () => {
  await server.stop();
  await rm(dir, { recursive: true });
});

test('pairs with the code once, then hides it', async () => {
  const { code, fingerprint } = link();
  const phone = await pair();
  assert.deepEqual(await phone.send(update), { ack: 0, history: true });
  assert.equal(server.state().paired, true);
  assert.equal(server.state().pairingLink, null);
  const again = connectPhone({ port: server.phonePort, fingerprint, secret: newSecret(), code });
  await assert.rejects(again, /code/);
  assert.equal(server.state().phoneConnected, true);
  phone.socket.destroy();
});

test('turns away phones that were never paired', async () => {
  const { fingerprint } = link();
  const options = { port: server.phonePort, fingerprint, secret: newSecret() };
  await assert.rejects(connectPhone(options), /unpaired/);
  await assert.rejects(connectPhone({ ...options, code: 'guess' }), /code/);
  await assert.rejects(connectPhone({ ...options, secret: 'short' }), /bad/);
  assert.equal(server.state().phoneConnected, false);
});

test('steps sent before signing in are ignored', async () => {
  const socket = tls.connect({ port: server.phonePort, host: '127.0.0.1', rejectUnauthorized: false });
  socket.setEncoding('utf8');
  const closed = new Promise((resolve) => socket.once('close', resolve));
  let heard = '';
  socket.on('data', (text) => (heard += text));
  socket.write(`${JSON.stringify(update)}\n${JSON.stringify(update)}\n`);
  await closed;
  assert.equal(heard, '{"refused":"bad"}\n');
  assert.equal(server.state().walk, null);
});

test('refuses connections without encryption', async () => {
  const socket = net.connect(server.phonePort, '127.0.0.1');
  socket.on('error', () => {});
  const closed = new Promise((resolve) => socket.once('close', resolve));
  socket.write(`${JSON.stringify(update)}\n`);
  await closed;
  assert.equal(server.state().walk, null);
});

test('refuses versions of TLS before 1.3', async () => {
  const old = new Promise((resolve, reject) => {
    const options = { port: server.phonePort, host: '127.0.0.1', rejectUnauthorized: false, maxVersion: 'TLSv1.2' };
    tls.connect(options, resolve).on('error', reject);
  });
  await assert.rejects(old);
});

test('a phone notices when the Mac is not the one it paired with', async () => {
  const wrong = { port: server.phonePort, fingerprint: 'x'.repeat(43), secret: newSecret(), code: link().code };
  await assert.rejects(connectPhone(wrong), /wrong Mac/);
  assert.equal(server.state().paired, false);
});

test('stays paired after a restart', async () => {
  const { secret, fingerprint, socket } = await pair();
  socket.destroy();
  await server.stop();
  server = await start();
  const phone = await connectPhone({ port: server.phonePort, fingerprint, secret });
  assert.deepEqual(await phone.send(update), { ack: 0, history: true });
  phone.socket.destroy();
});

test('a phone may repeat its pairing when the answer got lost', async () => {
  const { code, fingerprint } = link();
  const options = { port: server.phonePort, fingerprint, secret: newSecret(), code };
  (await connectPhone(options)).socket.destroy();
  (await connectPhone(options)).socket.destroy();
});

test('pairing another iPhone replaces the first', async () => {
  const first = await pair();
  const cut = new Promise((resolve) => first.socket.once('close', resolve));
  assert.equal(await post(`http://localhost:${server.httpPort}`), 204);
  const second = await pair();
  await cut;
  await assert.rejects(connectPhone({ ...first, port: server.phonePort }), /unpaired/);
  assert.deepEqual(await second.send(update), { ack: 0, history: true });
  second.socket.destroy();
});

test('cancelling makes a code that was already scanned useless', async () => {
  const first = await pair();
  const origin = `http://localhost:${server.httpPort}`;
  await post(origin);
  const { code, fingerprint } = link();
  assert.equal(await post(origin, '/pair/cancel'), 204);
  assert.equal(server.state().pairingLink, null);
  await assert.rejects(connectPhone({ port: server.phonePort, fingerprint, secret: newSecret(), code }), /code/);
  assert.deepEqual(await first.send(update), { ack: 0, history: true });
  first.socket.destroy();
});

test('a first code cannot be cancelled, or there would be no way in', async () => {
  await post(`http://localhost:${server.httpPort}`, '/pair/cancel');
  (await pair()).socket.destroy();
});

test('an iPhone that forgets this Mac gets a new code to scan', async () => {
  const phone = await pair();
  const closed = new Promise((resolve) => phone.socket.once('close', resolve));
  phone.send({ type: 'forget', seq: 1 }).catch(() => {});
  await closed;
  assert.equal(server.state().paired, false);
  assert.ok(server.state().pairingLink);
  await assert.rejects(connectPhone({ ...phone, port: server.phonePort }), /unpaired/);
});

test('the page refreshing while a pairing is saved leaves no live code behind', async () => {
  const pairing = await openPairing({ dir: path.join(dir, 'busy') });
  const answer = pairing.signIn({ type: 'pair', secret: newSecret(), code: pairing.currentCode(), name: 'A' });
  const stray = pairing.currentCode();
  assert.equal(await answer, 'ok');
  assert.equal(pairing.currentCode(), null);
  assert.equal(await pairing.signIn({ type: 'pair', secret: newSecret(), code: stray, name: 'B' }), 'code');
});

test('other websites cannot open pairing', async () => {
  (await pair()).socket.destroy();
  assert.equal(await post('https://evil.example'), 403);
  assert.equal(await post(), 403);
  assert.equal(server.state().pairingLink, null);
});

test('codes run out', async () => {
  let time = 0;
  const pairing = await openPairing({ dir: path.join(dir, 'other'), now: () => time });
  const code = pairing.currentCode();
  time = CODE_SHOWN_MS - 1;
  assert.equal(pairing.currentCode(), code);
  time = CODE_SHOWN_MS * 2;
  assert.notEqual(pairing.currentCode(), code);
  assert.equal(await pairing.signIn({ type: 'pair', secret: newSecret(), code }), 'code');
});

test('keeps its secrets private on disk', async () => {
  const { secret, socket } = await pair();
  socket.destroy();
  for (const file of ['mac.pem', 'phone.json']) {
    assert.equal((await stat(path.join(dir, 'data', file))).mode & 0o777, 0o600);
  }
  assert.equal((await stat(path.join(dir, 'data'))).mode & 0o777, 0o700);
  assert.ok(!(await readFile(path.join(dir, 'data', 'phone.json'), 'utf8')).includes(secret));
});

test('silent connections cannot keep the real phone out', async () => {
  const { socket, ...phone } = await pair();
  socket.destroy();
  const idle = Array.from({ length: 60 }, () => net.connect(server.phonePort, '127.0.0.1').on('error', () => {}));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(idle.filter((s) => !s.closed && !s.destroyed).length, 5);
  for (const s of idle) s.destroy();
  await new Promise((r) => setTimeout(r, 50));
  (await connectPhone({ ...phone, port: server.phonePort })).socket.destroy();
});

test('a replaced phone is cut off even if the new one leaves at once', async () => {
  const first = await pair();
  const cut = new Promise((resolve) => first.socket.once('close', resolve));
  await post(`http://localhost:${server.httpPort}`);
  const socket = tls.connect({ port: server.phonePort, host: '127.0.0.1', rejectUnauthorized: false });
  socket.on('error', () => {});
  await new Promise((resolve) => socket.once('secureConnect', resolve));
  socket.write(`${JSON.stringify({ type: 'pair', code: link().code, secret: newSecret() })}\n`, () => socket.destroy());
  await cut;
});

test('a pairing that could not be saved does not count', async () => {
  const data = path.join(dir, 'other');
  const pairing = await openPairing({ dir: data });
  const message = { type: 'pair', secret: newSecret(), code: pairing.currentCode() };
  await chmod(data, 0o500);
  await assert.rejects(pairing.signIn(message));
  await chmod(data, 0o700);
  assert.equal(pairing.isPaired, false);
  assert.equal(await pairing.signIn(message), 'code');
});

test('starts over when its files are damaged', async () => {
  const data = path.join(dir, 'other');
  const first = await openPairing({ dir: data });
  await first.signIn({ type: 'pair', secret: newSecret(), code: first.currentCode() });
  for (const damage of ['', '{}', '{"secretHash":']) {
    await writeFile(path.join(data, 'phone.json'), damage);
    assert.equal((await openPairing({ dir: data })).isPaired, false);
  }
  const again = await openPairing({ dir: data });
  await again.signIn({ type: 'pair', secret: newSecret(), code: again.currentCode() });
  await writeFile(path.join(data, 'mac.pem'), 'damaged');
  const fresh = await openPairing({ dir: data });
  assert.equal(fresh.isPaired, false);
  assert.notEqual(fresh.fingerprint, first.fingerprint);
});
