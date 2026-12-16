import SwiftUI

/// UBOS for iPhone (slice 7.5): the telecalling CRM of the Android app, for iOS. Calls go through the phone's own dialer;
/// the app logs the calls it starts (iOS does not let apps read the call log) with the outcome the person adds.
@main
struct UBOSApp: App {
    @StateObject private var store = Store.shared
    @StateObject private var calls = CallWatcher.shared
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Group {
                if store.signedIn { MainTabs() } else { LoginView() }
            }
            .environmentObject(store)
            .environmentObject(calls)
            .tint(Brand.green)
            .sheet(item: $calls.needsOutcome) { rec in OutcomeSheet(record: rec) }
            .onChange(of: phase) { p in if p == .active { Task { await store.refresh() } } }
        }
    }
}

enum Brand {
    static let green = Color(red: 0.06, green: 0.36, blue: 0.29)
    static let muted = Color.secondary
}

struct MainTabs: View {
    var body: some View {
        TabView {
            HomeView().tabItem { Label("Home", systemImage: "chart.bar") }
            LeadsView().tabItem { Label("Leads", systemImage: "person.2") }
            FollowUpsView().tabItem { Label("Follow-ups", systemImage: "bell") }
            CallsView().tabItem { Label("Calls", systemImage: "phone") }
            MoreView().tabItem { Label("More", systemImage: "ellipsis.circle") }
        }
        .task { Reminders.ask(); await Store.shared.refresh() }
    }
}

/// Runs an API call with a busy flag and an error message.
@MainActor
func run(_ busy: Binding<Bool>, _ message: Binding<String?>, _ work: @escaping () async throws -> Void) {
    busy.wrappedValue = true; message.wrappedValue = nil
    Task {
        do { try await work() } catch { message.wrappedValue = error.localizedDescription }
        busy.wrappedValue = false
    }
}

struct ErrorText: View {
    let text: String?
    var body: some View { if let text { Text(text).font(.footnote).foregroundStyle(.red) } }
}
