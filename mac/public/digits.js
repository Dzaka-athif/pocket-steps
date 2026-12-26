// The big number. Only the digits that changed roll, from the right, and only
// when real steps arrive.

const SPRING = 'linear(0, 0.18 6%, 0.62 16%, 0.95 26%, 1.08 34%, 1.1 40%, 1.04 52%, 0.99 64%, 0.995 78%, 1)';

export function createDigits(element) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let shown = '';

  const face = (text) => {
    const span = document.createElement('span');
    span.textContent = text;
    return span;
  };
  return (text) => {
    if (text === shown) return;
    const isFirst = !shown || document.hidden || reduced.matches;
    // Line up from the right, so 999 to 1,000 rolls the digits people expect.
    const old = shown.padStart(text.length, ' ');
    const hasSameShape = element.children.length === text.length;
    if (!hasSameShape) element.replaceChildren(...Array.from(text, () => document.createElement('span')));
    let order = 0;
    for (let i = text.length - 1; i >= 0; i--) {
      const slot = element.children[i];
      const from = old[old.length - text.length + i];
      if (hasSameShape && from === text[i]) continue;
      const next = face(text[i]);
      slot.className = /\d/.test(text[i]) ? 'digit' : 'mark';
      slot.replaceChildren(next);
      if (isFirst || from === text[i] || slot.className === 'mark') continue;
      const timing = { duration: 700, delay: order * 45, easing: SPRING, fill: 'backwards' };
      next.animate([{ transform: 'translateY(105%)' }, { transform: 'none' }], timing);
      if (/\d/.test(from)) {
        const gone = face(from);
        gone.className = 'gone';
        slot.append(gone);
        gone.animate([{ transform: 'none' }, { transform: 'translateY(-105%)' }], { ...timing, fill: 'both' }).onfinish = () => gone.remove();
      }
      order += 1;
    }
    shown = text;
  };
}
