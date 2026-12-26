// Who may talk to this Mac.
//   - The Mac has its own certificate. The iPhone learns its fingerprint from the
//     QR code and refuses to talk to anything else.
//   - The iPhone has a random secret. It proves it once with the short-lived code
//     from the QR code, and after that with the secret alone.
// One Mac works with one iPhone. Pairing another one replaces it.

import { execFile } from 'node:child_process';
import { X509Certificate, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SECRET = /^[A-Za-z0-9_-]{43}$/;

/** How long a code is shown, and how much longer it still works after that. */
export const CODE_SHOWN_MS = 5 * 60_000;
const CODE_GRACE_MS = 60_000;

export const defaultDataDir = path.join(os.homedir(), 'Library', 'Application Support', 'Pocket Steps');

export async function openPairing({ dir = defaultDataDir, now = Date.now } = {}) {
  await mkdir(dir, { recursive: true });
  await chmod(dir, 0o700);
  const { identity, isNew } = await loadIdentity(dir);
  const phoneFile = path.join(dir, 'phone.json');
  // A phone paired with an earlier certificate can't recognize this Mac.
  if (isNew) await rm(phoneFile, { force: true });
  let phone = await loadPhone(phoneFile);
  let codes = [];

  const offerCode = () => {
    const code = { value: randomBytes(16).toString('base64url'), shownUntil: now() + CODE_SHOWN_MS };
    codes = [...codes.filter((c) => now() < c.shownUntil + CODE_GRACE_MS), code].slice(-2);
    return code;
  };
  const isPairedWith = (secret) => phone !== null && same(digest(secret), phone.secretHash);

  return {
    tls: { key: identity.key, cert: identity.cert },
    fingerprint: identity.fingerprint,
    get phoneName() {
      return phone?.name ?? null;
    },
    get isPaired() {
      return phone !== null;
    },

    /** The code to show now, or null. An unpaired Mac always has one. */
    currentCode() {
      const latest = codes.at(-1);
      if (latest && now() < latest.shownUntil) return latest.value;
      return phone === null ? offerCode().value : null;
    },
    /** Asked for on the page, to replace the paired iPhone. */
    startPairing() {
      offerCode();
    },
    /** Changed their mind: a code that was already scanned stops working too. */
    cancelPairing() {
      if (phone !== null) codes = [];
    },
    /** The iPhone was told to forget this Mac. */
    async forgetPhone() {
      phone = null;
      await rm(phoneFile, { force: true });
    },

    /** Returns "ok", or why the phone was turned away. */
    async signIn(message) {
      if (!isRecord(message) || !SECRET.test(message.secret ?? '')) return 'bad';
      // A paired phone may repeat its pairing when the first answer got lost.
      if (isPairedWith(message.secret)) return 'ok';
      if (message.type === 'auth') return 'unpaired';
      if (message.type !== 'pair' || typeof message.code !== 'string') return 'bad';
      const matches = codes.some(
        (c) => now() < c.shownUntil + CODE_GRACE_MS && same(digest(message.code), digest(c.value)),
      );
      if (!matches) return 'code';
      codes = []; // Before anything else, so two phones can't share one code.
      const next = { name: cleanName(message.name), secretHash: digest(message.secret), pairedAt: now() };
      await writePrivate(phoneFile, JSON.stringify(next));
      phone = next;
      codes = []; // The page may have asked for one while this was being saved.
      return 'ok';
    },
  };
}

/** What the QR code says. The iPhone app opens it. */
export function pairingLink({ name, address, fingerprint, code }) {
  const query = new URLSearchParams({ v: '1', n: name.slice(0, 40), a: address ?? '', p: fingerprint, c: code });
  return `pocketsteps://pair?${query.toString().replaceAll('+', '%20')}`;
}

async function loadIdentity(dir) {
  const file = path.join(dir, 'mac.pem');
  const saved = readIdentity(await readIfPresent(file));
  if (saved) return { identity: saved, isNew: false };
  const pem = await createIdentity(dir);
  await writePrivate(file, pem);
  return { identity: readIdentity(pem), isNew: true };
}

/** Null when the file is missing or damaged. */
function readIdentity(pem) {
  if (pem === null) return null;
  try {
    tls.createSecureContext({ key: pem, cert: pem });
    const fingerprint = createHash('sha256').update(new X509Certificate(pem).raw).digest('base64url');
    return { key: pem, cert: pem, fingerprint };
  } catch {
    return null;
  }
}

async function loadPhone(file) {
  try {
    const phone = JSON.parse(await readIfPresent(file));
    return SECRET.test(phone?.secretHash) ? { ...phone, name: cleanName(phone.name) } : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

async function createIdentity(dir) {
  const temporary = await mkdtemp(path.join(dir, 'new-'));
  const [key, cert] = [path.join(temporary, 'key.pem'), path.join(temporary, 'cert.pem')];
  try {
    // Apple's networking rejects the certificate unless the curve is stored by name.
    await run('/usr/bin/openssl', [
      'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-pkeyopt', 'ec_param_enc:named_curve', '-nodes', '-sha256', '-days', '7300',
      '-subj', '/CN=Pocket Steps', '-keyout', key, '-out', cert,
    ]);
    return (await readFile(key, 'utf8')) + (await readFile(cert, 'utf8'));
  } finally {
    await rm(temporary, { recursive: true });
  }
}

const digest = (text) => createHash('sha256').update(text).digest('base64url');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const isRecord = (value) => typeof value === 'object' && value !== null;
const cleanName = (name) =>
  (typeof name === 'string' ? name.replace(/[\p{C}]/gu, '').trim().slice(0, 40) : '') || 'iPhone';

const readIfPresent = (file) =>
  readFile(file, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });

async function writePrivate(file, text) {
  await writeFile(`${file}.new`, text, { mode: 0o600 });
  await rename(`${file}.new`, file);
}
