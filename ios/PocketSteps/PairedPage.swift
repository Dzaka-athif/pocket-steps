import CryptoKit
import Foundation

/// The web page this iPhone sends steps to: the channel they meet on, and a key for each
/// direction. The server that carries the messages never has these keys.
/// The page's half is web/link.js. Change both together.
struct PairedPage: Codable, Equatable, Sendable {
    let channel: String
    private let fromPhone: Data
    private let fromPage: Data

    private static let version = "pocket-steps 1"

    init(secret: SymmetricKey) {
        func derive(_ what: String, bytes: Int) -> Data {
            HKDF<SHA256>.deriveKey(
                inputKeyMaterial: secret, salt: Data(), info: Data("\(Self.version) \(what)".utf8), outputByteCount: bytes
            ).withUnsafeBytes { Data($0) }
        }
        channel = derive("channel", bytes: 16).map { String(format: "%02x", $0) }.joined()
        fromPhone = derive("from iPhone", bytes: 32)
        fromPage = derive("from page", bytes: 32)
    }

    /// What both sides work out from their own private half and the other's public half, so
    /// a photo of the code can't open the line later.
    /// The code ends with the page's fingerprint, so nobody else who sees it can pose as the page.
    init?(code: Data, mine: P256.KeyAgreement.PrivateKey, theirs: Data) {
        guard Data(SHA256.hash(data: theirs).prefix(16)) == code.suffix(16),
              let page = try? P256.KeyAgreement.PublicKey(x963Representation: theirs),
              let shared = try? mine.sharedSecretFromKeyAgreement(with: page) else { return nil }
        self.init(secret: shared.hkdfDerivedSymmetricKey(
            using: SHA256.self,
            salt: code,
            sharedInfo: Data("\(Self.version) pairing".utf8) + mine.publicKey.x963Representation + theirs,
            outputByteCount: 32
        ))
    }

    /// One byte that says if it's compressed, then JSON.
    func seal(_ message: some Encodable) -> String? {
        guard let json = try? JSONEncoder().encode(message) else { return nil }
        let packed = json.count > 1024 ? try? (json as NSData).compressed(using: .zlib) as Data : nil
        let sealed = try? AES.GCM.seal(Data([packed == nil ? 0 : 1]) + (packed ?? json), using: SymmetricKey(data: fromPhone))
        return sealed?.combined?.base64URL
    }

    /// Nil when it wasn't sealed by the page.
    func open<Message: Decodable>(_ box: String, as: Message.Type) -> Message? {
        guard let data = Data(base64URL: box), let sealed = try? AES.GCM.SealedBox(combined: data),
              let open = try? AES.GCM.open(sealed, using: SymmetricKey(data: fromPage)),
              open.first == 0 else { return nil } // Pages only say short things, so never compressed.
        return try? JSONDecoder().decode(Message.self, from: Data(open.dropFirst()))
    }

    private static let name = "PairedPage"
    static func load() -> PairedPage? { Keychain.load(name) }
    static func forget() { Keychain.delete(name) }
    func save() -> Bool { Keychain.save(self, as: Self.name) }
}

/// A page you disconnected that hasn't heard yet. It still has your history, so it's told as
/// soon as it's open while this app runs.
struct Goodbye: Codable, Sendable {
    let page: PairedPage
    let since: Date

    private static let name = "Goodbye"
    static func load() -> Goodbye? {
        guard let it: Goodbye = Keychain.load(name) else { return nil }
        // Long gone by now.
        guard it.since.timeIntervalSinceNow > -30 * 24 * 60 * 60 else { clear(); return nil }
        return it
    }
    static func clear() { Keychain.delete(name) }
    func save() { _ = Keychain.save(self, as: Self.name) }
}
