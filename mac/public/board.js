// The leaderboard view.

import { locale } from './locale.js';
import { changeBoard, readBoard, words } from './source.js';
import { onView, viewNow } from './views.js';

const $ = (id) => document.getElementById(id);
const REFRESH_MS = 10_000; // as often as walks are sent
const number = new Intl.NumberFormat(locale);
const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' });

let period = 'today';
let group = ''; // empty for everyone
let shown = null; // the last answer
let shownBoard = null; // which board it was for
let asked = 0; // so a slow answer never replaces a newer one

const set = (id, text) => {
  if ($(id).textContent !== text) $(id).textContent = text;
};
const isOpen = () => viewNow() === 'leaderboard';
let onGrow = () => {};
const order = new Intl.PluralRules('en', { type: 'ordinal' });
const placeName = (place) => `${number.format(place)}${{ one: 'st', two: 'nd', few: 'rd' }[order.select(place)] ?? 'th'}`;
let isAboutBoard = false; // what's said is only that the board couldn't be read
/** Said where the person is looking. */
const say = (problem) => {
  isAboutBoard = false;
  const panel = ['groups', 'person'].find((name) => $(name === 'groups' ? 'board' : name).matches(':popover-open'));
  const where = panel ?? ($('join').hidden ? 'board' : 'join');
  for (const place of ['groups', 'person', 'board', 'join']) set(`${place}-problem`, place === where ? problem : '');
};

async function refresh() {
  const turn = ++asked;
  const board = `${group} ${period}`;
  // The old board fades back until the one just chosen is here.
  if (shown?.me && board !== shownBoard) $('standings').ariaBusy = true;
  $('board-wait').hidden = Boolean(shown);
  try {
    const answer = await readBoard({ period, group });
    if (turn !== asked) return;
    shown = answer;
    shownBoard = board;
    // The board also refreshes by itself, which mustn't wipe an answer someone is reading.
    if (isAboutBoard) say('');
    render();
    $('standings').ariaBusy = false;
    $('board-wait').hidden = true;
  } catch (error) {
    if (turn !== asked) return;
    // Never leave one board's numbers under another one's name.
    const isSame = shown?.me && board === shownBoard;
    if (shown?.me && !isSame) {
      $('table').hidden = true;
      for (const id of ['board-caption', 'place', 'place-of']) set(id, '');
      set('board-note', '');
    }
    $('standings').ariaBusy = false;
    $('board-wait').hidden = true;
    say(isSame ? `${error.message} These steps may be out of date.` : error.message);
    isAboutBoard = true;
  }
}

let news = ''; // said beside your place for a moment, where it moves nothing
function tell(text) {
  news = text;
  set('board-caption', text);
  setTimeout(() => {
    if (news !== text) return;
    news = '';
    if (shown?.me) set('board-caption', caption());
  }, 8000);
}

function caption() {
  const [first, last] = [shown.dates.first, shown.dates.last].map((date) => new Date(date));
  if (period === 'today') return 'Today so far';
  if (period === 'yesterday') return day.format(first);
  const range = day.formatRange(first, last);
  // On a Monday, or the 1st, the board still shows the one that just finished.
  const now = new Date();
  const isOver = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) > last.getTime();
  return isOver ? `Last ${period}, ${range}` : range;
}

function row({ place, nickname, live, steps, isMe }) {
  const line = document.createElement('tr');
  line.style.setProperty('--share', steps / Math.max(shown.rows[0].steps, 1));
  if (isMe) line.className = 'me';
  const cell = (text, className, tag = 'td') => {
    const it = document.createElement(tag);
    it.className = className;
    it.textContent = text;
    line.append(it);
    return it;
  };
  cell(number.format(place), 'place');
  const name = cell('', 'name', 'th');
  name.scope = 'row';
  const text = document.createElement('span');
  text.dir = 'auto';
  text.textContent = nickname;
  name.append(text);
  if (isMe) name.append(' (you)');
  else {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'more';
    more.dataset.nickname = nickname;
    more.setAttribute('aria-label', `Hide or report ${nickname}`);
    more.textContent = '···';
    more.addEventListener('click', () => openPerson(nickname));
    name.append(more);
  }
  cell(live === null ? '' : number.format(live), 'now');
  cell(number.format(steps), 'steps');
  return line;
}

/** A button that says what it did, for a moment. */
const labels = {};
function flash(id, text, ms) {
  labels[id] ??= $(id).textContent;
  set(id, text);
  clearTimeout(flash[id]);
  flash[id] = setTimeout(() => set(id, labels[id]), ms);
}

/** Someone else on the board. */
let person = '';
function openPerson(nickname) {
  person = nickname;
  set('person-name', nickname);
  set('person-problem', '');
  $('board').hidePopover();
  $('person').showPopover();
  // Beside the dots where there's room, and at the bottom of a narrow screen.
  const dots = dotsOf(nickname)?.getBoundingClientRect();
  const panel = $('person');
  const isBeside = dots && innerWidth > 900;
  panel.style.inset = isBeside ? `${Math.max(16, Math.min(dots.top - 12, innerHeight - panel.offsetHeight - 16))}px auto auto ${Math.min(dots.right + 4, innerWidth - panel.offsetWidth - 16)}px` : '';
  $('person-name').focus();
}
const dotsOf = (nickname) => [...$('rows').querySelectorAll('.more')].find((it) => it.dataset.nickname === nickname);
$('person').addEventListener('toggle', (event) => {
  if (event.newState === 'closed' && [document.body, null].includes(document.activeElement)) dotsOf(person)?.focus();
});

function render() {
  const { me } = shown;
  $('join').hidden = Boolean(me);
  $('nickname').removeAttribute('aria-invalid');
  $('standings').hidden = $('board-top').hidden = $('groups').hidden = !me;
  if (!me) return;

  // Rebuilt only when it changes, or an open menu would close.
  const choices = [['', 'Everyone'], ...shown.groups.map((g) => [g.id, g.name])];
  const wanted = JSON.stringify(choices);
  if ($('which').dataset.choices !== wanted) {
    $('which').dataset.choices = wanted;
    $('which').replaceChildren(...choices.map(([value, name]) => new Option(name, value)));
  }
  $('which').value = group;
  $('which-field').hidden = shown.groups.length === 0;
  $('board-name').hidden = shown.groups.length > 0;

  set('board-caption', news || caption());
  set('steps-name', { today: 'Today', yesterday: 'Yesterday', week: 'Week', month: 'Month' }[period]);
  const focused = document.activeElement?.dataset.nickname;
  $('rows').replaceChildren(...shown.rows.map(row));
  if (focused) dotsOf(focused)?.focus();
  $('table').hidden = shown.rows.length === 0;

  const own = shown.groups.find((g) => g.id === group);
  const mine = shown.rows.find((it) => it.isMe);
  set('place', mine ? placeName(mine.place) : '–');
  $('place').classList.toggle('one', $('place').textContent.startsWith('1'));
  $('place').classList.toggle('long', $('place').textContent.length > 4);
  $('place').classList.toggle('longer', $('place').textContent.length > 5);
  set('place-of', !mine ? 'Not placed yet' : shown.rows.length === 1 ? 'The only one here so far' : `Your place, with ${number.format(mine.steps)} steps`);
  onGrow(mine?.steps ?? 0);
  $('paused').hidden = !me.isPaused;
  if (me.isPaused) {
    set('paused-why', `${me.nickname} joined here with another iPhone, so these steps aren’t sent.`);
    set('keep', `Send them as ${me.nickname}`);
  }
  let note = '';
  if (own?.people === 1) note = 'Just you so far. Send a friend an invite.';
  else if (!shown.rows.length) note = period === 'today' ? 'Nobody has walked yet today. Start a walk to go first.' : 'No finished days with steps yet.';
  else if (!own && !shown.me.isGlobal) note = 'You’re not on this board.';
  else if (['week', 'month'].includes(period) && shown.rows.length) note = 'Each day is added when it ends.';
  else if (shown.walking) note = shown.walking === 1 ? '1 person is walking now.' : `${number.format(shown.walking)} people are walking now.`;
  set('board-note', note);

  $('own-group').hidden = !own;
  $('invite-friends').hidden = shown.groups.length > 0;
  $('copy-invite').hidden = !own;
  if (own) {
    set('invite', own.invite);
    set('own-name', own.name);
  }
  $('global').checked = me.isGlobal;
  $('hidden-people').hidden = !shown.hidden;
  set('show-everyone', shown.hidden === 1 ? 'Show the person you’ve hidden' : `Show the ${number.format(shown.hidden ?? 0)} people you’ve hidden`);
  if (document.activeElement !== $('rename-to')) $('rename-to').value = me.nickname;
}

/** Runs something the person asked for, one at a time, and says if it didn't work. */
async function act(form, action, body, after = () => {}) {
  const buttons = form.querySelectorAll('button');
  const focused = document.activeElement;
  for (const button of buttons) button.disabled = true;
  say('');
  if ($('board').contains(form)) form.append($('groups-problem')); // beside what it's about
  try {
    after(await changeBoard(action, body));
    await refresh();
    return true;
  } catch (error) {
    say(error.message);
    return false;
  } finally {
    for (const button of buttons) button.disabled = false;
    // A button that turns off loses the keyboard.
    if (document.activeElement === document.body && focused?.checkVisibility()) focused.focus();
  }
}
const onSubmit = (id, run) =>
  $(id).addEventListener('submit', (event) => {
    event.preventDefault();
    run(event.currentTarget);
  });
/** Where the keyboard goes when the thing it was on is gone. */
const focusBoard = () => (shown?.me ? document.querySelector('[name=period]:checked') : $('nickname')).focus();
const open = (answer) => {
  group = answer.group;
};

// An invite: from a friend's link, or pasted. It's kept while the iPhone is being paired.
const codeIn = (text) => text.toLowerCase().match(/(?<![0-9a-z])[0-9a-f]{24}(?![0-9a-z])/g)?.at(-1) ?? '';
let invited = codeIn(location.hash);
try {
  if (invited) localStorage.setItem('invite', invited);
  else invited = localStorage.getItem('invite') ?? '';
} catch {}
if (location.hash.startsWith('#invite')) history.replaceState(null, '', location.pathname);
function keepInvite(code) {
  invited = code;
  $('invite-given').value = $('code-given').value = code;
  if (code) $('invite-given').closest('details').open = true;
  try {
    code ? localStorage.setItem('invite', code) : localStorage.removeItem('invite');
  } catch {}
}
if (invited) keepInvite(invited);
/** A code typed as the nickname would be shown to everyone. */
function takeCode(text) {
  const code = codeIn(text);
  if (!code) return false;
  keepInvite(code);
  $('nickname').value = '';
  say('That’s your invite, so it’s in the box below. Pick a nickname here.');
  $('nickname').focus();
  return true;
}
$('nickname').addEventListener('paste', (event) => {
  if (takeCode(event.clipboardData.getData('text'))) event.preventDefault();
});

onSubmit('join', async (form) => {
  if (takeCode($('nickname').value)) return;
  const invite = $('invite-given').value.trim();
  if (!(await act(form, 'join', { nickname: $('nickname').value }))) {
    $('nickname').ariaInvalid = true;
    return $('nickname').focus();
  }
  focusBoard();
  // They're on the board either way, so a wrong code is only worth a word.
  if (!invite) return;
  const isIn = await act(form, 'join-group', { invite }, open);
  keepInvite('');
  if (!isIn) $('code-given').value = invite;
  if (!isIn) say(`${$('board-problem').textContent} Try it again in Groups and settings.`);
});
onSubmit('rename', async (form) => {
  if (await act(form, 'join', { nickname: $('rename-to').value })) flash('save-name', 'Saved', 2000);
});
onSubmit('make', async (form) => {
  if (!(await act(form, 'create-group', { name: $('group-name').value }, open))) return;
  form.reset();
  $('board').hidePopover();
  $('copy-invite').focus();
});
onSubmit('enter', async (form) => {
  if (!(await act(form, 'join-group', { invite: $('code-given').value }, open))) return;
  keepInvite('');
  form.reset();
  $('board').hidePopover();
});
$('global').addEventListener('change', async () => {
  if (!(await act($('global-field'), 'global', { isOn: $('global').checked }))) $('global').checked = shown.me.isGlobal;
});
$('which').addEventListener('change', () => {
  say('');
  group = $('which').value;
  refresh();
});
for (const choice of document.querySelectorAll('[name=period]')) {
  choice.addEventListener('change', () => {
    say('');
    period = choice.value;
    refresh();
  });
}
for (const id of ['copy', 'copy-invite']) {
  $(id).addEventListener('click', async () => {
    const own = shown.groups.find((g) => g.id === group);
    const isCopied = await navigator.clipboard.writeText(words.invite(own)).then(() => true, () => false);
    if (isCopied) flash(id, id === 'copy' ? 'Copied' : 'Copied. Paste it to a friend', 3000);
    else flash(id, `The code is ${own.invite}`, 20_000);
  });
}

for (const [id, action, reason] of [['hide', 'hide'], ['report-nickname', 'report', 'nickname'], ['report-steps', 'report', 'steps']]) {
  $(id).addEventListener('click', async () => {
    if (!(await act($('person-actions'), action, { nickname: person, reason }))) return;
    $('person').hidePopover();
    const done = action === 'hide' ? `You won’t see ${person} any more` : `Thanks. ${person} is reported and hidden`;
    tell(done);
    focusBoard();
  });
}
$('show-everyone').addEventListener('click', async () => {
  if (await act($('hidden-people'), 'show-everyone', {})) $('groups-title').focus();
});

$('board').addEventListener('beforetoggle', (event) => {
  if (event.newState === 'open') set('groups-problem', '');
});
$('keep').addEventListener('click', () => act($('paused'), 'keep', {}));

/** Things that can't be undone ask once more, in place. */
export function confirmFirst(id, question, run) {
  const button = $(id);
  const label = button.textContent;
  let timer = null;
  const calm = () => {
    clearTimeout(timer);
    timer = null;
    button.textContent = label;
  };
  button.addEventListener('click', () => {
    if (timer) {
      calm();
      return run(button.parentElement);
    }
    button.textContent = question;
    timer = setTimeout(calm, 5000);
  });
  button.addEventListener('blur', calm);
}
confirmFirst('leave', 'Leave this group? Press again', async (form) => {
  if (await act(form, 'leave-group', { group }, () => (group = ''))) {
    $('board').hidePopover();
    focusBoard();
  }
});
confirmFirst('delete', 'Delete all your steps here for good? Press again', async (form) => {
  const isDone = await act(form, 'delete', {}, () => {
    group = '';
    $('board').hidePopover();
  });
  if (isDone) focusBoard();
});

/** Already on the board, so only the group is left to join. */
function offerInvite() {
  if (!invited || !shown?.me || !isOpen() || !$('groups').checkVisibility()) return;
  $('board').showPopover();
  $('code-given').focus();
}

/** `grow` is told how many steps the hills should stand for. */
export function startBoard(grow) {
  onGrow = grow;
  onView((view) => {
    if (view === 'leaderboard') refresh().then(offerInvite);
    else {
      $('groups').hidden = true;
      $('person').hidePopover();
    }
  });
}
setInterval(() => {
  if (isOpen() && !document.hidden) refresh();
}, REFRESH_MS);
document.addEventListener('visibilitychange', () => {
  if (isOpen() && !document.hidden) refresh();
});
