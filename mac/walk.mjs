// Turns the messages a phone sends during a walk into the state the page shows.
// Two gaps are measured. The message gap shows whether iOS kept the app running.
// The step gap shows whether new steps kept arriving, which is what you notice.

const isCount = (n) => Number.isFinite(n) && n >= 0;
const optional = (n) => (isCount(n) ? n : null);
const isDay = (text) => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text);
const MAX_DAYS = 100; // the phone sends two months at most

export function parseMessage(line) {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  if (m.type === 'ping' || m.type === 'forget') return { type: m.type, seq: optional(m.seq) };
  if (m.type === 'days') {
    const days = Object.entries(m.days ?? {});
    if (!isCount(m.seq) || days.length > MAX_DAYS || !days.every(([day, steps]) => isDay(day) && isCount(steps))) return null;
    return { type: 'days', seq: m.seq, days: Object.fromEntries(days.map(([day, steps]) => [day, Math.round(steps)])) };
  }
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
  };
}

export function startWalk(m, now) {
  return {
    id: m.session,
    startedAt: m.startedAt,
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
