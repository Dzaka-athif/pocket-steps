import Foundation

/// The landscape. You move forward over it as you walk, each step lands on it,
/// and a finger can press, pull and strike it. The hills grow with the walk.
/// Matches mac/public/landscape.js. Drawing is in LandscapeRenderer.
final class Landscape {
    static let rows = 70
    static let floats = 7 // values for each corner sent to the graphics chip
    private static let rowGap: Float = 0.43 // ground units between lines
    private static let near: Float = 7.6 // distance to the first line
    private static let eye: Float = 4 // eye height
    private static let stride: Float = 0.42 // ground covered by one step
    private static let lively = 10.0 // seconds of brightness when a walk starts, then calmer
    private static let nudge: Float = 3 // smaller moves are a shaking hand
    private static let tap = 0.25

    /// Where everything on screen is, in points.
    struct Frame: Equatable {
        var width: Float = 0
        var height: Float = 0
        /// The bottom of the number, which stands on the skyline.
        var feet: Float = 0
        /// Hills and waves never go above this, so the number stays readable.
        var ceiling: Float = 0
        /// The ground has faded out completely by here.
        var end: Float = 0

        /// Room between the number and the valley, which the peaks grow into.
        private var drop: Float { min(max((height - feet) * 0.14, 8), 78) }
        /// The valley sinks as the walk goes on, which leaves the peaks room to stand up.
        func skyline(grown: Float) -> Float { feet + drop * (0.12 + 0.88 * grown) }
    }

    /// How far the hills have grown, 0 to 1.
    static func growth(steps: Int) -> Float { 1 - exp(-Float(steps) / 6000) }
    /// Warmth of the light behind them, 0 to 1.
    static func warmth(grown: Float) -> Float { min(max((grown - 0.2) * 1.3, 0), 1) }

    private(set) var frame = Frame()
    private(set) var across = 0 // points drawn along each line
    private(set) var bright: Float = 0.2
    private(set) var grown: Float = 0
    /// Where the milestone's band of light is, 0 near to 1 far.
    var sweep: Float { wave.map { $0 / (Float(Self.rows) * Self.rowGap) } ?? -9 }
    var warm: Float { Self.warmth(grown: grown) }
    /// Runs when a milestone's band of light reaches the horizon.
    var onArrive: () -> Void = {}

    private var ground: Ground?
    private var base: [Float] = [] // resting height of every point, 0 to 1
    private var heights: [Float] = [] // screen y of each drawn point
    private var horizon: Float = 0
    private var scale: Float = 1 // points per ground unit, at distance 1
    private var wide: Float = 6
    private var first = 0 // which line of the world is nearest
    private var crossed: Float = 0 // how far we are towards the next one, 0 to 1
    private var speed: Float = 0 // steps per second, eased towards target
    private var target: Float = 0
    private var clock = 0.0
    private var livelyUntil = 0.0
    private var growTo: Float = 0
    private var rise: Float = 0 // the hills come up from flat when the app opens
    private var paces: Float = 0 // counts steps, so each one lands
    private var wave: Float?
    private var finger: Finger?

    private struct Finger {
        var x, y, z: Float
        var touchedAt: Double
        var moved: Float = 0
    }

    // MARK: What the walk is doing

    /// Steps per second. Zero brings you to a stop.
    func setPace(_ pace: Double) {
        let next = Float(min(pace, 4))
        if target == 0, next > 0 { livelyUntil = clock + Self.lively }
        target = next
    }

    /// The hills grow and warm with the count.
    func setSteps(_ steps: Int) { growTo = Self.growth(steps: steps) }

    /// One big wave to the horizon.
    func ring() { wave = 0 }

    func setFrame(_ next: Frame) {
        guard next != frame, next.width > 0, next.height > 0 else { return }
        frame = next
        aim()
        let farthest = Self.near + Float(Self.rows) * Self.rowGap
        let widest = (next.width + 60) * farthest / scale
        wide = min(max(widest / 11, 1.8), 6.5)
        let colGap = max(0.16, widest / 190)
        let cols = Int((widest * 1.12 / colGap).rounded(.up)) + 6
        across = min(max(Int(next.width / 4), 120), 220)
        heights = Array(repeating: 0, count: Self.rows * across)
        if ground == nil || ground?.cols != cols || ground?.colGap != colGap {
            ground = Ground(rows: Self.rows, cols: cols, rowGap: Self.rowGap, colGap: colGap)
            base = Array(repeating: 0, count: Self.rows * cols)
            for row in 0..<Self.rows { fill(row) }
        }
    }

    /// A still picture, for Reduce Motion.
    func pose() {
        finger = nil
        wave = nil
        speed = target
        rise = 1
        grown = growTo
        bright = target > 0 ? 0.8 : 0.3
        ground?.flatten()
        aim()
    }

    // MARK: Moving forward in time

    /// Returns true once nothing is moving any more.
    func advance(_ seconds: Float) -> Bool {
        guard let ground else { return true }
        clock += Double(seconds)
        func ease(_ from: Float, _ to: Float, _ rate: Float) -> Float {
            let next = from + (to - from) * min(1, seconds * rate)
            return abs(to - next) < 0.002 ? to : next
        }
        let isMoving = target > 0, isLively = isMoving && clock < livelyUntil
        let brightTo: Float = isMoving ? (isLively ? 1 : 0.66) : 0.3
        speed = ease(speed, target, 3)
        bright = ease(bright, brightTo, isLively ? 3 : 0.8)
        rise = ease(rise, 1, 2.2)
        if grown != growTo {
            grown = ease(grown, growTo, 1.6)
            aim()
        }
        if speed > 0 { walk(seconds, on: ground) }
        if let from = wave {
            // One push for each line it crosses, so it's the same on every screen.
            let to = from + seconds * 17 // rolls to the horizon in under two seconds
            let last = min(Self.rows, Int(to / Self.rowGap))
            for row in Int(from / Self.rowGap)..<max(last, Int(from / Self.rowGap)) {
                for c in 0..<ground.cols { ground.speed[row * ground.cols + c] += 2.6 * (1 - 0.7 * Float(row) / Float(Self.rows)) }
            }
            wave = last == Self.rows ? nil : to
            if last == Self.rows { onArrive() }
        }
        ground.advance(seconds, hold: finger.map { hold($0, on: ground) })
        return !isMoving && speed == 0 && rise == 1 && grown == growTo && bright == brightTo && finger == nil && wave == nil && ground.isResting
    }

    private func walk(_ seconds: Float, on ground: Ground) {
        crossed += speed * Self.stride * seconds / Self.rowGap
        while crossed >= 1 {
            crossed -= 1
            first += 1
            base.removeFirst(ground.cols)
            base.append(contentsOf: repeatElement(0, count: ground.cols))
            fill(Self.rows - 1)
            ground.approach()
        }
        let before = paces.rounded(.down)
        paces += speed * seconds
        guard paces.rounded(.down) > before else { return }
        // Left, right, left, right: each step presses the ground just ahead.
        let foot: Float = paces.rounded(.down).truncatingRemainder(dividingBy: 2) == 0 ? -1 : 1
        let z = Self.near + 5
        let x = frame.width / 2 + foot * min(max(frame.width * 0.1, 34), 110) * (Self.near / z)
        ground.strike(col: column(at: x, z), row: (z - Self.near) / Self.rowGap + crossed, radius: 0.6, force: -5.5 * (0.45 + 0.55 * bright))
    }

    // MARK: Touch

    /// Returns false when the finger landed on the sky.
    func touch(x: Float, y: Float, at time: Double) -> Bool {
        if var held = finger {
            let far = hypot(x - held.x, y - held.y)
            guard far >= Self.nudge else { return true }
            (held.x, held.y) = (x, y)
            held.moved += far
            finger = held
            return true
        }
        guard let spot = hit(x, y) else { return false }
        // Starts from where the ground is, so catching it never makes it jump.
        finger = Finger(x: x, y: y, z: spot.z, touchedAt: time)
        return true
    }

    /// A quick touch dents the ground. Anything longer lets it go.
    func release(at time: Double) {
        if let held = finger, held.moved < 6, time - held.touchedAt < Self.tap, let spot = hit(held.x, held.y) {
            ground?.strike(col: spot.col, row: spot.row, radius: 0.5 + spot.z * 0.05, force: -16)
        }
        finger = nil
    }

    var isTouched: Bool { finger != nil }

    /// The nearest bit of ground covering this spot on screen, or nil for sky.
    private func hit(_ x: Float, _ y: Float) -> (row: Float, col: Float, z: Float)? {
        guard let ground else { return nil }
        for row in 1..<Self.rows - 6 {
            let here = measure(row, x, on: ground)
            if here.y <= y { return (Float(row), here.col, here.z) }
        }
        return nil
    }

    private func hold(_ finger: Finger, on ground: Ground) -> Ground.Hold {
        let row = min(max((finger.z - Self.near) / Self.rowGap + crossed, 1), Float(Self.rows - 2))
        let here = measure(Int(row.rounded()), finger.x, on: ground)
        let wanted = here.lift + (here.y - finger.y) * finger.z / scale
        return .init(col: column(at: finger.x, finger.z), row: row, radius: 0.5 + finger.z * 0.055, lift: min(max(wanted, -2.2), 3.2))
    }

    private func measure(_ row: Int, _ x: Float, on ground: Ground) -> (z: Float, col: Float, lift: Float, y: Float) {
        let z = distance(row)
        let col = min(max(column(at: x, z), 1), Float(ground.cols) - 3.001)
        let i = row * ground.cols + Int(col), t = col - col.rounded(.down)
        let lift = Self.sample(ground.lift, i, t)
        let y = base.withUnsafeBufferPointer { place(rest: Self.sample($0, i, t), lift: lift, z, tall: amplitude * nearby(z)) }
        return (z, col, lift, y)
    }

    // MARK: Shape

    private func aim() {
        let farthest = Self.near + Float(Self.rows) * Self.rowGap
        horizon = (frame.skyline(grown: grown) - frame.height * Self.near / farthest) / (1 - Self.near / farthest)
        scale = max(60, frame.height - horizon) * Self.near / Self.eye
    }

    private var amplitude: Float { (0.9 + (1.55 + 0.31 * (wide - 1.8)) * grown) * rise * (2 - rise) }
    /// Hills sink a little as they reach you, or one would block the view.
    private func nearby(_ z: Float) -> Float { 0.4 + 0.6 * smooth(min(max((z - Self.near) / 6, 0), 1)) }
    private func distance(_ row: Int) -> Float { Self.near + (Float(row) - crossed) * Self.rowGap }
    private func column(at x: Float, _ z: Float) -> Float {
        guard let ground else { return 0 }
        return (x - frame.width / 2) * z / scale / ground.colGap + Float(ground.cols - 1) / 2
    }

    private func fill(_ row: Int) {
        guard let ground else { return }
        let z = Float(first + row) * Self.rowGap
        for c in 0..<ground.cols {
            base[row * ground.cols + c] = hill((Float(c) - Float(ground.cols - 1) / 2) * ground.colGap, z, wide)
        }
    }

    private func place(rest: Float, lift: Float, _ z: Float, tall: Float) -> Float {
        let y = horizon + scale * (Self.eye - rest * tall - lift) / z
        // Slows down smoothly as it nears the top, so the ground never hides the number.
        let top = frame.ceiling
        return y > top + 14 ? y : top + 14 * exp((y - top - 14) / 14)
    }

    /// Smooth height between grid points, so near lines never look faceted.
    @inline(__always)
    private static func sample(_ values: UnsafeMutableBufferPointer<Float>, _ i: Int, _ t: Float) -> Float {
        sample(UnsafeBufferPointer(values), i, t)
    }
    @inline(__always)
    private static func sample(_ values: UnsafeBufferPointer<Float>, _ i: Int, _ t: Float) -> Float {
        let a = values[i - 1], b = values[i], c = values[i + 1], d = values[i + 2]
        let cube = 3 * (b - c) + d - a
        let square = 2 * a - 5 * b + 4 * c - d + t * cube
        return b + 0.5 * t * (c - a + t * square)
    }

    /// Writes the shaded ground, then the lines on top, each point as
    /// x, y, depth, height, heat, slope (or how much to thin the line out), side.
    func build(surface: UnsafeMutablePointer<Float>, lines: UnsafeMutablePointer<Float>) {
        guard let ground else { return }
        let gap = (frame.width + 40) / Float(across - 1), tall = amplitude
        base.withUnsafeBufferPointer { base in
            heights.withUnsafeMutableBufferPointer { heights in
                for r in 0..<Self.rows {
                    let z = distance(r)
                    let deep = min(max((Float(r) - crossed + 1) / Float(Self.rows + 1), 0), 1)
                    let thick = min(max(13 / z, 0.5), 1.8) * 4 // most of it is halo
                    let thinned: Float = (first + r) % 2 == 0 ? 0 : 0.8 // every other line gives way in the distance
                    let start = column(at: -20, z), stride = gap * z / scale / ground.colGap, high = tall * nearby(z)
                    for i in 0..<across {
                        let col = min(max(start + Float(i) * stride, 1), Float(ground.cols) - 3.001)
                        let g = r * ground.cols + Int(col), t = col - col.rounded(.down)
                        let rest = Self.sample(base, g, t), lift = Self.sample(ground.lift, g, t)
                        let pace = ground.speed[g] + (ground.speed[g + 1] - ground.speed[g]) * t
                        let p = r * across + i, s = p * Self.floats
                        heights[p] = place(rest: rest, lift: lift, z, tall: high)
                        surface[s] = -20 + Float(i) * gap
                        surface[s + 1] = heights[p]
                        surface[s + 2] = deep
                        surface[s + 3] = min(max(rest * (0.55 + 0.6 * grown) * 1.15 + max(0, lift) * 0.12, 0), 1.2)
                        // Counts height and speed together, so the glow fades once and never flickers.
                        surface[s + 4] = 0.42 * (lift * lift + pace * pace / 11).squareRoot()
                        surface[s + 6] = 0
                    }
                    for i in 0..<across {
                        let p = r * across + i, s = p * Self.floats
                        let from = max(0, i - 1), to = min(across - 1, i + 1)
                        let slope = (heights[r * across + to] - heights[r * across + from]) / (Float(to - from) * gap)
                        surface[s + 5] = -slope
                        let long = (1 + slope * slope).squareRoot()
                        for side in 0..<2 {
                            let l = (p * 2 + side) * Self.floats, out = side == 0 ? -thick : thick
                            lines[l] = surface[s] - slope / long * out
                            lines[l + 1] = surface[s + 1] + out / long
                            lines[l + 2] = deep - 0.8 / Float(Self.rows)
                            lines[l + 3] = surface[s + 3]
                            lines[l + 4] = surface[s + 4]
                            lines[l + 5] = thinned
                            lines[l + 6] = side == 0 ? -1 : 1
                        }
                    }
                }
            }
        }
        // The nearest ground carries on below the screen.
        for i in 0..<across {
            let s = i * Self.floats
            surface[s + 1] = frame.height + 20
            for value in 3..<6 { surface[s + value] = 0 }
        }
    }
}

// MARK: The hills

private func smooth(_ t: Float) -> Float { t * t * (3 - 2 * t) }

private func hash(_ x: Float, _ z: Float) -> Float {
    let n = sin(Double(x) * 127.1 + Double(z) * 311.7) * 43758.5453
    return Float(n - n.rounded(.down))
}

private func noise(_ x: Float, _ z: Float) -> Float {
    let cx = x.rounded(.down), cz = z.rounded(.down)
    let u = smooth(x - cx), v = smooth(z - cz)
    let near = hash(cx, cz) + (hash(cx + 1, cz) - hash(cx, cz)) * u
    let far = hash(cx, cz + 1) + (hash(cx + 1, cz + 1) - hash(cx, cz + 1)) * u
    return near + (far - near) * v
}

/// Rounded at the very top, so peaks don't show a crease.
private func ridge(_ x: Float, _ z: Float) -> Float {
    let n = 2 * noise(x, z) - 1
    return 1.08 - (n * n + 0.012).squareRoot()
}

/// Height from 0 to about 1. A low path winds through, so there's a way forward.
/// `wide` is how far the path's banks spread, which depends on the screen.
private func hill(_ x: Float, _ z: Float, _ wide: Float) -> Float {
    let path = wide * (0.24 * sin(z * 0.11) + 0.12 * sin(z * 0.23 + 2))
    let banks = smooth(min(max(abs(x - path) / (wide * 1.1), 0), 1))
    // Narrow screens see less ground, so their hills stand closer together.
    let often = 0.17 + 0.028 * (6.5 - wide)
    let big = ridge(x * often, z * 0.17 + 40), middling = ridge(x * 0.41 + 9, z * 0.41), small = noise(x * 1.1, z * 1.1)
    return banks * (0.62 * big * big + 0.28 * middling + 0.1 * small) + 0.09 * noise(x * 0.45 + 70, z * 0.45)
}
