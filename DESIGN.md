# EduOS design

How EduOS looks, reads and behaves, for anyone changing a screen, by hand or
with a coding agent. Read it before a UI change, alongside
[`AGENTS.md`](AGENTS.md). The idea of one design file that people and agents
both work from comes from Google's Stitch skills (`design-md`, Apache-2.0);
the content is EduOS's own, taken from the code, and
`eduos/test/design-md.test.js` checks it still matches.
For visual work, the companion [Hallmark / UI UX Pro Max skill](skills/eduos-ui-ux-design/SKILL.md) gives the project's visual-design guidance.

## Who it's for, and the feel

Students from kindergarten up, families on phones, teachers between lessons,
office staff, nurses, drivers and district leaders. The feel is calm and
plain: a school's own colours on a quiet surface, big targets, short words.
Nothing decorative competes with a pick-up code, a safety alert or a child's
name.

## Where the design lives

| Surface | Files | Notes |
|---|---|---|
| Design tokens | `eduos/design-tokens/eduos-tokens.json` → `eduos/public/app/eduos-tokens.css` | The source of colours, sizes and fonts (OSS-11 / UI-05). Edit the JSON and run `eduos/scripts/build-tokens.mjs`; never edit the CSS by hand |
| EduOS app (web, the role apps) | `eduos/public/app/app.css`, `app.js` | Dark by default; light, or the device's setting, per school |
| Signed-out page at `/` | `eduos/public/api-bridge.js` | A page of an exercise book: ruled lines, a red margin, Atkinson Hyperlegible |
| Flutter apps (Android, iOS, Windows, TV) | `eduos/mobile/flutter/lib/main.dart`, `lib/ui/widgets.dart` | Material 3: the person's built-in palette for surfaces and text, seeded from the school's colour; dark, light or the device's setting, per school |
| Contrast and branding rules | `eduos/public/eduos-contrast.js`, `eduos-brand-model.js` | Shared by the browser and the API |

## Colour

The app's tokens (`eduos/design-tokens/eduos-tokens.json`, built into
`eduos/public/app/eduos-tokens.css`). The EduOS brand base:

| Token | Value | Use |
|---|---|---|
| `--eduos-ocean` | `#102b43` | header and deep backgrounds |
| `--eduos-blue` | `#245b72` | the default school colour |
| `--eduos-teal` | `#20a4a8` | artwork, secondary accents |
| `--eduos-amber` | `#f1b15b` | brand accent for artwork |
| `--eduos-paper` | `#edf3f5` | light artwork backgrounds |

The working tokens (Gold is the default; Classic, Midnight and Slate provide parallel light and dark palettes):

| Token | Value | Use |
|---|---|---|
| `--bg` | `#11100d` | EdOS Gold dark page background (default) |
| `--surface` | `#1b1914` | Gold dark cards and controls |
| `--surface-2` | `#29251b` | Gold dark chips and nested surfaces |
| `--line` | `#4a402c` | Gold dark borders and dividers |
| `--text` | `#f8f2e5` | Gold dark body text |
| `--muted` | `#c9bea7` | Gold dark secondary text |
| `--danger` | `#ff8f82` | errors and refusals |
| `--ok` | `#79d6a1` | success and present states |
| `--warn` | `#f5cf72` | cautions and drills |
| `--school` | `#b8862b` | Gold dark primary school/action fill |
| `--on-school` | `#171208` | text on the Gold dark primary fill |
| `--accent` | `#e7b94f` | highlights, badges and focus ring |
| `--on-accent` | `#211807` | text on the Gold dark accent |
| `--ink` | `#f0d28a` | Gold dark readable emphasis and links |

- **The built-in theme** (`html[data-theme]`: gold, classic, midnight or slate) is each person's choice
  within the district's policy, set by `app.js` from `/api/branding/current`. Its palettes are generated
  into the tokens; never copy a theme's colours or names into `app.js`.
- **A school's colours arrive at run time** (`/api/branding/current`) and
  replace `--school`, `--accent` and `--ink`. `app.js` adjusts them so text
  keeps WCAG AA on the surface it sits on: never hard-code a school colour.
- **Colour never carries meaning alone.** A status chip says "Absent", a
  refusal says what happened; red or green only supports the words.
- **Light appearance** (`html[data-appearance="light"]`) has its own values
  in the tokens, and `app.css` adds light values for each chip and danger
  state; add both when you add a state.

## Contrast

- WCAG 2.1 AA everywhere: **4.5:1** for text, **3:1** for large text and for
  non-text parts (borders that carry meaning, icons, the focus ring)
  (`eduos-contrast.js`: `AA_TEXT`, `AA_LARGE_TEXT`, `AA_NON_TEXT`).
- A school can't publish branding that fails AA: the API refuses it
  (`contrast_failed`), and the designer suggests the nearest passing shade.
- Check new colour pairs with `EduOSContrast.ratio()`, not by eye.
- `app.js` adjusts a school's accent and link colours against the active
  theme's page (`--bg`), cards (`--surface`) and nested cards (`--surface-2`)
  until both colours meet AA on all three.

## Type

- The app uses the system font (`--font`: `system-ui, -apple-system, "Segoe
  UI", Roboto, sans-serif`) at **16px / 1.45**. Headings are small and
  weight-led: `h1` 19px, `h2` 17px, `h3` 16px; secondary text 13px. Large
  numbers (stats, rings, pick-up codes) carry the size instead.
- **Text size floor: 11px.** Nothing in the web app (`eduos/public/app/app.css`) is set below 11px, and 11px is only for short labels (badges, chart legends). Anything a person has to read to act is 13px or more. The floor matches Apple's smallest iOS text (11pt). `design-md.test.js` fails if a smaller size is added. Pages outside the app (`public/assets`, the vision page, the legacy page) still have 9 and 10px text; they are not covered yet.
- Schools may pick a family from the brand model (system, rounded, serif,
  slab, or "extra readable" Verdana); nothing else.
- The signed-out page uses **Atkinson Hyperlegible** (Braille Institute,
  OFL), served from `eduos/public/assets/fonts`: the page's security policy
  allows only same-origin fonts, so never link a font host.
- Codes people read aloud or type (pick-up passes, device codes) use a
  monospace face with wide letter spacing.
- Young learners (`.young`, K-2) get bigger headings (24px), bigger buttons
  (64px) and bigger message text (19px).

## Shape, space and targets

- Cards: `--radius` 18px, 16px padding, 12px apart. Buttons 14px radius,
  big buttons 16px. Inputs 12px.
- **Every target is at least 44 × 44px** (`.iconbtn`, `.btn`, `.btn.small`,
  segmented buttons, inputs); big actions 56px, and 64px for young learners.
  A control that must look smaller (the profile switcher in the header) gets a
  44px tap area with a pseudo-element instead.
- Content column: at most 640px, 16px side gutter. Nothing scrolls
  sideways on a phone.
- The fixed tab bar (`--tab-h` 68px) and sticky header are kept clear of
  keyboard focus with `scroll-padding` (WCAG 2.4.11): keep that when you
  change either.

## Focus, keyboard and screen readers

- Every control is reachable and usable by keyboard; the focus ring is a
  3px `--accent` outline with a 2px offset in `app.css`. Buttons, links and
  tabbable elements get a 3px offset in `eduos-visual-system.css`. The ring
  is 4px thick in high contrast. Never remove an outline without replacing it.
- The first link skips to the content (`.skip`). Visually hidden text uses
  `.sr`.
- Changes the person should hear (saved, refused, a new alert) go through a
  live region or a `role="status"` toast; urgent ones (`role="alert"`) only
  for safety and errors.
- Flutter: every tappable has a label a screen reader reads; TV builds give
  every control a visible focus highlight and work with a remote.

## Display preferences

Each person's settings are kept with their account (db/011, db/175,
db/187), never in the browser, and apply on top of the device's own:

| Setting | Web (`html` data attribute) | Flutter |
|---|---|---|
| High contrast | `data-contrast="more"`: brighter muted text and lines, thicker borders, underlined links, 4px focus ring | `highContrast` on `MediaQuery`; `contrastLevel: 1.0` |
| Reduced motion | `data-motion="reduce"`, and the device's `prefers-reduced-motion`: no transitions or animations | `disableAnimations` |
| Text size (large, larger) | `data-text`: zoom 1.15 or 1.3 | `textScaler` × the same |
| Reading spacing | `data-spacing="more"`: line height 1.5, letter 0.12em, word 0.16em, paragraphs 2em apart | `readingSpaced()` with the same values |
| Read aloud | buttons on reading content | the same |

A new screen works at every combination of these. A new animation stops
under reduced motion; a new colour pair has a high-contrast value.

## Other ways the page is shown

- **Windows high contrast** (`forced-colors: active`) replaces our colours and
  drops shadows. A state that only a background or shadow showed (the open
  tab, a pressed button, a chosen answer, a progress bar) also gets an outline
  or border in system colours, in the `forced-colors` block of `app.css`.
- **Print**: the page prints its content on white without the header, tab bar,
  buttons and toasts. A door QR prints alone while its dialog is open. Keep
  new print rules inside `@media print` and keep each card on one page.
- **Hover** shows only where a pointer can hover (`@media (hover: hover)`), so
  a touch screen never keeps a stuck highlight. Primary, school and danger
  buttons brighten; other controls lighten.

## Motion

Motion shows what changed in answer to something the person did (opening,
saving, a new message arriving). No decorative loops, no autoplay, nothing
that flashes. The mascot animates only when motion isn't reduced.

## Words

- Plain, short, sentence case, in the reader's terms: "Pick-up pass", not
  "pickup_tags". The same action keeps the same name from button to toast
  ("Save" → "Saved.").
- Errors say what happened and what to do, without apology or blame:
  "Couldn't save. Check the values." Offline gets its own message:
  "You're offline. EduOS needs a connection to show school data."
- Empty states say what to do next.
- A card that links to an outside site (home-school resources, a school's
  approved sites) says that EduOS keeps the link only: it never asks for or
  stores a password for the site and sends it no student information. Links
  open in a new tab with `rel="noopener noreferrer nofollow"`.
- Anything that leaves EduOS (email, SMS, push) says only "You have a new
  EduOS notification. Open the EduOS app to read it." No names, titles or
  learner details outside the app.
- A custody order's basis, clinical notes and a learner's free text are never
  shown to someone who can't already read them, including in a preview,
  tooltip or toast.

## Things EduOS doesn't do

- No React or other front-end framework: the web app is plain JavaScript
  (`AGENTS.md`). No third-party CSS frameworks, icon fonts or font hosts.
- No `localStorage` in the web app, no camera (`getUserMedia`), no GPS
  tracking of drivers (the PR template's governance rules).
- No dark patterns: no pre-ticked consent, no hidden opt-outs, no countdowns
  that pressure a family.

## Before you finish a UI change

1. Check it at phone width (390px) and desktop, dark and light.
2. Turn on high contrast, reduced motion, larger text and reading spacing,
   together, and check it again.
3. Tab through it with the keyboard; every control shows focus and works.
4. Check new colour pairs reach 4.5:1 (3:1 for large text and icons).
5. Look at it with Windows high contrast (`forced-colors`) and in print
   preview if the screen has a Print button.
6. Do it in Flutter too if the screen exists there, or say in the PR that it
   doesn't.
