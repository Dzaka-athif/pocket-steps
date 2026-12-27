import Foundation

/// What's sent to the Mac or the web page, as JSON. Counts are running totals, so a lost
/// message is corrected by the next one.
struct StepMessage: Codable, Sendable {
    enum Kind: String, Codable, Sendable {
        case ping, update, end, forget, history
    }

    var type: Kind
    var seq: Int = 0
    var session: String?
    var steps: Int?
    var today: Int?
    /// The date `today` is for, so a count from before midnight never lands on the next day.
    var day: String?
    /// Steps per second.
    var cadence: Double?
    /// Times are milliseconds since 1970.
    var startedAt: Double?
    var sampleAt: Double?
    var endedAt: Double?
    var background: Bool?
    /// Made-up steps, from a device that can't count them.
    var pretend: Bool?
    /// The past year: total steps for each day, and workouts.
    var days: [String: Int]?
    /// Steps in each of the 24 hours of those days.
    var hours: [String: [Int]]?
    var workouts: [History.Workout]?
    /// The walks counted here, and a name for this past year. Only the web page needs these.
    var walks: [History.Workout]?
    var id: String?
    /// The highest number heard from the web page.
    var last: Int?
    /// How many seconds without an answer until this iPhone takes the web page to be closed.
    var quiet: Int?
}

extension Date {
    var milliseconds: Double { timeIntervalSince1970 * 1000 }
}
