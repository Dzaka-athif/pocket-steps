import CryptoKit
import Foundation
import Network
import Security

/// Finds the paired Mac on the local network and keeps an encrypted connection
/// to it open. All mutable state is only touched on `queue`.
final class MacLink: @unchecked Sendable {
    enum Status: Equatable, Sendable {
        case unpaired
        case searching
        case connected(String)
        case failed(String)
        /// The Mac answered, but won't accept this iPhone.
        case refused(String)
    }

    private struct SignIn: Encodable {
        let type: String
        let secret: String
        var code: String?
        var name: String?
    }

    private struct Answer: Decodable {
        var ok: Bool?
        var refused: String?
        /// The number of the message the Mac has received.
        var ack: Int?
        /// Whether this Mac can show the past year. Older versions never say so.
        var history: Bool?
    }

    private let queue = DispatchQueue(label: "MacLink")
    private let onStatus: @Sendable (Status) -> Void
    private let onPaired: @Sendable (PairedMac) -> Void
    private let onWantsHistory: @Sendable (Bool) -> Void

    private var mac: PairedMac?
    private var code: String?
    private var browser: NWBrowser?
    private var found: [NWEndpoint] = []
    private var attempt = 0
    private var connection: NWConnection?
    private var isSignedIn = false
    private var wantsHistory = false {
        didSet { if wantsHistory != oldValue { onWantsHistory(wantsHistory) } }
    }
    private var received = Data()
    private var lastHeard = Date.distantPast
    private var seq = 0
    private var retry: DispatchWorkItem?
    private var isSearchBlocked = false
    /// Finished walks the Mac hasn't confirmed. Without these it would keep the
    /// count it had when the connection dropped.
    private var endings: [StepMessage] {
        didSet { EndingStore.unsent.save(endings) }
    }
    private var savedSteps: Int?

    /// The Mac answers every message, so this much silence means the connection is dead.
    private let silenceLimit: TimeInterval = 8

    /// `onPaired` is called once the Mac has accepted a pairing code, and `onWantsHistory`
    /// when a Mac that can show the past year connects or disconnects.
    init(
        onStatus: @escaping @Sendable (Status) -> Void,
        onPaired: @escaping @Sendable (PairedMac) -> Void,
        onWantsHistory: @escaping @Sendable (Bool) -> Void
    ) {
        self.onStatus = onStatus
        self.onPaired = onPaired
        self.onWantsHistory = onWantsHistory
        // A walk still in progress means iOS closed the app before End was tapped.
        endings = EndingStore.unsent.load() + EndingStore.current.load()
        // Numbers must keep rising, or the Mac takes a saved ending for a repeat.
        seq = endings.map(\.seq).max() ?? 0
        EndingStore.unsent.save(endings)
        EndingStore.current.save([])
    }

    /// `code` is only needed the first time.
    func start(_ mac: PairedMac, code: String? = nil) {
        queue.async { [self] in
            tearDown()
            self.mac = mac
            self.code = code
            onStatus(.searching)
            browse()
            connect()
        }
    }

    func stop() {
        queue.async { [self] in
            tearDown()
            onStatus(.unpaired)
        }
    }

    /// Tells the Mac too, if it can be reached, so it shows a new code.
    func forget() {
        queue.async { [self] in
            endings = []
            guard isSignedIn, let connection, var line = try? JSONEncoder().encode(StepMessage(type: .forget)) else { return stop() }
            line.append(0x0A)
            connection.send(content: line, completion: .contentProcessed { [self] _ in stop() })
        }
    }

    func send(_ message: StepMessage) {
        queue.async { [self] in
            // Numbered even when it can't be sent, so the Mac can spot late arrivals.
            seq += 1
            var message = message
            message.seq = seq
            remember(message)
            guard let connection else { return }
            if Date().timeIntervalSince(lastHeard) > silenceLimit {
                reconnect(after: 0)
                return
            }
            guard isSignedIn else { return }
            write(message, to: connection)
        }
    }

    private func remember(_ message: StepMessage) {
        switch message.type {
        case .update where message.steps != savedSteps:
            savedSteps = message.steps
            var ending = message
            ending.type = .end
            ending.endedAt = message.sampleAt ?? Date().milliseconds
            EndingStore.current.save([ending])
        case .end:
            savedSteps = nil
            endings.append(message)
            EndingStore.current.save([])
        default:
            break
        }
    }

    private func write(_ message: some Encodable, to connection: NWConnection) {
        guard var line = try? JSONEncoder().encode(message) else { return }
        line.append(0x0A)
        connection.send(content: line, completion: .contentProcessed { _ in })
    }

    private func browse() {
        let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_pocketsteps._tcp", domain: "local."), using: .tcp)
        browser.browseResultsChangedHandler = { [weak self] results, _ in
            guard let self, let mac else { return }
            found = results.filter { result in
                guard case .bonjour(let record) = result.metadata else { return false }
                return record["id"] == mac.shortID
            }.map(\.endpoint)
            // Stop waiting for an old address once the Mac has been found.
            guard !found.isEmpty, !isSignedIn else { return }
            if let current = connection?.endpoint, found.contains(current) { return }
            attempt = 0
            reconnect(after: 0)
        }
        browser.stateUpdateHandler = { [weak self, weak browser] state in
            guard let self, let browser, browser === self.browser else { return }
            switch state {
            case .waiting:
                // Usually means Local Network access is switched off.
                isSearchBlocked = true
                showSearching()
            case .ready:
                isSearchBlocked = false
            case .failed:
                browser.cancel()
                queue.asyncAfter(deadline: .now() + 2) { [weak self, weak browser] in
                    guard let self, mac != nil, browser === self.browser else { return }
                    browse()
                }
            default:
                break
            }
        }
        self.browser = browser
        browser.start(queue: queue)
    }

    private func connect() {
        guard let mac else { return }
        // Anyone can advertise the same id, so take turns until one proves it's the Mac.
        let candidates = found + [endpoint(from: mac.address)].compactMap { $0 }
        guard !candidates.isEmpty else { return }
        let endpoint = candidates[attempt % candidates.count]
        attempt += 1
        let connection = NWConnection(to: endpoint, using: parameters(for: mac))
        self.connection = connection
        lastHeard = Date()
        connection.stateUpdateHandler = { [weak self, weak connection] state in
            guard let self, let connection, connection === self.connection else { return }
            switch state {
            case .ready:
                lastHeard = Date()
                signIn(to: mac, on: connection)
                listen(on: connection)
            case .waiting, .failed:
                reconnect(after: 2)
            default:
                break
            }
        }
        connection.start(queue: queue)
    }

    /// TLS 1.3, and only to the Mac whose certificate was in the QR code.
    private func parameters(for mac: PairedMac) -> NWParameters {
        let tls = NWProtocolTLS.Options()
        sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv13)
        sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, trust, finish in
            let chain = SecTrustCopyCertificateChain(sec_trust_copy_ref(trust).takeRetainedValue()) as? [SecCertificate]
            guard let certificate = chain?.first else { return finish(false) }
            finish(Data(SHA256.hash(data: SecCertificateCopyData(certificate) as Data)) == mac.fingerprint)
        }, queue)

        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        tcp.connectionTimeout = 5
        return NWParameters(tls: tls, tcp: tcp)
    }

    private func signIn(to mac: PairedMac, on connection: NWConnection) {
        write(
            code.map { SignIn(type: "pair", secret: mac.secret, code: $0, name: "iPhone") }
                ?? SignIn(type: "auth", secret: mac.secret),
            to: connection
        )
    }

    private func endpoint(from address: String) -> NWEndpoint? {
        let parts = address.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2, let port = NWEndpoint.Port(parts[1]) else { return nil }
        return .hostPort(host: NWEndpoint.Host(parts[0]), port: port)
    }

    private func listen(on connection: NWConnection) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self, weak connection] data, _, done, error in
            guard let self, let connection, connection === self.connection else { return }
            if let data {
                lastHeard = Date()
                received.append(data)
                while connection === self.connection, let end = received.firstIndex(of: 0x0A) {
                    let line = Data(received[..<end])
                    received = Data(received[received.index(after: end)...])
                    read(line, on: connection)
                }
                guard connection === self.connection else { return }
            }
            if done || error != nil {
                reconnect(after: 1)
            } else {
                listen(on: connection)
            }
        }
    }

    private func read(_ line: Data, on connection: NWConnection) {
        guard let mac else { return }
        let answer = try? JSONDecoder().decode(Answer.self, from: line)
        if isSignedIn {
            guard let answer, let ack = answer.ack else { return }
            if let index = endings.firstIndex(where: { $0.seq == ack }) { endings.remove(at: index) }
            wantsHistory = answer.history == true
            return
        }
        // The Mac's first line says whether it accepts this iPhone.
        if answer?.ok == true {
            isSignedIn = true
            attempt = 0
            if code != nil {
                code = nil
                onPaired(mac)
            }
            onStatus(.connected(mac.name))
            // Before anything else: any other message would close the walk at its old count.
            guard !endings.isEmpty else { return }
            endings = endings.map { ending in
                seq += 1
                var ending = ending
                ending.seq = seq
                return ending
            }
            for ending in endings { write(ending, to: connection) }
        } else {
            tearDown()
            onStatus(.refused(
                answer?.refused == "code"
                    ? "That code has run out. Scan the one showing on your Mac now."
                    : "\(mac.name) no longer knows this iPhone. Pair them again."
            ))
        }
    }

    private func reconnect(after delay: TimeInterval) {
        dropConnection()
        guard mac != nil else { return }
        showSearching()
        retry?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, connection == nil else { return }
            connect()
        }
        retry = work
        queue.asyncAfter(deadline: .now() + delay, execute: work)
    }

    private func showSearching() {
        guard !isSignedIn else { return }
        onStatus(isSearchBlocked
            ? .failed("Can't search your Wi-Fi. Allow Local Network for Pocket Steps in Settings.")
            : .searching)
    }

    private func dropConnection() {
        isSignedIn = false
        wantsHistory = false
        received = Data()
        connection?.stateUpdateHandler = nil
        connection?.cancel()
        connection = nil
    }

    private func tearDown() {
        mac = nil
        code = nil
        retry?.cancel()
        browser?.cancel()
        browser = nil
        found = []
        attempt = 0
        isSearchBlocked = false
        dropConnection()
    }
}
