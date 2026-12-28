// Stands in for the online leaderboard on this computer. It answers the same requests with
// made-up people (pretend.mjs), so pretend steps never reach the real one.

import http from 'node:http';
import { pretendLeaderboard } from './pretend.mjs';

export { dateHere, pretendYear } from './pretend.mjs';

export async function startPretendDatabase(options) {
  const leaderboard = pretendLeaderboard(options);
  const requests = [];
  let answerWith = null; // set to a status to pretend it's broken

  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : {};
    const [path] = req.url.split('?');
    requests.push({ path, body });
    const { status, answer } = answerWith
      ? { status: answerWith, answer: { message: 'Pretending to be broken' } }
      : leaderboard.answer({ path, body, isSignedIn: Boolean(req.headers.authorization) });
    res.writeHead(status, { 'content-type': 'application/json' }).end(answer === undefined ? '' : JSON.stringify(answer));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));

  return {
    project: { url: `http://127.0.0.1:${server.address().port}`, key: 'pretend' },
    requests,
    days: leaderboard.days,
    breakWith: (status) => (answerWith = status),
    stop() {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  };
}
