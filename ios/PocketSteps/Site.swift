import Foundation
import Observation

/// The website's address, which can change without a new version of the app.
///
/// The website says where it is now in `app.json`. The app asks the address it was built with
/// first, so that one has to keep working after a move, and a mistake there can be put right.
/// Nothing about the person or their steps is sent.
@MainActor
@Observable
final class Site {
    static let shared = Site()
    nonisolated static let builtIn = "pocket-steps.vercel.app"

    private(set) var address: String
    var help: URL { URL(string: "https://\(address)/support/")! }
    var privacy: URL { URL(string: "https://\(address)/privacy/")! }

    private struct Answer: Decodable { let site: String }
    private static let key = "site"
    nonisolated private static let session = URLSession(configuration: .ephemeral)

    @ObservationIgnored private let store: UserDefaults
    @ObservationIgnored private let read: @Sendable (URL) async -> Data?
    @ObservationIgnored private var checkedAt: Date?
    @ObservationIgnored private var isChecking = false

    init(store: UserDefaults = .standard, read: @escaping @Sendable (URL) async -> Data? = Site.fetch) {
        self.store = store
        self.read = read
        address = store.string(forKey: Self.key).flatMap(Self.valid) ?? Self.builtIn
    }

    /// Asks where the website is now, at most once an hour.
    func check() async {
        guard !isChecking, checkedAt.map({ Date().timeIntervalSince($0) > 3600 }) ?? true else { return }
        isChecking = true
        defer { isChecking = false }
        var said = await ask(Self.builtIn)
        if said == nil, address != Self.builtIn { said = await ask(address) }
        guard let said else { return }
        // Only move to an address that works and agrees it's the one.
        if said != address, said != Self.builtIn, await ask(said) != said { return }
        checkedAt = Date()
        guard said != address else { return }
        address = said
        store.set(said, forKey: Self.key)
    }

    private func ask(_ address: String) async -> String? {
        guard let url = URL(string: "https://\(address)/app.json"), let data = await read(url) else { return nil }
        return (try? JSONDecoder().decode(Answer.self, from: data)).flatMap { Self.valid($0.site) }
    }

    /// A plain name like example.com, and nothing else: no path, port or sign-in.
    private static func valid(_ address: String) -> String? {
        let name = address.lowercased()
        let isPlain = name.wholeMatch(of: #/([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]/#) != nil
        return isPlain && name.count <= 253 ? name : nil
    }

    @Sendable nonisolated private static func fetch(_ url: URL) async -> Data? {
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        guard let (data, response) = try? await session.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return data
    }
}
