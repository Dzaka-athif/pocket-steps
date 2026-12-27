import Foundation

/// The walks counted on this iPhone, for History. They stay here: the Mac has its own logs.
enum WalkStore {
    private static let file = URL.applicationSupportDirectory.appending(path: "walks.json")

    static func load() -> [History.Workout] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        return (try? JSONDecoder().decode([History.Workout].self, from: data)) ?? []
    }

    static func add(_ walk: History.Workout) {
        let yearAgo = Calendar.current.date(byAdding: .year, value: -1, to: Date())?.milliseconds ?? 0
        let walks = load().filter { $0.start >= yearAgo } + [walk]
        try? FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
        // A walk can end while the phone is locked.
        try? JSONEncoder().encode(walks).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
