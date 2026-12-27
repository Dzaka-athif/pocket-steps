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
    init?(code: Data, mine: P256.KeyAgreement.PrivateKey, theirs: Data) {
        guard let page = try? P256.KeyAgreement.PublicKey(x963Representation: theirs),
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
              let open = try? AES.GCM.open(sealed, using: SymmetricKey(data: fromPage)), let first = open.first else { return nil }
        let body = Data(open.dropFirst())
        guard let json = first == 1 ? try? (body as NSData).decompressed(using: .zlib) as Data : body else { return nil }
        return try? JSONDecoder().decode(Message.self, from: json)
    }

    private static let name = "PairedPage"
    static func load() -> PairedPage? { Keychain.load(name) }
    static func forget() { Keychain.delete(name) }
    func save() -> Bool { Keychain.save(self, as: Self.name) }
}
