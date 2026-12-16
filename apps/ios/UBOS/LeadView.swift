import SwiftUI

/// One lead: call, WhatsApp and SMS with templates, stage and status, remarks, follow-ups, calls and the journey.
struct LeadView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var calls: CallWatcher
    @Environment(\.openURL) private var openURL
    let leadId: String
    @State private var l = J(nil)
    @State private var busy = false
    @State private var error: String?
    @State private var remark = ""
    @State private var followUpAt = Ist.daysAhead(Date(), days: 1, hour: 11)
    @State private var followUpNote = ""
    @State private var message: (channel: String, template: J)?

    var body: some View {
        List {
            ErrorText(text: error)
            Section {
                Text(l["name"].str ?? "Loading…").font(.title2.bold())
                Text([l["customerCode"].str, l["phoneDisplay"].str, l["city"].str].compactMap { $0 }.joined(separator: " · ")).foregroundStyle(.secondary)
                HStack(spacing: 12) {
                    Button { if let url = calls.call(leadId: leadId, number: l["dialNumber"].str) { openURL(url) } else { error = "This number is hidden for your role." } } label: { Label("Call", systemImage: "phone.fill") }
                        .buttonStyle(.borderedProminent)
                    Menu { ForEach(store.templates("whatsapp"), id: \.id) { t in Button(t["name"].str ?? "Template") { send("whatsapp", t) } }; Button("Blank message") { send("whatsapp", J(nil)) } } label: { Label("WhatsApp", systemImage: "message") }
                        .disabled(l["whatsappOptOut"].bool)
                    Menu { ForEach(store.templates("sms"), id: \.id) { t in Button(t["name"].str ?? "Template") { send("sms", t) } } } label: { Label("SMS", systemImage: "text.bubble") }
                        .disabled(l["smsOptOut"].bool || store.templates("sms").isEmpty)
                }
            }
            Section("Stage and status") {
                let stages = l["pipeline"]["stages"].array.isEmpty ? store.stages(l["pipelineId"].str) : l["pipeline"]["stages"].array
                Menu(l["stage"]["name"].str ?? l["stageName"].str ?? "Stage") {
                    ForEach(stages, id: \.id) { s in Button(s["name"].str ?? "") { moveStage(s) } }
                }
                let ws = l["workspace"]["id"].str
                Menu(l["status"].str.map { "Status: \($0)" } ?? "Set status") {
                    ForEach(store.options(ws, kind: "lead_status"), id: \.self["value"].str) { o in Button(o["label"].str ?? "") { post("/mobile/v1/leads/\(leadId)/status", ["status": o["value"].str]) } }
                    Button("No status") { post("/mobile/v1/leads/\(leadId)/status", ["status": NSNull()]) }
                }
            }
            Section("Add a remark") {
                TextField("What happened?", text: $remark, axis: .vertical)
                Button("Save remark") { post("/mobile/v1/leads/\(leadId)/notes", ["remark": remark]) { remark = "" } }.disabled(remark.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            Section("Follow-up") {
                DatePicker("When", selection: $followUpAt, in: Date()...).environment(\.timeZone, Ist.zone)
                TextField("Note (optional)", text: $followUpNote)
                Button("Add follow-up") { post("/mobile/v1/leads/\(leadId)/follow-ups", ["dueAt": Ist.isoString(followUpAt), "note": followUpNote.isEmpty ? nil : followUpNote]) { followUpNote = "" } }
                ForEach(l["followUps"].array.filter { $0["doneAt"].isNull }, id: \.id) { f in
                    HStack { Text(f["dueAt"].date.map(Ist.dateTime) ?? ""); Spacer(); Button("Done") { post("/mobile/v1/follow-ups/\(f.id)/done", [:]) } }
                }
            }
            Section("Calls") {
                ForEach(l["calls"].array, id: \.id) { c in
                    VStack(alignment: .leading) {
                        Text("\(c["direction"].str == "inbound" ? "Incoming" : "Outgoing") · \(c["startedAt"].date.map(Ist.dateTime) ?? "")")
                        Text([c["answered"].bool ? Ist.duration(c["talkSec"].int) : "Not answered", c["disposition"].str, c["remark"].str].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            Section("Journey") {
                ForEach(Array(l["activities"].array.prefix(60).enumerated()), id: \.offset) { _, a in
                    VStack(alignment: .leading) {
                        Text(a["remark"].str ?? a["type"].str?.capitalized ?? "").font(.subheadline)
                        Text([a["user"].str, a["at"].date.map(Ist.dateTime) ?? a["createdAt"].date.map(Ist.dateTime)].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .navigationTitle(l["name"].str ?? "Lead")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .overlay { if busy { ProgressView() } }
    }

    private func load() async { do { l = try await Api.device("/mobile/v1/leads/\(leadId)"); error = nil } catch { self.error = error.localizedDescription } }

    private func post(_ path: String, _ body: [String: Any?], then: (() -> Void)? = nil) {
        run($busy, $error) { _ = try await Api.device(path, method: "POST", body: body); then?(); await load(); await store.refresh() }
    }

    private func moveStage(_ s: J) {
        if s["isLost"].bool {
            let reason = store.options(l["workspace"]["id"].str, kind: "lost_reason").first?["value"].str
            post("/mobile/v1/leads/\(leadId)/stage", ["stageId": s.id, "lostReason": reason])
        } else { post("/mobile/v1/leads/\(leadId)/stage", ["stageId": s.id]) }
    }

    /// Opens WhatsApp or Messages with the filled template, and puts the message on the lead's journey.
    private func send(_ channel: String, _ t: J) {
        let leadValues: [String: String?] = ["name": l["name"].str, "mobile": l["dialNumber"].str, "city": l["city"].str, "owner": l["owner"]["name"].str]
        let custom = l["customFields"].dict.mapValues { $0.str }
        let text = t.isNull ? "" : Templates.fill(t["body"].str ?? "", variables: t["variables"].array.compactMap(\.str), lead: leadValues, custom: custom)
        guard let number = l["dialNumber"].str, !number.contains("*") else { error = "This number is hidden for your role."; return }
        let q = text.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        let url = channel == "whatsapp" ? URL(string: "https://wa.me/\(Phones.waNumber(number))?text=\(q)") : URL(string: "sms:\(number.filter { $0.isNumber || $0 == "+" })&body=\(q)")
        if let url { openURL(url) }
        if !text.isEmpty { post("/mobile/v1/leads/\(leadId)/messages", ["channel": channel, "text": text, "template": t["name"].str]) }
    }
}

/// After a call made from the app: outcome, remark, next follow-up. The call reaches UBOS with these.
struct OutcomeSheet: View {
    @EnvironmentObject var store: Store
    @State var record: CallRecord
    @State private var withFollowUp = false
    @State private var followUpAt = Ist.daysAhead(Date(), days: 1, hour: 11)
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let lead = store.lead(record.leadId)
        NavigationStack {
            Form {
                Section {
                    Text(lead?["name"].str ?? "Call").font(.headline)
                    Text(record.answered ? "Connected · \(Ist.duration(record.talkSec))" : "Not connected").foregroundStyle(.secondary)
                }
                Section("Outcome") {
                    Picker("Outcome", selection: Binding(get: { record.disposition ?? "" }, set: { record.disposition = $0.isEmpty ? nil : $0 })) {
                        Text("Choose…").tag("")
                        ForEach(store.dispositions(lead?["workspaceId"].str), id: \.self["value"].str) { d in Text(d["label"].str ?? "").tag(d["value"].str ?? "") }
                    }
                    TextField("Remark", text: Binding(get: { record.remark ?? "" }, set: { record.remark = $0.isEmpty ? nil : $0 }), axis: .vertical)
                }
                Section {
                    Toggle("Next follow-up", isOn: $withFollowUp)
                    if withFollowUp { DatePicker("When", selection: $followUpAt, in: Date()...).environment(\.timeZone, Ist.zone) }
                }
            }
            .navigationTitle("How did it go?")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { var r = record; r.followUpAt = withFollowUp ? followUpAt : nil; Task { await CallWatcher.shared.finish(r) }; dismiss() }
                        .disabled(store.dispositionRequired && record.disposition == nil)
                }
                ToolbarItem(placement: .cancellationAction) { Button("Later") { Task { await CallWatcher.shared.finish(record) }; dismiss() } }
            }
            .interactiveDismissDisabled()
        }
    }
}
