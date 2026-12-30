// The landscape. You move forward over it as you walk, each step lands on it,
// and the pointer can press, pull and strike it. The hills grow with the walk.

import { createGround } from './ground.js';

const ROWS = 70;
const ROW_GAP = 0.43; // ground units between lines
const NEAR = 7.6; // distance to the first line
const EYE = 4; // eye height
const STRIDE = 0.42; // ground covered by one step
const FOOTFALL = { radius: 0.6, force: -5.5 }; // how each step lands
const SMALL_FOOTFALL = { radius: 1.8, force: -9 }; // wider and harder, or you'd miss it in the small window
const LIVELY_MS = 10_000; // bright and springy when a walk starts, then calmer
const HIGHEST = 7; // how far a hill can be pulled up, in ground units
const NUDGE = 3; // smaller moves are a shaking desk, not a person
const TAP_MS = 250;
const GLIDE_S = 0.7; // the horizon's way to where another view needs it
const SINK = 0.3; // the part of it in which the hills go flat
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
// Rounded at the very top, so peaks don't show a crease.
const ridge = (x, z) => 1.08 - Math.sqrt((2 * noise(x, z) - 1) ** 2 + 0.012);
/** Height from 0 to about 1. A low path winds through, so there's a way forward.
    `wide` is how far the path's banks spread, which depends on the screen. */
function hill(x, z, wide) {
  const path = wide * (0.24 * Math.sin(z * 0.11) + 0.12 * Math.sin(z * 0.23 + 2));
  const away = Math.abs(x - path);
  const banks = smooth(clamp(away / (wide * 1.1), 0, 1));
  // Narrow screens see less ground, so their hills stand closer together.
  const often = 0.17 + 0.028 * (6.5 - wide);
  const peaks = 0.62 * ridge(x * often, z * 0.17 + 40) ** 2 + 0.28 * ridge(x * 0.41 + 9, z * 0.41) + 0.1 * noise(x * 1.1, z * 1.1);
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
varying vec4 v; // height, heat, slope (or for lines, how much to thin out), side of the line
varying float far;
uniform float isLine;
uniform float bright;
uniform float dawn;
uniform float warm;
uniform float sweep; // where the milestone's band of light is, 0 near to 1 far
uniform float wide;
uniform float lost;
uniform vec3 fade; // y where the front starts to darken, y where it ends, pixel ratio
uniform float tall;
uniform vec4 veil; // over the number: y where that starts, how tall a comma's tail is, 0 to draw all but that or 1 for only that, how far a hill is pulled
float grain(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float y = tall - gl_FragCoord.y;
  float front = smoothstep(fade.x, fade.y, y);
  float haze = smoothstep(1.0, isLine < 0.5 ? 0.94 : 0.8, far);
  float speck = grain(gl_FragCoord.xy) - 0.5;
  vec3 night = vec3(0.020, 0.027, 0.070);
  vec3 blue = vec3(0.115, 0.270, 1.000);
  vec3 ice = vec3(0.800, 0.865, 1.000);
  vec3 ember = vec3(1.000, 0.330, 0.170);
  // The band leaves a short trail behind it.
  float past = sweep - far;
  float band = past > 0.0 ? exp(-past * 9.0) : exp(-past * past * 900.0);
  float heat = clamp(v.y + band * 0.8, 0.0, 1.0);
  // Light from the horizon hangs in the air, so distance turns to glow.
  float aside = abs(gl_FragCoord.x / wide * 2.0 - 1.0);
  float air = 0.78 * smoothstep(0.4, 1.0, far) * (1.0 - 0.45 * aside) * (1.0 - 0.75 * lost);
  vec3 glow = mix(vec3(0.110, 0.200, 0.720), vec3(0.860, 0.300, 0.230), warm);
  if (isLine < 0.5) {
    float crest = smoothstep(0.5, 1.02, v.x + speck * 0.16);
    float lit = clamp(0.5 + v.z * 1.4, 0.0, 1.0) * smoothstep(0.0, 0.12, far);
    vec3 color = night + blue * (0.05 + 0.30 * v.x) * lit * bright * (0.35 + 0.65 * far);
    color += ember * (0.16 * heat + 0.32 * crest * dawn * lit);
    color += speck * 0.035 * (0.4 + lit);
    color = mix(color, glow * 0.62, air);
    color = mix(color, night, max(front, lost * 0.8));
    // A hill pulled over the number is thin enough to read through, like warm glass.
    // It thins out a little lower down, so a comma keeps its tail.
    float over = 1.0 - smoothstep(veil.x - veil.y, veil.x, y);
    over = max(over, (1.0 - smoothstep(veil.x, veil.x + veil.y, y)) * smoothstep(0.3, 0.8, v.y) * veil.w);
    color += ember * 0.55 * veil.z;
    gl_FragColor = vec4(color, 1.0) * haze * (veil.z < 0.5 ? 1.0 - over : over * 0.42);
    return;
  }
  float crest = smoothstep(0.5, 1.02, v.x);
  vec3 color = mix(blue, ice, smoothstep(0.16, 0.62, v.x) * 0.85);
  color = mix(color, ember, crest * dawn);
  color = mix(color, mix(ice, ember, smoothstep(0.25, 0.75, heat)), smoothstep(0.04, 0.4, heat));
  color = mix(color, glow * 1.35, air * 0.8);
  // A crisp core inside a soft halo.
  float out_ = abs(v.w);
  float edge = (1.0 - smoothstep(0.17, 0.33, out_)) + (0.16 + 0.34 * heat) * (1.0 - out_) * (1.0 - out_) * bright;
  float shown = mix(0.95, 0.55, smoothstep(0.1, 0.9, far)) * (1.0 - v.z * smoothstep(0.42, 0.7, far)) * mix(0.62, 1.0, bright) + heat * 0.5;
  // With no signal, the lines break up.
  float gap = step(0.52, grain(vec2(gl_FragCoord.x / fade.z / 26.0, far * 60.0)));
  color = mix(color, vec3(0.42, 0.47, 0.66), lost);
  shown *= mix(1.0, gap * 0.55, lost) * smoothstep(0.0, 0.035, far); // the nearest ones slip away underfoot
  float a = clamp(clamp(shown, 0.0, 1.0) * edge, 0.0, 1.0) * haze * (1.0 - front);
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
  let across = 0; // points drawn along each line
  let surface, lines, program, buffers, uniforms;

  function setUp(points = across) {
    if (points !== across) {
      across = points;
      surface = new Float32Array(ROWS * across * FLOATS);
      lines = new Float32Array(ROWS * across * 2 * FLOATS);
    }
    program = gl.createProgram();
    gl.attachShader(program, build(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, build(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.bindAttribLocation(program, 0, 'place');
    gl.bindAttribLocation(program, 1, 'look');
    gl.linkProgram(program);
    gl.useProgram(program);
    uniforms = Object.fromEntries(['view', 'isLine', 'bright', 'dawn', 'warm', 'sweep', 'wide', 'lost', 'fade', 'tall', 'veil'].map((name) => [name, gl.getUniformLocation(program, name)]));
    // Far to near, so the distance shows through the haze.
    const ground = [];
    const strokes = [];
    for (let r = ROWS - 1; r >= 0; r--) {
      for (let i = 0; i < across - 1; i++) {
        const a = r * across + i;
        if (r > 0) ground.push(a, a + 1, a - across, a + 1, a + 1 - across, a - across);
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
    FLOATS,
    get across() {
      return across;
    },
    get surface() {
      return surface;
    },
    get lines() {
      return lines;
    },
    setUp,
    close: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
    paint({ width, height, ratio, bright, dawn, warm, sweep, lost, fadeFrom, fadeTo, ceiling, tail, pulled }) {
      if (gl.isContextLost()) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform2f(uniforms.view, width, height);
      gl.uniform1f(uniforms.bright, bright);
      gl.uniform1f(uniforms.dawn, dawn);
      gl.uniform1f(uniforms.warm, warm);
      gl.uniform1f(uniforms.sweep, sweep);
      gl.uniform1f(uniforms.wide, canvas.width);
      gl.uniform1f(uniforms.lost, lost);
      gl.uniform3f(uniforms.fade, fadeFrom * ratio, fadeTo * ratio, ratio);
      gl.uniform1f(uniforms.tall, canvas.height);
      const veil = (isOver) => gl.uniform4f(uniforms.veil, pulled ? ceiling * ratio : -1e4, tail * ratio, isOver, pulled);
      veil(0);
      pass(buffers.surface, surface, buffers.ground, 0);
      gl.depthMask(false);
      if (pulled) {
        // Only the front of it, or its far side would add up to something solid.
        veil(1);
        pass(buffers.surface, surface, buffers.ground, 0);
      }
      pass(buffers.lines, lines, buffers.strokes, 1);
      gl.depthMask(true);
    },
  };
}

// --- The landscape itself ---------------------------------------------------

/** `space` is the empty element the ground should fill, and `number` stands on the skyline above it.
    The ground fades out before it reaches `footer`. Without one, it runs to the bottom edge. */
export function createLandscape(canvas, { space, number, footer, onArrive }) {
  // The canvas may be in the small window, which has its own clock and size, and
  // keeps drawing while this page is hidden behind another tab.
  const view = canvas.ownerDocument.defaultView;
  const root = canvas.ownerDocument.documentElement;
  const painter = createPainter(canvas);
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)');
  let heights = null; // screen y of each drawn point

  let width = 0;
  let height = 0;
  let ratio = 1;
  let horizon = 0;
  let scale = 1; // pixels per ground unit, at distance 1
  let fadeFrom = 0;
  let fadeTo = 0;
  let feet = 0; // where the number or the chart stands
  let drop = 0; // room between the number and the valley, which the peaks grow into
  const soft = footer ? 14 : 5; // how gently, in pixels. The small window has little room.
  const footfall = footer ? FOOTFALL : SMALL_FOOTFALL;
  let ceiling = 0; // hills and waves may cover the number's feet, and no more
  let reach = 0; // but one you pull goes this much higher, to the top of the number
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
  let rise = 0; // the hills come up from flat when the page opens
  let grown = 0; // 0 to 1, eased towards what the step count calls for
  let growTo = 0;
  let lost = 0;
  let isLost = false;
  let isStill = false;
  let stride = 0; // counts steps, so each one lands
  let wave = null; // the big one, for a milestone: how far it has rolled
  let isNextWave = false; // another follows once it's there
  let last = null;
  let frame = null;
  let pointer = null;
  let glide = null; // { from, to, start, at, isFar } while the horizon moves to where another view needs it
  let finger = null; // { x, y, z, slip, extra, touchedAt, moved } while holding the ground

  const amplitude = () => (0.9 + (1.55 + 0.31 * (wide - 1.8)) * grown) * rise * (2 - rise) * sunk();
  // On the way to another view the hills sink, and come up again at the new horizon.
  const sunk = () => (!glide?.isFar ? 1 : glide.at < SINK ? 1 - smooth(glide.at / SINK) : smooth((glide.at - SINK) / (1 - SINK)));
  // Hills sink a little as they reach you, or one would block the view.
  const nearby = (z) => 0.4 + 0.6 * smooth(clamp((z - NEAR) / 6, 0, 1));
  const warmth = () => clamp((grown - 0.2) * 1.3, 0, 1);

  /** The valley sinks as the walk goes on, which leaves the peaks room to stand up. */
  function aim() {
    const farthest = NEAR + ROWS * ROW_GAP;
    const skyline = feet + drop * (0.12 + 0.88 * grown);
    // The nearest lines are fading out. With nothing below them, they do that past the edge.
    const floor = footer ? height : feet + (height - feet) * 1.35;
    horizon = (skyline - (floor * NEAR) / farthest) / (1 - NEAR / farthest);
    scale = (Math.max(60, floor - horizon) * NEAR) / EYE;
    root.style.setProperty('--horizon', `${skyline.toFixed(1)}px`);
    root.style.setProperty('--dawn', warmth().toFixed(3));
  }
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
  const under = (top, y) => (y > top + soft ? y : top + soft * Math.exp((y - top - soft) / soft));
  const place = (rest, lift, z, pulled) => {
    const y = horizon + (scale * (EYE - rest * amplitude() * nearby(z) - lift)) / z;
    const low = under(ceiling, y);
    return pulled > 0 && y < ceiling + soft ? low + (under(ceiling - reach, y) - low) * Math.min(1, pulled) : low;
  };
  /** The lift that brings the ground to this height on screen: `place`, backwards. */
  const liftFor = (y, rest, z) => {
    const top = ceiling - reach;
    const free = y > top + soft ? y : top + soft + soft * Math.log(Math.max(0.05, (y - top) / soft));
    return EYE - rest * amplitude() * nearby(z) - ((free - horizon) * z) / scale;
  };
  /** It gets harder to pull the higher it goes, instead of hitting a wall. */
  const stretched = (y) => (y > ceiling || !reach ? y : ceiling - reach * (1 - Math.exp((y - ceiling) / reach)));
  const unstretched = (y) => (y > ceiling || !reach ? y : ceiling + reach * Math.log(Math.max(0.1, 1 - (ceiling - y) / reach)));

  function measure(row, x) {
    const z = distance(row);
    const col = clamp(columnAt(x, z), 1, ground.cols - 3.001);
    const at = Math.floor(col);
    const i = row * ground.cols + at;
    const t = col - at;
    const rest = sample(base, i, t);
    const lift = sample(ground.lift, i, t);
    const pace = ground.speed[i] + (ground.speed[i + 1] - ground.speed[i]) * t;
    return { z, col, rest, lift, pace, y: place(rest, lift, z, sample(ground.pulled, i, t)) };
  }

  function draw() {
    if (!painter || !ground) return;
    const { surface, lines, across, FLOATS } = painter;
    const gap = (width + 40) / (across - 1);
    // In the small window every line would blur into the next, so draw half, finer.
    const isTiny = height - feet < 160;
    const mostPulled = ground.pulled.reduce((most, value) => Math.max(most, value), 0);
    const isPulled = mostPulled > 0;
    for (let r = 0; r < ROWS; r++) {
      const z = distance(r);
      const deep = clamp((r - crossed + 1) / (ROWS + 1), 0, 1);
      const isOdd = (first + r) % 2;
      const thick = isTiny && isOdd ? 0 : clamp(13 / z, 0.5, 1.8) * (isTiny ? 3 : 4); // most of it is halo
      const thinned = isOdd && !isTiny ? 0.8 : 0; // every other line gives way in the distance
      const start = columnAt(-20, z);
      const stride = (gap * z) / scale / colGap;
      for (let i = 0; i < across; i++) {
        const col = clamp(start + i * stride, 1, ground.cols - 3.001);
        const at = Math.floor(col);
        const g = r * ground.cols + at;
        const t = col - at;
        const rest = sample(base, g, t);
        const lift = sample(ground.lift, g, t);
        const p = r * across + i;
        heights[p] = place(rest, lift, z, isPulled ? sample(ground.pulled, g, t) : 0);
        const s = p * FLOATS;
        const pace = ground.speed[g] + (ground.speed[g + 1] - ground.speed[g]) * t;
        surface[s] = -20 + i * gap;
        surface[s + 1] = heights[p];
        surface[s + 2] = deep;
        surface[s + 3] = clamp(rest * (0.55 + 0.6 * grown) * 1.15 + Math.max(0, lift) * 0.12, 0, 1.2);
        // Counts height and speed together, so the glow fades once and never flickers.
        surface[s + 4] = 0.42 * Math.sqrt(lift * lift + (pace * pace) / 11);
      }
      for (let i = 0; i < across; i++) {
        const p = r * across + i;
        const s = p * FLOATS;
        const from = r * across + Math.max(0, i - 1);
        const to = r * across + Math.min(across - 1, i + 1);
        const slope = (heights[to] - heights[from]) / ((to - from) * gap);
        surface[s + 5] = -slope;
        const long = Math.sqrt(1 + slope * slope);
        for (let side = 0; side < 2; side++) {
          const l = (p * 2 + side) * FLOATS;
          const out = side ? thick : -thick;
          lines[l] = surface[s] - (slope / long) * out;
          lines[l + 1] = surface[s + 1] + out / long;
          lines[l + 2] = deep - 0.8 / ROWS;
          lines[l + 3] = surface[s + 3];
          lines[l + 4] = surface[s + 4];
          lines[l + 5] = thinned;
          lines[l + 6] = side ? 1 : -1;
        }
      }
    }
    // The nearest ground carries on below the screen.
    for (let i = 0; i < across; i++) {
      surface[i * FLOATS + 1] = height + 20;
      surface.fill(0, i * FLOATS + 3, i * FLOATS + 6);
    }
    painter.paint({ width, height, ratio, bright, dawn: grown, warm: warmth(), sweep: wave === null ? -9 : wave / (ROWS * ROW_GAP), lost, fadeFrom, fadeTo, ceiling, tail: Math.max(1, reach * 0.2), pulled: mostPulled });
  }

  function advance(seconds, now) {
    const ease = (from, to, rate) => {
      const next = from + (to - from) * Math.min(1, seconds * rate);
      return Math.abs(to - next) < 0.002 ? to : next;
    };
    speed = ease(speed, target, 3);
    const isMoving = target > 0 && !isStill;
    bright = ease(bright, isMoving ? (now < livelyUntil ? 1 : 0.66) : 0.3, isMoving && now < livelyUntil ? 3 : 0.8);
    rise = ease(rise, 1, 2.2);
    const isGrowing = grown !== growTo;
    if (isGrowing) grown = ease(grown, growTo, 1.6);
    if (glide) {
      const was = glide.at;
      glide.at = Math.min(1, was + seconds / GLIDE_S);
      // Laid out for its new place while it's flat, when nobody can see the hills change.
      if (glide.isFar && was < SINK && glide.at >= SINK) lay(glide.to);
      const done = 1 - (1 - (glide.at - glide.start) / (1 - glide.start)) ** 3;
      put(Object.fromEntries(Object.keys(glide.to).map((key) => [key, glide.from[key] + (glide.to[key] - glide.from[key]) * done])));
      if (glide.at === 1) glide = null;
    }
    if (isGrowing || glide) aim();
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
        const z = NEAR + 5;
        const x = width / 2 + foot * clamp(width * 0.1, 34, 110) * (NEAR / z);
        ground.strike(columnAt(x, z), (z - NEAR) / ROW_GAP + crossed, footfall.radius, footfall.force * (0.45 + 0.55 * bright));
      }
    }
    if (wave !== null) {
      // One push for each line it crosses, so it's the same on every screen.
      const from = Math.floor(wave / ROW_GAP);
      wave += seconds * 17; // rolls to the horizon in under two seconds
      const to = Math.min(ROWS, Math.floor(wave / ROW_GAP));
      for (let row = from; row < to; row++) {
        for (let c = 0; c < ground.cols; c++) ground.speed[row * ground.cols + c] += 2.6 * (1 - (0.7 * row) / ROWS);
      }
      if (to === ROWS) {
        wave = isNextWave ? 0 : null;
        isNextWave = false;
        onArrive?.();
      }
    }
    let hold = null;
    if (finger) {
      const row = clamp((finger.z - NEAR) / ROW_GAP + crossed, 1, ROWS - 2);
      const here = measure(Math.round(row), finger.x);
      // Caught high up, a hill stays there, then eases to where a pull would have put it.
      finger.slip *= Math.exp(-3 * seconds);
      const wanted = liftFor(stretched(finger.y + finger.slip), here.rest, finger.z);
      // The ground pulls back, so pull a little harder until the hill is under the hand.
      finger.extra = clamp(finger.extra + (wanted - here.lift) * Math.min(1, seconds * 12), -1.5, 1.5);
      hold = { col: columnAt(finger.x, finger.z), row, radius: 0.5 + finger.z * 0.055, lift: clamp(wanted + finger.extra, -2.2, reach ? HIGHEST : 3.2) };
    }
    ground.advance(seconds, hold);
    return speed === target && !glide && rise === 1 && grown === growTo && lost === (isLost ? 1 : 0) && bright === (isMoving ? 0.66 : 0.3) && (!isMoving || target === 0);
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
    } else frame = view.requestAnimationFrame(tick);
  }
  /** One still picture, for Reduce Motion. */
  function settle() {
    if (frame !== null) view.cancelAnimationFrame(frame);
    frame = null;
    last = null;
    finger = null;
    wave = null;
    isNextWave = false;
    speed = target;
    rise = 1;
    grown = growTo;
    if (glide) {
      put(glide.to);
      lay(glide.to);
      glide = null;
    }
    aim();
    lost = isLost ? 1 : 0;
    bright = target > 0 ? 0.8 : 0.3;
    ground?.lift.fill(0);
    ground?.speed.fill(0);
    ground?.pulled.fill(0);
    draw();
  }
  const change = () => {
    if (!ground) return;
    if (reduced.matches) settle();
    else if (frame === null) frame = view.requestAnimationFrame(tick);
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
  const locate = (event) => ({ x: event.clientX, y: event.clientY, at: view.performance.now() });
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
    finger = { x: now.x, y: now.y, z: spot.z, slip: unstretched(now.y) - now.y, extra: 0, touchedAt: now.at, moved: 0 };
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
    // A mouse passing over leaves a light wake, deeper the faster it goes.
    const spot = hit(now.x, now.y);
    if (!spot) return;
    const pace = far / (clamp(now.at - before.at, 4, 40) / 1000);
    // Presses towards a gentle speed and never past it, however many moves it takes.
    const wanted = -clamp(pace / 600, 0.3, 2.4);
    const missing = Math.min(0, wanted - measure(spot.row, now.x).pace);
    ground.strike(spot.col, spot.row, 0.35 + spot.z * 0.03, missing * Math.min(1, far / 40));
    change();
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!event.isPrimary || !finger) return;
    if (finger.moved < 6 && view.performance.now() - finger.touchedAt < TAP_MS) {
      const spot = hit(finger.x, finger.y);
      if (spot) ground.strike(spot.col, spot.row, 0.5 + spot.z * 0.05, -16);
    }
    letGo();
    change();
  });
  canvas.addEventListener('pointercancel', letGo);
  // Something else took the mouse, so there may never be a pointerup.
  canvas.addEventListener('lostpointercapture', () => {
    if (!finger) return;
    letGo();
    change();
  });
  canvas.addEventListener('pointerleave', () => {
    if (!finger) pointer = null;
  });

  // --- Size

  /** Puts the ground somewhere: its horizon, and where it fades out. */
  function put(spot) {
    ({ feet, ceiling, reach, drop, fadeFrom, fadeTo } = spot);
    aim();
  }
  /** Makes enough ground to fill the page from there. */
  function lay(spot) {
    const now = { feet, ceiling, reach, drop, fadeFrom, fadeTo };
    put(spot);
    const widest = ((width + 60) * (NEAR + ROWS * ROW_GAP)) / scale;
    put(now);
    wide = clamp(widest / 11, 1.8, 6.5);
    const wanted = Math.max(0.16, widest / 190);
    const cols = Math.ceil((widest * 1.12) / wanted) + 6;
    if (ground && cols === ground.cols && Math.abs(wanted - colGap) <= 0.0001) return;
    colGap = wanted;
    finger = null;
    ground = createGround(ROWS, cols, ROW_GAP, colGap);
    base = new Float32Array(ROWS * cols);
    for (let r = 0; r < ROWS; r++) fillRow(r);
  }
  function resize() {
    const sharp = Math.min(view.devicePixelRatio || 1, 2);
    const isSameSize = ground && ratio === sharp && width === root.clientWidth && height === view.innerHeight;
    width = root.clientWidth;
    height = view.innerHeight;
    if (!width || !height) return;
    // Beyond double, nobody can see the difference but the phone still pays for it.
    ratio = sharp;
    const size = number.offsetParent === null ? 0 : parseFloat(view.getComputedStyle(number).fontSize);
    const top = space.getBoundingClientRect().top;
    const end = footer ? footer.getBoundingClientRect().top + 8 : height * 2;
    const spot = {
      feet: top,
      ceiling: top - size * 0.04, // any higher and 5,006 loses its comma's tail and reads 5.006
      reach: size * 0.72,
      drop: footer ? clamp((height - top) * 0.14, 8, 78) : clamp((height - top) * 0.3, 18, 78),
      fadeTo: end,
      fadeFrom: footer ? Math.min(end - 90, top + (height - top) * 0.55) : height,
    };
    // Another view needs the ground somewhere else. When the page itself changes size,
    // or has only just opened, the ground goes straight there.
    if (isSameSize && rise > 0.3 && !reduced.matches) {
      const there = glide?.to ?? { feet, ceiling, reach, drop, fadeFrom, fadeTo };
      if (Object.keys(spot).every((key) => Math.abs(spot[key] - there[key]) < 0.5)) return;
      const isFar = Math.abs(spot.feet - feet) > 14 || sunk() < 1;
      // Changing again halfway: carry on from how flat the hills are now, or they'd jump.
      const start = !glide?.isFar ? 0 : glide.at < SINK ? glide.at : (SINK * (1 - glide.at)) / (1 - SINK);
      if (!isFar) lay(spot);
      glide = { from: { feet, ceiling, reach, drop, fadeFrom, fadeTo }, to: spot, start, at: start, isFar };
      return change();
    }
    glide = null;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    put(spot);
    // About every four pixels, which is as fine as the curves need.
    const across = Math.round(clamp(width / 4, 120, 380));
    if (painter && painter.across !== across) {
      painter.setUp(across);
      heights = new Float32Array(ROWS * across);
    }
    lay(spot);
    draw();
    change();
  }
  const watcher = new view.ResizeObserver(resize);
  watcher.observe(space);
  if (footer) watcher.observe(footer);
  watcher.observe(root);
  view.addEventListener('resize', resize);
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
      if (target === 0) livelyUntil = view.performance.now() + LIVELY_MS;
      target = next;
      change();
    },
    /** The hills grow and warm with the count. */
    setSteps(next) {
      if (next === steps) return;
      steps = next;
      growTo = 1 - Math.exp(-steps / MOUNTAINS_AT);
      change();
    },
    /** One big wave to the horizon: at the start and the end, and every thousand steps. */
    ring() {
      if (reduced.matches || !ground || isStill) return;
      // Starting over would make the one on its way disappear.
      if (wave === null) wave = 0;
      else isNextWave = !canvas.ownerDocument.hidden;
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
    /** The page shows something else, so the ground may be somewhere else. */
    move: resize,
    /** Lets go of the graphics memory, for when its window closes. */
    close() {
      if (frame !== null) view.cancelAnimationFrame(frame);
      watcher.disconnect();
      painter?.close();
    },
  };
}
