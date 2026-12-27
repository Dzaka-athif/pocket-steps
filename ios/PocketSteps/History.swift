import CoreMotion
import HealthKit

/// Total steps for each day of the past year, and the workouts in Health, for your Mac.
///
/// The motion sensor knows the last 7 days and can be read while the phone is locked.
/// Health also knows older days, workouts and steps from an Apple Watch, but only after
/// you allow it, and only while the phone is unlocked. Each day gets the higher of the two.
struct History: Sendable {
    struct Workout: Codable, Sendable {
        var kind: String
        /// Milliseconds since 1970.
        var start: Double
        var seconds: Double
    }

    /// Like "2026-12-27", in this phone's time zone.
    var days: [String: Int] = [:]
    /// Missing when Health couldn't be read, so the Mac keeps what it has.
    var workouts: [Workout]?
    /// Steps today that Health has and the motion sensor doesn't, such as from a watch.
    var extraToday = 0

    private static let stepCount = HKQuantityType(.stepCount)
    static let wanted: Set<HKObjectType> = [stepCount, HKObjectType.workoutType()]
    private static let mostWorkouts = 1000

    static func name(of date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
    }

    static func read(from health: HKHealthStore, and pedometer: CMPedometer) async -> History {
        let now = Date()
        // The dates the Mac uses, whatever calendar the phone shows.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let first = calendar.date(byAdding: .year, value: -1, to: calendar.startOfDay(for: now)) ?? now
        var found = History()
        let sensed = await sensed(by: pedometer, until: now)
        // Both fail while the phone is locked.
        let recorded = (try? await recorded(in: health, from: first, until: now)) ?? [:]
        found.workouts = try? await workouts(in: health, from: first, until: now)
        found.days = sensed.merging(recorded) { max($0, $1) }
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

    private static func recorded(in health: HKHealthStore, from first: Date, until now: Date) async throws -> [String: Int] {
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

    private static func workouts(in health: HKHealthStore, from first: Date, until now: Date) async throws -> [Workout] {
        try await HKSampleQueryDescriptor(
            predicates: [.workout(HKQuery.predicateForSamples(withStart: first, end: now))],
            sortDescriptors: [SortDescriptor(\.startDate, order: .reverse)],
            limit: mostWorkouts
        ).result(for: health).map {
            Workout(kind: name(of: $0.workoutActivityType), start: $0.startDate.milliseconds.rounded(), seconds: $0.duration.rounded())
        }
    }

    private static func name(of kind: HKWorkoutActivityType) -> String {
        switch kind {
        case .walking: "Walk"
        case .running: "Run"
        case .cycling: "Cycling"
        case .hiking: "Hike"
        case .swimming: "Swim"
        case .rowing: "Rowing"
        case .elliptical: "Elliptical"
        case .stairClimbing, .stairs, .stepTraining: "Stairs"
        case .traditionalStrengthTraining, .functionalStrengthTraining: "Strength training"
        case .coreTraining: "Core training"
        case .highIntensityIntervalTraining: "Interval training"
        case .crossTraining, .mixedCardio: "Cross training"
        case .jumpRope: "Jump rope"
        case .yoga: "Yoga"
        case .pilates: "Pilates"
        case .flexibility, .cooldown: "Stretching"
        case .mindAndBody, .taiChi: "Mind and body"
        case .cardioDance, .socialDance, .barre: "Dance"
        case .boxing, .kickboxing, .martialArts, .wrestling: "Martial arts"
        case .soccer: "Football"
        case .basketball: "Basketball"
        case .volleyball: "Volleyball"
        case .badminton: "Badminton"
        case .tennis: "Tennis"
        case .tableTennis: "Table tennis"
        case .squash, .racquetball, .pickleball: "Racket sport"
        case .golf: "Golf"
        case .climbing: "Climbing"
        case .surfingSports, .paddleSports, .sailing, .waterSports, .waterFitness: "Water sport"
        case .snowboarding, .downhillSkiing, .crossCountrySkiing, .snowSports, .skatingSports: "Snow or skating"
        default: "Workout"
        }
    }
}
