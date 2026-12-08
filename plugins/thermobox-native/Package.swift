// swift-tools-version: 5.9
import PackageDescription

// The iOS side of the local plugin ThermoboxNative (the Android side: android/). Registered in
// ios/App/CapApp-SPM/Package.swift by « npx cap sync ios ».
let package = Package(
    name: "ThermoboxNative",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "ThermoboxNative",
            targets: ["ThermoboxNativePlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0")
    ],
    targets: [
        .target(
            name: "ThermoboxNativePlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm")
            ],
            path: "ios/Sources/ThermoboxNativePlugin")
    ]
)
