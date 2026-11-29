-- Student app, Phase E accessibility (docs/STUDENT-APP-EXPANSION-ROADMAP.md):
-- two more per-person reading settings, saved with the account like text size
-- (db/175), so they follow the person to every device; nothing in the browser.
--   reading_spacing  WCAG 1.4.12 text spacing: line height 1.5, paragraph
--                    spacing 2x, letter spacing 0.12em, word spacing 0.16em.
--   read_aloud       a Read aloud button on lessons, instructions, Christie's
--                    replies and school news, using an on-device voice only.
-- (Numbered 187: 186 is the Chief of Staff, #257.)
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS reading_spacing boolean NOT NULL DEFAULT false;
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS read_aloud boolean NOT NULL DEFAULT false;
