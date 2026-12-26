import Foundation
import Security

/// Keeps the paired Mac in the Keychain. It stays on this iPhone, and can be
/// read while the phone is locked so a walk can reconnect in your pocket.
enum PairedMacStore: String {
    case paired = "PairedMac"
    /// Pairing was started, but the Mac's answer hasn't arrived.
    case pending = "PendingMac"

    private var item: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "PocketSteps",
            kSecAttrAccount as String: rawValue,
        ]
    }

    func load() -> PairedMac? {
        var query = item
        query[kSecReturnData as String] = true
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data
        else { return nil }
        return try? JSONDecoder().decode(PairedMac.self, from: data)
    }

    func delete() {
        SecItemDelete(item as CFDictionary)
    }

    @discardableResult
    func save(_ mac: PairedMac) -> Bool {
        guard let data = try? JSONEncoder().encode(mac) else { return false }
        let values: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(item as CFDictionary, values as CFDictionary)
        guard status == errSecItemNotFound else { return status == errSecSuccess }
        return SecItemAdd(item.merging(values) { $1 } as CFDictionary, nil) == errSecSuccess
    }
}
