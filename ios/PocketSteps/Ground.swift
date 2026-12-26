import Foundation

/// The surface of the landscape: a grid that can be pressed, pulled, struck, and
/// left to settle. Rows run into the distance. Matches mac/public/ground.js.
final class Ground {
    private static let spread: Float = 5 // how fast a ripple travels, in ground units per second
    private static let pullBack: Float = 11 // how hard the ground is drawn back to rest
    private static let damping: Float = 1.1
    private static let smoothing: Float = 0.0025 // takes out jagged ripples quickly
    private static let limit: Float = 4 // never throw the ground further than this
    // Always step by the same amount. Uneven steps feed energy in until it flies apart.
    private static let step: Float = 1.0 / 240

    /// Where a finger is holding the ground.
    struct Hold {
        var col, row, radius, lift: Float
    }

    let rows, cols: Int
    let rowGap, colGap: Float
    /// How far each point is from rest, and how fast it's moving.
    let lift, speed: UnsafeMutableBufferPointer<Float>
    private let push: UnsafeMutableBufferPointer<Float>
    private var owed: Float = 0

    init(rows: Int, cols: Int, rowGap: Float, colGap: Float) {
        (self.rows, self.cols, self.rowGap, self.colGap) = (rows, cols, rowGap, colGap)
        func empty() -> UnsafeMutableBufferPointer<Float> {
            let values = UnsafeMutableBufferPointer<Float>.allocate(capacity: rows * cols)
            values.initialize(repeating: 0)
            return values
        }
        (lift, speed, push) = (empty(), empty(), empty())
    }

    deinit {
        lift.deallocate()
        speed.deallocate()
        push.deallocate()
    }

    func advance(_ seconds: Float, hold: Hold?) {
        owed += seconds
        while owed >= Self.step {
            owed -= Self.step
            step(hold)
        }
    }

    /// Force is the speed given to the center, upwards if positive.
    func strike(col: Float, row: Float, radius: Float, force: Float) {
        around(col: col, row: row, radius: radius) { i, near in speed[i] += force * near }
    }

    /// Everything moves one row closer, and a flat row appears in the distance.
    func approach() {
        for values in [lift, speed] {
            for i in 0..<(rows - 1) * cols { values[i] = values[i + cols] }
            for i in (rows - 1) * cols..<rows * cols { values[i] = 0 }
        }
    }

    func flatten() {
        lift.update(repeating: 0)
        speed.update(repeating: 0)
    }

    var isResting: Bool { lift.allSatisfy { abs($0) < 0.004 } && speed.allSatisfy { abs($0) < 0.03 } }

    /// Runs `change` with each index near a point, and how close it is: 1 at the center.
    private func around(col: Float, row: Float, radius: Float, change: (Int, Float) -> Void) {
        let reachCols = Int((radius * 2.4 / colGap).rounded(.up)), reachRows = Int((radius * 2.4 / rowGap).rounded(.up))
        let firstRow = max(0, Int(row.rounded(.down)) - reachRows), lastRow = min(rows - 1, Int(row.rounded(.up)) + reachRows)
        let firstCol = max(0, Int(col.rounded(.down)) - reachCols), lastCol = min(cols - 1, Int(col.rounded(.up)) + reachCols)
        guard firstRow <= lastRow, firstCol <= lastCol else { return }
        for r in firstRow...lastRow {
            for c in firstCol...lastCol {
                let away = hypot((Float(c) - col) * colGap, (Float(r) - row) * rowGap) / radius
                change(r * cols + c, exp(-away * away))
            }
        }
    }

    private func step(_ hold: Hold?) {
        let across = (Self.spread / colGap) * (Self.spread / colGap)
        let along = (Self.spread / rowGap) * (Self.spread / rowGap)
        for r in 0..<rows {
            let near = r > 0 ? -cols : 0, far = r < rows - 1 ? cols : 0
            for c in 0..<cols {
                let i = r * cols + c
                let left = c > 0 ? i - 1 : i, right = c < cols - 1 ? i + 1 : i
                let bend = across * (lift[left] - 2 * lift[i] + lift[right]) + along * (lift[i + near] - 2 * lift[i] + lift[i + far])
                let drag = across * (speed[left] - 2 * speed[i] + speed[right]) + along * (speed[i + near] - 2 * speed[i] + speed[i + far])
                push[i] = bend + Self.smoothing * drag - Self.pullBack * lift[i] - Self.damping * speed[i]
            }
        }
        for i in 0..<rows * cols {
            speed[i] += push[i] * Self.step
            lift[i] = max(-Self.limit, min(Self.limit, lift[i] + speed[i] * Self.step))
        }
        guard let hold else { return }
        around(col: hold.col, row: hold.row, radius: hold.radius) { i, near in
            let grip = 0.16 * near
            lift[i] += (hold.lift * near - lift[i]) * grip
            speed[i] *= 1 - grip
        }
    }
}
