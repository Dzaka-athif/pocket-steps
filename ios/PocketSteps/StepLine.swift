import SwiftUI

/// The blue line. Each step sends one wave along it, and a finger can pluck
/// it like a string. The wave gives way wherever the line is disturbed. Matches mac/public/line.js.
struct StepLine: View {
    /// Steps per second. Zero lets the line settle flat.
    let pace: Double
    let color: Color

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var line = LineMotion()
    @State private var isPaused = true
    @State private var touches = 0
    @State private var plucks = 0
    /// Resets even when iOS cancels the touch, for example when the phone locks.
    @GestureState private var isTouching = false

    private struct Activity: Equatable {
        let isWalking: Bool
        let touches: Int
    }

    var body: some View {
        TimelineView(.animation(paused: isPaused || reduceMotion)) { timeline in
            Canvas { context, size in
                line.resize(to: size)
                if reduceMotion {
                    line.pose(pace: pace)
                } else {
                    line.advance(to: timeline.date, pace: pace)
                }
                context.stroke(line.path, with: .color(color), style: StrokeStyle(lineWidth: 6, lineJoin: .round))
            }
        }
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .updating($isTouching) { _, isTouching, _ in isTouching = true }
                .onChanged { drag in
                    guard !reduceMotion else { return }
                    if isPaused { isPaused = false }
                    if line.touch(drag.location, at: drag.time) { plucks += 1 }
                }
        )
        .onChange(of: isTouching) {
            guard !isTouching else { return }
            if line.release() { plucks += 1 }
            touches += 1
        }
        .sensoryFeedback(.impact(weight: .light), trigger: plucks)
        .task(id: Activity(isWalking: pace > 0, touches: touches)) {
            isPaused = false
            guard pace == 0 else { return }
            // Long enough for a pluck to die away.
            try? await Task.sleep(for: .seconds(7))
            if !Task.isCancelled, !line.isTouched { isPaused = true }
        }
        .accessibilityHidden(true)
    }
}

/// The line's shape. Drawing moves it forward in time, so it is a plain class
/// that SwiftUI doesn't watch.
private final class LineMotion {
    private static let gap = 6.0 // points between samples
    private static let wavelength = 220.0
    private static let tension = 900.0 // how fast a pluck travels, in points per second
    private static let pullBack = 40.0
    private static let damping = 2.0
    private static let smoothing = 40.0 // takes out jagged ripples quickly
    // Where the line is moved this far, it goes slack and stops carrying the wave.
    private static let slackAt = 14.0 // points
    private static let slacken = 18.0 // how quickly that happens, per second
    private static let tighten = 1.4 // how quickly the wave comes back
    // Always step by the same amount. Uneven steps feed energy into the line
    // until it flies off the screen.
    private static let step = 1.0 / 480
    private static let nudge = 3.0 // smaller moves are a shaking hand
    private static let flick = 500.0 // points per second; faster than this strikes instead of catching
    private static let strength = 1.5 // how much of a flick's speed the line takes on
    private static let lively = 40.0 // wave height when a walk starts
    private static let calm = 24.0 // wave height once it has been going for a while

    private var middle = 0.0
    private var offset: [Double] = []
    private var velocity: [Double] = []
    private var push: [Double] = []
    private var slack: [Double] = [] // 0 carries the wave in full, 1 not at all
    private var owed = 0.0
    private var travelled = 0.0
    private var speed = 0.0
    private var last: Date?
    private var finger: CGPoint?
    private var touchedAt = Date.distantPast
    private var struckAt = Date.distantPast
    private var isHeld = false
    private var liveliness = 1.0
    private var livelyUntil = Date.distantPast

    var isTouched: Bool { finger != nil }

    var path: Path {
        var path = Path()
        path.addLines(offset.indices.map { i in
            let x = Double(i) * Self.gap
            return CGPoint(x: x, y: middle + wave(x) + offset[i])
        })
        return path
    }

    func resize(to size: CGSize) {
        middle = size.height / 2
        let count = Int((size.width / Self.gap).rounded(.up)) + 1
        guard count != offset.count else { return }
        offset = Array(repeating: 0, count: count)
        velocity = offset
        push = offset
        slack = offset
    }

    /// A still picture for Reduce Motion: a wave means you're moving.
    func pose(pace: Double) {
        speed = pace
        liveliness = 0
    }

    func advance(to now: Date, pace: Double) {
        let seconds = min(max(last.map { now.timeIntervalSince($0) } ?? 0, 0), 0.05)
        last = now
        if speed == 0, pace > 0 { livelyUntil = now.addingTimeInterval(10) }
        speed += (min(pace, 4) - speed) * min(1, seconds * 4)
        let isLively = now < livelyUntil
        liveliness += ((isLively ? 1 : 0) - liveliness) * min(1, seconds * (isLively ? 4 : 1))
        if pace == 0, speed < 0.02 { speed = 0 }
        travelled += speed * seconds
        owed += seconds
        while owed >= Self.step {
            owed -= Self.step
            vibrate()
        }
    }

    /// Returns true when the line slips off the finger or is struck.
    func touch(_ point: CGPoint, at now: Date) -> Bool {
        guard !offset.isEmpty else { return false }
        guard let before = finger else {
            finger = point
            touchedAt = now
            isHeld = abs(reach(of: point) - offset[nearest(point.x)]) < 32
            return false
        }
        let moved = point.y - before.y
        guard hypot(point.x - before.x, moved) >= Self.nudge else { return false }
        // Resting first doesn't make the move that follows any slower.
        let speed = hypot(point.x - before.x, moved) / min(max(now.timeIntervalSince(touchedAt), 0.001), 0.04)
        // Both ends are compared with the line as it is now, so a wave passing a
        // finger that isn't moving never counts as crossing it.
        let hasCrossed = isBelow(before) != isBelow(point)
        finger = point
        touchedAt = now
        let isTooFar = abs(reach(of: point)) > room
        if isHeld {
            if isTooFar { isHeld = false }
            return isTooFar
        }
        // One pass strikes once, even if the line swings back into it.
        guard hasCrossed, now.timeIntervalSince(struckAt) > 0.2 else { return false }
        if speed >= Self.flick {
            struckAt = now
            strike(at: point.x, force: (moved < 0 ? -1 : 1) * min(max(speed * Self.strength, 700), 2400) * room / 110)
            return true
        }
        isHeld = !isTooFar
        return false
    }

    /// Returns true when a held line was let go.
    func release() -> Bool {
        defer { finger = nil; isHeld = false }
        return isHeld
    }

    private var room: Double { min(max(middle - 6, 0), 110) }

    private func isBelow(_ point: CGPoint) -> Bool { reach(of: point) > offset[nearest(point.x)] }

    private func wave(_ x: Double) -> Double {
        let carried = slack.isEmpty ? 1 : 1 - slack[nearest(x)]
        return carried * min(middle * 0.6, Self.calm + (Self.lively - Self.calm) * liveliness) * min(1, speed / 1.2) * sin((x / Self.wavelength + travelled) * 2 * .pi)
    }

    /// How far a point is from where the line would be if left alone.
    private func reach(of point: CGPoint) -> Double { point.y - middle - wave(point.x) }

    private func nearest(_ x: Double) -> Int {
        max(0, min(offset.count - 1, Int((x / Self.gap).rounded())))
    }

    private func strike(at x: Double, force: Double) {
        for i in velocity.indices {
            let away = (Double(i) * Self.gap - x) / 45
            velocity[i] += force * exp(-away * away)
        }
    }

    private func vibrate() {
        let end = offset.count - 1
        guard end > 0 else { return }
        let pull = (Self.tension / Self.gap) * (Self.tension / Self.gap)
        for i in 0...end {
            let before = max(0, i - 1), after = min(end, i + 1)
            let bend = offset[before] - 2 * offset[i] + offset[after]
            let shear = velocity[before] - 2 * velocity[i] + velocity[after]
            push[i] = pull * bend + Self.smoothing * shear - Self.pullBack * offset[i] - Self.damping * velocity[i]
        }
        for i in 0...end {
            velocity[i] += push[i] * Self.step
            offset[i] += velocity[i] * Self.step
            let loose = min(1, abs(offset[i]) / Self.slackAt)
            slack[i] += (loose - slack[i]) * (loose > slack[i] ? Self.slacken : Self.tighten) * Self.step
        }
        guard isHeld, let finger else { return }
        // Rounded like a fingertip.
        let center = nearest(finger.x), reach = reach(of: finger)
        for i in max(0, center - 4)...min(end, center + 4) {
            let away = (Double(i) * Self.gap - finger.x) / 24
            offset[i] += (reach * (1 - 0.07 * away * away) - offset[i]) * 0.2
            velocity[i] = 0
        }
    }
}
