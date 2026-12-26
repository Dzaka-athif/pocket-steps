// A stretched string that can be pulled, struck, and left to settle.

export const GAP = 6; // pixels between points
const TENSION = 900; // how fast a pluck travels, in pixels per second
const RETURN = 40; // how hard the string is drawn back to rest
const DAMPING = 2;
const SMOOTHING = 40; // takes out jagged ripples quickly
// Always step by the same amount. Uneven steps feed energy into the string
// until it flies off the screen.
const STEP = 1 / 480;
// Where the string is moved this far, it goes slack and stops carrying the wave.
const SLACK_AT = 14; // pixels
const SLACKEN = 18; // how quickly that happens, per second
const TIGHTEN = 1.4; // how quickly the wave comes back

export function createString(points) {
  const offset = new Float64Array(points);
  const velocity = new Float64Array(points);
  const push = new Float64Array(points);
  const slack = new Float64Array(points);
  const end = points - 1;
  const pull = (TENSION / GAP) ** 2;
  let owed = 0;

  const nearest = (x) => Math.max(0, Math.min(end, Math.round(x / GAP)));
  const bend = (values, i) => values[Math.max(0, i - 1)] - 2 * values[i] + values[Math.min(end, i + 1)];

  return {
    points,
    at: (x) => offset[nearest(x)],
    /** 0 carries the wave in full, 1 not at all. */
    slackAt: (x) => slack[nearest(x)],

    /** Move forward in time. `finger` is where it's being held, if anywhere. */
    advance(seconds, finger = null) {
      for (owed += seconds; owed >= STEP; owed -= STEP) {
        for (let i = 0; i <= end; i++) {
          push[i] = pull * bend(offset, i) + SMOOTHING * bend(velocity, i) - RETURN * offset[i] - DAMPING * velocity[i];
        }
        for (let i = 0; i <= end; i++) {
          velocity[i] += push[i] * STEP;
          offset[i] += velocity[i] * STEP;
          const loose = Math.min(1, Math.abs(offset[i]) / SLACK_AT);
          slack[i] += (loose - slack[i]) * (loose > slack[i] ? SLACKEN : TIGHTEN) * STEP;
        }
        if (finger) {
          // Rounded like a fingertip.
          const center = nearest(finger.x);
          for (let i = Math.max(0, center - 4); i <= Math.min(end, center + 4); i++) {
            const away = (i * GAP - finger.x) / 24;
            offset[i] += (finger.reach * (1 - 0.07 * away * away) - offset[i]) * 0.2;
            velocity[i] = 0;
          }
        }
      }
    },

    strike(x, force) {
      for (let i = 0; i <= end; i++) velocity[i] += force * Math.exp(-(((i * GAP - x) / 45) ** 2));
    },

    isResting: () => offset.every((o) => Math.abs(o) < 0.2) && velocity.every((v) => Math.abs(v) < 4) && slack.every((s) => s < 0.02),
  };
}
