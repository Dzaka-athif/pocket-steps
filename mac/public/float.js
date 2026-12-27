// The small window that stays on top of everything, so the count is in view while
// you work. Chrome, Edge and Firefox can do this. Browsers only open one on a click.

import { createDigits } from './digits.js';
import { createLandscape } from './landscape.js';

// Only a page of its own can open one, not a page shown inside another.
export const canFloat = 'documentPictureInPicture' in window && window.top === window;

/** Opens the small window. It closes with this page, or when `close` is called. */
export async function openFloat({ isStill, onClose }) {
  const view = await documentPictureInPicture.requestWindow({ width: 340, height: 210 });
  const page = view.document;
  // Copied rather than linked, so it's styled from the first frame.
  const styles = new view.CSSStyleSheet();
  styles.replaceSync([...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).map((rule) => rule.cssText).join('\n'));
  page.adoptedStyleSheets = [styles];
  page.documentElement.lang = document.documentElement.lang;
  page.title = 'Pocket Steps';
  page.body.className = 'float';

  const add = (tag, name, parent = page.body) => {
    const element = page.createElement(tag);
    element.className = name;
    parent.append(element);
    return element;
  };
  const sky = add('div', 'sky');
  const words = add('p', 'words');
  const label = add('span', 'label', words);
  const time = add('span', 'time', words);
  const detail = add('span', 'detail', words);
  const steps = add('p', 'unseen');
  const count = add('div', 'count');
  count.setAttribute('aria-hidden', 'true');
  const space = add('div', 'space');
  const end = add('div', 'end');
  const canvas = add('canvas', 'land');
  canvas.setAttribute('aria-hidden', 'true');

  const flash = () =>
    sky.animate([{ opacity: 0 }, { opacity: 1, offset: 0.18 }, { opacity: 0 }], { duration: 1600, easing: 'ease-out', pseudoElement: '::after' });
  const land = createLandscape(canvas, { space, number: count, footer: end, onArrive: flash });
  land.setStill(isStill);
  const roll = createDigits(count);
  const set = (element, text) => {
    if (element.textContent !== text) element.textContent = text;
  };

  view.addEventListener('pagehide', () => {
    land.close();
    onClose();
  });

  return {
    view,
    land,
    close: () => view.close(),
    /** `number` is the count as text, or empty when there's no walk. */
    show({ number, words, clock = '', extra = '', isLive = false, isStale = false }) {
      page.body.classList.toggle('stale', isStale);
      page.body.classList.toggle('empty', !number);
      count.classList.toggle('one', number.startsWith('1'));
      count.classList.toggle('short', number.length < 6);
      count.classList.toggle('long', number.length > 6);
      label.classList.toggle('live', isLive);
      set(label, words);
      set(time, clock);
      set(detail, extra);
      set(steps, number && `${number} steps`);
      if (number) roll(number);
    },
  };
}
