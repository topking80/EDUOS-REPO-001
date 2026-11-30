# EduOS Android APKs, 32.32.0

Release builds of `eduos/mobile/flutter` at commit d591238, one APK per CPU type (`flutter build apk --release --split-per-abi`; the Amazon builds add `--dart-define=EDUOS_STORE=amazon`). Built 2026-11-30 with Flutter 3.24.5 and Java 17.

**Signed with the Android debug key** (`android/app/build.gradle`), so they install for testing but neither store accepts them. Store uploads need the real signing key.

| CPU | Phones | Play | Amazon | versionCode |
|---|---|---|---|---|
| arm64-v8a | most current phones and Fire tablets | `eduos-play-arm64-v8a-release.apk` | `eduos-amazon-arm64-v8a-release.apk` | 325200 |
| armeabi-v7a | older 32-bit phones | `eduos-play-armeabi-v7a-release.apk` | `eduos-amazon-armeabi-v7a-release.apk` | 324200 |
| x86_64 | emulators, Chromebooks | `eduos-play-x86_64-release.apk` | `eduos-amazon-x86_64-release.apk` | 327200 |

SHA-256:

```
72da4eb72c6ac08f4619b78a345914bde700410f43dd0bcbf7af9009c18a0241  eduos-amazon-arm64-v8a-release.apk
9b83b575e1aad1c16a81b9a7203717ae12cb6f8d11da231525d95cbb2bc1eeaf  eduos-amazon-armeabi-v7a-release.apk
7f2fa68eaea5162d29afcc769effcae2ca316a825c4282c72e7444010cfef002  eduos-amazon-x86_64-release.apk
17028531ae208510032e26fe792453cf5534e5cfe8fcb12d2ad438c078ea23c9  eduos-play-arm64-v8a-release.apk
19c642a83e6d9bbaac893da37c6faeedb84c6089400c3b30b522e78306e2f2a4  eduos-play-armeabi-v7a-release.apk
ddf0415bab233b80e8a7309ecc3cb4d0d5e855f91c480e1ad57e68b6157c5a73  eduos-play-x86_64-release.apk
```
