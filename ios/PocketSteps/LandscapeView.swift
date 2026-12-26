import MetalKit
import SwiftUI

/// The landscape on screen. It rests when nothing moves, so it doesn't use battery.
struct LandscapeView: UIViewRepresentable {
    let frame: Landscape.Frame
    /// Steps per second. Zero brings you to a stop.
    let pace: Double
    let steps: Int
    /// Goes up each time a big wave should roll to the horizon.
    let rings: Int
    /// Runs when the wave gets there.
    let onArrive: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase

    func makeUIView(context: Context) -> LandscapeSurface { LandscapeSurface(rings: rings) }

    func updateUIView(_ surface: LandscapeSurface, context: Context) {
        surface.landscape.onArrive = onArrive
        surface.landscape.setFrame(frame)
        surface.landscape.setSteps(steps)
        surface.landscape.setPace(pace)
        surface.isStill = reduceMotion
        surface.isOnScreen = scenePhase == .active
        surface.ring(rings)
        surface.wake()
    }
}

final class LandscapeSurface: MTKView, MTKViewDelegate {
    let landscape = Landscape()
    var isStill = false
    /// iOS doesn't let apps draw while they're in the background.
    var isOnScreen = true
    private let renderer = LandscapeRenderer()
    private let haptics = UIImpactFeedbackGenerator(style: .light)
    private var rings: Int
    private var last: CFTimeInterval?

    init(rings: Int) {
        self.rings = rings
        super.init(frame: .zero, device: renderer?.device)
        colorPixelFormat = LandscapeRenderer.colorFormat
        depthStencilPixelFormat = LandscapeRenderer.depthFormat
        sampleCount = LandscapeRenderer.samples
        clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        isOpaque = false
        backgroundColor = .clear
        preferredFramesPerSecond = 60
        isPaused = true
        enableSetNeedsDisplay = false
        isAccessibilityElement = false
        delegate = self
    }

    @available(*, unavailable)
    required init(coder: NSCoder) { fatalError("Not used") }

    func ring(_ count: Int) {
        if count > rings, !isStill { landscape.ring() }
        rings = count
    }

    func wake() {
        guard isOnScreen else {
            isPaused = true
            last = nil
            return
        }
        if isStill {
            isPaused = true
            landscape.pose()
            draw()
        } else {
            isPaused = false
        }
    }

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {
        // Beyond double, nobody can see the difference but the battery still pays for it.
        if contentScaleFactor > 2 { contentScaleFactor = 2 }
        if isStill { DispatchQueue.main.async { self.wake() } }
    }

    func draw(in view: MTKView) {
        guard isOnScreen else { return }
        if !isStill {
            let now = CACurrentMediaTime()
            // Never try to catch up after a pause.
            let seconds = min(last.map { now - $0 } ?? 0, 0.05)
            last = now
            if landscape.advance(Float(seconds)) {
                isPaused = true
                last = nil
            }
        }
        guard let renderer, let pass = currentRenderPassDescriptor, let drawable = currentDrawable else { return }
        let size = drawableSize
        renderer.draw(landscape, into: pass, pixels: [Float(size.width), Float(size.height)]) { $0.present(drawable) }
    }

    // MARK: Touch

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        haptics.prepare()
        follow(touches)
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) { follow(touches) }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) { letGo(touches) }
    // For example when the phone locks.
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { letGo(touches) }

    private func follow(_ touches: Set<UITouch>) {
        guard !isStill, let touch = touches.first else { return }
        let point = touch.location(in: self)
        if landscape.touch(x: Float(point.x), y: Float(point.y), at: touch.timestamp) { wake() }
    }

    private func letGo(_ touches: Set<UITouch>) {
        guard landscape.isTouched, let touch = touches.first else { return }
        landscape.release(at: touch.timestamp)
        haptics.impactOccurred()
        wake()
    }
}
