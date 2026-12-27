// The past year: steps for each day and workouts, sent by the iPhone, plus the walks
// recorded here. It stays on this Mac. Only the leaderboard's days go online, and only
// after joining it (leaderboard.mjs).

import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultDataDir } from './pairing.mjs';

/** The date here, like "2026-12-27". */
export const dateOf = (time) => {
  const date = new Date(time);
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};
const yearAgo = () => {
  const date = new Date();
  return new Date(date.getFullYear() - 1, date.getMonth(), date.getDate()).getTime();
};

export async function openHistory({ dir = defaultDataDir, logDir }) {
  const file = path.join(dir, 'history.json');
  await mkdir(dir, { recursive: true });
  await chmod(dir, 0o700);
  let saved = await load(file); // { days: { '2026-12-27': 8123 }, workouts: [{ kind, start, seconds }] }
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
    /** Adds what the phone sent. `workouts` is null when it couldn't read them. */
    keep({ days, workouts }) {
      const first = dateOf(yearAgo());
      const all = { ...saved.days };
      // While the phone is locked it only knows its own steps, so never go down.
      for (const [day, steps] of Object.entries(days)) all[day] = Math.max(all[day] ?? 0, steps);
      saved = {
        days: Object.fromEntries(Object.entries(all).filter(([day]) => day >= first)),
        workouts: workouts ?? saved.workouts,
      };
      return save();
    },

    /** The days a leaderboard can show: this month and last month. */
    recentDays() {
      const now = new Date();
      const first = dateOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      return Object.fromEntries(Object.entries(saved.days).filter(([day]) => day >= first));
    },

    /** Everything to show. `current` is the walk on the page, which may still be going. */
    async read(current) {
      const days = { ...saved.days };
      if (current?.day && current.today !== null) days[current.day] = Math.max(days[current.day] ?? 0, current.today);
      const recorded = (await readWalks())
        .filter((walk) => walk.steps > 0 && walk.start >= yearAgo() && !(walk.id === current?.id && !current.ended))
        .map(({ start, seconds, steps }) => ({ kind: 'Pocket Steps walk', start, seconds, steps }));
      const workouts = [...saved.workouts, ...recorded].sort((a, b) => b.start - a.start);
      return { days, workouts };
    },

    /** Another iPhone, or none any more. */
    forget() {
      saved = { days: {}, workouts: [] };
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
    const { days, workouts } = JSON.parse(await readFile(file, 'utf8'));
    return { days: days ?? {}, workouts: Array.isArray(workouts) ? workouts : [] };
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError || error instanceof TypeError) return { days: {}, workouts: [] };
    throw error;
  }
}
