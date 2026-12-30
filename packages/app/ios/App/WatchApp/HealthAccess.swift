import HealthKit

enum HealthAccess {
    // Saving a workout or its distance isn't allowed
    struct Denied: Error {}

    static let distance = HKQuantityType(.distanceWalkingRunning)
    static let heartRate = HKQuantityType(.heartRate)
    static let effort = HKQuantityType(.workoutEffortScore)
    private static let energy = HKQuantityType(.activeEnergyBurned)

    // Asks once; from then on the system answers by itself
    static func ask(_ store: HKHealthStore) async throws {
        let needed: Set<HKSampleType> = [.workoutType(), distance]
        try await store.requestAuthorization(
            toShare: needed.union([energy, effort]), read: [.workoutType(), distance, energy, heartRate])
        guard needed.allSatisfy({ store.authorizationStatus(for: $0) == .sharingAuthorized }) else { throw Denied() }
    }
}
