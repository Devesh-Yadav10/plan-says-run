import HealthKit

enum HealthAccess {
    // Saving a workout or its distance isn't allowed
    struct Denied: Error {}

    static let distance = HKQuantityType(.distanceWalkingRunning)
    static let heartRate = HKQuantityType(.heartRate)
    static let effort = HKQuantityType(.workoutEffortScore)
    private static let energy = HKQuantityType(.activeEnergyBurned)
    private static let needed: Set<HKSampleType> = [.workoutType(), distance]
    // Health keeps one answer for this app and the iPhone app. Asked only to write, the iPhone could no longer read it
    static let toShare = needed.union([energy, effort])
    static let toRead: Set<HKObjectType> = [.workoutType(), distance, energy, effort, heartRate]

    // Asks once; from then on the system answers by itself
    static func ask(_ store: HKHealthStore) async throws {
        try await store.requestAuthorization(toShare: toShare, read: toRead)
        guard needed.allSatisfy({ store.authorizationStatus(for: $0) == .sharingAuthorized }) else { throw Denied() }
    }
}
