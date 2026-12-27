import SwiftUI

/// Everything on the one screen, drawn from plain values.
struct WalkScreen: View {
    let steps: Int
    let today: Int?
    let startedAt: Date?
    let endedAt: Date?
    let isWalking: Bool
    /// Steps per second.
    let pace: Double
    let mac: MacLink.Status
    let walkProblem: String?
    let pairingProblem: String?
    let toggleWalk: () -> Void
    let forgetMac: () -> Void
    /// Set while the leaderboard could use older days from Health.
    let addHistory: (() -> Void)?

    @State private var rings = 0
    @State private var flashes = 0

    var body: some View {
        GeometryReader { screen in
            // Sized so "12,345" fits the width. The room it stands in stays the same
            // when it gets longer, so the horizon never jumps.
            let stand = min(screen.size.width * 0.32, screen.size.height * 0.2)
            layout(stand: stand)
                .backgroundPreferenceValue(Places.self) { places in
                    GeometryReader { full in
                        scene(places, in: full, size: stand * (count.count < 6 ? 1 : count.count == 6 ? 0.8 : 0.625))
                    }
                    .ignoresSafeArea()
                }
        }
        .foregroundStyle(Theme.ink)
        .preferredColorScheme(.dark)
        // One big wave for every thousand steps, when the Mac connects, and when a walk ends.
        .onChange(of: steps) { before, now in
            if isWalking, before > 0, now / 1000 > before / 1000 { rings += 1 }
        }
        .onChange(of: isWalking) { if !isWalking { rings += 1 } }
        .onChange(of: isConnected) { if isConnected, !isWalking { rings += 1 } }
    }

    private func layout(stand: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            header

            VStack(alignment: .leading, spacing: 0) {
                if startedAt == nil {
                    Text(needsPairing ? "Connect your Mac" : "Tap Start walk, then lock your phone")
                        .font(.system(size: 40, weight: .bold))
                        .tracking(-1.2)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Text(needsPairing
                        ? "Open Pocket Steps on your Mac, then point this iPhone's Camera at the code it shows."
                        : "If you lock it first, iOS pauses the app.")
                        .font(.title3)
                        .foregroundStyle(Theme.quiet)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 12)
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(isWalking ? "Steps this walk" : "Steps in your last walk").fontWeight(.semibold)
                        if isWalking, pace > 0 { Text("Live").foregroundStyle(Theme.ember) }
                    }
                    .font(.title3)
                    .accessibilityHidden(true)
                    if isWalking, walkProblem == nil {
                        Text("You can lock your phone now.")
                            .font(.title3)
                            .foregroundStyle(Theme.quiet)
                    }
                    // The number itself is drawn behind the hills.
                    Color.clear
                        .frame(height: stand)
                        .anchorPreference(key: Places.self, value: .bounds) { Places.Spots(number: $0) }
                        .accessibilityElement()
                        .accessibilityLabel("\(steps) steps \(isWalking ? "this walk" : "in your last walk")")
                }
            }
            .padding(.top, startedAt == nil ? 20 : 0)
            .padding(.bottom, startedAt == nil ? 32 : 0)
            .allowsHitTesting(false)

            Color.clear
                .frame(maxWidth: .infinity, minHeight: 90, maxHeight: .infinity)
                .anchorPreference(key: Places.self, value: .bounds) { Places.Spots(ground: $0) }
                .allowsHitTesting(false)

            VStack(alignment: .leading, spacing: 20) {
                ForEach([walkProblem, pairingProblem ?? macProblem].compactMap { $0 }, id: \.self) { problem in
                    Text(problem)
                        .font(.callout)
                        .foregroundStyle(Theme.night)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.ink, in: .rect(cornerRadius: 12))
                }
                if startedAt != nil { stats }
            }
            .allowsHitTesting(false)

            if let addHistory, !isWalking { historyOffer(addHistory).padding(.top, 20) }
            walkButton.padding(.top, 20)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    /// The sky, the number standing on the skyline, and the hills in front of its feet.
    @ViewBuilder
    private func scene(_ places: Places.Spots, in full: GeometryProxy, size: CGFloat) -> some View {
        if let ground = places.ground.map({ full[$0] }) {
            let number = places.number.map { full[$0] }
            let grown = Landscape.growth(steps: steps)
            let frame = Landscape.Frame(
                width: Float(full.size.width), height: Float(full.size.height), feet: Float(ground.minY),
                ceiling: Float(ground.minY - (number == nil ? 0 : size * 0.04)), end: Float(ground.maxY + 8)
            )
            ZStack(alignment: .topLeading) {
                Sky(horizon: CGFloat(frame.skyline(grown: grown)), dawn: Double(Landscape.warmth(grown: grown)), flashes: flashes)
                    .animation(.easeOut(duration: 1.5), value: steps)
                if let number {
                    Text(count)
                        .font(.system(size: size, weight: .heavy))
                        .italic()
                        .monospacedDigit()
                        .tracking(-0.04 * size)
                        .contentTransition(.numericText(value: Double(steps)))
                        .fixedSize()
                        // Trims the space fonts keep above and below, so it stands on the skyline.
                        .padding(.vertical, -0.0955 * size)
                        // A leading 1 has empty space on its left.
                        .padding(.leading, count.hasPrefix("1") ? -0.09 * size : -0.02 * size)
                        .frame(width: number.width, height: number.height, alignment: .bottomLeading)
                        .offset(x: number.minX, y: number.minY)
                        .animation(.snappy(duration: 0.45), value: steps)
                        .accessibilityHidden(true)
                }
                LandscapeView(frame: frame, pace: pace, steps: steps, rings: rings) { flashes += 1 }
                    .accessibilityHidden(true)
            }
        }
    }

    private var count: String { steps.formatted(.number) }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(macText)
                .foregroundStyle(Theme.quiet)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if mac != .unpaired, !isWalking {
                Button(action: forgetMac) {
                    Text("Forget Mac")
                        .foregroundStyle(Theme.blue)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .font(.subheadline)
        .frame(minHeight: 44)
    }

    private var stats: some View {
        HStack(alignment: .top, spacing: 24) {
            if isWalking, let startedAt {
                stat("Time") { Text(startedAt, style: .timer) }
                stat("Steps a minute") { Text(pace > 0 ? "\(Int((pace * 60).rounded()))" : "–") }
            }
            if !isWalking, let startedAt, let endedAt {
                let length = endedAt.timeIntervalSince(startedAt)
                stat("Time") { Text(Duration.seconds(length), format: .time(pattern: length < 3600 ? .minuteSecond : .hourMinuteSecond)) }
                if length >= 60 {
                    stat("Average a minute") { Text(Int((Double(steps) / length * 60).rounded()), format: .number) }
                }
            }
            if let today {
                stat("Today") { Text(today, format: .number) }
            }
        }
    }

    private func stat(_ name: String, @ViewBuilder value: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name)
                .font(.footnote)
                .foregroundStyle(Theme.quiet)
            value()
                .font(.title2.weight(.semibold).monospacedDigit())
        }
        .accessibilityElement(children: .combine)
    }

    private func historyOffer(_ add: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("The leaderboard only has your last 7 days.")
                .foregroundStyle(Theme.quiet)
                .fixedSize(horizontal: false, vertical: true)
            Button(action: add) {
                Text("Add this month and last month from Health")
                    .foregroundStyle(Theme.blue)
                    .multilineTextAlignment(.leading)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .font(.subheadline)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var walkButton: some View {
        Button(action: toggleWalk) {
            Text(isWalking ? "End walk" : "Start walk")
                .font(.title3.weight(.semibold))
                .foregroundStyle(isOutlined ? Theme.ink : Theme.night)
                .frame(maxWidth: .infinity, minHeight: 60)
                .background(isOutlined ? Theme.panel : Theme.ink, in: .capsule)
                .overlay(Capsule().strokeBorder(isOutlined ? Theme.edge : .clear, lineWidth: 1))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    /// Connecting the Mac comes first, so the button steps back.
    private var needsPairing: Bool { mac == .unpaired && startedAt == nil }
    private var isOutlined: Bool { isWalking || needsPairing }
    private var isConnected: Bool {
        if case .connected = mac { true } else { false }
    }

    /// Something about the Mac that won't fix itself.
    private var macProblem: String? {
        switch mac {
        case .failed(let reason), .refused(let reason): reason
        default: nil
        }
    }

    private var macText: String {
        switch mac {
        case .unpaired: "Not connected to a Mac yet"
        case .searching: "Looking for your Mac…"
        case .connected(let name): "Connected to \(name)"
        case .failed, .refused: "Not connected"
        }
    }
}

/// Where the number stands and where the ground is, passed to the scene behind the words.
private struct Places: PreferenceKey {
    struct Spots {
        var number, ground: Anchor<CGRect>?
    }
    static let defaultValue = Spots()
    static func reduce(value: inout Spots, nextValue: () -> Spots) {
        let next = nextValue()
        value = Spots(number: next.number ?? value.number, ground: next.ground ?? value.ground)
    }
}
