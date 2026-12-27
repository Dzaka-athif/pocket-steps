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

export async function startPretendDatabase({ people = PEOPLE } = {}) {
  const requests = [];
  const walks = new Map();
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
    const mine = [...walks.values()];
    const steps = mine.reduce((sum, w) => sum + w.steps, 0);
    const live = mine.findLast((w) => !w.ended_at)?.steps ?? null;
    const all = others.map(([nickname, now, ...counts]) => ({
      nickname, live: now, is_me: false, ...Object.fromEntries(PERIODS.map((p, i) => [p, counts[i]])),
    }));
    all.push({ nickname: me?.nickname, live, is_me: true, today: steps, yesterday: 4100, week: 18200, month: 60400 });
    all.sort((a, b) => b[period] - a[period]);
    return all.map((row) => ({ place: 1 + all.filter((other) => other[period] > row[period]).length, ...row }));
  };
  const date = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

  const calls = {
    set_profile({ nickname, time_zone }) {
      if (people.some(([name]) => name.toLowerCase() === nickname.toLowerCase())) throw refuse('Someone already has that nickname');
      me = { nickname, time_zone, is_global: me?.is_global ?? true };
    },
    set_global: ({ is_global }) => void (me.is_global = is_global),
    save_walk: (walk) => void walks.set(walk.id, walk),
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
      const [first, last] = { today: [0, 0], yesterday: [1, 1], week: [3, -3], month: [20, -8] }[period];
      return [{ first_day: date(first), last_day: date(last) }];
    },
    global_board: ({ period }) => rows(period, people).filter((row) => me.is_global || !row.is_me),
    group_board: ({ period }) => rows(period, []),
    walking_now: () => people.filter(([, live]) => live !== null).length + [...walks.values()].filter((w) => !w.ended_at).length,
    delete_me() {
      me = null;
      walks.clear();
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
    walks,
    breakWith: (status) => (answerWith = status),
    stop() {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  };
}
