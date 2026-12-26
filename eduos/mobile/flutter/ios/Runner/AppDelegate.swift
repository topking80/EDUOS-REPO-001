import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    GeneratedPluginRegistrant.register(with: self)
    // TRN-GPS: keeps the screen on only while the driver's run screen is
    // sharing the bus location (lib/core/bus_location_sharing.dart).
    if let registrar = registrar(forPlugin: "EduosScreen") {
      FlutterMethodChannel(name: "eduos/screen", binaryMessenger: registrar.messenger()).setMethodCallHandler { call, result in
        guard call.method == "keepOn", let on = call.arguments as? Bool else {
          result(FlutterMethodNotImplemented)
          return
        }
        UIApplication.shared.isIdleTimerDisabled = on
        result(nil)
      }
    }
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
