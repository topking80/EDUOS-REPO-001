# INF-10 physical device acceptance matrix

No physical device, iOS Simulator, emulator or Windows run was performed for this task.
The table describes configured workflows, not successful runs. No iOS result is claimed.

Job names refer to [ci.yml](../../.github/workflows/ci.yml). On Linux, `flutter-mobile` runs Flutter analysis and tests and builds a debug APK. Linux CI does not build iOS.
The macOS `ios-simulator` job only builds an unsigned debug Simulator app when `EDUOS_IOS_SIMULATOR_ENABLED=true` and the change filter matches.
Manual jobs include [android-apk.yml](../../.github/workflows/android-apk.yml) (`apk`, Play or Amazon release APKs with signature checks and SHA-256 sums) and [windows-msix.yml](../../.github/workflows/windows-msix.yml) (`msix`, Windows release build and packaging).

Minimums follow the [Flutter README](../mobile/flutter/README.md). A dash means no documented platform minimum identified.

| Target | Minimum OS | CI coverage | Physical checks beyond the common list | Device status |
|---|---|---|---|---|
| Android phone | Android 6 | `flutter-mobile` debug APK | Browser callback, compact navigation | Not run |
| Android tablet | Android 6 | `flutter-mobile` debug APK | Rotate between compact and wide layouts, check navigation rail | Not run |
| Android TV / Google TV | Android 6 (APK) | `flutter-mobile` debug APK | TV launcher, D-pad focus, Back, safe areas | Not run |
| Fire tablet | — | `flutter-mobile` Android debug APK, manual `apk` | Amazon build without Google Play services, browser callback | Not run |
| Fire TV | — | `flutter-mobile` Android debug APK, manual `apk` | Amazon build, remote focus, Back, safe areas | Not run |
| iPhone | iOS 15 | `flutter-mobile` shared tests, conditional `ios-simulator` build | Signed install, browser callback, resume | Not run |
| iPad | iPadOS 15 | `flutter-mobile` shared tests, conditional `ios-simulator` build | Signed install, browser callback, split layout and rotation | Not run |
| Windows desktop | — | `flutter-mobile` shared tests, manual `msix` | Upgrade, keyboard navigation, resize, uninstall | Not run |
| Roku | — | `roku-channel` BrightScript lint and ZIP packaging | Sideload, remote pairing flow, history pagination, photos, registry cleanup | Not run |
| Mobile web browsers | — | `e2e` headless Chrome smoke and axe | Touch, soft keyboard and zoom in Android Chrome and iOS Safari | Not run |

## Common checks

1. Install and launch the identified build, or open the deployed web app. Use test accounts and synthetic data.
2. Sign in through the district provider. On TVs, Roku and Windows, test device-code approval and denial in an authorized test district.
3. Navigate each test role's tabs. Verify TV and Roku sessions remain read-only.
4. Where supported, queue attendance offline and reconnect. Verify it syncs once, pick-up stays online-only and sign-out clears pending writes.
5. Test screen lock and unlock where available. Sign out and switch accounts. Check that prior data stays hidden.
6. Increase system text size or zoom to 200% where supported. Rotate or resize and check for clipping, visible focus and screen-reader labels.

## Owner and receipt

The owner supplies each listed device, including TV remotes, and assigns a tester per target. The tester records one receipt per device, build and browser combination without student data.

| Device model | OS version | Browser/version if applicable | Build / commit SHA | Artifact SHA-256 | Checks and outcomes | Result | Tester | Date |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |
