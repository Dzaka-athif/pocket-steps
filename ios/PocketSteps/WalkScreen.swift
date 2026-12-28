import SwiftUI

/// Where the steps can be seen.
enum Viewer: Equatable {
    case none
    case looking(String)
    case connected(String)
    /// Something that won't fix itself.
    case problem(String)
}

/// Everything on the one screen, drawn from plain values.
struct WalkScreen: View {
    let steps: Int
    let today: Int?
    let startedAt: Date?
    let endedAt: Date?
    let isWalking: Bool
    /// This device can't count, so its steps are made up.
    let isPretend: Bool
    /// Steps per second.
    let pace: Double
    let viewer: Viewer
    let walkProblem: String?
    /// Opens Settings, when that's where the walk's problem is.
    let fixWalk: (() -> Void)?
    let pairingProblem: String?
    let toggleWalk: () -> Void
    /// Missing when there's nothing to disconnect.
    let forgetPage, forgetMac: (() -> Void)?
    let scan, showHistory: () -> Void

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
        // One big wave for every thousand steps, when a computer connects, and when a walk ends.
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
                    Text(needsPairing ? "See your steps on your computer" : isPretend ? "Try a pretend walk" : "Tap Start walk, then lock your phone")
                        .font(.system(size: 40, weight: .bold))
                        .tracking(-1.2)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Text(needsPairing
                        ? "Open \(Site.shared.address) there, then scan the code it shows."
                        : isPretend ? "This device can’t count steps. An iPhone can." : "If you lock it first, iOS pauses the app.")
                        .font(.title3)
                        .foregroundStyle(Theme.quiet)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 12)
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("\(isPretend ? "Pretend steps" : "Steps") \(isWalking ? "this walk" : "in your last walk")").fontWeight(.semibold)
                        if isWalking, pace > 0 { Text("Live").foregroundStyle(Theme.ember) }
                    }
                    .font(.title3)
                    .accessibilityHidden(true)
                    if isWalking, !isPretend, walkProblem == nil {
                        Text("You can lock your phone now.")
                            .font(.title3)
                            .foregroundStyle(Theme.quiet)
                    }
                    // The number itself is drawn behind the hills.
                    Color.clear
                        .frame(height: stand)
                        .anchorPreference(key: Places.self, value: .bounds) { Places.Spots(number: $0) }
                        .accessibilityElement()
                        .accessibilityLabel("\(steps) \(isPretend ? "pretend steps" : "steps") \(isWalking ? "this walk" : "in your last walk")")
                }
            }
            .padding(.top, startedAt == nil ? 20 : 8)
            .padding(.bottom, startedAt == nil ? 32 : 0)
            .allowsHitTesting(false)

            Color.clear
                .frame(maxWidth: .infinity, minHeight: 90, maxHeight: .infinity)
                .anchorPreference(key: Places.self, value: .bounds) { Places.Spots(ground: $0) }
                .allowsHitTesting(false)

            VStack(alignment: .leading, spacing: 20) {
                if let walkProblem { box(walkProblem, fix: fixWalk) }
                if let problem = pairingProblem ?? viewerProblem { box(problem) }
                if startedAt != nil { stats.allowsHitTesting(false) }
            }

            VStack(spacing: 12) {
                if needsPairing {
                    bigButton("Scan the code", icon: "qrcode.viewfinder", isOutlined: false, action: scan)
                }
                bigButton(isWalking ? "End walk" : isPretend ? "Start a pretend walk" : "Start walk", isOutlined: isWalking || needsPairing, action: toggleWalk)
            }
            .padding(.top, 20)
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
        HStack(spacing: 16) {
            if !isWalking {
                Menu {
                    Link("Help", destination: Site.shared.help)
                    Link("Privacy policy", destination: Site.shared.privacy)
                    if let forgetPage { Button("Disconnect the web page", role: .destructive, action: forgetPage) }
                    if let forgetMac { Button("Forget this Mac", role: .destructive, action: forgetMac) }
                } label: {
                    HStack(spacing: 5) {
                        Text(viewerText).multilineTextAlignment(.leading)
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                    }
                    .foregroundStyle(Theme.quiet)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            } else {
                Text(viewerText)
                    .foregroundStyle(Theme.quiet)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            // The big button does it until a computer is connected.
            if !needsPairing {
                Button(action: scan) {
                    Image(systemName: "qrcode.viewfinder")
                        .font(.title3)
                        .foregroundStyle(Theme.blue)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Scan the code on a computer")
            }
            Button(action: showHistory) {
                Text("History")
                    .foregroundStyle(Theme.blue)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .font(.subheadline)
        .frame(minHeight: 44)
    }

    /// Something that went wrong, and the way to fix it.
    private func box(_ problem: String, fix: (() -> Void)? = nil) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(problem).fixedSize(horizontal: false, vertical: true)
            if let fix {
                Button(action: fix) {
                    Text("Open Settings")
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.ink)
                        .padding(.horizontal, 20)
                        .frame(minHeight: 44)
                        .background(Theme.night, in: .capsule)
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .font(.callout)
        .foregroundStyle(Theme.night)
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ink, in: .rect(cornerRadius: 12))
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
        .fixedSize(horizontal: false, vertical: true)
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

    private func bigButton(_ name: String, icon: String? = nil, isOutlined: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                if let icon { Image(systemName: icon).accessibilityHidden(true) }
                Text(name)
            }
                .font(.title3.weight(.semibold))
                .foregroundStyle(isOutlined ? Theme.ink : Theme.night)
                .frame(maxWidth: .infinity, minHeight: 60)
                .background(isOutlined ? Theme.panel : Theme.ink, in: .capsule)
                .overlay(Capsule().strokeBorder(isOutlined ? Theme.edge : .clear, lineWidth: 1))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    /// Connecting a computer comes first, so Start walk steps back.
    private var needsPairing: Bool { viewer == .none && startedAt == nil }
    private var isConnected: Bool {
        if case .connected = viewer { true } else { false }
    }

    private var viewerProblem: String? {
        if case .problem(let reason) = viewer { reason } else { nil }
    }

    private var viewerText: String {
        switch viewer {
        case .none: "Not on your computer yet"
        case .looking(let text), .connected(let text): text
        case .problem: "Not connected"
        }
    }
}

/// Where the number stands and where the ground is, passed to the scene behind the words.
struct Places: PreferenceKey {
    struct Spots {
        var number, ground: Anchor<CGRect>?
    }
    static let defaultValue = Spots()
    static func reduce(value: inout Spots, nextValue: () -> Spots) {
        let next = nextValue()
        value = Spots(number: next.number ?? value.number, ground: next.ground ?? value.ground)
    }
}
