// Stands in for the Mac server, with a pretend walk that is already under way.
// Loaded before page.js, which then opens this instead of a real connection.

import { applyMessage, startWalk } from '/walk.js';

const CADENCE = 1.7; // steps per second

class PretendWalk {
  #walk;
  #seq = 0;
  #steps = 980;

  constructor() {
    const now = Date.now();
    this.#walk = startWalk({ session: 'demo', startedAt: now - (this.#steps / CADENCE) * 1000 }, now);
    // Wait for page.js to attach its handlers.
    setTimeout(() => {
      this.onopen?.();
      this.#send();
    });
    setInterval(() => this.#send(), 2000);
    // Steps arrive in small batches, the way iOS delivers them.
    setInterval(() => {
      this.#steps += 4 + Math.floor(Math.random() * 3);
      this.#send();
    }, 2800);
    // Browsers slow down hidden tabs, so catch up on return.
    document.addEventListener('visibilitychange', () => this.#send());
  }

  /** Skip ahead, to see how the hills look later in a walk. */
  jump(steps) {
    this.#steps = steps;
    this.#walk = { ...this.#walk, startedAt: Date.now() - (steps / CADENCE) * 1000, steps };
    this.#send();
  }

  #send() {
    const message = {
      type: 'update', seq: this.#seq++, steps: this.#steps, today: 3120 + this.#steps, cadence: CADENCE, background: true,
    };
    this.#walk = applyMessage(this.#walk, message, Date.now());
    const state = { phoneConnected: true, paired: true, pairingLink: null, walk: this.#walk };
    this.onmessage?.({ data: JSON.stringify(state) });
  }
}

let walk;
globalThis.EventSource = class extends PretendWalk {
  constructor() {
    super();
    walk = this;
  }
};
for (const button of document.querySelectorAll('[data-steps]')) {
  button.addEventListener('click', () => walk.jump(Number(button.dataset.steps)));
}
