import SwiftUI
import WatchKit

@main
struct WatchApp: App {
    @WKApplicationDelegateAdaptor private var delegate: WatchAppDelegate

    var body: some Scene {
        WindowGroup {
            #if DEBUG
            if let sample = Sample.asked { SampleView(sample: sample) } else { RootView(recorder: delegate.recorder) }
            #else
            RootView(recorder: delegate.recorder)
            #endif
        }
    }
}

@MainActor
final class WatchAppDelegate: NSObject, WKApplicationDelegate {
    let recorder = Recorder(store: HealthWorkouts())

    func applicationDidFinishLaunching() {
        guard !ProcessInfo.processInfo.isTesting else { return }
        recorder.onSignal = { WKInterfaceDevice.current().play($0.haptic) }
        Task {
            await recorder.recover()
            #if DEBUG
            await TryOut.run(recorder)
            #endif
        }
    }

    // The system started the app again after a crash in a workout
    func handleActiveWorkoutRecovery() {
        Task { await recorder.recover() }
    }
}

extension ProcessInfo {
    fileprivate var isTesting: Bool { environment["XCTestConfigurationFilePath"] != nil }
}

extension StepSignal {
    var haptic: WKHapticType {
        switch self {
        case .soon: .notification
        case .change: .start
        case .planDone: .success
        }
    }
}
