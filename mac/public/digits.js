// The big number. Only the digits that changed roll, from the right, and only
// when real steps arrive. When it starts counting something else, it fades in instead.

const DURATION = 460;
const SETTLE = 'cubic-bezier(0.2, 0.9, 0.25, 1.015)';

export function createDigits(element) {
  const page = element.ownerDocument;
  const view = page.defaultView;
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)');
  let shown = '';
  let counting = null;

  const face = (text) => {
    const span = page.createElement('span');
    span.textContent = text;
    return span;
  };
  /** `what` tells one count from another, such as a walk's from the day's. */
  return (text, what) => {
    const isOther = what !== counting;
    counting = what;
    if (text === shown) return;
    const isFirst = !shown || isOther || page.hidden || reduced.matches;
    if (shown && isOther && !reduced.matches) element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
    // Match digits up from the right, so 999 to 1,000 rolls the ones people expect.
    const old = shown.padStart(text.length, ' ');
    const before = [...element.children];
    const isLonger = before.length !== text.length;
    const lefts = isLonger ? before.map((slot) => slot.getBoundingClientRect().left) : [];
    const size = isLonger ? parseFloat(view.getComputedStyle(element).fontSize) : 0;
    if (isLonger) element.replaceChildren(...Array.from(text, () => page.createElement('span')));
    let order = 0;
    for (let i = text.length - 1; i >= 0; i--) {
      const slot = element.children[i];
      const from = old[old.length - text.length + i];
      if (!isLonger && from === text[i]) continue;
      const next = face(text[i]);
      slot.className = /\d/.test(text[i]) ? 'digit' : 'mark';
      slot.replaceChildren(next);
      if (isFirst || from === text[i]) continue;
      if (slot.className === 'mark') {
        // Waits until the digits have made room for it.
        slot.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 170, fill: 'backwards' });
        continue;
      }
      const timing = { duration: DURATION, delay: order * 25, easing: SETTLE, fill: 'backwards' };
      next.animate([{ transform: 'translateY(90%)' }, { transform: 'none' }], timing);
      if (/\d/.test(from)) {
        const gone = face(from);
        gone.className = 'gone';
        slot.append(gone);
        gone.animate([{ transform: 'none' }, { transform: 'translateY(-90%)' }], { ...timing, fill: 'both' }).onfinish = () => gone.remove();
      }
      order += 1;
    }
    shown = text;
    if (!isLonger || isFirst) return;
    // Make room for the new digit by sliding and shrinking, not jumping.
    const added = text.length - lefts.length;
    view.requestAnimationFrame(() => {
      if (element.children.length !== text.length) return;
      const scale = size / parseFloat(view.getComputedStyle(element).fontSize) || 1;
      const origin = element.getBoundingClientRect().left;
      const slots = [...element.children];
      const now = slots.map((slot) => slot.getBoundingClientRect().left);
      const timing = { duration: DURATION, easing: SETTLE };
      if (scale !== 1) element.animate([{ transform: `scale(${scale})` }, { transform: 'none' }], timing);
      for (let i = Math.max(0, added); i < slots.length; i++) {
        const moved = (lefts[i - added] - origin) / scale - (now[i] - origin);
        if (moved) slots[i].animate([{ transform: `translateX(${moved}px)` }, { transform: 'none' }], timing);
      }
    });
  };
}
