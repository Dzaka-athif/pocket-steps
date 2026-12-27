// The leaderboard on this Mac: keeps your account in a private file. The rest is in boards.mjs.

import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { openBoards } from './boards.mjs';
import { defaultDataDir } from './pairing.mjs';

export { Refusal } from './boards.mjs';

export async function openLeaderboard({ dir = defaultDataDir, ...options } = {}) {
  const file = path.join(dir, 'leaderboard.json');
  await mkdir(dir, { recursive: true });
  await chmod(dir, 0o700);
  const store = {
    async load() {
      try {
        return JSON.parse(await readFile(file, 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
        throw error;
      }
    },
    async save(account) {
      if (!account) return rm(file, { force: true });
      await writeFile(`${file}.new`, JSON.stringify(account), { mode: 0o600 });
      await rename(`${file}.new`, file);
    },
  };
  return openBoards({ store, ...options });
}
