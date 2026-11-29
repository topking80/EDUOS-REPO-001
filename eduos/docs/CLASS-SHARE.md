# Class Share (CS-01 to CS-04, LSV-00)

Class Share lets a teacher hand out files to their class over the school network. When the district allows it, the teacher can also let learners share with each other. The design is in `docs/LOCALSEND-VLC-INTEGRATION-PLAN.md` §2.3. CS-01 is the record and the rules: settings, sessions, roster, pinned devices and the transfer log. CS-02 moves the teacher's handouts through the EduOS server (or the school node, which runs the same server), virus-checked, each downloaded with a one-time link and a checked SHA-256. CS-03 lets learners share with one classmate the same way, through the node, with Report.

## The district decides first (LSV-00)

`GET/PUT /api/class-share/settings` is for the superintendent only. The settings are on the Account page.

| Setting | Default | Range |
|---|---|---|
| Teachers may open sessions | **off** | on / off |
| Teachers may let learners share with each other | **off** | on / off |
| Keep stored files (handouts, and learner files from CS-03) | 7 days | 1–30 |
| Largest file | 25 MB | 1–500, never above the session limit |
| Per session | 200 MB | 1–5000 |
| File types | documents, images, PDFs, audio, video | any of those five |

Turning learner sharing off applies at once to sessions already open. Turning it back on doesn't silently switch them on again. Programs, scripts, installers and archives are always refused. The log checks the file name. A handout's bytes are also checked: see below.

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
| Learner | one classmate in the session | `node` (through the school node) | only when sharing is on for the session and the learner isn't paused; the file itself goes up (CS-03), and the classmate accepts, declines or reports it |

`POST /api/class-share/transfers/:id/decision` records the recipient's accept or decline, or the teacher's remove. The teacher and the school's leaders see the whole log. A learner sees what they sent, what was sent to them, and handouts to the class. Every step is audited.

## Handouts through the server (CS-02, db/190)

The teacher's course page has **Hand out a file**: to the whole class, or to one learner who has joined. The file goes up once:

`POST /api/class-share/sessions/:id/handouts?fileName=…[&recipientUserId=…]`, with the file as the body.

- **Size first.** Before the body is read, the declared length is checked against the district's largest file. The body parser's limit is the same number. The session's running total is checked too.
- **The bytes decide the type.** `src/class-share-files.js` reads the file's magic bytes and the name must agree:
  - PDF;
  - PNG, JPEG, GIF and WebP (SVG is refused: it can carry script);
  - WAV, Ogg, FLAC, MP3 and M4A;
  - MP4, MOV and WebM;
  - RTF; Office files without macros (docx, xlsx, pptx); OpenDocument (odt, ods, odp);
  - plain text, CSV and Markdown, only when they're valid UTF-8 with no control bytes.

  Programs, scripts, archives, web pages, macro files and anything whose name doesn't match its bytes are refused.
- **ClamAV must pass it.** No scanner, or a scanner that can't answer, means nothing is handed out (503). A file that fails the scan is refused, audited and never stored.
- **Stored privately.** The server records the SHA-256 and stores the file in the media bucket at `class-share/<district>/<session>/<transfer>`. The route is `node`.
- **Status.** A handout to the class is accepted. One to a single learner is accepted if the session accepts automatically; otherwise the learner accepts or declines first.

**Downloading.** A learner who can see a handout asks for a link: `POST /api/class-share/transfers/:id/link`.

- The link is for them and for that one file. It works once, within 60 seconds.
- Only the token's SHA-256 is stored (`class_share_links`).
- `GET /api/class-share/files/:token` needs no session: the link is the key. It checks the token's shape before touching the database, then redeems it through `eduos_class_share_redeem`. The file must still be accepted, still stored, and the link unused and unexpired.
- The server checks the stored file's size and SHA-256 again before sending it. A file that changed in storage is never sent (502).
- The response is `Content-Disposition: attachment`, `nosniff`, a sandbox CSP, `no-store`, and `X-Content-SHA256`.

**Checked again on the device.**
- The web page hashes the download and saves it only if it matches. Its device pin is new on each page load, and nothing is kept in the browser.
- The app keeps a random install key in secure storage; its SHA-256 is the device pin. It opens pictures and text itself after checking the hash, and keeps nothing it downloaded. Other kinds open in the browser with a fresh link.

**Deleted on schedule.** Every hour, `runClassShareRetention` deletes stored files older than the district's retention days (1–30, default 7). The log keeps the name, size and SHA-256, with the file marked as no longer kept; asking for a link then answers 410.

## Learner to learner (CS-03, db/191)

A learner shares with one classmate only when the district allows it **and** the teacher turned it on for that session. Switching it off at the district applies at once to open sessions.

- **Sending.** `POST /api/class-share/sessions/:id/shares?fileName=…&recipientUserId=…`, with the file as the body. It's on the web course page; the app has no file picker yet.
  - The recipient must be one classmate who has joined: never the whole class, the teacher or the sender.
  - A paused learner can't send.
  - The checks are the handout's: size, magic bytes, ClamAV, SHA-256, private storage.
  - A classmate's file always waits for the recipient to accept it.
  - An offer with no file (`POST …/transfers` from a learner) is refused, so nothing passes between learners unscanned.
- **Report.** The recipient can report a classmate's file, whether waiting or accepted: `POST /api/class-share/transfers/:id/report {reason}` (3–500 characters).
  - The file becomes `reported`. The reporter can't open it any more.
  - The session's teacher gets a notification. The reason stays in EduOS, not in the notification.
  - The reporter and the session's managers can see the reason. The sender sees only that the file was reported.
  - Reports can't be changed or deleted by the app.
  - A teacher's own handouts aren't reported this way.
- **The teacher's console.** The course page shows every file, with any report and its reason. The teacher can:
  - **Review** a reported file with a one-time review link that only managers get;
  - **Remove** any file still held (waiting, accepted or reported), which deletes the stored copy at once;
  - pause a learner's sending, or end the session.
- **Deleting.** Declined and removed files are deleted at the next hourly sweep. Others are deleted after the district's retention days.

## Hostile clients and files (CS-04)

`test/integration/class-share-hostile.test.js` runs these against the node path (with real PostgreSQL and S3 and ClamAV stand-ins); `test/class-share-no-discovery.test.js` checks the code. There is no device-to-device transport yet, so tests of a peer protocol wait for one.

- **A stock LocalSend client gets nothing.**
  - The LocalSend v1 and v2 API paths (`info`, `register`, `prepare-upload`, `upload`, `prepare-download`, `download`, `send-request`, `cancel`) answer 401, 403 or 404, with no names or ids.
  - An upload straight at Class Share needs a signed-in member and a CSRF token.
  - Neither the server nor the app opens a UDP socket or a multicast group, or uses port 53317.
- **Outsiders are refused.**
  - A learner at the school but not in the class, a parent and another district's superintendent all get 404.
  - A second account can't reuse a device already pinned in the session.
  - Malformed pins are refused, and recipients outside the session are refused.
  - Links are single-use; forged and replayed links get 404.
- **Hostile files are refused before anything is logged or stored.**
  - Programs: Windows, Linux and macOS executables, under any name, including double extensions and a right-to-left override.
  - Scripts: shell scripts dressed as `.txt` or `.md` (a leading `#!` is refused), and batch or PowerShell files.
  - Archives and packages: Java and Android packages dressed as Office files; plain archives.
  - Macro Office files.
  - SVG and HTML, under their own names or disguised.
  - Anything whose bytes don't match its name, binary "text", empty files, and over-long names.
  - A virus inside an otherwise valid PDF.

  Refusals are audited, and names are cleaned: no paths, no control or direction characters, and no header splitting in the download. Text that looks like a web page is still sent as a `text/plain` attachment with `nosniff` and a sandbox CSP.
- **A changed stored file is never sent.** A flipped byte, a truncated file or another file's bytes answers 502. A stored copy that vanished answers 410.
- **The teacher's controls work at once.**
  - Pause stops the next send.
  - Remove kills links already issued and deletes the stored copy.
  - Ending the session stops uploads and joins, and removes waiting files; the next sweep deletes them.
  - Accepted files stay downloadable until the retention days, as handouts do.
- **No names outside the class.** Opaque ids are random, 32 hex characters, new in every session and not derived from the account. Public responses and download headers carry no names. A report's notification names neither the reporter nor the reason.
- **Floods are cut off per account.** Each account gets `CLASS_SHARE_UPLOADS_PER_MINUTE` uploads (default 30), and one account's flood doesn't block the class.

**Fixed by these tests:**
- the rate limiters ran before sign-in, so every account shared one counter;
- a virus refusal's audit entry was rolled back with the refused upload;
- a script named `.txt` was accepted;
- a missing stored copy gave a server error.

## Security (db/189)

- **Row security** on all six tables (`class_share_links` from db/190, `class_share_reports` from db/191):
  - sessions are visible to those who run the class and to the session's members;
  - the roster is visible to managers and fellow members;
  - transfers are visible as described in the transfer log section above;
  - a link is visible only to the person it was made for, and only for a file they can see;
  - a report is visible to the reporter and the session's managers. Only a file's recipient can add one, and only for a file from a classmate.
- **The database enforces joining too.** A learner can insert only their own row, and only for a session their enrollment opens (`eduos_class_share_joinable`). A trigger stops a learner lifting their own pause.
- **Before joining,** a learner finds sessions only through `eduos_class_share_my_sessions()`, which lists open sessions for their own classes.
- **The Chief of Staff (COS-01)**, if present, is closed out of all six tables.

## Not in this slice

- Device-to-device handouts with pinned TLS (LocalSend-style, no server in the middle). CS-02 sends handouts through the server instead, so no new app dependency was needed. Direct transfer is a later step.
- Sending to a classmate from the app: it needs a file picker, which would be a new app dependency.
- Tests of a peer protocol (pinned TLS, discovery packets) wait for device-to-device transfer.
- Running sessions on a school node while the internet is down, and sending a node's log up to the district hub. The same API ships in every tier, but offline operation hasn't been tested yet.
- Teachers handing out from the app. CS-02's upload is on the web course page.
