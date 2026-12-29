// Where the demo gets everything: from a pretend walk that is already under way.
// The build puts this in place of source.js.

import { openBoards } from './boards.js';
import { dateHere, pretendLeaderboard, pretendYear } from './pretend.js';
import { applyMessage, startWalk } from './walk.js';
import { wholeYear } from './year.js';

const CADENCE = 1.7; // steps per second

export const words = { lost: '', lostHelp: '', scanHelp: '', openHelp: '', privacy: 'These steps are made up. The real page gets them from your iPhone.' };
export const hasDemo = false;
export const hasSound = true;
export const lateMs = 6000;

let steps = 980;
let seq = 0;
const now = Date.now();
let walk = startWalk({ session: crypto.randomUUID(), startedAt: now - (steps / CADENCE) * 1000 }, now);

export function listen({ onUp, onState }) {
  const send = () => {
    const message = { type: 'update', seq: seq++, steps, today: 3120 + steps, day: dateHere(), cadence: CADENCE, background: true };
    walk = applyMessage(walk, message, Date.now());
    boards.then((it) => it.follow(walk));
    onState({ phoneConnected: true, paired: true, pairingLink: null, walk, hasHistory: true, hasLeaderboard: true });
  };
  onUp();
  send();
  setInterval(send, 2000);
  // Steps arrive in small batches, the way iOS delivers them.
  setInterval(() => {
    steps += 4 + Math.floor(Math.random() * 3);
    send();
  }, 2800);
  // Browsers slow down hidden tabs, so catch up on return.
  document.addEventListener('visibilitychange', send);
  // Skip ahead, to see how the hills look later in a walk.
  for (const button of document.querySelectorAll('[data-steps]')) {
    button.addEventListener('click', () => {
      steps = Number(button.dataset.steps);
      walk = { ...walk, startedAt: Date.now() - (steps / CADENCE) * 1000, steps };
      send();
    });
  }
}

// A year of pretend steps, and a leaderboard of made-up people. Nothing here goes online.
const year = pretendYear();
const people = pretendLeaderboard({ isMoving: true });
const ask = async (url, { headers, body }) => {
  const { status, answer } = people.answer({ path: new URL(url).pathname, body: body ? JSON.parse(body) : {}, isSignedIn: Boolean(headers.authorization) });
  return new Response(answer === undefined ? '' : JSON.stringify(answer), { status });
};
let account = null;
const boards = openBoards({
  project: { url: 'https://pretend.invalid', key: '' },
  store: { load: async () => account, save: async (now) => (account = now) },
  sendEvery: 2000,
  ask,
}).then(async (it) => {
  it.addDays(year.days);
  await it.join('Ana');
  return it;
});

export const readHistory = async () => wholeYear(year, walk, []);
export const readBoard = async (which) => (await boards).read(which);
export const changeBoard = async (action, { nickname, reason, isOn } = {}) => {
  const it = await boards;
  const actions = { join: () => it.join(nickname), hide: () => it.hide(nickname), report: () => it.report(nickname, reason), 'show-everyone': () => it.showEveryone(), global: () => it.setGlobal(isOn), delete: () => it.deleteMe() };
  return (await actions[action]()) ?? {};
};

// There is no iPhone here to pair or disconnect.
export const startPairing = async () => false;
export const cancelPairing = () => {};
export const disconnect = null;
