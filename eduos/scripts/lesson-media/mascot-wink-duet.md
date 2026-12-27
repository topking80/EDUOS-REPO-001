# Two winks, one long look

MSW-27 · Local signature gesture study · Human review draft

Give two performers the same empty-handed wink. Make each recognisable
by counting how long the wink lasts and how often it returns. Round A
uses two short winks with a rest between them. Square B holds one wink
through five counts. Keep the same tilted pose each time.

## Paper or spoken score

Print or read one line at a time. A is on the left, B on the right.
Each word is one count.
“Wink” starts a tilt, “hold” keeps it and “rest” is upright with both eyes
open. No movement, colour, sound or screen is required to follow the text.

- **A alone, counts 1–4.** Wink, rest, wink, rest. B rests throughout.
- **B alone, counts 5–10.** Wink, hold, hold, hold, hold, rest. A rests.
- **Together, counts 11–16.** Read the columns from left to right.

| Performer | 11 | 12 | 13 | 14 | 15 | 16 |
| --- | --- | --- | --- | --- | --- | --- |
| A | Rest | Wink | Rest | Wink | Rest | Rest |
| B | Wink | Hold | Hold | Hold | Hold | Rest |

Cover the names and read either row. Which solo fits inside it?
Compare counts 12 and 13. Both performers wink together at 12.
One count later only B is still tilted. Why would a single picture at
12 make the signatures harder to tell apart?

## Select a still

From `eduos/`, request a single SVG on stdout. Change 13 to any count
from 1 through 16. The fifth beat of the [scene](../mascot-wink-duet.json)
occupies five counts, so the printed beat number differs from the count.

```sh
node scripts/verify-mascot-preview.js --scrub 13 1,1,1,1,5,1,1,1,1,1,1,1 < scripts/mascot-wink-duet.json
```

These are manual stills for review. No playback or exhibition is authorised.
