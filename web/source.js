// Where the website gets everything: from your iPhone, over the internet (receiver.js).
// The page on a Mac uses mac/public/source.js instead.

import { PROJECT } from './boards.js';
import { openReceiver } from './receiver.js';
import { openStore } from './store.js';

export const words = {
  lost: 'No connection',
  lostHelp: 'Check this computer’s internet. Your iPhone keeps counting, and the steps catch up.',
  about: 'Your iPhone counts your steps in your pocket. This screen shows them live.',
  scanHelp: 'Open the StepHum app, tap Scan the code and point it here.',
  openHelp: 'It connects by itself when it’s online.',
  getApp: 'The iPhone app is coming to the App Store.', // a link, once it's there
  phoneTitle: 'Your steps, live on your computer',
  phoneHelp: `Your iPhone counts them in your pocket. To start, open ${location.host} on your computer and scan its code with the StepHum app.`,
  privacy: 'Encrypted between your iPhone and this browser, so our server can’t read it. Your history stays on your iPhone and this computer.',
  invite: ({ name, invite }) => `Walk with me in “${name}” on StepHum.\n1. Get StepHum on your iPhone.\n2. On your computer, open ${location.origin}/#invite=${invite} and scan the code with the app.\n3. Open Leaderboard there, pick a nickname and choose Join.`,
  hasPages: true, // privacy and help
};
export const hasDemo = true;
export const hasSound = true;
export const lateMs = 14_000; // the iPhone sends something at least every 10 seconds

// The other views may ask for something before the page listens.
let begin;
const ready = new Promise((done) => (begin = done));
export function listen({ onUp, onDown, onState }) {
  begin(start({ onUp, onDown, onState }));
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
    // The small window counts as looking.
    isHidden: () => document.hidden && !globalThis.documentPictureInPicture?.window,
    log: console.warn,
    ...handlers,
  });
  tabs.onmessage = ({ data }) => receiver.reload(data);
  addEventListener('online', () => receiver.hurry());
  addEventListener('offline', () => receiver.offline());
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
export const disconnect = async () => (await ready).disconnect();
export const readHistory = () => ready.then((it) => it.readHistory()).catch(() => null);
export const readBoard = async (which) => (await ready).readBoard(which);
export const changeBoard = async (action, body) => (await ready).changeBoard(action, body);
