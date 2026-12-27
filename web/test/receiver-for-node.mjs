// In the browser every file is in one folder. Here the shared ones are in mac/, so this
// points the imports at them.

import { registerHooks } from 'node:module';

const shared = { './boards.js': 'boards.mjs', './walk.js': 'walk.mjs', './year.js': 'year.mjs' };
registerHooks({
  resolve: (name, context, next) =>
    shared[name] && context.parentURL?.includes('/web/') ? next(new URL(`../../mac/${shared[name]}`, import.meta.url).href, context) : next(name, context),
});
export const { openReceiver } = await import('../receiver.js');
