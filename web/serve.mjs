// Shows the built website on this computer, with the same rules as the real one:
//   node web/build.mjs && node web/serve.mjs

import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./dist', import.meta.url));
const { headers } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
const rules = Object.fromEntries(headers[0].headers.map(({ key, value }) => [key, value]));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ogg': 'audio/ogg' };

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const file = path.join(root, path.normalize(pathname.endsWith('/') ? `${pathname}index.html` : pathname));
  const body = await readFile(file).catch(() => null);
  if (!body) return res.writeHead(404, { ...rules, 'content-type': types['.html'] }).end(await readFile(path.join(root, '404.html')));
  res.writeHead(200, { ...rules, 'content-type': types[path.extname(file)] ?? 'text/plain', 'content-length': body.length, 'cache-control': 'no-store' }).end(body);
});
server.listen(Number(process.env.PORT ?? 4790), '127.0.0.1', () => console.log(`Open http://localhost:${server.address().port}`));
