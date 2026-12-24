import Foundation
import Security

/// The phone's sign-in (device token in the Keychain, this device only) and the last sync, shared by every screen.
@MainActor
final class Store: ObservableObject {
    static let shared = Store()
    private let d = UserDefaults.standard

    @Published var server: String { didSet { d.set(server, forKey: "server") } }
    @Published var org: String { didSet { d.set(org, forKey: "org") } }
    @Published private(set) var token: String?
    @Published var userName: String = ""
    @Published var organization: String = ""
    @Published var sync: J = J(nil)
    @Published var lastSync: Date?
    @Published var notice: String?

    nonisolated static let defaultServer = "https://api.ubos.in"

    private init() {
        server = d.string(forKey: "server") ?? Store.defaultServer
        org = d.string(forKey: "org") ?? ""
        token = Keychain.read("device-token")
        userName = d.string(forKey: "userName") ?? ""
        organization = d.string(forKey: "organization") ?? ""
        d.removeObject(forKey: "sync") // where versions before 1.0.1 kept it
        if let data = LocalFile.read(), let obj = try? JSONSerialization.jsonObject(with: data) { sync = J(obj) }
    }

    var signedIn: Bool { token != nil }
    var userId: String { d.string(forKey: "userId") ?? "" }
    var deviceId: String { d.string(forKey: "deviceId") ?? "" }

    /// Saves the device token UBOS issued when this phone was paired.
    func paired(_ r: J) {
        if !userId.isEmpty && userId != r["user"]["id"].str { CallQueue.shared.clear() }
        Keychain.write("device-token", r["token"].str ?? "")
        token = r["token"].str
        d.set(r["deviceId"].str, forKey: "deviceId")
        d.set(r["user"]["id"].str, forKey: "userId")
        userName = r["user"]["name"].str ?? ""; d.set(userName, forKey: "userName")
        organization = r["organization"].str ?? ""; d.set(organization, forKey: "organization")
    }

    func signedOut(reason: String? = nil) {
        Keychain.delete("device-token")
        token = nil; sync = J(nil); lastSync = nil
        LocalFile.delete()
        notice = reason
        Reminders.clearAll()
    }

    /// Fetches leads, follow-ups, tasks and the lists the screens need.
    func refresh() async {
        guard signedIn else { return }
        do {
            let r = try await Api.device("/mobile/v1/sync")
            sync = r; lastSync = Date()
            if let raw = r.raw, let data = try? JSONSerialization.data(withJSONObject: raw) { LocalFile.write(data) }
            Reminders.schedule(followUps: r["followUps"].array, leads: r["leads"].array)
            await CallQueue.shared.flush()
            _ = try? await Api.device("/mobile/v1/heartbeat", method: "POST", body: ["appVersion": Api.appVersion, "pending": CallQueue.shared.count])
        } catch { notice = error.localizedDescription }
    }

    // Lists from the last sync.
    var leads: [J] { sync["leads"].array }
    var followUps: [J] { sync["followUps"].array }
    var tasks: [J] { sync["tasks"].array }
    func lead(_ id: String?) -> J? { leads.first { $0.id == id } }
    func dispositions(_ workspaceId: String?) -> [J] { sync["dispositions"].array.filter { $0["workspaceId"].str == workspaceId } }
    func options(_ workspaceId: String?, kind: String) -> [J] { sync["options"].array.filter { $0["workspaceId"].str == workspaceId && $0["kind"].str == kind } }
    func templates(_ channel: String) -> [J] { sync["templates"].array.filter { $0["channel"].str == channel } }
    func stages(_ pipelineId: String?) -> [J] { sync["pipelines"].array.first { $0.id == pipelineId }?["stages"].array ?? [] }
    var workspaces: [J] { sync["workspaces"].array }
    func pipelines(_ workspaceId: String) -> [J] { sync["pipelines"].array.filter { $0["workspaceId"].str == workspaceId } }
    func fields(_ workspaceId: String?) -> [J] { sync["fields"].array.filter { $0["workspaceId"].str == workspaceId } }
    var dispositionRequired: Bool { sync["dispositionRequired"].bool }
}

/// The last sync on this phone: encrypted by iOS until the first unlock after a restart, and left out of iCloud and
/// computer backups, because it holds customers' names and numbers.
enum LocalFile {
    private static var url: URL? {
        guard let dir = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true) else { return nil }
        return dir.appendingPathComponent("sync.json")
    }
    static func write(_ data: Data) {
        guard var file = url else { return }
        try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? file.setResourceValues(values)
    }
    static func read() -> Data? { url.flatMap { try? Data(contentsOf: $0) } }
    static func delete() { if let file = url { try? FileManager.default.removeItem(at: file) } }
}

/// Keychain items readable only on this device while it is unlocked once after boot (background sync).
enum Keychain {
    private static func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "app.ubos.mobile", kSecAttrAccount as String: key]
    }
    static func write(_ key: String, _ value: String) {
        SecItemDelete(query(key) as CFDictionary)
        var q = query(key)
        q[kSecValueData as String] = Data(value.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
    static func read(_ key: String) -> String? {
        var q = query(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func delete(_ key: String) { SecItemDelete(query(key) as CFDictionary) }
}
