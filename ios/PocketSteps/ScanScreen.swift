import SwiftUI

/// The camera, filling the screen, with a frame that closes in on the code when it finds it.
struct ScanScreen: View {
    let found: (Pairing) -> Void
    let close: () -> Void

    @State private var camera = Camera()
    @Environment(\.scenePhase) private var phase
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var isStill

    var body: some View {
        ZStack {
            Color.black
            switch camera.state {
            case .starting, .running: finder
            case .denied:
                trouble("Pocket Steps can't use the camera", "Turn on Camera for Pocket Steps in Settings, then scan again.") {
                    if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
                }
            case .missing:
                trouble("The camera isn't available", "Close other apps that use it, then try again.")
            }
        }
        .ignoresSafeArea()
        .overlay(alignment: .topLeading) { closeButton }
        .foregroundStyle(Theme.ink)
        .preferredColorScheme(.dark)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .task { await camera.start() }
        .onDisappear { camera.stop() }
        // Never leaves the camera on in a pocket.
        .onChange(of: phase) { if phase == .background { close() } }
        .sensoryFeedback(.success, trigger: target != nil) { _, isFound in isFound }
        .task(id: camera.sighting) {
            switch camera.sighting {
            case .pairing(let pairing, _):
                // Long enough to see that it was the code that did it.
                try? await Task.sleep(for: .seconds(0.6))
                if !Task.isCancelled { found(pairing) }
            case .newer, .other: AccessibilityNotification.Announcement("\(title). \(help)").post()
            case nil: break
            }
        }
    }

    // MARK: Looking for the code

    private var finder: some View {
        GeometryReader { screen in
            let hole = hole(in: screen.size)
            ZStack(alignment: .topLeading) {
                CameraView(camera: camera)
                    .opacity(camera.state == .running ? 1 : 0)
                    .animation(.easeOut(duration: 0.3), value: camera.state)
                    .accessibilityHidden(true)
                Shade(hole: hole)
                    .fill(.black.opacity(0.55), style: FillStyle(eoFill: true))
                Corners(hole: hole)
                    .stroke(target == nil ? Theme.ink : Theme.ember, style: StrokeStyle(lineWidth: 5, lineCap: .round))
                words
                    .frame(width: screen.size.width - 48)
                    .position(x: screen.size.width / 2, y: resting(in: screen.size).maxY + 84)
            }
            .animation(isStill ? nil : .snappy(duration: 0.3), value: target)
        }
    }

    private var words: some View {
        VStack(spacing: 8) {
            Text(title).font(.title2.weight(.semibold))
            Text(help).font(.body).foregroundStyle(Theme.ink.opacity(0.8))
        }
        .multilineTextAlignment(.center)
        .shadow(color: .black.opacity(0.6), radius: 6)
        .frame(height: 120, alignment: .top)
        .accessibilityElement(children: .combine)
    }

    private var title: String {
        switch camera.sighting {
        case nil: "Scan the code on your computer"
        case .pairing: "Got it"
        case .newer: "This app is too old for that code"
        case .other: "That's not a Pocket Steps code"
        }
    }

    private var help: String {
        switch camera.sighting {
        case nil: "Open \(Site.shared.address) there to see it."
        case .pairing: "Connecting…"
        case .newer: "Update Pocket Steps, then scan it again."
        case .other: "Look for the one at \(Site.shared.address)."
        }
    }

    /// Where the code is, once it's found.
    private var target: CGRect? {
        if case .pairing(_, let place) = camera.sighting { place } else { nil }
    }

    private func resting(in size: CGSize) -> CGRect {
        let side = min(size.width * 0.7, size.height * 0.42)
        return CGRect(x: (size.width - side) / 2, y: size.height * 0.44 - side / 2, width: side, height: side)
    }

    private func hole(in size: CGSize) -> CGRect {
        guard let target, !target.isEmpty else { return resting(in: size) }
        return target.insetBy(dx: -14, dy: -14)
    }

    // MARK: Around it

    private func trouble(_ title: String, _ help: String, openSettings: (() -> Void)? = nil) -> some View {
        VStack(spacing: 12) {
            Text(title).font(.title2.weight(.semibold))
            Text(help).foregroundStyle(Theme.quiet)
            if let openSettings {
                Button(action: openSettings) {
                    Text("Open Settings")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.night)
                        .padding(.horizontal, 24)
                        .frame(minHeight: 50)
                        .background(Theme.ink, in: .capsule)
                }
                .buttonStyle(.plain)
                .padding(.top, 12)
            }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 32)
    }

    private var closeButton: some View {
        Button(action: close) {
            Image(systemName: "xmark")
                .font(.body.weight(.semibold))
                .frame(width: 44, height: 44)
                .background(.black.opacity(0.45), in: .circle)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close the camera")
        .padding(.leading, 16)
        .padding(.top, 8)
    }
}

/// Everything but the frame.
private struct Shade: Shape {
    var hole: CGRect
    var animatableData: CGRect.AnimatableData {
        get { hole.animatableData }
        set { hole.animatableData = newValue }
    }

    func path(in rect: CGRect) -> Path {
        var path = Path(rect)
        let round = min(28, hole.width / 3)
        path.addRoundedRect(in: hole, cornerSize: CGSize(width: round, height: round), style: .circular)
        return path
    }
}

/// The four corners of the frame.
private struct Corners: Shape {
    var hole: CGRect
    var animatableData: CGRect.AnimatableData {
        get { hole.animatableData }
        set { hole.animatableData = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let round = min(28, hole.width / 3), arm = max(0, min(26, hole.width / 2 - round - 8))
        var path = Path()
        for (x, y) in [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)] {
            let corner = CGPoint(x: x > 0 ? hole.minX : hole.maxX, y: y > 0 ? hole.minY : hole.maxY)
            path.move(to: CGPoint(x: corner.x, y: corner.y + y * (round + arm)))
            path.addLine(to: CGPoint(x: corner.x, y: corner.y + y * round))
            path.addArc(tangent1End: corner, tangent2End: CGPoint(x: corner.x + x * round, y: corner.y), radius: round)
            path.addLine(to: CGPoint(x: corner.x + x * (round + arm), y: corner.y))
        }
        return path
    }
}

/// What the camera sees.
private struct CameraView: UIViewRepresentable {
    let camera: Camera

    func makeUIView(context: Context) -> Holder { Holder(camera.preview) }
    func updateUIView(_ view: Holder, context: Context) {}

    final class Holder: UIView {
        private let preview: CALayer

        init(_ preview: CALayer) {
            self.preview = preview
            super.init(frame: .zero)
            layer.addSublayer(preview)
        }

        required init?(coder: NSCoder) { nil }

        override func layoutSubviews() {
            super.layoutSubviews()
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            preview.frame = bounds
            CATransaction.commit()
        }
    }
}
