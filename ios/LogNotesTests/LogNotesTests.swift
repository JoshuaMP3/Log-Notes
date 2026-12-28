import SafariServices
import WebKit
import XCTest
@testable import LogNotes

/// Runs inside the app, against the live site, logged out.
@MainActor
final class LogNotesTests: XCTestCase {
    private var app: LogViewController!

    override func setUp() async throws {
        let scene = UIApplication.shared.connectedScenes.first as! UIWindowScene
        app = scene.windows.first!.rootViewController as? LogViewController
        try await until("the site to load") { await self.js("return !!window.LNDownload && document.readyState === 'complete'") as? Bool == true }
    }

    override func tearDown() async throws {
        app.dismiss(animated: false)
        try await until("the app to be clear") { self.app.presentedViewController == nil }
    }

    private func js(_ code: String) async -> Any? {
        try? await app.web.callAsyncJavaScript(code, contentWorld: .page)
    }

    private func until(_ what: String, _ ready: () async -> Bool) async throws {
        for _ in 0..<150 {
            if await ready() { return }
            try await Task.sleep(for: .milliseconds(200))
        }
        XCTFail("Gave up waiting for \(what)")
    }

    private func picture(_ name: String) async throws {
        try await Task.sleep(for: .seconds(1.5))
        let window = app.view.window!
        let shot = XCTAttachment(image: UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        })
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testFrontPage() async throws {
        XCTAssertTrue(app.offline.isHidden)
        try await picture("front")
    }

    func testDownloadOpensTheShareSheet() async throws {
        _ = await js("LNDownload.save('log.csv', 'Pokémon,9', 'text/csv;charset=utf-8'); return 1")
        try await until("the share sheet") { self.app.presentedViewController is UIActivityViewController }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("log.csv")
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "Pokémon,9")
    }

    func testOutsideLinksOpenOverTheApp() async throws {
        _ = await js("const a = document.createElement('a'); a.href = 'https://www.themoviedb.org/'; document.body.append(a); a.click(); a.remove(); return 1")
        try await until("the browser") { self.app.presentedViewController is SFSafariViewController }
        XCTAssertTrue(LogViewController.isSite(app.web.url!))
    }

    func testNewTabLinksOpenOverTheApp() async throws {
        app.web.configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        _ = await js("const a = document.createElement('a'); a.href = 'terms.html'; a.target = '_blank'; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove(); return 1")
        try await until("the browser") { self.app.presentedViewController is SFSafariViewController }
        XCTAssertFalse(app.web.url!.path().contains("terms"))
    }

    /// Runs last (tests go in name order), because the page waits for as long as a question is open.
    func testZConfirmAsks() async throws {
        app.web.evaluateJavaScript("setTimeout(() => { window.said = confirm('Log out anyway?'); }, 300); 1", completionHandler: nil)
        try await until("the question") { (self.app.presentedViewController as? UIAlertController)?.message == "Log out anyway?" }
        let box = try XCTUnwrap(app.presentedViewController as? UIAlertController)
        XCTAssertEqual(box.actions.map(\.title), ["Cancel", "OK"])
        // UIKit has no public way to press a button from inside the app.
        typealias Press = @convention(block) (UIAlertAction) -> Void
        let press = unsafeBitCast(box.actions[1].value(forKey: "handler") as AnyObject, to: Press.self)
        app.dismiss(animated: false)
        press(box.actions[1])
        try await until("the answer to reach the page") { await self.js("return window.said") as? Bool == true }
    }

    func testBarFollowsTheLook() async throws {
        _ = await js("LNLook.show('dark'); return 1")
        try await until("the dark bar") { self.app.view.backgroundColor?.isDark == true }
        XCTAssertEqual(app.preferredStatusBarStyle, .lightContent)
        try await picture("dark")
        _ = await js("LNLook.show('light'); return 1")
        try await until("the light bar") { self.app.view.backgroundColor?.isDark == false }
    }

    func testCopyAndShareExist() async throws {
        let has = await js("return [typeof navigator.clipboard?.writeText, typeof navigator.share, String(navigator.canShare?.({files: [new File(['a'], 'a.png', {type: 'image/png'})]}))]") as? [String]
        XCTAssertEqual(has, ["function", "function", "true"])
    }

    func testWhichPagesStayInTheApp() {
        for u in ["https://joshuamp3.github.io/Log-Notes/?log=a", "https://joshuamp3.github.io/Log-Notes#login"] {
            XCTAssertTrue(LogViewController.isSite(URL(string: u)!), u)
        }
        for u in ["http://joshuamp3.github.io/Log-Notes/", "https://joshuamp3.github.io/Log-Notes-x/", "https://joshuamp3.github.io.x.com/Log-Notes/"] {
            XCTAssertFalse(LogViewController.isSite(URL(string: u)!), u)
        }
    }
}
