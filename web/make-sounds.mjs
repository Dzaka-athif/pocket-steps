// Makes the sounds in mac/public/sound.js: web/steps.ogg and web/hum.ogg. Made rather than
// recorded, so nobody else has rights to them. Needs ffmpeg:
//   node web/make-sounds.mjs

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RATE = 48_000;
const PACE = 1.7; // steps per second, the same as RECORDED_PACE in mac/public/sound.js
const STEPS = 20; // Chrome only counts sounds longer than 5 seconds
const length = Math.round((STEPS / PACE) * RATE);
const sound = new Float32Array(length);

// Always the same "random" numbers, so making it again gives the same sound.
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const between = (low, high) => low + random() * (high - low);

/** A foot meeting soft ground: a low thud, and a brush of noise with its top taken off. */
function press(at, { loud, pitch, brush, fade }) {
  let smooth = 0;
  let smoother = 0;
  let phase = 0;
  for (let i = 0; i < RATE * 0.4; i++) {
    const t = i / RATE;
    const rise = Math.min(1, t / 0.006);
    phase += (2 * Math.PI * pitch * (1 + 0.5 * Math.exp(-t / 0.02))) / RATE;
    smooth += 0.09 * (random() * 2 - 1 - smooth);
    smoother += 0.09 * (smooth - smoother);
    const thud = Math.sin(phase) * Math.exp(-t / fade);
    const rustle = smoother * brush * Math.exp(-t / (fade * 1.3));
    sound[(at + i) % length] += loud * rise * (thud + rustle); // the end runs on into the start
  }
}
for (let step = 0; step < STEPS; step++) {
  const at = Math.round(((step + 0.1) / PACE + between(-0.006, 0.006)) * RATE);
  const isLeft = step % 2 === 0;
  const loud = between(0.85, 1) * (isLeft ? 1 : 0.9);
  press(at, { loud, pitch: between(82, 88) * (isLeft ? 1 : 1.08), brush: 4, fade: 0.05 }); // heel
  press(at + Math.round(between(0.085, 0.1) * RATE), { loud: loud * 0.4, pitch: between(118, 128), brush: 7, fade: 0.035 }); // toe
}
save('steps.ogg', sound, 0.5, '40k');

// Low notes, with quieter ones above because laptops can't play the lowest well. It swells
// slowly, and fades at both ends so you can't hear it start over.
const HUM = 24; // seconds
const SWELL = 6;
const notes = [[110, 1], [110.25, 0.6], [165, 0.35], [220, 0.4], [220.5, 0.25], [330, 0.1]];
const hum = Float32Array.from({ length: HUM * RATE }, (_, i) => {
  const t = i / RATE;
  const swell = 0.7 - 0.3 * Math.cos((2 * Math.PI * t) / SWELL);
  const edge = Math.min(1, t / 0.8, (HUM - t) / 0.8);
  return swell * Math.sin((edge * Math.PI) / 2) ** 2 * notes.reduce((sum, [pitch, loud]) => sum + loud * Math.sin(2 * Math.PI * pitch * t), 0);
});
save('hum.ogg', hum, 0.2, '24k');

function save(name, samples, loudest, bitrate) {
  const peak = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  const input = Buffer.from(samples.map((value) => (value / peak) * loudest).buffer);
  const out = fileURLToPath(new URL(`./${name}`, import.meta.url));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'f32le', '-ar', RATE, '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', bitrate, '-map_metadata', '-1', '-fflags', '+bitexact', out], { input });
}
