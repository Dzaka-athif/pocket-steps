// Where the website gets everything: from your iPhone, over the internet (receiver.js).
// The page on a Mac uses mac/public/source.js instead.

import { PROJECT } from './boards.js';
import { openReceiver } from './receiver.js';
import { openStore } from './store.js';

export const words = {
  lost: 'No connection',
  lostHelp: 'Check this computer’s internet. Your iPhone keeps counting, and the steps catch up.',
  scanHelp: 'It needs the Pocket Steps app. Point its Camera at the code, then tap Pocket Steps.',
  openHelp: 'It connects by itself when it’s online.',
  privacy: 'Encrypted between your iPhone and this browser, so our server can’t read it. Your history stays on your iPhone and this computer.',
  getIt: location.origin,
};
export const hasDemo = true;
export const lateMs = 9000; // the iPhone sends something at least every 4 seconds

let ready;
export function listen({ onUp, onDown, onState }) {
  ready = start({ onUp, onDown, onState });
  ready.catch((error) => {
    console.error(error);
    onDown();
  });
}

async function start(handlers) {
  const tabs = new BroadcastChannel('pocket-steps');
  const receiver = await openReceiver({
    project: PROJECT,
    store: await openStore(),
    tell: (what) => tabs.postMessage(what),
    // Tabs share one account, and each sign-in token works once.
    alone: (run) => (navigator.locks ? navigator.locks.request('pocket-steps account', run) : run()),
    log: console.warn,
    ...handlers,
  });
  tabs.onmessage = () => receiver.reload();
  addEventListener('online', () => receiver.hurry());
  document.addEventListener('visibilitychange', () => document.hidden || receiver.hurry());
  const worker = new Worker(new URL('./tick.js', import.meta.url));
  worker.onmessage = () => receiver.tick();
  return receiver;
}

export const startPairing = async () => {
  await (await ready).startPairing();
  return true;
};
export const cancelPairing = async () => (await ready).cancelPairing();
export const readHistory = async () => (await ready).readHistory().catch(() => null);
export const readBoard = async (which) => (await ready).readBoard(which);
export const changeBoard = async (action, body) => (await ready).changeBoard(action, body);
