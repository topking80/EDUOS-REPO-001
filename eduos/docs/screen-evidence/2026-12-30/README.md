# ENG-06 · Synthetic web screenshots captured 2026-12-30

These 12 screenshots cover only the web app home screens for six roles using synthetic Riverside data. They do not establish independent acceptance or provide release evidence. Production remains on **HOLD**.

## Method and provenance

The build coordinator captured the screenshots on 30 December 2026 at about 07:27 EST from a clean worktree on main at [94a4bd6a765b3262360e782e2af20231dc3d3cf5](https://github.com/topking80/EDUOS-REPO-001/commit/94a4bd6a765b3262360e782e2af20231dc3d3cf5) (merge of #1342).

The coordinator launched a disposable local stack with `node .cursor/skills/verify-eduos/control-eduos.mjs launch` against local PostgreSQL 16.4 with 421/421 migrations and the synthetic Riverside demo seed ([dev/seed-demo.js](../../../dev/seed-demo.js)). With `EDUOS_DEMO_MODE=true`, the legacy landing page at `/` shows the demo banner.

For each capture, the coordinator opened a fresh browser context in headless Google Chrome 157.0.8103.78 via `playwright-core`, signed in through the dev identity provider as the named demo account, waited for “Server records loaded”, then opened the role web app at `/app/` and captured the viewport.

Desktop used 1366 × 900 pixels. Mobile used a narrow 390 × 844 browser viewport. These views do not show native Flutter screens. The landing page’s “District sign-in” button was hidden on mobile, so mobile sign-in started at `/auth/login`, which leads to the same dev identity provider.

The coordinator also tried [browser-smoke.mjs](../../../dev/browser-smoke.mjs). It expects the non-demo landing page and did not complete sign-in on this demo-mode stack. This set includes none of its output.

## Home screens

| Role and view | Original PNG | Pixels | SHA-256 |
|---|---|---|---|
| Superintendent — desktop home | [superintendent-home-desktop.png](superintendent-home-desktop.png) | 1366 × 900 | `b33a5008be9bed5cbfce4aeca09208262de488848354063c59170fb466e06c66` |
| Superintendent — mobile home | [superintendent-home-mobile.png](superintendent-home-mobile.png) | 390 × 844 | `d8dac54a645101620533b646025b104943011f4cebd4144dd4a2e7860751faa6` |
| Principal — desktop home | [principal-home-desktop.png](principal-home-desktop.png) | 1366 × 900 | `52d214774651fffb7bae9407cec29862c4b62f2161fdeacf1d58450ff49fe26c` |
| Principal — mobile home | [principal-home-mobile.png](principal-home-mobile.png) | 390 × 844 | `f09b4107a393261f29c16e3fd85c4794ace8c2d3d43671c0f055f5e20bf6d8e5` |
| Teacher — desktop home | [teacher-home-desktop.png](teacher-home-desktop.png) | 1366 × 900 | `85885e1e0305a9245e905c49a7cf6fa5a76e4c92911367dfecbd333dec8c9b1a` |
| Teacher — mobile home | [teacher-home-mobile.png](teacher-home-mobile.png) | 390 × 844 | `1d1e619dcce1b3367e72b018e97db3a2503f372abba9aa18fca73f203831f89b` |
| Student — desktop home | [student-home-desktop.png](student-home-desktop.png) | 1366 × 900 | `d6f2c56e2f09e3462ff64b5c95e3ca7e2e3fd80b5732ec929275afddb463a9bc` |
| Student — mobile home | [student-home-mobile.png](student-home-mobile.png) | 390 × 844 | `2bb5959ff26b761b738156d2c47da4bc2b8819a3d477a149bf11156622244198` |
| Parent — desktop home | [parent-home-desktop.png](parent-home-desktop.png) | 1366 × 900 | `ca13446e094c137dd787a76d6fde44b58293ce4eb000ab177079319f0af44b96` |
| Parent — mobile home | [parent-home-mobile.png](parent-home-mobile.png) | 390 × 844 | `373a01d35822ffb717f1b2945043b8d2f7feff1674ea7879418b9deb41ff3f5f` |
| IT administrator — desktop home | [it-admin-home-desktop.png](it-admin-home-desktop.png) | 1366 × 900 | `5f254e23e6f7f1178b12065f2eead572187a5f35066c565bb44b5a76c427b800` |
| IT administrator — mobile home | [it-admin-home-mobile.png](it-admin-home-mobile.png) | 390 × 844 | `e84115aae70989b53370b61f421cb870347111c32a3fb33b55dd4042a05bc3fa` |
