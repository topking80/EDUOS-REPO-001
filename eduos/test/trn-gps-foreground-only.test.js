import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// TRN-GPS slice 2 (AGENTS.md blocked capabilities; owner, 24 December 2026): the
// driver's phone shares the bus position only while the run screen is open.
// No background location, no foreground service, no "Always" permission.
const read = file => readFileSync(new URL(`../mobile/flutter/${file}`, import.meta.url), "utf8");
// Drops XML comments so a comment that names a banned key doesn't count. Repeats
// until nothing changes, so a comment built from leftover pieces is dropped too.
const code = text => {
  for (let prev = ""; prev !== text;) [prev, text] = [text, text.replace(/<!--[\s\S]*?-->/g, "")];
  return text;
};

test("Android asks only for foreground location and declares no foreground service", () => {
  const manifest = code(read("android/app/src/main/AndroidManifest.xml"));
  const permissions = [...manifest.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map(m => m[1]).sort();
  assert.deepEqual(permissions, [
    "android.permission.ACCESS_COARSE_LOCATION",
    "android.permission.ACCESS_FINE_LOCATION",
    "android.permission.INTERNET",
  ]);
  assert.doesNotMatch(manifest, /ACCESS_BACKGROUND_LOCATION|FOREGROUND_SERVICE|foregroundServiceType|<service\b/);
});

test("iOS has only the while-in-use location key and no location background mode", () => {
  const plist = code(read("ios/Runner/Info.plist"));
  const keys = [...plist.matchAll(/<key>(NSLocation\w*)<\/key>/g)].map(m => m[1]);
  assert.deepEqual(keys, ["NSLocationWhenInUseUsageDescription"]);
  assert.doesNotMatch(plist, /NSLocationAlways|UIBackgroundModes/);
});

test("the app never asks the location plugin for background or foreground-service updates", () => {
  const dart = read("lib/core/bus_location_sharing.dart");
  assert.doesNotMatch(dart, /AndroidSettings|AppleSettings|foregroundNotificationConfig|allowBackgroundLocationUpdates/);
  assert.match(dart, /getPositionStream\(locationSettings: const LocationSettings\(\)\)/);
});
