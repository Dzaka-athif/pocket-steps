# StepHum design

Your number, standing over a landscape that moves when you do. For people on a walking pad who want to glance at their steps while they work. The count has to be in view whatever they have open.

**The one idea:** you're walking over hills drawn in glowing lines. Each step carries you forward and lands on the ground in front of you. The hills grow and the sky warms as the steps add up. You can press, pull and ripple the ground with the mouse or a finger. When the phone goes quiet, the lines break up.

The Mac page, the small window and the iPhone app all draw the same landscape.

## Color

A night scene, always dark. Blue is the ground, orange is energy: touch, height, milestones and the warm sky.

| Role | Value | Use |
|---|---|---|
| night | `#050712` | Background, and the front of the ground as it fades out |
| ink | `#f4f6ff` | Count, values, and the background of problems |
| quiet | `#a9b2d6` | Labels and longer status |
| blue | `#8fa6ff` | Buttons |
| ember | `#ff6a42` | "Live", and nothing else in the text |

The lines run from strong blue in the valley to icy white on the slopes and ember on the peaks. Their colors are in the shader at the top of `landscape.js`. At the first step the sky is blue. It starts to warm at about 1,300 steps and is mostly orange by 12,000.

## Type

The system font (San Francisco), so there is nothing to license or load.

- **Count:** extra bold, italic, tight, with equal-width digits. Always the largest and brightest thing on screen. The lean is what makes it feel fast. Only the one big figure of a view leans: the count, a period's headline, your place.
- **Headings:** bold and tight, upright. **Values:** semibold. **Labels:** regular, quiet.
- Sentence case, plain words.

## Layout

What the number is and whether it's live, then the count standing on the skyline, then the ground running to the edges. Time, pace and today's total sit at the bottom with "Options". When a walk ends, the day's total becomes the big number and the walk's own steps, time and pace go to the bottom. The iPhone only counts the day again when StepHum is open, so after 15 minutes the page says when: "Steps today, as of 2:15 PM". The ground fades out completely before it reaches them. The page fits the screen without scrolling. Only a window that is both short and narrow, or zoomed in, scrolls, because squeezed text and bars would overlap. The horizon never jumps when the number gets longer. Options and other settings open as one panel at a time, on request.

Walk, History and Leaderboard are three views of the same landscape, chosen at the top. Each has one big figure and one horizon. When you leave Walk, the live count moves up beside its name, in ember, so it's never out of view. Changing view glides the horizon to its new place while the hills sink and rise again. Changing again halfway carries on from there, never in a jump. The title, footer and menu never move.

- Hills stand in front of the number but only reach the tail of its comma. If they hide it, 5,006 reads as 5.006.
- Only a hill in your hand may rise over the number, never past its top. The part in front of the digits is see-through, like warm glass, so the count and its comma can always be read.
- Peaks need room to stand up. If they're squeezed under a limit they turn into one flat edge.
- Hills sink as they reach you, or one would block the view.

## Light

- One source: the horizon. Distance fades into its color, so the farthest hills glow instead of turning black.
- Every line is a crisp core inside a soft halo.
- Grain only on the ground and sky, very fine, to stop dark blues showing stripes. Never on the lines.

## Motion

- You move forward only while steps arrive, at the last pace the phone reported.
- Bright for the first 10 seconds, then dimmer, so an hour in the corner of your eye stays comfortable.
- When a walk starts and ends, every 1,000 steps and when a phone connects, one band of light rolls to the horizon and lights the sky. This is the only big moment. A second one waits for the first to arrive.
- Touch always wins: the ground follows the finger, then ripples for a few seconds. A tap dents it. Pulling gets harder the higher a hill goes. It never hits a wall, and a second pull right after the first goes just as high.
- A passing mouse leaves a light wake, always gentler than a tap, because people cross the page while working. Moves under 3 pixels are ignored: a walking pad shakes the desk.
- Digits roll only when real steps arrive, and settle without bouncing. When the number starts counting something else, from a walk to the day or back, the new one fades in instead. Never animate the count to look more live than it is.
- Ease every change. Anything that jumps in a single frame looks like lag.
- "Pause the hills", in Options, stops the walking but not the touching. Nothing is drawn while nothing moves.
- With Reduce Motion on, the landscape is a still picture.

## The small window

"Keep on top", next to Options, opens a small window that floats over every app. It shows whether it's live, how long you've walked, the pace, and the count. The time only sits next to "Live": after "No new steps" it would look like how long you've stood still. Everything else stays on the page.

- It says what's wrong in a few words ("No signal for 0:17"), dims, and breaks up its lines.
- It draws half as many lines, because at that size the rest blur together.
- Each step lands three times as wide and harder than on the page. At the page's size you can't see it.
- After a walk it says "Steps today", with "Last walk 2,345" beside it until it has to say when the total was counted. "Walk finished" over the day's total would pass it off as the walk's.
- It runs on its own clock. Browsers slow the page's timers when its tab is hidden.
- The ground runs to the bottom edge. It only fades out where there are figures below it.
- It opens on a click, or by itself when you leave the tab if you turn that on in Options. Browsers only allow the second on a website that's playing sound, so the Mac version doesn't have it.
- The sound is footsteps while you walk and a low hum while you stand still. It's off until someone asks for it, the line under the option says so, and it plays only for a moment as you switch. It has to start 0.2 seconds before the switch, so it starts when the pointer heads for the tabs or you press Control or Command, and again if you come back with the pointer still on the tabs. After 2.5 seconds it stops, and if going to another app never opens anything, it stops trying. Never use one people can't hear.
- An option gets one short line. Anything longer opens in a tooltip above it (`#1b2550`, border `#3a4676`), which moves nothing.
- Chrome, Edge and Firefox can do it. Safari can't, so the button is hidden there.

## The leaderboard

Your place is the big figure, standing on the horizon. Beside it, a table: place, name, live steps, and steps for the chosen period.

- Under each name, a line as long as that person's share of the leader's steps. You see how close it is without reading.
- Live is its own column on every period, in ember. It's what no other step app has.
- Only Today moves. The words by your place say which days are counted.
- Every period counts whole days, never only walks. Mixing the two would make the places unfair.
- Your own row is bold and says "(you)", never just a color.
- Say who can see what before someone joins, not after.
- A friend's invite can be entered while joining. On the website, the invite is a link that carries the code, through pairing too. A code or a whole message pasted into the wrong box goes to the right one, and never becomes a nickname.
- While another board loads, the old one fades back, so its numbers never pass for the new ones.
- "···" beside a name opens a small panel next to it to hide or report them. Hiding someone never changes your place. It stays quiet, and a long name is cut short before the dots are.
- Leaving and deleting ask once more, in the button itself.

## History

Day, week, month, 6 months and year, for Steps or Workouts. The bars stand on a thin line just above the horizon, with nothing under them but their names: no reflection or glow.

- The big figure is the period's. On the Mac, it's a bar's while you point at that bar. On the iPhone, a tapped bar says its own figure and date in a tooltip above it, and the big figure steps aside until you let the bar go.
- Click a bar on the Mac, or tap the tooltip on the iPhone, to go into it: a month from the year, a week from 6 months, a day from a week or month. On the Mac, arrows go to the period before and after.
- On the iPhone, the bars slide under your finger. A flick goes a day, a week or a month on. A slow drag stays on any range you leave it on, and the figures follow once it rests. Hold a bar and slide to read along.
- "Back", Escape and the browser's Back return to exactly where you were, also after a visit to another view. Choosing History or the chosen range again goes to now.
- After opening a bar, show what was opened. Wait until the pointer moves before reading another bar.
- The hills and the sunrise grow with the average you're looking at, so a strong month looks like one.
- The bars are one blue, brighter the taller they are. Ember stays reserved for "Live".
- One headline and at most three figures: total, best day, busiest hour. The best day opens. No trends, scores or advice.
- With a finger on the page, the first tap reads a bar and the second opens it.
- Every bar can be read in words, by keyboard and by screen readers.
- Averages leave out today, because it isn't over, and say so.
- Week and Month end with today at the right, so they're never almost empty on a Monday or the 1st.
- The oldest period says which day it starts from when only part of it is there.
- Words never sit straight on the hills. Lists get a panel.
- Say that it stays on the iPhone and this Mac.

## Weight

No libraries. The landscape is about 11 KB compressed and should take under 2 ms of script a frame. Physics runs in fixed time steps: uneven ones make the ground fly apart. Anything added per frame must not depend on the screen's frame rate.

## States

- **Problem:** ink background with dark text. Never a new color.
- **Lost:** the lines break up, everything dims, the clock stops, and the tab says "No signal". It must never look like standing still.
- **Pairing:** the code is always blue on off-white, because phones read dark on light.
- The tab title carries the state, since the page often sits behind other windows.
- Say what happened and what to do next.
- A message sits beside what it's about, stays until that changes, and moves nothing. The background refresh never clears it. After a mistake the keyboard goes back to the field.
- **This computer offline:** say so at once. Don't send someone to the phone in their pocket.
- **Home page on a phone:** say what StepHum is and to open it on a computer. The code comes second, since they're holding the phone that would scan it.
- The page is in English, so its dates and numbers are too, in the order and with the separators used where the person lives.
- Blue text needs plain night behind it. On the glowing horizon, use ink with a blue underline.

## Pages to read

Privacy and help use the same night, ink and type, in one narrow column without the landscape. Plain sentences and short sections, with the answer first. A missing page looks the same and leads back.

## The demo

The real page with a pretend walk, year and leaderboard. It always says it's pretend, at every size, with a link to the real one.

## The app icon

The landscape at its simplest: four lines, orange on the peaks, blue in the valleys, a warm light behind. It has a darker version and a gray one for iOS to tint.

Four lines turn to mud in a browser tab, so the tab has the same hills with two bold lines: ember peak, icy slopes, blue sky. When the signal is lost, the sky turns gray and the line breaks. Saved to a home screen, the page uses the real app icon. Change them together.

## Where it lives

Mac, in `mac/public/`: `page.css` (colors, type, layout, sky), `landscape.js` (the hills, light and touch), `ground.js` (how the ground moves), `digits.js` (the rolling number), `float.js` (the small window), `views.js` (which view is open), `board.js` (the leaderboard), `history.js` (History), `periods.js` (its sums and words), `page.js` (states), `qr.js` (the pairing code), `locale.js` (how dates and numbers are written), `grain.svg`, `icon.svg` and `icon-lost.svg`. The website uses the same files, with its own words in `web/source.js`, and its privacy, help and missing pages, home screen icon and link picture in `web/pages/`. The demo's words and pretend data are in `demo/source.js` and `mac/pretend.mjs`. The app icon is drawn by `store/icon.py`.

iPhone, in `ios/PocketSteps/`: `Theme.swift` (colors), `WalkScreen.swift` (layout and states), `HistoryScreen.swift` (History), `Period.swift` (its sums and words), `Sky.swift` (the light), `Landscape.swift` (the hills and touch), `Ground.swift` (how the ground moves), `LandscapeRenderer.swift` (drawing) and `LandscapeView.swift` (fingers and resting). The numbers in them match the web versions, so change both together.

## Where it came from

A landscape of lines: [Colony](https://colony.tech/). Light, grain and black: [Raycast](https://www.raycast.com/). Huge, tight lettering: [Jitter](https://jitter.video/). A picture that answers the mouse: [Contour](https://contourholdings.ai/). One headline over plain bars: Apple Health. Lines behind list rows: [Plausible](https://plausible.io/). Learn from them. Don't copy their logos, art or words.
