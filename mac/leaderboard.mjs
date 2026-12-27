// Sends your steps to the online leaderboard, if you joined it, and reads the boards.
// Nothing leaves this Mac until you pick a nickname. After that it sends your total
// for each day of this month and last month, the steps and start of the walk you're
// on, and your time zone.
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
const QUIET_MS = 30_000; // a phone that said nothing for this long isn't shown as walking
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

  // { refreshToken, nickname, timeZone } once joined.
  let account = await load(file);
  let access = null; // { token, until }
  let refreshing = null;
  let current = null; // the walk under way, or the last one
  let sentWalk = null; // which phone message was last passed on
  // Totals still to send, like { '2026-12-27': 8123 }. Not kept across a restart: the
  // phone sends them all again when it reconnects.
  let days = {};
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

  const addDays = (totals) => {
    for (const [day, steps] of Object.entries(totals)) days[day] = Math.max(days[day] ?? 0, steps);
  };

  const sendAll = async () => {
    const walk = current;
    // Only passed on when the phone said something new, so a lost phone stops being live.
    const version = walk && `${walk.id} ${walk.lastMessageAt} ${walk.ended}`;
    const totals = Object.entries(days);
    if (version === sentWalk && !totals.length) return;
    const isLive = walk && !walk.ended && Date.now() - walk.lastMessageAt < QUIET_MS;
    try {
      await call('save_steps', {
        days: Object.fromEntries(totals),
        live_steps: isLive ? walk.steps : null,
        live_since: isLive ? new Date(walk.startedAt).toISOString() : null,
      });
    } catch (error) {
      if (!error.isFinal) throw error;
      // Sending the same again won't help. The next message may be fine.
      if (error.message !== lastRefusal) log(`The leaderboard didn’t take these steps: ${error.message}`);
      lastRefusal = error.message;
    }
    sentWalk = version;
    for (const [day, steps] of totals) if (days[day] === steps) delete days[day];
  };
  /** Never two at once, or an older count could arrive last. */
  const flush = () => {
    if (!account?.nickname || stopped) return Promise.resolve();
    sending ??= sendAll()
      .catch(() => {}) // Offline. The timer tries again soon.
      .finally(() => (sending = null));
    return sending;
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
      if (!walk || walk === current || !UUID.test(walk.id)) return;
      const hasEnded = walk.ended && !(current?.id === walk.id && current.ended);
      current = walk;
      if (walk.day && walk.today !== null) addDays({ [walk.day]: walk.today });
      if (hasEnded) flush();
    },

    /** The phone's total for each day, which includes steps outside Pocket Steps. */
    addDays(totals) {
      addDays(totals);
      flush();
    },

    /** Joins, or changes the nickname. */
    async join(name) {
      const nickname = clean(name, 24, 'Pick a nickname first.');
      const isNew = !account;
      if (isNew) {
        const session = await request('/auth/v1/signup', { body: {} });
        account = { refreshToken: null, nickname: null, timeZone: null };
        await keepSession(session);
      }
      const zone = timeZone();
      await call('set_profile', { nickname, time_zone: zone });
      Object.assign(account, { nickname, timeZone: zone });
      await save();
      await flush(); // the walk on screen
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
      sentWalk = null;
      days = {};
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
    return { nickname: null, timeZone: null, ...saved };
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}
