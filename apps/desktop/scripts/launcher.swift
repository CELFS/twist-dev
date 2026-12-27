// Local macOS entry point. Built by pnpm package:mac, opened from dist/current/Twist Dev.app.
import AppKit

let current = Bundle.main.bundleURL.deletingLastPathComponent().resolvingSymlinksInPath()
let dist = current.deletingLastPathComponent()
let links = ["build", "previous"]

func verifiedApp(_ link: String) -> URL? {
    guard let destination = try? FileManager.default.destinationOfSymbolicLink(atPath: current.appendingPathComponent(link).path),
          destination.range(of: #"^\.\./[0-9]+\.[0-9]+\.[0-9]+/builds/[0-9a-f]{40}/mac(-arm64)?\z"#,
                            options: .regularExpression) != nil else { return nil }
    let folder = dist.appendingPathComponent(String(destination.dropFirst(3)))
    let app = folder.appendingPathComponent("Twist Dev.app")
    let hash = folder.deletingLastPathComponent().lastPathComponent
    guard app.resolvingSymlinksInPath().path == app.path else { return nil }

    let verify = Process()
    verify.executableURL = URL(fileURLWithPath: "/usr/bin/codesign")
    verify.arguments = ["--verify", "--deep", "--strict",
                        "-R=identifier \"dev.twist.desktop\" and cdhash H\"\(hash)\"", app.path]
    do {
        try verify.run()
        verify.waitUntilExit()
        return verify.terminationStatus == 0 ? app : nil
    } catch {
        return nil
    }
}

func launch(_ index: Int) {
    guard index < links.count else {
        let alert = NSAlert()
        alert.messageText = Bundle.main.localizedString(forKey: "localLaunchFailed", value: nil, table: nil)
        alert.runModal()
        exit(1)
    }
    guard let app = verifiedApp(links[index]) else { return launch(index + 1) }
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.allowsRunningApplicationSubstitution = false
    NSWorkspace.shared.openApplication(at: app, configuration: configuration) { running, _ in
        if running != nil { exit(0) }
        launch(index + 1)
    }
}

_ = NSApplication.shared
launch(0)
RunLoop.main.run()
