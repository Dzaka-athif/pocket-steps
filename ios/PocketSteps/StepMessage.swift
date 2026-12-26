import Foundation

/// One line of JSON sent to the Mac. Counts are running totals, so a lost
/// message is corrected by the next one.
struct StepMessage: Codable, Sendable {
    enum Kind: String, Codable, Sendable {
        case ping, update, end, forget
    }

    var type: Kind
    var seq: Int = 0
    var session: String?
    var steps: Int?
    var today: Int?
    /// Steps per second.
    var cadence: Double?
    /// Times are milliseconds since 1970.
    var startedAt: Double?
    var sampleAt: Double?
    var endedAt: Double?
    var background: Bool?
}

extension Date {
    var milliseconds: Double { timeIntervalSince1970 * 1000 }
}
