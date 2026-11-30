import SwiftUI

// The app is a native shell around the Habitat web client: the server serves
// the Grafit theme and layout, so the phone always matches the web version.
@main
struct HabitatApp: App {
    @AppStorage(ServerStore.key) private var server = ""

    var body: some Scene {
        WindowGroup {
            Group {
                if let url = URL(string: server), !server.isEmpty {
                    WebShell(server: url) { server = "" }
                        .ignoresSafeArea()
                } else {
                    // Only the setup screen is forced dark; the web page
                    // follows the member's own Grafit palette.
                    ServerSetupView { server = $0.absoluteString }
                        .preferredColorScheme(.dark)
                }
            }
            .background(Color("LaunchBackground"))
        }
    }
}

enum ServerStore {
    static let key = "habitat_server"

    // Accepts "chat.example.com", "https://chat.example.com/app" and the like,
    // and keeps only the scheme and host (and port), which is what the shell
    // compares navigations against.
    static func normalize(_ input: String) -> URL? {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        if !text.contains("://") { text = "https://" + text }
        guard var parts = URLComponents(string: text),
              let scheme = parts.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = parts.host, !host.isEmpty else { return nil }
        parts.scheme = scheme
        parts.path = ""
        parts.query = nil
        parts.fragment = nil
        return parts.url
    }
}
