// swift-tools-version: 5.9
import PackageDescription

// The tests link the host build of native/iroh; scripts/test-pipe.sh builds it first.
let hostLibraries = "\(Context.packageDirectory)/../../../../native/iroh/target/debug"

let package = Package(
  name: "SupatermIroh",
  platforms: [.macOS(.v14), .iOS(.v17)],
  targets: [
    .systemLibrary(name: "SupatermIrohFFI"),
    .target(name: "IrohPipe", dependencies: ["SupatermIrohFFI"]),
    .testTarget(
      name: "IrohPipeTests",
      dependencies: ["IrohPipe"],
      linkerSettings: [
        .unsafeFlags(["-L\(hostLibraries)"]),
        .linkedLibrary("supaterm_iroh"),
        .linkedLibrary("resolv"),
        .linkedLibrary("iconv"),
        .linkedFramework("Network"),
        .linkedFramework("Security"),
        .linkedFramework("SystemConfiguration")
      ]
    )
  ]
)
