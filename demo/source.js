// Where the demo gets everything: from a pretend walk that is already under way.
// The build puts this in place of source.js.

import { applyMessage, startWalk } from './walk.js';

const CADENCE = 1.7; // steps per second

export const words = { lost: '', lostHelp: '', scanHelp: '', openHelp: '', getIt: '', privacy: 'These steps are made up. The real page gets them from your iPhone.' };
export const hasDemo = false;
export const lateMs = 6000;

let steps = 980;
let seq = 0;
const now = Date.now();
let walk = startWalk({ session: 'demo', startedAt: now - (steps / CADENCE) * 1000 }, now);

export function listen({ onUp, onState }) {
  const send = () => {
    const message = { type: 'update', seq: seq++, steps, today: 3120 + steps, cadence: CADENCE, background: true };
    walk = applyMessage(walk, message, Date.now());
    onState({ phoneConnected: true, paired: true, pairingLink: null, walk });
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

// There is no iPhone, history or leaderboard here, so the page never asks for these.
export const startPairing = async () => false;
export const cancelPairing = () => {};
export const disconnect = null;
export const readHistory = async () => null;
export const readBoard = async () => ({ me: null });
export const changeBoard = async () => ({});
