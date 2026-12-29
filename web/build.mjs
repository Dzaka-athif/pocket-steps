// Builds the website into web/dist: the real page from mac/public, which hears from your
// iPhone over the internet, in demo/ the same page with a pretend walk, and pages about
// privacy and help.
// Run with: node web/build.mjs

import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const at = (file) => fileURLToPath(new URL(file, import.meta.url));
const copy = (files) => Promise.all(Object.entries(files).map(([to, from]) => cp(at(from), at(`dist/${to}`))));

await rm(at('dist'), { recursive: true, force: true });
await cp(at('../mac/public'), at('dist'), { recursive: true });
await cp(at('../mac/public'), at('dist/demo'), { recursive: true });
await copy({
  'walk.js': '../mac/walk.mjs',
  'year.js': '../mac/year.mjs',
  'boards.js': '../mac/boards.mjs',
  'link.js': 'link.js',
  'receiver.js': 'receiver.js',
  'source.js': 'source.js',
  'hum.ogg': 'hum.ogg',
  'steps.ogg': 'steps.ogg',
  'store.js': 'store.js',
  'tick.js': 'tick.js',
  'pages.css': 'pages/pages.css',
  'privacy/index.html': 'pages/privacy.html',
  'support/index.html': 'pages/support.html',
  '404.html': 'pages/404.html',
  'touch-icon.png': 'pages/touch-icon.png',
  'preview.jpg': 'pages/preview.jpg',
  'demo/walk.js': '../mac/walk.mjs',
  'demo/year.js': '../mac/year.mjs',
  'demo/boards.js': '../mac/boards.mjs',
  'demo/pretend.js': '../mac/pretend.mjs',
  'demo/source.js': '../demo/source.js',
  'demo/hum.ogg': 'hum.ogg',
  'demo/steps.ogg': 'steps.ogg',
  'demo/demo.css': '../demo/demo.css',
});

// What a link to the site looks like when it's shared, and on a home screen.
const about = 'Your iPhone counts your steps in your pocket, and your computer shows them live while you walk and work.';
const site = 'https://stephum.com';
const describe = (title, page, up) => `<title>${title}</title>
<meta name="description" content="${about}">
<link rel="canonical" href="${site}${page}">
<link rel="apple-touch-icon" href="${up}touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="StepHum">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${about}">
<meta property="og:url" content="${site}${page}">
<meta property="og:image" content="${site}/preview.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="A step count standing over a landscape of glowing lines at sunrise">
<meta name="twitter:card" content="summary_large_image">`;

// Fails loudly if the page changes, so the demo can't go out without its label.
let html = await readFile(at('dist/index.html'), 'utf8');
const swap = (from, to) => {
  if (html.split(from).length !== 2) throw new Error(`Expected this once in index.html: ${from}`);
  html = html.replace(from, to);
};
swap('<title>StepHum</title>', describe('StepHum: your steps, live on your computer', '/', './'));
await writeFile(at('dist/index.html'), html);

html = await readFile(at('dist/demo/index.html'), 'utf8');
swap('<title>StepHum</title>', describe('StepHum: see a pretend walk', '/demo/', '../'));
swap('<p>StepHum</p>', '<p>StepHum <span class="note">Demo with pretend steps</span> <a class="note" href="../">Use the real one</a></p>');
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
