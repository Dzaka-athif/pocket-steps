import SwiftUI

/// The past year: a day, week, month, half year or year of steps or workouts, standing on
/// the horizon. It moves like Apple Health: swipe sideways through time, tap a bar to read
/// it, hold and slide to read along. Tap what it says to go into it.
/// Shows the same as the History view in mac/public.
struct HistoryScreen: View {
    /// Missing until it has been read.
    let history: History?
    /// The count, while a walk is going on.
    let liveSteps: Int?
    /// Set while Health hasn't been asked for.
    let allowHealth: (() -> Void)?
    let close: () -> Void

    @State private var metric = Period.Metric.steps
    /// The days on screen, once the bars have come to rest.
    @State private var window: Period.Window
    /// Goes up when other bars appear, so they grow from the ground again.
    @State private var turn = 0
    /// Where the bars you went into were opened from.
    @State private var trail: [Period.Window] = []
    private let today = Day(of: Date())

    init(history: History?, liveSteps: Int?, allowHealth: (() -> Void)?, close: @escaping () -> Void) {
        self.history = history
        self.liveSteps = liveSteps
        self.allowHealth = allowHealth
        self.close = close
        _window = State(initialValue: .upTo(Day(of: Date()), .month, today: Day(of: Date())))
    }

    var body: some View {
        let past = history.map { Past($0, today: today) }
        let period = past.map { Period($0, metric, window, today: today) }
        VStack(alignment: .leading, spacing: 0) {
            top
            if let history, let past, let period, !history.isEmpty {
                Choices(length: Binding { window.length } set: { next in
                    trail = []
                    // Choosing what's already chosen goes to now.
                    show(.upTo(next == window.length ? today : window.last, next, today: today))
                })
                .padding(.top, 8)
                Reading(past: past, metric: metric, timeline: Timeline(window.length, oldest: past.oldest, today: today), today: today, start: window, back: trail.isEmpty ? nil : goBack) {
                    window = $0
                } open: { bar in
                    if let into = bar.into { open(.upTo(bar.last, into, today: today)) }
                }
                // More of the past may arrive while it's open, and then the bars count from another day.
                .id("\(turn) \(past.oldest.number)")
                .padding(.top, 14)
                if !period.rows.isEmpty { list(period.rows).padding(.top, 8) }
                ground(isLow: !period.rows.isEmpty)
                figures(period)
            } else {
                Spacer(minLength: 0)
                welcome
                Spacer(minLength: 0)
                ground(isLow: false)
            }
            if let allowHealth {
                if history?.isEmpty == false {
                    Text("Only the last 7 days are here. Older ones are in Health.")
                        .font(.footnote)
                        .foregroundStyle(Theme.quiet)
                        .padding(.top, 12)
                }
                healthButton(allowHealth).padding(.top, history?.isEmpty == false ? 10 : 20)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .backgroundPreferenceValue(Places.self) { places in
            GeometryReader { full in scene(places, past: past, in: full) }.ignoresSafeArea()
        }
        .foregroundStyle(Theme.ink)
        .preferredColorScheme(.dark)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    /// Goes into a bar or a day, and remembers the way out.
    private func open(_ next: Period.Window) {
        trail.append(window)
        show(next)
    }
    private func goBack() {
        if let place = trail.popLast() { show(place) }
    }
    private func show(_ next: Period.Window) {
        // The bars start with the oldest one, so there may not be a whole year before July.
        let next = history.map { Timeline(next.length, oldest: Past($0, today: today).oldest, today: today).nearest(to: next) } ?? next
        withAnimation(.snappy(duration: 0.32)) {
            turn += 1
            window = next
        }
    }

    // MARK: Parts

    private var top: some View {
        HStack(spacing: 18) {
            ForEach(Period.Metric.allCases, id: \.self) { choice in
                Button {
                    turn += 1
                    metric = choice
                } label: {
                    Text(choice == .steps ? "Steps" : "Workouts")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(metric == choice ? Theme.ink : Theme.quiet)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityAddTraits(metric == choice ? .isSelected : [])
            }
            Spacer(minLength: 0)
            Button(action: close) {
                HStack(spacing: 6) {
                    Text(liveSteps == nil ? "Done" : "Walk").foregroundStyle(Theme.blue)
                    if let liveSteps {
                        Text(liveSteps, format: .number)
                            .fontWeight(.semibold)
                            .monospacedDigit()
                            .foregroundStyle(Theme.ember)
                    }
                }
                .font(.callout)
                .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
                .contentShape(Rectangle())
            }
            .accessibilityLabel(liveSteps.map { "Back to your walk, \($0) steps" } ?? "Done")
        }
        .buttonStyle(.plain)
    }

    /// Words over the hills can't be read, so lists sit on something solid.
    private func list(_ rows: [Period.Row]) -> some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(row.kind).fontWeight(.semibold)
                            Text(row.when).font(.footnote).foregroundStyle(Theme.quiet)
                        }
                        Spacer(minLength: 0)
                        Text(row.length).fontWeight(.semibold)
                    }
                    .font(.callout)
                    .monospacedDigit()
                    .padding(.vertical, 10)
                    .overlay(alignment: .top) { if index > 0 { Theme.edge.opacity(0.6).frame(height: 1) } }
                    .accessibilityElement(children: .combine)
                }
            }
            .padding(.horizontal, 16)
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicatorsFlash(onAppear: true)
        .frame(maxHeight: .infinity)
        .background(Theme.panel)
        .clipShape(.rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.edge, lineWidth: 1))
        .id("\(window.first.number) \(window.hour) \(window.length)")
    }

    private func figures(_ period: Period) -> some View {
        HStack(alignment: .top, spacing: 28) {
            ForEach(period.stats, id: \.name) { stat in
                if let day = stat.day {
                    Button { open(.upTo(day, .day, today: today)) } label: { figure(stat).contentShape(Rectangle()) }
                        .buttonStyle(.plain)
                        .accessibilityHint("Opens that day.")
                } else {
                    figure(stat)
                }
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .frame(maxWidth: .infinity, minHeight: 66, alignment: .topLeading)
    }

    private func figure(_ stat: Period.Stat) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(stat.name).font(.footnote).foregroundStyle(Theme.quiet)
            Text(stat.value).font(.title2.weight(.semibold).monospacedDigit())
            if !stat.detail.isEmpty {
                Text(stat.detail).font(.footnote).foregroundStyle(stat.day == nil ? Theme.quiet : Theme.blue)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(history == nil ? "Reading your steps…" : "Your past year belongs here")
                .font(.system(size: 40, weight: .bold))
                .tracking(-1.2)
                .accessibilityAddTraits(.isHeader)
            if history != nil {
                Text(allowHealth == nil
                    ? "No steps found. In Settings, open Health, then Data Access, and let Pocket Steps read steps and workouts."
                    : "Your steps and workouts stay on this iPhone and your computer.")
                    .font(.title3)
                    .foregroundStyle(Theme.quiet)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func healthButton(_ allow: @escaping () -> Void) -> some View {
        Button(action: allow) {
            Text("Allow steps and workouts from Health")
                .font(.callout.weight(.semibold))
                .foregroundStyle(Theme.night)
                .frame(maxWidth: .infinity, minHeight: 52)
                .background(Theme.ink, in: .capsule)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    // MARK: The land

    private func ground(isLow: Bool) -> some View {
        Color.clear
            .frame(maxWidth: .infinity, minHeight: isLow ? 34 : 90, maxHeight: isLow ? 34 : 150)
            .anchorPreference(key: Places.self, value: .bounds) { Places.Spots(ground: $0) }
    }

    @ViewBuilder
    private func scene(_ places: Places.Spots, past: Past?, in full: GeometryProxy) -> some View {
        if let ground = places.ground.map({ full[$0] }) {
            // The hills and the sunrise grow with the steps being looked at.
            let steps = past.flatMap { Period($0, .steps, window, today: today).value } ?? 0
            let frame = Landscape.Frame(
                width: Float(full.size.width), height: Float(full.size.height),
                feet: Float(ground.minY), ceiling: Float(ground.minY), end: Float(ground.maxY + 8)
            )
            ZStack(alignment: .topLeading) {
                Sky(horizon: CGFloat(frame.skyline(grown: Landscape.growth(steps: steps))), dawn: Double(Landscape.warmth(grown: Landscape.growth(steps: steps))), flashes: 0)
                    .opacity(0.85)
                    .animation(.easeOut(duration: 1.2), value: steps)
                LandscapeView(frame: frame, pace: 0, steps: steps, rings: 0) {}
                    .accessibilityHidden(true)
            }
            .background(Theme.night)
        }
    }
}

/// The headline and the bars. Where the bars are is kept here, so that the rest of the
/// screen waits until they rest.
private struct Reading: View {
    let past: Past
    let metric: Period.Metric
    let timeline: Timeline
    let today: Day
    let back: (() -> Void)?
    let settle: (Period.Window) -> Void
    let open: (Period.Bar) -> Void
    /// The bar at the left.
    @State private var start: Int
    @State private var picked: Int?

    init(past: Past, metric: Period.Metric, timeline: Timeline, today: Day, start: Period.Window, back: (() -> Void)?, settle: @escaping (Period.Window) -> Void, open: @escaping (Period.Bar) -> Void) {
        self.past = past
        self.metric = metric
        self.timeline = timeline
        self.today = today
        self.back = back
        self.settle = settle
        self.open = open
        _start = State(initialValue: timeline.index(of: timeline.nearest(to: start)))
    }

    var body: some View {
        let period = Period(past, metric, timeline.window(at: start), today: today)
        VStack(alignment: .leading, spacing: 0) {
            headline(period)
                // The bar's own words take its place.
                .opacity(picked == nil ? 1 : 0)
                .accessibilityHidden(picked != nil)
                .overlay {
                    if picked != nil { Color.clear.contentShape(Rectangle()).onTapGesture { picked = nil }.accessibilityHidden(true) }
                }
            Chart(past: past, metric: metric, timeline: timeline, today: today, period: period, start: $start, picked: $picked, settle: { settle(timeline.window(at: start)) }, open: open)
                .frame(minHeight: 110, maxHeight: .infinity)
                .padding(.top, 24)
        }
        .animation(.easeOut(duration: 0.16), value: picked == nil)
        .sensoryFeedback(.selection, trigger: picked) { _, now in now != nil }
    }

    private func headline(_ period: Period) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Figure(text: period.figure)
            HStack(alignment: .bottom, spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(period.unit).fontWeight(.semibold)
                    Text(period.title + period.since).foregroundStyle(Theme.quiet)
                }
                .font(.callout)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .accessibilityElement(children: .combine)
                Spacer(minLength: 0)
                if let back {
                    Button(action: back) {
                        Text("Back")
                            .font(.callout.weight(.medium))
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .background(Theme.blue.opacity(0.13), in: .capsule)
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .frame(minHeight: 44, alignment: .bottom)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
    }
}

/// What a bar says while it's picked, over the bar. Tap it to go in.
private struct Callout: View {
    let bar: Period.Bar
    let today: Day
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Figure(text: bar.figure, size: 40)
                    Text(bar.unit).font(.callout.weight(.semibold))
                }
                HStack(spacing: 5) {
                    Text(bar.hour == nil ? bar.name : "\(bar.first.name(today: today)), \(bar.name)")
                    if bar.into != nil { Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.blue) }
                }
                .font(.callout)
                .foregroundStyle(Theme.quiet)
            }
            .monospacedDigit()
            .lineLimit(1)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Theme.panel, in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.edge, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(bar.into == nil)
        .accessibilityElement(children: .combine)
        .accessibilityHint(bar.into == nil ? "" : "Opens it.")
    }
}

/// The big figure, set like the count, with its units smaller: "17,129" or "4 h 20 min".
private struct Figure: View {
    let text: String
    @ScaledMetric private var size: Double

    init(text: String, size: Double = 68) {
        self.text = text
        _size = ScaledMetric(wrappedValue: size, relativeTo: .largeTitle)
    }

    var body: some View {
        text.split(separator: " ").enumerated().reduce(Text("")) { line, part in
            let isUnit = part.element.first?.isLetter == true
            let gap = part.offset > 0 ? Text(isUnit ? "\u{200A}" : " ").font(.system(size: size * 0.4)) : Text("")
            let word = Text(part.element)
                .font(.system(size: isUnit ? size * 0.42 : size, weight: isUnit ? .bold : .heavy))
                .tracking(isUnit ? -0.5 : -0.035 * size)
            return Text("\(line)\(gap)\(word)")
        }
        .italic()
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .padding(.vertical, -0.08 * size)
        .padding(.leading, -0.02 * size)
    }
}

/// Which stretch of time. One track, with a thumb that slides.
private struct Choices: View {
    @Binding var length: Period.Length
    @Namespace private var track

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Period.Length.allCases, id: \.self) { choice in
                if choice != .day { Spacer(minLength: 0) }
                Button { length = choice } label: {
                    Text(choice.name)
                        .font(.subheadline.weight(length == choice ? .semibold : .regular))
                        .foregroundStyle(length == choice ? Theme.ink : Theme.quiet)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .padding(.horizontal, 8)
                        .frame(minHeight: 38)
                        .background {
                            if length == choice {
                                RoundedRectangle(cornerRadius: 9).fill(Theme.thumb).matchedGeometryEffect(id: "thumb", in: track)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(length == choice ? .isSelected : [])
            }
        }
        .frame(maxWidth: .infinity)
        .padding(3)
        .background(Theme.blue.opacity(0.13), in: .rect(cornerRadius: 12))
        .sensoryFeedback(.selection, trigger: length)
    }
}

/// Bars on the horizon. Below them is only a row of names, then the ground.
private struct Chart: View {
    let past: Past
    let metric: Period.Metric
    let timeline: Timeline
    let today: Day
    let period: Period
    @Binding var start: Int
    @Binding var picked: Int?
    let settle: () -> Void
    let open: (Period.Bar) -> Void

    /// The lines across. The top one is as high as the bars go.
    @State private var lines: [Period.Line] = []
    @State private var isMoving = false
    private let names = 28.0 // the row under the bars
    private let gutter = 50.0 // the numbers beside them

    var body: some View {
        let lines = lines.isEmpty ? period.lines : lines
        let highest = lines.last?.at ?? 1
        GeometryReader { box in
            let shown = Timeline.shown(timeline.length)
            let wide = max(1, (box.size.width - gutter) / CGFloat(shown)), tall = max(1, box.size.height - names)
            ZStack(alignment: .topLeading) {
                ForEach(lines, id: \.at) { line in
                    Theme.quiet.opacity(0.18)
                        .frame(height: 1)
                        .overlay(alignment: .bottomTrailing) {
                            Text(line.name).font(.caption).monospacedDigit().foregroundStyle(Theme.quiet).fixedSize().offset(y: -2)
                        }
                        .offset(y: tall * (1 - CGFloat(line.at) / CGFloat(highest)))
                        .transition(.opacity)
                }
                .opacity(period.empty.isEmpty ? 1 : 0)
                .accessibilityHidden(true)
                if !period.empty.isEmpty {
                    Text(period.empty)
                        .foregroundStyle(Theme.quiet)
                        .multilineTextAlignment(.center)
                        .frame(width: box.size.width, height: tall)
                }
                Theme.quiet.opacity(0.55).frame(height: 1).offset(y: tall)
                Bars(past: past, metric: metric, timeline: timeline, today: today, last: timeline.index(of: period.window) + period.bars.count - 1, highest: highest, wide: wide, tall: tall, names: names, start: $start, picked: $picked, isMoving: $isMoving, open: open)
                    .frame(width: box.size.width - gutter)
                    .id(wide)
            }
            .overlay(alignment: .topLeading) {
                if let picked { callout(picked, x: (CGFloat(picked - start) + 0.5) * wide, tall: tall, highest: highest, across: box.size.width) }
            }
        }
        .onChange(of: period.lines) { _, now in
            // Room for a taller bar at once, but only come down again when it all rests.
            if !isMoving || (now.last?.at ?? 0) > highest { fit(now) }
        }
        .onChange(of: isMoving) {
            guard !isMoving else { return }
            fit(period.lines)
            settle()
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Chart")
    }

    private func fit(_ next: [Period.Line]) { withAnimation(.snappy(duration: 0.35)) { lines = next } }

    /// Its words sit where the headline was, on a thin line up from the bar.
    private func callout(_ index: Int, x: CGFloat, tall: CGFloat, highest: Int, across: CGFloat) -> some View {
        let bar = past.filled(timeline.bar(index), metric, today)
        let top = tall * (1 - min(1, CGFloat(bar.value ?? 0) / CGFloat(highest)))
        return ZStack(alignment: .bottomLeading) {
            Callout(bar: bar, today: today) { open(bar) }
                .fixedSize()
                .alignmentGuide(.leading) { -min(max(x - $0.width / 2, 0), max(0, across - $0.width)) }
        }
        .frame(width: across, height: 0, alignment: .bottomLeading)
        .offset(y: -14)
        .background(alignment: .topLeading) {
            Theme.blue.opacity(0.7).frame(width: 1.5, height: max(0, top + 14)).offset(x: x - 0.75, y: -14).allowsHitTesting(false)
        }
        .transition(.opacity)
    }
}

/// The bars themselves. Only the ones on screen and a screen to each side are there.
private struct Bars: View {
    let past: Past
    let metric: Period.Metric
    let timeline: Timeline
    let today: Day
    /// The last one that counts, because some months are shorter than the screen.
    let last: Int
    let highest: Int
    let wide: CGFloat, tall: CGFloat, names: CGFloat
    @Binding var start: Int
    @Binding var picked: Int?
    @Binding var isMoving: Bool
    let open: (Period.Bar) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var position: ScrollPosition
    /// The first ones grow. The ones that slide in are already there.
    @State private var grows = true

    init(past: Past, metric: Period.Metric, timeline: Timeline, today: Day, last: Int, highest: Int, wide: CGFloat, tall: CGFloat, names: CGFloat, start: Binding<Int>, picked: Binding<Int?>, isMoving: Binding<Bool>, open: @escaping (Period.Bar) -> Void) {
        self.past = past
        self.metric = metric
        self.timeline = timeline
        self.today = today
        self.last = last
        self.highest = highest
        self.wide = wide
        self.tall = tall
        self.names = names
        self.open = open
        _start = start
        _picked = picked
        _isMoving = isMoving
        _position = State(initialValue: ScrollPosition(x: CGFloat(start.wrappedValue) * wide))
    }

    var body: some View {
        let shown = Timeline.shown(timeline.length)
        ScrollView(.horizontal) {
            ZStack(alignment: .topLeading) {
                ForEach(max(0, start - shown)..<min(timeline.count, start + 2 * shown), id: \.self) { index in
                    let bar = past.filled(timeline.bar(index), metric, today)
                    Column(
                        bar: bar, wide: wide, tall: tall, names: names,
                        share: min(1, CGFloat(bar.value ?? 0) / CGFloat(highest)),
                        isNamed: index >= start && index < start + shown,
                        isPicked: picked == index,
                        isFaint: picked.map { $0 != index } ?? (index > last && index < start + shown),
                        delay: grows && !reduceMotion && index >= start && index < start + shown ? Double(index - start) / Double(shown) * 0.2 : nil,
                        open: open
                    )
                    .equatable()
                    .offset(x: CGFloat(index) * wide)
                }
            }
            .frame(width: CGFloat(timeline.count) * wide, height: tall + names, alignment: .topLeading)
            .contentShape(Rectangle())
            .onTapGesture { read(at: $0.x, isTap: true) }
            .gesture(Hold { read(at: $0, isTap: false) })
        }
        .scrollPosition($position)
        .scrollTargetBehavior(Rest(timeline: timeline, wide: wide))
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
        // Only a name may run on a little at the right.
        .mask {
            VStack(spacing: 0) {
                Rectangle().frame(height: tall)
                Rectangle().padding(.trailing, -16)
            }
        }
        .onScrollGeometryChange(for: Int.self) { Int((($0.contentOffset.x + $0.contentInsets.leading) / wide).rounded()) } action: { _, now in
            start = min(max(now, 0), timeline.end)
        }
        .onScrollPhaseChange { _, phase in
            if phase == .interacting {
                grows = false
                picked = nil
            }
            isMoving = phase.isScrolling
        }
    }

    private func read(at x: CGFloat, isTap: Bool) {
        let index = min(max(Int(x / wide), 0), timeline.count - 1)
        let hasValue = past.filled(timeline.bar(index), metric, today).value != nil
        if isTap {
            picked = hasValue && picked != index ? index : nil
        } else if hasValue, index >= start, index < start + Timeline.shown(timeline.length) {
            picked = index
        }
    }
}

/// Where the bars come to rest. A flick goes to the next day, week or month. Dragged slowly,
/// they stay where they're left, unless that's almost where one starts.
private struct Rest: ScrollTargetBehavior {
    let timeline: Timeline
    let wide: CGFloat

    func updateTarget(_ target: inout ScrollTarget, context: TargetContext) {
        let shown = Timeline.shown(timeline.length)
        let from = Int((context.originalTarget.rect.minX / wide).rounded())
        var index = Int((target.rect.minX / wide).rounded())
        let isFlick = abs(context.velocity.dx) > 0.35
        if isFlick, let next = timeline.flick(from: from, isOn: context.velocity.dx > 0) {
            index = next
        } else if let edge = timeline.edge(near: index), abs(edge - index) * 12 <= shown {
            index = edge
        }
        target.rect.origin.x = CGFloat(min(max(index, 0), timeline.end)) * wide
    }
}

/// Holding a finger down, then sliding it. Apple's own recognizer leaves swipes to the bars.
private struct Hold: UIGestureRecognizerRepresentable {
    let at: (CGFloat) -> Void

    func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
        let hold = UILongPressGestureRecognizer()
        hold.minimumPressDuration = 0.25
        return hold
    }
    func handleUIGestureRecognizerAction(_ hold: UILongPressGestureRecognizer, context: Context) {
        if hold.state == .began || hold.state == .changed { at(context.converter.localLocation.x) }
    }
}

/// A bar and its name.
private struct Column: View, Equatable {
    let bar: Period.Bar
    let wide: CGFloat, tall: CGFloat, names: CGFloat
    /// How high, from 0 to 1.
    let share: CGFloat
    let isNamed: Bool, isPicked: Bool, isFaint: Bool
    let delay: Double?
    let open: (Period.Bar) -> Void

    static func == (a: Column, b: Column) -> Bool {
        a.bar == b.bar && a.wide == b.wide && a.tall == b.tall && a.share == b.share && a.isNamed == b.isNamed && a.isPicked == b.isPicked && a.isFaint == b.isFaint
    }

    var body: some View {
        let isNarrow = Timeline.shown(bar.length) > 12
        ZStack(alignment: .topLeading) {
            if bar.value != nil {
                BarShape(tall: tall, share: share, width: min(wide * (isNarrow ? 0.72 : 0.66), 44), delay: delay)
                    .frame(width: wide)
                    .opacity(isFaint ? 0.42 : 1)
                    .brightness(isPicked ? 0.12 : 0)
            }
            Text(bar.tick)
                .font(.caption)
                .fontWeight(isPicked ? .bold : .regular)
                .fixedSize()
                // Many narrow bars share a name, so it starts where they do.
                .frame(width: wide, height: names, alignment: isNarrow ? .leading : .center)
                .offset(y: tall)
                // Never half a name at the edge.
                .opacity(isNamed ? 1 : 0)
                .animation(.easeOut(duration: 0.15), value: isNamed)
        }
        .frame(width: wide, height: tall + names, alignment: .topLeading)
        .accessibilityElement()
        .accessibilityLabel(bar.name)
        .accessibilityValue("\(bar.figure) \(bar.unit)")
        .accessibilityAddTraits(bar.into != nil ? .isButton : [])
        .accessibilityAction { open(bar) }
        .accessibilityHidden(bar.value == nil)
    }
}

/// One bar. The taller it is, the brighter its top.
private struct BarShape: View {
    let tall: CGFloat, share: CGFloat, width: CGFloat
    /// Missing when it shouldn't move.
    let delay: Double?
    @State private var isUp = false

    var body: some View {
        let height = max(3, tall * share)
        LinearGradient(stops: [
            .init(color: Color(223, 230, 255), location: 0), .init(color: Color(157, 176, 255), location: 0.22),
            .init(color: Color(85, 112, 242), location: 0.58), .init(color: Color(47, 71, 200), location: 1),
        ], startPoint: .top, endPoint: .bottom)
        .frame(width: width, height: max(tall, 1))
        .frame(height: height, alignment: .bottom)
        .clipShape(.rect(topLeadingRadius: min(width * 0.25, 7), topTrailingRadius: min(width * 0.25, 7)))
        .scaleEffect(y: isUp || delay == nil ? 1 : 0, anchor: .bottom)
        .offset(y: tall - height)
        .onAppear {
            guard let delay else { return }
            withAnimation(.timingCurve(0.16, 1, 0.3, 1, duration: 0.62).delay(delay)) { isUp = true }
        }
    }
}
