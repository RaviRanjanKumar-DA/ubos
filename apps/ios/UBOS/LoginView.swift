import SwiftUI

/// Sign in like on the website (organization code, then password, email code or a code on WhatsApp / SMS, and 2FA),
/// then the phone is paired: it gets its own device token, which stays in the Keychain.
struct LoginView: View {
    @EnvironmentObject var store: Store
    enum Step { case org, method, password, emailCode, mobile, mobileCode, mfa }
    @State private var step: Step = .org
    @State private var methods: Set<String> = []
    @State private var identifier = ""
    @State private var password = ""
    @State private var code = ""
    @State private var mobile = ""
    @State private var channel = "whatsapp"
    @State private var mfaToken = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                if let n = store.notice { Section { Text(n).font(.footnote) } }
                switch step {
                case .org:
                    Section("Organization") {
                        TextField("Organization code", text: $store.org).textInputAutocapitalization(.never).autocorrectionDisabled()
                        TextField("Server", text: $store.server).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    }
                    Button("Continue") { go { let m = try await Api.web(store.server, org: store.org, "/api/v1/auth/methods", method: "GET"); methods = Set(m["methods"].array.compactMap(\.str)); step = .method } }
                        .disabled(store.org.count < 2)
                case .method:
                    Section("Sign in to \(store.org)") {
                        Button("Email or username and password") { step = .password }
                        if methods.isEmpty || methods.contains("whatsapp_code") { Button("Code on WhatsApp") { channel = "whatsapp"; step = .mobile } }
                        if methods.isEmpty || methods.contains("sms_code") { Button("Code by SMS") { channel = "sms"; step = .mobile } }
                        Button("Change organization") { step = .org }
                    }
                case .password:
                    Section("Sign in") {
                        TextField("Email, username or mobile", text: $identifier).textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.username)
                        SecureField("Password", text: $password).textContentType(.password)
                    }
                    Button("Sign in") { go { try await signedIn(Api.web(store.server, org: store.org, "/api/v1/auth/login", body: ["identifier": identifier, "password": password])) } }
                        .disabled(identifier.isEmpty || password.isEmpty)
                    Button("Email me a code instead") { go { _ = try await Api.web(store.server, org: store.org, "/api/v1/auth/email-code/request", body: ["email": identifier]); step = .emailCode } }
                        .disabled(!identifier.contains("@"))
                case .emailCode:
                    codeSection("We sent a 6-digit code to \(identifier).") { try await signedIn(Api.web(store.server, org: store.org, "/api/v1/auth/email-code/verify", body: ["email": identifier, "code": code])) }
                case .mobile:
                    Section("Your mobile number") { TextField("10-digit mobile", text: $mobile).keyboardType(.phonePad).textContentType(.telephoneNumber) }
                    Button("Send code") { go { _ = try await Api.web(store.server, org: store.org, "/api/v1/auth/\(channel)-code/request", body: ["mobile": "+91" + Phones.key(mobile)]); step = .mobileCode } }
                        .disabled(Phones.key(mobile).count != 10)
                case .mobileCode:
                    codeSection("We sent a 6-digit code on \(channel == "whatsapp" ? "WhatsApp" : "SMS").") { try await signedIn(Api.web(store.server, org: store.org, "/api/v1/auth/\(channel)-code/verify", body: ["mobile": "+91" + Phones.key(mobile), "code": code])) }
                case .mfa:
                    codeSection("Enter the code from your authenticator app.") { try await signedIn(Api.web(store.server, org: store.org, "/api/v1/auth/2fa/verify", body: ["mfaToken": mfaToken, "code": code])) }
                }
                ErrorText(text: error)
                if busy { ProgressView() }
            }
            .navigationTitle("UBOS")
        }
    }

    @ViewBuilder private func codeSection(_ note: String, verify: @escaping () async throws -> Void) -> some View {
        Section(note) { TextField("6-digit code", text: $code).keyboardType(.numberPad).textContentType(.oneTimeCode) }
        Button("Verify") { go(verify) }.disabled(code.count != 6)
        Button("Back") { code = ""; step = .method }
    }

    private func go(_ work: @escaping () async throws -> Void) { run($busy, $error, work) }

    /// A website session: ask for a pairing code with it, pair this phone, then sign the website session out.
    private func signedIn(_ r: J) async throws {
        if r["mfaRequired"].bool { mfaToken = r["mfaToken"].str ?? ""; code = ""; step = .mfa; return }
        guard let access = r["accessToken"].str else { throw ApiError(status: 0, code: "NO_SESSION", message: "Sign-in did not finish. Try again.") }
        let pc = try await Api.web(store.server, org: store.org, "/api/v1/devices/pair-code", bearer: access, body: [:])
        let paired = try await Api.web(store.server, org: store.org, "/mobile/v1/pair", body: ["org": store.org, "code": pc["code"].str, "deviceName": Api.deviceName, "platform": "ios", "appVersion": Api.appVersion])
        _ = try? await Api.web(store.server, org: store.org, "/api/v1/auth/logout", bearer: access, body: [:])
        store.notice = nil
        store.paired(paired)
        await store.refresh()
    }
}
