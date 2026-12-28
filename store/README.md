# Putting StepHum on the App Store

Everything to paste into App Store Connect, and the order to do it in.

## Before the first upload

1. Enroll in the Apple Developer Program.
2. In Xcode, choose the paid team under **Signing & Capabilities**. The Release build has its permanent ID, `app.stephum.ios`. The Debug build keeps the prototype's, so pressing Run never touches it. **Don't sign the Release build with a free account:** Apple may then refuse to give that ID to the paid one.
3. In App Store Connect, make a new app with that ID. This is where the name is checked.
4. In Xcode, choose **Any iOS Device**, then Product > Archive, then Distribute App.
5. After the first release, raise `CURRENT_PROJECT_VERSION` for every upload and `MARKETING_VERSION` for every version people see.

The website has to be live and the database up to date before Apple looks, because the reviewer connects to it.

The app looks up the website's address, so a new domain doesn't need a new version: see **Moving to another address** in the main README.

## Listing

**Name** (30 characters at most). The extra words help people find it in search. Under the icon it only says StepHum.

> StepHum: Live Step Counter

**Subtitle** (30 at most)

> Your steps, on your computer

**Category:** Health & Fitness

**Price:** Free

**Keywords** (100 at most)

> treadmill,desk,pedometer,walk,walking,tracker,web,browser,mac,health,office,standing,work,screen

Words in the name count already, so they aren't repeated here. Leave out "walking pad": WalkingPad is a treadmill maker's trademark.

**Promotional text** (170 at most)

> Walking while you work? Keep your phone in your pocket and watch your steps count up on your computer, live.

**Description**

> StepHum shows your iPhone's live step count on your computer, while your phone stays in your pocket.
>
> It's made for walking pads and treadmill desks. Open the StepHum page on your computer, scan the code with the app, and start walking. There's nothing to install on the computer and no account to make.
>
> LIVE
> • Your steps appear on your computer a few seconds after you take them, also while your phone is locked.
> • Keep a small window with your count on top of your other apps. (In Chrome, Edge and Firefox.)
> • The hills on the screen move at your pace and grow as you walk.
>
> YOUR PAST YEAR
> • See your steps by day, week, month, 6 months or year, on your iPhone and your computer.
> • Workouts from Apple Health are listed too, if you allow it.
>
> WALK WITH OTHERS, IF YOU LIKE
> • Join the leaderboard with just a nickname, or make a group for friends. You do this on the page.
>
> PRIVATE
> • Your steps are encrypted between your iPhone and your browser. We can't read them.
> • Nothing goes on the leaderboard unless you join it, and you can delete yourself at any time.
> • No ads and no tracking.
>
> Needs an iPhone on iOS 26 or later, and a computer with a web browser. The app reads steps from Motion & Fitness, and steps and workouts from Apple Health with your permission. It runs your walk as a workout so it can keep counting while locked, but saves nothing to Health. Step counts come from your iPhone and are not a medical measurement.

**Support URL:** https://pocket-steps.vercel.app/support/

**Privacy policy URL:** https://pocket-steps.vercel.app/privacy/

**Screenshots:** `screenshots/1.png` to `4.png`, for the iPhone with a medium display (1206 × 2622). The steps in them are made up.

## Notes for the reviewer

Paste this under **App Review Information > Notes**. No sign-in is needed.

> StepHum shows the iPhone's live step count on a computer. No account or demo login is needed.
>
> To try it:
> 1. On a computer, open https://pocket-steps.vercel.app. It shows a QR code.
> 2. In the app, tap "Scan the code" and point the camera at the screen. The page changes to "Tap Start walk on your iPhone".
> 3. Tap "Start walk", allow what it asks for, and walk about 20 steps with the phone. The count appears on the computer. iOS delivers steps in batches, so allow about 10 seconds for the first ones.
> 4. Lock the phone and keep walking. The computer keeps counting.
>
> On a device without a step counter, such as an iPad, the button says "Start a pretend walk". It uses made-up steps, so you can see the connection work without walking. These steps are marked as pretend and are never saved or put on the leaderboard.
>
> HealthKit: with permission, the app reads steps and workouts for the History screen. The walk runs as an HKWorkoutSession (background mode: workout processing), so it keeps counting during the walk while the phone is locked. The session ends with "End walk". Nothing is saved to Health.
>
> Data: steps are encrypted end to end between the iPhone and the user's own browser. The server passes the messages on and can't read them. The optional leaderboard is on the web page. Before joining, it says exactly what is sent (a nickname and daily step totals). Joining is the user's choice, and "Delete me from the leaderboard" deletes everything straight away.
>
> Nicknames: offensive names are refused. "···" beside a name hides or reports that person. Three reports take someone off the board until we've looked at it.
>
> Encryption: only what iOS provides (CryptoKit and TLS).
>
> Local network: only used by an optional way to show steps on a Mac on the same Wi-Fi. It isn't needed for this review.

## App privacy answers

- **Do you collect data?** Yes. Only from people who join the leaderboard, but Apple counts that.
- **Health**, **Fitness** and **User ID** (the nickname). For each: used for **App Functionality**, **linked** to the person, **not** used for tracking.
- Nothing else. The steps sent to someone's own browser are encrypted, and we don't store them.

These match `ios/PocketSteps/PrivacyInfo.xcprivacy`. Change both together.

## Other questions

- **Encryption:** already answered in the app (`ITSAppUsesNonExemptEncryption` is off), because it only uses the encryption built into iOS. It's your declaration, so read Apple's explanation and check that you agree.
- **Age rating:** answer honestly. People can see each other's nicknames, but can't send messages.
- **European Union:** Apple asks whether you're a trader. Traders' contact details are shown in the store.

## Reports

Someone has to look at them. In Supabase, open Table Editor > `reports`. To take a person off every board, turn on `is_hidden` for them in `people`. Turn it off to bring them back.

## The icon

`python3 store/icon.py <folder>` draws the three versions as SVG. Turn them into 1024 × 1024 PNGs without transparency, in `ios/PocketSteps/Assets.xcassets/AppIcon.appiconset/`.
