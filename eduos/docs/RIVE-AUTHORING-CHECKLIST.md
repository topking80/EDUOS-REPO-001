# Student Helper Mascot authoring checklist

- [ ] Import `mobile/flutter/assets/branding/eduos_mascot.svg`. Preserve `Root`, `Head`, `Torso`, `Arm_L`, `Arm_R`, `Leg_L`, `Leg_R` and `Accessories`. The SVG serves as source artwork and runtime fallback only.
- [ ] Follow the adjacent `eduos_mascot.rig.json` bone and pivot definitions. Keep the external `Look_Target` outside the deforming head hierarchy. Constrain pupil and head aim to it.
- [ ] Create artboard `EduOS_Mascot` and state machine `Character_Controller` for `lib/branding/eduos_mascot.dart`. Match case exactly.

| Layer | Set up and verify |
| --- | --- |
| `Base_Body` | Start in `Idle_Breathing`. Map triggers `onGreet`, `onSuccess` and `onError` to Wave, Jump and Sad respectively. Return to idle. |
| `Face_Expressions` | Blend numeric `mood` (0–2) from Neutral through Happy to Surprised over 0.2 seconds. |
| `Eye_Blink` | Alternate Open and Blink with a random 3–5 second wait. |
| `Eye_Tracking` | Drive a 2D blend with numeric `lookX` and `lookY`, each −100…100. |

- [ ] Use short mixes. Test rapid triggers during every transition. Keep motion interruptible and preserve a readable still pose.
- [ ] Follow [DESIGN.md](../../DESIGN.md). Avoid clipping masks and complex blend modes. Embed local assets only. Keep all network loading off.
- [ ] Export `eduos_mascot.riv` beside the SVG. Rebuild Flutter and check the fallback with the export removed. With both renderers verify the image label, background pause, reduced-motion pause and foreground resume when motion is allowed.
