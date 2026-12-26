# Pocket Steps design

Your number, and one line that moves when you do. For people on a walking pad who want to glance at their steps while they work.

**The one idea:** a blue line that behaves like a guitar string. Each step sends one wave along it. You can pluck it with the mouse or a finger. Nothing else on screen moves. When the phone goes quiet, the line snaps.

## Color

One blue on off-white. Dark mode is the same screen in light blue on navy. There is no second accent.

| Role | Light | Dark | Use |
|---|---|---|---|
| paper | `#fbfbfb` | `#0a1230` | Background |
| ink | `#101218` | `#eef1ff` | Values, and the background of problems |
| quiet | `#5f6370` | `#9aa6d0` | Labels and status |
| blue | `#1342ff` | `#8fa6ff` | Count, line, main button, headings |
| faded | `#6f82d1` | `#5468b8` | Count and line when out of date (Mac) |

## Type

The system font (San Francisco), so there is nothing to license or load.

- **Count:** bold, italic, tight, with equal-width digits. Always the largest thing on screen. The lean is what makes it feel fast, so nothing else is italic.
- **Headings:** bold and tight, upright.
- **Values:** semibold. **Labels:** regular, quiet.
- Sentence case, plain words.

## Layout

The count, what it is, whether it's live, then the line running edge to edge, with lots of empty space around it. On the Mac, time, pace and today's total sit at the bottom, with everything else behind one "Options" button. On the iPhone they sit under the count, above the button. A half-height window shrinks the count, and a shorter one also drops the app's name. Both still show everything. The page always fits the screen without scrolling: the line gives up its space first. No cards, shadows, gradients or drawings.

## Motion

- One wave per step, at the last pace the phone reported. Long, smooth curves: it should feel like a stride, not a heart monitor.
- Plucking wins over the wave. Where the line is disturbed it goes slack and swings freely, and the wave builds back over about 3 seconds. It must never ride through a pluck unchanged: that feels stiff.
- Waves are tall for the first 10 seconds, then ease to a calmer height, so an hour in the corner of your eye stays comfortable. They lift slightly when new steps really arrive.
- The line settles flat when no new steps arrive for 6 seconds. It rings once when a phone connects and when a walk ends.
- A slow pointer catches the line. A fast one strikes it, harder the faster it goes. Moves under 3 pixels are ignored: a walking pad shakes the desk.
- A finger catches the line where it lands and holds it until it lifts. On the web page, a tap plucks it.
- Ease every change, however small. Anything that jumps in a single frame looks like lag.
- "Pause the line", in Options, stops the waves without stopping the plucking.
- Pull the line too far and it slips off and rings, then calms down in about 3 seconds. The iPhone adds a light tap.
- The count changes only when real steps arrive. Never animate it to look more live than it is.
- With Reduce Motion on, the line is still: wavy while walking, flat when stopped.

## States

- **Problem:** ink background with paper text. Never a new color.
- **Lost (Mac):** the line snaps in two, everything fades, the clock stops, and the tab says "No signal". It must never look like standing still.
- **Pairing (Mac):** the code is always blue on off-white, in dark mode too, because phones read dark on light.
- The tab title carries the state, since the page often sits behind other windows.
- Say what happened and what to do next.

## Where it lives

- Mac, in `mac/public/`: `page.css` (colors, type, layout), `line.js` (the line and pointer), `string.js` (how it vibrates), `page.js` (states), `qr.js` (the pairing code), `icon.svg` and `icon-lost.svg`
- iPhone, in `ios/PocketSteps/`: `Theme.swift`, `StepLine.swift`, `WalkScreen.swift`

The line is written separately for each. Change both together, and keep the fixed time step: uneven steps make it fly off the screen.

## Where it came from

Huge, tight lettering and few colors: [Jitter](https://jitter.video/), [Raycast](https://www.raycast.com/), [Tesser](https://tesser.sh/). One living object on a quiet page: [Colony](https://colony.tech/), [Contour](https://contourholdings.ai/). The single blue on off-white: [Making Software](https://www.makingsoftware.com/). Learn from them. Don't copy their logos, art or words.
