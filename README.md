# Pocket Steps

Shows your iPhone's live step count in a browser tab on your Mac while the phone stays in your pocket.

This is a prototype with one question to answer: **do steps keep arriving while the phone is locked?**

- `ios/` is the iPhone app. It counts steps and sends them over Wi-Fi.
- `mac/` is a small server that receives them and shows the page. It has no dependencies to install.
- `demo/` is an online version of the page with pretend steps.
- `supabase/` holds the leaderboard's tables and rules.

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

## Pair your iPhone with your Mac (once)

1. On the Mac, double-click `Start Pocket Steps.command`. The page shows a code.
2. Point the iPhone's Camera at it and tap **Pocket Steps**.
3. In the app, tap **Connect**.

After that they find each other by themselves. Each Mac works with one iPhone. To switch to another one, open **Options** on the page and choose **Pair an iPhone**. To disconnect, tap **Connected to** your Mac at the top of the iPhone app and choose **Forget this Mac**. You can't do that during a walk. Your Mac then shows a new code.

## Use it

1. On the Mac, double-click `Start Pocket Steps.command`. It starts the server in a Terminal window, keeps the Mac awake and opens http://localhost:4747. Close the window to stop. (Or run `npm start` in the `mac` folder.) If macOS asks whether Node may accept incoming connections, choose Allow.
2. Open Pocket Steps on the iPhone and allow what it asks for: Local Network to reach the Mac, Motion & Fitness to count steps, and Health to keep running while locked.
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
- A day shows each hour, and longer periods show the average steps a day. Averages leave out today until it's over.
- Workouts come from Health. Walks recorded with Pocket Steps are listed too. If a watch recorded the same walk, it's listed once. The Mac reads its walks from the logs in `mac/logs/`, and the iPhone keeps its own list, starting with this version.
- iPhones keep Health locked while the phone is locked, so older days and workouts update when you open the app.
- It stays on your iPhone and this Mac, in `~/Library/Application Support/Pocket Steps/history.json`. Nothing goes online unless you join the leaderboard, and then only your daily totals for this month and last month. Forgetting the Mac or pairing another iPhone deletes the file.

## The leaderboard

Click **Leaderboard** on the page, pick a nickname and you're in. There's no email or password. Everyone is on one global board, and you can also make groups and send friends the invite code. They need Pocket Steps on their own Mac and iPhone.

- **Live** is the walk someone is on now, updated about every 10 seconds.
- **Every other column counts whole days**, not only walks. The totals come from the iPhone's motion sensor, and from Health if you allow it.
- **Today** moves while you walk. Steps from the rest of the day are added the next time you open the app.
- **Yesterday**, **Week** (Monday to Sunday) and **Month** only count days that have finished where that person lives. On a Monday you see last week's result, and on the 1st last month's.
- Others see your nickname, your steps for each period and the walk you're on, but not when you walked. In **Groups and settings** you can hide from the global board or delete yourself.
- Nothing is sent before you join. After that, this Mac sends your total for each day of this month and last month, the steps and start of the walk you're on, and your time zone. When you walked isn't kept.
- The motion sensor remembers 7 days. To add the rest, open **History** in the iPhone app and tap **Allow steps and workouts from Health**. Steps typed into Health by hand don't count.
- Your place is tied to this Mac, in `~/Library/Application Support/Pocket Steps/leaderboard.json`. If that file is lost, you start again with a new nickname.

It runs on Supabase. The tables and rules are in `supabase/migrations/`, and `mac/leaderboard.mjs` talks to them. To check the rules against the real database without leaving anything behind, run `supabase db query --remote -f supabase/tests/leaderboard.sql`.

## Good to know

- The walk runs as a workout to stay awake, but it isn't saved to Health. Your iPhone still records the steps as usual.
- The page is only reachable from this Mac.
- The connection from the phone is encrypted, and only the iPhone you paired can send steps.

## How the connection is protected

The code on the page holds the fingerprint of this Mac's certificate and a one-time password that works for a few minutes. The iPhone connects with TLS 1.3, checks the fingerprint before sending anything, then trades the password for a random secret that only the two of them know. Every later connection checks both.

- On the iPhone, the secret is in the Keychain and never leaves the phone.
- A walk's running total is kept in a small file inside the app until the Mac confirms it, so it survives if iOS closes the app. The file is left out of backups.
- On the Mac, the certificate's private key and a hash of the secret are in `~/Library/Application Support/Pocket Steps/`, outside this folder so they can't end up in git. Deleting that folder unpairs the iPhone.

The code lives in `mac/pairing.mjs`, `ios/PocketSteps/PairedMac.swift` and `ios/PocketSteps/MacLink.swift`.

## Design

The look is described in [BRAND.md](BRAND.md). Read it before changing the page or the app.

## Try it without a phone

In `mac`, run `npm run demo` and open http://localhost:4757 for a pretend walk. It doesn't touch your real walks, your paired iPhone or the real leaderboard. Run the tests with `npm test`.

## The online demo

`demo/` turns the same page into a website with a pretend walk, for showing the design. It can't receive real steps: those only travel from your iPhone to your Mac. Vercel builds it with `node demo/build.mjs`, using the settings in `vercel.json`.
