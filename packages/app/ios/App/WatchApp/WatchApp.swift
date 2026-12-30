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
    let recorder: Recorder
    private let workouts = HealthWorkouts()
    let store = RunStore()
    private var receiver: RunReceiver?
    private var phone: PhoneLink?

    override init() {
        recorder = Recorder(store: workouts)
        super.init()
    }

    func applicationDidFinishLaunching() {
        guard !ProcessInfo.processInfo.isTesting else { return }
        store.deleteOld()
        let receiver = RunReceiver(store: store)
        self.receiver = receiver
        #if targetEnvironment(simulator)
        let channel = receiver.channel
        #else
        let channel = workouts
        #endif
        phone = PhoneLink(recorder: recorder, channel: channel) { receiver.leave($0) }
        recorder.onSaved = { [store] in store.markDone($0.plannedId) }
        recorder.onSignal = { WKInterfaceDevice.current().play($0.haptic) }
        Task {
            await recorder.recover()
            #if DEBUG
            await TryOut.run(recorder, store)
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
