import SwiftUI

/// My leads (due, overdue, not called, all) from the last sync, or a search of every lead I may see in UBOS.
struct LeadsView: View {
    @EnvironmentObject var store: Store
    enum Filter: String, CaseIterable { case due = "Due today", overdue = "Overdue", fresh = "Not called", all = "All mine" }
    @State private var filter: Filter = .due
    @State private var query = ""
    @State private var found: [J]?
    @State private var error: String?
    @State private var adding = false

    var body: some View {
        NavigationStack {
            List {
                if found == nil { Picker("Show", selection: $filter) { ForEach(Filter.allCases, id: \.self) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented) }
                ErrorText(text: error)
                ForEach(rows, id: \.id) { l in NavigationLink(value: l.id) { LeadRow(lead: l) } }
                if rows.isEmpty { Text(found == nil ? "Nothing here." : "No leads found.").foregroundStyle(.secondary) }
            }
            .navigationTitle("Leads")
            .navigationDestination(for: String.self) { LeadView(leadId: $0) }
            .searchable(text: $query, prompt: "Name, code, city or number")
            .onSubmit(of: .search) { Task { await search() } }
            .onChange(of: query) { q in if q.isEmpty { found = nil } }
            .refreshable { await store.refresh() }
            .toolbar { Button { adding = true } label: { Image(systemName: "plus") } }
            .sheet(isPresented: $adding) { AddLeadView() }
        }
    }

    private var rows: [J] {
        if let found { return found }
        let endOfDay = Ist.daysAhead(Date(), days: 1, hour: 0)
        return store.leads.filter { l in
            let next = l["nextFollowUpAt"].date
            switch filter {
            case .due: return next.map { $0 >= Date() && $0 < endOfDay } ?? false
            case .overdue: return next.map { $0 < Date() } ?? false
            case .fresh: return l["lastDisposition"].isNull
            case .all: return true
            }
        }
    }

    private func search() async {
        let q = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        do { found = try await Api.device("/mobile/v1/leads?limit=200&closed=0&q=\(q)").array; error = nil } catch { self.error = error.localizedDescription }
    }
}

struct LeadRow: View {
    let lead: J
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(lead["name"].str ?? "—").font(.headline)
            Text([lead["phoneDisplay"].str, lead["stage"].str, lead["city"].str].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary)
            if let next = lead["nextFollowUpAt"].date { Text("Follow-up \(Ist.dateTime(next))").font(.caption).foregroundStyle(next < Date() ? .red : .secondary) }
        }
    }
}
