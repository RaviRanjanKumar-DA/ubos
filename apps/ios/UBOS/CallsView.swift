import SwiftUI

/// My calls of the last 7 days from UBOS (every channel), plus calls on this phone still waiting to be sent.
struct CallsView: View {
    @EnvironmentObject var store: Store
    @State private var list: [J] = []
    @State private var error: String?
    @State private var pending: [CallRecord] = []

    var body: some View {
        NavigationStack {
            List {
                ErrorText(text: error)
                if !pending.isEmpty {
                    Section("Waiting to send (\(pending.count))") {
                        ForEach(pending) { c in
                            CallRow(name: store.lead(c.leadId)?["name"].str, number: c.number, at: c.startedAt, answered: c.answered, talkSec: c.talkSec, disposition: c.disposition)
                        }
                    }
                }
                Section("Last 7 days") {
                    ForEach(list, id: \.id) { c in
                        let row = CallRow(name: c["name"].str, number: c["phoneDisplay"].str, at: c["startedAt"].date, answered: c["answered"].bool, talkSec: c["talkSec"].int ?? 0, disposition: c["disposition"].str)
                        if let leadId = c["leadId"].str { NavigationLink(value: leadId) { row } } else { row }
                    }
                    if list.isEmpty { Text("No calls yet.").foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("Calls")
            .navigationDestination(for: String.self) { LeadView(leadId: $0) }
            .task { await load() }
            .refreshable { await CallQueue.shared.flush(); await load() }
        }
    }

    private func load() async {
        pending = CallQueue.shared.pending
        do { list = try await Api.device("/mobile/v1/calls?days=7").array; error = nil } catch { self.error = error.localizedDescription }
    }
}

struct CallRow: View {
    let name: String?
    let number: String?
    let at: Date?
    let answered: Bool
    let talkSec: Int
    let disposition: String?

    var body: some View {
        HStack {
            Image(systemName: answered ? "phone.arrow.up.right" : "phone.down").foregroundStyle(answered ? Brand.green : .red)
            VStack(alignment: .leading, spacing: 2) {
                Text(name ?? number ?? "Unknown").font(.headline)
                Text([at.map(Ist.dateTime), answered ? Ist.duration(talkSec) : "Not answered", disposition].compactMap { $0 }.joined(separator: " · "))
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }
}
