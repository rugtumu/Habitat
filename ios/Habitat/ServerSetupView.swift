import SwiftUI

// First launch: the member types their server's address. It is checked by
// reading the web app manifest, so a typo or an unrelated site is caught here
// instead of being opened as if it were Habitat.
struct ServerSetupView: View {
    let onDone: (URL) -> Void

    @State private var address = ""
    @State private var checking = false
    @State private var error: String?

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Image("Logo")
                .resizable()
                .frame(width: 96, height: 96)
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            Text("Habitat")
                .font(.largeTitle.weight(.semibold))
            Text("Sunucunuzun adresini girin")
                .foregroundStyle(.secondary)

            TextField("sohbet.ornek.com", text: $address)
                .textContentType(.URL)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.go)
                .onSubmit(connect)
                .padding(14)
                .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))

            if let error {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(Color(red: 0.95, green: 0.45, blue: 0.45))
                    .multilineTextAlignment(.center)
            }

            Button(action: connect) {
                Group {
                    if checking { ProgressView() } else { Text("Bağlan").fontWeight(.semibold) }
                }
                .frame(maxWidth: .infinity)
                .padding(14)
            }
            .background(Color.white, in: RoundedRectangle(cornerRadius: 12))
            .foregroundStyle(Color("LaunchBackground"))
            .disabled(checking || address.isEmpty)
            Spacer()
            Spacer()
        }
        .padding(.horizontal, 24)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color("LaunchBackground"))
    }

    private func connect() {
        guard let url = ServerStore.normalize(address) else {
            error = "Bu bir adres gibi görünmüyor."
            return
        }
        checking = true
        error = nil
        Task {
            let ok = await Self.looksLikeHabitat(url)
            checking = false
            if ok { onDone(url) } else { error = "Bu adreste bir Habitat sunucusu bulunamadı." }
        }
    }

    static func looksLikeHabitat(_ base: URL) async -> Bool {
        var request = URLRequest(url: base.appendingPathComponent("manifest.webmanifest"))
        request.timeoutInterval = 10
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return json["start_url"] as? String != nil
    }
}
