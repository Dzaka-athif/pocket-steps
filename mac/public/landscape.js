// The landscape. You move forward over it as you walk, each step lands on it,
// and the pointer can press, pull and strike it. The hills grow with the walk.

import { createGround } from '/ground.js';

const ROWS = 60;
const ACROSS = 170; // points drawn along each line
const ROW_GAP = 0.5; // ground units between lines
const NEAR = 7.6; // distance to the first line
const EYE = 4; // eye height
const STRIDE = 0.42; // ground covered by one step
const LIVELY_MS = 10_000; // bright and springy when a walk starts, then calmer
const NUDGE = 3; // smaller moves are a shaking desk, not a person
const TAP_MS = 250;
const MOUNTAINS_AT = 6000; // steps by which the hills are most of the way up

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const smooth = (t) => t * t * (3 - 2 * t);

// --- The shape of the hills -------------------------------------------------

const hash = (x, z) => {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return n - Math.floor(n);
};
function noise(x, z) {
  const cx = Math.floor(x);
  const cz = Math.floor(z);
  const u = smooth(x - cx);
  const v = smooth(z - cz);
  const near = hash(cx, cz) + (hash(cx + 1, cz) - hash(cx, cz)) * u;
  const far = hash(cx, cz + 1) + (hash(cx + 1, cz + 1) - hash(cx, cz + 1)) * u;
  return near + (far - near) * v;
}
const ridge = (x, z) => 1 - Math.abs(2 * noise(x, z) - 1);
/** Height from 0 to about 1. A low path winds through, so there's a way forward.
    `wide` is how far the path's banks spread, which depends on the screen. */
function hill(x, z, wide) {
  const path = wide * (0.24 * Math.sin(z * 0.11) + 0.12 * Math.sin(z * 0.23 + 2));
  const away = Math.abs(x - path);
  const banks = smooth(clamp((away - wide * 0.1) / wide, 0, 1));
  const peaks = 0.62 * ridge(x * 0.17, z * 0.17 + 40) ** 2 + 0.28 * ridge(x * 0.41 + 9, z * 0.41) + 0.1 * noise(x * 1.1, z * 1.1);
  const dunes = 0.09 * noise(x * 0.45 + 70, z * 0.45);
  return banks * peaks + dunes;
}

// --- Drawing ----------------------------------------------------------------

const VERTEX = `
attribute vec3 place;
attribute vec4 look;
uniform vec2 view;
varying vec4 v;
varying float far;
void main() {
  v = look;
  far = place.z;
  gl_Position = vec4(place.x / view.x * 2.0 - 1.0, 1.0 - place.y / view.y * 2.0, place.z * 2.0 - 1.0, 1.0);
}`;
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec4 v; // height, heat, slope, side of the line
varying float far;
uniform float isLine;
uniform float bright;
uniform float dawn;
uniform float lost;
uniform vec3 fade; // y where the front starts to darken, y where it ends, pixel ratio
uniform float tall;
float grain(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float y = tall - gl_FragCoord.y;
  float front = smoothstep(fade.x, fade.y, y);
  float haze = smoothstep(1.0, isLine < 0.5 ? 0.94 : 0.8, far);
  float speck = grain(gl_FragCoord.xy / fade.z) - 0.5;
  vec3 night = vec3(0.020, 0.027, 0.070);
  vec3 blue = vec3(0.115, 0.270, 1.000);
  vec3 ice = vec3(0.800, 0.865, 1.000);
  vec3 ember = vec3(1.000, 0.330, 0.170);
  float heat = clamp(v.y, 0.0, 1.0);
  float crest = smoothstep(0.55, 1.02, v.x + speck * 0.25);
  if (isLine < 0.5) {
    float lit = clamp(0.5 + v.z * 1.4, 0.0, 1.0);
    vec3 color = night + blue * (0.05 + 0.30 * v.x) * lit * bright * (0.35 + 0.65 * far);
    color += ember * (0.16 * heat + 0.32 * crest * dawn * lit);
    color += speck * 0.035 * (0.4 + lit);
    color = mix(color, night, max(front, lost * 0.8));
    gl_FragColor = vec4(color, 1.0) * haze;
    return;
  }
  vec3 color = mix(blue, ice, smoothstep(0.16, 0.62, v.x) * 0.85);
  color = mix(color, ember, crest * dawn);
  color = mix(color, mix(ice, ember, smoothstep(0.25, 0.75, heat)), smoothstep(0.04, 0.4, heat));
  float edge = 1.0 - smoothstep(0.45, 1.0, abs(v.w));
  float shown = mix(0.95, 0.5, smoothstep(0.1, 0.9, far)) * mix(0.62, 1.0, bright) + heat * 0.5;
  // With no signal, the lines break up.
  float gap = step(0.52, grain(vec2(gl_FragCoord.x / fade.z / 26.0, far * 60.0)));
  color = mix(color, vec3(0.42, 0.47, 0.66), lost);
  shown *= mix(1.0, gap * 0.55, lost) * smoothstep(0.0, 0.035, far); // the nearest ones slip away underfoot
  float a = clamp(shown, 0.0, 1.0) * edge * haze * (1.0 - 0.88 * front);
  gl_FragColor = vec4(color * a, a);
}`;

function createPainter(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return null;
  const build = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  };
  const FLOATS = 7;
  const surface = new Float32Array(ROWS * ACROSS * FLOATS);
  const lines = new Float32Array(ROWS * ACROSS * 2 * FLOATS);
  let program, buffers, uniforms;

  function setUp() {
    program = gl.createProgram();
    gl.attachShader(program, build(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, build(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.bindAttribLocation(program, 0, 'place');
    gl.bindAttribLocation(program, 1, 'look');
    gl.linkProgram(program);
    gl.useProgram(program);
    uniforms = Object.fromEntries(['view', 'isLine', 'bright', 'dawn', 'lost', 'fade', 'tall'].map((name) => [name, gl.getUniformLocation(program, name)]));
    // Far to near, so the distance shows through the haze.
    const ground = [];
    const strokes = [];
    for (let r = ROWS - 1; r >= 0; r--) {
      for (let i = 0; i < ACROSS - 1; i++) {
        const a = r * ACROSS + i;
        if (r > 0) ground.push(a, a + 1, a - ACROSS, a + 1, a + 1 - ACROSS, a - ACROSS);
        strokes.push(a * 2, a * 2 + 1, a * 2 + 2, a * 2 + 1, a * 2 + 3, a * 2 + 2);
      }
    }
    const indexed = (list) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(list), gl.STATIC_DRAW);
      return { buffer, count: list.length };
    };
    buffers = { ground: indexed(ground), strokes: indexed(strokes), surface: gl.createBuffer(), lines: gl.createBuffer() };
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
  }
  setUp();

  const pass = (buffer, data, index, isLine) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, FLOATS * 4, 0);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, FLOATS * 4, 12);
    gl.uniform1f(uniforms.isLine, isLine);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index.buffer);
    gl.drawElements(gl.TRIANGLES, index.count, gl.UNSIGNED_SHORT, 0);
  };
  return {
    surface,
    lines,
    FLOATS,
    setUp,
    paint({ width, height, ratio, bright, dawn, lost, fadeFrom, fadeTo }) {
      if (gl.isContextLost()) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform2f(uniforms.view, width, height);
      gl.uniform1f(uniforms.bright, bright);
      gl.uniform1f(uniforms.dawn, dawn);
      gl.uniform1f(uniforms.lost, lost);
      gl.uniform3f(uniforms.fade, fadeFrom * ratio, fadeTo * ratio, ratio);
      gl.uniform1f(uniforms.tall, canvas.height);
      pass(buffers.surface, surface, buffers.ground, 0);
      pass(buffers.lines, lines, buffers.strokes, 1);
    },
  };
}

// --- The landscape itself ---------------------------------------------------

/** `space` is the empty element the ground should fill, and `number` stands on the skyline above it. */
export function createLandscape(canvas, { space, number, footer }) {
  const painter = createPainter(canvas);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const heights = new Float32Array(ROWS * ACROSS); // screen y of each drawn point

  let width = 0;
  let height = 0;
  let ratio = 1;
  let horizon = 0;
  let depth = 1; // pixels from the horizon to the front
  let scale = 1; // pixels per ground unit, at distance 1
  let fadeFrom = 0;
  let ceiling = 0; // hills may cover the number's feet, and no more
  let limit = 0; // the same for waves and pulls, which may reach a little higher
  let wide = 6;
  let colGap = 0.2;
  let ground = null;
  let base = null; // resting height of every point, 0 to 1
  let first = 0; // which line of the world is nearest
  let crossed = 0; // how far we are towards the next one, 0 to 1

  let speed = 0; // steps per second, eased towards target
  let target = 0;
  let bright = 0.2;
  let livelyUntil = 0;
  let steps = 0;
  let grown = 0; // 0 to 1, eased towards what the step count calls for
  let growTo = 0;
  let lost = 0;
  let isLost = false;
  let isStill = false;
  let stride = 0; // counts steps, so each one lands
  let wave = null; // the big one, for a milestone: how far it has rolled
  let last = null;
  let frame = null;
  let pointer = null;
  let finger = null; // { x, y, z, touchedAt, moved } while holding the ground

  const amplitude = () => 0.9 + 3.1 * grown;
  const distance = (row) => NEAR + (row - crossed) * ROW_GAP;
  const columnAt = (x, z) => ((x - width / 2) * z) / scale / colGap + (ground.cols - 1) / 2;

  function fillRow(row) {
    const z = (first + row) * ROW_GAP;
    for (let c = 0; c < ground.cols; c++) base[row * ground.cols + c] = hill((c - (ground.cols - 1) / 2) * colGap, z, wide);
  }

  /** Smooth height between grid points, so near lines never look faceted. */
  function sample(values, at, t) {
    const a = values[at - 1];
    const b = values[at];
    const c = values[at + 1];
    const d = values[at + 2];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }

  /** Slows down smoothly as it nears the top, so the ground never hides the number. */
  const under = (top, y) => (y > top + 70 ? y : top + 70 * Math.exp((y - top - 70) / 70));
  const place = (rest, lift, z) => under(limit, under(ceiling, horizon + (scale * (EYE - rest * amplitude())) / z) - (scale * lift) / z);

  function measure(row, x) {
    const z = distance(row);
    const col = clamp(columnAt(x, z), 1, ground.cols - 3.001);
    const at = Math.floor(col);
    const i = row * ground.cols + at;
    const t = col - at;
    const rest = sample(base, i, t);
    const lift = sample(ground.lift, i, t);
    const pace = ground.speed[i] + (ground.speed[i + 1] - ground.speed[i]) * t;
    return { z, col, rest, lift, pace, y: place(rest, lift, z) };
  }

  function draw() {
    if (!painter || !ground) return;
    const { surface, lines, FLOATS } = painter;
    const gap = (width + 40) / (ACROSS - 1);
    for (let r = 0; r < ROWS; r++) {
      const z = distance(r);
      const deep = clamp((r - crossed + 1) / (ROWS + 1), 0, 1);
      const thick = clamp(17 / z, 0.75, 2.1) + 0.6; // half a pixel each side is soft
      const start = columnAt(-20, z);
      const stride = (gap * z) / scale / colGap;
      for (let i = 0; i < ACROSS; i++) {
        const col = clamp(start + i * stride, 1, ground.cols - 3.001);
        const at = Math.floor(col);
        const g = r * ground.cols + at;
        const t = col - at;
        const rest = sample(base, g, t);
        const lift = sample(ground.lift, g, t);
        const p = r * ACROSS + i;
        heights[p] = place(rest, lift, z);
        const s = p * FLOATS;
        const pace = ground.speed[g] + (ground.speed[g + 1] - ground.speed[g]) * t;
        surface[s] = -20 + i * gap;
        surface[s + 1] = heights[p];
        surface[s + 2] = deep;
        surface[s + 3] = clamp(rest * (0.55 + 0.6 * grown) * 1.15 + Math.max(0, lift) * 0.12, 0, 1.2);
        surface[s + 4] = Math.abs(lift) * 0.42 + Math.abs(pace) * 0.05;
      }
      for (let i = 0; i < ACROSS; i++) {
        const p = r * ACROSS + i;
        const s = p * FLOATS;
        const from = r * ACROSS + Math.max(0, i - 1);
        const to = r * ACROSS + Math.min(ACROSS - 1, i + 1);
        const slope = (heights[to] - heights[from]) / ((to - from) * gap);
        surface[s + 5] = -slope;
        const long = Math.sqrt(1 + slope * slope);
        for (let side = 0; side < 2; side++) {
          const l = (p * 2 + side) * FLOATS;
          const out = side ? thick : -thick;
          lines[l] = surface[s] - (slope / long) * out;
          lines[l + 1] = surface[s + 1] + out / long;
          lines[l + 2] = deep - 0.35 / ROWS;
          lines[l + 3] = surface[s + 3];
          lines[l + 4] = surface[s + 4];
          lines[l + 5] = -slope;
          lines[l + 6] = side ? 1 : -1;
        }
      }
    }
    // The nearest ground carries on below the screen.
    for (let i = 0; i < ACROSS; i++) {
      surface[i * FLOATS + 1] = height + 20;
      surface.fill(0, i * FLOATS + 3, i * FLOATS + 6);
    }
    painter.paint({ width, height, ratio, bright, dawn: grown, lost, fadeFrom, fadeTo: height });
  }

  function advance(seconds, now) {
    const ease = (from, to, rate) => {
      const next = from + (to - from) * Math.min(1, seconds * rate);
      return Math.abs(to - next) < 0.002 ? to : next;
    };
    speed = ease(speed, target, 3);
    const isMoving = target > 0 && !isStill;
    bright = ease(bright, isMoving ? (now < livelyUntil ? 1 : 0.66) : 0.3, isMoving && now < livelyUntil ? 3 : 0.8);
    grown = ease(grown, growTo, 1.6);
    lost = ease(lost, isLost ? 1 : 0, 6);

    if (!isStill && speed > 0) {
      crossed += (speed * STRIDE * seconds) / ROW_GAP;
      while (crossed >= 1) {
        crossed -= 1;
        first += 1;
        base.copyWithin(0, ground.cols);
        fillRow(ROWS - 1);
        ground.approach();
        if (finger) finger.z = Math.max(NEAR + 0.6, finger.z);
      }
      const before = Math.floor(stride);
      stride += speed * seconds;
      // Left, right, left, right: each step presses the ground just ahead.
      if (Math.floor(stride) > before) {
        const foot = Math.floor(stride) % 2 ? 1 : -1;
        const z = NEAR + 2.2;
        const x = width / 2 + foot * clamp(width * 0.1, 34, 110) * (NEAR / z);
        ground.strike(columnAt(x, z), (z - NEAR) / ROW_GAP + crossed, 0.55, -5.5 * (0.45 + 0.55 * bright));
      }
    }
    if (wave !== null) {
      wave += seconds * 19; // rolls to the horizon in about a second and a half
      if (wave > ROWS * ROW_GAP) wave = null;
      else {
        const row = clamp(Math.round(wave / ROW_GAP), 0, ROWS - 1);
        for (let c = 0; c < ground.cols; c++) ground.speed[row * ground.cols + c] += 3.4 * (1 - row / ROWS);
      }
    }
    let hold = null;
    if (finger) {
      const row = clamp((finger.z - NEAR) / ROW_GAP + crossed, 1, ROWS - 2);
      const here = measure(Math.round(row), finger.x);
      const wanted = here.lift + ((here.y - finger.y) * finger.z) / scale;
      hold = { col: columnAt(finger.x, finger.z), row, radius: 0.5 + finger.z * 0.055, lift: clamp(wanted, -2.2, 3.2) };
    }
    ground.advance(seconds, hold);
    return speed === target && grown === growTo && lost === (isLost ? 1 : 0) && bright === (isMoving ? 0.66 : 0.3) && (!isMoving || target === 0);
  }

  function tick(now) {
    if (reduced.matches) {
      settle();
      return;
    }
    // Browsers pause this in hidden tabs, so never try to catch up.
    const seconds = last === null ? 0 : Math.min((now - last) / 1000, 0.05);
    last = now;
    const isSettled = advance(seconds, now);
    draw();
    if (isSettled && !finger && wave === null && ground.isResting()) {
      frame = null;
      last = null;
    } else frame = requestAnimationFrame(tick);
  }
  /** One still picture, for Reduce Motion. */
  function settle() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    last = null;
    finger = null;
    wave = null;
    speed = target;
    grown = growTo;
    lost = isLost ? 1 : 0;
    bright = target > 0 ? 0.8 : 0.3;
    ground?.lift.fill(0);
    ground?.speed.fill(0);
    draw();
  }
  const change = () => {
    if (!ground) return;
    if (reduced.matches) settle();
    else if (frame === null) frame = requestAnimationFrame(tick);
  };

  // --- Touch and mouse

  /** The nearest bit of ground covering this spot on screen, or null for sky. */
  function hit(x, y) {
    for (let r = 1; r < ROWS - 6; r++) {
      const here = measure(r, x);
      if (here.y <= y) return { row: r, col: here.col, z: here.z };
    }
    return null;
  }
  const locate = (event) => ({ x: event.clientX, y: event.clientY, at: performance.now() });
  const letGo = () => {
    finger = null;
    canvas.classList.remove('held');
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button || reduced.matches || !ground) return;
    const now = locate(event);
    const spot = hit(now.x, now.y);
    pointer = now;
    if (!spot) return;
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('held');
    // Start from where the ground is, so catching it never makes it jump.
    finger = { x: now.x, y: now.y, z: spot.z, touchedAt: now.at, moved: 0 };
    change();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!event.isPrimary || reduced.matches || !ground) return;
    const now = locate(event);
    const before = pointer;
    const far = before ? Math.hypot(now.x - before.x, now.y - before.y) : 0;
    if (before && far < NUDGE) return;
    pointer = now;
    if (!before) return;
    if (finger) {
      finger.x = now.x;
      finger.y = now.y;
      finger.moved += far;
      change();
      return;
    }
    if (event.pointerType === 'touch') return;
    // A mouse passing over leaves a wake, deeper the faster it goes.
    const spot = hit(now.x, now.y);
    if (!spot) return;
    const pace = far / (clamp(now.at - before.at, 4, 40) / 1000);
    ground.strike(spot.col, spot.row, 0.4 + spot.z * 0.04, -clamp(pace / 380, 0.4, 4.5));
    change();
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!event.isPrimary || !finger) return;
    if (finger.moved < 6 && performance.now() - finger.touchedAt < TAP_MS) {
      const spot = hit(finger.x, finger.y);
      if (spot) ground.strike(spot.col, spot.row, 0.5 + spot.z * 0.05, -16);
    }
    letGo();
    change();
  });
  canvas.addEventListener('pointercancel', letGo);
  canvas.addEventListener('pointerleave', () => {
    if (!finger) pointer = null;
  });

  // --- Size

  function resize() {
    width = document.documentElement.clientWidth;
    height = innerHeight;
    if (!width || !height) return;
    // Beyond double, nobody can see the difference but the phone still pays for it.
    ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const box = space.getBoundingClientRect();
    // The farthest line meets the feet of the number. The true horizon is a bit higher.
    const farthest = NEAR + ROWS * ROW_GAP;
    const skyline = box.top;
    const size = number.offsetParent === null ? 0 : parseFloat(getComputedStyle(number).fontSize);
    ceiling = skyline - size * 0.2;
    limit = skyline - size * 0.4;
    horizon = (skyline - (height * NEAR) / farthest) / (1 - NEAR / farthest);
    depth = Math.max(60, height - horizon);
    scale = (depth * NEAR) / EYE;
    fadeFrom = Math.min(footer.getBoundingClientRect().top - 90, skyline + (height - skyline) * 0.55);
    const wanted = Math.max(0.16, ((width + 60) * farthest) / scale / 190);
    const cols = Math.ceil(((width + 60) * farthest) / scale / wanted) + 6;
    wide = clamp((width * farthest) / scale / 11, 1.8, 6.5);
    if (!ground || cols !== ground.cols || Math.abs(wanted - colGap) > 0.0001) {
      colGap = wanted;
      ground = createGround(ROWS, cols, ROW_GAP, colGap);
      base = new Float32Array(ROWS * cols);
      for (let r = 0; r < ROWS; r++) fillRow(r);
    }
    document.documentElement.style.setProperty('--horizon', `${skyline}px`);
    draw();
    change();
  }
  const watcher = new ResizeObserver(resize);
  watcher.observe(space);
  watcher.observe(document.documentElement);
  addEventListener('resize', resize);
  reduced.addEventListener('change', change);
  canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => {
    painter.setUp();
    draw();
  });

  return {
    /** Steps per second. Zero brings you to a stop. */
    setPace(stepsPerSecond) {
      const next = Math.min(stepsPerSecond, 4);
      if (next === target) return;
      if (target === 0) livelyUntil = performance.now() + LIVELY_MS;
      target = next;
      change();
    },
    /** The hills grow and warm with the count. */
    setSteps(next) {
      if (next === steps) return;
      steps = next;
      growTo = 1 - Math.exp(-steps / MOUNTAINS_AT);
      document.documentElement.style.setProperty('--dawn', clamp((growTo - 0.2) * 1.3, 0, 1).toFixed(3));
      change();
    },
    /** One big wave to the horizon: every thousand steps, and at the end. */
    ring() {
      if (reduced.matches || !ground || isStill) return;
      wave = 0;
      change();
    },
    setBroken(next) {
      if (next === isLost) return;
      isLost = next;
      change();
    },
    setStill(next) {
      isStill = next;
      change();
    },
  };
}
