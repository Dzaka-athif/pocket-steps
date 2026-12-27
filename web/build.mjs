// Builds the website into web/dist: the real page from mac/public, which hears from your
// iPhone over the internet, in demo/ the same page with a pretend walk, and pages about
// privacy and help.
// Run with: node web/build.mjs

import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const at = (file) => fileURLToPath(new URL(file, import.meta.url));
const copy = (files) => Promise.all(Object.entries(files).map(([to, from]) => cp(at(from), at(`dist/${to}`))));

// The iPhone app reads its address from here, so a typo must not go out.
const { site } = JSON.parse(await readFile(at('app.json'), 'utf8'));
if (!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(site)) throw new Error(`Not a plain address in web/app.json: ${site}`);

await rm(at('dist'), { recursive: true, force: true });
await cp(at('../mac/public'), at('dist'), { recursive: true });
await cp(at('../mac/public'), at('dist/demo'), { recursive: true });
await copy({
  'walk.js': '../mac/walk.mjs',
  'year.js': '../mac/year.mjs',
  'boards.js': '../mac/boards.mjs',
  'app.json': 'app.json',
  'link.js': 'link.js',
  'receiver.js': 'receiver.js',
  'source.js': 'source.js',
  'store.js': 'store.js',
  'tick.js': 'tick.js',
  'pages.css': 'pages/pages.css',
  'privacy/index.html': 'pages/privacy.html',
  'support/index.html': 'pages/support.html',
  'demo/walk.js': '../mac/walk.mjs',
  'demo/source.js': '../demo/source.js',
  'demo/demo.css': '../demo/demo.css',
});

// Fails loudly if the page changes, so the demo can't go out without its label.
let html = await readFile(at('dist/demo/index.html'), 'utf8');
const swap = (from, to) => {
  if (html.split(from).length !== 2) throw new Error(`Expected this once in index.html: ${from}`);
  html = html.replace(from, to);
};
swap('<p>Pocket Steps</p>', '<p>Pocket Steps <span class="note">Demo with pretend steps</span> <a class="note" href="../">Use the real one</a></p>');
swap('</dl>\n  <p class="links"', `</dl>
  <div class="skip" role="group" aria-label="Skip ahead in the demo">
    <span>Skip to</span>
    <button type="button" data-steps="995">1,000</button>
    <button type="button" data-steps="4995">5,000</button>
    <button type="button" data-steps="11995">12,000</button>
  </div>
  <p class="links"`);
swap('<link rel="stylesheet" href="./page.css">', '<link rel="stylesheet" href="./page.css">\n<link rel="stylesheet" href="./demo.css">');
await writeFile(at('dist/demo/index.html'), html);
