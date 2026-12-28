import SafariServices
import UIKit
import WebKit

/// Opens the live Log Notes site, so each site update arrives without a new app.
final class LogViewController: UIViewController {
    static let home = URL(string: "https://joshuamp3.github.io/Log-Notes/")!

    private(set) var web: WKWebView!
    private(set) lazy var offline = offlineView()
    private var barColor: NSKeyValueObservation?
    private var darkBar = false

    override var preferredStatusBarStyle: UIStatusBarStyle { darkBar ? .lightContent : .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        let setup = WKWebViewConfiguration()
        let bridge = try! String(contentsOf: Bundle.main.url(forResource: "bridge", withExtension: "js")!, encoding: .utf8)
        setup.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        setup.userContentController.add(Saver(self), name: "save")

        web = WKWebView(frame: .zero, configuration: setup)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false
        web.backgroundColor = .clear
        for v in [web!, offline] {
            v.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(v)
            NSLayoutConstraint.activate([
                v.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
                v.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
                v.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
                v.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            ])
        }
        offline.isHidden = true
        // The color from last time, so a dark log doesn't open with a light flash.
        paintBar(UserDefaults.standard.string(forKey: "bar").flatMap(UIColor.init(hex:)) ?? UIColor(hex: "E8EDF5")!)
        barColor = web.observe(\.themeColor) { [weak self] web, _ in
            MainActor.assumeIsolated {
                guard let color = web.themeColor else { return }
                UserDefaults.standard.set(color.hex, forKey: "bar")
                self?.paintBar(color)
            }
        }
        web.load(URLRequest(url: Self.home))
    }

    private func paintBar(_ color: UIColor) {
        view.backgroundColor = color
        darkBar = color.isDark
        setNeedsStatusBarAppearanceUpdate()
    }

    static func isSite(_ url: URL) -> Bool {
        url.scheme == "https" && url.host() == home.host() && (url.path() + "/").hasPrefix(home.path())
    }

    private func openOutside(_ url: URL) {
        switch url.scheme {
        case "https", "http": present(SFSafariViewController(url: url), animated: true)
        case "mailto": UIApplication.shared.open(url)
        default: break
        }
    }

    /// Hands a downloaded file to the share sheet, which has Save to Files.
    func save(name: String, data: Data) {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(URL(fileURLWithPath: name).lastPathComponent)
        do {
            try data.write(to: file)
        } catch {
            tell("The file couldn’t be saved.")
            return
        }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
        present(sheet, animated: true)
    }

    private func tell(_ text: String) {
        let box = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        box.addAction(UIAlertAction(title: "OK", style: .default))
        present(box, animated: true)
    }

    private func offlineView() -> UIView {
        let text = UILabel()
        text.text = "Log Notes needs the internet, and this phone can’t reach it right now."
        text.font = .preferredFont(forTextStyle: .title3)
        text.textColor = UIColor(hex: "091726")
        text.textAlignment = .center
        text.numberOfLines = 0
        let again = UIButton(configuration: .filled(), primaryAction: UIAction(title: "Try again") { [weak self] _ in
            self?.web.load(URLRequest(url: Self.home))
        })
        again.tintColor = UIColor(hex: "6A54A6")
        let stack = UIStackView(arrangedSubviews: [text, again])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 20
        stack.translatesAutoresizingMaskIntoConstraints = false
        let box = UIView()
        box.backgroundColor = UIColor(hex: "E8EDF5")
        box.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: box.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -32),
        ])
        return box
    }
}

extension LogViewController: WKNavigationDelegate {
    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        // No target frame means a link that asked for a new tab; createWebViewWith below handles it.
        guard let url = action.request.url, let frame = action.targetFrame, frame.isMainFrame else { return .allow }
        if Self.isSite(url) || url.scheme == "about" { return .allow }
        openOutside(url)
        return .cancel
    }

    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
        offline.isHidden = true
    }

    func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        // A page that was replaced or handed to the browser counts as a failure too, but nothing is wrong.
        if e.domain == NSURLErrorDomain && e.code != NSURLErrorCancelled { offline.isHidden = false }
    }

    func webViewWebContentProcessDidTerminate(_ web: WKWebView) {
        web.reload()
    }
}

extension LogViewController: WKUIDelegate {
    /// Links that ask for a new tab, such as the terms on the sign-up page, open over the app and leave the page as it is.
    func webView(_ web: WKWebView, createWebViewWith setup: WKWebViewConfiguration, for action: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { openOutside(url) }
        return nil
    }

    func webView(_ web: WKWebView, runJavaScriptAlertPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo) async {
        _ = await ask(text, canCancel: false)
    }

    func webView(_ web: WKWebView, runJavaScriptConfirmPanelWithMessage text: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await ask(text, canCancel: true)
    }

    private func ask(_ text: String, canCancel: Bool) async -> Bool {
        await withCheckedContinuation { answer in
            // WebKit needs an answer even when the question can't be shown.
            guard presentedViewController == nil else { return answer.resume(returning: false) }
            let box = UIAlertController(title: nil, message: text, preferredStyle: .alert)
            if canCancel { box.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer.resume(returning: false) }) }
            box.addAction(UIAlertAction(title: "OK", style: .default) { _ in answer.resume(returning: true) })
            present(box, animated: true)
        }
    }
}

/// Receives files from bridge.js. Separate from the view controller, because the web view would otherwise keep it alive forever.
private final class Saver: NSObject, WKScriptMessageHandler {
    private weak var to: LogViewController?

    init(_ to: LogViewController) { self.to = to }

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let file = message.body as? [String: String], let name = file["name"],
              let data = file["data"].flatMap({ Data(base64Encoded: $0) }) else { return }
        to?.save(name: name, data: data)
    }
}

extension UIColor {
    convenience init?(hex: String) {
        guard hex.count == 6, let n = Int(hex, radix: 16) else { return nil }
        self.init(red: CGFloat(n >> 16) / 255, green: CGFloat(n >> 8 & 255) / 255, blue: CGFloat(n & 255) / 255, alpha: 1)
    }

    private var rgb: [CGFloat] {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0
        getRed(&r, green: &g, blue: &b, alpha: nil)
        return [r, g, b].map { min(max($0, 0), 1) }
    }

    var hex: String { rgb.map { String(format: "%02X", Int(($0 * 255).rounded())) }.joined() }
    var isDark: Bool { let c = rgb; return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 0.55 }
}
