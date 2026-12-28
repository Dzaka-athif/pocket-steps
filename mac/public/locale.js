// The page is in English, so its dates and numbers are too, written the way they are
// where you live: "28 December" and 12.345 in Germany.

const own = new Intl.Locale(globalThis.navigator?.language || 'en');
export const locale = own.language === 'en' ? own.toString() : new Intl.Locale('en', { region: own.maximize().region }).toString();
