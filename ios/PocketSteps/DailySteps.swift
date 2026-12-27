import CoreMotion
import HealthKit

/// Total steps for each day of this month and last month, for the leaderboard.
///
/// The motion sensor knows the last 7 days and can be read while the phone is locked.
/// Health also knows older days and steps from an Apple Watch, but only after you allow
/// it, and only while the phone is unlocked. Each day gets the higher of the two.
struct DailySteps: Sendable {
    /// Like "2026-12-27", in this phone's time zone.
    var totals: [String: Int] = [:]
    /// Steps today that Health has and the motion sensor doesn't, such as from a watch.
    var extraToday = 0

    static let stepCount = HKQuantityType(.stepCount)

    static func name(of date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
    }

    static func read(from health: HKHealthStore, and pedometer: CMPedometer) async -> DailySteps {
        let now = Date()
        var found = DailySteps()
        let sensed = await sensed(by: pedometer, until: now)
        // Fails while the phone is locked.
        let recorded = (try? await recorded(in: health, until: now)) ?? [:]
        found.totals = sensed.merging(recorded) { max($0, $1) }
        let today = name(of: now)
        if let counted = sensed[today] { found.extraToday = max(0, (recorded[today] ?? 0) - counted) }
        return found
    }

    private static func sensed(by pedometer: CMPedometer, until now: Date) async -> [String: Int] {
        // Asking earlier would show the permission request at an odd moment.
        guard CMPedometer.authorizationStatus() == .authorized else { return [:] }
        var totals: [String: Int] = [:]
        // The sensor keeps exactly 7 days, so the oldest day it has is only part of one.
        for ago in 0..<7 {
            guard let date = Calendar.current.date(byAdding: .day, value: -ago, to: now),
                  let day = Calendar.current.dateInterval(of: .day, for: date) else { continue }
            totals[name(of: day.start)] = await withCheckedContinuation { done in
                pedometer.queryPedometerData(from: day.start, to: min(day.end, now)) { data, _ in
                    done.resume(returning: data?.numberOfSteps.intValue)
                }
            }
        }
        return totals
    }

    private static func recorded(in health: HKHealthStore, until now: Date) async throws -> [String: Int] {
        // The dates the leaderboard uses, whatever calendar the phone shows.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        guard let month = calendar.dateInterval(of: .month, for: now)?.start,
              let first = calendar.date(byAdding: .month, value: -1, to: month) else { return [:] }
        let wanted = NSCompoundPredicate(andPredicateWithSubpredicates: [
            HKQuery.predicateForSamples(withStart: first, end: now),
            // Steps typed into Health by hand don't count.
            NSPredicate(format: "metadata.%K != YES", HKMetadataKeyWasUserEntered),
        ])
        // Health removes the overlap between a phone and a watch.
        let days = try await HKStatisticsCollectionQueryDescriptor(
            predicate: .quantitySample(type: stepCount, predicate: wanted),
            options: .cumulativeSum,
            anchorDate: first,
            intervalComponents: DateComponents(day: 1)
        ).result(for: health)
        var totals: [String: Int] = [:]
        days.enumerateStatistics(from: first, to: now) { day, _ in
            guard let steps = day.sumQuantity()?.doubleValue(for: .count()) else { return }
            totals[name(of: day.startDate)] = Int(steps)
        }
        return totals
    }
}
