import SwiftUI

/// My numbers: calls, connected, talk time, follow-ups, leads added and won; my open leads by stage.
struct HomeView: View {
    @EnvironmentObject var store: Store
    @State private var range = "today"
    @State private var stats = J(nil)
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                Picker("Range", selection: $range) { Text("Today").tag("today"); Text("7 days").tag("week"); Text("30 days").tag("month") }.pickerStyle(.segmented)
                ErrorText(text: error)
                Section("Calls") {
                    row("Calls", stats["calls"].int); row("Connected", stats["connected"].int)
                    LabeledContent("Talk time", value: Ist.duration(stats["talkSec"].int)); row("Leads called", stats["uniqueLeads"].int)
                }
                Section("Follow-ups") { row("Done", stats["followUpsDone"].int); row("Due today", stats["followUpsDueToday"].int); row("Overdue", stats["followUpsOverdue"].int) }
                Section("Leads") { row("Added", stats["leadsAdded"].int); row("Won", stats["leadsWon"].int) }
                Section("My open leads by stage") { ForEach(stats["pipeline"].array, id: \.stageKey) { p in row(p["stage"].str ?? "?", p["count"].int) } }
            }
            .navigationTitle(store.userName.isEmpty ? "Home" : "Hi, \(store.userName.components(separatedBy: " ").first ?? "")")
            .refreshable { await load() }
            .task(id: range) { await load() }
        }
    }
    private func row(_ label: String, _ n: Int) -> some View { LabeledContent(label, value: "\(n)") }
    private func load() async { do { stats = try await Api.device("/mobile/v1/stats?range=\(range)"); error = nil } catch { self.error = error.localizedDescription } }
}

