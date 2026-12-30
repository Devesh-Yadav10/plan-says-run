import Capacitor
import TreadmillRun
import UIKit

@objc(LiveRunPlugin)
public class LiveRunPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LiveRunPlugin"
    public let jsName = "LiveRun"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setWords", returnType: CAPPluginReturnPromise)
    ]
    private static let sideways = [UIInterfaceOrientation.landscapeLeft, .landscapeRight].map(\.rawValue)

    override public func load() {
        DispatchQueue.main.async {
            LiveRunReceiver.shared.onMessage = { [weak self] in self?.notifyListeners("liveRun", data: $0) }
        }
    }

    @objc func current(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let (message, ageMs) = LiveRunReceiver.shared.current() else { return call.resolve([:]) }
            call.resolve(["message": message, "ageMs": ageMs])
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let kind = call.getString("kind").flatMap(Command.Kind.init(rawValue:)),
              let stepIndex = call.getInt("stepIndex"), let number = call.getInt("number")
        else { return call.reject("kind, stepIndex and number must be those of a press", "invalidPress") }
        Task { @MainActor in
            do {
                let id = try await LiveRunReceiver.shared.send(kind, stepIndex: stepIndex, number: number)
                call.resolve(["id": id.uuidString])
            } catch {
                call.reject("The watch can't be reached", "lost", error)
            }
        }
    }

    // The screen stays on and may turn sideways. An iPad turns everywhere
    @objc func setPage(_ call: CAPPluginCall) {
        guard let shown = call.getBool("shown") else { return call.reject("shown must be true or false", "invalidPage") }
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = shown
            if shown { LiveRunReceiver.shared.pageShown() }
            if UIDevice.current.userInterfaceIdiom == .phone, let bridge = self.bridge?.viewController as? CAPBridgeViewController {
                bridge.supportedOrientations.removeAll(where: Self.sideways.contains)
                if shown { bridge.supportedOrientations += Self.sideways }
                // The app delegate answers for the window
                bridge.view.window?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
            }
            call.resolve()
        }
    }

    @objc func setWords(_ call: CAPPluginCall) {
        guard let title = call.getString("title"), let body = call.getString("body") else {
            return call.reject("title and body must be strings", "invalidWords")
        }
        DispatchQueue.main.async {
            do {
                try LiveRunReceiver.shared.setWords(LiveRunWords(title: title, body: body))
                call.resolve()
            } catch { call.reject("The words were not stored", "failed", error) }
        }
    }
}
