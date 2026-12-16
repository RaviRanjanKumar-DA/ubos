import CallKit
import Foundation
import UserNotifications

/// A call made from the app, waiting for its outcome or to reach UBOS.
struct CallRecord: Codable, Identifiable {
    var id: String { externalId }
    let externalId: String
    let leadId: String?
    let number: String
    let startedAt: Date
    var ringSec: Int = 0
    var talkSec: Int = 0
    var answered: Bool = false
    var disposition: String?
    var remark: String?
    var followUpAt: Date?

    var body: [String: Any] {
        let all: [String: Any?] = ["externalId": externalId, "leadId": leadId, "number": number, "direction": "outbound", "startedAt": Ist.isoString(startedAt),
         "ringSec": ringSec, "talkSec": talkSec, "answered": answered, "disposition": disposition, "remark": remark,
         "followUpAt": followUpAt.map(Ist.isoString), "updatedAt": Ist.isoString(Date())]
        return all.compactMapValues { $0 }
    }
}

/// iPhone apps cannot read the call log, so the app logs only the calls it starts: CallKit's call observer tells it when
/// the call connected and ended (never the number or the audio), and the person adds the outcome when they come back.
@MainActor
final class CallWatcher: NSObject, ObservableObject, CXCallObserverDelegate {
    static let shared = CallWatcher()
    private let observer = CXCallObserver()
    @Published var active: CallRecord?        // dialled from the app, call still going
    @Published var needsOutcome: CallRecord?  // ended, outcome sheet open
    private var connectedAt: Date?
    private var tracked: UUID?

    override private init() {
        super.init()
        observer.setDelegate(self, queue: .main)
    }

    /// Opens the phone dialer for a lead and starts watching the call.
    func call(leadId: String?, number: String?) -> URL? {
        guard let url = Phones.telURL(number), let n = number else { return nil }
        active = CallRecord(externalId: "ios:\(Store.shared.deviceId):\(UUID().uuidString.lowercased())", leadId: leadId, number: n, startedAt: Date())
        connectedAt = nil; tracked = nil
        return url
    }

    nonisolated func callObserver(_ callObserver: CXCallObserver, callChanged call: CXCall) {
        let (uuid, outgoing, connected, ended) = (call.uuid, call.isOutgoing, call.hasConnected, call.hasEnded)
        Task { @MainActor in self.changed(uuid: uuid, outgoing: outgoing, connected: connected, ended: ended) }
    }

    private func changed(uuid: UUID, outgoing: Bool, connected: Bool, ended: Bool) {
        guard var rec = active, outgoing else { return }
        if tracked == nil { tracked = uuid }
        guard tracked == uuid else { return }
        if connected && connectedAt == nil { connectedAt = Date(); rec.ringSec = Int(Date().timeIntervalSince(rec.startedAt)) }
        if ended {
            if let c = connectedAt { rec.answered = true; rec.talkSec = max(0, Int(Date().timeIntervalSince(c))) }
            else { rec.ringSec = Int(Date().timeIntervalSince(rec.startedAt)) }
            active = nil
            needsOutcome = rec
        } else { active = rec }
    }

    /// The person saved (or skipped) the outcome: the call goes to UBOS now, or later if offline.
    func finish(_ rec: CallRecord) async {
        needsOutcome = nil
        CallQueue.shared.add(rec)
        await CallQueue.shared.flush()
        await Store.shared.refresh()
    }
}

/// Calls waiting to reach UBOS, kept in a file so nothing is lost offline.
@MainActor
final class CallQueue {
    static let shared = CallQueue()
    private var items: [CallRecord] = []
    private let file: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("call-queue.json")
    }()

    private init() {
        if let data = try? Data(contentsOf: file), let list = try? JSONDecoder().decode([CallRecord].self, from: data) { items = list }
    }
    var count: Int { items.count }
    var pending: [CallRecord] { items }

    func add(_ r: CallRecord) { items.removeAll { $0.externalId == r.externalId }; items.append(r); save() }
    func clear() { items = []; save() }
    private func save() { try? JSONEncoder().encode(items).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }

    func flush() async {
        while !items.isEmpty {
            let batch = Array(items.prefix(100))
            do {
                _ = try await Api.device("/mobile/v1/calls", method: "POST", body: ["calls": batch.map(\.body), "pending": items.count])
                let sent = Set(batch.map(\.externalId))
                items.removeAll { sent.contains($0.externalId) }
                save()
            } catch { return }
        }
    }
}

/// Follow-up reminders 10 minutes before each one due in the next day (local notifications, nothing leaves the phone).
enum Reminders {
    static func ask() { UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in } }
    static func clearAll() { UNUserNotificationCenter.current().removeAllPendingNotificationRequests() }

    static func schedule(followUps: [J], leads: [J]) {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        let now = Date()
        for f in followUps.prefix(60) {
            guard let due = f["dueAt"].date, due.addingTimeInterval(-600) > now else { continue }
            let lead = leads.first { $0.id == f["leadId"].str }
            let c = UNMutableNotificationContent()
            c.title = "Follow-up at \(Ist.time(due))"
            c.body = [lead?["name"].str, f["note"].str].compactMap { $0 }.joined(separator: ": ")
            c.sound = .default
            c.userInfo = ["leadId": f["leadId"].str ?? ""]
            let at = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: due.addingTimeInterval(-600))
            center.add(UNNotificationRequest(identifier: "fu-\(f.id)", content: c, trigger: UNCalendarNotificationTrigger(dateMatching: at, repeats: false)))
        }
    }
}
