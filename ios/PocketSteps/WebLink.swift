import CryptoKit
import Foundation

/// Sends steps to the web page this iPhone is paired with, over the internet and encrypted.
///
/// Each message says how things are now, not what changed, so nothing has to be sent again:
/// the walk in progress, or how the last one ended. All mutable state is only touched on `queue`.
final class WebLink: @unchecked Sendable {
    /// Where the page is.
    static let site = "pocket-steps.vercel.app"

    enum Status: Equatable, Sendable {
        case unpaired
        /// No internet, or still connecting.
        case offline
        /// Online, but the page isn't open.
        case waiting
        case connected
    }

    private struct Hello: Encodable {
        let type = "hello"
        let key: String
        let seq: Int
    }
    private struct FromPage: Decodable {
        let type: String
        let seq: Int
        /// The public half of the page's key, and whose hello it answers.
        var key: String?
        var to: String?
        /// The newest past year it has, and the highest number it has seen.
        var history: String?
        var last: Int?
    }

    private let queue = DispatchQueue(label: "WebLink")
    private let onStatus: @Sendable (Status) -> Void
    private let onPaired: @Sendable (PairedPage) -> Void
    private var line: Realtime!
    private var timer: DispatchSourceTimer?

    private var page: PairedPage?
    private var pairing: (channel: String, hello: () -> Void)?
    private var status = Status.unpaired
    private var seq = 0
    private var heardSeq = 0
    private var heardAt = Date.distantPast
    private var sentAt = Date.distantPast
    private var sentSteps: Int?
    private var sentType: StepMessage.Kind?
    private var year: StepMessage?
    private var pageYear: String?
    private var yearSentAt = Date.distantPast
    /// How the last walk ended, or would end if the app closed now.
    private var lastWalk: StepMessage?

    /// The page answers at least this often while it hears from this iPhone.
    private let quietLimit: TimeInterval = 15
    /// A page opened long after a walk doesn't need it any more.
    private let walkKept: TimeInterval = 12 * 60 * 60

    init(onStatus: @escaping @Sendable (Status) -> Void, onPaired: @escaping @Sendable (PairedPage) -> Void) {
        self.onStatus = onStatus
        self.onPaired = onPaired
        lastWalk = EndingStore.last.load().first
        line = Realtime(queue: queue) { [weak self] in self?.showStatus() }
    }

    func start(_ page: PairedPage) {
        queue.async { [self] in
            follow(page)
            run()
        }
    }

    /// Meets the page that shows this code. `onPaired` is called once it has answered.
    func pair(code: Data) {
        queue.async { [self] in
            stopPairing()
            let mine = P256.KeyAgreement.PrivateKey()
            let key = mine.publicKey.x963Representation.base64URL
            let meeting = PairedPage(secret: SymmetricKey(data: code))
            let hello = { [weak self] in
                guard let self, let box = meeting.seal(Hello(key: key, seq: next())) else { return }
                line.send(box, on: meeting.channel)
            }
            pairing = (meeting.channel, hello)
            line.listen(meeting.channel, hear: { [weak self] box in
                guard let self, let answer = meeting.open(box, as: FromPage.self), answer.type == "welcome", answer.to == key,
                      let theirs = answer.key.flatMap({ Data(base64URL: $0) }),
                      let page = PairedPage(code: code, mine: mine, theirs: theirs) else { return }
                stopPairing()
                // The page before this one shows a new code.
                if self.page != nil { say(StepMessage(type: .forget)) }
                follow(page)
                onPaired(page)
            }, onJoin: hello)
            run()
        }
    }

    func cancelPairing() {
        queue.async { [self] in stopPairing() }
    }

    /// Tells the page too, if it's open, so it shows a new code.
    func forget() {
        queue.async { [self] in
            say(StepMessage(type: .forget))
            guard let page else { return }
            self.page = nil
            showStatus()
            // Time for the goodbye to leave.
            queue.asyncAfter(deadline: .now() + 1) { [self] in
                if self.page?.channel != page.channel { line.leave(page.channel) }
            }
        }
    }

    /// The app was opened.
    func hurry() {
        queue.async { [self] in line.hurry() }
    }

    /// Called on every new count, and every couple of seconds.
    func send(_ message: StepMessage) {
        queue.async { [self] in
            if message.type == .history {
                year = named(message)
                return sendYear()
            }
            remember(message)
            var message = message
            if message.type == .ping, let lastWalk, Date().milliseconds - (lastWalk.endedAt ?? 0) < walkKept * 1000 { message = lastWalk }
            guard let page, line.isReady(page.channel) else { return }
            let isHeard = Date().timeIntervalSince(heardAt) < quietLimit
            let isNew = isHeard && (message.steps != sentSteps || message.type != sentType)
            let pause = !isHeard ? 10 : message.type == .update ? 2.9 : 5
            guard isNew || Date().timeIntervalSince(sentAt) >= pause else { return }
            sentAt = Date()
            sentSteps = message.steps
            sentType = message.type
            say(message)
        }
    }

    private func remember(_ message: StepMessage) {
        guard message.type == .update || message.type == .end, message.session != nil else { return }
        // Standing still changes nothing worth saving.
        if message.type == .update, message.session == lastWalk?.session, message.steps == lastWalk?.steps { return }
        var ending = message
        ending.type = .end
        ending.endedAt = message.endedAt ?? message.sampleAt ?? Date().milliseconds
        lastWalk = ending
        EndingStore.last.save([ending])
    }

    private func follow(_ page: PairedPage) {
        if let old = self.page, old.channel != page.channel { line.leave(old.channel) }
        self.page = page
        heardAt = .distantPast
        heardSeq = 0
        sentAt = .distantPast
        pageYear = nil
        yearSentAt = .distantPast
        line.listen(page.channel, hear: { [weak self] box in self?.hear(box, from: page) }, onJoin: { [weak self] in self?.sentAt = .distantPast })
        showStatus()
    }

    private func hear(_ box: String, from page: PairedPage) {
        guard page == self.page, let message = page.open(box, as: FromPage.self), message.seq > heardSeq else { return }
        heardSeq = message.seq
        if message.type == "forget" {
            // It was paired with another iPhone.
            self.page = nil
            PairedPage.forget()
            line.leave(page.channel)
            return showStatus()
        }
        guard message.type == "here" else { return }
        let wasHeard = Date().timeIntervalSince(heardAt) < quietLimit
        heardAt = Date()
        // Numbers must keep rising, even if this iPhone's clock went back.
        seq = max(seq, message.last ?? 0)
        if !wasHeard { sentAt = .distantPast }
        pageYear = message.history ?? ""
        showStatus()
        sendYear()
    }

    /// Only when the page has another one, and not over and over.
    private func sendYear() {
        guard let year, let pageYear, pageYear != year.id, Date().timeIntervalSince(heardAt) < quietLimit,
              Date().timeIntervalSince(yearSentAt) > 10 else { return }
        yearSentAt = Date()
        say(year)
    }

    private func named(_ year: StepMessage) -> StepMessage {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        var year = year
        year.id = (try? encoder.encode(year)).map { String(Data(SHA256.hash(data: $0)).base64URL.prefix(22)) }
        return year
    }

    private func next() -> Int {
        seq = max(seq + 1, Int(Date().milliseconds))
        return seq
    }

    private func say(_ message: StepMessage) {
        var message = message
        message.seq = next()
        guard let page, let box = page.seal(message) else { return }
        line.send(box, on: page.channel)
    }

    private func stopPairing() {
        guard let pairing else { return }
        self.pairing = nil
        line.leave(pairing.channel)
    }

    private func run() {
        guard timer == nil else { return }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: 1)
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            line.tick()
            if (8...20).contains(Date().timeIntervalSince(heardAt)) { line.check() }
            pairing?.hello()
            showStatus()
        }
        self.timer = timer
        timer.resume()
    }

    private func showStatus() {
        let now: Status = if let page {
            if !line.isReady(page.channel) { .offline } else if Date().timeIntervalSince(heardAt) < quietLimit { .connected } else { .waiting }
        } else { .unpaired }
        guard now != status else { return }
        status = now
        onStatus(now)
    }
}
