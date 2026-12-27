import Foundation

/// Walk totals the Mac may not have, kept in case iOS closes the app before the
/// connection returns. Readable after the first unlock, because the phone is
/// locked during a walk, and left out of backups.
enum EndingStore: String {
    /// Finished walks the Mac hasn't confirmed.
    case unsent = "unsent-walks"
    /// Where the walk in progress would end if the app closed now.
    case current = "current-walk"
    /// How the last walk ended, or would end now, for the web page.
    case last = "last-walk"

    private var file: URL { .applicationSupportDirectory.appending(path: "\(rawValue).json") }

    func load() -> [StepMessage] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        return (try? JSONDecoder().decode([StepMessage].self, from: data)) ?? []
    }

    func save(_ endings: [StepMessage]) {
        guard !endings.isEmpty else {
            try? FileManager.default.removeItem(at: file)
            return
        }
        try? FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
        try? JSONEncoder().encode(endings).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        var url = file
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
    }
}
