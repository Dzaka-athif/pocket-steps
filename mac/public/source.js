// Where the page gets everything: here, from the server on this Mac. The website has its own
// version of this file (web/source.js) that hears from the iPhone over the internet, and so
// does the demo (demo/source.js).

const post = (path, body) => fetch(path, { method: 'POST', ...(body && { body: JSON.stringify(body) }) }).catch(() => null);

/** How this page talks about where it runs. */
export const words = {
  lost: 'Stopped on this Mac',
  lostHelp: 'Double-click “Start Pocket Steps” on this Mac to reconnect.',
  scanHelp: 'It needs the Pocket Steps app, and the same Wi‑Fi as this Mac. Point its Camera at the code, then tap Pocket Steps.',
  openHelp: 'It connects by itself when it’s on the same Wi‑Fi as this Mac.',
  privacy: 'Encrypted, and only from the iPhone you paired. Your history stays on your iPhone and this Mac.',
  getIt: 'https://github.com/Dzaka-athif/pocket-steps',
};
export const hasDemo = false;
export const lateMs = 6000; // the iPhone sends something every 2 seconds

/** `onState` is told everything there is to show, about every 2 seconds. */
export function listen({ onUp, onDown, onState }) {
  const events = new EventSource('/events');
  events.onopen = onUp;
  events.onerror = onDown;
  events.onmessage = (event) => onState(JSON.parse(event.data));
}

/** Shows a code for another iPhone. Says whether that worked. */
export const startPairing = async () => Boolean((await post('/pair'))?.ok);
export const cancelPairing = () => post('/pair/cancel');
/** Only the website can do this. Here, the iPhone does it. */
export const disconnect = null;

/** The past year, or null when it can't be read. */
export const readHistory = () => fetch('/history').then((response) => (response.ok ? response.json() : null)).catch(() => null);

/** Asks the leaderboard. Throws a message to show. */
async function ask(response) {
  if (!response) throw new Error('Pocket Steps has stopped on this Mac.');
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error ?? 'Something went wrong. Try again.');
  return answer;
}
export const readBoard = async ({ period, group }) =>
  ask(await fetch(`/leaderboard?${new URLSearchParams({ period, ...(group && { group }) })}`).catch(() => null));
export const changeBoard = async (action, body) => ask(await post(`/leaderboard/${action}`, body));
