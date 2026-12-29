// Lets the small window open by itself. Chrome and Edge only allow that while a page is
// playing sound, and once the page hears about the switch it's too late to start. So a short
// sound starts when you look like you're leaving, and stops when the window is open or you're back.

import { canFloat } from './float.js';
import { hasSound } from './source.js';

const RECORDED_PACE = 1.7; // steps per second in steps.ogg
const VOLUME = 0.4;
const FADE_MS = 200;
const FRAME_MS = 20;
const LONGEST_MS = 2500; // you didn't leave after all
const TRIES = 2; // for another app covering the page, which not every browser counts as leaving

/** Asks the browser to call `open` when you switch to another tab, saying if that was by itself. Says whether it can. */
function onLeave(open) {
  try {
    // It's also asked for from the browser's own media controls, which is you doing it.
    navigator.mediaSession.setActionHandler('enterpictureinpicture', ({ enterPictureInPictureReason: why }) => open(why !== 'useraction'));
    return true;
  } catch {
    return false; // it doesn't know that one
  }
}

/** One sound that starts at once and fades out. */
function createLoop(file) {
  const audio = new Audio();
  audio.preload = 'none'; // most people never turn it on
  audio.src = file;
  audio.loop = true;
  audio.preservesPitch = false;
  let isNeeded = false;
  let fading = null;
  // The keyboard's play key could start it without asking the page.
  audio.addEventListener('play', () => isNeeded || audio.pause());
  return {
    load: () => (audio.preload = 'auto'),
    start(speed) {
      isNeeded = true;
      clearInterval(fading);
      audio.volume = VOLUME;
      audio.playbackRate = speed;
      if (audio.paused) audio.play().catch(() => {}); // not before your first click on the page
    },
    stop() {
      if (!isNeeded) return;
      isNeeded = false;
      fading = setInterval(() => {
        audio.volume = Math.max(0, audio.volume - (VOLUME * FRAME_MS) / FADE_MS);
        if (audio.volume) return;
        clearInterval(fading);
        audio.pause();
        audio.currentTime = 0;
      }, FRAME_MS);
    },
  };
}

/** What makes the small window open by itself, or null where nothing can. */
export function createSound({ isOn, onLeave: open, opensCovered, onCovered }) {
  if (!hasSound || !canFloat || !onLeave(open)) return null;
  const steps = createLoop('./steps.ogg');
  const hum = createLoop('./hum.ogg');
  const loops = [steps, hum];
  navigator.mediaSession.metadata = new MediaMetadata({ title: 'Your steps', artist: 'StepHum' });
  if (isOn) loops.forEach((loop) => loop.load());

  let pace = null;
  let isResting = false;
  let isInside = true; // the pointer is on the page
  let limit = null; // set while it plays
  let isTrying = false; // you went to another app, which may cover the page
  let misses = 0;
  function stop() {
    clearTimeout(limit);
    limit = null;
    isTrying = false;
    loops.forEach((loop) => loop.stop());
  }
  function play() {
    if (!isOn || isResting || pace === null) return;
    stop();
    if (pace > 0) steps.start(Math.min(1.5, Math.max(0.6, pace / RECORDED_PACE)));
    else hum.start(1);
    limit = setTimeout(() => {
      if (isTrying) misses += 1;
      stop();
    }, LONGEST_MS);
  }

  const page = document.documentElement;
  page.addEventListener('mouseleave', ({ clientX, clientY }) => {
    isInside = false;
    // Tabs are above the page or to its left. Going to another app is noticed below.
    if (clientY <= 0 || clientX <= 0) play();
  });
  page.addEventListener('mouseenter', () => {
    isInside = true;
    stop();
  });
  // Shortcuts for switching tabs and apps start with one of these.
  const isShortcut = ({ key }) => key === 'Control' || key === 'Meta';
  addEventListener('keydown', (event) => isShortcut(event) && !event.repeat && play());
  addEventListener('keyup', (event) => isShortcut(event) && isInside && stop());
  addEventListener('blur', () => {
    if (limit || (!opensCovered && misses >= TRIES)) return;
    play();
    isTrying = Boolean(limit);
  });
  addEventListener('focus', () => isInside && stop());
  // Back with the pointer still on the tabs, you may well go straight to another one.
  const comeBack = () => document.hidden || isInside || play();
  document.addEventListener('visibilitychange', comeBack);

  return {
    get isOn() {
      return isOn;
    },
    /** It's on, but browsers want a click or a key on the page before any sound. */
    get needsClick() {
      return isOn && !navigator.userActivation.hasBeenActive;
    },
    /** Nothing to do while the small window is open. */
    rest(next) {
      if (next && isTrying && !opensCovered) {
        opensCovered = true;
        onCovered();
      }
      isResting = next;
      if (isResting) stop();
      else comeBack();
    },
    /** `next` is in steps per second, 0 when you stand still, or null when there's no walk to show. */
    setPace(next) {
      pace = next;
      if (pace === null) stop();
    },
    toggle() {
      isOn = !isOn;
      if (isOn) loops.forEach((loop) => loop.load());
      else stop();
    },
  };
}
