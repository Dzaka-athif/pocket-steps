/// The paired Mac, in the Keychain.
enum PairedMacStore: String {
    case paired = "PairedMac"
    /// Pairing was started, but the Mac's answer hasn't arrived.
    case pending = "PendingMac"

    func load() -> PairedMac? { Keychain.load(rawValue) }
    func delete() { Keychain.delete(rawValue) }

    @discardableResult
    func save(_ mac: PairedMac) -> Bool { Keychain.save(mac, as: rawValue) }
}
