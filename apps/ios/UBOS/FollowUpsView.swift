import SwiftUI

/// Follow-ups and tasks due by tomorrow, overdue first, from the last sync. Swipe to mark done; tap to open the lead.
struct FollowUpsView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var calls: CallWatcher
    @Environment(\.openURL) private var openURL
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                ErrorText(text: error)
                Section("Follow-ups") {
                    ForEach(store.followUps, id: \.id) { f in
                        DueRow(title: store.lead(f["leadId"].str)?["name"].str ?? "Lead", note: f["note"].str, due: f["dueAt"].date, leadId: f["leadId"].str)
                            .swipeActions { Button("Done") { done("/mobile/v1/follow-ups/\(f.id)/done") }.tint(Brand.green) }
                            .swipeActions(edge: .leading) { callButton(f["leadId"].str) }
                    }
                    if store.followUps.isEmpty { Text("No follow-ups due.").foregroundStyle(.secondary) }
                }
                Section("Tasks") {
                    ForEach(store.tasks, id: \.id) { t in
                        DueRow(title: t["title"].str ?? "Task", note: store.lead(t["leadId"].str)?["name"].str, due: t["dueAt"].date, leadId: t["leadId"].str)
                            .swipeActions { Button("Done") { done("/mobile/v1/tasks/\(t.id)/done") }.tint(Brand.green) }
                    }
                    if store.tasks.isEmpty { Text("No tasks due.").foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("Follow-ups")
            .navigationDestination(for: String.self) { LeadView(leadId: $0) }
            .refreshable { await store.refresh() }
        }
    }

    @ViewBuilder private func callButton(_ leadId: String?) -> some View {
        if let lead = store.lead(leadId), lead["dialNumber"].str != nil {
            Button { if let url = calls.call(leadId: leadId, number: lead["dialNumber"].str) { openURL(url) } } label: { Label("Call", systemImage: "phone.fill") }.tint(.blue)
        }
    }

    private func done(_ path: String) {
        Task {
            do { _ = try await Api.device(path, method: "POST", body: [:]); error = nil; await store.refresh() } catch { self.error = error.localizedDescription }
        }
    }
}

struct DueRow: View {
    let title: String
    let note: String?
    let due: Date?
    let leadId: String?

    var body: some View {
        let row = VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.headline)
            if let note, !note.isEmpty { Text(note).font(.footnote).foregroundStyle(.secondary) }
            if let due { Text(Ist.dateTime(due)).font(.caption).foregroundStyle(due < Date() ? .red : .secondary) }
        }
        if let leadId { NavigationLink(value: leadId) { row } } else { row }
    }
}
