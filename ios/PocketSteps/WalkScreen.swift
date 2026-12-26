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

    @Environment(\.colorScheme) private var scheme
    private var theme: Theme { Theme(scheme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                header

                Text(steps, format: .number)
                    .font(.system(size: 116, weight: .bold))
                    .italic()
                    .monospacedDigit()
                    .tracking(-4)
                    .lineLimit(1)
                    .minimumScaleFactor(0.4)
                    .fixedSize(horizontal: false, vertical: true)
                    .foregroundStyle(theme.blue)
                    .accessibilityLabel("\(steps) steps")
                    .padding(.top, 12)
                    // A leading 1 has empty space on its left.
                    .padding(.leading, "\(steps)".hasPrefix("1") ? -12 : 0)

                Text(caption)
                    .font(.title3)
                    .foregroundStyle(needsPairing ? theme.ink : theme.quiet)
                    .fixedSize(horizontal: false, vertical: true)

                if startedAt != nil {
                    stats.padding(.top, 24)
                }

                ForEach([walkProblem, pairingProblem ?? macProblem].compactMap { $0 }, id: \.self) { problem in
                    Text(problem)
                        .font(.callout)
                        .foregroundStyle(theme.paper)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(theme.ink, in: .rect(cornerRadius: 12))
                        .padding(.top, 20)
                }
            }
            .padding(.horizontal, 20)

            StepLine(pace: pace, color: theme.blue)
                .frame(maxWidth: .infinity, maxHeight: .infinity)

            walkButton
                .padding(.horizontal, 20)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .foregroundStyle(theme.ink)
        .padding(.vertical, 12)
        .background(theme.paper)
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(macText)
                .foregroundStyle(theme.quiet)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if mac != .unpaired, !isWalking {
                Button(action: forgetMac) {
                    Text("Forget Mac")
                        .foregroundStyle(theme.blue)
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
        HStack(alignment: .top, spacing: 28) {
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
                .foregroundStyle(theme.quiet)
            value()
                .font(.title2.weight(.semibold).monospacedDigit())
        }
        .accessibilityElement(children: .combine)
    }

    private var walkButton: some View {
        Button(action: toggleWalk) {
            Text(isWalking ? "End walk" : "Start walk")
                .font(.title3.weight(.semibold))
                .foregroundStyle(isOutlined ? theme.blue : theme.paper)
                .frame(maxWidth: .infinity, minHeight: 60)
                .background(isOutlined ? theme.paper : theme.blue, in: .capsule)
                .overlay(Capsule().strokeBorder(theme.blue, lineWidth: 2))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    /// Connecting the Mac comes first, so the button steps back.
    private var needsPairing: Bool { mac == .unpaired && startedAt == nil }
    private var isOutlined: Bool { isWalking || needsPairing }

    private var caption: String {
        if isWalking { return walkProblem == nil ? "steps this walk. You can lock your phone now." : "steps this walk" }
        if startedAt != nil { return "steps in your last walk" }
        if needsPairing { return "Open Pocket Steps on your Mac, then point this iPhone's Camera at the code it shows." }
        return "Tap Start walk before you lock your phone. Otherwise iOS pauses the app."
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
