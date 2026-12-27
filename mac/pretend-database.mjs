// Stands in for the online leaderboard, for the demo and the tests. It answers the same
// requests with made-up people, so pretend steps never reach the real one.

import { randomUUID } from 'node:crypto';
import http from 'node:http';

const PEOPLE = [
  ['Sam', 2140, 6310, 9120, 31420, 142900],
  ['Priya', null, 5204, 7788, 28904, 121310],
  ['Alex', 655, 2655, 0, 12077, 98200],
  ['A nickname this long', null, 1980, 3100, 9002, 40100],
  ['Jo', null, 420, 1200, 3300, 12000],
];
const PERIODS = ['today', 'yesterday', 'week', 'month'];

/** The date here, like "2026-12-27". */
export const dateHere = (daysAgo = 0) => {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return new Intl.DateTimeFormat('en-CA').format(date);
};

/** The first and last day of each: Monday to Sunday, and the 1st to the last. */
const datesOf = (period) => {
  const now = new Date();
  const monday = (now.getDay() + 6) % 7;
  const lastDate = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return {
    today: [0, 0], yesterday: [1, 1], week: [monday, monday - 6], month: [now.getDate() - 1, now.getDate() - lastDate],
  }[period].map(dateHere);
};

export async function startPretendDatabase({ people = PEOPLE } = {}) {
  const requests = [];
  const days = new Map();
  let live = null;
  const groups = [];
  let me = null;
  let refreshToken = null;
  let answerWith = null; // set to a status to pretend it's broken

  const refuse = (message) => Object.assign(new Error(message), { status: 400, code: 'P0001' });
  const session = () => {
    refreshToken = randomUUID();
    return { access_token: randomUUID(), refresh_token: refreshToken, expires_in: 3600 };
  };
  const rows = (period, others) => {
    const mine = Object.fromEntries(PERIODS.map((p) => {
      const [first] = datesOf(p);
      const last = dateHere(p === 'today' ? 0 : 1); // only finished days count in the others
      return [p, [...days].reduce((sum, [day, steps]) => sum + (day >= first && day <= last ? steps : 0), 0)];
    }));
    const all = others.map(([nickname, now, ...counts]) => ({
      nickname, live: now, is_me: false, ...Object.fromEntries(PERIODS.map((p, i) => [p, counts[i]])),
    }));
    all.push({ nickname: me?.nickname, live, is_me: true, ...mine });
    all.sort((a, b) => b[period] - a[period]);
    return all.map((row) => ({ place: 1 + all.filter((other) => other[period] > row[period]).length, ...row }));
  };

  const calls = {
    set_profile({ nickname, time_zone }) {
      if (people.some(([name]) => name.toLowerCase() === nickname.toLowerCase())) throw refuse('Someone already has that nickname');
      me = { nickname, time_zone, is_global: me?.is_global ?? true };
    },
    set_global: ({ is_global }) => void (me.is_global = is_global),
    save_steps(news) {
      for (const [day, steps] of Object.entries(news.days)) days.set(day, Math.max(days.get(day) ?? 0, steps));
      live = news.live_steps;
    },
    my_groups: () => groups,
    create_group({ name }) {
      const group = { group_id: randomUUID(), name, invite: randomUUID().replaceAll('-', '').slice(0, 24), people: 1 };
      groups.push(group);
      return [group];
    },
    join_group() {
      throw refuse('That invite doesn’t work');
    },
    leave_group: ({ group_id }) => void groups.splice(groups.findIndex((g) => g.group_id === group_id), 1),
    board_dates: ({ period }) => {
      const [first, last] = datesOf(period);
      return [{ first_day: first, last_day: last }];
    },
    global_board: ({ period }) => rows(period, people).filter((row) => me.is_global || !row.is_me),
    group_board: ({ period }) => rows(period, []),
    walking_now: () => people.filter(([, now]) => now !== null).length + (live === null ? 0 : 1),
    delete_me() {
      me = null;
      days.clear();
      live = null;
      groups.length = 0;
    },
  };

  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : {};
    const [path] = req.url.split('?');
    requests.push({ path, body });
    const reply = (status, answer) => res.writeHead(status, { 'content-type': 'application/json' }).end(answer === undefined ? '' : JSON.stringify(answer));
    if (answerWith) return reply(answerWith, { message: 'Pretending to be broken' });
    if (path === '/auth/v1/signup') return reply(200, session());
    if (path === '/auth/v1/token') return body.refresh_token === refreshToken ? reply(200, session()) : reply(400, { message: 'Unknown token' });
    if (!req.headers.authorization) return reply(401, { message: 'Not signed in' });
    if (path === '/rest/v1/people') return reply(200, me ? [me] : []);
    try {
      return reply(200, calls[path.replace('/rest/v1/rpc/', '')](body));
    } catch (error) {
      return reply(error.status ?? 500, { code: error.code, message: error.message });
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));

  return {
    project: { url: `http://127.0.0.1:${server.address().port}`, key: 'pretend' },
    requests,
    days,
    breakWith: (status) => (answerWith = status),
    stop() {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  };
}
