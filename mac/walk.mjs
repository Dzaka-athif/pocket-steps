// Turns the messages a phone sends during a walk into the state the page shows.
// Two gaps are measured. The message gap shows whether iOS kept the app running.
// The step gap shows whether new steps kept arriving, which is what you notice.

const isCount = (n) => Number.isFinite(n) && n >= 0;
const optional = (n) => (isCount(n) ? n : null);
const isDay = (text) => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text);
// A year, with room to spare.
const MAX_DAYS = 400;
const MAX_WORKOUTS = 1000;
const MAX_WALKS = 4000;

export function parseMessage(line) {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  if (m.type === 'ping' || m.type === 'forget') return { type: m.type, seq: optional(m.seq) };
  if (m.type === 'history') return parseHistory(m);
  if (m.type !== 'update' && m.type !== 'end') return null;
  if (typeof m.session !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(m.session)) return null;
  if (!isCount(m.seq) || !isCount(m.steps) || !isCount(m.startedAt)) return null;
  return {
    type: m.type,
    session: m.session,
    seq: m.seq,
    steps: Math.round(m.steps),
    startedAt: m.startedAt,
    today: optional(m.today),
    day: isDay(m.day) ? m.day : null, // the date `today` is for
    cadence: optional(m.cadence),
    sampleAt: optional(m.sampleAt),
    endedAt: optional(m.endedAt),
    background: m.background === true,
    pretend: m.pretend === true, // from a device that can't count, to show how it works
  };
}

function parseHistory(m) {
  const days = Object.entries(m.days ?? {});
  const hours = Object.entries(m.hours ?? {}); // steps in each hour of a day
  const workouts = m.workouts ?? null; // the phone leaves them out when it can't read them
  const walks = m.walks ?? []; // the ones counted by Pocket Steps
  if (!isCount(m.seq) || days.length > MAX_DAYS || !days.every(([day, steps]) => isDay(day) && isCount(steps))) return null;
  if (hours.length > MAX_DAYS || !hours.every(([day, counts]) => isDay(day) && isDayOfHours(counts))) return null;
  if (workouts !== null && !(Array.isArray(workouts) && workouts.length <= MAX_WORKOUTS && workouts.every(isWorkout))) return null;
  if (!Array.isArray(walks) || walks.length > MAX_WALKS || !walks.every((w) => isWorkout(w) && isCount(w.steps))) return null;
  return {
    type: 'history',
    seq: m.seq,
    id: typeof m.id === 'string' ? m.id.slice(0, 64) : null,
    days: Object.fromEntries(days.map(([day, steps]) => [day, Math.round(steps)])),
    hours: Object.fromEntries(hours.map(([day, counts]) => [day, counts.map(Math.round)])),
    workouts: workouts && workouts.map(({ kind, start, seconds }) => ({ kind, start, seconds })),
    walks: walks.map(({ start, seconds, steps }) => ({ start, seconds, steps: Math.round(steps) })),
  };
}
const isDayOfHours = (counts) => Array.isArray(counts) && counts.length === 24 && counts.every(isCount);
const isWorkout = (w) => typeof w?.kind === 'string' && w.kind.length <= 40 && isCount(w.start) && isCount(w.seconds);

export function startWalk(m, now) {
  return {
    id: m.session,
    startedAt: m.startedAt,
    pretend: m.pretend === true,
    steps: 0,
    today: null,
    day: null,
    cadence: null,
    background: false,
    ended: false,
    endedAt: null,
    seq: -1,
    lastMessageAt: now,
    lastStepAt: null,
    longestGapMs: 0,
    longestStepGapMs: 0,
    longestBackgroundGapMs: 0,
    backgroundMs: 0,
    messages: 0,
  };
}

// Returns null when the message is a repeat or arrived out of order. An ending always
// counts: if iOS closed the app, the one it saved is older than the last message.
export function applyMessage(walk, m, now) {
  if (walk.ended || (m.type !== 'end' && m.seq <= walk.seq)) return null;
  // The phone may only get to report an ending once it's back on the Wi-Fi.
  const endedAt = m.type === 'end' ? Math.min(m.endedAt ?? now, now) : null;
  if (endedAt !== null) now = Math.max(endedAt, walk.lastMessageAt);
  const gap = walk.messages === 0 ? 0 : now - walk.lastMessageAt;
  const newSteps = m.steps > walk.steps;
  // Counted from the first steps, so pocketing the phone doesn't count as a gap.
  const stepGap = newSteps && walk.lastStepAt !== null ? now - walk.lastStepAt : 0;
  const wasBackground = walk.background || m.background;
  return {
    ...walk,
    seq: m.seq,
    steps: Math.max(walk.steps, m.steps),
    today: m.today ?? walk.today,
    day: m.today === null ? walk.day : m.day,
    cadence: m.cadence,
    background: m.background,
    ended: m.type === 'end',
    endedAt,
    lastMessageAt: now,
    lastStepAt: newSteps ? now : walk.lastStepAt,
    longestGapMs: Math.max(walk.longestGapMs, gap),
    longestStepGapMs: Math.max(walk.longestStepGapMs, stepGap),
    longestBackgroundGapMs: wasBackground
      ? Math.max(walk.longestBackgroundGapMs, gap)
      : walk.longestBackgroundGapMs,
    backgroundMs: walk.backgroundMs + (wasBackground ? gap : 0),
    messages: walk.messages + 1,
  };
}
