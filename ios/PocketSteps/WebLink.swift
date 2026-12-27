import CryptoKit
import Foundation

/// Sends steps to the web page this iPhone is paired with, over the internet and encrypted.
///
/// Each message says how things are now, not what changed, so nothing has to be sent again:
/// the walk in progress, or how the last one ended. All mutable state is only touched on `queue`.
final class WebLink: @unchecked Sendable {
    /// Where the page is.
    static let site = "pocket-steps.vercel.app"
    static let privacy = URL(string: "https://\(site)/privacy/")!
    static let help = URL(string: "https://\(site)/support/")!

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
        /// Tells this iPhone from someone else's. Means nothing outside the app.
        let phone: String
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
        /// Nobody is looking at it: its tab is behind another one.
        var away: Bool?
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
    private var heardAt = -TimeInterval.infinity
    /// When a page someone is looking at last answered.
    private var watchedAt = -TimeInterval.infinity
    private var sentAt = -TimeInterval.infinity
    private var sentSteps: Int?
    private var sentType: StepMessage.Kind?
    private var year: StepMessage?
    private var pageYear: String?
    private var yearSentAt = -TimeInterval.infinity
    private var goodbye: Goodbye?
    /// How the last walk ended, or would end if the app closed now.
    private var lastWalk: StepMessage?

    /// A page that said nothing for this long is closed. Pages are told, and answer three times as often.
    private let quietLimit: TimeInterval = 60
    /// A page opened long after a walk doesn't need it any more.
    private let walkKept: TimeInterval = 12 * 60 * 60

    init(onStatus: @escaping @Sendable (Status) -> Void, onPaired: @escaping @Sendable (PairedPage) -> Void) {
        self.onStatus = onStatus
        self.onPaired = onPaired
        lastWalk = EndingStore.last.load().first
        line = Realtime(queue: queue) { [weak self] in self?.showStatus() }
    }

    func start(_ page: PairedPage?) {
        queue.async { [self] in
            if let page { follow(page) }
            if let goodbye = Goodbye.load() { sayGoodbye(goodbye) }
            if page != nil || goodbye != nil { run() }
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
                guard let self, let box = meeting.seal(Hello(key: key, phone: Self.phoneID, seq: next())) else { return }
                line.send(box, on: meeting.channel)
            }
            pairing = (meeting.channel, hello)
            line.listen(meeting.channel, hear: { [weak self] box in
                guard let self, let answer = meeting.open(box, as: FromPage.self), answer.type == "welcome", answer.to == key,
                      let theirs = answer.key.flatMap({ Data(base64URL: $0) }),
                      let page = PairedPage(code: code, mine: mine, theirs: theirs) else { return }
                let old = self.page
                follow(page)
                stopPairing()
                // The page before this one shows a new code.
                if let old { sayGoodbye(Goodbye(page: old, since: Date())) }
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
            stopPairing()
            guard let page else { return }
            self.page = nil
            sayGoodbye(Goodbye(page: page, since: Date()))
            showStatus()
        }
    }

    /// Says it now, and again whenever the page opens, until it answers.
    private func sayGoodbye(_ goodbye: Goodbye) {
        let page = goodbye.page
        if let old = self.goodbye, old.page != page, old.page != self.page { line.leave(old.page.channel) }
        self.goodbye = goodbye
        goodbye.save()
        let tell = { [weak self] in
            guard let self, let box = page.seal(numbered(StepMessage(type: .forget))) else { return }
            line.send(box, on: page.channel)
        }
        tell()
        line.listen(page.channel, hear: { [weak self] box in
            guard let self, let message = page.open(box, as: FromPage.self) else { return }
            if message.type == "here" { return tell() }
            guard message.type == "bye" || message.type == "forget", self.goodbye?.page == page else { return }
            self.goodbye = nil
            Goodbye.clear()
            line.leave(page.channel)
        }, onJoin: tell)
    }

    private static var phoneID: String {
        if let saved = UserDefaults.standard.string(forKey: "phoneID") { return saved }
        let new = UUID().uuidString
        UserDefaults.standard.set(new, forKey: "phoneID")
        return new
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
            let isHeard = (uptime() - heardAt) < quietLimit
            // New steps go at once while someone is looking. The server only passes on so many
            // messages a month, so a tab in the background gets them less often.
            let isWatched = (uptime() - watchedAt) < quietLimit
            let isNew = isHeard && (message.type != sentType || (isWatched && message.steps != sentSteps))
            // A page says so when it opens, so there's no hurry until then.
            let pause: TimeInterval = isHeard ? 8 : 60
            guard isNew || (uptime() - sentAt) >= pause else { return }
            sentAt = uptime()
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
        self.page = page
        heardAt = -.infinity
        watchedAt = -.infinity
        heardSeq = 0
        sentAt = -.infinity
        pageYear = nil
        yearSentAt = -.infinity
        line.listen(page.channel, hear: { [weak self] box in self?.hear(box, from: page) }, onJoin: { [weak self] in self?.sentAt = -.infinity })
        showStatus()
    }

    private func hear(_ box: String, from page: PairedPage) {
        guard page == self.page, let message = page.open(box, as: FromPage.self) else { return }
        guard message.seq > heardSeq else {
            // If the computer's clock went back, the next message tells it where the numbers were.
            if uptime() - sentAt > 5 { sentAt = -.infinity }
            return
        }
        heardSeq = message.seq
        if message.type == "forget" {
            // It was paired with another iPhone.
            self.page = nil
            PairedPage.forget()
            line.leave(page.channel)
            return showStatus()
        }
        guard message.type == "here" else { return }
        let wasHeard = (uptime() - heardAt) < quietLimit
        heardAt = uptime()
        // Numbers must keep rising, even if this iPhone's clock went back.
        if let last = message.last, last < 1 << 52 { seq = max(seq, last) }
        let wasWatched = (uptime() - watchedAt) < quietLimit
        if message.away != true { watchedAt = uptime() }
        // Someone just opened it, or came back to it.
        if !wasHeard || (!wasWatched && message.away != true) { sentAt = -.infinity }
        pageYear = message.history ?? ""
        showStatus()
        sendYear()
    }

    /// Only when the page has another one, and not over and over.
    private func sendYear() {
        guard let year, let pageYear, pageYear != year.id, (uptime() - heardAt) < quietLimit,
              (uptime() - yearSentAt) > 10 else { return }
        yearSentAt = uptime()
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

    private func numbered(_ message: StepMessage) -> StepMessage {
        var message = message
        message.seq = next()
        return message
    }

    private func say(_ message: StepMessage) {
        var message = numbered(message)
        message.last = heardSeq
        message.quiet = Int(quietLimit)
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
            // Finds out within seconds if the connection died, although the page answers less often.
            if (10...70).contains(uptime() - heardAt) { line.check() }
            pairing?.hello()
            showStatus()
        }
        self.timer = timer
        timer.resume()
    }

    private func showStatus() {
        let now: Status = if let page {
            if !line.isReady(page.channel) { .offline } else if (uptime() - heardAt) < quietLimit { .connected } else { .waiting }
        } else { .unpaired }
        guard now != status else { return }
        status = now
        onStatus(now)
    }
}
