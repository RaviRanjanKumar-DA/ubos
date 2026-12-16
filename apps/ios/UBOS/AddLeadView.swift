import SwiftUI

/// Adds a lead in a business line where I may create leads (the server checks the same rules as the website).
struct AddLeadView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var workspaceId = ""
    @State private var name = ""
    @State private var mobile = ""
    @State private var email = ""
    @State private var city = ""
    @State private var source = ""
    @State private var status = ""
    @State private var remark = ""
    @State private var hasFollowUp = false
    @State private var followUpAt = Ist.daysAhead(Date(), days: 1, hour: 11)
    @State private var custom: [String: String] = [:]
    @State private var busy = false
    @State private var error: String?

    private var allowed: [J] {
        let can = Set(store.sync["me"]["canCreateIn"].array.compactMap(\.str))
        return store.workspaces.filter { can.contains($0.id) }
    }
    private var required: [J] { store.fields(workspaceId).filter { $0["required"].bool } }

    var body: some View {
        NavigationStack {
            Form {
                if allowed.isEmpty { Text("You can't add leads. Ask your admin.").foregroundStyle(.secondary) }
                if allowed.count > 1 {
                    Picker("Business line", selection: $workspaceId) { ForEach(allowed, id: \.id) { Text($0["name"].str ?? "").tag($0.id) } }
                }
                Section {
                    TextField("Name", text: $name).textContentType(.name)
                    TextField("Mobile", text: $mobile).keyboardType(.phonePad).textContentType(.telephoneNumber)
                    TextField("Email", text: $email).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("City", text: $city)
                }
                Section {
                    optionPicker("Source", kind: "lead_source", selection: $source)
                    optionPicker("Status", kind: "lead_status", selection: $status)
                    TextField("Remark", text: $remark, axis: .vertical)
                    Toggle("Follow-up", isOn: $hasFollowUp)
                    if hasFollowUp { DatePicker("When", selection: $followUpAt, in: Date()...) }
                }
                if !required.isEmpty {
                    Section("Required details") {
                        ForEach(required, id: \.fieldKey) { f in
                            let key = f["key"].str ?? ""
                            TextField(f["label"].str ?? key, text: Binding(get: { custom[key] ?? "" }, set: { custom[key] = $0 }))
                        }
                    }
                }
                ErrorText(text: error)
            }
            .navigationTitle("New lead")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { save() }.disabled(busy || name.trimmingCharacters(in: .whitespaces).count < 2 || workspaceId.isEmpty) }
            }
            .onAppear { if workspaceId.isEmpty { workspaceId = allowed.first?.id ?? "" } }
        }
    }

    @ViewBuilder private func optionPicker(_ label: String, kind: String, selection: Binding<String>) -> some View {
        let list = store.options(workspaceId, kind: kind)
        if !list.isEmpty {
            Picker(label, selection: selection) {
                Text("—").tag("")
                ForEach(list, id: \.optionKey) { o in Text(o["label"].str ?? "").tag(o["value"].str ?? "") }
            }
        }
    }

    private func save() {
        let fields = custom.filter { !$0.value.trimmingCharacters(in: .whitespaces).isEmpty }
        let body: [String: Any?] = [
            "workspaceId": workspaceId, "name": name.trimmingCharacters(in: .whitespaces), "mobile": mobile, "email": email,
            "city": city.isEmpty ? nil : city, "source": source.isEmpty ? nil : source, "status": status.isEmpty ? nil : status,
            "remark": remark.isEmpty ? nil : remark, "followUpAt": hasFollowUp ? Ist.isoString(followUpAt) : nil,
            "customFields": fields.isEmpty ? nil : fields,
        ]
        run($busy, $error) {
            _ = try await Api.device("/mobile/v1/leads", method: "POST", body: body)
            await store.refresh()
            dismiss()
        }
    }
}

extension J {
    var fieldKey: String { self["key"].str ?? "" }
    var optionKey: String { (self["kind"].str ?? "") + ":" + (self["value"].str ?? "") }
}
