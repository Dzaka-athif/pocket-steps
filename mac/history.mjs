// The past year: steps for each day and hour, and workouts, sent by the iPhone, plus the walks
// recorded here. It stays on this Mac. Only the leaderboard's days go online, and only
// after joining it (leaderboard.mjs).

import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultDataDir } from './pairing.mjs';
import { addToYear, emptyYear, recentDays, stepsToday, wholeYear } from './year.mjs';

export { dateOf } from './year.mjs';

export async function openHistory({ dir = defaultDataDir, logDir }) {
  const file = path.join(dir, 'history.json');
  await mkdir(dir, { recursive: true });
  await chmod(dir, 0o700);
  let saved = await load(file); // see year.mjs
  let saving = Promise.resolve();
  const walks = new Map(); // summaries of the walk logs, by file name

  const save = () => {
    const text = JSON.stringify(saved);
    const isEmpty = !Object.keys(saved.days).length && !saved.workouts.length;
    saving = saving.catch(() => {}).then(async () => {
      if (isEmpty) return rm(file, { force: true });
      await writeFile(`${file}.new`, text, { mode: 0o600 });
      await rename(`${file}.new`, file);
    });
    return saving;
  };

  /** The walks in the logs. A log is only read again when it has grown. */
  const readWalks = async () => {
    const names = (await readdir(logDir)).filter((name) => name.endsWith('.csv'));
    await Promise.all(names.map(async (name) => {
      const { size } = await stat(path.join(logDir, name));
      if (walks.get(name)?.size === size) return;
      walks.set(name, { size, ...summary(await readFile(path.join(logDir, name), 'utf8')) });
    }));
    return names.map((name) => ({ id: name.slice(0, -4), ...walks.get(name) }));
  };

  return {
    /** Adds what the phone sent. */
    keep(sent) {
      saved = addToYear(saved, sent);
      return save();
    },

    recentDays: () => recentDays(saved),
    today: (current) => stepsToday(saved, current),

    /** Everything to show. `current` is the walk on the page, which may still be going. */
    async read(current) {
      const walks = (await readWalks()).filter((walk) => !(walk.id === current?.id && !current.ended));
      return wholeYear(saved, current, walks);
    },

    /** Another iPhone, or none any more. */
    forget() {
      saved = emptyYear();
      return save();
    },

    stop: () => saving.catch(() => {}),
  };
}

/** A log has a line for each message: when it came, the steps, and how old that count was. */
function summary(text) {
  const rows = text.trim().split('\n').slice(1).map((line) => line.split(','));
  if (!rows.length) return { start: 0, seconds: 0, steps: 0 };
  const [first, last] = [rows[0], rows.at(-1)];
  const start = Date.parse(first[0]);
  // An ending can arrive hours late, so go by when the steps were counted.
  const end = Date.parse(last[0]) - Number(last[6] ?? 0);
  return { start, seconds: Math.max(0, Math.round((end - start) / 1000)), steps: Math.max(...rows.map((row) => Number(row[2]))) };
}

async function load(file) {
  try {
    const { days, hours, workouts, sentAt } = JSON.parse(await readFile(file, 'utf8'));
    return { days: days ?? {}, hours: hours ?? {}, workouts: Array.isArray(workouts) ? workouts : [], sentAt };
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError || error instanceof TypeError) return emptyYear();
    throw error;
  }
}
