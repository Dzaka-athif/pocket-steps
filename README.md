# StepHum

Shows your iPhone's live step count in a browser tab on any computer while the phone stays in your pocket.

- `ios/` is the iPhone app. It counts steps and sends them to the page.
- `web/` is the website, https://stephum.com. Steps reach it over the internet, encrypted, and there's nothing to install on the computer.
- `mac/` holds the page itself, and a small server that shows it on a Mac over your own Wi-Fi instead.
- `demo/` is the page with a pretend walk, history and leaderboard, at https://stephum.com/demo/.
- `supabase/` holds the leaderboard's tables and rules.
- `store/` holds everything for the App Store: the texts, the pictures and what to do in which order.

## Set up the iPhone app (once)

You need Xcode, and an iPhone on iOS 26 or later.

1. Open `ios/PocketSteps.xcodeproj` in Xcode.
2. In Xcode > Settings > Apple Accounts, sign in. A free account works.
3. Click **PocketSteps** at the top of the left sidebar, then **Signing & Capabilities**, and choose your name under **Team**. If Xcode says the bundle identifier isn't available, change its last part to anything else.
4. Plug in your iPhone, unlock it and tap Trust.
5. Turn on Developer Mode on the iPhone: Settings > Privacy & Security > Developer Mode. The phone restarts.
6. Pick your iPhone at the top of the Xcode window and press the Run button.
7. If the iPhone says the developer isn't trusted, go to Settings > General > VPN & Device Management and trust your account.

With a free account the app stops opening after 7 days. Press Run in Xcode again to renew it.

## Use the website

1. Open https://stephum.com on the computer. It shows a code.
2. In the iPhone app, tap **Scan the code** and point it at the screen. You only do this once. (The iPhone's own Camera works too: tap **StepHum**, then **Connect**.)
3. Tap **Start walk** in the app, lock the phone and put it in your pocket. Always start the walk before locking: iOS pauses the app on lock unless a walk is running.

They don't need to be on the same Wi-Fi. The iPhone works with one browser at a time, so to move to another computer, tap the scan button at the top of the app and scan the code there. To disconnect, open **Options** on the page and choose **Disconnect this iPhone**, or tap the words at the top of the iPhone app and choose **Disconnect the web page**. Both delete the history that the browser kept. If the page is closed, that happens when it's next open while the app is running.

In Chrome and Edge, the small window can open when you switch tabs during a walk, and close when you're back. Turn on **Open small window by itself** in **Options**. Then click the icon beside the address, choose **Site settings**, and set **Automatic picture-in-picture** to **Allow**. Browsers require sound for this, so you'll hear footsteps or a hum for a moment as you switch. After a reload, click anywhere on the page once. To also open it when another window covers the page, Chrome 159 needs `chrome://flags/#auto-picture-in-picture-on-window-occluded`. `web/make-sounds.mjs` makes the sounds.

The iPhone can be connected to the website and to a Mac at the same time. The rest of this page up to **Your past year** is about the Mac.

## Pair your iPhone with your Mac (once)

1. On the Mac, double-click `Start StepHum.command`. The page shows a code.
2. In the iPhone app, tap the scan button and point it at the screen.

After that they find each other by themselves. Each Mac works with one iPhone. To switch to another one, open **Options** on the page and choose **Pair an iPhone**. To disconnect, tap **Connected to** your Mac at the top of the iPhone app and choose **Forget this Mac**. You can't do that during a walk. Your Mac then shows a new code.

## Use it

1. On the Mac, double-click `Start StepHum.command`. It starts the server in a Terminal window, keeps the Mac awake and opens http://localhost:4747. Close the window to stop. (Or run `npm start` in the `mac` folder.) If macOS asks whether Node may accept incoming connections, choose Allow.
2. Open StepHum on the iPhone and allow what it asks for: Local Network to reach the Mac, Motion & Fitness to count steps, and Health to keep running while locked.
3. When it says "Connected to" your Mac, tap **Start walk**. Lock the phone and put it in your pocket. Always start the walk before locking: iOS pauses the app on lock unless a walk is running.

4. To see your steps while you work, click **Keep on top** on the page. A small window floats over all your apps until you close it. It needs Chrome, Edge or Firefox, and the page has to stay open in a tab.

If the phone can't find the Mac, check that both are on the same Wi-Fi, then pair them again. Some office and guest Wi-Fi networks block devices from reaching each other, and pairing won't help there.

## The test

First stop any debugging session: press Stop in Xcode, unplug the phone and open the app from its icon. Xcode can keep an app awake that iOS would otherwise pause, which would make the result look better than it is.

Then walk for 20 minutes with the phone locked. It passes if:

- **Longest wait for new steps** (open **Options** at the bottom of the page) stays at or under about 5 seconds. This is the longest time between new steps, so keep walking: standing still counts against it. And
- **Today** roughly matches your usual step app. It can differ if you also wear an Apple Watch, because this app counts only the phone's steps.

When you tap End walk, the server also prints the longest silence from the app. If the wait is long but the silence is short, iOS kept the app awake but held back the steps. If both are long, iOS paused the app.

The number may still trail your feet by a few seconds, because iOS delivers steps in batches.

Each walk is saved in `mac/logs/` as a CSV with the time of every message, whether the app was in the background, the gap since the last message and how old the step count was. Git ignores this folder because it holds your step data.

## Your past year

Open **History** on the page or in the iPhone app to see your steps and workouts by day, week, month, 6 months or year. On the page, point at a bar to read it and click it to open it. On the iPhone, swipe left or right to move through time, tap a bar to read it, and tap what it says to open it. **Back** returns to where you were.

- In the iPhone app, open **History** and tap **Allow steps and workouts from Health** once. Without it you only see the last 7 days, which is what the motion sensor remembers.
- Week and Month end with today: the last 7 and 31 days. Earlier months are whole ones.
- A day shows each hour, and longer periods show the average steps a day. Averages leave out today until it's over.
- Workouts come from Health. Walks recorded with StepHum are listed too. If a watch recorded the same walk, it's listed once. The Mac reads its walks from the logs in `mac/logs/`, and the iPhone keeps its own list, starting with this version.
- iPhones keep Health locked while the phone is locked, so older days and workouts update when you open the app.
- It stays on your iPhone and this Mac, in `~/Library/Application Support/Pocket Steps/history.json`. Nothing goes online unless you join the leaderboard, and then only your daily totals for this month and last month. Forgetting the Mac or pairing another iPhone deletes the file.

## The leaderboard

Click **Leaderboard** on the page, pick a nickname and you're in. There's no email or password. Everyone is on one global board, and you can also make groups and send friends the invite. On the website it's a link that fills in the code. It can also be pasted while joining, or later in **Groups and settings**. They need the iPhone app and the website or a Mac of their own.

- **Live** is the walk someone is on now, updated about every 10 seconds.
- **Every other column counts whole days**, not only walks. The totals come from the iPhone's motion sensor, and from Health if you allow it.
- **Today** moves while you walk. Steps from the rest of the day are added the next time you open the app.
- **Yesterday**, **Week** (Monday to Sunday) and **Month** only count days that have finished where that person lives. On a Monday you see last week's result, and on the 1st last month's.
- Others see your nickname, your steps for each period and the walk you're on, but not when you walked. In **Groups and settings** you can hide from the global board or delete yourself.
- Nothing is sent before you join. After that, this Mac sends your total for each day of this month and last month, the steps and start of the walk you're on, and your time zone. When you walked isn't kept.
- **···** beside a name hides that person from you or reports them. Offensive names are refused. Three reports from accounts older than a day take someone off every board until you've looked: see **Reports** in [store/README.md](store/README.md).
- The motion sensor remembers 7 days. To add the rest, open **History** in the iPhone app and tap **Allow steps and workouts from Health**. Steps typed into Health by hand don't count.
- Your place is tied to the browser you joined in, or to the Mac, in `~/Library/Application Support/Pocket Steps/leaderboard.json`. If that's cleared, you start again with a new nickname. The website and the Mac count as two people, so join in only one of them. If someone else's iPhone is paired with your browser, their steps aren't sent until you say so.

It runs on Supabase. The tables and rules are in `supabase/migrations/`, and `mac/leaderboard.mjs` talks to them. To check the rules against the real database without leaving anything behind, run `supabase db query --remote -f supabase/tests/leaderboard.sql`.

## Good to know

- The walk runs as a workout to stay awake, but it isn't saved to Health. Your iPhone still records the steps as usual.
- The Mac's page is only reachable from that Mac.
- The connection from the phone is encrypted, and only the iPhone you paired can send steps.

## How the connection is protected

### The Mac

The code on the page holds the fingerprint of this Mac's certificate and a one-time password that works for a few minutes. The iPhone connects with TLS 1.3, checks the fingerprint before sending anything, then trades the password for a random secret that only the two of them know. Every later connection checks both.

- On the iPhone, the secret is in the Keychain and never leaves the phone.
- A walk's running total is kept in a small file inside the app until the Mac confirms it, so it survives if iOS closes the app. The file is left out of backups.
- On the Mac, the certificate's private key and a hash of the secret are in `~/Library/Application Support/Pocket Steps/`, outside this folder so they can't end up in git. Deleting that folder unpairs the iPhone.

The code lives in `mac/pairing.mjs`, `ios/PocketSteps/PairedMac.swift` and `ios/PocketSteps/MacLink.swift`.

### The website

The iPhone and the page each make a new P-256 key pair and swap the public halves. Both work out the same keys from them, one for each direction. The code holds a random secret that seals the swap and works for 5 minutes, and a fingerprint of the page's public half. So nobody who sees the code can pose as the page, and a photo of it is no use afterwards. Messages are sealed with AES-GCM and numbered, so an old one can't be played again.

- Supabase Realtime carries the messages and doesn't store them. It sees scrambled bytes, a random channel name, when they were sent and from which internet address, but not your steps or the keys.
- New steps are sent at once while someone is looking at the page. When its tab has been behind another one for a minute, they come about every 10 seconds instead, because the free server passes on a limited number of messages a month. The small window counts as looking.
- The browser keeps the keys, your past year and your last walk in its own storage. The keys can't be read out of it, but anyone who uses your browser can open the page. Clearing the site's data forgets the iPhone.
- On the iPhone, the keys are in the Keychain and never leave the phone.

The code lives in `web/link.js`, `web/receiver.js`, `ios/PocketSteps/PairedPage.swift`, `ios/PocketSteps/WebLink.swift` and `ios/PocketSteps/Realtime.swift`.

## Design

The look is described in [BRAND.md](BRAND.md). Read it before changing the page or the app.

## Try it without a phone

In `mac`, run `npm run demo` and open http://localhost:4757 for a pretend walk. It doesn't touch your real walks, your paired iPhone or the real leaderboard. On a device that can't count steps, such as an iPad or the simulator, the app offers a pretend walk. It's never saved or put on the leaderboard. Run the tests with `npm test`.

## The website's build

`node web/build.mjs` puts the website in `web/dist/`: the page from `mac/public/` with `web/source.js` in place of the Mac's, and the demo in `demo/`. Vercel runs it on every push to `main`, using the settings in `vercel.json`. To see it on this computer, run `node web/serve.mjs` and open http://localhost:4790. The tests are in `web/test/`: run `npm test` in `web`.

### Moving to another address

The iPhone app doesn't need a new version for this. It reads the website's address from the `website` table at Supabase when it's opened, at most once an hour.

1. Add the new address to the project in Vercel and wait until it opens the website. Keep the old one working too, for people who still have it open or saved.
2. In Supabase, open Table Editor > `website` and change `address`, without `https://`.

The app only moves once the help page opens at the new address. Without an answer, it keeps the last address it knew. The code is in `ios/PocketSteps/Site.swift`, and the checks for the table are in `supabase/tests/website.sql`.

Browsers keep their data for each address separately, so people have to scan the code again on the new one, and join the leaderboard again. The App Store listing has its own links to the privacy and help pages: change them there too.

### Walking without an iPhone

Read the address in the code with any QR reader and run `node web/pretend-phone.mjs '<address>'`.
