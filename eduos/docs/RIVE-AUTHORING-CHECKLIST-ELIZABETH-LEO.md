# Elizabeth and Leo authoring checklist

## Import and rig

- [ ] In Rive Editor import the cleaned SVGs from `eduos/mobile/flutter/assets/branding/`. Preserve the named group hierarchy. Center the orbit and core pivots independently.

| Identity | Source and shape | Artboard | Export |
| --- | --- | --- | --- |
| Elizabeth, Language Analysis Agent | `elizabeth-agent.svg`, teal `#20a4a8`, organic core and diamond mark | `EduOS_Elizabeth` | `eduos_elizabeth.riv` |
| Leo, Instructional Feedback Agent | `leo-agent.svg`, amber `#f1b15b`, square core and three horizontal lines | `EduOS_Leo` | `eduos_leo.riv` |

- [ ] Build an `Agent_Controller` state machine on each artboard. Add triggers `onActivate` and `onComplete`, numeric `intensity` (0–1) and optional numeric `lookX` and `lookY` (−100…100 each). Check zero, midpoint and both extremes against `lib/branding/eduos_agent_avatar.dart`.
- [ ] Rotate the dashed circle slowly on `Orbit`. Animate scale on `Core_Pulse`. Keep the mark or lines on `Accent`.
- [ ] For Elizabeth, pair the idle orbit with a subtle core pulse. On activation briefly brighten and scale the core. On completion give the diamond a soft highlight that fades back to idle.
- [ ] For Leo, pair the idle orbit with a subtle typing offset. Pulse the square on activation and highlight the lines sequentially on completion.

## Review and handoff

- [ ] Use local assets only. Embed all resources and disable runtime network fetches. Avoid clipping masks and complex blend modes.
- [ ] Follow [DESIGN.md](../../DESIGN.md). Keep motion calm and interruptible with short mixes and no flashing. Test rapid repeated and alternating triggers. Verify Flutter pauses in the background and with reduced-motion or accessible navigation enabled.
- [ ] Keep these generic EduOS identities. Districts supply approved branding. Include no student data. Never imply autonomous grading or access to student records. Convey identity and state through shape and accessible labels, never color alone.
- [ ] Export both agents and [the Student Helper](RIVE-AUTHORING-CHECKLIST.md) (`eduos_mascot.riv`). Place all three files in `eduos/mobile/flutter/assets/branding/`. Rebuild with and without the exports and verify Flutter switches from SVG fallback to Rive without code changes. Check labels and still poses in both modes. Profile on mid-range devices before release.
