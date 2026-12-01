---
name: eduos-flutter-mobile
description: Implement and review EDUOS Flutter mobile changes with secure API integration, accessible UI, and reliable tests.
---

# EDUOS Flutter mobile

1. Read `AGENTS.md` and mobile-specific project guidance before editing.
2. Follow the repository's existing Flutter/Dart architecture, state management, navigation, theming, and dependency conventions.
3. Keep authorization decisions on the server. Treat local storage, route parameters, and client state as untrusted.
4. Handle loading, empty, error, offline, and retry states; avoid leaking sensitive data in notifications, logs, screenshots, or caches.
5. Respect role and tenant boundaries without assuming a client-selected school or role is authoritative.
6. Add focused widget/unit tests using synthetic data; run the relevant formatter, analyzer, and tests when available.
7. Check keyboard/screen-reader semantics, text scaling, touch targets, and platform behavior.
