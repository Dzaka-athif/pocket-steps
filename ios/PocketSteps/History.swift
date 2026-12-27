import CoreMotion
import HealthKit

/// Steps for each day and hour of the past year, and workouts, for this iPhone and your Mac.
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
        /// Only for walks counted here.
        var steps: Int?
    }

    /// Like "2026-12-27", in this phone's time zone.
    var days: [String: Int] = [:]
    /// Steps in each of the 24 hours of those days.
    var hours: [String: [Int]] = [:]
    /// Missing when Health couldn't be read, so the Mac keeps what it has.
    var workouts: [Workout]?
    /// The walks counted here.
    var walks: [Workout] = []
    /// Steps today that Health has and the motion sensor doesn't, such as from a watch.
    /// Missing when Health couldn't be read.
    var extraToday: Int?

    var isEmpty: Bool { days.isEmpty && allWorkouts.isEmpty }

    /// With today as it is during a walk. New steps belong to this hour.
    func adding(today steps: Int, at now: Date = Date()) -> History {
        var next = self
        let day = Self.name(of: now)
        next.days[day] = max(days[day] ?? 0, steps)
        var counts = hours[day] ?? Array(repeating: 0, count: 24)
        counts[Calendar.current.component(.hour, from: now)] += max(0, (next.days[day] ?? 0) - counts.reduce(0, +))
        next.hours[day] = counts
        return next
    }

    private static let stepCount = HKQuantityType(.stepCount)
    static let wanted: Set<HKObjectType> = [stepCount, HKObjectType.workoutType()]
    private static let mostWorkouts = 1000

    static func name(of date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
    }

    /// `before` is what was read last time, for while the phone is locked.
    static func read(from health: HKHealthStore, and pedometer: CMPedometer, before: History?) async -> History {
        let now = Date()
        // The dates the Mac uses, whatever calendar the phone shows.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let first = calendar.date(byAdding: .year, value: -1, to: calendar.startOfDay(for: now)) ?? now
        var found = History()
        let sensed = await sensed(by: pedometer, until: now)
        // These fail while the phone is locked.
        let recorded = try? await recorded(in: health, from: first, until: now)
        let known = recorded ?? before?.days ?? [:]
        let recordedHours = recorded == nil ? nil : try? await recordedHours(in: health, from: first, until: now)
        found.hours = recordedHours ?? before?.hours ?? [:]
        found.workouts = (try? await workouts(in: health, from: first, until: now)) ?? before?.workouts
        found.days = sensed.merging(known) { max($0, $1) }
        // Asking the sensor is 24 questions a day, so a few steps' difference isn't worth it.
        for (day, steps) in sensed where Double(steps) > Double(found.hours[day]?.reduce(0, +) ?? 0) * 1.02 {
            guard let counted = await sensedHours(of: day, by: pedometer, until: now) else { continue }
            // A watch may have counted hours the phone was left at home.
            found.hours[day] = found.hours[day].map { zip($0, counted).map(max) } ?? counted
        }
        found.walks = WalkStore.load()
        let today = name(of: now)
        if let recorded, let counted = sensed[today] { found.extraToday = max(0, (recorded[today] ?? 0) - counted) }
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

    private static func sensedHours(of name: String, by pedometer: CMPedometer, until now: Date) async -> [Int]? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        guard let day = Day(name), let start = calendar.dateInterval(of: .day, for: now.addingTimeInterval(Double(day.number - Day(of: now).number) * 86400)) else { return nil }
        var counts = Array(repeating: 0, count: 24)
        var hour = start.start
        while hour < min(start.end, now) {
            let end = min(hour.addingTimeInterval(3600), now)
            let steps = await withCheckedContinuation { done in
                pedometer.queryPedometerData(from: hour, to: end) { data, _ in done.resume(returning: data?.numberOfSteps.intValue ?? 0) }
            }
            counts[calendar.component(.hour, from: hour)] += steps
            hour = end
        }
        return counts
    }

    private static func recorded(in health: HKHealthStore, from first: Date, until now: Date) async throws -> [String: Int] {
        var totals: [String: Int] = [:]
        try await sums(in: health, from: first, until: now, every: DateComponents(day: 1)) { totals[name(of: $0)] = Int($1) }
        return totals
    }

    private static func recordedHours(in health: HKHealthStore, from first: Date, until now: Date) async throws -> [String: [Int]] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        var counts: [String: [Int]] = [:]
        try await sums(in: health, from: first, until: now, every: DateComponents(hour: 1)) { start, steps in
            // The hour that repeats when the clocks go back is added to itself.
            counts[name(of: start), default: Array(repeating: 0, count: 24)][calendar.component(.hour, from: start)] += Int(steps.rounded())
        }
        return counts
    }

    private static func sums(in health: HKHealthStore, from first: Date, until now: Date, every: DateComponents, add: (Date, Double) -> Void) async throws {
        let wanted = NSCompoundPredicate(andPredicateWithSubpredicates: [
            HKQuery.predicateForSamples(withStart: first, end: now),
            // Steps typed into Health by hand don't count.
            NSPredicate(format: "metadata.%K != YES", HKMetadataKeyWasUserEntered),
        ])
        // Health removes the overlap between a phone and a watch.
        let found = try await HKStatisticsCollectionQueryDescriptor(
            predicate: .quantitySample(type: stepCount, predicate: wanted),
            options: .cumulativeSum,
            anchorDate: first,
            intervalComponents: every
        ).result(for: health)
        for part in found.statistics() {
            if let steps = part.sumQuantity()?.doubleValue(for: .count()) { add(part.startDate, steps) }
        }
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
