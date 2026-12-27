// Sends your walks to the online leaderboard, if you joined it, and reads the boards.
// Nothing leaves this Mac until you pick a nickname. After that it sends the step
// count, start and end of each walk, and your time zone.
// The rules, such as who sees what, are in supabase/migrations.

import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultDataDir } from './pairing.mjs';

// This key is meant to be public. It only lets people sign in; the database
// decides what each person may do.
const PROJECT = {
  url: 'https://rjulexfwfkkwatztrnfy.supabase.co',
  key: 'sb_publishable_YLAszevnYDjYZKB_0Bs9kQ_Jnt1ReFB',
};
const SEND_EVERY_MS = 10_000;
const TIMEOUT_MS = 10_000;
const GIVE_UP_MS = 24 * 60 * 60_000; // the database refuses walks that ended before this
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PERIODS = ['today', 'yesterday', 'week', 'month'];

/** Something to tell the person, in words they can act on. */
export class Refusal extends Error {}
const OFFLINE = 'Couldn’t reach the leaderboard. Check your internet connection.';

export async function openLeaderboard({
  dir = defaultDataDir,
  project = PROJECT,
  sendEvery = SEND_EVERY_MS,
  timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  log = console.log,
} = {}) {
  const file = path.join(dir, 'leaderboard.json');
  await mkdir(dir, { recursive: true });
  await chmod(dir, 0o700);

  // { refreshToken, timeZone, unsent } once joined. `unsent` holds finished walks that
  // couldn't be sent yet, so they survive a restart.
  let account = await load(file);
  let access = null; // { token, until }
  let refreshing = null;
  let current = null; // the walk under way, or the last one
  let sentAt = null; // the time of the phone message that was last passed on
  let sending = null;
  let lastRefusal = null;
  let stopped = false;

  let saving = Promise.resolve();
  const save = () => {
    const text = account && JSON.stringify(account);
    saving = saving.catch(() => {}).then(async () => {
      if (!text) return rm(file, { force: true });
      await writeFile(`${file}.new`, text, { mode: 0o600 });
      await rename(`${file}.new`, file);
    });
    return saving;
  };

  const request = async (route, { body, token, method = 'POST' } = {}) => {
    const response = await fetch(project.url + route, {
      method,
      headers: { apikey: project.key, 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => {
      throw new Refusal(OFFLINE);
    });
    const text = await response.text().catch(() => '');
    let answer = null;
    try {
      answer = text ? JSON.parse(text) : null;
    } catch {}
    if (response.ok) return answer;
    // P0001 marks the messages written for people, in the database rules.
    const isRefused = answer?.code === 'P0001';
    const error = new Refusal(isRefused ? answer.message : 'The leaderboard isn’t working right now. Try again in a minute.');
    error.status = response.status;
    error.isFinal = response.status >= 400 && response.status < 500 && ![401, 403, 408, 429].includes(response.status);
    if (!isRefused) log(`Leaderboard answered ${response.status}: ${answer?.message ?? answer?.msg ?? 'no reason given'}`);
    throw error;
  };

  const keepSession = async (session) => {
    access = { token: session.access_token, until: Date.now() + (session.expires_in - 60) * 1000 };
    account.refreshToken = session.refresh_token;
    // Each one works once, so save it before anything else can go wrong.
    await save();
  };

  const token = async () => {
    if (!account) throw new Refusal('Join the leaderboard first.');
    if (access && Date.now() < access.until) return access.token;
    refreshing ??= request('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: account.refreshToken } })
      .then(keepSession)
      .catch((error) => {
        if (!error.isFinal) throw error;
        // The account is gone, so offer joining again. The file stays until they do.
        account = null;
        throw new Refusal('This Mac isn’t on the leaderboard any more. Join again.');
      })
      .finally(() => (refreshing = null));
    await refreshing;
    return access.token;
  };

  const call = async (name, body = {}) => {
    const run = async () => request(`/rest/v1/rpc/${name}`, { body, token: await token() });
    return run().catch((error) => {
      if (error.status !== 401 || !access) throw error;
      access = null; // It can stop working early, for example when the Mac's clock is off.
      return run();
    });
  };

  const sendWalk = (walk) =>
    call('save_walk', {
      id: walk.id,
      steps: walk.steps,
      started_at: new Date(walk.startedAt).toISOString(),
      ended_at: walk.ended ? new Date(Math.max(walk.endedAt, walk.startedAt)).toISOString() : null,
    });

  const sendAll = async () => {
    // Oldest first: a walk can't start before the one before it has ended.
    while (account?.unsent.length) {
      const [walk] = account.unsent;
      try {
        if (Date.now() - walk.endedAt < GIVE_UP_MS) await sendWalk(walk);
      } catch (error) {
        if (!error.isFinal) throw error;
        log(`The leaderboard didn’t take a walk: ${error.message}`);
      }
      if (!account) return;
      account.unsent = account.unsent.filter((other) => other !== walk);
      await save();
    }
    // Only passed on when the phone said something new, so a lost phone stops being live.
    if (!account || !current || current.ended || current.lastMessageAt === sentAt) return;
    const at = current.lastMessageAt;
    await sendWalk(current);
    sentAt = at;
  };
  /** Never two at once, or an older count could arrive last. */
  const flush = () => {
    if (!account?.nickname || stopped) return Promise.resolve();
    sending ??= sendAll()
      .catch((error) => {
        // Tried again soon, so say it once.
        if (error.isFinal && error.message !== lastRefusal) log(`The leaderboard didn’t take these steps: ${error.message}`);
        lastRefusal = error.message;
      })
      .finally(() => (sending = null));
    return sending;
  };

  const keepEnding = (walk) => {
    const { id, steps, startedAt, endedAt } = walk;
    account.unsent.push({ id, steps, startedAt, endedAt, ended: true });
    return save();
  };

  const timer = setInterval(async () => {
    if (!account?.nickname) return;
    // They travelled: their day now starts at a different time.
    if (account.timeZone !== timeZone()) {
      const zone = timeZone();
      await call('set_profile', { nickname: account.nickname, time_zone: zone })
        .then(() => {
          account.timeZone = zone;
          return save();
        })
        .catch(() => {});
    }
    await flush();
  }, sendEvery);

  return {
    get isJoined() {
      return Boolean(account?.nickname);
    },

    /** Told about every change to the walk. */
    follow(walk) {
      if (!walk || !UUID.test(walk.id)) return;
      const hasEnded = walk.ended && !(current?.id === walk.id && current.ended);
      current = walk;
      if (!hasEnded || !account?.nickname) return;
      keepEnding(walk).then(flush, (error) => log(`Could not save a walk for the leaderboard: ${error.message}`));
    },

    /** Joins, or changes the nickname. */
    async join(name) {
      const nickname = clean(name, 24, 'Pick a nickname first.');
      const isNew = !account;
      if (isNew) {
        const session = await request('/auth/v1/signup', { body: {} });
        account = { refreshToken: null, nickname: null, timeZone: null, unsent: [] };
        await keepSession(session);
      }
      const zone = timeZone();
      await call('set_profile', { nickname, time_zone: zone });
      const isFirst = !account.nickname;
      Object.assign(account, { nickname, timeZone: zone });
      await save();
      if (!isFirst) return;
      // The walk on screen counts too.
      if (current?.ended) await keepEnding(current);
      await flush();
    },

    /** A board, and everything shown around it. */
    async read({ group, period = 'today' } = {}) {
      if (!this.isJoined) return { me: null };
      if (!PERIODS.includes(period) || (group && !UUID.test(group))) throw new Refusal('That board doesn’t exist.');
      const [people, groups, dates, rows, walking] = await Promise.all([
        token().then((it) => request('/rest/v1/people?select=nickname,is_global', { method: 'GET', token: it })),
        call('my_groups'),
        call('board_dates', { period }),
        group ? call('group_board', { group_id: group, period }) : call('global_board', { period }),
        group ? null : call('walking_now'),
      ]);
      return {
        me: { nickname: people[0]?.nickname ?? account?.nickname, isGlobal: people[0]?.is_global ?? true },
        groups: groups.map((g) => ({ id: g.group_id, name: g.name, invite: g.invite, people: g.people })),
        dates: { first: dates[0].first_day, last: dates[0].last_day },
        rows: rows.map((r) => ({ place: r.place, nickname: r.nickname, live: r.live, steps: r[period], isMe: r.is_me })),
        walking,
      };
    },

    setGlobal: (isGlobal) => call('set_global', { is_global: isGlobal === true }),
    async createGroup(name) {
      const [made] = await call('create_group', { name: clean(name, 40, 'Give your group a name.') });
      return { group: made.group_id };
    },
    async joinGroup(invite) {
      const code = typeof invite === 'string' ? invite.trim().toLowerCase() : '';
      if (!/^[0-9a-f]{24}$/.test(code)) throw new Refusal('That invite code doesn’t look right. Copy all of it.');
      return { group: await call('join_group', { invite: code }) };
    },
    leaveGroup(group) {
      if (!UUID.test(group)) throw new Refusal('That group doesn’t exist.');
      return call('leave_group', { group_id: group });
    },
    /** Removes everything about you from the leaderboard, for good. */
    async deleteMe() {
      await sending;
      await call('delete_me');
      account = null;
      access = null;
      sentAt = null;
      await save();
    },

    async stop() {
      stopped = true;
      clearInterval(timer);
      await sending;
      await saving.catch(() => {});
    },
  };
}

function clean(text, longest, whenEmpty) {
  const result = typeof text === 'string' ? text.replace(/\p{C}/gu, '').replace(/\s+/g, ' ').trim() : '';
  if (!result) throw new Refusal(whenEmpty);
  if ([...result].length > longest) throw new Refusal(`Keep it to ${longest} characters.`);
  return result;
}

async function load(file) {
  try {
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (typeof saved?.refreshToken !== 'string') return null;
    return { nickname: null, timeZone: null, ...saved, unsent: Array.isArray(saved.unsent) ? saved.unsent : [] };
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}
