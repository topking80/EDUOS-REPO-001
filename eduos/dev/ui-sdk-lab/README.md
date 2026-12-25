# UI SDK compatibility lab (UI-03)

A developer-only, optional check of [Vercel UI SDK](https://github.com/vercel-labs/ui)'s Select component, using a native select as a visual reference and a fictional, local subject filter modeled on Lesson Studio's existing subject filter (`public/app/lesson-studio.js`). No real school identities, routes, login, permissions, persistence, agent bridge, WebMCP, or school records are involved. The production web app remains plain JavaScript using existing native components; the candidate is not served by it.

## Install and run

Use Node 24 and a sandboxed, local Chrome for Testing **headless shell** from its [official downloads](https://googlechromelabs.github.io/chrome-for-testing/). From this directory:

```sh
npm ci --ignore-scripts --no-audit --no-fund
CHROME_PATH=/absolute/path/to/chrome-headless-shell node verify.mjs
```

The lockfile pins `@ui-sdk/core` and `@ui-sdk/web` to `0.1.0-beta.26` (Apache-2.0), esbuild to `0.28.2` (MIT, used only to create a memory-only browser bundle) and axe-core to `4.14.1` (MPL-2.0, same version used in EduOS CI). npm checks SRI hashes for each package. The SDK is prerelease; it is not a supported or approved production dependency. Upstream license: [Vercel UI SDK](https://github.com/vercel-labs/ui/blob/main/LICENSE). Once the npm cache contains the lockfile's platform-specific packages, `npm ci --offline --ignore-scripts --no-audit --no-fund` restores without network access. Nothing installs globally.

The runner uses a single synthetic data document and the standard, local CDP pipe (no listening port). It loads existing generated EduOS theme tokens and uses the readable ink token for focus because the standalone fixture does not run the app's branding contrast adjustment. It bundles only the Select dependency in memory, not the application. The fixture's CSP forbids outbound connections; the runner also denies any observed HTTP(S) request in the fixture. There is no external CDN, private data, or external account.

## Result and adoption gate

On Chrome for Testing headless shell 159.0.8154.112 with Node 24.24.0, the exact candidate passed keyboard Tab, Enter, ArrowDown skipping a disabled item, selection/filtering, Escape leaving the prior choice intact, focus restoration and next control. It passed axe, contrast, reflow and 44px target checks at 320/390/1280px in dark and light, open-list axe and accessibility-tree roles, a 390px combined high contrast/forced-colors/reduced-motion/larger-text/reading-spacing check and no HTTP(S) requests in the fixture. The Select bundle alone was 229,505 minified bytes before compression. This is a synthetic UI compatibility result, not a production screen comparison or a rollout claim. The browser came from the [pinned official release manifest](https://googlechromelabs.github.io/chrome-for-testing/known-good-versions-with-downloads.json); archive SHA256 measured locally: `698e182d4e1144476a76e1453057a7cd8b4a5532270ff8813942df620b02a802` (Linux x64).

Prefer existing native controls. Before replacing any production control, identify an actual unmet behavior, compare the exact screen and bundle cost, verify touch and screen reader behavior, browser support, local-only operation and account display preferences, complete dependency/security review and required CI, and obtain separate approval for sensitive scope. Keep **UI-03** acceptance status unchanged. This experiment does not establish native Flutter parity, device/browser-matrix support, performance improvement, or authorization/tenant-isolation behavior.
