import Foundation

/// What a day, week, month, half year or year of history says: its bars, its headline and
/// its figures. Only sums and words, nothing on screen. Matches mac/public/periods.js, so
/// change both together. Here it can also start on any day or hour, because the bars slide.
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
    /// One hour, day, week or month. Its words are only worked out when they're needed.
    struct Bar: Equatable {
        var metric = Metric.steps
        /// How long the period it stands in is.
        var length: Length
        var first: Day, last: Day
        /// The hour it covers, in a day.
        var hour: Int?
        var value: Int?

        /// What it opens. An hour has nothing to open.
        var into: Length? {
            switch length {
            case .day: nil
            case .week, .month: .day
            case .half: .week
            case .year: .month
            }
        }
        /// Its own headline.
        var figure: String { metric == .steps ? (value ?? 0).formatted() : Period.length(Double(value ?? 0)) }
        var unit: String { metric == .workouts ? "of workouts" : length == .half || length == .year ? "steps a day" : "steps" }
        var name: String {
            switch length {
            case .day: Day.hours(hour ?? 0)
            case .week, .month: first.words(Day.long)
            case .half: Day.words(first, last, "dMMMM")
            case .year: first.words(.dateTime.month(.wide).year())
            }
        }
        /// Under the bar. Often empty, so the names have room.
        var tick: String {
            switch length {
            case .day: (hour ?? 0) % 6 == 0 ? Day.hour(hour ?? 0) : ""
            case .week: first.words(.dateTime.weekday(.abbreviated))
            // Not the 29th, or it would touch the next 1.
            case .month: [1, 8, 15, 22].contains(first.dayOfMonth) ? "\(first.dayOfMonth)" : ""
            // Named where a month starts.
            case .half: (first.monthStart() == first || last.monthStart() != first.monthStart()) && last.monthStart() <= Day(of: Date()) ? last.words(.dateTime.month(.abbreviated)) : ""
            case .year: first.words(.dateTime.month(.narrow))
            }
        }
    }
    struct Line: Equatable { var at: Int, name: String }
    /// The ones that belong to a day can open it.
    struct Stat: Equatable { var name: String, value: String, detail = "", day: Day? = nil }
    struct Row: Equatable { var kind: String, when: String, length: String }

    let window: Window
    var first: Day { window.first }
    var last: Day { window.last }
    /// `since` is for the oldest period, which may only be there in part.
    var title = "", since = "", figure = "", unit = ""
    var value: Int?
    var bars: [Bar] = [], lines: [Line] = [], stats: [Stat] = [], rows: [Row] = []
    /// Why there are no bars, if there aren't any.
    var empty = ""
    // MARK: Which days

    static let weeks = 26 // in half a year

    /// The days on screen. The bars slide, so it can start anywhere.
    struct Window: Equatable {
        var length: Length
        var first: Day
        /// Where a day's 24 hours start.
        var hour = 0
        /// Ends with today, so it isn't cut off where a month ends.
        var isLatest = false

        var last: Day {
            switch length {
            case .day: hour == 0 ? first : first + 1
            case .week: first + 6
            case .month: first == first.monthStart() && !isLatest ? first.monthEnd : first + (Timeline.shown(.month) - 1)
            case .half: first + (7 * weeks - 1)
            case .year: first.monthStart(11).monthEnd
            }
        }
        /// The one to show for a day. A week ends with it, and so does a month that isn't
        /// over, or a new one would be almost empty.
        static func upTo(_ day: Day, _ length: Length, today: Day) -> Window {
            let day = min(day, today)
            return switch length {
            case .day: Window(length: length, first: day)
            case .week: Window(length: length, first: day + -6)
            case .month:
                day.monthEnd < today
                    ? Window(length: length, first: day.monthStart())
                    : Window(length: length, first: today + (1 - Timeline.shown(.month)), isLatest: true)
            case .half: Window(length: length, first: day.monday + -7 * (weeks - 1))
            case .year: Window(length: length, first: day.monthStart(-11))
            }
        }
    }
    // MARK: What they say

    init(_ past: Past, _ metric: Metric, _ window: Window, today: Day) {
        self.window = window
        let first = window.first, last = window.last
        title = switch window.length {
        case .day: window.hour == 0 ? first.name(today: today) : Day.words(first, hour: window.hour)
        case .week: Day.words(first, last, "dMMMM")
        case .month: first == first.monthStart() && last == first.monthEnd ? first.words(.dateTime.month(.wide).year()) : Day.words(first, last, "dMMMy")
        // It ends with this week, and nobody wants to read about days to come.
        case .half: Day.words(first, min(last, max(first, today)), "dMMMy")
        case .year: Day.words(first, last, "MMMy")
        }
        if window.length != .day, past.oldest > first, past.oldest <= last {
            since = ", from \(past.oldest.words(.dateTime.day().month(.abbreviated)))"
        }
        bars = Self.bars(window).map { past.filled($0, metric, today) }
        switch metric {
        case .steps: addSteps(past, today)
        case .workouts: addWorkouts(past, today)
        }
    }

    private mutating func addSteps(_ past: Past, _ today: Day) {
        let isDay = window.length == .day
        let days = past.days(first, last)
        let total = window.hour == 0 ? days.reduce(0) { $0 + $1.1 } : bars.reduce(0) { $0 + ($1.value ?? 0) }
        value = isDay ? total : Past.average(days, today)
        figure = (value ?? 0).formatted()
        // Said out loud, or the average and the total wouldn't add up.
        let leavesOutToday = days.count > 1 && days.contains { $0.0 == today }
        unit = isDay ? "steps" : leavesOutToday ? "steps a day, up to yesterday" : "steps a day"
        lines = Self.lines(upTo: bars.compactMap(\.value).max() ?? 0, in: Self.stepSizes).map { Line(at: $0, name: $0.formatted()) }
        if !isDay, let best = days.max(by: { ($0.1, $1.0) < ($1.1, $0.0) }) {
            stats = [Stat(name: "Total", value: total.formatted()), Stat(name: "Best day", value: best.1.formatted(), detail: best.0.words(Day.short), day: best.0)]
        }
        // Each hour of the clock, over all these days together.
        var byHour = Array(repeating: 0, count: 24)
        if isDay {
            for bar in bars { byHour[bar.hour ?? 0] += bar.value ?? 0 }
        } else {
            for (day, _) in days { for (hour, steps) in (past.hours[day] ?? []).enumerated() where hour < 24 { byHour[hour] += steps } }
        }
        if let most = byHour.max(), most > 0, let hour = byHour.firstIndex(of: most) {
            stats.append(Stat(name: "Busiest hour", value: Day.hour(hour), detail: isDay ? "\(most.formatted()) steps" : ""))
        }
        if days.isEmpty || (window.hour != 0 && total == 0) {
            empty = "No steps"
        } else if isDay, window.hour == 0, past.hours[first] == nil {
            empty = "No hours for this day yet."
        }
    }

    private mutating func addWorkouts(_ past: Past, _ today: Day) {
        let from = Double(first.number * 24 + window.hour), to = window.length == .day ? from + 24 : Double((last.number + 1) * 24)
        let list = past.workouts.filter { $0.at >= from && $0.at < to }
        let total = list.reduce(0) { $0 + $1.workout.seconds }
        value = Int(total)
        figure = Self.length(total)
        unit = "of workouts"
        lines = Self.lines(upTo: bars.compactMap(\.value).max() ?? 0, in: Self.timeSizes).map { Line(at: $0, name: Self.length(Double($0))) }
        guard let longest = list.max(by: { $0.workout.seconds < $1.workout.seconds }) else {
            empty = "No workouts"
            return
        }
        stats = [
            Stat(name: "Workouts", value: list.count.formatted()),
            Stat(name: "Longest", value: Self.length(longest.workout.seconds), detail: longest.workout.kind, day: window.length == .day ? nil : longest.day),
        ]
        rows = list.map { found in
            let name = found.day == today || found.day == today + -1 ? found.day.name(today: today) : found.day.words(Day.short)
            let at = Date(timeIntervalSince1970: found.workout.start / 1000).formatted(date: .omitted, time: .shortened)
            let steps = found.workout.steps.map { "\($0.formatted()) steps" }
            return Row(kind: found.workout.kind, when: [name, at, steps].compactMap { $0 }.joined(separator: " · "), length: Self.length(found.workout.seconds))
        }
    }

    private static func bars(_ window: Window) -> [Bar] {
        let timeline = Timeline(window.length, from: window.first)
        let count = switch window.length {
        case .month: window.last.number - window.first.number + 1
        default: Timeline.shown(window.length)
        }
        return (0..<count).map { timeline.bar($0 + window.hour) }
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

/// All the bars of one length, side by side, from the oldest to today's.
struct Timeline: Equatable {
    let length: Period.Length
    private let origin: Day
    /// How many there are.
    let count: Int

    /// How many fit on screen.
    static func shown(_ length: Period.Length) -> Int {
        switch length {
        case .day: 24
        case .week: 7
        case .month: 31
        case .half: Period.weeks
        case .year: 12
        }
    }

    /// Only for counting from a bar.
    fileprivate init(_ length: Period.Length, from origin: Day) {
        self.length = length
        self.origin = origin
        count = 0
    }
    init(_ length: Period.Length, oldest: Day, today: Day) {
        self.length = length
        // At least as many as fit on screen.
        let now = Period.Window.upTo(today, length, today: today).first
        let start = switch length {
        case .day: oldest
        case .week, .half: oldest.monday
        case .month, .year: oldest.monthStart()
        }
        origin = min(start, now)
        count = Timeline(length, from: origin).index(of: .init(length: length, first: now)) + Self.shown(length)
    }

    func bar(_ index: Int) -> Period.Bar {
        switch length {
        case .day:
            let day = origin + index / 24
            return .init(length: length, first: day, last: day, hour: index % 24)
        case .week, .month: return .init(length: length, first: origin + index, last: origin + index)
        case .half: return .init(length: length, first: origin + 7 * index, last: origin + (7 * index + 6))
        case .year:
            let start = origin.monthStart(index)
            return .init(length: length, first: start, last: start.monthEnd)
        }
    }
    /// What's on screen with this bar at the left.
    func window(at index: Int) -> Period.Window {
        let bar = bar(index)
        return .init(length: length, first: bar.first, hour: bar.hour ?? 0, isLatest: length == .month && index == end)
    }
    func index(of window: Period.Window) -> Int {
        let days = window.first.number - origin.number
        return switch length {
        case .day: days * 24 + window.hour
        case .week, .month: days
        case .half: days / 7
        case .year: window.first.months - origin.months
        }
    }
    /// The same days, or the closest there are bars for.
    func nearest(to window: Period.Window) -> Period.Window { self.window(at: min(max(index(of: window), 0), end)) }
    /// The last bar that can be at the left.
    var end: Int { max(0, count - Self.shown(length)) }

    /// Where a day or month starts, or the end, nearest to a bar.
    func edge(near index: Int) -> Int? {
        (edges(around: index) + [end]).min { abs($0 - index) < abs($1 - index) }
    }
    /// Where a flick from a bar goes: the week, or the start of the day or month, after or before.
    func flick(from index: Int, isOn: Bool) -> Int? {
        if length == .week { return index + (isOn ? 7 : -7) }
        // A month that starts just next to it would hardly move.
        let least = length == .month ? 8 : 1
        let near = edges(around: index)
        return isOn ? near.filter { $0 >= index + least }.min() : near.filter { $0 <= index - least }.max()
    }
    private func edges(around index: Int) -> [Int] {
        let day = bar(min(max(index, 0), count - 1)).first
        let firsts: [Day] = switch length {
        case .day: [day + -1, day, day + 1]
        case .month: [day.monthStart(-1), day.monthStart(), day.monthStart(1)]
        case .week, .half, .year: []
        }
        return firsts.map { self.index(of: .init(length: length, first: $0)) }
    }
}

/// The history, sorted out once so that any part of it can be summed while the bars slide.
struct Past {
    struct Found { var workout: History.Workout, day: Day, at: Double }

    fileprivate private(set) var hours: [Day: [Int]] = [:]
    /// Newest first. `at` is the hour it started, counted like the days.
    fileprivate private(set) var workouts: [Found] = []
    let oldest: Day
    private var steps: [Day: Int] = [:]
    private var seconds: [Day: Double] = [:]

    init(_ history: History, today: Day) {
        for (name, count) in history.days { if let day = Day(name) { steps[day] = count } }
        for (name, counts) in history.hours where counts.count == 24 { if let day = Day(name) { hours[day] = counts } }
        for workout in history.allWorkouts.sorted(by: { $0.start > $1.start }) {
            let day = workout.day
            workouts.append(Found(workout: workout, day: day, at: Double(day.number * 24) + workout.begin / 3600))
            seconds[day, default: 0] += workout.seconds
        }
        oldest = min(steps.keys.min() ?? today, workouts.last?.day ?? today, today)
    }

    func days(_ first: Day, _ last: Day) -> [(Day, Int)] {
        (first.number...max(first.number, last.number)).compactMap { number in
            steps[Day(number: number)].map { (Day(number: number), $0) }
        }
    }

    /// The bar with its value.
    func filled(_ bar: Period.Bar, _ metric: Period.Metric, _ today: Day) -> Period.Bar {
        var bar = bar
        bar.metric = metric
        switch metric {
        case .steps:
            if let hour = bar.hour {
                bar.value = hours[bar.first].flatMap { $0[hour] > 0 ? $0[hour] : nil }
            } else {
                bar.value = Self.average(days(bar.first, bar.last), today)
            }
        case .workouts:
            let total = if let hour = bar.hour {
                seconds[bar.first] == nil ? 0 : workouts.reduce(0) { $1.day == bar.first ? $0 + $1.workout.seconds(inHour: hour) : $0 }
            } else {
                (bar.first.number...bar.last.number).reduce(0) { $0 + (seconds[Day(number: $1)] ?? 0) }
            }
            bar.value = total > 0 ? Int(total.rounded()) : nil
        }
        return bar
    }

    /// Today isn't over, so averages leave it out unless it's all there is.
    static func average(_ days: [(Day, Int)], _ today: Day) -> Int? {
        let finished = days.filter { $0.0 != today }
        let used = finished.isEmpty ? days : finished
        return used.isEmpty ? nil : Int((Double(used.reduce(0) { $0 + $1.1 }) / Double(used.count)).rounded())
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
        guard parts.count == 3, (1...12).contains(parts[1]), (1...31).contains(parts[2]) else { return nil }
        // Counting from March puts the leap day last. There are hundreds of these to read,
        // and a calendar is slow.
        let months = parts[0] * 12 + parts[1] - 3, year = months / 12
        number = year * 365 + year / 4 - year / 100 + year / 400 + (153 * (months % 12) + 2) / 5 + parts[2] - 719_469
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
    var dayOfMonth: Int { Self.calendar.component(.day, from: noon) }
    /// Counted in months.
    var months: Int {
        let parts = Self.calendar.dateComponents([.year, .month], from: noon)
        return parts.year! * 12 + parts.month!
    }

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
    /// "26 Dec, 6 pm – 27 Dec, 6 pm": the 24 hours from this one.
    static func words(_ first: Day, hour: Int) -> String {
        let formatter = DateIntervalFormatter()
        formatter.timeZone = .gmt
        formatter.dateTemplate = "dMMMj"
        let start = Date(timeIntervalSince1970: Double(first.number * 24 + hour) * 3600)
        return formatter.string(from: start, to: start.addingTimeInterval(86400))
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
    /// Seconds into its day.
    var begin: Double {
        let parts = Calendar.current.dateComponents([.hour, .minute, .second], from: Date(timeIntervalSince1970: start / 1000))
        return Double(parts.hour! * 3600 + parts.minute! * 60 + parts.second!)
    }
    /// How much of it falls in one hour of its day.
    func seconds(inHour hour: Int) -> Double {
        let begin = begin
        return max(0, min(begin + seconds, Double(hour + 1) * 3600) - max(begin, Double(hour) * 3600))
    }
}
