import { confirmFirst, startBoard } from './board.js';
import { createDigits } from './digits.js';
import { canFloat, openFloat } from './float.js';
import { startHistory } from './history.js';
import { locale } from './locale.js';
import { createLandscape } from './landscape.js';
import { qrPath, qrRows } from './qr.js';
import { createSound } from './sound.js';
import { cancelPairing, disconnect, hasDemo, lateMs, listen, startPairing, words as place } from './source.js';
import { onView, viewNow } from './views.js';

const $ = (id) => document.getElementById(id);
const STILL_MS = 6000; // steps arrive about every 2.6 seconds while walking
const NO_STEPS_MS = 30_000; // from here on, say how long it has been
const USUAL_PACE = 1.7; // steps per second, until the phone reports one
const FRESH_MS = 15 * 60_000; // from here on, say when the day's steps were counted

let state = null;
let serverUp = false;
let phoneSeen = false;
let isReplacing = false; // showing a code for a different iPhone
let hasNewCode = false; // the code for it has arrived
let shownLink = null;
let wantsCode = false; // on a phone, which usually isn't where to watch
let previous = null; // what the last message said, to notice changes

const main = createLandscape($('land'), { space: $('space'), number: $('count'), footer: $('footer'), onArrive: flash });
let small = null; // the window that stays on top, while it's open
let sound = null; // what makes that window open by itself, where it can
/** Every landscape on screen does the same thing. */
const land = Object.fromEntries(
  ['setPace', 'setSteps', 'setBroken', 'setStill', 'ring'].map((name) => [
    name,
    (...values) => {
      main[name](...values);
      small?.land[name](...values);
    },
  ]),
);
// In History and the leaderboard, the hills on the page stand for the steps shown there.
let walkSteps = 0;
let viewSteps = 0;
const setHills = () => main.setSteps(viewNow() === 'walk' ? walkSteps : viewSteps);
land.setSteps = (steps) => {
  walkSteps = steps;
  setHills();
  small?.land.setSteps(steps);
};
const showIn = (view) => (steps) => {
  if (viewNow() !== view) return;
  viewSteps = steps;
  setHills();
};
/** The wave reaching the horizon lights up the sky for a moment. */
function flash() {
  $('sky').animate([{ opacity: 0 }, { opacity: 1, offset: 0.18 }, { opacity: 0 }], { duration: 1600, easing: 'ease-out', pseudoElement: '::after' });
}
const roll = createDigits($('count'));
const number = new Intl.NumberFormat(locale);
const timeOfDay = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
const set = (id, text) => {
  if ($(id).textContent !== text) $(id).textContent = text;
};
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
};
const ago = (ms) => (ms < 1000 ? 'Just now' : `${ms < 60_000 ? `${Math.floor(ms / 1000)}s` : clock(ms)} ago`);

const since = (ms) => {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  return minutes < 24 * 60 ? relative.format(-Math.floor(minutes / 60), 'hour') : relative.format(-Math.floor(minutes / 1440), 'day');
};
// Loaded up front, because it's needed just when the server has stopped.
let lostIcon = './icon-lost.svg';
fetch(lostIcon)
  .then((response) => response.text())
  .then((svg) => (lostIcon = `data:image/svg+xml,${encodeURIComponent(svg)}`))
  .catch(() => {});

/** The tab, and what a screen reader hears. Neither may change every second. */
function announce(title, status, isBroken = false) {
  if (document.title !== title) document.title = title;
  set('status', status);
  const icon = isBroken ? lostIcon : './icon.svg';
  if ($('icon').getAttribute('href') !== icon) $('icon').setAttribute('href', icon);
}

function showProblem(title, help, age = '') {
  $('problem').hidden = !title;
  if (title && serverUp && viewNow() !== 'walk') $('problem').hidden = true; // the menu says it there
  $('main').classList.toggle('stale', Boolean(title));
  $('stats').classList.toggle('stale', Boolean(title));
  if (!title) return;
  set('problem-title', title);
  set('problem-help', help);
  set('problem-age', age);
}

function showCode(link) {
  $('code').toggleAttribute('hidden', !link);
  if (!link || link === shownLink) return;
  shownLink = link;
  const rows = qrRows(link);
  const border = 3;
  const size = rows.length + border * 2;
  $('code').setAttribute('viewBox', `${-border} ${-border} ${size} ${size}`);
  $('code').firstElementChild.setAttribute('d', qrPath(rows));
}

// Nobody can scan a code with the phone that shows it.
const onPhone = matchMedia('(max-width: 40rem) and (pointer: coarse)');

function renderWaiting(isPairing) {
  const isOnPhone = isPairing && !isReplacing && !wantsCode && Boolean(place.phoneTitle) && onPhone.matches;
  land.setPace(0);
  if (!state.walk) land.setSteps(0);
  phoneSeen ||= state.phoneConnected;
  let title, help;
  if (isOnPhone) {
    title = place.phoneTitle;
    help = place.phoneHelp;
  } else if (isPairing) {
    title = 'Scan this with your iPhone';
    help = isReplacing ? `${place.scanHelp} This replaces any iPhone paired before.` : place.scanHelp;
  } else if (state.phoneConnected) {
    title = 'Tap Start walk on your iPhone';
    help = 'Then lock it and put it in your pocket. If you lock it first, iOS pauses the app.';
  } else if (phoneSeen) {
    title = 'Your iPhone disconnected before a walk started';
    help = 'Open StepHum, tap Start walk, then lock your phone.';
  } else {
    title = 'Open StepHum on your iPhone';
    help = place.openHelp;
  }
  set('waiting-title', title);
  set('waiting-help', help);
  // What this is, for someone who has never seen it.
  $('about').hidden = !place.about || !isPairing || isReplacing || isOnPhone;
  $('get-app').hidden = !place.getApp || !isPairing || isReplacing;
  $('connected').hidden = isPairing || !state.phoneConnected;
  $('show-code').hidden = isPairing || state.phoneConnected;
  const wasHidden = $('cancel').hidden;
  $('cancel').hidden = !isReplacing;
  $('see-demo').hidden = !hasDemo || !isPairing || isReplacing;
  set('see-demo', isOnPhone ? 'See a pretend walk' : 'No iPhone here? See a pretend walk');
  $('see-demo').classList.toggle('main', isOnPhone);
  $('code-anyway').hidden = !isPairing || isReplacing || !place.phoneTitle || !onPhone.matches;
  set('code-anyway', isOnPhone ? 'Show the code on this screen' : 'Hide the code');
  if (isReplacing && wasHidden) $('cancel').focus();
  showCode(isPairing && !isOnPhone ? state.pairingLink : null);
  small?.show({ number: '', words: isPairing ? 'Pair your iPhone in the StepHum tab' : title });
  announce(`${title} · StepHum`, title);
}

function renderWalk(walk, now) {
  const silent = now - walk.lastMessageAt;
  const sinceSteps = walk.lastStepAt === null ? null : now - walk.lastStepAt;
  const isLost = !serverUp || (!walk.ended && silent > lateMs);
  const isMoving = !isLost && !walk.ended && sinceSteps !== null && sinceSteps < STILL_MS;
  // After a walk, the big number is the whole day's. Pretend steps never count towards one.
  const isDay = walk.ended && !walk.pretend && Boolean(state.today);
  const shown = isDay ? state.today.steps : walk.steps;
  // The iPhone only counts the day again when StepHum is open, and you may have walked since.
  const isOld = isDay && now - state.today.at > FRESH_MS;
  const countedAt = isOld ? timeOfDay.format(state.today.at) : '';
  const dayWords = isOld ? `Steps today, as of ${countedAt}` : 'Steps today';
  const counted = isDay ? 'day' : walk.id;
  const steps = number.format(shown);
  const titleSteps = `${steps} ${isOld ? `at ${countedAt}` : isDay ? 'today' : 'steps'}`;

  phoneSeen = false;
  set('steps', steps);
  roll(steps, counted);
  land.setSteps(shown);
  $('count').classList.toggle('one', steps.startsWith('1'));
  $('walk').classList.toggle('short', steps.length < 6);
  $('walk').classList.toggle('long', steps.length > 6);
  const what = walk.pretend ? 'Pretend steps' : 'Steps';
  set('unit', isDay ? dayWords : `${what} ${walk.ended ? 'in your last walk' : 'this walk'}`);

  const isStalled = !isMoving && sinceSteps > NO_STEPS_MS;
  let status = 'Connected, no new steps';
  if (walk.ended) status = `${isDay ? 'Walk finished' : 'Finished'} ${since(now - walk.endedAt)}. Tap Start walk on your iPhone to go again.`;
  else if (sinceSteps === null) status = 'Live, waiting for your first steps';
  else if (isMoving) status = 'Live';
  else if (isStalled) status = `Connected, but no new steps for ${clock(sinceSteps)}`;
  set('state', isLost ? '' : status);
  $('state').classList.toggle('live', isMoving);
  $('walk-now').hidden = walk.ended || viewNow() === 'walk';
  $('walk-now').classList.toggle('live', isMoving);
  set('walk-now', isLost ? 'No signal' : steps);

  if (isLost && serverUp) {
    showProblem(
      'No word from your iPhone',
      'Steps catch up when it reconnects. If this lasts, unlock it and open StepHum.',
      `for ${clock(silent)}`,
    );
  }
  if (isLost) announce(`No signal · ${titleSteps}`, serverUp ? 'No word from your iPhone' : place.lost, true);
  else if (walk.ended) announce(`Finished · ${titleSteps}`, `Walk finished, ${number.format(walk.steps)} steps`);
  else if (isStalled) announce(`Still · ${steps} steps`, 'No new steps');
  else announce(`${steps} steps`, 'Live');

  const pace = walk.cadence || USUAL_PACE;
  land.setPace(isMoving ? pace : 0);
  sound?.setPace(walk.ended || isLost ? null : isMoving ? pace : 0);
  land.setBroken(isLost);
  // A clock that keeps running would say everything is fine.
  const until = walk.ended ? walk.endedAt : isLost ? walk.lastMessageAt : now;
  set('time-name', isDay ? 'Walk time' : 'Time');
  set('time', clock(until - walk.startedAt));
  const minutes = (until - walk.startedAt) / 60_000;
  const perMinute = walk.ended ? (minutes >= 1 ? walk.steps / minutes : 0) : isMoving && walk.cadence * 60;
  set('pace-name', walk.ended ? 'Average a minute' : 'Steps a minute');
  set('pace', perMinute ? number.format(Math.round(perMinute)) : '–');

  let words = isMoving ? 'Live' : 'No new steps';
  if (isLost) words = serverUp ? `No signal for ${clock(silent)}` : place.lost;
  else if (walk.ended) words = isDay ? dayWords : 'Walk finished';
  else if (sinceSteps === null) words = 'Waiting for your first steps';
  else if (isStalled) words = `No new steps for ${clock(sinceSteps)}`;
  let extra = isMoving && perMinute ? `${number.format(Math.round(perMinute))} a minute` : '';
  // The day's total always says what it is. Once that includes a time, there's no room for more.
  if (isDay) extra = isLost ? 'Steps today' : isOld ? '' : `Last walk ${number.format(walk.steps)}`;
  small?.show({
    number: steps,
    what: counted,
    words,
    // Only next to "Live". After "No new steps" it would look like how long you've stood still.
    clock: isMoving ? clock(until - walk.startedAt) : '',
    extra,
    isLive: isMoving,
    isStale: isLost,
  });
  $('today-stat').hidden = walk.ended;
  $('last-stat').hidden = !isDay;
  set('last', number.format(walk.steps));
  set('today', walk.today === null ? '–' : number.format(walk.today));

  set('updated', sinceSteps === null ? '–' : ago(sinceSteps));
  const wait = walk.ended ? walk.longestStepGapMs : Math.max(walk.longestStepGapMs, sinceSteps ?? 0);
  set('gap', sinceSteps === null ? '–' : `${(wait / 1000).toFixed(1)}s`);
}

function render() {
  const walk = state?.walk;
  const isPairing = serverUp && Boolean(state?.pairingLink) && (!state.paired || isReplacing);
  const showsWalk = Boolean(walk) && !isPairing;

  // Pairing needs the whole page.
  const canSwitch = Boolean(state?.hasHistory || state?.hasLeaderboard) && !isPairing;
  if (state && !canSwitch && viewNow() !== 'walk') location.hash = 'walk';
  const view = canSwitch ? viewNow() : 'walk';
  document.body.dataset.view = view;
  $('views').hidden = !canSwitch;
  for (const link of $('views').children) {
    if (link.hash === `#${view}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('history-view').hidden = $('history-stats').hidden = view !== 'history';
  $('board-view').hidden = view !== 'leaderboard';
  if (!showsWalk) $('walk-now').hidden = true;

  $('walk').hidden = !showsWalk || view !== 'walk';
  $('stats').hidden = !showsWalk || view !== 'walk';
  $('check').hidden = !walk;
  $('pair').hidden = !serverUp;
  $('disconnect').hidden = !serverUp || !disconnect;
  $('options').hidden = !state?.paired || isPairing;
  $('leaderboard').hidden = !state?.hasLeaderboard;
  $('past').hidden = !state?.hasHistory;
  // Once there's a menu for them, they're in Options.
  $('links').hidden = !place.hasPages || !$('options').hidden;
  $('float').hidden = !canFloat || (!small && $('options').hidden);
  const isWaiting = Boolean(sound?.needsClick) && showsWalk && !walk.ended;
  if (!isWaiting && document.activeElement === $('ready')) $('float').focus();
  $('ready').hidden = !isWaiting;
  if (!showsWalk) sound?.setPace(null);
  $('waiting').hidden = showsWalk || !state || !serverUp || view !== 'walk';

  showProblem(serverUp || !state ? null : place.lost, place.lostHelp);
  if (!showsWalk) land.setBroken(!serverUp && Boolean(state));
  if (showsWalk) renderWalk(walk, Date.now());
  else if (state && serverUp) renderWaiting(isPairing);
  else if (state) {
    land.setPace(0);
    announce(`${place.lost} · StepHum`, place.lost, true);
    small?.show({ number: '', words: place.lost, isStale: true });
  }
}

onView(() => {
  $('board').hidePopover();
  $('panel').hidePopover();
  render();
  main.move();
});
startHistory(showIn('history'));
startBoard(showIn('leaderboard'));
function up() {
  serverUp = true;
  render();
}
function down() {
  serverUp = false;
  phoneSeen = false;
  render();
}
function hear(now) {
  state = now;
  // The code is gone once it's used or runs out.
  if (isReplacing && hasNewCode && !state.pairingLink) isReplacing = false;
  hasNewCode = isReplacing && Boolean(state.pairingLink);
  render();
  const next = { id: state.walk?.id, steps: state.walk?.steps, ended: state.walk?.ended, phone: state.phoneConnected };
  if (previous) {
    const isSameWalk = next.id && next.id === previous.id;
    // One big wave when a walk starts and ends, for every thousand steps, and when a phone connects.
    const isStart = next.id && next.id !== previous.id && !next.ended;
    const isMilestone = isSameWalk && Math.floor(next.steps / 1000) > Math.floor(previous.steps / 1000);
    if (isStart || isMilestone || (isSameWalk && next.ended && !previous.ended) || (!next.id && next.phone && !previous.phone)) land.ring();
  }
  previous = next;
}
set('privacy', place.privacy);
set('about', place.about ?? '');
set('get-app', place.getApp ?? '');
for (const it of document.querySelectorAll('.links')) it.hidden = !place.hasPages;
listen({ onUp: up, onDown: down, onState: hear });
setInterval(render, 500);

async function showNewCode() {
  if (!(await startPairing())) return;
  $('panel').hidePopover();
  isReplacing = true;
  hasNewCode = Boolean(state?.pairingLink);
  render();
}
$('pair').addEventListener('click', showNewCode);
$('code-anyway').addEventListener('click', () => {
  wantsCode = !wantsCode;
  render();
});
$('show-code').addEventListener('click', showNewCode);
$('cancel').addEventListener('click', () => {
  cancelPairing();
  isReplacing = false;
  render();
  $('options').focus();
});

confirmFirst('disconnect', 'Forget it and its history? Press again', async () => {
  await disconnect();
  $('panel').hidePopover();
  $('waiting-title').focus();
});

$('float').addEventListener('click', () => (small ? small.close() : float()));
/** Says whether the small window is open now. */
async function float() {
  // Browsers can refuse, for example when another site already has one open.
  small = await openFloat({ isStill: isHeldStill, onClose: closed }).catch(() => null);
  if (!small) return false;
  set('float', 'Close small window');
  sound?.rest(true);
  // Browsers slow this page's timers right down when it's hidden, but not the small window's.
  small.view.setInterval(render, 500);
  render();
  return true;
}
function closed() {
  small = null;
  set('float', 'Keep on top');
  sound?.rest(false);
  render();
}

// Some browsers refuse to remember anything, which is no reason to stop.
const remember = (name) => ({
  get() {
    try {
      return Boolean(localStorage.getItem(name));
    } catch {
      return false;
    }
  },
  set(is) {
    try {
      localStorage.setItem(name, is ? '1' : '');
    } catch {}
  },
});
const remembered = Object.defineProperties({}, {
  still: remember('still'),
  opens: remember('opens'), // you asked for the small window to open by itself
  floats: remember('floats'), // the small window has opened by itself before
  covers: remember('covers'), // and also when another app covered the page
});
let isHeldStill = remembered.still;
function holdStill(isStill) {
  isHeldStill = isStill;
  land.setStill(isStill);
  set('still', isStill ? 'Let the hills move' : 'Pause the hills');
  remembered.still = isStill;
}
$('still').addEventListener('click', () => holdStill(!isHeldStill));
holdStill(isHeldStill);

// Opening the small window by itself, for people who ask for it. It comes with a short sound.
function showOpening() {
  $('opening').hidden = !sound;
  $('opens').checked = Boolean(sound?.isOn);
  $('allow-float').hidden = remembered.floats;
  $('why-words').textContent = remembered.floats ? 'Plays a short sound' : 'Plays a short sound, needs setup';
}
sound = createSound({
  isOn: remembered.opens,
  opensCovered: remembered.covers,
  onCovered: () => (remembered.covers = true),
  // The browser asks for this when you switch to another tab, and closes the window when you're back.
  onLeave: async (isByItself) => {
    if (small || !(await float()) || !isByItself) return;
    remembered.floats = true;
    showOpening();
  },
});
showOpening();
$('ready').addEventListener('click', render); // any click will do, so it only has to go away
$('opens').addEventListener('change', () => {
  sound.toggle();
  remembered.opens = sound.isOn;
  if (!sound.isOn) remembered.floats = false; // turning it on again shows how to allow it
  showOpening();
});
// Its details open when you point at them, and stay while you go up to the browser's settings.
let pointing = null;
function explain() {
  clearTimeout(pointing);
  $('tip').showPopover({ source: $('why') });
}
$('why').addEventListener('mouseenter', () => (pointing = setTimeout(explain, 150)));
$('why').addEventListener('mouseleave', () => clearTimeout(pointing));
$('why').addEventListener('click', (event) => {
  if (!event.detail) return; // from the keyboard, it opens and closes
  event.preventDefault();
  explain();
});
// Pointing at something else in the panel closes them, unless you were only passing over it.
let passing = null;
$('panel').addEventListener('mouseover', ({ target, currentTarget }) => {
  clearTimeout(passing);
  if (target !== currentTarget && !$('opening').contains(target)) passing = setTimeout(() => $('tip').hidePopover(), 500);
});

// One you opened yourself goes away too when you're back, but only if the next one opens by itself.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && remembered.floats && sound?.isOn) small?.close();
});
