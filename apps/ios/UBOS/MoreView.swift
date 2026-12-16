import SwiftUI

/// Who is signed in, sync status, and sign out (which retires this phone in UBOS too).
struct MoreView: View {
    @EnvironmentObject var store: Store
    @State private var busy = false
    @State private var error: String?
    @State private var confirm = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Signed in") {
                    LabeledContent("Name", value: store.userName)
                    LabeledContent("Company", value: store.organization)
                    LabeledContent("Server", value: store.server)
                }
                Section("Sync") {
                    LabeledContent("Last sync", value: store.lastSync.map(Ist.dateTime) ?? "Not yet")
                    LabeledContent("Calls waiting to send", value: "\(CallQueue.shared.count)")
                    Button("Sync now") { run($busy, $error) { await store.refresh() } }.disabled(busy)
                }
                Section {
                    Text("iPhone does not let apps read the call log, so UBOS logs only the calls you start from this app. Calls you make from the Phone app are not logged.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Section {
                    ErrorText(text: error)
                    Button("Sign out of this phone", role: .destructive) { confirm = true }.disabled(busy)
                }
                Section { LabeledContent("App version", value: Api.appVersion) }
            }
            .navigationTitle("More")
            .confirmationDialog("Sign out? Calls not yet sent will be lost.", isPresented: $confirm, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { signOut() }
            }
        }
    }

    private func signOut() {
        run($busy, $error) {
            await CallQueue.shared.flush()
            _ = try? await Api.device("/mobile/v1/unpair", method: "POST", body: [:])
            CallQueue.shared.clear()
            store.signedOut()
        }
    }
}
