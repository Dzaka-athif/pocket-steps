import CoreMotion
import HealthKit
import Observation
import UIKit

/// Counts steps during a walk and passes them to the web page and the Mac.
///
/// Steps come from the motion sensor (CMPedometer), because Health data is
/// locked while the phone is locked. The workout session is there to keep the
/// app running in your pocket. Nothing is saved to Health.
@MainActor
@Observable
final class WalkTracker: NSObject {
    private(set) var isWalking = false
    private(set) var steps = 0
    private(set) var today: Int?
    private(set) var startedAt: Date?
    private(set) var endedAt: Date?
    /// Steps per second, or zero when no new steps have arrived for a while.
    private(set) var pace = 0.0
    private(set) var macStatus: MacLink.Status = .unpaired
    private(set) var pageStatus: WebLink.Status = .unpaired
    /// Something that stops steps from being counted or sent while locked.
    private(set) var walkProblem: String?
    private(set) var pairingProblem: String?
    /// The past year, once it has been read.
    private(set) var history: History?
    /// This phone hasn't been asked for Health yet.
    private(set) var canAskHealth = false

    /// An iPad has no step counter, so a walk there is made up, to show how the app works.
    let isPretend = !CMPedometer.isStepCountingAvailable()

    @ObservationIgnored private var pretending: Task<Void, Never>?
    @ObservationIgnored private let pedometer = CMPedometer()
    @ObservationIgnored private let health = HKHealthStore()
    @ObservationIgnored private var workout: HKWorkoutSession?
    @ObservationIgnored private var builder: HKLiveWorkoutBuilder?
    @ObservationIgnored private var link: MacLink!
    @ObservationIgnored private var web: WebLink!
    private var pairingPage: Task<Void, Never>?
    @ObservationIgnored private var heartbeat: Task<Void, Never>?
    private var pairing: Task<Void, Never>?
    @ObservationIgnored private var unconfirmedMac: PairedMac?
    @ObservationIgnored private var walkID = ""
    /// What to add to this walk's steps to get today's.
    @ObservationIgnored private var otherStepsToday: Int?
    /// The date `today` is for.
    @ObservationIgnored private var todayName: String?
    /// Steps only Health knew about when it was last read, and the date they're for.
    @ObservationIgnored private var extra = (day: "", steps: 0)
    @ObservationIgnored private var wantsHistory = false
    @ObservationIgnored private var readingHistory: Task<Void, Never>?
    @ObservationIgnored private var readsHistoryAgain = false
    @ObservationIgnored private var cadence: Double?
    @ObservationIgnored private var sampleAt: Date?
    @ObservationIgnored private var lastNewSteps = Date.distantPast

    override init() {
        super.init()
        link = MacLink(
            onStatus: { [weak self] status in
                Task { @MainActor in self?.macChanged(to: status) }
            },
            onPaired: { [weak self] mac in
                Task { @MainActor in self?.paired(with: mac) }
            },
            onWantsHistory: { [weak self] wantsHistory in
                Task { @MainActor in
                    self?.wantsHistory = wantsHistory
                    self?.readHistory()
                }
            }
        )
        web = WebLink(
            onStatus: { [weak self] status in
                Task { @MainActor in self?.pageStatus = status }
            },
            onPaired: { [weak self] page in
                Task { @MainActor in self?.paired(with: page) }
            }
        )
        NotificationCenter.default.addObserver(forName: .NSCalendarDayChanged, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.dayChanged() }
        }
    }

    /// Reconnects to the page and the Mac paired earlier, if there are any.
    func connect() {
        guard heartbeat == nil else { return }
        web.start(PairedPage.load())
        if let mac = PairedMacStore.paired.load() {
            link.start(mac)
        } else {
            _ = tryPendingMac()
        }
        // A regular message even when no steps arrive, so the Mac can tell
        // "standing still" apart from "the phone stopped responding".
        heartbeat = Task { [weak self] in
            while !Task.isCancelled {
                self?.sendUpdate()
                self?.updatePace()
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    /// The app came to the front.
    func opened() {
        web.hurry()
        readHistory()
        Task { await Site.shared.check() }
    }

    // MARK: Pairing

    /// Where the steps can be seen right now, for the top of the screen.
    var viewer: Viewer {
        if pairingPage != nil || pairing != nil { return .looking("Connecting…") }
        if pageStatus == .connected { return .connected("Showing on your computer") }
        if case .connected(let name) = macStatus { return .connected("Connected to \(name)") }
        switch pageStatus {
        case .offline: return .looking("Connecting…")
        case .waiting: return .looking("Not open on your computer")
        case .connected, .unpaired: break
        }
        switch macStatus {
        case .unpaired, .connected: return .none
        case .searching: return .looking("Looking for your Mac…")
        case .failed(let reason), .refused(let reason): return .problem(reason)
        }
    }

    func pair(_ pairing: Pairing) {
        switch pairing {
        case .mac(let code): pair(code)
        case .page(let code):
            pairingProblem = nil
            web.pair(code: code)
            pairingPage?.cancel()
            pairingPage = Task { [weak self] in
                // One second at a time, so time spent paused in the background doesn't count.
                for _ in 0..<20 {
                    try? await Task.sleep(for: .seconds(1))
                    guard !Task.isCancelled else { return }
                }
                guard let self else { return }
                web.cancelPairing()
                pairingPage = nil
                say("The page didn’t answer. Check that this iPhone is online and the page still shows a code, then scan it again.")
            }
        }
    }

    private func paired(with page: PairedPage) {
        pairingPage?.cancel()
        pairingPage = nil
        pairingProblem = page.save()
            ? nil
            : "Connected, but this iPhone couldn’t save the pairing. You’ll need to scan the code again next time."
        sendUpdate()
    }

    /// The problem is a switch in this app's settings.
    var isMotionOff: Bool { walkProblem != nil && CMPedometer.authorizationStatus() == .denied }

    func forgetPage() {
        pairingPage?.cancel()
        pairingPage = nil
        pairingProblem = nil
        PairedPage.forget()
        web.forget()
    }

    private func pair(_ code: PairingCode) {
        pairingProblem = nil
        unconfirmedMac = nil
        // The Mac may accept this just as iOS pauses the app, so remember it first.
        PairedMacStore.pending.save(code.mac)
        link.start(code.mac, code: code.code)
        pairing?.cancel()
        pairing = Task { [weak self] in
            // One second at a time, so time spent paused in the background doesn't count.
            for _ in 0..<20 {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled else { return }
            }
            guard let self else { return }
            var reason = "Couldn’t reach \(code.mac.name). Check that both are on the same Wi-Fi, then scan the code again."
            if case .failed(let cause) = self.macStatus { reason = cause }
            self.pairingFailed(reason)
        }
    }

    func forgetMac() {
        pairing?.cancel()
        pairing = nil
        pairingProblem = nil
        unconfirmedMac = nil
        PairedMacStore.paired.delete()
        PairedMacStore.pending.delete()
        link.forget()
    }

    private func paired(with mac: PairedMac) {
        // The Mac said yes just as this iPhone gave up on it.
        if pairing == nil, unconfirmedMac == nil { link.start(mac) }
        pairing?.cancel()
        pairing = nil
        unconfirmedMac = nil
        PairedMacStore.pending.delete()
        pairingProblem = PairedMacStore.paired.save(mac)
            ? nil
            : "Connected, but this iPhone couldn’t save the pairing. You’ll need to scan the code again next time."
    }

    private func macChanged(to status: MacLink.Status) {
        macStatus = status
        switch status {
        case .connected:
            if let mac = unconfirmedMac {
                paired(with: mac)
            } else if pairing == nil {
                // The saved pairing works, so an unfinished one doesn't matter.
                PairedMacStore.pending.delete()
            }
        case .refused(let reason):
            if pairing != nil {
                PairedMacStore.pending.delete()
                pairingFailed(reason)
            } else if unconfirmedMac != nil {
                unconfirmedMac = nil
                PairedMacStore.pending.delete()
                pairingFailed("Pairing didn’t finish. Scan the code on your Mac.")
            } else {
                _ = tryPendingMac()
            }
        default:
            break
        }
    }

    /// A Mac that may have accepted this iPhone without the answer arriving.
    private func tryPendingMac() -> Bool {
        guard unconfirmedMac == nil, let mac = PairedMacStore.pending.load() else { return false }
        unconfirmedMac = mac
        link.start(mac)
        return true
    }

    /// Goes back to the Mac that worked before, if there was one.
    private func pairingFailed(_ reason: String) {
        pairing?.cancel()
        pairing = nil
        say(reason)
        if let mac = PairedMacStore.paired.load() {
            link.start(mac)
        } else if !tryPendingMac() {
            link.stop()
        }
    }

    private func say(_ reason: String) {
        pairingProblem = reason
        // Long enough to read. The old one may well be connected again by then.
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(30))
            if self?.pairingProblem == reason { self?.pairingProblem = nil }
        }
    }

    // MARK: Walks

    func startWalk() async {
        guard !isWalking else { return }
        walkProblem = nil
        let start = Date()
        walkID = UUID().uuidString
        startedAt = start
        endedAt = nil
        steps = 0
        today = nil
        todayName = nil
        otherStepsToday = nil
        cadence = nil
        sampleAt = nil
        lastNewSteps = .distantPast
        isWalking = true

        if isPretend { return pretend() }
        await startWorkout(at: start)
        guard isWalking, startedAt == start else { return }
        countSteps(from: start)
        sendUpdate()
    }

    func endWalk() {
        guard isWalking else { return }
        pretending?.cancel()
        pedometer.stopUpdates()
        endedAt = Date()
        link.send(message(.end))
        web.send(message(.end))
        isWalking = false
        walkProblem = nil
        updatePace()
        stopWorkout()
        if steps > 0, !isPretend, let startedAt, let endedAt {
            WalkStore.add(.init(kind: "Walk", start: startedAt.milliseconds.rounded(), seconds: endedAt.timeIntervalSince(startedAt).rounded(), steps: steps))
        }
        readHistory()
    }

    /// Steps in the small batches a real walk has. They never count towards a day.
    private func pretend() {
        pretending = Task { [weak self] in
            while !Task.isCancelled {
                self?.sendUpdate()
                try? await Task.sleep(for: .seconds(2.6))
                guard let self, !Task.isCancelled else { return }
                steps += .random(in: 4...6)
                cadence = 1.8
                sampleAt = Date()
                lastNewSteps = Date()
                updatePace()
            }
        }
    }

    // MARK: Steps

    private func countSteps(from start: Date) {
        let walk = walkID
        countToday()
        pedometer.startUpdates(from: start) { @Sendable [weak self] data, error in
            let count = data?.numberOfSteps.intValue
            let cadence = data?.currentCadence?.doubleValue
            let sampleAt = data?.endDate
            let failed = error != nil
            Task { @MainActor in
                guard let self, self.isWalking, self.walkID == walk else { return }
                if failed {
                    self.walkProblem = CMPedometer.authorizationStatus() == .denied
                        ? "StepHum can’t read your steps. Turn on Motion & Fitness for it in Settings, then start again."
                        : "Your iPhone stopped counting steps. End this walk and start a new one."
                } else if let count {
                    if count > self.steps { self.lastNewSteps = Date() }
                    self.steps = max(self.steps, count)
                    self.cadence = cadence
                    self.sampleAt = sampleAt
                    if let others = self.otherStepsToday { self.today = others + self.steps }
                    self.updatePace()
                    self.sendUpdate()
                }
            }
        }
    }

    private func countToday() {
        guard !isPretend else { return }
        let walk = walkID, now = Date(), before = steps, day = History.name(of: now)
        pedometer.queryPedometerData(from: Calendar.current.startOfDay(for: now), to: now) { @Sendable [weak self] data, _ in
            guard let count = data?.numberOfSteps.intValue else { return }
            Task { @MainActor in
                guard let self, self.walkID == walk else { return }
                var others = count - before + (self.extra.day == day ? self.extra.steps : 0)
                // Health can run behind, but today never goes down.
                if self.todayName == day { others = max(others, (self.today ?? 0) - self.steps) }
                self.otherStepsToday = others
                self.todayName = day
                self.today = max(0, others + self.steps)
            }
        }
    }

    /// Walking past midnight starts today's count again.
    private func dayChanged() {
        today = nil
        todayName = nil
        otherStepsToday = nil
        if isWalking { countToday() }
        readHistory()
    }

    // MARK: History

    /// Reads the past year, and sends it to the Mac if that can show it. Called when the Mac
    /// connects, when the app is opened, when a walk ends and when a day does.
    func readHistory() {
        // Closing the Health request makes the app active, which starts reading just before
        // the answer counts. So read once more, or the older days would be missed.
        guard readingHistory == nil else {
            readsHistoryAgain = true
            return
        }
        readingHistory = Task {
            let status = try? await health.statusForAuthorizationRequest(toShare: [], read: History.wanted)
            canAskHealth = status == .shouldRequest
            let history = await History.read(from: health, and: pedometer, before: self.history)
            readingHistory = nil
            defer {
                if readsHistoryAgain {
                    readsHistoryAgain = false
                    readHistory()
                }
            }
            self.history = history
            if let more = history.extraToday { extra = (History.name(of: Date()), more) }
            if isWalking { countToday() }
            guard !history.days.isEmpty else { return }
            var year = StepMessage(type: .history, days: history.days, hours: history.hours, workouts: history.workouts)
            if wantsHistory { link.send(year) }
            year.walks = history.walks
            web.send(year)
        }
    }

    /// Asks for steps and workouts in Health. iOS never says whether the answer was no, so
    /// the request goes away either way.
    func allowHealth() async {
        try? await health.requestAuthorization(toShare: [], read: History.wanted)
        readHistory()
    }

    private func updatePace() {
        // Steps arrive about every 2.6 seconds while walking.
        let isMoving = isWalking && Date().timeIntervalSince(lastNewSteps) < 6
        let current = isMoving ? (cadence ?? 0) : 0
        if pace != current { pace = current }
    }

    private func sendUpdate() {
        let message = isWalking ? message(.update) : StepMessage(type: .ping)
        link.send(message)
        web.send(message)
    }

    private func message(_ type: StepMessage.Kind) -> StepMessage {
        StepMessage(
            type: type,
            session: walkID,
            steps: steps,
            today: today,
            day: today == nil ? nil : todayName,
            cadence: cadence,
            startedAt: startedAt?.milliseconds,
            sampleAt: sampleAt?.milliseconds,
            endedAt: endedAt?.milliseconds,
            background: UIApplication.shared.applicationState == .background,
            pretend: isPretend ? true : nil
        )
    }

    // MARK: Staying awake in a pocket

    private func startWorkout(at start: Date) async {
        let foregroundOnly = "Steps will only update while this app is open. "
        guard HKHealthStore.isHealthDataAvailable() else {
            walkProblem = foregroundOnly + "Workouts aren’t available on this device."
            return
        }
        do {
            try await health.requestAuthorization(toShare: [HKObjectType.workoutType()], read: [])
            guard isWalking, startedAt == start else { return }
            guard health.authorizationStatus(for: HKObjectType.workoutType()) == .sharingAuthorized else {
                walkProblem = foregroundOnly + "To fix this, open Health, tap your picture, then Apps, and let StepHum save workouts."
                return
            }
            let configuration = HKWorkoutConfiguration()
            configuration.activityType = .walking
            configuration.locationType = .indoor
            let workout = try HKWorkoutSession(healthStore: health, configuration: configuration)
            let builder = workout.associatedWorkoutBuilder()
            workout.delegate = self
            self.workout = workout
            self.builder = builder
            workout.startActivity(with: start)
            try await builder.beginCollection(at: start)
        } catch {
            // Ending the walk stops the workout too, which can land here.
            guard isWalking, startedAt == start else { return }
            stopWorkout()
            walkProblem = foregroundOnly + error.localizedDescription
        }
    }

    private func stopWorkout() {
        let endingWorkout = workout
        let endingBuilder = builder
        workout = nil
        builder = nil
        endingWorkout?.end()
        endingBuilder?.discardWorkout()
    }

    private func workoutStopped(_ stopped: ObjectIdentifier, reason: String) {
        // Ignore sessions this app ended itself.
        guard let workout, ObjectIdentifier(workout) == stopped else { return }
        self.workout = nil
        builder?.discardWorkout()
        builder = nil
        walkProblem = "Steps will only update while this app is open. \(reason)"
    }
}

extension WalkTracker: HKWorkoutSessionDelegate {
    nonisolated func workoutSession(
        _ workoutSession: HKWorkoutSession,
        didChangeTo toState: HKWorkoutSessionState,
        from fromState: HKWorkoutSessionState,
        date: Date
    ) {
        guard toState == .ended else { return }
        let id = ObjectIdentifier(workoutSession)
        Task { @MainActor in
            self.workoutStopped(id, reason: "Another workout may have started. End this walk and start a new one.")
        }
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: any Error) {
        let id = ObjectIdentifier(workoutSession)
        let reason = error.localizedDescription
        Task { @MainActor in
            self.workoutStopped(id, reason: reason)
        }
    }
}
