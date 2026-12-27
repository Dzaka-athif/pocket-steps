import Foundation

/// What a day, week, month, half year or year of history says: its bars, its headline and
/// its figures. Only sums and words, nothing on screen. Matches mac/public/periods.js, so
/// change both together.
struct Period {
    enum Metric: String, CaseIterable { case steps, workouts }
    enum Length: String, CaseIterable {
        case day, week, month, half, year
        var name: String {
            switch self {
            case .day: "Day"
            case .week: "Week"
            case .month: "Month"
            case .half: "6 months"
            case .year: "Year"
            }
        }
    }
    struct Bar: Equatable {
        /// The days it covers. An hour's bar has none, because there's nothing to open.
        var last: Day?
        var into: Length?
        /// The hour it covers, in a day.
        var hour: Int?
        var value: Int?
        /// Its own headline, for while a finger is on it.
        var figure = "", unit = "", name = ""
        /// Under the bar. Often empty, so the names have room.
        var tick = ""
    }
    struct Line: Equatable { var at: Int, name: String }
    /// The ones that belong to a day can open it.
    struct Stat: Equatable { var name: String, value: String, detail = "", day: Day? = nil }
    struct Row: Equatable { var kind: String, when: String, length: String }

    var first: Day, last: Day
    /// `since` is for the oldest period, which may only be there in part.
    var title = "", since = "", figure = "", unit = ""
    var value: Int?
    var bars: [Bar] = [], lines: [Line] = [], stats: [Stat] = [], rows: [Row] = []
    /// Why there are no bars, if there aren't any.
    var empty = ""
    var canGoBack = false, canGoOn = false

    // MARK: Which days

    private static let weeks = 26 // in half a year

    static func span(_ length: Length, around day: Day) -> (first: Day, last: Day) {
        switch length {
        case .day: (day, day)
        case .week: (day.monday, day.monday + 6)
        case .month: (day.monthStart(), day.monthEnd)
        case .half: (day.monday + -7 * (weeks - 1), day.monday + 6)
        case .year: (day.monthStart(-11), day.monthEnd)
        }
    }
    /// The last day of the period before (-1) or after (1).
    static func step(_ length: Length, from day: Day, by direction: Int) -> Day {
        let (first, last) = span(length, around: day)
        if direction < 0 { return first + -1 }
        switch length {
        case .year: return last.monthStart(12).monthEnd
        case .half: return span(length, around: last + 7 * weeks).last
        default: return span(length, around: last + 1).last
        }
    }

    // MARK: What they say

    init(_ history: History, _ metric: Metric, _ length: Length, around day: Day, today: Day) {
        (first, last) = Self.span(length, around: day)
        let days = history.days.compactMap { name, steps in Day(name).map { ($0, steps) } }
        let workouts = history.allWorkouts
        let oldest = min(days.map(\.0).min() ?? today, workouts.map(\.day).min() ?? today)
        canGoBack = first > oldest
        canGoOn = last < today
        title = switch length {
        case .day: first.name(today: today)
        case .week: Day.words(first, last, "dMMMM")
        case .month: first.words(.dateTime.month(.wide).year())
        case .half: Day.words(first, last, "dMMMy")
        case .year: Day.words(first, last, "MMMy")
        }
        if length != .day, oldest > first, oldest <= last {
            since = ", from \(oldest.words(.dateTime.day().month(.abbreviated)))"
        }
        bars = Self.parts(length, first, last)
        switch metric {
        case .steps: addSteps(days.filter { $0.0 >= first && $0.0 <= last }, history.hours, length, today)
        case .workouts: addWorkouts(workouts.filter { $0.day >= first && $0.day <= last }, length, today)
        }
    }

    private mutating func addSteps(_ days: [(Day, Int)], _ allHours: [String: [Int]], _ length: Length, _ today: Day) {
        let hours = allHours[first.key]
        let isAverage = length == .half || length == .year
        var from = first
        for i in bars.indices {
            if let hour = bars[i].hour {
                bars[i].value = hours.flatMap { $0[hour] > 0 ? $0[hour] : nil }
            } else if let end = bars[i].last {
                bars[i].value = Self.average(days.filter { $0.0 >= from && $0.0 <= end }, today)
                from = end + 1
            }
            bars[i].figure = (bars[i].value ?? 0).formatted()
            bars[i].unit = isAverage ? "steps a day" : "steps"
        }
        let total = days.reduce(0) { $0 + $1.1 }
        value = length == .day ? total : Self.average(days, today)
        figure = (value ?? 0).formatted()
        // Said out loud, or the average and the total wouldn't add up.
        let leavesOutToday = days.count > 1 && days.contains { $0.0 == today }
        unit = length == .day ? "steps" : leavesOutToday ? "steps a day, up to yesterday" : "steps a day"
        lines = Self.lines(upTo: bars.compactMap(\.value).max() ?? 0, in: Self.stepSizes).map { Line(at: $0, name: $0.formatted()) }
        if length != .day, let best = days.max(by: { ($0.1, $1.0) < ($1.1, $0.0) }) {
            stats = [Stat(name: "Total", value: total.formatted()), Stat(name: "Best day", value: best.1.formatted(), detail: best.0.words(Day.short), day: best.0)]
        }
        // Each hour of the clock, over all these days together.
        var byHour = Array(repeating: 0, count: 24)
        for (day, _) in days { for (hour, steps) in (allHours[day.key] ?? []).enumerated() where hour < 24 { byHour[hour] += steps } }
        if let most = byHour.max(), most > 0, let hour = byHour.firstIndex(of: most) {
            stats.append(Stat(name: "Busiest hour", value: Day.hour(hour), detail: length == .day ? "\(most.formatted()) steps" : ""))
        }
        if days.isEmpty {
            empty = "No steps"
        } else if length == .day, hours == nil {
            empty = "No hours for this day yet."
        }
    }

    private mutating func addWorkouts(_ list: [History.Workout], _ length: Length, _ today: Day) {
        var from = first
        for i in bars.indices {
            let seconds: Double
            if let hour = bars[i].hour {
                seconds = list.reduce(0) { $0 + $1.seconds(inHour: hour) }
            } else {
                let end = bars[i].last ?? last
                seconds = list.filter { $0.day >= from && $0.day <= end }.reduce(0) { $0 + $1.seconds }
                from = end + 1
            }
            bars[i].value = seconds > 0 ? Int(seconds.rounded()) : nil
            bars[i].figure = Self.length(seconds)
            bars[i].unit = "of workouts"
        }
        let total = list.reduce(0) { $0 + $1.seconds }
        value = Int(total)
        figure = Self.length(total)
        unit = "of workouts"
        lines = Self.lines(upTo: bars.compactMap(\.value).max() ?? 0, in: Self.timeSizes).map { Line(at: $0, name: Self.length(Double($0))) }
        guard let longest = list.max(by: { $0.seconds < $1.seconds }) else {
            empty = "No workouts"
            return
        }
        stats = [Stat(name: "Workouts", value: list.count.formatted()), Stat(name: "Longest", value: Self.length(longest.seconds), detail: longest.kind, day: length == .day ? nil : longest.day)]
        rows = list.sorted { $0.start > $1.start }.map { workout in
            let day = workout.day
            let name = day == today || day == today + -1 ? day.name(today: today) : day.words(Day.short)
            let at = Date(timeIntervalSince1970: workout.start / 1000).formatted(date: .omitted, time: .shortened)
            let steps = workout.steps.map { "\($0.formatted()) steps" }
            return Row(kind: workout.kind, when: [name, at, steps].compactMap { $0 }.joined(separator: " · "), length: Self.length(workout.seconds))
        }
    }

    private static func parts(_ length: Length, _ first: Day, _ last: Day) -> [Bar] {
        switch length {
        case .day:
            return (0..<24).map { Bar(hour: $0, name: Day.hours($0), tick: $0 % 6 == 0 ? Day.hour($0) : "") }
        case .week, .month:
            return (0..<(last.number - first.number + 1)).map { i in
                let day = first + i
                let tick = length == .week ? day.words(.dateTime.weekday(.abbreviated)) : i % 7 == 0 ? "\(i + 1)" : ""
                return Bar(last: day, into: .day, name: day.words(Day.long), tick: tick)
            }
        case .half:
            return (0..<weeks).map { i in
                let start = first + 7 * i, end = start + 6
                // Named where a month starts.
                let tick = start.monthStart() == start || end.monthStart() != start.monthStart() ? end.words(.dateTime.month(.abbreviated)) : ""
                return Bar(last: end, into: .week, name: Day.words(start, end, "dMMMM"), tick: tick)
            }
        case .year:
            return (0..<12).map { i in
                let start = first.monthStart(i)
                return Bar(last: start.monthEnd, into: .month, name: start.words(.dateTime.month(.wide).year()), tick: start.words(.dateTime.month(.narrow)))
            }
        }
    }

    /// Today isn't over, so averages leave it out unless it's all there is.
    private static func average(_ days: [(Day, Int)], _ today: Day) -> Int? {
        let finished = days.filter { $0.0 != today }
        let used = finished.isEmpty ? days : finished
        return used.isEmpty ? nil : Int((Double(used.reduce(0) { $0 + $1.1 }) / Double(used.count)).rounded())
    }

    /// Round numbers for the lines across the chart, at most four above zero.
    private static func lines(upTo highest: Int, in sizes: [Int]) -> [Int] {
        let size = sizes.first { highest <= $0 * 4 } ?? sizes[sizes.count - 1]
        return (1...max(1, (highest + size - 1) / size)).map { $0 * size }
    }
    private static let stepSizes = [25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100_000]
    private static let timeSizes = [5, 10, 15, 20, 30, 60, 120, 180, 300, 600, 1200, 3000].map { $0 * 60 }

    static func length(_ seconds: Double) -> String {
        let minutes = Int((seconds / 60).rounded())
        if minutes < 60 { return "\(seconds > 0 ? max(minutes, 1) : 0) min" }
        return minutes % 60 == 0 ? "\((minutes / 60).formatted()) h" : "\((minutes / 60).formatted()) h \(minutes % 60) min"
    }
}

/// A date without a time or a time zone, counted in days since 1970.
struct Day: Hashable, Comparable {
    var number: Int

    init(number: Int) { self.number = number }
    /// The date where you are.
    init(of moment: Date) {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: moment)
        self.init(date: Self.calendar.date(from: parts) ?? moment)
    }
    /// From "2026-12-27".
    init?(_ key: String) {
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3, let date = Self.calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) else { return nil }
        self.init(date: date)
    }
    private init(date: Date) { number = Int((date.timeIntervalSince1970 / 86400).rounded(.down)) }

    static func < (a: Day, b: Day) -> Bool { a.number < b.number }
    static func + (day: Day, days: Int) -> Day { Day(number: day.number + days) }

    /// Like "2026-12-27".
    var key: String { noon.formatted(Date.ISO8601FormatStyle(timeZone: .gmt).year().month().day()) }
    var monday: Day { self + -((number + 3) % 7) } // 1970 began on a Thursday
    func monthStart(_ months: Int = 0) -> Day {
        var parts = Self.calendar.dateComponents([.year, .month], from: noon)
        parts.month! += months
        return Day(date: Self.calendar.date(from: parts) ?? noon)
    }
    var monthEnd: Day { monthStart(1) + -1 }

    // MARK: In words

    static let long = Date.FormatStyle.dateTime.weekday(.wide).day().month(.wide)
    static let short = Date.FormatStyle.dateTime.weekday(.abbreviated).day().month(.abbreviated)

    func name(today: Day) -> String {
        self == today ? "Today" : self == today + -1 ? "Yesterday" : words(Self.long)
    }
    func words(_ style: Date.FormatStyle) -> String {
        var style = style
        style.timeZone = .gmt
        return noon.formatted(style)
    }
    /// "21 – 27 December". Repeats nothing the two dates share.
    static func words(_ first: Day, _ last: Day, _ template: String) -> String {
        let formatter = DateIntervalFormatter()
        formatter.timeZone = .gmt
        formatter.dateTemplate = template
        return formatter.string(from: first.noon, to: last.noon)
    }
    static func hour(_ hour: Int) -> String {
        let text = Date(timeIntervalSince1970: Double(hour) * 3600).formatted(Date.FormatStyle(timeZone: .gmt).hour())
        // "6 AM" says it's a time, but "06" doesn't, so that needs its minutes.
        return Int(text) == nil ? text : text + ":00"
    }
    static func hours(_ from: Int) -> String { "\(hour(from)) – \(hour((from + 1) % 24))" }

    private var noon: Date { Date(timeIntervalSince1970: Double(number) * 86400 + 43200) }
    private static let calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }()
}

extension History {
    /// The workouts in Health and the walks counted here. A watch or another app may have
    /// recorded the same walk, and ours knows the steps.
    var allWorkouts: [Workout] {
        (workouts ?? []).filter { other in other.kind != "Walk" || !walks.contains { $0.isSame(as: other) } } + walks
    }
}

extension History.Workout {
    var day: Day { Day(of: Date(timeIntervalSince1970: start / 1000)) }

    /// They share at least half of the shorter one.
    func isSame(as other: Self) -> Bool {
        let shared = min(start + seconds * 1000, other.start + other.seconds * 1000) - max(start, other.start)
        return shared > 0 && shared >= min(seconds, other.seconds) * 500
    }
    /// How much of it falls in one hour of its day.
    func seconds(inHour hour: Int) -> Double {
        let parts = Calendar.current.dateComponents([.hour, .minute, .second], from: Date(timeIntervalSince1970: start / 1000))
        let begin = Double(parts.hour! * 3600 + parts.minute! * 60 + parts.second!)
        return max(0, min(begin + seconds, Double(hour + 1) * 3600) - max(begin, Double(hour) * 3600))
    }
}
