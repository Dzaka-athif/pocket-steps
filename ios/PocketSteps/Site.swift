import Foundation
import Observation

/// The website's address, which can change without a new version of the app.
///
/// It's kept in the `website` table at Supabase, which the app needs anyway to send steps.
/// Until that has answered, the app uses the address it was built with.
/// Nothing about the person or their steps is sent.
@MainActor
@Observable
final class Site {
    static let shared = Site()
    nonisolated static let builtIn = "pocket-steps.vercel.app"

    private(set) var address: String
    var help: URL { URL(string: "https://\(address)/support/")! }
    var privacy: URL { URL(string: "https://\(address)/privacy/")! }

    private struct Row: Decodable { let address: String }
    private static let key = "site"
    nonisolated private static let session = URLSession(configuration: .ephemeral)

    @ObservationIgnored private let store: UserDefaults
    @ObservationIgnored private let read: @Sendable (URLRequest) async -> Data?
    @ObservationIgnored private var checkedAt: Date?
    @ObservationIgnored private var isChecking = false

    init(store: UserDefaults = .standard, read: @escaping @Sendable (URLRequest) async -> Data? = Site.fetch) {
        self.store = store
        self.read = read
        address = store.string(forKey: Self.key).flatMap(Self.valid) ?? Self.builtIn
    }

    /// Asks where the website is now, at most once an hour.
    func check() async {
        guard !isChecking, checkedAt.map({ Date().timeIntervalSince($0) > 3600 }) ?? true else { return }
        isChecking = true
        defer { isChecking = false }
        guard let said = await ask() else { return }
        // Only move once the website really is there.
        if said != address, said != Self.builtIn, await !isThere(said) { return }
        checkedAt = Date()
        guard said != address else { return }
        address = said
        store.set(said, forKey: Self.key)
    }

    private func ask() async -> String? {
        var request = Self.request("https://\(Realtime.host)/rest/v1/website?select=address")
        request.setValue(Realtime.key, forHTTPHeaderField: "apikey")
        guard let data = await read(request) else { return nil }
        return (try? JSONDecoder().decode([Row].self, from: data))?.first.flatMap { Self.valid($0.address) }
    }

    /// Opens the help page there, to tell our website from an address that isn't set up yet.
    private func isThere(_ address: String) async -> Bool {
        guard let data = await read(Self.request("https://\(address)/support/")) else { return false }
        return String(decoding: data, as: UTF8.self).contains("Pocket Steps")
    }

    private static func request(_ url: String) -> URLRequest {
        URLRequest(url: URL(string: url)!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
    }

    /// A plain name like example.com, and nothing else: no path, port or sign-in.
    private static func valid(_ address: String) -> String? {
        let name = address.lowercased()
        let isPlain = name.wholeMatch(of: #/([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]/#) != nil
        return isPlain && name.count <= 253 ? name : nil
    }

    @Sendable nonisolated private static func fetch(_ request: URLRequest) async -> Data? {
        guard let (data, response) = try? await session.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return data
    }
}
