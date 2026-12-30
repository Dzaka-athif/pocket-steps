// The surface of the landscape: a grid that can be pressed, pulled, struck, and
// left to settle. Rows run into the distance. No drawing happens here.

const SPREAD = 5; // how fast a ripple travels, in ground units per second
const RETURN = 11; // how hard the ground is drawn back to rest
const DAMPING = 1.1;
const SMOOTHING = 0.0025; // takes out jagged ripples quickly
const HIGHEST = 8; // never throw the ground further up than this
const DEEPEST = -4; // or down
const CALM = 3; // ground that was pulled settles sooner, ready for the next pull
const FORGET = 1.6; // how fast it forgets it was pulled
// Always step by the same amount. Uneven steps feed energy in until it flies apart.
const STEP = 1 / 240;

export function createGround(rows, cols, rowGap, colGap) {
  const size = rows * cols;
  const lift = new Float32Array(size); // how far each point is from rest
  const speed = new Float32Array(size);
  const push = new Float32Array(size);
  const pulled = new Float32Array(size); // how much each point has been in someone's hand, 0 to 1
  const across = (SPREAD / colGap) ** 2;
  const along = (SPREAD / rowGap) ** 2;
  let owed = 0;

  /** Runs `change(index, closeness)` near a point; closeness is 1 at its center. */
  const around = (col, row, radius, change) => {
    const reachCols = Math.ceil((radius * 2.4) / colGap);
    const reachRows = Math.ceil((radius * 2.4) / rowGap);
    for (let r = Math.max(0, Math.floor(row) - reachRows); r <= Math.min(rows - 1, Math.ceil(row) + reachRows); r++) {
      for (let c = Math.max(0, Math.floor(col) - reachCols); c <= Math.min(cols - 1, Math.ceil(col) + reachCols); c++) {
        const away = Math.hypot((c - col) * colGap, (r - row) * rowGap) / radius;
        change(r * cols + c, Math.exp(-away * away));
      }
    }
  };

  function step(finger) {
    for (let r = 0; r < rows; r++) {
      const near = r > 0 ? -cols : 0;
      const far = r < rows - 1 ? cols : 0;
      for (let c = 0, i = r * cols; c < cols; c++, i++) {
        const left = c > 0 ? -1 : 0;
        const right = c < cols - 1 ? 1 : 0;
        const bendAcross = across * (lift[i + left] - 2 * lift[i] + lift[i + right]);
        const bendAlong = along * (lift[i + near] - 2 * lift[i] + lift[i + far]);
        const drag = across * (speed[i + left] - 2 * speed[i] + speed[i + right]) + along * (speed[i + near] - 2 * speed[i] + speed[i + far]);
        push[i] = bendAcross + bendAlong + SMOOTHING * drag - RETURN * lift[i] - (DAMPING + CALM * pulled[i]) * speed[i];
      }
    }
    for (let i = 0; i < size; i++) {
      speed[i] += push[i] * STEP;
      lift[i] = Math.max(DEEPEST, Math.min(HIGHEST, lift[i] + speed[i] * STEP));
    }
    if (finger) {
      around(finger.col, finger.row, finger.radius, (i, near) => {
        const hold = 0.16 * near;
        lift[i] += (finger.lift * near - lift[i]) * hold;
        speed[i] *= 1 - hold;
      });
    }
  }

  return {
    rows,
    cols,
    lift,
    speed,
    pulled,
    /** Move forward in time. `finger` is where it's being held, if anywhere. */
    advance(seconds, finger = null) {
      for (let i = 0; i < size; i++) pulled[i] = pulled[i] < 0.004 ? 0 : pulled[i] * Math.exp(-FORGET * seconds);
      if (finger) {
        // Eased in, so a hill that was kept low doesn't pop up when it's touched.
        const soon = 1 - Math.exp(-14 * seconds);
        around(finger.col, finger.row, finger.radius * 2, (i, near) => (pulled[i] += Math.max(0, near - pulled[i]) * soon));
      }
      for (owed += seconds; owed >= STEP; owed -= STEP) step(finger);
    },
    /** Force is the speed given to the center, upwards if positive. */
    strike(col, row, radius, force) {
      around(col, row, radius, (i, near) => (speed[i] += force * near));
    },
    /** Everything moves one row closer, and a flat row appears in the distance. */
    approach() {
      for (const values of [lift, speed, pulled]) {
        values.copyWithin(0, cols);
        values.fill(0, size - cols);
      }
    },
    isResting: () => pulled.every((p) => p === 0) && lift.every((l) => Math.abs(l) < 0.004) && speed.every((s) => Math.abs(s) < 0.03),
  };
}
