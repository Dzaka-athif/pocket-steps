// Builds the online demo into demo/dist: the real page from mac/public, fed by a
// pretend walk instead of an iPhone. Run with: node demo/build.mjs

import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const at = (file) => fileURLToPath(new URL(file, import.meta.url));

await rm(at('dist'), { recursive: true, force: true });
await cp(at('../mac/public'), at('dist'), { recursive: true });
await cp(at('../mac/walk.mjs'), at('dist/walk.js'));
await cp(at('demo.js'), at('dist/demo.js'));
await cp(at('demo.css'), at('dist/demo.css'));

// Fails loudly if the page changes, so the demo can't go out without its label.
let html = await readFile(at('dist/index.html'), 'utf8');
const swap = (from, to) => {
  if (html.split(from).length !== 2) throw new Error(`Expected this once in index.html: ${from}`);
  html = html.replace(from, to);
};
swap('<p>Pocket Steps</p>', '<p>Pocket Steps <span class="note">Demo with pretend steps</span></p>');
swap('</dl>\n  <div class="actions"', `</dl>
  <div class="skip" role="group" aria-label="Skip ahead in the demo">
    <span>Skip to</span>
    <button type="button" data-steps="995">1,000</button>
    <button type="button" data-steps="4995">5,000</button>
    <button type="button" data-steps="11995">12,000</button>
  </div>
  <div class="actions"`);
swap('Encrypted, and only from the iPhone you paired. Your history stays on your iPhone and this Mac.', 'These steps are made up. The real page runs on your Mac and gets them from your iPhone.');
swap('<link rel="stylesheet" href="/page.css">', '<link rel="stylesheet" href="/page.css">\n<link rel="stylesheet" href="/demo.css">');
swap('<script type="module" src="/page.js">', '<script type="module" src="/demo.js"></script>\n<script type="module" src="/page.js">');
await writeFile(at('dist/index.html'), html);
