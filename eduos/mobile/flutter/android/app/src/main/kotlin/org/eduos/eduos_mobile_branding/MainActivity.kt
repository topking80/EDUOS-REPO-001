package org.eduos.eduos_mobile_branding

import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.view.WindowManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    /**
     * TRN-GPS: keeps the screen on only while the driver's run screen is
     * sharing the bus location (lib/core/bus_location_sharing.dart).
     */
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "eduos/screen").setMethodCallHandler { call, result ->
            if (call.method == "keepOn" && call.arguments is Boolean) {
                val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                if (call.arguments as Boolean) window.addFlags(flag) else window.clearFlags(flag)
                result.success(null)
            } else {
                result.notImplemented()
            }
        }
    }

    /**
     * Tells the Dart side what kind of screen this is before the first frame
     * (lib/core/device_profile.dart, DeviceProfile.fromLaunch):
     *   "tv"        Android TV / Google TV / Fire TV (television UI mode or leanback)
     *   "fire_tv"   an Amazon Fire TV device
     *   "model=..." the device model, shown to the person approving device sign-in
     */
    override fun getDartEntrypointArgs(): List<String>? {
        val args = mutableListOf<String>()
        super.getDartEntrypointArgs()?.let { args.addAll(it) }
        val uiMode = getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        val television = uiMode?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
        val fireTv = packageManager.hasSystemFeature("amazon.hardware.fire_tv")
        if (television || fireTv) args.add("tv")
        if (fireTv) args.add("fire_tv")
        args.add("model=" + Build.MODEL.take(60))
        return args
    }
}
