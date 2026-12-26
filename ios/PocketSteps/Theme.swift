import SwiftUI

/// The app's colors, matching mac/public/page.css.
struct Theme {
    let paper, ink, quiet, blue: Color

    init(_ scheme: ColorScheme) {
        let dark = scheme == .dark
        func pick(_ light: UInt32, _ night: UInt32) -> Color { Color(hex: dark ? night : light) }
        paper = pick(0xFBFBFB, 0x0A1230)
        ink = pick(0x101218, 0xEEF1FF)
        quiet = pick(0x5F6370, 0x9AA6D0)
        blue = pick(0x1342FF, 0x8FA6FF)
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double(hex >> 16 & 0xFF) / 255,
            green: Double(hex >> 8 & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}
