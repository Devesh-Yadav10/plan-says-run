// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "TreadmillRun",
    platforms: [.iOS(.v18), .watchOS(.v11), .macOS(.v15)],
    products: [
        .library(name: "TreadmillRun", targets: ["TreadmillRun"])
    ],
    targets: [
        .target(name: "TreadmillRun"),
        .testTarget(name: "TreadmillRunTests", dependencies: ["TreadmillRun"])
    ]
)
