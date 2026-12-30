import SwiftUI
import WatchKit

@main
struct WatchApp: App {
    @WKApplicationDelegateAdaptor private var delegate: WatchAppDelegate

    var body: some Scene {
        WindowGroup {
            #if DEBUG
            if let sample = Sample.asked { SampleView(sample: sample) } else { root }
            #else
            root
            #endif
        }
    }

    private var root: some View {
        RootView(recorder: delegate.recorder, store: delegate.store).environment(\.words, delegate.store.words)
    }
}

@MainActor
final class WatchAppDelegate: NSObject, WKApplicationDelegate {
    let recorder = Recorder(store: HealthWorkouts())
    let store = RunStore()
    private var receiver: RunReceiver?

    func applicationDidFinishLaunching() {
        guard !ProcessInfo.processInfo.isTesting else { return }
        receiver = RunReceiver(store: store)
        recorder.onSaved = { [store] in store.markDone($0.plannedId) }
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
