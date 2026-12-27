// Remembers things in this browser: the paired iPhone, your past year and your leaderboard
// account. IndexedDB, because it can hold keys that no script can read out.

const open = () =>
  new Promise((done, fail) => {
    const asked = indexedDB.open('pocket-steps', 1);
    asked.onupgradeneeded = () => asked.result.createObjectStore('kept');
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => fail(asked.error);
  });

export async function openStore() {
  // Private windows can refuse. Then it lasts until the tab closes.
  const db = await open().catch(() => null);
  const memory = new Map();
  const run = (mode, act) =>
    new Promise((done, fail) => {
      const change = db.transaction('kept', mode);
      const asked = act(change.objectStore('kept'));
      change.oncomplete = () => done(asked.result);
      change.onerror = change.onabort = () => fail(change.error);
    });
  return {
    isLasting: db !== null,
    get: (name) => (db ? run('readonly', (kept) => kept.get(name)) : Promise.resolve(memory.get(name))),
    set: (name, value) => (db ? run('readwrite', (kept) => kept.put(value, name)) : Promise.resolve(void memory.set(name, value))),
    remove: (name) => (db ? run('readwrite', (kept) => kept.delete(name)) : Promise.resolve(void memory.delete(name))),
  };
}
