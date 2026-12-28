// The encrypted line between one iPhone and this page. Supabase Realtime carries the
// messages and keeps none of them. It only sees scrambled bytes on a channel with a random
// name, never the keys.
//
// Pairing:  the iPhone and the page each make a new key pair and swap the public halves. What
//           both can work out from them becomes the shared key. The QR code holds a random
//           secret that seals the swap, and a fingerprint of the page's public half, so nobody
//           who sees the code can pose as the page, and a photo of it is no use later.
// Messages: AES-GCM, with a different key in each direction, and numbers that only go up,
//           so an old message can't be played again.
// The iPhone's half is ios/PocketSteps/WebLink.swift. Change both together.

const text = new TextEncoder();
const VERSION = 'pocket-steps 1';
const EMPTY = new Uint8Array();
const PACK_FROM = 1024; // bigger messages are compressed first
const LONGEST = 2 * 1024 * 1024;

export const toBase64URL = (bytes) => {
  let all = '';
  for (let i = 0; i < bytes.length; i += 8192) all += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(all).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};
export const fromBase64URL = (value) =>
  Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const join = (...parts) => new Uint8Array(parts.flatMap((part) => [...part]));

const secretKey = (bytes) => crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveBits', 'deriveKey']);
const hkdf = (info, salt = EMPTY) => ({ name: 'HKDF', hash: 'SHA-256', salt, info: typeof info === 'string' ? text.encode(info) : info });

/** Everything that follows from one shared secret. The keys can be stored, but never read out. */
async function keysFrom(secret) {
  const base = await secretKey(secret);
  const key = (direction) =>
    crypto.subtle.deriveKey(hkdf(`${VERSION} ${direction}`), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const [name, fromPhone, fromPage] = await Promise.all([
    crypto.subtle.deriveBits(hkdf(`${VERSION} channel`), base, 128),
    key('from iPhone'),
    key('from page'),
  ]);
  return { channel: [...new Uint8Array(name)].map((n) => n.toString(16).padStart(2, '0')).join(''), fromPhone, fromPage };
}

const through = async (bytes, stream) => {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > LONGEST) throw new Error('Too long');
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
};

/** 12 random bytes, then the sealed message: one byte that says if it's compressed, then JSON. */
export async function seal(key, message) {
  const json = text.encode(JSON.stringify(message));
  const isPacked = json.length > PACK_FROM;
  const body = isPacked ? await through(json, new CompressionStream('deflate-raw')) : json;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join([isPacked ? 1 : 0], body));
  return toBase64URL(join(iv, new Uint8Array(sealed)));
}
/** The message, or null when it wasn't sealed with this key. */
export async function unseal(key, box) {
  try {
    const bytes = fromBase64URL(box);
    const open = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)));
    const body = open.subarray(1);
    return JSON.parse(new TextDecoder().decode(open[0] === 1 ? await through(body, new DecompressionStream('deflate-raw')) : body));
  } catch {
    return null;
  }
}

const curve = { name: 'ECDH', namedCurve: 'P-256' };
export async function newPair() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(curve, false, ['deriveBits']);
  return { privateKey, open: new Uint8Array(await crypto.subtle.exportKey('raw', publicKey)) };
}
/** What both sides work out from their own private half and the other's public half. */
export async function agree({ secret, mine, theirs, phone, page }) {
  const other = await crypto.subtle.importKey('raw', theirs, curve, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, mine, 256);
  const info = join(text.encode(`${VERSION} pairing`), phone, page);
  return keysFrom(new Uint8Array(await crypto.subtle.deriveBits(hkdf(info, secret), await secretKey(shared), 256)));
}
export const codeKeys = keysFrom;

/** What the QR code holds: 16 random bytes, then the start of the page's fingerprint. */
export async function newCode(page) {
  return join(crypto.getRandomValues(new Uint8Array(16)), await fingerprint(page));
}
const fingerprint = async (page) => new Uint8Array(await crypto.subtle.digest('SHA-256', page)).subarray(0, 16);
export const isPageOf = async (code, page) => toBase64URL(await fingerprint(page)) === toBase64URL(code.subarray(16));

/** What the QR code says. The iPhone app opens it. */
export const pairingLink = (secret) => `pocketsteps://pair?v=2&k=${toBase64URL(secret)}`;

const BEAT_MS = 25_000; // Supabase hangs up after about a minute without one
const ANSWER_MS = 6000;
const LONGEST_WAIT_MS = 15_000;

/**
 * One connection to Supabase, for any number of channels. It has no timer of its own: call
 * `tick` every couple of seconds. `onChange` is told when it starts or stops working.
 */
export function openLine({ project, onChange = () => {}, Socket = globalThis.WebSocket, now = Date.now }) {
  const channels = new Map(); // name -> { hear, onJoin, isJoined, joinedBy, askedAt }
  let socket = null;
  let tries = 0;
  let retryAt = 0;
  let ref = 0;
  let beatAt = 0;
  let waitingSince = null; // for an answer to a beat or the connection itself
  let emptySince = null; // nobody needs the connection
  let wasUp = false;
  let isStopped = false;

  const isUp = () => socket?.readyState === 1 && [...channels.values()].every((it) => it.isJoined);
  const report = () => {
    if (isUp() === wasUp) return;
    wasUp = !wasUp;
    if (wasUp) tries = 0;
    onChange(wasUp);
  };
  const push = (topic, event, payload, joinedBy = channels.get(topic.slice(9))?.joinedBy) => {
    ref += 1;
    socket.send(JSON.stringify({ topic, event, payload, ref: String(ref), ...(event !== 'heartbeat' && { join_ref: joinedBy ?? String(ref) }) }));
    return String(ref);
  };
  const enter = (name) => {
    if (socket?.readyState !== 1) return;
    const it = channels.get(name);
    it.joinedBy = null;
    it.askedAt = now();
    it.joinedBy = push(`realtime:${name}`, 'phx_join', {
      config: { broadcast: { ack: false, self: false }, presence: { enabled: false }, private: false },
    });
  };
  const drop = () => {
    const old = socket;
    socket = null;
    for (const it of channels.values()) it.isJoined = false;
    waitingSince = null;
    tries += 1;
    retryAt = now() + Math.min(LONGEST_WAIT_MS, 500 * 2 ** Math.min(tries, 6)) * (0.75 + Math.random() / 2);
    if (old) {
      old.onopen = old.onmessage = old.onclose = old.onerror = null;
      old.close();
    }
    report();
  };
  const connect = () => {
    const fresh = new Socket(`${project.url.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(project.key)}&vsn=1.0.0`);
    socket = fresh;
    waitingSince = now();
    fresh.onopen = () => {
      waitingSince = null;
      beatAt = now();
      for (const name of channels.keys()) enter(name);
      report();
    };
    fresh.onclose = fresh.onerror = () => socket === fresh && drop();
    fresh.onmessage = ({ data }) => {
      let m;
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      if (m.topic === 'phoenix') {
        waitingSince = null;
        return;
      }
      const name = m.topic?.slice(9);
      const it = channels.get(name);
      if (!it) return;
      if (m.event === 'broadcast' && m.payload?.event === 'm' && typeof m.payload.payload?.b === 'string') return it.hear(m.payload.payload.b);
      if (m.event === 'phx_reply' && m.ref === it.joinedBy) {
        if (m.payload?.status !== 'ok') return drop();
        it.isJoined = true;
        report();
        it.onJoin?.();
      }
      // Thrown off the channel, for example when Supabase restarts.
      if ((m.event === 'phx_error' || m.event === 'phx_close') && (m.ref == null || m.ref === it.joinedBy)) drop();
    };
  };

  return {
    get isUp() {
      return isUp();
    },
    tick() {
      if (isStopped) return;
      if (!socket) {
        if (channels.size && now() >= retryAt) connect();
        return;
      }
      emptySince = channels.size ? null : (emptySince ?? now());
      if (emptySince !== null && now() - emptySince > 3000) return drop();
      if (waitingSince !== null && now() - waitingSince > ANSWER_MS) return drop();
      if (socket.readyState === 1 && [...channels.values()].some((it) => !it.isJoined && now() - it.askedAt > ANSWER_MS)) return drop();
      if (socket.readyState === 1 && now() - beatAt > BEAT_MS) {
        beatAt = now();
        waitingSince ??= now();
        push('phoenix', 'heartbeat', {});
      }
    },
    /** The iPhone went quiet. Finds out if this connection died without saying so. */
    check() {
      if (socket?.readyState !== 1 || waitingSince !== null || now() - beatAt < 5000) return;
      beatAt = -Infinity;
      this.tick();
    },
    /** Try again now, for example when the computer is back online. */
    hurry() {
      if (socket) return;
      retryAt = 0;
      this.tick();
    },
    /** The computer went offline, which the connection may take a minute to notice. */
    cut() {
      if (socket) drop();
    },
    /** `hear` gets each sealed message, and `onJoin` runs every time the channel is ready. */
    listen(name, hear, onJoin) {
      channels.set(name, { hear, onJoin, isJoined: false, joinedBy: null, askedAt: now() });
      enter(name);
      report();
      this.tick();
    },
    leave(name) {
      const it = channels.get(name);
      if (!channels.delete(name)) return;
      if (socket?.readyState === 1) push(`realtime:${name}`, 'phx_leave', {}, it.joinedBy);
      report();
    },
    /** Says whether it was sent. There's no way to know whether it arrived. */
    send(name, box) {
      if (socket?.readyState !== 1 || !channels.get(name)?.isJoined) return false;
      push(`realtime:${name}`, 'broadcast', { type: 'broadcast', event: 'm', payload: { b: box } });
      return true;
    },
    stop() {
      isStopped = true;
      channels.clear();
      drop();
    },
  };
}
