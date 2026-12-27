// Which view the page shows: the walk, History or the leaderboard. It's kept in the
// address, so Back and refresh work.

const VIEWS = ['walk', 'history', 'leaderboard'];
const listeners = [];
const named = () => (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'walk');
let shown = named();

export const viewNow = () => shown;
/** Runs now, and each time the view changes. */
export function onView(run) {
  listeners.push(run);
  run(shown);
}
addEventListener('hashchange', () => {
  if (named() === shown) return;
  shown = named();
  for (const run of listeners) run(shown);
});
