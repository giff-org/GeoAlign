import AppKit
import WebKit

@MainActor final class Tab: NSObject, WKWebExtensionTab, WKWebExtensionWindow {
    let view: WKWebView
    init(_ view: WKWebView) { self.view = view }
    func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] { [self] }
    func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { self }
    func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { self }
    func webView(for context: WKWebExtensionContext) -> WKWebView? { view }
}

@main struct SafariTest {
    @MainActor static func main() async {
        do {
            try await run()
        } catch {
            print("WebKit error: \(error)")
            exit(1)
        }
    }

    // Wait for actual script results instead of assuming a fixed page load time.
    @MainActor static func expect(_ view: WKWebView, _ expression: String) async throws {
        for _ in 0..<80 {
            if (try? await view.evaluateJavaScript(expression)) as? Bool == true { return }
            try await Task.sleep(for: .milliseconds(50))
        }
        throw NSError(domain: "GeoAlign", code: 1, userInfo: [NSLocalizedDescriptionKey: "Timeout: " + expression])
    }

    @MainActor static func run() async throws {
        _ = NSApplication.shared
        let bundle = Bundle(path: CommandLine.arguments[1])!
        let host = "127.0.0.1:" + CommandLine.arguments[2]
        let ext = try await WKWebExtension(appExtensionBundle: bundle)
        let ctx = WKWebExtensionContext(for: ext)
        let controller = WKWebExtensionController(configuration: .nonPersistent())
        for permission in ext.requestedPermissions { ctx.setPermissionStatus(.grantedExplicitly, for: permission) }
        for match in ext.requestedPermissionMatchPatterns { ctx.setPermissionStatus(.grantedExplicitly, for: match) }
        try controller.load(ctx)
        try await ctx.loadBackgroundContent()

        let size = CGRect(x: 0, y: 0, width: 1100, height: 800)
        let ui = WKWebView(frame: size, configuration: ctx.webViewConfiguration!)
        ui.load(URLRequest(url: ctx.baseURL.appendingPathComponent("popup.html")))
        try await expect(ui, "document.querySelector('h1')?.textContent === 'GeoAlign'")

        func rpc(_ method: String, _ args: [Any]) async throws {
            _ = try await ui.callAsyncJavaScript(
                """
                const result = await chrome.runtime.sendMessage({method,args});
                if (result?.error) throw Error(result.error);
                """, arguments: ["method": method, "args": args], in: nil, contentWorld: .page)
        }
        let config = WKWebViewConfiguration()
        config.webExtensionController = controller
        let page = WKWebView(frame: size, configuration: config)
        let tab = Tab(page)
        controller.didOpenWindow(tab)
        controller.didFocusWindow(tab)
        controller.didActivateTab(tab)
        defer { controller.didCloseWindow(tab) }

        func navigate(_ name: String) async throws {
            page.load(URLRequest(url: URL(string: "http://" + host + "/" + name)!))
            try await expect(page, "location.pathname === '/\(name)' && document.readyState === 'complete'")
        }
        func checkLocation(_ latitude: Int, _ longitude: Int) async throws {
            _ = try await page.callAsyncJavaScript(
                """
                const coords = await new Promise((resolve,reject) => {
                  navigator.geolocation.getCurrentPosition(p=>resolve(p.coords),reject);
                  setTimeout(()=>reject(Error('location timeout')),3000);
                });
                if (coords.latitude !== latitude || coords.longitude !== longitude) throw Error('wrong coordinates');
                const watched = await new Promise((resolve, reject) => {
                  const id = navigator.geolocation.watchPosition(p => {
                    navigator.geolocation.clearWatch(id);
                    resolve(p.coords);
                  }, reject);
                  setTimeout(() => reject(Error('watch timeout')), 3000);
                });
                if (watched.latitude !== latitude || watched.longitude !== longitude) throw Error('wrong watch result');
                """, arguments: ["latitude": latitude, "longitude": longitude], in: nil, contentWorld: .page)
        }

        try await navigate("baseline")
        let original = try await page.evaluateJavaScript("document.body.innerText") as! String
        let nativeLanguage = try await page.evaluateJavaScript("navigator.language") as! String
        ui.reload()
        try await expect(ui, "document.body.innerText.includes('\(host)')")
        print("Popup recognized current tab")
        try await rpc(
            "setGlobalProfile",
            [
                [
                    "mode": "fixed",
                    "fixedPos": [
                        "latitude": 34, "longitude": 118,
                        "regional": ["timeZone": "America/Chicago", "locale": "fr-CA"],
                    ],
                ]
            ])
        try await navigate("global")
        try await expect(
            page,
            "document.body.innerText === 'fr-CA' && navigator.language === 'fr-CA' && Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/Chicago'"
        )
        try await checkLocation(34, 118)
        _ = try await page.callAsyncJavaScript(
            """
            const value = await fetch('/data').then(r=>r.text());
            if (!value.includes('fr-CA')) throw Error('subresource header mismatch: '+value);
            """, arguments: [:], in: nil, contentWorld: .page)
        try await expect(ui, "document.body.innerText.includes('34.00000')")
        print("Global coordinates, time zone, page language, HTTP header and popup passed")

        // WebKit can return shared empty dictionaries. The first rule must not pollute the cache.
        try await rpc("setDomainRule", [host, ["mode": "real"]])
        try await navigate("native")
        _ = try await page.callAsyncJavaScript(
            "if(document.body.innerText !== original) throw Error('header not restored')",
            arguments: ["original": original], in: nil, contentWorld: .page)
        _ = try await ui.callAsyncJavaScript(
            """
            const st = (await chrome.storage.local.get('global')).global;
            if(st.domainRules[host]?.mode!=='real'||st.domainLevel[host]!=='real'||st.cachedPos[host]) throw Error('rule alias');
            const log = (await chrome.storage.session.get('requestLog')).requestLog;
            if (log?.[0]?.domain !== host) throw Error('missing session log');
            """, arguments: ["host": host], in: nil, contentWorld: .page)
        try await rpc(
            "setDomainRule",
            [
                host,
                [
                    "mode": "fixed",
                    "fixedPos": [
                        "latitude": 13, "longitude": 14,
                        "regional": ["timeZone": "Asia/Tokyo", "locale": "ja-JP"],
                    ],
                ],
            ])
        try await navigate("site")
        try await expect(
            page,
            "document.body.innerText === 'ja-JP' && navigator.language === 'ja-JP' && Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Tokyo'"
        )
        try await checkLocation(13, 14)
        try await expect(ui, "document.body.innerText.includes('13.00000')")
        _ = try await ui.evaluateJavaScript("document.querySelector('details summary').click()")
        try await expect(ui, "document.querySelector('dd')?.innerText.includes('Asia/Tokyo')")
        try await rpc("setPaused", [true])
        try await expect(page, "navigator.language === '\(nativeLanguage)'")
        try await navigate("pause")
        _ = try await page.callAsyncJavaScript(
            "if(document.body.innerText !== original) throw Error('pause failed')",
            arguments: ["original": original], in: nil, contentWorld: .page)
        print("Site override, native exception, cache isolation, request log and pause passed")

        try await rpc("setGlobalProfile", [["mode": "real"]])
        try await rpc(
            "setDomainRule",
            [
                "*.example.org",
                [
                    "mode": "fixed",
                    "fixedPos": [
                        "latitude": 40, "longitude": 70,
                        "regional": ["timeZone": "Europe/Paris", "locale": "fr-FR"],
                    ],
                ],
            ])
        _ = try await ui.callAsyncJavaScript(
            """
            const backup = await chrome.runtime.sendMessage({method:'exportConfig',args:[]});
            const restored = await chrome.runtime.sendMessage({method:'importConfig',args:[backup]});
            if (!restored.ok || restored.counts.rules!==2) throw Error('backup round trip failed');
            """, arguments: [:], in: nil, contentWorld: .page)
        try await rpc("setGlobalProfile", [["mode": "medium"]])
        ui.load(URLRequest(url: ctx.baseURL.appendingPathComponent("options.html")))
        try await expect(
            ui, "location.pathname === '/options.html' && document.querySelectorAll('[role=tab]').length===4")
        _ = try await ui.evaluateJavaScript("document.querySelectorAll('[role=tab]')[2].focus()")
        try await expect(ui, "document.querySelector('ol')?.innerText.includes('\(host)')")
        _ = try await ui.evaluateJavaScript("document.querySelectorAll('[role=tab]')[0].focus()")
        try await expect(ui, "document.querySelectorAll('[role=slider]').length === 2")
        _ = try await ui.evaluateJavaScript("document.querySelector('[role=tabpanel] .pick').click()")
        try await expect(ui, "document.querySelector('input[name=latitude]') && !!document.querySelector('details[open]')")
        try await rpc("setGlobalProfile", [["mode": "fixed", "fixedPos": ["latitude": 34, "longitude": 118]]])
        try await expect(ui, "document.body.innerText.includes('34.00000, 118.00000')")
        _ = try await ui.evaluateJavaScript("document.querySelector('button[aria-haspopup=dialog]').click()")
        try await expect(ui, "!!document.querySelector('[role=dialog]')")
        _ = try await ui.evaluateJavaScript("document.querySelector('[role=dialog] button:not([aria-label])').click()")
        try await expect(ui, "document.querySelector('[role=dialog] b')?.textContent.includes('34.00000, 118.00000 · ±')")
        try await expect(ui, "performance.getEntriesByType('resource').every(r => !/^https?:/.test(r.name))")
        if let error = ctx.errors.first { throw error }
        print("Workspace loaded with no WebKit extension errors")
    }
}
