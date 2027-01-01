# EdOS roster motion — Release 7

UI-03, follow-up to #949's generic roster character widget. These are the owner's original fictional EdOS characters, not real student or staff photographs. The 16 linked Rive Editor revisions were pushed and read back on January 1, 2027; the approved local runtime exports came from the verified source using Rive CLI 1.16.0.

- Each character directory contains editable `scene.rml`, the referenced original local image bytes, and a local-only `rive.yaml`. No remote push link or authentication/cache material is included.
- `manifest.json` records byte counts, SHA-256, original source archive digest, action order, verified Editor revision and runtime export evidence. The CLI reported no scripts to sign; official local exports retain the Rive Free splash. Do not modify them to remove it.
- The matching `eduos_roster_<key>.riv` files are bundled at `eduos/mobile/flutter/assets/branding/`. The existing WebP stills and mascot/Elizabeth/Leo legacy assets are untouched. The current Flutter view plays the first 18 action/static clips by index; it does not layer ambient clips or drive these files' data-binding transitions yet.
- A Rive project can be checked offline with `rive <character-directory> --verify`. Do not push, publish, provision a workspace, or consume credits automatically. Editor clips and actual client playback are different; no role-screen activation, device, accessibility certification, or deployment is claimed.

The source was validated with 16 native local builds, 288 motion/reduced-motion samples, and 1,584 transition comparisons. The 16 runtime exports were header, artboard, controller, and splash-checked, not imported on a physical Flutter device. Hosted Flutter tests must verify the real bundled files and existing fallback behavior before merge. The 12 production milestones remain separately gated.
