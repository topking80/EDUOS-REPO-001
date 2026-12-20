# DIST-LINKS 03: every district on the Select a District screens (ENG-04 brief)

Status: decided. Mathew chose the signed file (option A) on Dec 19. Built: Master Control's signed export and the district side. Still needed before anything shows: a real NCES release ingested in Master Control (DIR-03A).

## 1. Problem

- **Problem:** A state's Select a District screen lists only the reader's own district (DIST-LINKS 02, #719). Every other district in the state is missing, so the screen can't take a family to another district's official website.
- **Users:** anyone signed in to a district's EduOS: families, students, staff.
- **Today:** the federal list (NCES Common Core of Data, one row per education agency, with its website) lives in Master Control (`db/master-control/009`, `010`, `011`; read API `src/master-control/directory.js`, platform operators only). Master Control is its own server and database. No release has been loaded with real NCES data yet.
- **Wanted:** on a state's Select a District screen, a signed-in reader can search the state's districts by name and open each one's official website. The reader's own district still comes first and opens its EduOS pages, which win over the federal entry. Mathew approved this on Dec 19 ("Yes, link them").

## 2. Scope

- **In:** a read-only copy of one directory release (name, NCES id, state, city, website) on each district server; a search on the Select a District screen (web and phone); opening a district's website in a new tab.
- **Out:** enrollment and staff statistics (DIR-03B), school-level lists, showing another EduOS district's own entered pages (those stay inside that district), editing federal rows, any sign-up or account for people outside a district.
- **Dependencies:** a real NCES release ingested in Master Control (the owner downloads the file and runs the DIR-03A ingestion; this build environment can't reach nces.ed.gov). Then one of the two routes in section 5.
- **Authority:** Master Control's platform operator issues a release. On the district side, the superintendent receives it (option A), as for policy bundles. Everyone signed in reads it. Nobody in a district edits it.

## 3. Acceptance criteria

- Given a parent in a Tennessee district, when they open Tennessee's Select a District screen and type "Knox", they see the matching Tennessee districts with their city, and each one with an https website opens it in a new tab.
- Their own district is first and opens its EduOS pages, even when its federal website differs.
- A website that isn't published as `https://` with a real host shows the district without a link. EduOS never adds `https://` or guesses an address.
- A district server with no release loaded shows today's screen, unchanged.
- Searches are limited per account (after `requireSession`), return at most 25 rows a page, and refuse a search longer than 120 characters.
- A release that fails its signature check, or isn't newer than the one held, is refused and nothing changes (option A).
- Web and phone pass axe and the 44px target rule; the list reads well at 320px.

## 4. Safety and governance

- Federal agency rows are public records about institutions. They name no student, family or staff member, so no student data moves.
- Forced RLS stays on every new district table (`tenant_isolation`, closed to the chief of staff). The runtime role reads only. Grants go in `runtime_grants.template.sql`.
- Opening a website sends that site nothing from EduOS. Links open with `rel="noopener noreferrer"`.
- No new public route on the district server. Option B would add one on Master Control (section 5).

## 5. The choice: how the list gets to each district server

**A. Signed directory file (suggested).** Master Control signs one release as a file, the same way it already issues policy bundles (FED-05). The superintendent uploads it where policy bundles are received today. The district server checks the signature against `MC_POLICY_PUBLIC_KEY`, keeps the rows, and the screens read them locally.
- Families never touch Master Control, it works on district servers that are offline or firewalled, and it reuses the reviewed bundle code.
- Each district has to load a new file when a new federal release comes out (about once a year).

**B. Live lookup.** Master Control gets a read-only directory search that district servers may call, and each district server asks it on every search, keeping a short cache.
- Always current, nothing to upload.
- It adds a route on Master Control reachable from every district server, and the screen stops listing districts whenever Master Control is down or unreachable.

## 6. Verification

| Requirement | Evidence |
|---|---|
| Search and links | Integration test as the runtime role; browser smoke test with axe on the Tennessee screen |
| https only, no guessing | Unit test of the address check with http, bare host, credentials, IP host |
| Own district first | Browser smoke test and Flutter widget test |
| Release checks (A) | Integration test: bad signature, older release, other district's file |
| No release loaded | Browser smoke test: screen as today |
| Read only | Direct-SQL test: insert, update and delete refused for the runtime role |
