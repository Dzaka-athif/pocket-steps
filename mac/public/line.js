// The blue line. Each step sends one wave along it, and the pointer can pluck
// it like a string. The two movements are added together.

import { GAP, createString } from '/string.js';

const WAVE = 260; // pixels between crests
const LIVELY = 44; // wave height when a walk starts or the line is plucked
const CALM = 26; // wave height once it has been going for a while
const LIVELY_MS = 10_000;
const HOLD_MS = 1200; // a pointer left resting on the line lets go
const NUDGE = 3; // smaller moves are a shaking desk, not a person
const REBOUND_MS = 200; // one pass strikes once, even if the line swings back into it
const FLICK = 500; // pixels per second; faster than this strikes instead of catching
const PLAYFUL = 2500; // faster than anyone moves to reach a button
const BREAK_AT = 0.62; // where the line parts, across its width
const BREAK_WIDTH = 72;

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

export function createLine(svg) {
  const path = svg.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let middle = 0;
  let string = createString(2);
  let travelled = 0; // steps since the page opened
  let speed = 0; // steps per second, eased towards target
  let target = 0;
  let lively = 1; // 1 is full height, 0 is calm
  let livelyUntil = 0;
  let swell = 0; // a small lift when new steps arrive
  let isStill = false; // waves stop travelling, but plucking still works
  let isBroken = false;
  let parting = 0; // 0 is whole, 1 is fully apart
  let last = null;
  let frame = null;
  let pointer = null; // { x, y, at }, updated only by real moves
  let held = false;
  let struckAt = -Infinity;

  const room = () => clamp(middle - 6, 0, 110);
  const wave = (x) => {
    const height = Math.min(middle * 0.6, CALM + (LIVELY - CALM) * lively) * (1 + 0.15 * swell);
    return height * Math.min(1, speed / 1.2) * Math.sin((x / WAVE + travelled) * Math.PI * 2);
  };
  // How far a point is from where the line would be if left alone.
  const reach = ({ x, y }) => y - middle - wave(x);
  const isBelow = (point) => reach(point) > string.at(point.x);

  function draw() {
    const center = svg.clientWidth * BREAK_AT;
    let d = '';
    let pen = 'M';
    for (let i = 0; i < string.points; i++) {
      const x = i * GAP;
      let y = middle + wave(x) + string.at(x);
      if (parting > 0) {
        const past = Math.abs(x - center) - (BREAK_WIDTH / 2) * parting;
        if (past < 0) {
          pen = 'M';
          continue;
        }
        y += 22 * parting * Math.exp(-past / 36); // the loose ends hang down
      }
      d += `${pen}${x} ${y.toFixed(1)}`;
      pen = 'L';
    }
    path.setAttribute('d', d);
  }

  function settle() {
    string = createString(string.points);
    held = false;
    speed = target;
    lively = 0;
    swell = 0;
    parting = isBroken ? 1 : 0;
    draw();
  }

  function tick(now) {
    if (reduced.matches) {
      frame = null;
      last = null;
      settle();
      return;
    }
    const isCalm = !held && string.isResting();
    // The wave alone looks the same at 60 frames a second, and costs half as much.
    if (isCalm && last !== null && now - last < 12) {
      frame = requestAnimationFrame(tick);
      return;
    }
    // Browsers pause this in hidden tabs, so never try to catch up.
    const seconds = last === null ? 0 : Math.min((now - last) / 1000, 0.05);
    last = now;
    const ease = (from, to, rate) => {
      const next = from + (to - from) * Math.min(1, seconds * rate);
      return Math.abs(to - next) < 0.01 ? to : next;
    };
    speed = ease(speed, target, 4);
    lively = ease(lively, now < livelyUntil ? 1 : 0, now < livelyUntil ? 4 : 1);
    swell = ease(swell, 0, 2.5);
    parting = ease(parting, isBroken ? 1 : 0, 7);
    if (!isStill) travelled += speed * seconds;
    if (held && now - pointer.at > HOLD_MS) held = false;
    string.advance(seconds, held ? { x: pointer.x, reach: reach(pointer) } : null);
    draw();
    const isSettled = speed === target && lively === 0 && swell === 0 && parting === (isBroken ? 1 : 0);
    if (isCalm && isSettled && (target === 0 || isStill)) {
      frame = null;
      last = null;
    } else {
      frame = requestAnimationFrame(tick);
    }
  }
  const start = () => {
    if (frame === null && !reduced.matches) frame = requestAnimationFrame(tick);
  };
  const strike = (x, force) => {
    string.strike(x, force * (room() / 110));
    start();
  };

  addEventListener('pointermove', (event) => {
    if (reduced.matches || !middle) return;
    const box = svg.getBoundingClientRect();
    const now = { x: event.clientX - box.left, y: event.clientY - box.top, at: performance.now() };
    const before = pointer;
    if (before && Math.hypot(now.x - before.x, now.y - before.y) < NUDGE) return;
    pointer = now;
    if (!before) return;

    if (held) {
      livelyUntil = now.at + 3000;
      // Pulled too far: it slips off and rings.
      if (Math.abs(reach(now)) > room()) held = false;
      return;
    }
    // Both ends are compared with the line as it is now, so a wave passing a
    // pointer that isn't moving never counts as crossing it.
    if (isBelow(before) === isBelow(now) || now.x < 0 || now.x > box.width) return;
    if (now.at - struckAt < REBOUND_MS) return;
    // Resting first doesn't make the move that follows any slower.
    const seconds = clamp(now.at - before.at, 1, 40) / 1000;
    const pace = Math.hypot(now.x - before.x, now.y - before.y) / seconds;
    // Crossing the line on the way to something else shouldn't wake it up.
    if (pace < FLICK || pace > PLAYFUL) livelyUntil = now.at + 3000;
    if (pace >= FLICK) {
      struckAt = now.at;
      strike(now.x, Math.sign(now.y - before.y) * clamp(pace * 0.35, 150, 2200));
    } else held = Math.abs(reach(now)) <= room();
    start();
  });
  document.documentElement.addEventListener('pointerleave', () => {
    held = false;
    pointer = null;
  });

  new ResizeObserver(() => {
    middle = svg.clientHeight / 2;
    const points = Math.ceil(svg.clientWidth / GAP) + 1;
    if (points !== string.points) string = createString(points);
    draw();
  }).observe(svg);
  reduced.addEventListener('change', () => (reduced.matches ? settle() : start()));

  const change = () => (reduced.matches ? settle() : start());
  return {
    /** Steps per second. Zero lets the line settle flat. */
    setPace(stepsPerSecond) {
      const next = Math.min(stepsPerSecond, 4);
      if (next === target) return;
      if (target === 0) livelyUntil = performance.now() + LIVELY_MS;
      target = next;
      change();
    },
    /** New steps really arrived. */
    lift() {
      swell = 1;
    },
    /** One clear note, for the start or end of something. */
    ring() {
      if (!reduced.matches) strike(svg.clientWidth * 0.5, 1700);
    },
    setBroken(next) {
      if (next === isBroken) return;
      isBroken = next;
      change();
    },
    setStill(next) {
      isStill = next;
      change();
    },
  };
}
