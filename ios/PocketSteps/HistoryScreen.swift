import SwiftUI

/// The past year: a day, week, month, half year or year of steps or workouts, standing on
/// the horizon. Slide a finger over the bars to read them, tap one to go into it.
/// Matches the History view in mac/public.
struct HistoryScreen: View {
    /// Missing until it has been read.
    let history: History?
    /// The count, while a walk is going on.
    let liveSteps: Int?
    /// Set while Health hasn't been asked for.
    let allowHealth: (() -> Void)?
    let close: () -> Void

    @State private var metric = Period.Metric.steps
    @State private var length = Period.Length.month
    @State private var day: Day
    /// Goes up when other bars appear, so they grow from the ground again.
    @State private var turn = 0
    /// Where the bars you went into were opened from.
    @State private var trail: [Place] = []
    private let today = Day(of: Date())
    private struct Place { var length: Period.Length, day: Day }
    /// Only for previews: a bar that's already being read.
    private let picked: Int?

    init(history: History?, liveSteps: Int?, allowHealth: (() -> Void)?, close: @escaping () -> Void, showing metric: Period.Metric = .steps, _ length: Period.Length = .month, picked: Int? = nil) {
        self.history = history
        self.liveSteps = liveSteps
        self.allowHealth = allowHealth
        self.close = close
        _metric = State(initialValue: metric)
        _length = State(initialValue: length)
        _day = State(initialValue: Day(of: Date()))
        self.picked = picked
    }

    var body: some View {
        let period = history.map { Period($0, metric, length, around: day, today: today) }
        VStack(alignment: .leading, spacing: 0) {
            top
            if let history, let period, !history.isEmpty {
                Choices(length: $length.onSet {
                    trail = []
                    // Choosing what's already chosen goes to now.
                    show($0, at: $0 == length ? today : min(period.last, today))
                })
                    .padding(.top, 8)
                Reading(period: period, length: length, turn: turn, picked: picked, back: trail.isEmpty ? nil : goBack) { by in
                    show(length, at: min(today, Period.step(length, from: day, by: by)))
                } open: { bar in
                    if let into = bar.into, let last = bar.last { open(into, at: min(last, today)) }
                }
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
            GeometryReader { full in scene(places, in: full) }.ignoresSafeArea()
        }
        .foregroundStyle(Theme.ink)
        .preferredColorScheme(.dark)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    /// Goes into a bar or a day, and remembers the way out.
    private func open(_ next: Period.Length, at last: Day) {
        trail.append(Place(length: length, day: day))
        show(next, at: last)
    }
    private func goBack() {
        if let place = trail.popLast() { show(place.length, at: place.day) }
    }
    private func show(_ next: Period.Length, at last: Day) {
        turn += 1
        withAnimation(.snappy(duration: 0.32)) {
            length = next
            day = last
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
        .id("\(day.number) \(length)")
    }

    private func figures(_ period: Period) -> some View {
        HStack(alignment: .top, spacing: 28) {
            ForEach(period.stats, id: \.name) { stat in
                if let day = stat.day {
                    Button { open(.day, at: day) } label: { figure(stat).contentShape(Rectangle()) }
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
                    : "Your steps and workouts stay on this iPhone and your Mac.")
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
    private func scene(_ places: Places.Spots, in full: GeometryProxy) -> some View {
        if let ground = places.ground.map({ full[$0] }) {
            // The hills and the sunrise grow with the steps being looked at.
            let steps = history.flatMap { Period($0, .steps, length, around: day, today: today).value } ?? 0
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

/// The headline and the bars. The finger's place is kept here, because working out a whole
/// period again for every move would make it stutter.
private struct Reading: View {
    let period: Period
    let length: Period.Length
    let turn: Int
    @State var picked: Int?
    let back: (() -> Void)?
    let page: (Int) -> Void
    let open: (Period.Bar) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            headline
            Chart(period: period, isGrown: turn, picked: $picked, open: open)
                .frame(minHeight: 110, maxHeight: .infinity)
                .padding(.top, 24)
        }
        .sensoryFeedback(.selection, trigger: picked) { _, now in now != nil }
        .onChange(of: turn) { picked = nil }
    }

    private var headline: some View {
        // The bars may have changed under the finger.
        let bar = picked.flatMap { period.bars.indices.contains($0) ? period.bars[$0] : nil }
        let when = bar.map { length == .day ? "\(period.title), \($0.name)" : $0.name } ?? period.title + period.since
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Figure(text: bar?.figure ?? period.figure)
                Spacer(minLength: 0)
                if let bar, bar.into != nil {
                    pill("Open") { open(bar) }.accessibilityLabel("Open \(bar.name)")
                }
            }
            .contentShape(Rectangle())
            .onTapGesture { picked = nil }
            HStack(alignment: .bottom, spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(bar?.unit ?? period.unit).fontWeight(.semibold)
                    Text(when).foregroundStyle(Theme.quiet)
                }
                .font(.callout)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                Spacer(minLength: 0)
                if let back {
                    pill("Back", go: back)
                }
                pager("Earlier", "chevron.left", isOn: period.canGoBack) { page(-1) }
                pager("Later", "chevron.right", isOn: period.canGoOn) { page(1) }
            }
        }
        .accessibilityElement(children: .contain)
    }

    private func pill(_ name: String, go: @escaping () -> Void) -> some View {
        Button(action: go) {
            Text(name)
                .font(.callout.weight(.medium))
                .padding(.horizontal, 16)
                .frame(minHeight: 44)
                .background(Theme.blue.opacity(0.13), in: .capsule)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    private func pager(_ name: String, _ icon: String, isOn: Bool, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            Image(systemName: icon)
                .font(.callout.weight(.semibold))
                .frame(width: 44, height: 44)
                .background(Theme.blue.opacity(0.13), in: .circle)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .opacity(isOn ? 1 : 0.35)
        .disabled(!isOn)
        .accessibilityLabel(name)
    }
}

/// The big figure, set like the count, with its units smaller: "17,129" or "4 h 20 min".
private struct Figure: View {
    let text: String
    @ScaledMetric(relativeTo: .largeTitle) private var size = 68.0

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
    let period: Period
    let isGrown: Int
    @Binding var picked: Int?
    let open: (Period.Bar) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var touchedAt: Date?
    /// The bar that was being read when the finger came down.
    @State private var before: Int?
    @GestureState private var isTouching = false
    private let names = 28.0 // the row under the bars
    private let gutter = 50.0 // the numbers beside them

    var body: some View {
        GeometryReader { box in
            let wide = (box.size.width - gutter) / CGFloat(period.bars.count), tall = box.size.height - names
            let highest = CGFloat(period.lines.last?.at ?? 1)
            ZStack(alignment: .topLeading) {
                if period.empty.isEmpty {
                    ForEach(period.lines, id: \.at) { line in
                        Theme.quiet.opacity(0.18)
                            .frame(height: 1)
                            .overlay(alignment: .bottomTrailing) {
                                Text(line.name).font(.caption).monospacedDigit().foregroundStyle(Theme.quiet).fixedSize().offset(y: -2)
                            }
                            .offset(y: tall * (1 - CGFloat(line.at) / highest))
                    }
                } else {
                    Text(period.empty)
                        .foregroundStyle(Theme.quiet)
                        .multilineTextAlignment(.center)
                        .frame(width: box.size.width, height: tall)
                }
                Theme.quiet.opacity(0.55).frame(height: 1).offset(y: tall)
                HStack(alignment: .top, spacing: 0) {
                    ForEach(Array(period.bars.enumerated()), id: \.offset) { index, bar in
                        column(bar, index, wide: wide, tall: tall, share: CGFloat(bar.value ?? 0) / highest)
                    }
                }
            }
            .contentShape(Rectangle())
            .gesture(touch(wide: wide))
            // iOS can take a touch away without ending it.
            .onChange(of: isTouching) { if !isTouching { touchedAt = nil } }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Chart")
    }

    private func column(_ bar: Period.Bar, _ index: Int, wide: CGFloat, tall: CGFloat, share: CGFloat) -> some View {
        let isPicked = picked == index
        let width = min(wide * (period.bars.count > 12 ? 0.72 : 0.66), 44)
        return ZStack(alignment: .top) {
            if bar.value != nil {
                BarShape(tall: tall, share: share, width: width, light: names + 20, delay: reduceMotion ? nil : Double(index) / Double(period.bars.count) * 0.2)
                    .id(isGrown)
                    .opacity(picked == nil || isPicked ? 1 : 0.42)
                    .brightness(isPicked ? 0.12 : 0)
            }
            Text(bar.tick)
                .font(.caption)
                .fontWeight(isPicked ? .bold : .regular)
                .fixedSize()
                // The first of many narrow bars starts at the edge, so its name does too.
                .frame(width: wide, height: names, alignment: index == 0 && period.bars.count > 12 ? .leading : .center)
                .offset(y: tall)
        }
        .frame(width: wide, height: tall + names, alignment: .top)
        .accessibilityElement()
        .accessibilityLabel(bar.name)
        .accessibilityValue(bar.value == nil ? "Nothing" : "\(bar.figure) \(bar.unit)")
        .accessibilityAddTraits(bar.into != nil && bar.value != nil ? .isButton : [])
        .accessibilityAction { if bar.value != nil { open(bar) } }
        .accessibilityHidden(bar.value == nil)
    }

    /// Sliding reads the bars, and the last one stays, with a button to open it. Tapping a
    /// wide bar opens it. Narrow ones are easy to miss, so those take a second tap.
    private func touch(wide: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($isTouching) { _, state, _ in state = true }
            .onChanged { finger in
                if touchedAt == nil {
                    touchedAt = finger.time
                    before = picked
                }
                let index = min(max(Int(finger.location.x / wide), 0), period.bars.count - 1)
                let next = period.bars[index].value == nil ? nil : index
                if next != picked { picked = next }
            }
            .onEnded { finger in
                let isTap = finger.time.timeIntervalSince(touchedAt ?? finger.time) < 0.3 && abs(finger.translation.width) < 10
                touchedAt = nil
                guard isTap, let index = picked, period.bars.indices.contains(index) else { return }
                let isSame = before == index
                if period.bars[index].into != nil, wide >= 22 || isSame {
                    open(period.bars[index])
                } else if isSame {
                    picked = nil
                }
            }
    }
}

/// One bar. The taller it is, the brighter its top, and it lights the ground at its feet.
private struct BarShape: View {
    let tall: CGFloat, share: CGFloat, width: CGFloat, light: CGFloat
    /// Missing when it shouldn't move.
    let delay: Double?
    @State private var isUp = false

    var body: some View {
        let height = max(3, tall * share)
        VStack(spacing: 0) {
            LinearGradient(stops: [
                .init(color: Color(223, 230, 255), location: 0), .init(color: Color(157, 176, 255), location: 0.22),
                .init(color: Color(85, 112, 242), location: 0.58), .init(color: Color(47, 71, 200), location: 1),
            ], startPoint: .top, endPoint: .bottom)
                .frame(width: width, height: max(tall, 1))
                .frame(height: height, alignment: .bottom)
                .clipShape(.rect(topLeadingRadius: min(width * 0.25, 7), topTrailingRadius: min(width * 0.25, 7)))
                .scaleEffect(y: isUp || delay == nil ? 1 : 0, anchor: .bottom)
            LinearGradient(colors: [Color(120, 146, 255, 0.4), .clear], startPoint: .top, endPoint: .bottom)
                .frame(width: width, height: light)
        }
        .offset(y: tall - height)
        .onAppear {
            guard let delay else { return }
            withAnimation(.timingCurve(0.16, 1, 0.3, 1, duration: 0.62).delay(delay)) { isUp = true }
        }
    }
}

private extension Binding {
    /// Runs something instead of only storing the value.
    func onSet(_ run: @escaping (Value) -> Void) -> Binding { Binding(get: { wrappedValue }, set: run) }
}
