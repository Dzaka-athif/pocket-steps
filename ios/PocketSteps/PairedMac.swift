import CryptoKit
import Foundation

/// The Mac this iPhone sends steps to, and the secret that proves it may.
struct PairedMac: Codable, Equatable, Sendable {
    let name: String
    /// Where the Mac was when it was paired, like "192.168.1.20:4748". Used when
    /// it can't be found automatically. Empty if that wasn't a home network address.
    let address: String
    /// SHA-256 of the Mac's certificate. Nothing is sent to a Mac that doesn't match.
    let fingerprint: Data
    let secret: String

    /// Picks out this Mac on the network. The fingerprint still decides.
    var shortID: String { String(fingerprint.base64URL.prefix(16)) }
}

/// What a scanned code leads to.
enum Pairing: Equatable, Sendable {
    /// A web page, and the random secret it shows.
    case page(Data)
    case mac(PairingCode)

    init?(link: URL) {
        let items = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems
        if link.scheme == "pocketsteps", link.host() == "pair", items?.first(where: { $0.name == "v" })?.value == "2" {
            guard let code = items?.first(where: { $0.name == "k" })?.value.flatMap({ Data(base64URL: $0) }), code.count == 32 else { return nil }
            self = .page(code)
        } else {
            guard let code = PairingCode(link: link) else { return nil }
            self = .mac(code)
        }
    }

    var question: String {
        switch self {
        case .page: "Show your steps on this web page?"
        case .mac(let code): "Send your steps to \(code.mac.name)?"
        }
    }
}

/// What the QR code on the Mac says.
struct PairingCode: Equatable, Sendable {
    let mac: PairedMac
    /// Works once, for a few minutes.
    let code: String

    init?(link: URL) {
        guard link.scheme == "pocketsteps", link.host() == "pair",
              let items = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems
        else { return nil }
        func value(_ name: String) -> String { items.first { $0.name == name }?.value ?? "" }

        let code = value("c")
        guard value("v") == "1", (16...64).contains(code.count),
              let fingerprint = Data(base64URL: value("p")), fingerprint.count == SHA256.byteCount
        else { return nil }
        let name = value("n").filter { !$0.isNewline }.prefix(40)
        let secret = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0).base64URL }

        self.code = code
        mac = PairedMac(
            name: name.isEmpty ? "your Mac" : String(name),
            address: isLocalAddress(value("a")) ? value("a") : "",
            fingerprint: fingerprint,
            secret: secret
        )
    }
}

/// Only addresses that can't leave the local network, so a link can't point
/// your steps at the internet.
func isLocalAddress(_ text: String) -> Bool {
    let parts = text.split(separator: ":", omittingEmptySubsequences: false)
    guard parts.count == 2, let port = UInt16(parts[1]), port > 0 else { return false }
    let numbers = parts[0].split(separator: ".", omittingEmptySubsequences: false).map { UInt8($0) }
    guard numbers.count == 4, let a = numbers[0], let b = numbers[1], numbers[2] != nil, numbers[3] != nil
    else { return false }
    return switch (a, b) {
    case (10, _), (172, 16...31), (192, 168), (169, 254): true
    default: false
    }
}

extension Data {
    var base64URL: String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    init?(base64URL text: String) {
        let standard = text
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        self.init(base64Encoded: standard + String(repeating: "=", count: (4 - standard.count % 4) % 4))
    }
}
