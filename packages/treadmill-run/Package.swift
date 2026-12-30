// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "TreadmillRun",
    platforms: [.iOS(.v18), .watchOS(.v11), .macOS(.v15)],
    products: [
        .library(name: "TreadmillRun", targets: ["TreadmillRun"]),
        .library(name: "WatchRuns", targets: ["WatchRuns"])
    ],
    targets: [
        .target(name: "TreadmillRun"),
        .testTarget(name: "TreadmillRunTests", dependencies: ["TreadmillRun"]),
        .target(name: "WatchRuns", dependencies: ["TreadmillRun"]),
        .testTarget(name: "WatchRunsTests", dependencies: ["WatchRuns"])
    ]
)
