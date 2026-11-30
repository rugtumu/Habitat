import SwiftUI
import WebKit

struct WebShell: UIViewControllerRepresentable {
    let server: URL
    let onChangeServer: () -> Void

    func makeUIViewController(context: Context) -> WebViewController {
        WebViewController(server: server, onChangeServer: onChangeServer)
    }

    func updateUIViewController(_ controller: WebViewController, context: Context) {}
}

final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let server: URL
    private let onChangeServer: () -> Void
    private var webView: WKWebView!
    private var errorView: UIView?
    private var themeObservation: NSKeyValueObservation?
    private var statusStyle: UIStatusBarStyle = .lightContent
    private var downloadTargets: [ObjectIdentifier: URL] = [:]

    // Grafit's dark rail colour, so nothing flashes white before the page paints.
    private let grafit = UIColor(red: 0x14 / 255, green: 0x17 / 255, blue: 0x1A / 255, alpha: 1)

    init(server: URL, onChangeServer: @escaping () -> Void) {
        self.server = server
        self.onChangeServer = onChangeServer
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var preferredStatusBarStyle: UIStatusBarStyle { statusStyle }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = grafit

        let config = WKWebViewConfiguration()
        // Calls play remote audio and video without a tap, inline, as in Safari.
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = "Mobile/15E148 Safari/604.1 HabitatiOS/1.0"
        // iOS zooms into any text field with type under 16px and leaves the page
        // zoomed and shifted afterwards. A maximum scale stops that automatic
        // zoom; pinch zoom stays available because iOS ignores the limit for it.
        // The Habitat layout and Glyphs icons are switched on per browser, not by
        // the server, so a fresh install would open in Haven's plain layout. Turn
        // them on once, before theme-init reads the list, only while the member
        // has never chosen any plugins; later choices are left alone. The theme
        // still follows the server's default.
        config.userContentController.addUserScript(WKUserScript(source: """
            try {
              if (localStorage.getItem('haven_enabled_plugins') === null) {
                localStorage.setItem('haven_enabled_plugins',
                  JSON.stringify(['HabitatLayout.plugin.js', 'HavenGlyphs.plugin.js']));
              }
            } catch (e) {}
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.addUserScript(WKUserScript(source: """
            (function () {
              var meta = document.querySelector('meta[name=viewport]');
              if (meta && !/maximum-scale/.test(meta.content)) meta.content += ', maximum-scale=1';
            })();
            """, injectionTime: .atDocumentEnd, forMainFrameOnly: true))

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = grafit
        // The page lays itself out under the status bar and home indicator with
        // env(safe-area-inset-*), as the installed web app does.
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        // No swipe-back: Habitat's own drawers use horizontal swipes.
        webView.allowsBackForwardNavigationGestures = false
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif
        view.addSubview(webView)

        // The page's theme-color follows the open surface; match the status bar
        // text to it so it stays readable in both Grafit palettes.
        themeObservation = webView.observe(\.themeColor, options: [.initial, .new]) { [weak self] web, _ in
            self?.applyThemeColor(web.themeColor)
        }

        load()
    }

    private func load() {
        hideError()
        webView.load(URLRequest(url: server.appendingPathComponent("app")))
    }

    private func applyThemeColor(_ color: UIColor?) {
        guard let color else { return }
        var white: CGFloat = 0
        color.getWhite(&white, alpha: nil)
        let style: UIStatusBarStyle = white > 0.6 ? .darkContent : .lightContent
        if style != statusStyle {
            statusStyle = style
            setNeedsStatusBarAppearanceUpdate()
        }
    }

    private func isOwnHost(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.host?.lowercased() == server.host?.lowercased() && url.port == server.port
    }

    private func openOutside(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), ["http", "https", "mailto", "tel"].contains(scheme) else { return }
        UIApplication.shared.open(url)
    }

    // MARK: Navigation

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 preferences: WKWebpagePreferences) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        if action.shouldPerformDownload { return (.download, preferences) }
        guard let url = action.request.url else { return (.cancel, preferences) }
        // Embeds (video players, link previews) load in their own frames;
        // only a whole-page move away from the server leaves the app.
        if action.targetFrame?.isMainFrame == false { return (.allow, preferences) }
        if url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" || isOwnHost(url) {
            return (.allow, preferences)
        }
        openOutside(url)
        return (.cancel, preferences)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        response.canShowMIMEType ? .allow : .download
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let error = error as NSError
        // Cancelled loads and the ones handed to Safari or a download (WebKit's
        // "frame load interrupted", 102) are not failures.
        if error.code == NSURLErrorCancelled || (error.domain == "WebKitErrorDomain" && error.code == 102) { return }
        showError(error.localizedDescription)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // iOS reclaims a background page's memory; bring it back rather than
        // leaving a blank screen.
        webView.reload()
    }

    // MARK: Windows, permissions and dialogs

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // target="_blank": the server's own pages stay in the app, the rest go to Safari.
        if let url = action.request.url {
            if isOwnHost(url) { webView.load(action.request) } else { openOutside(url) }
        }
        return nil
    }

    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        // The member already granted the app camera and microphone access; do
        // not ask again for their own server, but do for anything embedded.
        origin.host.lowercased() == server.host?.lowercased() ? .grant : .prompt
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async {
        await withCheckedContinuation { done in
            present(alert(message, actions: [UIAlertAction(title: "Tamam", style: .default) { _ in done.resume() }]))
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await withCheckedContinuation { done in
            present(alert(message, actions: [
                UIAlertAction(title: "Vazgeç", style: .cancel) { _ in done.resume(returning: false) },
                UIAlertAction(title: "Tamam", style: .default) { _ in done.resume(returning: true) },
            ]))
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        await withCheckedContinuation { done in
            let sheet = alert(prompt, actions: [])
            sheet.addTextField { $0.text = defaultText }
            sheet.addAction(UIAlertAction(title: "Vazgeç", style: .cancel) { _ in done.resume(returning: nil) })
            sheet.addAction(UIAlertAction(title: "Tamam", style: .default) { _ in
                done.resume(returning: sheet.textFields?.first?.text ?? "")
            })
            present(sheet)
        }
    }

    private func alert(_ message: String, actions: [UIAlertAction]) -> UIAlertController {
        let sheet = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        actions.forEach(sheet.addAction)
        return sheet
    }

    private func present(_ controller: UIViewController) {
        var top: UIViewController = self
        while let next = top.presentedViewController { top = next }
        top.present(controller, animated: true)
    }

    // MARK: Downloads

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String) async -> URL? {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let target = folder.appendingPathComponent(suggestedFilename)
        downloadTargets[ObjectIdentifier(download)] = target
        return target
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloadTargets.removeValue(forKey: ObjectIdentifier(download)) else { return }
        // The share sheet offers Save to Files, Save Image and the other apps.
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = view
        share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 80, width: 1, height: 1)
        present(share)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadTargets.removeValue(forKey: ObjectIdentifier(download))
        present(alert("İndirme başarısız oldu: \(error.localizedDescription)",
                      actions: [UIAlertAction(title: "Tamam", style: .default)]))
    }

    // MARK: Error screen

    private func showError(_ message: String) {
        hideError()
        let host = UIHostingController(rootView: LoadErrorView(
            server: server.host ?? server.absoluteString,
            message: message,
            onRetry: { [weak self] in self?.load() },
            onChangeServer: onChangeServer))
        host.view.backgroundColor = grafit
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addChild(host)
        view.addSubview(host.view)
        host.didMove(toParent: self)
        errorView = host.view
    }

    private func hideError() {
        errorView?.removeFromSuperview()
        errorView = nil
        children.forEach { $0.removeFromParent() }
    }
}

struct LoadErrorView: View {
    let server: String
    let message: String
    let onRetry: () -> Void
    let onChangeServer: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "wifi.exclamationmark")
                .font(.system(size: 44))
                .foregroundStyle(.secondary)
            Text("\(server) adresine ulaşılamadı")
                .font(.headline)
                .multilineTextAlignment(.center)
            Text(message)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button("Tekrar dene", action: onRetry)
                .buttonStyle(.borderedProminent)
                .tint(.white)
                .foregroundStyle(.black)
            Button("Sunucuyu değiştir", action: onChangeServer)
                .foregroundStyle(.secondary)
        }
        .padding(32)
        .preferredColorScheme(.dark)
    }
}
