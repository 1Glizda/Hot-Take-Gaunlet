import Cocoa
import CoreText
import WebKit

let FALLBACK_PROJECT_ROOT = "__PROJECT_ROOT__"
let DEFAULT_PORT = 3001

/// Label cell that centres its text vertically (plain NSTextField draws it at the top of a tall frame)
final class CenteredTextCell: NSTextFieldCell {
    override func drawingRect(forBounds rect: NSRect) -> NSRect {
        let h = cellSize(forBounds: rect).height
        return NSRect(x: rect.minX, y: rect.minY + (rect.height - h) / 2, width: rect.width, height: h)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var logScrollView: NSScrollView!
    private var logTextView: NSTextView!

    private var statusDot: NSView!
    private var statusLabel: NSTextField!
    private var roomLabel: NSTextField!
    private var urlButton: NSButton!
    private var modeToggleBtn: NSButton!
    private var logsToggleBtn: NSButton!

    private var serverProcess: Process?
    private var serverPort: Int = DEFAULT_PORT
    private var roomCode: String = "----"
    private var joinUrl: String = ""
    private var onlineMode = false
    private var showingLogs = false
    private var panelLoaded = false
    private var isQuitting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        buildMenuBar()
        buildWindow()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        startServer()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        isQuitting = true
        stopServerSync()
    }

    private func resolveProjectRoot() -> URL {
        let fm = FileManager.default
        let siblingDir = Bundle.main.bundleURL.deletingLastPathComponent()
        if fm.fileExists(atPath: siblingDir.appendingPathComponent("server/index.mjs").path) {
            return siblingDir
        }
        return URL(fileURLWithPath: FALLBACK_PROJECT_ROOT)
    }

    private func resolveNodeExecutable() -> String {
        let candidates = [
            "/opt/homebrew/opt/node@20/bin/node",
            "/opt/homebrew/bin/node",
            "/usr/local/opt/node@20/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node"
        ]
        for path in candidates {
            if FileManager.default.isExecutableFile(atPath: path) {
                return path
            }
        }
        return "/usr/bin/env"
    }

    private func buildMenuBar() {
        let mainMenu = NSMenu()

        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Tee K.O. LAN", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Quit Tee K.O. LAN", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        let gameItem = NSMenuItem()
        mainMenu.addItem(gameItem)
        let gameMenu = NSMenu(title: "Game")
        gameMenu.addItem(withTitle: "BIG SCREEN (TV)", action: #selector(openBigScreen), keyEquivalent: "b")
        gameMenu.addItem(withTitle: "Open 1080p Tutorial", action: #selector(openTutorial), keyEquivalent: "u")
        gameMenu.addItem(withTitle: "Open Mobile Controller", action: #selector(openPlayerTest), keyEquivalent: "p")
        gameMenu.addItem(withTitle: "Copy Join URL", action: #selector(copyJoinUrl), keyEquivalent: "l")
        gameMenu.addItem(withTitle: "Toggle LAN / Internet Tunnel Mode", action: #selector(toggleHostingMode), keyEquivalent: "i")
        gameMenu.addItem(NSMenuItem.separator())
        gameMenu.addItem(withTitle: "Toggle Server Logs", action: #selector(toggleLogs), keyEquivalent: "t")
        gameMenu.addItem(withTitle: "Restart Server", action: #selector(restartServer), keyEquivalent: "r")
        gameItem.submenu = gameMenu

        let editItem = NSMenuItem()
        mainMenu.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }

    private func buildWindow() {
        let frame = NSRect(x: 0, y: 0, width: 1180, height: 780)
        window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Tee K.O. LAN — Dojo Control Panel"
        window.minSize = NSSize(width: 900, height: 600)
        window.center()
        window.delegate = self
        window.appearance = NSAppearance(named: .darkAqua)
        window.titlebarAppearsTransparent = true // title bar takes the window colour
        window.backgroundColor = NSColor(calibratedRed: 0.043, green: 0.071, blue: 0.125, alpha: 1.0) // #0B1220

        let root = NSView(frame: frame)
        root.translatesAutoresizingMaskIntoConstraints = false
        window.contentView = root

        // Top Dojo Control Bar
        let bar = NSView()
        bar.wantsLayer = true
        bar.layer?.backgroundColor = NSColor(calibratedRed: 0.086, green: 0.125, blue: 0.200, alpha: 1.0).cgColor // #162033
        bar.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(bar)

        let divider = NSView()
        divider.wantsLayer = true
        divider.layer?.backgroundColor = NSColor(calibratedRed: 1.0, green: 0.824, blue: 0.247, alpha: 0.35).cgColor // Sunburst Gold
        divider.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(divider)

        statusDot = NSView()
        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 5
        statusDot.layer?.backgroundColor = NSColor.systemYellow.cgColor
        statusDot.translatesAutoresizingMaskIntoConstraints = false

        statusLabel = makeLabel("STARTING…", size: 12, bold: true, color: NSColor(calibratedRed: 1.0, green: 0.824, blue: 0.247, alpha: 1.0))

        roomLabel = NSTextField(labelWithString: "")
        roomLabel.cell = CenteredTextCell(textCell: "ROOM ----")
        roomLabel.isBordered = false
        roomLabel.isEditable = false
        roomLabel.drawsBackground = false
        roomLabel.font = displayFont(19)
        roomLabel.textColor = NSColor(calibratedRed: 1.000, green: 0.824, blue: 0.247, alpha: 1.0)
        roomLabel.alignment = .center
        roomLabel.translatesAutoresizingMaskIntoConstraints = false
        roomLabel.wantsLayer = true
        roomLabel.layer?.backgroundColor = NSColor(calibratedRed: 0.027, green: 0.047, blue: 0.086, alpha: 1.0).cgColor
        roomLabel.layer?.cornerRadius = 8
        roomLabel.layer?.borderWidth = 1
        roomLabel.layer?.borderColor = NSColor(white: 1, alpha: 0.12).cgColor

        statusLabel.font = displayFont(16)
        urlButton = NSButton(title: "Starting Tee K.O. server…", target: self, action: #selector(copyJoinUrl))
        urlButton.bezelStyle = .inline
        urlButton.isBordered = false
        urlButton.contentTintColor = NSColor(calibratedRed: 0.561, green: 0.973, blue: 1.0, alpha: 1.0) // #8FF8FF
        urlButton.font = NSFont.monospacedSystemFont(ofSize: 12, weight: .medium)
        urlButton.toolTip = "Click to copy the join link"
        urlButton.lineBreakMode = .byTruncatingMiddle // shrinks instead of running into the buttons
        urlButton.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        urlButton.translatesAutoresizingMaskIntoConstraints = false

        modeToggleBtn = makeActionButton("LAN MODE", accent: NSColor(calibratedRed: 0.10, green: 0.42, blue: 0.45, alpha: 1.0), action: #selector(toggleHostingMode))
        let bigScreenBtn = makeActionButton("BIG SCREEN (TV)", accent: NSColor(calibratedRed: 0.953, green: 0.161, blue: 0.220, alpha: 1.0), action: #selector(openBigScreen))
        let tutorialBtn = makeActionButton("TUTORIAL", accent: NSColor(calibratedRed: 1.000, green: 0.824, blue: 0.247, alpha: 1.0), text: NSColor(calibratedRed: 0.043, green: 0.071, blue: 0.125, alpha: 1.0), action: #selector(openTutorial))
        let playerBtn = makeActionButton("TEST PHONE", accent: NSColor(calibratedRed: 0.114, green: 0.165, blue: 0.259, alpha: 1.0), action: #selector(openPlayerTest))
        let restartBtn = makeActionButton("RESTART", accent: NSColor(calibratedRed: 0.114, green: 0.165, blue: 0.259, alpha: 1.0), action: #selector(restartServer))
        logsToggleBtn = makeActionButton("LOGS", accent: NSColor(calibratedRed: 0.114, green: 0.165, blue: 0.259, alpha: 1.0), action: #selector(toggleLogs))

        for v in [statusDot!, statusLabel!, roomLabel!, urlButton!, modeToggleBtn!, bigScreenBtn, tutorialBtn, playerBtn, restartBtn, logsToggleBtn!] {
            bar.addSubview(v)
        }

        // Main WebView (Tee K.O. Host & Selfie Moderation Panel)
        let webCfg = WKWebViewConfiguration()
        webView = WKWebView(frame: .zero, configuration: webCfg)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.setValue(false, forKey: "drawsBackground")
        root.addSubview(webView)

        // Logs view (hidden by default)
        logScrollView = NSScrollView()
        logScrollView.translatesAutoresizingMaskIntoConstraints = false
        logScrollView.hasVerticalScroller = true
        logScrollView.isHidden = true
        logScrollView.backgroundColor = NSColor(calibratedRed: 0.03, green: 0.05, blue: 0.09, alpha: 1.0)

        logTextView = NSTextView()
        logTextView.isEditable = false
        logTextView.isSelectable = true
        logTextView.backgroundColor = NSColor(calibratedRed: 0.03, green: 0.05, blue: 0.09, alpha: 1.0)
        logTextView.textColor = NSColor(calibratedRed: 0.72, green: 1.0, blue: 0.38, alpha: 1.0)
        logTextView.font = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
        logTextView.autoresizingMask = [.width]
        logScrollView.documentView = logTextView
        root.addSubview(logScrollView)

        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: root.topAnchor),
            bar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            bar.heightAnchor.constraint(equalToConstant: 64),

            divider.topAnchor.constraint(equalTo: bar.bottomAnchor),
            divider.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            divider.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            divider.heightAnchor.constraint(equalToConstant: 1),

            statusDot.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 16),
            statusDot.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            statusDot.widthAnchor.constraint(equalToConstant: 10),
            statusDot.heightAnchor.constraint(equalToConstant: 10),

            statusLabel.leadingAnchor.constraint(equalTo: statusDot.trailingAnchor, constant: 7),
            statusLabel.centerYAnchor.constraint(equalTo: bar.centerYAnchor),

            roomLabel.leadingAnchor.constraint(equalTo: statusLabel.trailingAnchor, constant: 14),
            roomLabel.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            roomLabel.widthAnchor.constraint(equalToConstant: 128),
            roomLabel.heightAnchor.constraint(equalToConstant: 34),

            urlButton.leadingAnchor.constraint(equalTo: roomLabel.trailingAnchor, constant: 14),
            urlButton.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            urlButton.trailingAnchor.constraint(lessThanOrEqualTo: modeToggleBtn.leadingAnchor, constant: -14),

            logsToggleBtn.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -16),
            logsToggleBtn.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            logsToggleBtn.heightAnchor.constraint(equalToConstant: 32),

            restartBtn.trailingAnchor.constraint(equalTo: logsToggleBtn.leadingAnchor, constant: -8),
            restartBtn.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            restartBtn.heightAnchor.constraint(equalToConstant: 32),

            playerBtn.trailingAnchor.constraint(equalTo: restartBtn.leadingAnchor, constant: -8),
            playerBtn.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            playerBtn.heightAnchor.constraint(equalToConstant: 32),

            tutorialBtn.trailingAnchor.constraint(equalTo: playerBtn.leadingAnchor, constant: -8),
            tutorialBtn.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            tutorialBtn.heightAnchor.constraint(equalToConstant: 32),

            bigScreenBtn.trailingAnchor.constraint(equalTo: tutorialBtn.leadingAnchor, constant: -8),
            bigScreenBtn.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            bigScreenBtn.heightAnchor.constraint(equalToConstant: 32),

            modeToggleBtn.trailingAnchor.constraint(equalTo: bigScreenBtn.leadingAnchor, constant: -8),
            modeToggleBtn.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            modeToggleBtn.heightAnchor.constraint(equalToConstant: 32),

            webView.topAnchor.constraint(equalTo: divider.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: root.bottomAnchor),

            logScrollView.topAnchor.constraint(equalTo: divider.bottomAnchor),
            logScrollView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            logScrollView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            logScrollView.bottomAnchor.constraint(equalTo: root.bottomAnchor),
        ])
    }

    private func makeLabel(_ text: String, size: CGFloat, bold: Bool, color: NSColor) -> NSTextField {
        let lbl = NSTextField(labelWithString: text)
        lbl.font = bold ? NSFont.systemFont(ofSize: size, weight: .bold) : NSFont.systemFont(ofSize: size)
        lbl.textColor = color
        lbl.translatesAutoresizingMaskIntoConstraints = false
        return lbl
    }

    // The game's own display face, loaded from the project for this process only
    private lazy var displayFontLoaded: Bool = {
        let url = resolveProjectRoot().appendingPathComponent("assets/fonts/ChineseRocks-Bold.ttf")
        return CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
    }()

    private func displayFont(_ size: CGFloat) -> NSFont {
        _ = displayFontLoaded
        return NSFontManager.shared.font(withFamily: "ChineseRocks", traits: [], weight: 5, size: size)
            ?? NSFont.systemFont(ofSize: size, weight: .heavy)
    }

    private func makeActionButton(_ title: String, accent: NSColor, text: NSColor = .white, action: Selector) -> NSButton {
        let btn = NSButton(title: "  \(title)  ", target: self, action: action)
        btn.bezelStyle = .rounded
        btn.isBordered = false
        btn.wantsLayer = true
        btn.layer?.backgroundColor = accent.cgColor
        btn.layer?.cornerRadius = 8
        btn.layer?.borderWidth = 1
        btn.layer?.borderColor = NSColor(white: 1, alpha: 0.12).cgColor
        btn.contentTintColor = text
        btn.font = displayFont(16)
        btn.translatesAutoresizingMaskIntoConstraints = false
        return btn
    }

    private func appendLog(_ text: String) {
        DispatchQueue.main.async {
            let attr = NSAttributedString(
                string: text,
                attributes: [
                    .foregroundColor: NSColor(calibratedRed: 0.72, green: 1.0, blue: 0.38, alpha: 1.0),
                    .font: NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
                ]
            )
            self.logTextView.textStorage?.append(attr)
            self.logTextView.scrollToEndOfDocument(nil)
        }
    }

    private func startServer() {
        stopServerSync()
        panelLoaded = false
        roomCode = "----"
        joinUrl = ""

        DispatchQueue.main.async {
            self.statusDot.layer?.backgroundColor = NSColor.systemYellow.cgColor
            self.statusLabel.stringValue = "STARTING…"
            self.roomLabel.stringValue = "ROOM ----"
            self.urlButton.title = self.onlineMode ? "Starting Cloudflare Tunnel…" : "Starting Tee K.O. LAN server…"
        }

        let projectRoot = resolveProjectRoot()
        let serverScript = projectRoot.appendingPathComponent("server/index.mjs")
        guard FileManager.default.fileExists(atPath: serverScript.path) else {
            appendLog("[ERROR] Cannot find server/index.mjs in \(projectRoot.path)\n")
            DispatchQueue.main.async {
                self.statusDot.layer?.backgroundColor = NSColor.systemRed.cgColor
                self.statusLabel.stringValue = "MISSING FILES"
            }
            return
        }

        let proc = Process()
        let nodePath = resolveNodeExecutable()
        proc.currentDirectoryURL = projectRoot
        var args: [String] = []
        if nodePath == "/usr/bin/env" {
            args.append("node")
        }
        args.append(serverScript.path)
        args.append(contentsOf: ["--port", String(serverPort)])
        if onlineMode {
            args.append("--online")
        }
        proc.executableURL = URL(fileURLWithPath: nodePath)
        proc.arguments = args

        var env = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let extraPath = "\(home)/.local/bin:/opt/homebrew/opt/node@20/bin:/opt/homebrew/bin:/usr/local/opt/node@20/bin:/usr/local/bin:/usr/bin:/bin"
        env["PATH"] = extraPath + ":" + (env["PATH"] ?? "")
        proc.environment = env

        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = pipe

        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let chunk = String(data: data, encoding: .utf8) else { return }
            self?.handleServerOutput(chunk)
        }

        proc.terminationHandler = { [weak self] p in
            guard let self = self else { return }
            pipe.fileHandleForReading.readabilityHandler = nil
            self.appendLog("\n[Launcher] Server exited with code \(p.terminationStatus)\n")
            if !self.isQuitting {
                DispatchQueue.main.async {
                    self.statusDot.layer?.backgroundColor = NSColor.systemRed.cgColor
                    self.statusLabel.stringValue = "STOPPED"
                }
            }
        }

        do {
            appendLog("[Launcher] Starting \(nodePath) \(args.joined(separator: " "))\n")
            try proc.run()
            self.serverProcess = proc
        } catch {
            appendLog("[ERROR] Failed to launch Node server: \(error.localizedDescription)\n")
            DispatchQueue.main.async {
                self.statusDot.layer?.backgroundColor = NSColor.systemRed.cgColor
                self.statusLabel.stringValue = "LAUNCH FAILED"
            }
        }
    }

    private func handleServerOutput(_ chunk: String) {
        appendLog(chunk)
        for rawLine in chunk.split(separator: "\n") {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("Room Code") {
                if let colon = line.firstIndex(of: ":") {
                    roomCode = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
                }
            }
            if line.hasPrefix("Mobile Play:") {
                joinUrl = line.replacingOccurrences(of: "Mobile Play:", with: "").trimmingCharacters(in: .whitespaces)
            }
            if let range = line.range(of: "https://[a-zA-Z0-9-]+\\.trycloudflare\\.com", options: .regularExpression) {
                let pubBase = String(line[range])
                let pubJoin = "\(pubBase)/play?room=\(roomCode)"
                joinUrl = pubJoin
                DispatchQueue.main.async {
                    self.statusDot.layer?.backgroundColor = NSColor.systemTeal.cgColor
                    self.statusLabel.stringValue = "INTERNET"
                    self.urlButton.title = "\(pubJoin)"
                }
            }
        }

        if roomCode != "----" && !panelLoaded {
            panelLoaded = true
            DispatchQueue.main.async {
                self.statusDot.layer?.backgroundColor = NSColor.systemGreen.cgColor
                self.statusLabel.stringValue = self.onlineMode ? "TUNNEL…" : "LIVE"
                self.roomLabel.stringValue = "ROOM \(self.roomCode)"
                if !self.joinUrl.isEmpty {
                    self.urlButton.title = "\(self.joinUrl)"
                }
                if let url = URL(string: "http://127.0.0.1:\(self.serverPort)/host") {
                    self.webView.load(URLRequest(url: url))
                }
            }
        }
    }

    private func stopServerSync() {
        guard let proc = serverProcess else { return }
        serverProcess = nil
        if proc.isRunning {
            proc.terminate()
            let deadline = Date().addingTimeInterval(2.5)
            while proc.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
            }
        }
    }

    private func openUrlInPreferredBrowser(_ urlString: String, preferChrome: Bool) {
        guard let url = URL(string: urlString) else { return }
        if preferChrome {
            let chromePaths = [
                "/Applications/Google Chrome.app",
                "/Applications/Brave Browser.app",
                "/Applications/Firefox.app"
            ]
            for appPath in chromePaths where FileManager.default.fileExists(atPath: appPath) {
                let cfg = NSWorkspace.OpenConfiguration()
                NSWorkspace.shared.open([url], withApplicationAt: URL(fileURLWithPath: appPath), configuration: cfg, completionHandler: nil)
                return
            }
        }
        NSWorkspace.shared.open(url)
    }

    @objc private func openBigScreen() {
        openUrlInPreferredBrowser("http://localhost:\(serverPort)/screen", preferChrome: true)
    }

    @objc private func openTutorial() {
        openUrlInPreferredBrowser("http://localhost:\(serverPort)/tutorial/", preferChrome: true)
    }

    @objc private func openPlayerTest() {
        let target = "http://localhost:\(serverPort)/play?room=\(roomCode)"
        openUrlInPreferredBrowser(target, preferChrome: false)
    }

    @objc private func copyJoinUrl() {
        guard !joinUrl.isEmpty else { return }
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(joinUrl, forType: .string)
        let prev = urlButton.title
        urlButton.title = "Copied \(joinUrl)!"
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            if self.urlButton.title.hasPrefix("Copied ") {
                self.urlButton.title = prev
            }
        }
    }

    @objc private func toggleHostingMode() {
        onlineMode.toggle()
        modeToggleBtn.title = onlineMode ? "  INTERNET MODE  " : "  LAN MODE  "
        modeToggleBtn.layer?.backgroundColor = onlineMode
            ? NSColor(calibratedRed: 0.12, green: 0.56, blue: 0.34, alpha: 1.0).cgColor
            : NSColor(calibratedRed: 0.10, green: 0.42, blue: 0.45, alpha: 1.0).cgColor
        startServer()
    }

    @objc private func toggleLogs() {
        showingLogs.toggle()
        webView.isHidden = showingLogs
        logScrollView.isHidden = !showingLogs
        logsToggleBtn.title = showingLogs ? "  PANEL  " : "  LOGS  "
    }

    @objc private func restartServer() {
        startServer()
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
