import SwiftUI

/// Light behind the hills. It warms up as the steps add up. Matches .sky in
/// mac/public/page.css.
struct Sky: View {
    /// Where the ground starts, in points from the top.
    let horizon: CGFloat
    /// Warmth of the light, 0 to 1.
    let dawn: Double
    /// Goes up each time a wave reaches the horizon and lights up the sky.
    let flashes: Int

    var body: some View {
        GeometryReader { screen in
            let long = max(screen.size.width, screen.size.height), tall = screen.size.height
            ZStack {
                Theme.night
                glow(0.9 * long, 0.48 * tall, in: screen.size, [
                    (Color(35, 72, 255, 0.6), 0), (Color(24, 54, 210, 0.36), 0.3), (Color(14, 32, 130, 0.16), 0.62), (Color(5, 7, 18, 0), 1),
                ])
                glow(0.62 * long, 0.24 * tall, in: screen.size, [
                    (Color(255, 104, 60, 0.9 * dawn), 0), (Color(255, 63, 36, 0.5 * dawn), 0.38), (Color(255, 63, 36, 0), 0.88),
                ])
                glow(0.38 * long, 0.09 * tall, in: screen.size, [
                    (blend((127, 155, 255, 1), (255, 201, 168, 1)), 0), (blend((100, 130, 255, 0.5), (255, 160, 120, 0.55)), 0.3),
                    (blend((70, 100, 255, 0.15), (255, 110, 80, 0.16)), 0.62), (blend((70, 100, 255, 0), (255, 110, 80, 0)), 1),
                ])
                // A little grain, or the dark blues show up as stripes.
                Grain.image.resizable(resizingMode: .tile)
                glow(0.7 * long, 0.34 * tall, in: screen.size, [
                    (blend((169, 188, 255, 1), (255, 210, 176, 1)), 0), (Color(120, 140, 255, 0.25), 0.4), (Color(120, 140, 255, 0), 0.85),
                ])
                .keyframeAnimator(initialValue: 0.0, trigger: flashes) { light, opacity in
                    light.opacity(opacity)
                } keyframes: { _ in
                    CubicKeyframe(1, duration: 0.29)
                    CubicKeyframe(0, duration: 1.3)
                }
            }
        }
        .accessibilityHidden(true)
    }

    private func glow(_ width: CGFloat, _ height: CGFloat, in screen: CGSize, _ stops: [(Color, CGFloat)]) -> some View {
        EllipticalGradient(stops: stops.map { .init(color: $0.0, location: $0.1) }, center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5)
            .frame(width: width * 2, height: height * 2)
            .position(x: screen.width / 2, y: horizon)
    }

    private typealias Parts = (red: Double, green: Double, blue: Double, alpha: Double)
    private func blend(_ blue: Parts, _ warm: Parts) -> Color {
        func mix(_ a: Double, _ b: Double) -> Double { a + (b - a) * dawn }
        return Color(mix(blue.red, warm.red), mix(blue.green, warm.green), mix(blue.blue, warm.blue), mix(blue.alpha, warm.alpha))
    }
}

private enum Grain {
    static let image: Image = {
        let side = 128
        var pixels: [UInt8] = []
        var random = SystemRandomNumberGenerator()
        for _ in 0..<side * side {
            let alpha = Double.random(in: 0...0.035, using: &random)
            pixels += [191, 204, 255].map { UInt8(Double($0) * alpha) } + [UInt8(255 * alpha)]
        }
        guard let data = CGDataProvider(data: Data(pixels) as CFData),
              let picture = CGImage(
                  width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: side * 4,
                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: .init(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                  provider: data, decode: nil, shouldInterpolate: false, intent: .defaultIntent
              ) else { return Image(systemName: "circle") }
        return Image(decorative: picture, scale: 2)
    }()
}
