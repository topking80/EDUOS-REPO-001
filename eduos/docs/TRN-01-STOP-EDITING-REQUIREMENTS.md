# TRN-01 stop editing requirements

## 1. State the problem
- **Problem:** Managers cannot add, retire, or reorder route stops after route creation.
- **Users and context:** School principals and vice principals; district superintendent; district school routes.
- **Current behavior:** db/265 protects route edits and keeps route history append-only. Stops have `seq` but no retirement status.
- **Desired outcome:** Managers can add, retire, and reorder active stops with history while routes and rider assignments stay safe.

## 2. Define scope
- **In scope:** Transport API and database only; web/mobile screens remain owner work.
- **Out of scope:** Permanent stop deletion, changing rider assignments, UI, GPS, and changing route creation.
- **Dependencies:** db/265 route edit guards/history; db/277 coverage audit; migration 285.
- **Authority:** Same route-editing API authority as db/265: principal and vice principal membership within school, superintendent within district. Vice principals use principal authority with their membership role retained for DB checks.

## 3. Set acceptance criteria
- Add creates an active stop at the end of contiguous route order.
- Remove retires a stop, compacts order, and refuses while active riders reference it.
- Reorder accepts exactly all active stop IDs once and records old/new order.
- Every action refuses retired routes and a run in progress for today's school-local date.
- API and runtime-role direct SQL enforce requester, active staff, school/district, lifecycle, rider, and order rules; history is append-only/runtime-read-only.
- Invalid input is a client error; audit events contain IDs/counts only. Stop readers use position order.

## 4. Record safety and governance constraints
- Forced RLS, tenant boundaries, least privilege, and runtime-role tests stay intact.
- No vendor sharing, grade changes, transfers, unsupported compliance claims, camera use, or blocked tracking/profiling capabilities.
- Stops are retired, not deleted; assignments and historical references remain intact.

## 5. Choose verification before coding
| Requirement | Verification evidence |
|---|---|
| Add/remove/reorder and history | API integration test |
| Authorization and direct SQL boundaries | Runtime role positive and negative integration tests |
| Schema and grants | Migration shape unit test; migration integration |
| Existing stop reads | Caller audit and transport integration tests |

## Decisions for the owner
- Reuse existing `seq` as the contiguous 1..n position; don't add a second order column.
- Include vice principals because the existing route-edit API and its integration test allow that role; verify their active `vice_principal` membership rather than assuming a `principal` membership.
- Represent removal with `active=false`; never DELETE stops or rewrite rider references.
- Block removal only when non-revoked rider assignments remain; don't infer student deletion state.
- Expose no UI and no notifications in this slice.

## Slice 2: screens
Slice 2 adds screens for this API with no server change: the web Transport tab's "Routes and stops" card and Flutter `route_stops_screen.dart` let principals (vice principals act as principals) and the superintendent create, rename and retire routes, add, edit, reorder (Move up / Move down buttons) and retire stops, and read a route's history; other roles see no edit controls, stops show place names and times only, no rider is named and no location is collected. Slice 2 shipped with no reason on retirement; slice 3 adds one. TRN-ETA later adds a stop location typed by hand (latitude and longitude, or both cleared) to the stop edit form, for arrival notices; the lists say only "Location set" or "No location".

## Slice 3: comments on changes
- **Problem:** Retiring a route took no reason, and the history said what changed but not why.
- **Scope:** An optional `comment` (plain text, 1 to 500 characters, line breaks allowed, no other control characters) on `PATCH /api/transport/routes/:routeId`, `PATCH .../stops/:stopId`, `POST .../stops`, `POST .../stops/:stopId/retire` and `PUT .../stops/order`; `POST .../retire` requires one (`retire_reason_required` otherwise). Migration 352 adds `transport_route_changes.comment`; the API sets `app.route_change_comment` for its transaction, and the db/265 and db/285 history triggers copy it into every row the change writes (a reorder writes one row per moved stop, each with the comment). The route guard refuses a retirement without a comment on direct SQL too.
- **Who:** Unchanged. Only those who could edit a route can leave a comment, and only those who could read its history (the school's principal and vice principal, the superintendent) read it; RLS `change_read` from db/265 is not widened. The history stays read-only to the runtime role, so a comment can't be rewritten.
- **Screens:** The web "Routes and stops" card and Flutter `route_stops_screen.dart` show a Comment (optional) box when renaming a route, adding a stop and editing a stop, and ask "Why is it being retired?" before retiring a route; the history shows each comment. Both say: a note for staff about the route, don't name riders or students. Moving and retiring a stop take no comment on the screens yet (the API accepts one).
- **Not checked:** EduOS can't tell whether a comment names a student; the screens ask staff not to. The audit records `comment=1`, never the text.
- **Verification:** `transport-route-editing.test.js` (comments stored per kind, retire needs one, teacher and parent refused, another school's principal and another district neither write nor read one); browser smoke "TRN-01"; `route_stops_test.dart`.
