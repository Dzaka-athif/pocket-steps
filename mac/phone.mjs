// A stand-in for the iPhone app, for the demo and the tests.
// Checks the Mac's fingerprint and signs in the way the app does.

import { createHash, randomBytes } from 'node:crypto';
import tls from 'node:tls';

export const newSecret = () => randomBytes(32).toString('base64url');

export function readLink(link) {
  const q = new URL(link).searchParams;
  return { name: q.get('n'), address: q.get('a'), fingerprint: q.get('p'), code: q.get('c') };
}

/** Resolves with `{ socket, send }`, or rejects with the reason the Mac gave. */
export async function connectPhone({ port, host = '::1', fingerprint, secret, code, name = 'Demo iPhone' }) {
  // The certificate is its own authority, so it is checked by fingerprint instead.
  const socket = tls.connect({ port, host, minVersion: 'TLSv1.3', rejectUnauthorized: false });
  socket.setEncoding('utf8');
  const waiting = [];
  let buffer = '';
  let failure = null;
  const fail = (error) => {
    failure ??= error;
    for (const { reject } of waiting.splice(0)) reject(failure);
  };
  socket.on('error', fail);
  socket.on('close', () => fail(new Error('closed')));
  socket.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop();
    for (const line of lines) waiting.shift()?.resolve(JSON.parse(line));
  });
  const send = (message) =>
    new Promise((resolve, reject) => {
      if (failure) return reject(failure);
      waiting.push({ resolve, reject });
      socket.write(`${JSON.stringify(message)}\n`);
    });

  await new Promise((resolve, reject) => {
    socket.once('secureConnect', resolve);
    socket.once('error', reject);
  });
  const actual = createHash('sha256').update(socket.getPeerCertificate().raw).digest('base64url');
  if (actual !== fingerprint) {
    socket.destroy();
    throw new Error('wrong Mac');
  }
  const answer = await send(code ? { type: 'pair', code, secret, name } : { type: 'auth', secret });
  if (!answer.ok) throw new Error(answer.refused);
  return { socket, send };
}
