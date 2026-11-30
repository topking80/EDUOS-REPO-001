# EduOS Android package build notes

The APKs for version 32.32.0 are build outputs, not source files. They are
intentionally not stored in Git: the six debug-signed APKs were approximately
370 MB in total and would permanently enlarge repository history.

Build the split-per-ABI packages from `eduos/mobile/flutter` with the
repository's pinned Flutter toolchain:

```sh
flutter build apk --release --split-per-abi
flutter build apk --release --split-per-abi --dart-define=EDUOS_STORE=amazon
```

These builds use the Android debug signing configuration unless the publisher
has configured the production signing key. Debug-signed APKs are for local
installation/testing only and are not accepted by Google Play or the Amazon
Appstore. Store submissions must use the publisher's protected release
signing credentials. Keep generated APKs in a CI artifact store or release
distribution, not in the source repository.
