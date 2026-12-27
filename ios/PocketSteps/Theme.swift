import SwiftUI

/// The app's colors, matching mac/public/page.css. It's a night scene, so
/// there's only a dark version.
enum Theme {
    static let night = Color(5, 7, 18)
    static let ink = Color(244, 246, 255)
    static let quiet = Color(169, 178, 214)
    static let blue = Color(143, 166, 255)
    static let ember = Color(255, 106, 66)
    static let edge = Color(42, 51, 87)
    static let panel = Color(12, 17, 38)
    static let thumb = Color(59, 75, 143)
}

extension Color {
    /// Each part from 0 to 255, and how solid it is from 0 to 1.
    init(_ red: Double, _ green: Double, _ blue: Double, _ alpha: Double = 1) {
        self.init(.sRGB, red: red / 255, green: green / 255, blue: blue / 255, opacity: alpha)
    }
}
