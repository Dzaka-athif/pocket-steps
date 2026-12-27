import Foundation

/// Seconds that only go forward, also while the phone sleeps or its clock is changed.
func uptime() -> TimeInterval {
    Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000_000
}

/// One connection to Supabase Realtime, which passes messages on and keeps none of them.
/// It reconnects by itself. Everything here runs on `queue`.
final class Realtime: @unchecked Sendable {
    static let host = "rjulexfwfkkwatztrnfy.supabase.co"
    /// Meant to be public. It only allows connecting.
    static let key = "sb_publishable_YLAszevnYDjYZKB_0Bs9kQ_Jnt1ReFB"

    private struct Channel {
        let hear: (String) -> Void
        let onJoin: () -> Void
        var isJoined = false
        var joinedBy: String?
        var askedAt = uptime()
    }

    private let queue: DispatchQueue
    private let onChange: () -> Void
    private let session = URLSession(configuration: .ephemeral)
    private var channels: [String: Channel] = [:]
    private var socket: URLSessionWebSocketTask?
    private var isOpen = false
    private var ref = 0
    private var tries = 0
    private var retryAt = -TimeInterval.infinity
    private var beatAt = -TimeInterval.infinity
    /// Waiting for an answer to a beat or the connection itself.
    private var waitingSince: TimeInterval?
    /// Nobody needs the connection.
    private var emptySince: TimeInterval?

    /// Supabase hangs up after about a minute without one.
    private let beatEvery: TimeInterval = 25
    private let answerLimit: TimeInterval = 6

    init(queue: DispatchQueue, onChange: @escaping () -> Void) {
        self.queue = queue
        self.onChange = onChange
    }

    func isReady(_ name: String) -> Bool { channels[name]?.isJoined == true }

    /// `hear` gets each sealed message, and `onJoin` runs every time the channel is ready.
    func listen(_ name: String, hear: @escaping (String) -> Void, onJoin: @escaping () -> Void = {}) {
        channels[name] = Channel(hear: hear, onJoin: onJoin)
        join(name)
        tick()
    }

    func leave(_ name: String) {
        guard let channel = channels.removeValue(forKey: name), isOpen else { return }
        push("realtime:\(name)", "phx_leave", [:], joinedBy: channel.joinedBy)
    }

    func send(_ box: String, on name: String) {
        guard isOpen, isReady(name) else { return }
        push("realtime:\(name)", "broadcast", ["type": "broadcast", "event": "m", "payload": ["b": box]])
    }

    /// Call this about once a second.
    func tick() {
        let now = uptime()
        guard socket != nil else {
            if !channels.isEmpty, now >= retryAt { connect() }
            return
        }
        // A moment later, so a last message gets out.
        emptySince = channels.isEmpty ? emptySince ?? now : nil
        if let emptySince, now - emptySince > 2 { return drop() }
        if let waitingSince, now - waitingSince > answerLimit { return drop() }
        if isOpen, channels.values.contains(where: { !$0.isJoined && now - $0.askedAt > answerLimit }) { return drop() }
        if isOpen, now - beatAt > beatEvery {
            beatAt = now
            waitingSince = waitingSince ?? now
            push("phoenix", "heartbeat", [:])
        }
    }

    /// Try again now, for example when the app is opened.
    func hurry() {
        guard socket == nil else {
            // It may have died while iOS had the app paused. A beat finds out.
            beatAt = -.infinity
            return tick()
        }
        retryAt = -.infinity
        tick()
    }

    /// The other side went quiet. It may have closed, or this connection may have died
    /// without saying so, for example when changing from Wi-Fi to mobile data.
    func check() {
        guard isOpen, waitingSince == nil, uptime() - beatAt > 5 else { return }
        beatAt = -.infinity
        tick()
    }

    private func connect() {
        guard let url = URL(string: "wss://\(Self.host)/realtime/v1/websocket?apikey=\(Self.key)&vsn=1.0.0") else { return }
        let socket = session.webSocketTask(with: url)
        socket.maximumMessageSize = 1024 * 1024
        self.socket = socket
        waitingSince = uptime()
        socket.resume()
        listen(to: socket)
        // Answered as soon as the connection is open.
        socket.sendPing { [weak self, weak socket] error in
            self?.queue.async {
                guard let self, let socket, socket === self.socket else { return }
                if error != nil { return self.drop() }
                self.isOpen = true
                self.waitingSince = nil
                self.beatAt = uptime()
                for name in self.channels.keys { self.join(name) }
            }
        }
    }

    private func listen(to socket: URLSessionWebSocketTask) {
        socket.receive { [weak self, weak socket] result in
            self?.queue.async {
                guard let self, let socket, socket === self.socket else { return }
                guard case .success(let message) = result else { return self.drop() }
                if case .string(let text) = message { self.read(text) }
                if socket === self.socket { self.listen(to: socket) }
            }
        }
    }

    private func read(_ text: String) {
        guard let message = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let topic = message["topic"] as? String, let event = message["event"] as? String else { return }
        if topic == "phoenix" {
            waitingSince = nil
            return
        }
        let name = String(topic.dropFirst("realtime:".count))
        guard let channel = channels[name] else { return }
        let payload = message["payload"] as? [String: Any]
        let ref = message["ref"] as? String
        switch event {
        case "broadcast":
            if payload?["event"] as? String == "m", let box = (payload?["payload"] as? [String: Any])?["b"] as? String { channel.hear(box) }
        case "phx_reply" where ref == channel.joinedBy:
            guard payload?["status"] as? String == "ok" else { return drop() }
            channels[name]?.isJoined = true
            tries = 0
            onChange()
            channel.onJoin()
        case "phx_error", "phx_close":
            if ref == nil || ref == channel.joinedBy { drop() }
        default:
            break
        }
    }

    private func join(_ name: String) {
        guard isOpen else { return }
        channels[name]?.isJoined = false
        channels[name]?.askedAt = uptime()
        // Numbered before it's sent, because the answer names this number.
        channels[name]?.joinedBy = String(ref + 1)
        push("realtime:\(name)", "phx_join", [
            "config": ["broadcast": ["ack": false, "self": false], "presence": ["enabled": false], "private": false] as [String: Any],
        ])
    }

    private func push(_ topic: String, _ event: String, _ payload: [String: Any], joinedBy: String? = nil) {
        ref += 1
        var message: [String: Any] = ["topic": topic, "event": event, "payload": payload, "ref": String(ref)]
        if topic != "phoenix" { message["join_ref"] = joinedBy ?? channels[String(topic.dropFirst("realtime:".count))]?.joinedBy ?? String(ref) }
        guard let data = try? JSONSerialization.data(withJSONObject: message), let text = String(data: data, encoding: .utf8) else { return }
        socket?.send(.string(text)) { _ in }
    }

    private func drop() {
        socket?.cancel()
        socket = nil
        isOpen = false
        waitingSince = nil
        for name in channels.keys { channels[name]?.isJoined = false }
        tries += 1
        retryAt = uptime() + min(15, 0.5 * pow(2, Double(min(tries, 6)))) * .random(in: 0.75...1.25)
        onChange()
    }
}
