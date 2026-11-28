# Class Share (CS-01, LSV-00)

Class Share lets a teacher hand out files to their class over the school network. When the district allows it, the teacher can also let learners share with each other. The design is in `docs/LOCALSEND-VLC-INTEGRATION-PLAN.md` §2.3. This first slice is the record and the rules: settings, sessions, roster, pinned devices and the transfer log. It moves no files: devices move them in CS-02 (handouts) and CS-03 (learner to learner through the school node, scanned).

## The district decides first (LSV-00)

`GET/PUT /api/class-share/settings` is for the superintendent only. The settings are on the Account page.

| Setting | Default | Range |
|---|---|---|
| Teachers may open sessions | **off** | on / off |
| Teachers may let learners share with each other | **off** | on / off |
| Keep learner-to-learner files at the node | 7 days | 1–30 |
| Largest file | 25 MB | 1–500, never above the session limit |
| Per session | 200 MB | 1–5000 |
| File types | documents, images, PDFs, audio, video | any of those five |

Turning learner sharing off applies at once to sessions already open. Turning it back on doesn't silently switch them on again. Programs, scripts, installers and archives are always refused. In this slice that's by file name; CS-02 and CS-03 also check the file's magic bytes.

## Sessions

- **Opening.** A course's teacher, or the school's principal, opens a session (`POST /api/class-share/sessions`) for 5–240 minutes, 55 by default. Only one is open per course; an expired one closes itself. Learner-to-learner sharing is on only if the district allows it and the teacher ticks it.
- **Joining.** Only learners actively enrolled in that course, through their own pupil account, can join (`POST /api/class-share/sessions/:id/join`), and only while the session is open. Each device registers the SHA-256 fingerprint of its TLS certificate. Peers accept connections only from fingerprints on the session's list, so a stock LocalSend client or a device outside the class is refused, and one device can't join twice.
- **No names on the network.** Each member gets a random, session-scoped opaque id for discovery. Names appear only inside the app, from the roster, for people in the session.
- **The teacher's controls.** The web course page shows who joined and every file offered. From there the teacher can pause or resume a learner's sending, remove a file still waiting, and end the session. Ending it also removes any files still waiting at the node.

## The transfer log

`POST /api/class-share/sessions/:id/transfers` logs an offer before anything moves: file name (paths and control characters stripped), type, size and SHA-256 (required), sender, recipient, route and time. The log never holds file content. Every offer checks the district's type and size limits, and the session's running total.

| Sender | To | Route | Rules |
|---|---|---|---|
| Teacher | the class, or one learner | `direct` (device to device) | accepted automatically if the teacher set it so; otherwise the learner accepts |
| Learner | one classmate in the session | `node` (through the school node) | only when sharing is on for the session and the learner isn't paused; the classmate accepts or declines |

`POST /api/class-share/transfers/:id/decision` records the recipient's accept or decline, or the teacher's remove. The teacher and the school's leaders see the whole log. A learner sees what they sent, what was sent to them, and handouts to the class. Every step is audited.

## Security (db/189)

- **Row security** on all four tables:
  - sessions are visible to those who run the class and to the session's members;
  - the roster is visible to managers and fellow members;
  - transfers are visible as described in the transfer log section above.
- **The database enforces joining too.** A learner can insert only their own row, and only for a session their enrollment opens (`eduos_class_share_joinable`). A trigger stops a learner lifting their own pause.
- **Before joining,** a learner finds sessions only through `eduos_class_share_my_sessions()`, which lists open sessions for their own classes.
- **The Chief of Staff (COS-01)**, if present, is closed out of all four tables.

## Not in this slice

- Moving files: the device-to-device handout with pinned TLS, the offer and accept, the per-file token and the hash check are CS-02. Learner-to-learner through the node, with ClamAV and Report, is CS-03.
- The tests with a stock LocalSend client and with hostile files are CS-04.
- Running sessions on a school node while the internet is down, and sending a node's log up to the district hub. The same API ships in every tier, but offline operation hasn't been tested yet.
- Deleting learner files after the retention period: there are no stored files yet. That comes with CS-03.
