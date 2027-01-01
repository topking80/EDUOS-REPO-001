-- Least-privilege grants for the EduOS runtime role.
-- Applied automatically by `npm run db:migrate` (src/migrate.js) after the
-- migrations, substituting EDUOS_APP_ROLE and the connected database name for
-- the literal names eduos_app / eduos below. It can also be run by hand as the
-- migration owner after adapting those two names.
-- The runtime role must NOT be a superuser, must NOT have BYPASSRLS and must
-- NOT own the tables (the server refuses to start otherwise).
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
-- Functions are executable by every database role (PUBLIC) unless revoked,
-- and many here are SECURITY DEFINER: a reporting or other role in the same
-- cluster could set app.district_id itself and call them. Only the runtime
-- role gets EXECUTE, function by function, below. Re-applied after every
-- migration, so new functions start revoked too.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
-- SEC-04 (2026-11-29 audit): this file is the only source of the runtime role's
-- privileges. It starts from nothing, so a grant made anywhere else (an older
-- migration, or by hand) doesn't survive the next migrate. The whole file runs
-- as one statement batch, so the role is never left without its grants.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM eduos_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM eduos_app;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM eduos_app;
GRANT CONNECT ON DATABASE eduos TO eduos_app;
GRANT USAGE ON SCHEMA public TO eduos_app;
-- 32.0.54: the API checks at startup that every migration has been applied.
GRANT SELECT ON schema_migrations TO eduos_app;
GRANT SELECT ON districts, users, memberships, district_users, sessions, schools, students,
  student_user_links, attendance_events, audit_events TO eduos_app;
-- 284 (UI-EDOS-THEMES-01 slice 4)
GRANT EXECUTE ON FUNCTION eduos_set_district_theme_policy(text[], text) TO eduos_app;
GRANT INSERT, UPDATE ON sessions TO eduos_app;
-- UPDATE is used by src/server.js:1173 (/api/attendance/:eventId/acknowledge); student deletion is owner-only SECURITY DEFINER.
GRANT INSERT, UPDATE ON attendance_events TO eduos_app;
GRANT INSERT ON audit_events TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM eduos_app;
-- Ensure eduos_app is not table owner and does not have BYPASSRLS.

-- SIS import upserts students; guardian acceptance creates/reactivates links.
GRANT INSERT, UPDATE ON students TO eduos_app;
GRANT INSERT, UPDATE ON student_user_links TO eduos_app;
REVOKE DELETE, TRUNCATE ON students, student_user_links FROM eduos_app;

GRANT SELECT ON assignments, assignment_submissions TO eduos_app;
GRANT INSERT, UPDATE ON assignments, assignment_submissions TO eduos_app;

-- Phase 28 access-request and permission-grant tables.
GRANT SELECT, INSERT, UPDATE ON access_requests TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON permission_grants TO eduos_app;
REVOKE DELETE, TRUNCATE ON access_requests, permission_grants FROM eduos_app;

-- Phase 32 Student 360 intervention records
GRANT SELECT, INSERT, UPDATE ON student_intervention_cases TO eduos_app;
GRANT SELECT, INSERT ON student_case_notes TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON student_case_notes FROM eduos_app;

-- Phase 32.0.34 family messaging, classroom preferences and SIS import ledger.
GRANT SELECT, INSERT, UPDATE ON family_messages TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON teacher_classroom_preferences TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON sis_sync_runs TO eduos_app;
GRANT SELECT, INSERT ON sis_attendance_imports TO eduos_app;
REVOKE DELETE, TRUNCATE ON family_messages, teacher_classroom_preferences, sis_sync_runs, sis_attendance_imports FROM eduos_app;

-- Phase 32.0.35 guardian relationship invitation lifecycle.
GRANT SELECT, INSERT, UPDATE ON guardian_invitations TO eduos_app;
REVOKE DELETE, TRUNCATE ON guardian_invitations FROM eduos_app;

-- Phase 32.0.44 cross-profile flow events and signed outbound webhooks.
-- flow_events and webhook_deliveries are append-only for the runtime role.
GRANT SELECT, INSERT ON flow_events TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON flow_events FROM eduos_app;
GRANT SELECT, INSERT, UPDATE ON webhook_subscriptions TO eduos_app;
REVOKE DELETE, TRUNCATE ON webhook_subscriptions FROM eduos_app;
GRANT SELECT, INSERT ON webhook_deliveries TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON webhook_deliveries FROM eduos_app;
GRANT SELECT, INSERT, UPDATE ON webhook_outbox TO eduos_app;
REVOKE DELETE, TRUNCATE ON webhook_outbox FROM eduos_app;
-- 37.7.0 audit: deployment-wide delivery slots, through these functions only (no table access).
REVOKE ALL ON webhook_delivery_slots FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_webhook_slot_acquire(integer, integer), eduos_webhook_slot_release(uuid), eduos_webhook_slots_free(integer) TO eduos_app;

-- 32.0.53 teacher rosters, durable OIDC login state, record deletion.
GRANT SELECT, INSERT, DELETE ON teacher_student_rosters TO eduos_app;
GRANT SELECT, INSERT, DELETE ON oidc_pending_logins TO eduos_app;
-- 037 native app sign-in handoffs (single-use, 60 s; deleted on redemption).
GRANT SELECT, INSERT, DELETE ON native_login_handoffs TO eduos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON device_sign_in_requests TO eduos_app;
REVOKE ALL ON FUNCTION eduos_retention_purge(int,int,int,int), eduos_purge_sessions(int) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_purge_student(uuid) TO eduos_app;

-- 32.1.0 district administration API (src/admin-routes.js): create schools,
-- users and memberships; column-limited updates. schools is RLS-scoped; users
-- and memberships are checked by the API (district-only, audited).
GRANT INSERT ON schools, users, memberships, district_users TO eduos_app;
GRANT UPDATE (name, school_level, status) ON schools TO eduos_app;
GRANT UPDATE (display_name, email, status) ON users TO eduos_app;
GRANT UPDATE (status) ON memberships TO eduos_app;
REVOKE DELETE, TRUNCATE ON schools, users, memberships, district_users FROM eduos_app;

-- 32.2.0 district caps and the district resource mesh. Seats are claimed and
-- usage is aggregated only through the two SECURITY DEFINER functions; launches
-- are append-only.
GRANT SELECT, INSERT, UPDATE ON district_settings TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON app_licenses, app_assignments, app_requests TO eduos_app;
REVOKE INSERT, UPDATE ON apps FROM eduos_app;
GRANT SELECT ON apps TO eduos_app;
GRANT INSERT (district_id,owner_school_id,name,vendor,description,category,launch_url,integration_type,integration_config,
              data_sharing_scope,dpa_status,dpa_expires_on,coppa_compliant,ferpa_school_official,created_by) ON apps TO eduos_app;
GRANT UPDATE (owner_school_id,name,vendor,description,category,launch_url,integration_type,integration_config,
              data_sharing_scope,dpa_status,dpa_expires_on,coppa_compliant,ferpa_school_official,status,updated_at) ON apps TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_lti_approve_registration(uuid,text,uuid) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_lti_revoke_registration(uuid,uuid) TO eduos_app;
GRANT SELECT ON app_seats TO eduos_app;
GRANT SELECT, INSERT ON app_launches TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_settings, apps, app_licenses, app_assignments, app_requests, app_seats, app_launches FROM eduos_app;
REVOKE INSERT, UPDATE ON app_seats FROM eduos_app;
-- 37.6.0 marketplace: privacy reviews and fee events are append-only.
GRANT SELECT, INSERT, UPDATE ON marketplace_vendors, marketplace_listings TO eduos_app;
GRANT SELECT, INSERT ON marketplace_privacy_reviews, marketplace_fee_events TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON marketplace_privacy_reviews, marketplace_fee_events FROM eduos_app;
REVOKE DELETE, TRUNCATE ON marketplace_vendors, marketplace_listings FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_marketplace_request_guard() FROM eduos_app;
REVOKE UPDATE ON app_launches FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_claim_seat(uuid), eduos_app_usage(uuid) TO eduos_app;
-- 32.3.0 school branding. Assets and uploads are immutable once written;
-- drafts may be discarded; published/archived history is never deleted (RLS).
GRANT SELECT, INSERT ON branding_uploads, branding_assets TO eduos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON branding_profiles TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON user_preferences TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON branding_uploads, branding_assets FROM eduos_app;
REVOKE TRUNCATE ON branding_profiles FROM eduos_app;
REVOKE DELETE, TRUNCATE ON user_preferences FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_can_edit_branding(uuid), eduos_in_branding_scope(uuid) TO eduos_app;
-- 32.4.0 role apps: transport, Christie tutor, Comms Hub, notification outbox.
-- Check-ins and tutor turns are append-only; messages only change through the
-- moderation columns; reads/receipts are insert-only.
GRANT SELECT, INSERT ON transport_runs TO eduos_app;
GRANT UPDATE (status, completed_at, arrival_alert_minutes) ON transport_runs TO eduos_app;
-- TRN-ETA (403): every column but a stop's typed lat/lng. Managers read those through eduos_transport_stop_locations;
-- the run's driver gets distances through eduos_transport_arrival_distances. A new transport_stops column needs adding here.
GRANT INSERT ON transport_stops TO eduos_app;
GRANT SELECT (id, district_id, school_id, route_id, seq, name, scheduled_time, is_school, active) ON transport_stops TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_transport_stop_locations(uuid[]), eduos_transport_arrival_distances(uuid) TO eduos_app;
-- TRN-03 (231): a rider assignment is only ever revoked, checked by the guard trigger.
GRANT SELECT, INSERT ON transport_rider_assignments TO eduos_app;
GRANT UPDATE (revoked_at, revoked_by) ON transport_rider_assignments TO eduos_app;
-- TRN-02 (229): a route's only runtime change is its driver, checked by the guard trigger.
GRANT SELECT, INSERT ON transport_routes TO eduos_app;
GRANT UPDATE (driver_user_id) ON transport_routes TO eduos_app;
-- TRN-01 (265): a route's name, bus label and status, and a stop's name and time, checked by the guard triggers.
-- TRN-ETA (216): a stop's typed location; db/285's active_manager_update policy limits it to managers, with no run in progress.
GRANT UPDATE (name, bus_label, status) ON transport_routes TO eduos_app;
GRANT UPDATE (name, scheduled_time, lat, lng) ON transport_stops TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_transport_stop_edit(uuid, text, text, time, uuid[]) TO eduos_app;
REVOKE UPDATE (active, seq) ON transport_stops FROM eduos_app;
GRANT SELECT ON transport_route_changes TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON transport_route_changes FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_transport_route_edit_guard(), eduos_transport_stop_edit_guard(), eduos_transport_route_history() FROM eduos_app;
-- TRN-01 (352): the route guard, as the caller, reads the transaction's change comment through this helper.
GRANT EXECUTE ON FUNCTION eduos_transport_change_comment() TO eduos_app;
GRANT SELECT, INSERT ON transport_checkins TO eduos_app;
GRANT SELECT, INSERT ON transport_vehicle_inspections TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON transport_vehicle_inspections FROM eduos_app;
REVOKE DELETE, TRUNCATE ON transport_routes, transport_stops, transport_rider_assignments, transport_runs, transport_checkins FROM eduos_app;
REVOKE UPDATE ON transport_checkins FROM eduos_app;
GRANT SELECT, INSERT, UPDATE ON christie_skills TO eduos_app;
GRANT SELECT, INSERT ON christie_items TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON christie_sessions, student_skill_mastery TO eduos_app;
GRANT SELECT, INSERT ON christie_turns TO eduos_app;
REVOKE DELETE, TRUNCATE ON christie_skills, christie_items, christie_sessions, christie_turns, student_skill_mastery FROM eduos_app;
REVOKE UPDATE ON christie_items, christie_turns FROM eduos_app;
GRANT SELECT, INSERT ON comms_announcements, comms_announcement_reads, comms_threads, comms_participants, comms_messages, comms_message_reads, comms_reports TO eduos_app;
GRANT UPDATE (status, removed_by, removed_at, removed_reason) ON comms_announcements TO eduos_app;
GRANT UPDATE (status, locked_by, locked_at, lock_reason, last_message_at) ON comms_threads TO eduos_app;
-- TEACH-01: leaving and rejoining network threads (db/101; policy own_membership).
GRANT UPDATE (left_at) ON comms_participants TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_is_network_educator() TO eduos_app;
GRANT UPDATE (hidden_at, hidden_by, hidden_reason) ON comms_messages TO eduos_app;
GRANT UPDATE (status, resolution, resolved_by, resolved_at) ON comms_reports TO eduos_app;
REVOKE DELETE, TRUNCATE ON comms_announcements, comms_announcement_reads, comms_threads, comms_participants, comms_messages, comms_message_reads, comms_reports FROM eduos_app;
GRANT SELECT, INSERT ON notification_outbox TO eduos_app;
GRANT UPDATE (read_at) ON notification_outbox TO eduos_app;
REVOKE DELETE, TRUNCATE ON notification_outbox FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_christie_item_for_session(uuid), eduos_christie_next_item(uuid,integer), eduos_christie_item_counts(uuid[]) TO eduos_app;
-- 37.7.2 aggregate notification/webhook backlog metrics; no tenant or message data is exposed.
GRANT EXECUTE ON FUNCTION eduos_queue_backlog() TO eduos_app;
-- 32.5.0 SafetyOS and car pick-up. Logs (incident events, roll call, pick-up
-- events) are insert-only; the rest change only through listed columns.
GRANT UPDATE (timezone) ON schools TO eduos_app;
GRANT SELECT, INSERT ON safety_incidents, safety_events, safety_rollcall_entries TO eduos_app;
GRANT UPDATE (status, confirmed_by, confirmed_at, reunification_at, reunification_point, instructions, closed_by, closed_at, debrief) ON safety_incidents TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON safety_events, safety_rollcall_entries FROM eduos_app;
REVOKE DELETE, TRUNCATE ON safety_incidents FROM eduos_app;
GRANT SELECT, INSERT ON pickup_adults, pickup_tags, pickup_restrictions, pickup_early_dismissals, pickup_events TO eduos_app;
GRANT UPDATE (status, decided_by, decided_at, decision_note) ON pickup_adults TO eduos_app;
GRANT UPDATE (revoked_at) ON pickup_tags TO eduos_app;
GRANT UPDATE (status, lifted_by, lifted_at) ON pickup_restrictions TO eduos_app;
GRANT UPDATE (status, decided_by, decided_at) ON pickup_early_dismissals TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON pickup_events FROM eduos_app;
REVOKE DELETE, TRUNCATE ON pickup_adults, pickup_tags, pickup_restrictions, pickup_early_dismissals FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_school_today(uuid), eduos_safety_find_student(uuid,text), eduos_pickup_lookup(text),
  eduos_safety_student_at_school(uuid,uuid), eduos_safety_recipients(uuid,text), eduos_pickup_ensure_guardian(uuid),
  eduos_pickup_today(), eduos_pickup_early_today(), eduos_school_leads(), eduos_pickup_guardians(uuid),
  eduos_safety_delivery(uuid) TO eduos_app;
-- SEC-07A (db/200): family standing and pass retirement are callable only through the runtime role.
REVOKE ALL ON FUNCTION eduos_pickup_family(uuid), eduos_pickup_retire_passes(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION eduos_pickup_family(uuid), eduos_pickup_retire_passes(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_purge_student_324(uuid), eduos_retention_purge_role_apps(jsonb) FROM eduos_app;
-- 37.6.0 enrollment funnel. History is append-only; documents can only be
-- reviewed (status and note) or marked scanned (scanned_at, db/382: a document
-- stored before scanning that passes ClamAV when opened; scope_update in db/062
-- limits it to the application's school leaders), never edited or deleted by
-- the runtime role.
GRANT SELECT, INSERT, UPDATE ON enrollment_capacity, enrollment_applications TO eduos_app;
GRANT SELECT, INSERT ON enrollment_documents, enrollment_events TO eduos_app;
GRANT UPDATE (status, review_note, reviewed_by, reviewed_at, scanned_at) ON enrollment_documents TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON enrollment_events FROM eduos_app;
REVOKE DELETE, TRUNCATE ON enrollment_capacity, enrollment_applications, enrollment_documents FROM eduos_app;
GRANT USAGE ON SEQUENCE enrollment_waitlist_seq TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_my_application(uuid), eduos_leads_application(uuid), eduos_enrollment_transition_ok(text, text, boolean),
  eduos_enrollment_seats(uuid, text, text), eduos_enrollment_complete(uuid, text) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_purge_student_pre_enrollment(uuid), eduos_retention_feature_enrollment(jsonb) FROM eduos_app;
-- 035 (audit 37.4.0 item 6): replay-receipt purge is owner-only, like the other retention functions.
REVOKE ALL ON FUNCTION eduos_retention_purge_offline_replays(int) FROM eduos_app;
-- 32.6.0 learning core and EDAL. Evidence, final grades and the ledger are
-- insert-only; EDAL heads are reachable only through definer functions.
GRANT SELECT, INSERT ON learning_standards, courses, course_enrollments, course_units, lessons, lesson_standards, primary_sources, lesson_sources,
  assignment_standards, quiz_items, quiz_item_keys, student_accommodations, quiz_attempts, quiz_responses, mastery_evidence, standard_mastery,
  course_final_grades, credentials, edal_entries, edal_payloads, edal_checkpoints TO eduos_app;
GRANT UPDATE (title, subject, grade_level, term, status, grade_weights) ON courses TO eduos_app;
GRANT UPDATE (status) ON course_enrollments TO eduos_app;
GRANT UPDATE (title, summary) ON course_units TO eduos_app;
GRANT UPDATE (title, objective, content, status, approved_by, approved_at, updated_at) ON lessons TO eduos_app;
GRANT UPDATE (status, approved_by, approved_at) ON primary_sources TO eduos_app;
GRANT UPDATE (extra_time_pct, read_aloud, notes, updated_by, updated_at) ON student_accommodations TO eduos_app;
GRANT UPDATE (status, total_points, reviewed_by, reviewed_at, returned_at) ON quiz_attempts TO eduos_app;
GRANT UPDATE (response, saved_at, teacher_points, teacher_comment) ON quiz_responses TO eduos_app;
GRANT UPDATE (mastery, level, evidence_count, assessed_count, mastered_at, updated_at) ON standard_mastery TO eduos_app;
GRANT UPDATE (revoked_at, revoked_by, revoke_reason) ON credentials TO eduos_app;
GRANT UPDATE (course_id, lesson_id, kind, points_possible, category, rubric, max_attempts, retake_policy, time_limit_minutes) ON assignments TO eduos_app;
GRANT UPDATE (standard_id, lesson_id) ON christie_skills TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON mastery_evidence, course_final_grades, edal_entries, edal_payloads, edal_checkpoints FROM eduos_app;
REVOKE DELETE, TRUNCATE ON learning_standards, courses, course_enrollments, course_units, lessons, lesson_standards, primary_sources, lesson_sources,
  assignment_standards, quiz_items, quiz_item_keys, student_accommodations, quiz_attempts, quiz_responses, standard_mastery, credentials FROM eduos_app;
REVOKE UPDATE ON quiz_items, quiz_item_keys, lesson_standards, lesson_sources, assignment_standards, learning_standards FROM eduos_app;
REVOKE ALL ON edal_heads FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_edal_head(), eduos_edal_chain(bigint,integer), eduos_edal_head_info(), eduos_edal_neighbors(uuid),
  eduos_quiz_keys(uuid), eduos_quiz_submit(uuid), eduos_quiz_record_auto(uuid,jsonb,numeric), eduos_course_students(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_purge_student_325(uuid) FROM eduos_app;
-- 37.6.0 Credentials Wallet: holders create and revoke share links; links are
-- never deleted by the runtime role (FERPA purge runs through the definer chain).
GRANT SELECT, INSERT ON wallet_shares TO eduos_app;
GRANT UPDATE (revoked_by, revoked_at) ON wallet_shares TO eduos_app;
REVOKE DELETE, TRUNCATE ON wallet_shares FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_wallet_export_inputs(uuid), eduos_wallet_credentials(), eduos_wallet_share_lookup(text),
  eduos_wallet_credential_status(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_purge_student_pre_wallet(uuid) FROM eduos_app;
-- 32.7.0 offline node, EDEN and DECN. Logs and inbound records are
-- append-only; the outbox is written only by src/eden/egress.js; student data
-- is reachable for EDEN only through the definer functions (counts, the
-- identifier block-list, and the sealed DECN package).
GRANT SELECT, INSERT, UPDATE ON offline_replays TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON eden_nodes, eden_enrollment_tokens, eden_node_bundles, eden_aggregates, eden_continuity_packages,
  eden_failovers, eden_node_state, eden_outbox, eden_bundle_cache, eden_consent_exceptions TO eduos_app;
GRANT SELECT, INSERT ON eden_bundles, eden_inbound_log, eden_failover_events, eden_egress_log, decn_hosting, decn_hosted_rows, decn_imports TO eduos_app;
GRANT UPDATE (status, return_sha256, returned_at) ON decn_hosting TO eduos_app;
GRANT SELECT, INSERT, DELETE ON eden_nonces TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON eden_bundles, eden_inbound_log, eden_failover_events, eden_egress_log, decn_hosted_rows, decn_imports FROM eduos_app;
REVOKE DELETE, TRUNCATE ON eden_nodes, eden_enrollment_tokens, eden_node_bundles, eden_aggregates, eden_continuity_packages, eden_failovers,
  eden_node_state, eden_outbox, eden_bundle_cache, eden_consent_exceptions, decn_hosting, offline_replays FROM eduos_app;
GRANT USAGE ON SEQUENCE eden_outbox_seq_seq TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_eden_source(text, uuid, date), eduos_eden_identifiers(uuid), eduos_decn_continuity(uuid),
  eduos_decn_restore(uuid, uuid, timestamptz, text, jsonb), eduos_decn_return_package(uuid), eduos_decn_import_return(uuid, text, jsonb),
  eduos_decn_purge(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_node_prune_to_school(uuid) FROM eduos_app;

-- 33.8.0 authoritative school arrival handoff lifecycle.
GRANT SELECT, INSERT ON arrival_handoffs TO eduos_app;
GRANT UPDATE (status,received_by,received_at) ON arrival_handoffs TO eduos_app;
GRANT SELECT, INSERT ON arrival_handoff_events TO eduos_app;
REVOKE DELETE, TRUNCATE ON arrival_handoffs, arrival_handoff_events FROM eduos_app;
REVOKE UPDATE ON arrival_handoff_events FROM eduos_app;

-- 34.5.0 durable principal exception resolution; 34.6 escalation ledger.
GRANT SELECT, INSERT, UPDATE ON arrival_exception_resolutions TO eduos_app;
GRANT SELECT, INSERT ON arrival_exception_resolution_events TO eduos_app;
REVOKE DELETE, TRUNCATE ON arrival_exception_resolutions, arrival_exception_resolution_events FROM eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON arrival_exception_resolution_events FROM eduos_app;
GRANT SELECT ON arrival_escalation_alerts TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON arrival_escalation_alerts FROM eduos_app;

-- 35.5.0 district-owned SRO policy.
GRANT SELECT, INSERT, UPDATE ON sro_district_policies TO eduos_app;
REVOKE DELETE, TRUNCATE ON sro_district_policies FROM eduos_app;

-- 35.7.0 district library catalogue intake and resource coordination.
GRANT SELECT, INSERT ON library_catalog_imports TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON library_items TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON library_resource_requests TO eduos_app;
REVOKE DELETE, TRUNCATE ON library_catalog_imports, library_items, library_resource_requests FROM eduos_app;
-- 35.8.0 library circulation runtime permissions; RLS enforces district boundaries.
-- 236 (APP-09): school and role scope; updates are limited to the columns the
-- library API changes, and nothing is deleted.
GRANT SELECT, INSERT ON library_loans, library_reservations, library_borrower_cards TO eduos_app;
GRANT UPDATE (due_at, renewal_count, last_renewed_at, returned_at, returned_to, status) ON library_loans TO eduos_app;
GRANT UPDATE (card_hash, created_by, created_at) ON library_borrower_cards TO eduos_app;
REVOKE DELETE, TRUNCATE ON library_loans, library_reservations, library_borrower_cards FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_library_staff(uuid, boolean), eduos_library_family_borrower(uuid), eduos_library_item_on_hold(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_library_loan_guard() FROM eduos_app;
-- 237 (APP-09 1.2a): a hold's status moves forward only; the guard sets its times.
GRANT UPDATE (status) ON library_reservations TO eduos_app;
REVOKE ALL ON FUNCTION eduos_library_reservation_guard() FROM eduos_app;
-- 238 (APP-09 1.2b): who to tell about a library notice the caller's school queued today.
GRANT EXECUTE ON FUNCTION eduos_library_notice_recipients(uuid) TO eduos_app;

-- 239 (TRN-02 0.5): weekly driver outlines. The school proposes, the district
-- decides, either withdraws; nothing is deleted and only the decision columns change.
GRANT SELECT, INSERT ON transport_driver_schedules TO eduos_app;
GRANT UPDATE (status, decided_by) ON transport_driver_schedules TO eduos_app;
REVOKE DELETE, TRUNCATE ON transport_driver_schedules FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_transport_driver_schedule_guard() FROM eduos_app;

-- 240 (APP-09 1.2c): the reading log is append-only; a mistake is voided, never edited or deleted.
GRANT SELECT, INSERT ON library_reading_records TO eduos_app;
GRANT UPDATE (voided_by) ON library_reading_records TO eduos_app;
REVOKE DELETE, TRUNCATE ON library_reading_records FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_library_reading_guard() FROM eduos_app;

-- 247 (SIGN-01 slice 1): user verification for signings. A verification is
-- written once, for the caller's own live session, and used once, through the
-- consume function; nothing is updated or deleted by the runtime role.
GRANT SELECT ON signing_verifications TO eduos_app;
GRANT INSERT (district_id, user_id, session_id, kind, agreement_sha256, authenticated_at) ON signing_verifications TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON signing_verifications FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_signing_verification_guard(), eduos_slip_signature_verify() FROM eduos_app;
-- The triggers and the routes call these as the caller.
GRANT EXECUTE ON FUNCTION eduos_consume_signing_verification(uuid, text, text), eduos_slip_signing_sha256(uuid, uuid, text) TO eduos_app;

-- 246 (OPS-11 slice 1): programs and enrollment. Nothing is deleted; the
-- guards set the clocks and the allowed status moves.
GRANT SELECT ON school_program_schedules, program_enrollments TO eduos_app;
GRANT INSERT (activity_id, district_id, school_id, days, starts_at, ends_at, capacity, updated_by) ON school_program_schedules TO eduos_app;
GRANT UPDATE (days, starts_at, ends_at, capacity, updated_by) ON school_program_schedules TO eduos_app;
GRANT INSERT (district_id, school_id, activity_id, student_id, requested_by) ON program_enrollments TO eduos_app;
GRANT UPDATE (status, decided_by) ON program_enrollments TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_program_schedules, program_enrollments FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_program_schedule_guard(), eduos_program_enrollment_guard() FROM eduos_app;
-- The policies call this as the caller.
GRANT EXECUTE ON FUNCTION eduos_program_lead(uuid) TO eduos_app;

-- 247 (OPS-11 slice 2a): field trips and parent permission. A trip is only
-- planned, approved or cancelled; a permission is asked, then answered.
-- Nothing is deleted.
GRANT SELECT ON field_trips, trip_permissions TO eduos_app;
GRANT INSERT (activity_id, district_id, school_id, destination, trip_date, departs_at, returns_at, planned_by) ON field_trips TO eduos_app;
GRANT UPDATE (status, decided_by) ON field_trips TO eduos_app;
GRANT INSERT (district_id, school_id, activity_id, student_id, asked_by) ON trip_permissions TO eduos_app;
GRANT UPDATE (status, answered_by, signing_verification_id) ON trip_permissions TO eduos_app;
-- 250 (SIGN-01): the sign-in proof for a trip permission answer.
REVOKE ALL ON FUNCTION eduos_trip_permission_verify() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_trip_signing_sha256(uuid, text) TO eduos_app;
REVOKE DELETE, TRUNCATE ON field_trips, trip_permissions FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_field_trip_guard(), eduos_trip_permission_guard() FROM eduos_app;
-- 405 (TRN-GPS): a trip's buses. A lead links and unlinks a route (the policies limit it to an open trip at their school);
-- linked_at is always the database's clock. Never updated.
GRANT SELECT, DELETE ON field_trip_buses TO eduos_app;
GRANT INSERT (district_id, school_id, activity_id, route_id, linked_by) ON field_trip_buses TO eduos_app;
REVOKE UPDATE, TRUNCATE ON field_trip_buses FROM eduos_app;
-- The run's sharing end (src/transport-routes.js) reads the trip's return in the school's zone, as the caller.
GRANT EXECUTE ON FUNCTION eduos_zone_or_utc(text) TO eduos_app;

-- 245 (OPS-06): the asset register. Assets are retired, never deleted; the
-- guard sets the clocks and keeps a retired asset as it was.
GRANT SELECT ON school_assets TO eduos_app;
GRANT INSERT (district_id, school_id, tag, name, category, location, condition, created_by) ON school_assets TO eduos_app;
GRANT UPDATE (location, condition, status) ON school_assets TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_assets FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_school_asset_guard() FROM eduos_app;

-- 243 (APP-13 1.4): parts inventory. A part's reorder level is the only column
-- that changes; stock moves through an append-only ledger. Nothing is deleted.
GRANT SELECT ON facility_parts, facility_part_movements TO eduos_app;
GRANT INSERT (district_id, school_id, name, unit, reorder_at, created_by) ON facility_parts TO eduos_app;
GRANT UPDATE (reorder_at) ON facility_parts TO eduos_app;
GRANT INSERT (district_id, school_id, part_id, change, reason, work_id, note, recorded_by) ON facility_part_movements TO eduos_app;
REVOKE DELETE, TRUNCATE ON facility_parts FROM eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON facility_part_movements FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_facility_part_guard(), eduos_facility_part_movement_guard() FROM eduos_app;

-- 242 (APP-13 1.3a): facilities inspections are records. The guard sets the
-- date and time; nothing is changed or deleted.
GRANT SELECT ON facility_inspections TO eduos_app;
GRANT INSERT (district_id, school_id, area, result, note, inspected_by, work_id) ON facility_inspections TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON facility_inspections FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_facility_inspection_guard() FROM eduos_app;

-- 36.2.0 borrowing policy (upserted) and overdue notice ledger (insert-only).
-- Missing through 37.4.0, so the runtime role was denied these tables.
GRANT SELECT, INSERT, UPDATE ON library_borrowing_policies TO eduos_app;
GRANT SELECT, INSERT ON library_notice_ledger TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON library_notice_ledger FROM eduos_app;
REVOKE DELETE, TRUNCATE ON library_borrowing_policies FROM eduos_app;

-- 36.4.0 specialized school operations queues.
GRANT SELECT, INSERT, UPDATE ON school_service_work TO eduos_app;
-- 37.6.0 well-being check-ins: consents and the actions log are append-only;
-- alerts are created only by eduos_wellbeing_raise_alert (SECURITY DEFINER).
GRANT SELECT, INSERT, UPDATE ON wellbeing_settings, wellbeing_checkins TO eduos_app;
GRANT SELECT, INSERT ON wellbeing_consents, wellbeing_actions TO eduos_app;
GRANT SELECT, UPDATE (acknowledged_by, acknowledged_at) ON wellbeing_alerts TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON wellbeing_consents, wellbeing_actions FROM eduos_app;
REVOKE INSERT, DELETE, TRUNCATE ON wellbeing_alerts FROM eduos_app;
REVOKE DELETE, TRUNCATE ON wellbeing_settings, wellbeing_checkins FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_is_counselor(uuid), eduos_is_my_pupil_record(uuid), eduos_wellbeing_allowed(uuid),
  eduos_wellbeing_raise_alert(uuid, text, uuid), eduos_wellbeing_request_talk(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_wellbeing_open_work(uuid, text, text, text), eduos_purge_student_pre_wellbeing(uuid), eduos_retention_feature_wellbeing(jsonb) FROM eduos_app;
REVOKE DELETE, TRUNCATE ON school_service_work FROM eduos_app;
-- 244: the queue scope policies call these as the caller.
GRANT EXECUTE ON FUNCTION eduos_service_work_team(text), eduos_service_work_keeper(text, uuid) TO eduos_app;

-- 36.6.0 recurring school operations schedules.
-- Missing through 37.4.0, so the runtime role was denied this table.
GRANT SELECT, INSERT, UPDATE ON school_operation_schedules TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_operation_schedules FROM eduos_app;

-- 36.7.0 school operations notification preferences and idempotency ledger.
GRANT SELECT, INSERT, UPDATE ON school_ops_notification_preferences TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_ops_notification_preferences FROM eduos_app;
-- UPDATE records the created notification id in src/school-operations-notification-routes.js:36 (registerSchoolOperationsNotificationRoutes).
GRANT SELECT, INSERT, UPDATE ON school_ops_notification_ledger TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_ops_notification_ledger FROM eduos_app;

-- 36.8.0 shared staff daily workspace; RLS scopes every record to district.
GRANT SELECT, INSERT, UPDATE ON school_staff_checklists, school_staff_checklist_items, school_staff_checklist_runs,
  school_staff_handoffs TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_staff_checklists, school_staff_checklist_items, school_staff_checklist_runs,
  school_staff_handoffs FROM eduos_app;
-- The old staff notices (db/031) are read-only: announcements to staff are comms_announcements since db/406.
-- shortcut: this API never reads them; SELECT stays so the previous API still loads after a rollback. Drop it in the next release.
GRANT SELECT ON school_staff_announcements TO eduos_app;

-- 36.9.0 district staff management.
GRANT SELECT, INSERT, UPDATE ON staff_absence_requests, staff_shift_assignments, substitute_coverage_requests TO eduos_app;
REVOKE DELETE, TRUNCATE ON staff_absence_requests, staff_shift_assignments, substitute_coverage_requests FROM eduos_app;

-- Audit 37.4.0 item 3: row-level-security policy helpers.
-- Every function referenced by an RLS policy, plus the SECURITY INVOKER
-- functions those helpers call, is granted to the runtime role explicitly
-- because the top of this file revokes PostgreSQL's default PUBLIC EXECUTE.
-- test/integration/postgres.test.js (H2b) fails if a policy helper lacks an
-- explicit grant.
GRANT EXECUTE ON FUNCTION
  eduos_can_manage_assignment(uuid), eduos_can_manage_course(uuid), eduos_can_see_assignment(uuid),
  eduos_can_see_attempt(uuid), eduos_can_see_christie_session(uuid), eduos_can_see_course(uuid),
  eduos_can_see_learning(uuid, uuid), eduos_can_see_lesson(uuid), eduos_child_rides_route(uuid),
  eduos_ctx_district(), eduos_ctx_role(), eduos_ctx_school(), eduos_ctx_user(), eduos_drives_route(uuid),
  eduos_drives_run(uuid), eduos_edal_verifier(), eduos_in_class(uuid), eduos_is_district_role(),
  eduos_is_linked_student(uuid), eduos_is_moderator(uuid), eduos_is_school_lead(uuid), eduos_is_staff(),
  eduos_is_table_owner(), eduos_is_thread_participant(uuid), eduos_learning_staff(uuid, uuid),
  eduos_my_open_attempt(uuid), eduos_on_my_roster(uuid), eduos_owner_session(),
  eduos_parent_has_child_at(uuid), eduos_safety_lead(uuid), eduos_safety_live(uuid), eduos_safety_staff(uuid),
  eduos_staff_can_see_student(uuid, uuid), eduos_teaches_student(uuid), eduos_transport_manager(uuid),
  eduos_transport_staff(uuid)
  TO eduos_app;

-- 034 transport check-in consistency policy helper (audit 37.4.0 item 4).
GRANT EXECUTE ON FUNCTION eduos_transport_checkin_consistent(uuid, uuid, uuid, uuid, timestamptz) TO eduos_app;

-- 038 edge device health: staff read and manage devices in their district
-- (row-level security); devices report only through eduos_edge_record_health,
-- which checks the device token. Reports are append-only for the app.
GRANT SELECT, INSERT ON edge_devices TO eduos_app;
GRANT UPDATE (revoked_at, revoked_by) ON edge_devices TO eduos_app;
GRANT SELECT ON edge_device_reports TO eduos_app;
REVOKE DELETE, TRUNCATE ON edge_devices, edge_device_reports FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_edge_record_health(uuid, text, jsonb) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_retention_purge_edge_reports(int) FROM eduos_app;

-- 039 district-approved edge updates: district leads manage the policy and
-- releases (row-level security; the API limits who may change them); devices
-- learn their target only through eduos_edge_update_target.
GRANT SELECT, INSERT, UPDATE ON edge_update_policy TO eduos_app;
GRANT SELECT, INSERT ON edge_update_releases TO eduos_app;
GRANT UPDATE (stage, promoted_by, promoted_at, withdrawn_by, withdrawn_at, withdraw_reason) ON edge_update_releases TO eduos_app;
REVOKE DELETE, TRUNCATE ON edge_update_policy, edge_update_releases FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_edge_update_target(uuid, text), eduos_os_version_key(text) TO eduos_app;
GRANT UPDATE (update_cohort, cohort_set_by, cohort_set_at) ON edge_devices TO eduos_app;
-- 040 external integrations: district leads manage connectors (row-level
-- security keeps them in their district); sync runs are an append-only record.
GRANT SELECT, INSERT, UPDATE ON integration_connectors TO eduos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON integration_school_map TO eduos_app;
GRANT SELECT, INSERT ON integration_sync_runs TO eduos_app;
GRANT SELECT ON integration_service_actors TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON integration_sync_schedules, integration_sync_jobs TO eduos_app;
REVOKE DELETE, TRUNCATE ON integration_service_actors, integration_sync_schedules, integration_sync_jobs FROM eduos_app;
REVOKE DELETE, TRUNCATE ON integration_connectors, integration_sync_runs FROM eduos_app;

-- 041 AI gateway: the superintendent manages the district's AI policy; usage
-- records are append-only for the app (no prompts or answers are stored).
GRANT SELECT, INSERT, UPDATE ON ai_district_policy TO eduos_app;
GRANT SELECT, INSERT ON ai_usage TO eduos_app;
GRANT USAGE ON SEQUENCE ai_usage_id_seq TO eduos_app;
REVOKE DELETE, TRUNCATE ON ai_district_policy, ai_usage FROM eduos_app;

-- 042: a usage row is reserved, then settled (only these columns change).
GRANT UPDATE (outcome, provider, tokens_in, tokens_out) ON ai_usage TO eduos_app;
-- 37.6.0 Leo/Edison: lessons provenance columns ride on the existing lessons INSERT grant
-- (UPDATE stays limited to the 014 columns); Edison reads counts only through these.
GRANT EXECUTE ON FUNCTION eduos_edison_allowed(uuid), eduos_edison_source(text, uuid, date), eduos_edison_identifiers() TO eduos_app;

-- 043: the app tokenizes text with the same functions the student index uses.
GRANT EXECUTE ON FUNCTION eduos_redact_tokens(text), eduos_redact_compact(text), eduos_redact_is_nospace(text) TO eduos_app;
-- 179: the token index is read only through eduos_student_identifiers_match (no direct SELECT).

-- 048: aggregate queue backlog for /metrics (totals and ages only).
GRANT EXECUTE ON FUNCTION eduos_queue_backlog() TO eduos_app;


-- 37.6.0 Clubs, sports, school events and ticket inventory. The API emits
-- audit events and applies school/assignment checks; RLS is district-wide.
GRANT SELECT, INSERT, UPDATE ON school_activities, activity_staff, activity_memberships,
  school_events, event_ticket_types, event_streams TO eduos_app;
GRANT SELECT, INSERT ON event_ticket_orders, event_tickets, activity_media_assets TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON event_ticket_orders, event_tickets, activity_media_assets FROM eduos_app;
-- UPDATE is used by src/event-streaming-routes.js:111 (registerEventStreamingRoutes, event update route).
REVOKE DELETE, TRUNCATE ON school_activities, activity_staff, activity_memberships,
  school_events, event_ticket_types, event_streams FROM eduos_app;
-- 37.7.0 commerce (sandbox). Orders and tickets change only in these
-- columns and only along the transitions the 065 triggers allow (this also
-- lets staff check tickets in and buyers recover lost codes, which the
-- table-level REVOKE above had blocked). The ledger and receipts are written
-- only by eduos_commerce_record().
GRANT UPDATE (status, provider_reference, paid_at, refunded_at) ON event_ticket_orders TO eduos_app;
GRANT UPDATE (status, checked_in_at, checked_in_by, ticket_code_hash) ON event_tickets TO eduos_app;
GRANT SELECT, INSERT, UPDATE ON commerce_settings, commerce_payments, marketplace_purchases TO eduos_app;
REVOKE DELETE, TRUNCATE ON commerce_settings, commerce_payments, marketplace_purchases FROM eduos_app;
GRANT SELECT ON commerce_ledger_entries, commerce_receipts TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON commerce_ledger_entries, commerce_receipts FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_commerce_record(uuid, text, uuid, jsonb, text), eduos_commerce_expire_holds() TO eduos_app;
REVOKE ALL ON FUNCTION eduos_retention_feature_commerce(jsonb), eduos_ticket_order_guard(), eduos_ticket_guard(),
  eduos_marketplace_purchase_guard(), eduos_commerce_payment_guard() FROM eduos_app;
-- 37.7.1 per-district payment providers (066). Credentials are stored sealed;
-- payers and school leaders reach one account only through
-- eduos_commerce_checkout_account(), for their own district.
GRANT SELECT, INSERT, UPDATE ON commerce_provider_accounts, commerce_payment_setup TO eduos_app;
REVOKE DELETE, TRUNCATE ON commerce_provider_accounts, commerce_payment_setup FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_commerce_checkout_account(text) TO eduos_app;
-- Two-phase processor calls: confirm stretches a seat hold while the processor
-- captures; a refund in flight blocks check-in. The sweep lists stale calls.
GRANT UPDATE (hold_expires_at, refund_pending) ON event_ticket_orders TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_commerce_stale_payments(integer) TO eduos_app;


-- 37.7.0 Sports roster and result records.
GRANT SELECT, INSERT, UPDATE ON activity_roster_entries, activity_event_results TO eduos_app;
REVOKE DELETE, TRUNCATE ON activity_roster_entries, activity_event_results FROM eduos_app;

-- 37.8.0 media governance.
GRANT SELECT, INSERT, UPDATE ON activity_media_participants, activity_media_consents TO eduos_app;
GRANT SELECT, INSERT ON activity_media_consent_history TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON activity_media_consent_history FROM eduos_app;
REVOKE DELETE, TRUNCATE ON activity_media_participants, activity_media_consents FROM eduos_app;
GRANT UPDATE (consent_status, moderation_status, approved_by) ON activity_media_assets TO eduos_app;

 
-- 37.9.3 private media object registry. Storage keys are readable only by
-- tenant-scoped server code; no public-facing route selects this table.
GRANT SELECT, INSERT, UPDATE ON private_media_objects TO eduos_app;
REVOKE DELETE, TRUNCATE ON private_media_objects FROM eduos_app;

-- 37.6.0 sports eligibility, athletic directors and permission slips (060).
-- Signatures are append-only; eligibility inputs come only through the
-- SECURITY DEFINER function, which checks coach / athletic director itself.
GRANT SELECT, INSERT, UPDATE ON school_athletic_directors, sports_eligibility_policy TO eduos_app;
GRANT SELECT, INSERT ON activity_permission_slips, activity_permission_slip_signatures TO eduos_app;
GRANT UPDATE (status, closed_at) ON activity_permission_slips TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_athletic_directors, sports_eligibility_policy, activity_permission_slips, activity_permission_slip_signatures FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_sports_eligibility_inputs(uuid) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_is_athletic_director(uuid), eduos_is_activity_staff(uuid, text[]), eduos_activity_school(uuid),
  eduos_can_see_eligibility(uuid), eduos_can_read_roster(uuid, uuid, uuid), eduos_can_manage_roster(uuid, uuid), eduos_family_on_roster(uuid) TO eduos_app;

-- 37.8.0 provider webhook inbox: tenant-scoped event intake and processing ledger.
-- UPDATE is used by src/commerce/webhook-worker.js:49,62 (processCommerceWebhookEvents); claim/recovery SQL functions are SECURITY DEFINER.
GRANT SELECT, INSERT, UPDATE ON commerce_webhook_events TO eduos_app;
REVOKE DELETE, TRUNCATE ON commerce_webhook_events FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_commerce_webhook_event_guard() FROM eduos_app;
-- 37.8.0 opaque endpoint tokens: tenant-scoped provisioning/revocation; the
-- public resolver accepts only a SHA-256 token digest and returns sealed secrets.
GRANT SELECT, INSERT, UPDATE ON commerce_webhook_endpoints TO eduos_app;
REVOKE DELETE, TRUNCATE ON commerce_webhook_endpoints FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_commerce_webhook_account(text) TO eduos_app;

-- 37.8.0: public verified webhook intake can persist only a matched inbox event.
GRANT EXECUTE ON FUNCTION eduos_commerce_receive_webhook(text,text,text,text,text,text,text,integer,text) TO eduos_app;

-- 37.8.0: worker may claim one event at a time through the narrow definer.
GRANT EXECUTE ON FUNCTION eduos_commerce_claim_webhook() TO eduos_app;
-- Late provider captures are held for explicit operator refund reconciliation.
GRANT SELECT, INSERT ON commerce_webhook_refund_cases TO eduos_app;
GRANT UPDATE (last_seen_at, status, resolved_at, resolved_by, resolution_note)
  ON commerce_webhook_refund_cases TO eduos_app;
REVOKE DELETE, TRUNCATE ON commerce_webhook_refund_cases FROM eduos_app;

-- 37.10.1 timeline_entries was retired in 089 (student history uses student_history_entries).
-- TC-01 student history and Time Capsule persistence foundation.
-- Revisions and lifecycle events are append-only; media bytes remain in the
-- private object store and are never exposed through these metadata tables.
GRANT SELECT, INSERT ON student_history_entries TO eduos_app;
-- Revoke previously deployed column grants as well as withholding them below:
-- re-running this template must close permissions granted by an older template.
REVOKE UPDATE (status) ON student_history_entries FROM eduos_app;
-- Approval/publication/deletion status is changed only by an authorized workflow.
GRANT UPDATE (entry_type, classification, title, body, occurred_at, school_year, audience, source_reference)
  ON student_history_entries TO eduos_app;
REVOKE DELETE, TRUNCATE ON student_history_entries FROM eduos_app;
GRANT SELECT ON student_history_entry_revisions TO eduos_app;
GRANT SELECT, INSERT ON student_history_entry_attachments,
  student_time_capsule_items, student_time_capsule_events TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON student_history_entry_revisions FROM eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON student_history_entry_attachments,
  student_time_capsule_items, student_time_capsule_events FROM eduos_app;
GRANT SELECT, INSERT ON student_time_capsules, student_time_capsule_recipients TO eduos_app;
-- Explicitly revoke lifecycle columns granted by earlier versions of this template.
REVOKE UPDATE (status, release_kind, release_at, milestone_key, sealed_at, released_at, cancelled_at)
  ON student_time_capsules FROM eduos_app;
-- Runtime edits are limited to descriptive draft metadata. Sealing, scheduling,
-- release, cancellation and milestone transitions require authorized workflow functions.
GRANT UPDATE (title, message, timezone, updated_at)
  ON student_time_capsules TO eduos_app;
GRANT UPDATE (consent_status, updated_at) ON student_time_capsule_recipients TO eduos_app;
REVOKE DELETE, TRUNCATE ON student_time_capsules, student_time_capsule_recipients FROM eduos_app;


-- TC-02 guardian family-memory contribution workflow.
GRANT SELECT, INSERT ON student_history_contributions TO eduos_app;
REVOKE DELETE, TRUNCATE ON student_history_contributions FROM eduos_app;
GRANT UPDATE (status, reviewed_by, reviewed_at, review_note, history_entry_id, updated_at)
  ON student_history_contributions TO eduos_app;
GRANT SELECT, INSERT ON student_history_contribution_events TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON student_history_contribution_events FROM eduos_app;
-- 088: student history and Time Capsule relationship rules (row-level
-- security helpers; each checks the session's own membership).
GRANT EXECUTE ON FUNCTION eduos_history_relation(uuid,uuid,uuid), eduos_history_user_is(uuid,uuid,uuid,uuid,text),
  eduos_history_entry_visible(uuid,uuid,uuid,text,text,text,uuid), eduos_history_entry_writable(uuid,uuid,uuid,text,text,text,text,uuid),
  eduos_history_entry_manageable(uuid,uuid,uuid,text,uuid), eduos_history_entry_access(uuid,text),
  eduos_capsule_role(uuid,uuid,uuid,uuid,uuid,text), eduos_capsule_access(uuid) TO eduos_app;

-- 090 TC-03: teacher contributions. Steps (submit, school review, family
-- decision) go through these functions; the decision log is read-only here.
GRANT SELECT ON student_history_entry_decisions TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON student_history_entry_decisions FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_history_submit(uuid), eduos_history_review(uuid,text,text,text),
  eduos_history_family_decide(uuid,text,text,text) TO eduos_app;

-- 091 Time Capsule lifecycle. Seal, cancel, milestone release and the release
-- sweep go through these functions; eduos_capsule_try_release and
-- eduos_capsule_event are internal to them.
GRANT EXECUTE ON FUNCTION eduos_capsule_is_draft(uuid), eduos_capsule_seal(uuid), eduos_capsule_cancel(uuid),
  eduos_capsule_release_milestone(uuid), eduos_capsule_release_due(integer), eduos_capsule_contents(uuid),
  eduos_capsule_invitations(), eduos_capsule_recipient_options(uuid), eduos_capsule_milestones_pending() TO eduos_app;

-- 092 SIS-04 class rosters: a sync refreshes synced_at on rows it keeps;
-- manual teacher matches are edited by district leads.
GRANT UPDATE (synced_at) ON teacher_student_rosters TO eduos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON integration_staff_map TO eduos_app;

-- LTI 1.3: replay ledger remains inaccessible; only the tenant-checked
-- SECURITY DEFINER function may atomically claim a launch under tenant context.
GRANT EXECUTE ON FUNCTION eduos_lti_consume_launch(uuid, text, timestamptz) TO eduos_app;
-- CANVAS-API-01 (096): one-time OAuth state and tenant-owned encrypted grants.
GRANT SELECT, INSERT, UPDATE, DELETE ON integration_canvas_oauth_states TO eduos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON integration_canvas_oauth_grants TO eduos_app;
REVOKE TRUNCATE ON integration_canvas_oauth_states, integration_canvas_oauth_grants FROM eduos_app;

-- 097 LTI-02 Deep Linking: links are placed and removed, never edited; each
-- return is recorded once.
GRANT SELECT, INSERT, DELETE ON lti_content_links TO eduos_app;
REVOKE UPDATE, TRUNCATE ON lti_content_links FROM eduos_app;
GRANT SELECT, INSERT ON lti_deep_link_returns TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON lti_deep_link_returns FROM eduos_app;

-- 098 LTI-03 NRPS: teachers share a course's class list with a tool; tools
-- read it only through the checked functions; every read is logged.
GRANT SELECT, INSERT, DELETE ON lti_course_sharing TO eduos_app;
REVOKE UPDATE, TRUNCATE ON lti_course_sharing FROM eduos_app;
GRANT SELECT, INSERT ON lti_service_assertions, lti_service_access_log TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON lti_service_assertions, lti_service_access_log FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_lti_nrps_members(uuid, uuid) TO eduos_app;

-- 099 LTI-04 AGS: the district policy, school approvals (revoked, never
-- deleted), per-activity switches, and tool scores kept apart from the
-- gradebook. Tools write scores only through eduos_lti_record_score.
GRANT SELECT, INSERT, UPDATE ON lti_grade_policy TO eduos_app;
REVOKE DELETE, TRUNCATE ON lti_grade_policy FROM eduos_app;
GRANT SELECT, INSERT ON lti_school_grade_approvals TO eduos_app;
GRANT UPDATE (revoked_by, revoked_at, revoke_reason) ON lti_school_grade_approvals TO eduos_app;
REVOKE DELETE, TRUNCATE ON lti_school_grade_approvals FROM eduos_app;
GRANT UPDATE (grades_enabled_by, grades_enabled_at) ON lti_content_links TO eduos_app;
GRANT SELECT ON lti_scores, lti_score_events TO eduos_app;
GRANT UPDATE (status, reviewed_by, reviewed_at, updated_at) ON lti_scores TO eduos_app;
REVOKE INSERT, DELETE, TRUNCATE ON lti_scores FROM eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON lti_score_events FROM eduos_app;
GRANT UPDATE (grade_source) ON assignment_submissions TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_lti_ags_link(uuid, uuid), eduos_lti_ags_learners(uuid, uuid),
  eduos_lti_record_score(uuid, uuid, uuid, numeric, numeric, text, text, text, timestamptz, jsonb) TO eduos_app;

-- TEACH-02 (db/102): the shared materials library. A share is updated
-- (re-shared or withdrawn), never deleted; copies are a record only.
GRANT SELECT, INSERT ON shared_materials, shared_material_copies TO eduos_app;
GRANT UPDATE (title, subject, grade_level, summary, body, version, status, withdrawn_by, withdrawn_at, withdrawn_reason, updated_at) ON shared_materials TO eduos_app;
REVOKE DELETE, TRUNCATE ON shared_materials, shared_material_copies FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_material_copies(uuid) TO eduos_app;

-- TEACH-03 (db/103): co-written drafts. Saved (updated) by editors; revisions
-- are append-only; editors leave by setting left_at; nothing is deleted.
GRANT SELECT, INSERT ON collab_drafts, collab_draft_editors, collab_draft_revisions TO eduos_app;
GRANT UPDATE (title, subject, grade_level, body, version, updated_by, updated_at) ON collab_drafts TO eduos_app;
GRANT UPDATE (left_at) ON collab_draft_editors TO eduos_app;
REVOKE DELETE, TRUNCATE ON collab_drafts, collab_draft_editors, collab_draft_revisions FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_is_draft_editor(uuid) TO eduos_app;

-- TEACH-04 (db/104): daily class plans; edited in place, never deleted (an
-- emptied plan has no blocks).
GRANT SELECT, INSERT ON class_day_plans TO eduos_app;
GRANT UPDATE (title, blocks, status, version, updated_by, updated_at) ON class_day_plans TO eduos_app;
REVOKE DELETE, TRUNCATE ON class_day_plans FROM eduos_app;

-- COACH-02 (db/106): a coach's own practice plans and playbooks; archived,
-- never deleted.
GRANT SELECT, INSERT ON coaching_plans TO eduos_app;
GRANT UPDATE (title, sport, level, body, team_id, version, archived_at, updated_at) ON coaching_plans TO eduos_app;
REVOKE DELETE, TRUNCATE ON coaching_plans FROM eduos_app;

-- STATE-01 (db/107): the district's state, its own state-index entries, and
-- educators' licenses. Retired, never deleted.
GRANT SELECT, INSERT ON district_state_settings, district_state_entries, educator_licenses TO eduos_app;
GRANT UPDATE (state_code, updated_by, updated_at) ON district_state_settings TO eduos_app;
GRANT UPDATE (retired_at, retired_by) ON district_state_entries TO eduos_app;
GRANT UPDATE (state_code, license_number, license_type, endorsements, issued_on, expires_on, status, verified_by, verified_at, verify_note, updated_at, retired_at) ON educator_licenses TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_state_settings, district_state_entries, educator_licenses FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_works_at_my_school(uuid) TO eduos_app;

-- DIST-LINKS (db/333): the district's and schools' official web pages; retire only, never delete.
GRANT SELECT, INSERT (district_id, school_id, kind, title, url, added_by) ON district_page_links TO eduos_app;
GRANT UPDATE (retired_at, retired_by) ON district_page_links TO eduos_app;
-- DIST-LINKS 03 (db/338): the federal district list. Read only; the superintendent loads a
-- signed release through the function, never by direct insert.
GRANT SELECT ON federal_directory_releases, federal_directory_districts TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_load_federal_directory(jsonb, jsonb) TO eduos_app;

-- DEV-01 (db/108): classroom rooms and the device registry. Archived/retired, never deleted.
GRANT SELECT, INSERT ON classroom_rooms, classroom_devices, classroom_device_events TO eduos_app;
GRANT USAGE ON SEQUENCE classroom_device_events_id_seq TO eduos_app;
GRANT UPDATE (name, building, capacity, archived_at) ON classroom_rooms TO eduos_app;
GRANT UPDATE (kind, name, maker, model, serial, capabilities, status, room_id, decided_by, decided_at, decision_note, updated_at, retired_at) ON classroom_devices TO eduos_app;
REVOKE DELETE, TRUNCATE ON classroom_rooms, classroom_devices, classroom_device_events FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_device_scope(uuid), eduos_device_manager(uuid) TO eduos_app;

-- DEV-02 (db/109): room timetable and pairing a teacher's own device. Codes
-- are reachable only through the two SECURITY DEFINER functions.
GRANT SELECT, INSERT ON classroom_room_teachers TO eduos_app;
GRANT UPDATE (ended_at, ended_by) ON classroom_room_teachers TO eduos_app;
GRANT SELECT ON classroom_pairings TO eduos_app;
GRANT UPDATE (ended_at, ended_by, end_reason) ON classroom_pairings TO eduos_app;
GRANT UPDATE (token_hash, token_issued_at, token_issued_by) ON classroom_devices TO eduos_app;
REVOKE ALL ON classroom_pair_codes FROM eduos_app;
REVOKE DELETE, TRUNCATE ON classroom_room_teachers, classroom_pairings FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_is_school_teacher(uuid, uuid), eduos_school_teachers(uuid), eduos_classroom_agent_code(uuid, text, text, int), eduos_classroom_pair(uuid, text, text) TO eduos_app;

-- DEV-03 (db/110): classroom commands. Written only by the three SECURITY
-- DEFINER functions; read by the sender and the school's leaders.
GRANT SELECT ON classroom_commands TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON classroom_commands FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_classroom_command(uuid, text, jsonb), eduos_classroom_agent_take(uuid, text), eduos_classroom_agent_result(uuid, text, uuid, boolean, text) TO eduos_app;

-- ROOM-01 (db/111): scanning into a room. Check-ins and check-in codes are
-- written only by the SECURITY DEFINER functions.
GRANT UPDATE (kind, door_secret_hash, door_secret_set_at) ON classroom_rooms TO eduos_app;
GRANT SELECT ON room_checkins TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON room_checkins FROM eduos_app;
REVOKE ALL ON classroom_checkin_codes FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_can_read_room_checkins(uuid, uuid), eduos_room_slot_now(uuid), eduos_room_local_date(uuid),
  eduos_classroom_agent_checkin_code(uuid, text, text), eduos_room_checkin(uuid, text, text), eduos_classroom_agent_kiosk_checkin(uuid, text, text), eduos_my_room_checkins() TO eduos_app;

-- ROOM-02 (db/112): remote lessons on the teacher's daily schedule. Remote
-- check-ins are written only by eduos_remote_lesson_join(). Cancelled, never deleted.
GRANT SELECT, INSERT ON class_remote_lessons TO eduos_app;
GRANT UPDATE (starts, ends, join_url, lesson_id, note, updated_at, cancelled_at) ON class_remote_lessons TO eduos_app;
GRANT SELECT ON remote_lesson_checkins TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON remote_lesson_checkins FROM eduos_app;
REVOKE DELETE, TRUNCATE ON class_remote_lessons FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_teaches_course(uuid), eduos_enrolled_pupil_student(uuid), eduos_remote_lesson_join(uuid) TO eduos_app;

-- TEACH-05 (db/113): the portable teacher profile. Withdrawn/archived, never deleted.
GRANT SELECT, INSERT ON teacher_work_claims, portfolio_packages, portfolio_imports, teacher_library_items TO eduos_app;
GRANT UPDATE (status, reviewed_by, reviewed_at, review_note) ON teacher_work_claims TO eduos_app;
GRANT UPDATE (withdrawn_at) ON portfolio_packages TO eduos_app;
GRANT UPDATE (status, reviewed_by, reviewed_at, review_note, items) ON portfolio_imports TO eduos_app;
GRANT UPDATE (archived_at) ON teacher_library_items TO eduos_app;
REVOKE DELETE, TRUNCATE ON teacher_work_claims, portfolio_packages, portfolio_imports, teacher_library_items FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_portfolio_reviewer(uuid, uuid) TO eduos_app;

-- TEACH-06 (db/114): approved storage. Retired / kept, never deleted.
GRANT SELECT, INSERT ON storage_devices, district_storage_settings, portfolio_cloud_copies, portfolio_offloads TO eduos_app;
GRANT UPDATE (status, decided_by, decided_at, decision_note, public_key, key_fingerprint, retired_at) ON storage_devices TO eduos_app;
GRANT UPDATE (cloud_enabled, retention_days, updated_by, updated_at) ON district_storage_settings TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON portfolio_cloud_copies, portfolio_offloads FROM eduos_app;
REVOKE DELETE, TRUNCATE ON storage_devices, district_storage_settings FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_storage_overseer(uuid) TO eduos_app;

-- SPORTS-01 (db/115): MaxPreps / Hudl links, family opt-in and export log. Removed/revoked, never deleted.
GRANT SELECT, INSERT ON activity_external_links, athlete_sharing_consents, sports_exports TO eduos_app;
GRANT UPDATE (removed_at) ON activity_external_links TO eduos_app;
GRANT UPDATE (revoked_by, revoked_at) ON athlete_sharing_consents TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON sports_exports FROM eduos_app;
REVOKE DELETE, TRUNCATE ON activity_external_links, athlete_sharing_consents FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_manages_team(uuid), eduos_is_family_of(uuid) TO eduos_app;

-- SPORTS-02 (db/116): MaxPreps / Hudl connectors. Revoked / hidden, never deleted.
GRANT SELECT, INSERT ON sports_connectors, sports_connector_teams, sports_connector_runs, sports_inbound_results, sports_film_links TO eduos_app;
GRANT UPDATE (base_url, secret_enc, key_hint, send_roster, send_schedule, pull_results, pull_film, status, decided_by, decided_at, decision_note, last_run_at) ON sports_connectors TO eduos_app;
GRANT UPDATE (external_team_id, set_by, set_at) ON sports_connector_teams TO eduos_app;
GRANT UPDATE (status, reviewed_by, reviewed_at) ON sports_inbound_results TO eduos_app;
GRANT UPDATE (hidden_by, hidden_at) ON sports_film_links TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON sports_connector_runs FROM eduos_app;
REVOKE DELETE, TRUNCATE ON sports_connectors, sports_connector_teams, sports_inbound_results, sports_film_links FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_sports_lead(uuid) TO eduos_app;

-- RANK-01 (db/117): a school's U.S. News indicator figures. Superseded, never deleted.
GRANT SELECT, INSERT ON school_ranking_entries TO eduos_app;
GRANT UPDATE (verified_by, verified_at, superseded_at) ON school_ranking_entries TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_ranking_entries FROM eduos_app;

-- TC-05 (db/118): history privacy controls. Lifted / reversed / revoked / closed, never deleted.
GRANT SELECT, INSERT ON student_custody_restrictions, student_rights_transitions, history_sharing_grants, history_emergency_access, history_access_log TO eduos_app;
GRANT USAGE ON SEQUENCE history_access_log_id_seq TO eduos_app;
GRANT UPDATE (lifted_by, lifted_at, lift_note) ON student_custody_restrictions TO eduos_app;
GRANT UPDATE (reversed_by, reversed_at, reverse_note) ON student_rights_transitions TO eduos_app;
GRANT UPDATE (revoked_at, revoked_by) ON history_sharing_grants TO eduos_app;
GRANT UPDATE (closed_at, reviewed_by, reviewed_at, review_note) ON history_emergency_access TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON history_access_log FROM eduos_app;
REVOKE DELETE, TRUNCATE ON student_custody_restrictions, student_rights_transitions, history_sharing_grants, history_emergency_access FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_custody_blocked(uuid, uuid), eduos_student_holds_rights(uuid), eduos_history_granted(uuid, uuid, text),
  eduos_history_emergency(uuid, uuid, uuid), eduos_history_own_after_transition(uuid, uuid, uuid), eduos_records_office(uuid),
  eduos_is_student_self(uuid), eduos_is_linked_guardian(uuid) TO eduos_app;

-- SAFE-01 (db/119): room status during an emergency. Append-only.
GRANT SELECT, INSERT ON safety_room_reports TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON safety_room_reports FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_safety_room_reporter(uuid), eduos_safety_room_viewer(uuid), eduos_safety_school_rooms(uuid),
  eduos_safety_my_room_now(), eduos_safety_room_alert_recipients(uuid) TO eduos_app;

-- SAFE-01b (db/120): vice principals start and lead safety alerts.
GRANT EXECUTE ON FUNCTION eduos_sro_status_event(uuid,uuid,text,text) TO eduos_app;
-- db/412: an assigned officer reads and answers their own assignment.
GRANT EXECUTE ON FUNCTION eduos_sro_own_assignment(uuid,uuid,text,text,boolean) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_safety_incident_staff(uuid), eduos_safety_incident_lead(uuid) TO eduos_app;

-- db/121: vice principals act with the principal's authority, except assigning roles.
GRANT EXECUTE ON FUNCTION eduos_ctx_membership_role(), eduos_ctx_is_vice_principal(), eduos_refuse_vice_principal_assignment(), eduos_audit_membership_role() TO eduos_app;

-- SAFE-02 (db/122): classroom displays follow a safety alert. The device's
-- safety columns are written only by eduos_classroom_agent_safety.
GRANT EXECUTE ON FUNCTION eduos_classroom_agent_safety(uuid, text), eduos_safety_live_at(uuid), eduos_safety_displays(uuid) TO eduos_app;

-- SAFE-03 (db/123): hazards and shelter areas. Areas are ended, never deleted.
GRANT SELECT, INSERT ON school_shelter_areas TO eduos_app;
GRANT UPDATE (ended_by, ended_at) ON school_shelter_areas TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_shelter_areas FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_shelter_area_manager(uuid), eduos_shelter_area_for(uuid, uuid, uuid, text) TO eduos_app;

-- SAFE-04 (db/124): National Weather Service prompts. Alerts are written by
-- the sweep's functions; leaders decide them. Settings and points are edited.
GRANT SELECT, INSERT ON district_weather_settings, school_weather_points TO eduos_app;
GRANT UPDATE (enabled, set_by, set_at) ON district_weather_settings TO eduos_app;
GRANT UPDATE (lat, lon, set_by, set_at), DELETE ON school_weather_points TO eduos_app;
GRANT SELECT ON school_weather_alerts TO eduos_app;
GRANT UPDATE (decision, decided_by, decided_at, decision_note, incident_id) ON school_weather_alerts TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_weather_settings, school_weather_alerts FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_weather_lead(uuid), eduos_weather_targets(), eduos_weather_record(uuid, uuid, jsonb), eduos_weather_recipients(uuid, uuid) TO eduos_app;

-- db/151: a school can pass active NWS advisories on to teachers.
GRANT SELECT, INSERT ON school_weather_share_settings TO eduos_app;
GRANT UPDATE (pass_on, set_by, set_at) ON school_weather_share_settings TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_weather_share_settings FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_weather_share_manager(uuid), eduos_teacher_weather_advisories(uuid) TO eduos_app;

-- TC-05 export (db/125): download limits.
GRANT EXECUTE ON FUNCTION eduos_history_export_allowed(uuid) TO eduos_app;

-- MEDIA-01 (db/126): history photos. Policies are edited by the
-- superintendent; photos go through the definer functions only.
GRANT SELECT, INSERT ON district_history_media_policies TO eduos_app;
GRANT UPDATE (images_enabled, max_image_bytes, max_per_entry, max_bytes_per_student, documents_enabled, max_document_bytes, max_documents_per_contribution, set_by, set_at) ON district_history_media_policies TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_history_media_policies FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_history_media_begin(uuid, uuid, text, text, bigint, text, text, text), eduos_history_media_get(uuid, text),
  eduos_history_media_set(uuid, text, bigint, text, text, int, int), eduos_history_entry_photos(uuid[]) TO eduos_app;

-- MEDIA-02 (db/127): family photos; reached only through these functions.
-- TC-02 guardian text documents (db/151); metadata and objects remain private.
GRANT EXECUTE ON FUNCTION eduos_history_entry_documents(uuid[]), eduos_history_contribution_documents(uuid[]),
  eduos_history_contribution_document_begin(uuid, uuid, text, bigint, text, text),
  eduos_history_contribution_document_set(uuid, text, bigint, text, text),
  eduos_history_contribution_document_get(uuid),
  eduos_history_contribution_documents_release(uuid) TO eduos_app;

GRANT EXECUTE ON FUNCTION eduos_history_student_media_bytes(uuid, uuid), eduos_history_contribution_mine(uuid), eduos_history_contribution_reviewer(uuid),
  eduos_history_contribution_photo_begin(uuid, uuid, text, text, bigint, text, text, text),
  eduos_history_contribution_photo_set(uuid, text, bigint, text, text, int, int), eduos_history_contribution_photo_get(uuid),
  eduos_history_contribution_photos(uuid[]), eduos_history_contribution_photos_publish(uuid), eduos_history_contribution_photos_release(uuid) TO eduos_app;

-- MEDIA-03 (db/128): Time Capsule photos; reached only through these functions.
GRANT EXECUTE ON FUNCTION eduos_capsule_photo_begin(uuid, uuid, text, text, bigint, text, text, text),
  eduos_capsule_photo_set(uuid, text, bigint, text, text, int, int), eduos_capsule_photos(uuid), eduos_capsule_photo_get(uuid),
  eduos_capsule_photos_release(uuid) TO eduos_app;

-- TC-06a (db/129): history transfers. The records office reads them; every
-- change goes through these functions.
GRANT SELECT ON history_transfers TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_records_office_for(uuid), eduos_history_transfer_start(uuid, text, text, text, boolean), eduos_history_transfer_family_decider(uuid),
  eduos_history_transfer_family_pending(), eduos_history_transfer_family_decide(uuid, boolean), eduos_history_transfer_cancel(uuid, text),
  eduos_history_transfer_contents(uuid), eduos_history_transfer_downloaded(uuid, text) TO eduos_app;

-- TC-06b (db/130): receiving history transfers. The records office reads
-- them; every change goes through these functions.
GRANT SELECT ON history_imports, history_import_items TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_history_import_office(uuid), eduos_history_import_receive(text, text, jsonb, jsonb, jsonb), eduos_history_import_candidates(uuid),
  eduos_history_import_confirm(uuid, text, uuid), eduos_history_import_decide(uuid, integer, boolean, text), eduos_history_import_close(uuid, text),
  eduos_history_entry_origins(uuid[]) TO eduos_app;
-- TC-08 (db/132): preservation. Policies are edited by the superintendent;
-- holds, events and media checks change only through these functions.
GRANT SELECT, INSERT ON district_history_preservation_policies TO eduos_app;
GRANT UPDATE (verify_every_days, archive_after_days, capacity_alert_percent, records_schedule_ref, set_by, set_at) ON district_history_preservation_policies TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_history_preservation_policies FROM eduos_app;
GRANT SELECT ON history_legal_holds, history_preservation_events TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON history_legal_holds, history_preservation_events FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_history_on_hold(uuid, uuid), eduos_history_hold_place(uuid, text, text), eduos_history_hold_release(uuid, text),
  eduos_history_media_checksum(uuid, text), eduos_history_preservation_due(integer), eduos_history_preservation_record(uuid, text, text, text),
  eduos_history_capacity_report(), eduos_history_last_check() TO eduos_app;

-- TC-11 (db/134): the family storage dashboard's totals.
GRANT EXECUTE ON FUNCTION eduos_history_family_storage(uuid) TO eduos_app;

-- TC-09 (db/135): donations (sandbox only). Gifts are started by the donor;
-- outcomes and acknowledgements only through the function.
GRANT SELECT, INSERT ON district_donation_settings TO eduos_app;
GRANT UPDATE (enabled, min_cents, max_cents, suggested_cents, acknowledgement_text, tax_wording_enabled, tax_wording, recurring_enabled, updated_by, updated_at) ON district_donation_settings TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_donation_settings FROM eduos_app;
GRANT SELECT, INSERT ON history_donations TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON history_donations FROM eduos_app;
GRANT SELECT ON history_donation_acknowledgements TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON history_donation_acknowledgements, history_donation_counters FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_history_donation_record(uuid, text, text) TO eduos_app;

-- TC-10 (db/136): donation accounting. The ledger, refunds, reconciliations and
-- reviewer appointments are read through RLS and written only by functions.
GRANT SELECT ON history_donation_finance_reviewers, history_donation_ledger, history_donation_refunds, history_donation_reconciliations TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON history_donation_finance_reviewers, history_donation_ledger, history_donation_refunds, history_donation_reconciliations FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_history_donation_finance(), eduos_history_donation_reviewer_set(uuid, boolean), eduos_history_donation_refund(uuid, text, text),
  eduos_history_donation_reconciliation(date, date), eduos_history_donation_reconcile(date, date, text) TO eduos_app;

-- TC-12 (db/137): the preservation fund. Settings and governance records are
-- written by the superintendent through RLS; disbursements, votes and the fund
-- ledger only through functions. The gift gate is a trigger (no grant needed).
GRANT SELECT, INSERT ON preservation_fund_settings TO eduos_app;
GRANT UPDATE (enabled, collection_paused, disbursement_paused, pause_reason, fund_name, purpose, eligible_categories, allocation_rules, governance_text,
  refund_policy, public_report, grade_card_footnote, report_min_donors, updated_by, updated_at) ON preservation_fund_settings TO eduos_app;
REVOKE DELETE, TRUNCATE ON preservation_fund_settings FROM eduos_app;
GRANT SELECT, INSERT ON preservation_fund_governance_records TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON preservation_fund_governance_records FROM eduos_app;
GRANT SELECT ON preservation_fund_disbursements, preservation_fund_votes, preservation_fund_ledger TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON preservation_fund_disbursements, preservation_fund_votes, preservation_fund_ledger FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_preservation_fund_collection_open(uuid), eduos_preservation_fund_available(uuid, uuid),
  eduos_preservation_fund_request(uuid, uuid, text, text, text, text, integer), eduos_preservation_fund_vote(uuid, text, boolean, text),
  eduos_preservation_fund_pay(uuid, text), eduos_preservation_fund_close(uuid, text), eduos_preservation_fund_summary(),
  eduos_preservation_fund_seat(uuid), eduos_preservation_fund_grade_card_footnote() TO eduos_app;

-- Clubs & sports operations (152): activity attendance is re-markable by the
-- activity's staff; physical clearances are append-only (dates only).
GRANT SELECT, INSERT ON activity_event_attendance, student_physical_clearances TO eduos_app;
GRANT UPDATE (status, marked_by, marked_at) ON activity_event_attendance TO eduos_app;
REVOKE DELETE, TRUNCATE ON activity_event_attendance, student_physical_clearances FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_can_record_physical(uuid), eduos_can_read_physical(uuid, uuid), eduos_guardian_of_member(uuid) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_school_physical_counts(uuid), eduos_physical_teams(), eduos_physical_status(uuid), eduos_team_physicals(uuid), eduos_physical_length(), eduos_record_physical(uuid,date,date) TO eduos_app;

-- Classrooms operations (155): bell schedules (school lead writes, school reads)
-- and course seating charts (managed by course teacher / school lead).
GRANT SELECT, INSERT, UPDATE ON school_bell_schedules, course_seating_charts TO eduos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON school_bell_periods, course_seat_assignments TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_bell_schedules, course_seating_charts FROM eduos_app;
REVOKE TRUNCATE ON school_bell_periods, course_seat_assignments FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_can_manage_bell_schedule(uuid), eduos_can_read_seating_chart(uuid), eduos_can_read_seat(uuid, uuid) TO eduos_app;

-- Event ticketing & paid livestreams (156): school stream seasons are created
-- and updated by school/district leads under school-scoped RLS.
GRANT SELECT, INSERT ON school_stream_seasons TO eduos_app;
GRANT UPDATE (title, school_year, starts_at, ends_at, status) ON school_stream_seasons TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_stream_seasons FROM eduos_app;

GRANT SELECT, INSERT ON district_stream_settings TO eduos_app;
GRANT UPDATE (provider, secrets_enc, updated_by, updated_at) ON district_stream_settings TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_stream_settings FROM eduos_app;

-- TC-13 (db/139): recurring gifts. A donor starts a schedule (pending) through
-- RLS; everything after that goes through functions. The schedule job runs as
-- the runtime role and reaches due schedules in every district only through
-- schedules_due/schedule_charge, which accept sandbox charges only.
GRANT SELECT, INSERT ON history_donation_schedules TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON history_donation_schedules FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_history_donation_schedule_cancel(uuid, text), eduos_history_donation_schedules_due(date, integer),
  eduos_history_donation_schedule_charge(uuid, uuid, integer, date, text, integer, text, text) TO eduos_app;

-- FED-05 (db/157): policy bundles received from Master Control (kept as
-- received; append-only).
GRANT SELECT, INSERT ON district_policy_bundles TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON district_policy_bundles FROM eduos_app;

-- 158 (FED-09): aggregate federation status for /metrics (counts only).
GRANT EXECUTE ON FUNCTION eduos_federation_status(text, text[]) TO eduos_app;

-- 159 (SPORT-05): athletic association agreements, consents, attestations.
GRANT SELECT, INSERT ON athletic_association_agreements, athlete_association_consents, eligibility_attestations TO eduos_app;
GRANT UPDATE (status, revoked_by, revoked_at, revoke_reason, token_hash) ON athletic_association_agreements TO eduos_app;
GRANT UPDATE (revoked_by, revoked_at) ON athlete_association_consents TO eduos_app;
GRANT UPDATE (withdrawn_by, withdrawn_at, withdraw_reason) ON eligibility_attestations TO eduos_app;
REVOKE DELETE, TRUNCATE ON athletic_association_agreements, athlete_association_consents, eligibility_attestations FROM eduos_app;
GRANT SELECT ON association_reads TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON association_reads FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_association_access(uuid, text, uuid) TO eduos_app;

-- 160 (HSP-01): homeschool family workspace. tenants is owner-only.
REVOKE ALL ON tenants FROM eduos_app;
GRANT SELECT ON homeschool_families TO eduos_app;
GRANT UPDATE (display_name, time_zone, jurisdiction_ref) ON homeschool_families TO eduos_app;
GRANT SELECT ON family_memberships TO eduos_app;
GRANT UPDATE (role, status, revoked_by, revoked_at, revoke_reason) ON family_memberships TO eduos_app;
GRANT SELECT, INSERT ON family_invitations TO eduos_app;
GRANT UPDATE (revoked_at) ON family_invitations TO eduos_app;
GRANT SELECT, INSERT ON family_learners TO eduos_app;
GRANT UPDATE (display_name, grade_band, birth_year, status, archived_at) ON family_learners TO eduos_app;
GRANT SELECT, INSERT ON family_learner_relationships TO eduos_app;
GRANT UPDATE (verification, revoked_by, revoked_at, revoke_reason) ON family_learner_relationships TO eduos_app;
GRANT SELECT, INSERT ON family_calendar_events TO eduos_app;
GRANT UPDATE (title, kind, starts_at, ends_at, all_day, notes, cancelled_by, cancelled_at) ON family_calendar_events TO eduos_app;
GRANT SELECT, INSERT ON family_audit_events TO eduos_app;
REVOKE DELETE, TRUNCATE ON homeschool_families, family_memberships, family_invitations, family_learners, family_learner_relationships, family_calendar_events, family_audit_events FROM eduos_app;
REVOKE UPDATE ON family_audit_events FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_family_contexts(uuid), eduos_family_session(text,integer), eduos_create_family(uuid,text,text,text),
  eduos_accept_family_invitation(uuid,text,text), eduos_family_role(), eduos_family_authority(uuid), eduos_ctx_family() TO eduos_app;

-- 161 (HSP-02): homeschool learning records. Corrections are voids, not deletes.
GRANT SELECT, INSERT ON family_courses, family_goals, family_attendance, family_work, family_exports TO eduos_app;
GRANT UPDATE (title, subject, description, status, final_grade, credits, completed_on) ON family_courses TO eduos_app;
GRANT UPDATE (text, target_on, status, met_on) ON family_goals TO eduos_app;
GRANT UPDATE (voided_by, voided_at, void_reason) ON family_attendance, family_work TO eduos_app;
REVOKE DELETE, TRUNCATE ON family_courses, family_goals, family_attendance, family_work, family_exports FROM eduos_app;
REVOKE UPDATE ON family_exports FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_family_can_teach(uuid) TO eduos_app;

-- 271 (HSP-04): parent-managed outside sites and syllabus items. Archived, never deleted.
GRANT SELECT, INSERT ON family_resources, family_syllabus_items TO eduos_app;
GRANT UPDATE (title, url, provider, notes, archived_by, archived_at) ON family_resources TO eduos_app;
GRANT UPDATE (title, kind, due_on, points, notes, resource_id, work_id, archived_by, archived_at) ON family_syllabus_items TO eduos_app;
REVOKE DELETE, TRUNCATE ON family_resources, family_syllabus_items FROM eduos_app;

-- 162 (HSP-03): private schools. Registration, invitation acceptance and verification go through definer functions or the owner.
GRANT SELECT ON private_schools TO eduos_app;
GRANT UPDATE (display_name, time_zone, jurisdiction_ref, website_domain, branding, closure_requested_by, closure_requested_at) ON private_schools TO eduos_app;
GRANT SELECT, INSERT ON private_school_campuses TO eduos_app;
GRANT UPDATE (name, city, status) ON private_school_campuses TO eduos_app;
GRANT SELECT ON private_school_memberships TO eduos_app;
GRANT UPDATE (role, campus_id, status, revoked_by, revoked_at, revoke_reason, hr_representative) ON private_school_memberships TO eduos_app;
GRANT SELECT, INSERT ON private_school_invitations TO eduos_app;
GRANT UPDATE (revoked_at) ON private_school_invitations TO eduos_app;
GRANT SELECT, INSERT ON private_school_learners TO eduos_app;
GRANT UPDATE (display_name, grade_level, local_number, campus_id, enrollment_status, withdrawn_on, withdraw_reason) ON private_school_learners TO eduos_app;
GRANT SELECT, INSERT ON private_school_guardian_links TO eduos_app;
GRANT UPDATE (revoked_by, revoked_at) ON private_school_guardian_links TO eduos_app;
GRANT SELECT, INSERT ON private_school_calendar_events TO eduos_app;
GRANT UPDATE (title, kind, audience, starts_at, ends_at, cancelled_by, cancelled_at) ON private_school_calendar_events TO eduos_app;
GRANT SELECT, INSERT ON private_school_audit_events TO eduos_app;
REVOKE DELETE, TRUNCATE ON private_schools, private_school_campuses, private_school_memberships, private_school_invitations, private_school_learners,
  private_school_guardian_links, private_school_calendar_events, private_school_audit_events FROM eduos_app;
REVOKE UPDATE ON private_school_audit_events FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_private_school_contexts(uuid), eduos_private_school_session(text,integer), eduos_register_private_school(uuid,text,text,text,text,text,text),
  eduos_accept_private_school_invitation(uuid,text,text), eduos_ps_roles(), eduos_ps_campuses(), eduos_ps_active(), eduos_ps_sees_learner(uuid), eduos_ps_has(text[]),
  eduos_ctx_private_school(), eduos_ctx_ps_membership() TO eduos_app;

-- 163 (HSP-04): private school admissions and academics. History is append-only; corrections are voids.
GRANT SELECT, INSERT ON ps_applications, ps_application_events, ps_classes, ps_class_meetings, ps_class_rosters, ps_attendance, ps_report_cards, ps_report_card_lines TO eduos_app;
GRANT UPDATE (campus_id, applicant_name, grade_level, guardian_name, guardian_email, status, waitlist_position, documents, notes, decided_by, decided_at, learner_id, updated_at) ON ps_applications TO eduos_app;
GRANT UPDATE (name, subject, grade_level, term, teacher_membership_id, status) ON ps_classes TO eduos_app;
GRANT UPDATE (removed_by, removed_on) ON ps_class_rosters TO eduos_app;
GRANT UPDATE (voided_by, voided_at, void_reason) ON ps_attendance TO eduos_app;
GRANT UPDATE (status, comment, published_by, published_at) ON ps_report_cards TO eduos_app;
GRANT UPDATE (grade, comment, written_by, written_at) ON ps_report_card_lines TO eduos_app;
GRANT DELETE ON ps_class_meetings TO eduos_app;
REVOKE DELETE, TRUNCATE ON ps_applications, ps_application_events, ps_classes, ps_class_rosters, ps_attendance, ps_report_cards, ps_report_card_lines FROM eduos_app;
REVOKE UPDATE ON ps_application_events FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ps_teaches(uuid), eduos_ps_runs_campus(uuid), eduos_ps_class_campus(uuid), eduos_ps_learner_campus(uuid), eduos_ps_sees_class(uuid) TO eduos_app;

-- 164 (HSP-05): private school billing. Payments are append-only; numbers come from eduos_ps_next_number().
GRANT SELECT, INSERT ON ps_billing_accounts, ps_billing_account_learners, ps_reconciliations TO eduos_app;
GRANT SELECT (id, provider, label, account_reference, status, proposed_at, verified_at) ON ps_payment_providers TO eduos_app;
GRANT SELECT ON ps_invoices, ps_payments TO eduos_app;
GRANT INSERT (school_id, provider, label, account_reference, proposed_by) ON ps_payment_providers TO eduos_app;
GRANT INSERT (school_id, account_id, title, due_on, created_by) ON ps_invoices TO eduos_app;
GRANT INSERT (school_id, invoice_id, amount_cents, method, provider_id, reference, received_on, recorded_by) ON ps_payments TO eduos_app;
GRANT INSERT (school_id, invoice_id, kind, description, learner_id, amount_cents, created_by) ON ps_invoice_lines TO eduos_app;
GRANT SELECT (id, school_id, invoice_id, kind, description, learner_id, amount_cents, created_by, approved_by, approved_at, verified_at) ON ps_invoice_lines TO eduos_app;
GRANT INSERT ON ps_refunds TO eduos_app;
GRANT SELECT (id, school_id, payment_id, amount_cents, reason, status, requested_by, requested_at, decided_by, decided_at, reconciled_at) ON ps_refunds TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ps_lock_refund_membership(), eduos_ps_refund_payout(uuid) TO eduos_app;
GRANT UPDATE (name, status) ON ps_billing_accounts TO eduos_app;
GRANT DELETE ON ps_billing_account_learners TO eduos_app;
GRANT UPDATE (status, decided_by, decided_at, reconciled_by, reconciled_at, payout_reference) ON ps_refunds TO eduos_app;
GRANT UPDATE (signed_off_by, signed_off_at) ON ps_reconciliations TO eduos_app;
REVOKE ALL ON ps_invoice_counters, ps_receipt_counters FROM eduos_app;
REVOKE DELETE, TRUNCATE ON ps_payment_providers, ps_billing_accounts, ps_invoices, ps_invoice_lines, ps_payments, ps_refunds, ps_reconciliations FROM eduos_app;
REVOKE UPDATE ON ps_payments FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ps_finance(), eduos_ps_pays(uuid), eduos_ps_invoice_account(uuid), eduos_ps_payment_invoice(uuid), eduos_ps_billing_learners() TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ps_invoice_transition(uuid,text,text), eduos_ps_line_transition(uuid,text,text), eduos_ps_remove_invoice_line(uuid,uuid), eduos_ps_provider_transition(uuid,text,text) TO eduos_app;

-- 165 (HSP-06): learner transfers. Read-only for the runtime role; every change goes through the eduos_transfer_* functions.
GRANT SELECT (id, source_kind, source_tenant, source_learner, source_label, purpose, note, sections, snapshot, sha256, status, prepared_by, prepared_at, released_by, released_at, expires_at,
  receiver_kind, receiver_tenant, receiver_label, receiver_learner, decided_by, decided_at, decline_reason, revoked_by, revoked_at, revoke_reason) ON learner_transfers TO eduos_app;
GRANT SELECT ON transferred_records TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON learner_transfers, transferred_records FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ps_guards(uuid), eduos_transfer_side(text,uuid,uuid,text,uuid), eduos_transfer_prepare(uuid,text,text[],text,text), eduos_transfer_release(uuid,text),
  eduos_transfer_revoke(uuid,text), eduos_transfer_preview(text), eduos_transfer_accept(text,uuid), eduos_transfer_decline(text,text), eduos_transferred_record_void(uuid,text) TO eduos_app;

-- 166 (HSP-07): homeschool co-ops. Co-ops are created and joined only through eduos_coop_create() and eduos_coop_join().
GRANT SELECT ON coops, coop_members, coop_invitations, coop_sessions, coop_signups, coop_session_attendance, coop_posts, coop_post_flags, coop_audit_events TO eduos_app;
GRANT UPDATE (name, description, status, closed_at) ON coops TO eduos_app;
GRANT UPDATE (role, status, ended_by, ended_at, end_reason) ON coop_members TO eduos_app;
GRANT INSERT ON coop_invitations TO eduos_app;
GRANT UPDATE (revoked_at) ON coop_invitations TO eduos_app;
GRANT INSERT ON coop_sessions TO eduos_app;
GRANT UPDATE (title, description, location, starts_at, ends_at, leader_family_id, capacity, status, cancel_reason) ON coop_sessions TO eduos_app;
GRANT INSERT ON coop_signups TO eduos_app;
GRANT UPDATE (status, withdrawn_at) ON coop_signups TO eduos_app;
GRANT INSERT ON coop_session_attendance TO eduos_app;
GRANT UPDATE (present, marked_by, marked_at) ON coop_session_attendance TO eduos_app;
GRANT INSERT ON coop_posts TO eduos_app;
GRANT UPDATE (status, decided_by, decided_at, decision_reason) ON coop_posts TO eduos_app;
GRANT INSERT ON coop_post_flags TO eduos_app;
REVOKE INSERT ON coops, coop_members, coop_audit_events FROM eduos_app;
REVOKE DELETE, TRUNCATE ON coops, coop_members, coop_invitations, coop_sessions, coop_signups, coop_session_attendance, coop_posts, coop_post_flags, coop_audit_events FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_coop_role(uuid), eduos_coop_manages(uuid), eduos_coop_leads(uuid), eduos_coop_signup(uuid), eduos_coop_create(text,text), eduos_coop_join(text),
  eduos_coop_leave(uuid), eduos_coop_session_counts(uuid), eduos_coop_audit(uuid,text,text,text,text) TO eduos_app;

-- 167 (HSP-07 part 2): homeschool reading lists; private school message threads (messages never edited or deleted, only hidden).
GRANT SELECT, INSERT ON family_reading TO eduos_app;
GRANT UPDATE (title, author, status, started_on, finished_on, minutes, notes, course_id) ON family_reading TO eduos_app;
REVOKE DELETE, TRUNCATE ON family_reading FROM eduos_app;
GRANT SELECT, INSERT ON ps_message_threads, ps_message_participants, ps_messages TO eduos_app;
GRANT UPDATE (status, closed_by, closed_at) ON ps_message_threads TO eduos_app;
GRANT UPDATE (last_read_at) ON ps_message_participants TO eduos_app;
GRANT UPDATE (hidden_by, hidden_at, hide_reason) ON ps_messages TO eduos_app;
REVOKE DELETE, TRUNCATE ON ps_message_threads, ps_message_participants, ps_messages FROM eduos_app;
-- HSP-10: employee records. Append-only except a manager's decision on a submitted credential.
GRANT SELECT, INSERT ON ps_employee_credentials, ps_employee_contracts, ps_employee_steps TO eduos_app;
GRANT UPDATE (status, decided_by, decided_at) ON ps_employee_credentials TO eduos_app;
REVOKE DELETE, TRUNCATE ON ps_employee_credentials, ps_employee_contracts, ps_employee_steps FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ps_employee_manager(), eduos_ps_employees() TO eduos_app;
-- 397 (HSP-10 reminders): a person reads and marks read their own notices; only the job's definers write them or the stamps.
GRANT SELECT ON ps_notices TO eduos_app;
GRANT UPDATE (read_at) ON ps_notices TO eduos_app;
REVOKE INSERT, DELETE, TRUNCATE ON ps_notices FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ps_credential_reminders_due(timestamptz, integer), eduos_ps_credential_reminder_stage(uuid, text), eduos_ps_notices_expire() TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ps_contacts(uuid), eduos_ps_in_thread(uuid), eduos_ps_thread_open(uuid), eduos_ps_thread_opener(uuid), eduos_ps_thread_people(uuid) TO eduos_app;

-- 168 (HSP-06 part 2): compliance profiles. Templates are published only by the platform (src/compliance-template.js).
GRANT SELECT ON compliance_templates TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON compliance_templates FROM eduos_app;
GRANT SELECT, INSERT ON compliance_profiles, compliance_checklist TO eduos_app;
GRANT UPDATE (retention_years, status, ended_by, ended_at) ON compliance_profiles TO eduos_app;
GRANT UPDATE (status, done_on, evidence_ref, note, recorded_by, recorded_at) ON compliance_checklist TO eduos_app;
REVOKE DELETE, TRUNCATE ON compliance_profiles, compliance_checklist FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_compliance_reads(uuid,uuid), eduos_compliance_writes(uuid,uuid,boolean) TO eduos_app;

-- 169 (HSP-06 part 3): districts in the learner transfer workflow; the superintendent turns it on.
GRANT SELECT, INSERT ON district_transfer_settings TO eduos_app;
GRANT UPDATE (enabled, changed_by, changed_at) ON district_transfer_settings TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_transfer_settings FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_district_records_office(uuid), eduos_district_guardian(uuid,uuid,uuid), eduos_district_transfers_on(uuid), eduos_transfer_accept(text,uuid) TO eduos_app;

-- 170 (TC-06c): online delivery of a history transfer to another district on this deployment.
GRANT SELECT, INSERT ON history_delivery_settings TO eduos_app;
GRANT UPDATE (accepting, changed_by, changed_at) ON history_delivery_settings TO eduos_app;
REVOKE DELETE, TRUNCATE ON history_delivery_settings FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_history_delivery_directory(), eduos_history_transfer_deliver(uuid,uuid,text,text,jsonb,jsonb,jsonb) TO eduos_app;
-- history_transfer_items (db/129) is read and written only inside the SECURITY DEFINER history transfer functions; the runtime role intentionally has no direct table grant.

-- 171 (LRH-01): the district learning-resource catalog (metadata only).
GRANT SELECT, INSERT ON learning_resources, learning_resource_collections, learning_resource_collection_items, learning_resource_school_selections TO eduos_app;
GRANT UPDATE (title, description, resource_type, source_name, source_url, license_name, license_url, license_status, license_reviewed_by, license_reviewed_at, license_note,
  language, grade_min, grade_max, subjects, standards, audience, version, sha256, size_bytes, status, published_by, published_at, retired_by, retired_at, retire_reason) ON learning_resources TO eduos_app;
GRANT UPDATE (name, description, review_by, status, published_by, published_at, retired_at) ON learning_resource_collections TO eduos_app;
GRANT DELETE ON learning_resource_collection_items TO eduos_app;
GRANT UPDATE (removed_by, removed_at) ON learning_resource_school_selections TO eduos_app;
REVOKE DELETE, TRUNCATE ON learning_resources, learning_resource_collections, learning_resource_school_selections FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_grade_rank(text), eduos_lr_manager(), eduos_lr_school_lead(), eduos_lr_pupil_grade(), eduos_lr_visible(uuid) TO eduos_app;

-- 172 (student app Phase B): the day planner.
GRANT SELECT, INSERT ON course_meetings, course_meeting_changes, school_calendar_days TO eduos_app;
GRANT UPDATE (ended_by, ended_at, updated_at) ON course_meetings TO eduos_app;
GRANT UPDATE (withdrawn_by, withdrawn_at) ON course_meeting_changes TO eduos_app;
GRANT UPDATE (removed_by, removed_at) ON school_calendar_days TO eduos_app;
REVOKE DELETE, TRUNCATE ON course_meetings, course_meeting_changes, school_calendar_days FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_learner_schedule(uuid, date, integer) TO eduos_app;

-- 173: row security on assignment_submissions.
GRANT EXECUTE ON FUNCTION eduos_can_see_submission(uuid, uuid) TO eduos_app;

-- 207: immutable prior grades are readable like submissions, never written by the runtime role.
GRANT SELECT ON assignment_submission_versions TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON assignment_submission_versions FROM eduos_app;

-- 208: assignment owners manage co-teachers; co-teachers can grade the assignment.
GRANT SELECT, INSERT, DELETE ON assignment_co_teachers TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_owns_assignment(uuid) TO eduos_app;

-- 176 (SEC-01): per-student row security on intervention cases and case notes.
GRANT EXECUTE ON FUNCTION eduos_can_see_case(uuid, uuid, uuid, uuid, boolean), eduos_can_see_case_note(uuid, boolean) TO eduos_app;

-- 177 (SEC-01 part 2): family messages and guardian invitations.
GRANT EXECUTE ON FUNCTION eduos_leads_student_school(uuid) TO eduos_app;

-- 178 (SEC-01 part 3): attendance.
GRANT EXECUTE ON FUNCTION eduos_can_see_attendance(uuid), eduos_can_write_attendance(uuid) TO eduos_app;

-- 179 (SEC-01 part 4): students read policy; redaction lookups through definers.
GRANT EXECUTE ON FUNCTION eduos_student_identifiers_match(text[]), eduos_student_identifiers_nospace(text) TO eduos_app;
REVOKE SELECT ON student_redact_tokens FROM eduos_app;

-- 181 (SEC-01 part 6): consent and media totals through definers.
GRANT EXECUTE ON FUNCTION eduos_media_consent_totals(uuid), eduos_media_unconsented_count(uuid, uuid, uuid) TO eduos_app;

-- 184 (SEC-06): the redaction counts are set when the usage row is settled;
-- the counts-only check runs as the writer.
GRANT UPDATE (redactions) ON ai_usage TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_redaction_counts_ok(jsonb) TO eduos_app;

-- 188: student schedule reminders (district setting, learner opt-in, quiet hours).
GRANT SELECT, INSERT, UPDATE ON student_reminder_settings TO eduos_app;
REVOKE DELETE, TRUNCATE ON student_reminder_settings FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_schedule_reminder_targets(uuid, uuid) TO eduos_app;

-- 186 (COS-01): the Chief of Staff's follow-ups, staff list and count-only overview.
GRANT SELECT, INSERT, UPDATE ON cos_followups TO eduos_app;
REVOKE DELETE, TRUNCATE ON cos_followups FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_cos_office(), eduos_cos_staff(), eduos_cos_overview(), eduos_is_district_staff(uuid) TO eduos_app;

-- 189 (CS-01): Class Share settings, sessions, roster and transfer log (metadata only).
GRANT SELECT, INSERT, UPDATE ON class_share_settings, class_share_sessions, class_share_members, class_share_transfers TO eduos_app;
REVOKE DELETE, TRUNCATE ON class_share_settings, class_share_sessions, class_share_members, class_share_transfers FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_class_share_member(uuid), eduos_class_share_manager(uuid), eduos_class_share_joinable(uuid), eduos_class_share_my_sessions() TO eduos_app;

-- 190 (CS-02): handouts stored and scanned on the server; one-time download links.
GRANT SELECT, INSERT ON class_share_links TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON class_share_links FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_class_share_redeem(text), eduos_class_share_due_purge(integer), eduos_class_share_mark_purged(uuid) TO eduos_app;

-- 191 (CS-03): learner-to-learner sharing; reports are read and added, never changed.
GRANT SELECT, INSERT ON class_share_reports TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON class_share_reports FROM eduos_app;

-- 192 (HO-01): Health Office. No table grants at all: the definers are the only way in.
REVOKE ALL ON ho_settings, ho_visits, ho_visit_versions, ho_read_log FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ho_nurse_of(uuid), eduos_ho_guardian_of(uuid), eduos_ho_settings(), eduos_ho_save_settings(integer, text, text[]),
  eduos_ho_find_students(text), eduos_ho_check_in(uuid, text), eduos_ho_check_out(uuid, text),
  eduos_ho_day(date), eduos_ho_visit(uuid), eduos_ho_family_visits(uuid), eduos_ho_course_status(uuid), eduos_ho_visit_targets(uuid),
  eduos_ho_mark_notified(uuid, boolean, boolean), eduos_ho_reads(uuid) TO eduos_app;

-- 211 (HO-01F): visit edits update only named fields and reject stale versions.
GRANT EXECUTE ON FUNCTION eduos_ho_update_visit(uuid, text, text, text, text, text[], timestamptz) TO eduos_app;

-- 193 (HO-02): care plans and action cards. Definers only, as for visits.
REVOKE ALL ON ho_care_plans, ho_care_plan_versions FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ho_care_plans(uuid), eduos_ho_save_care_plan(uuid, uuid, text, text, text, text, text, text, date),
  eduos_ho_care_plan_status(uuid, text), eduos_ho_family_care_plans(uuid), eduos_ho_care_plan_sharing(uuid, boolean), eduos_ho_cards(uuid[], boolean),
  eduos_ho_course_students(uuid), eduos_ho_school_students(), eduos_ho_my_student(), eduos_ho_save_card_settings(boolean, boolean), eduos_ho_care_plan_student(uuid) TO eduos_app;

-- 194 (HO-03): emergency access. Definer-only.
REVOKE ALL ON ho_access_grants FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ho_can_break_glass(uuid), eduos_ho_open_emergency(uuid, text), eduos_ho_emergency_cards(uuid),
  eduos_ho_emergency_contacts(uuid), eduos_ho_access_grants(boolean), eduos_ho_review_grant(uuid, text), eduos_ho_family_access(uuid) TO eduos_app;

-- 195 (SEC-02, 2026-11-29 audit): stored provider secrets are write-only for the runtime role.
-- Kept last, so it overrides any table-wide SELECT granted above or by an older migration.
-- Each table gets column-level SELECT on every column except its secrets (a new column is
-- picked up on the next migrate). The ciphertext is read only through the definers.
DO $$
DECLARE t record; cols text;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('commerce_provider_accounts', ARRAY['secrets_enc']),
      ('district_stream_settings', ARRAY['secrets_enc']),
      ('integration_connectors', ARRAY['client_secret_enc']),
      ('integration_canvas_oauth_grants', ARRAY['access_token_enc', 'refresh_token_enc']),
      ('sports_connectors', ARRAY['secret_enc'])) v(tbl, secret) LOOP
    EXECUTE format('REVOKE SELECT ON %I FROM eduos_app', t.tbl);
    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
      FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t.tbl AND column_name <> ALL (t.secret);
    EXECUTE format('GRANT SELECT (%s) ON %I TO eduos_app', cols, t.tbl);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION eduos_integration_connector_secret(uuid), eduos_canvas_grant_tokens(uuid), eduos_sports_connector_secret(uuid) TO eduos_app;

-- 203 (REC-01): learner record deletion covers every learner table. The renamed chain is internal.
REVOKE ALL ON FUNCTION eduos_purge_student_pre_sweep(uuid), eduos_purge_rows(uuid, text[]), eduos_purge_kept_tables(boolean) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_purge_student(uuid, boolean), eduos_purge_ps_learner(uuid), eduos_purge_family_learner(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_purge_descendants(text, text, text[], int) FROM eduos_app;

-- 204 (REC-01): files of deleted learner records are queued and removed. No table grants.
REVOKE ALL ON storage_deletions FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_storage_deletions_due(integer), eduos_storage_deletion_result(uuid, text) TO eduos_app;

-- 202 (SEC-07B): how far a custody restriction reaches (district minimum, school may extend). No table grants: definers only.
REVOKE ALL ON custody_scope_settings FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_custody_scope(uuid, text), eduos_custody_scope_settings(), eduos_save_custody_scope(uuid, boolean, boolean),
  eduos_family_member_ok(uuid, uuid) TO eduos_app;

-- 205 (audit #3): custody restrictions end on the school's local date. eduos_custody_in_force is
-- called only from definers: no grant.

-- 206 (ATT-02): current attendance is a security-invoker view over attendance_events.
GRANT SELECT ON attendance_current TO eduos_app;

-- 213 (DIST-01): district location, time zone, and district day.
GRANT SELECT, INSERT ON district_place TO eduos_app;
GRANT UPDATE (location, time_zone, changed_by, changed_at) ON district_place TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_place FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_district_today(uuid) TO eduos_app;

-- 214 (PUSH-01): push notification devices; reached only through these definers (as the signed-in person).
REVOKE ALL ON push_devices FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_push_register(text,text,text,text,text), eduos_push_unregister(text), eduos_push_my_devices() TO eduos_app;

-- 215 (TRN-GPS): the bus's latest position during an active run; never deleted by the runtime role (run completion and retention clear it).
GRANT SELECT, INSERT, UPDATE ON transport_bus_positions TO eduos_app;
REVOKE DELETE, TRUNCATE ON transport_bus_positions FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_transport_bus_position_clear(), eduos_retention_feature_transport_gps(jsonb) FROM eduos_app;

-- 216 (TRN-ETA): driver-fired preset notices for guardians at a route stop.
GRANT SELECT, INSERT ON transport_arrival_alerts TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON transport_arrival_alerts FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_transport_arrival_recipients(uuid,uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_retention_feature_transport_eta(jsonb) FROM eduos_app;

-- 217 (APP-15 / OPS-02): substitute pool and coverage shifts.
GRANT SELECT, INSERT ON substitute_pool_members TO eduos_app;
GRANT UPDATE (coverage_roles, school_ids, status, clearance_verified, clearance_verified_by, clearance_verified_at, updated_at) ON substitute_pool_members TO eduos_app;
REVOKE DELETE, TRUNCATE ON substitute_pool_members FROM eduos_app;
GRANT SELECT, INSERT ON coverage_shifts TO eduos_app;
GRANT UPDATE (status, substitute_user_id, claimed_at, assigned_by, assigned_at, completed_at, cancelled_at, cancelled_by, updated_at, submitted_at) ON coverage_shifts TO eduos_app;
REVOKE DELETE, TRUNCATE ON coverage_shifts FROM eduos_app;
GRANT SELECT, INSERT ON coverage_shift_handoffs TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON coverage_shift_handoffs FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_coverage_no_overlap() FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_coverage_shift_transition() FROM eduos_app;
-- 248 (APP-15): the handoff note screen. The route asks which kind of word to remove; the trigger refuses it in the database.
REVOKE ALL ON FUNCTION eduos_coverage_handoff_guard() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_coverage_note_issue(uuid, text) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_coverage_eligible(uuid, uuid, text), eduos_coverage_leads(uuid) TO eduos_app;

-- 219 (APP-08 / OPS-14): counselor referrals, plans, sessions, teams, and confidential notes.
GRANT SELECT, INSERT ON support_teams TO eduos_app;
GRANT UPDATE (name, team_type, status, updated_at) ON support_teams TO eduos_app;
REVOKE DELETE, TRUNCATE ON support_teams FROM eduos_app;
GRANT SELECT, INSERT ON support_team_members TO eduos_app;
GRANT UPDATE (team_role, status, updated_at) ON support_team_members TO eduos_app;
REVOKE DELETE, TRUNCATE ON support_team_members FROM eduos_app;
GRANT SELECT, INSERT ON student_referrals TO eduos_app;
GRANT UPDATE (status, assigned_to, team_id, outcome_note) ON student_referrals TO eduos_app;
REVOKE DELETE, TRUNCATE ON student_referrals FROM eduos_app;
GRANT SELECT, INSERT ON student_support_plans TO eduos_app;
GRANT UPDATE (team_id, lead_user_id, tier, focus_area, goals, start_date, review_date, status) ON student_support_plans TO eduos_app;
REVOKE DELETE, TRUNCATE ON student_support_plans FROM eduos_app;
GRANT SELECT, INSERT ON support_plan_sessions TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON support_plan_sessions FROM eduos_app;
GRANT SELECT, INSERT ON counselor_case_notes TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON counselor_case_notes FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_intervention_manager(uuid), eduos_intervention_staff(uuid, uuid),
  eduos_intervention_team_member(uuid, uuid, text) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_intervention_referral_transition() FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_intervention_plan_transition() FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_intervention_session_insert() FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_counselor_note_immutable() FROM eduos_app;

-- SAFE-07 / TRN-08: custody transitions. Writes are constrained by RLS and
-- transition triggers; no runtime deletion is permitted.
GRANT SELECT, INSERT ON reunification_events TO eduos_app;
GRANT UPDATE (status, closed_by, closed_at) ON reunification_events TO eduos_app;
GRANT SELECT, INSERT ON reunification_records, transport_handoffs TO eduos_app;
GRANT UPDATE (status, pickup_adult_id, verification_method, verified_by, verified_at,
  id_checked, custody_acknowledged, released_by, released_at, exception_note, transfer_note) ON reunification_records TO eduos_app;
GRANT UPDATE (status, pickup_adult_id, verification_method, id_checked, custody_acknowledged,
  released_at, returned_at, received_by_staff_id, return_note) ON transport_handoffs TO eduos_app;
REVOKE DELETE, TRUNCATE ON reunification_events, reunification_records, transport_handoffs FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_reunification_lead(uuid), eduos_reunification_staff(uuid),
  eduos_reunification_driver(uuid),
  eduos_transport_handoff_can_board(uuid,uuid,uuid), eduos_release_adult_ok(uuid,uuid),
  eduos_reunification_custody_order(uuid,uuid), eduos_reunification_adults(uuid,uuid),
  eduos_transport_handoff_adults(uuid,uuid) TO eduos_app;

-- 224 (TEACH-08): classroom image metadata and explicit participants. The
-- classroom tables remain owner-only; runtime writes go through this single
-- SECURITY DEFINER function, which verifies the active managed course roster.
GRANT EXECUTE ON FUNCTION eduos_classroom_media_asset_create(uuid, uuid[], text, text, text) TO eduos_app;

-- 225 (TEACH-08): asset-specific guardian decisions. Classroom consent/history
-- tables remain owner-only; guardian identity and custody are checked in the definer.
GRANT EXECUTE ON FUNCTION eduos_classroom_media_consent(uuid, uuid, text) TO eduos_app;

-- 225 (TEACH-08): consent state and history are reachable only through the
-- custody-aware SECURITY DEFINER decision function. History is append-only.
REVOKE ALL ON classroom_media_assets, classroom_media_participants,
  classroom_media_consents, classroom_media_consent_history FROM PUBLIC;
REVOKE ALL ON classroom_media_assets, classroom_media_participants,
  classroom_media_consents, classroom_media_consent_history FROM eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON classroom_media_consent_history FROM PUBLIC, eduos_app;
GRANT EXECUTE ON FUNCTION eduos_classroom_media_consent(uuid, uuid, text) TO eduos_app;

-- 251 (SIGN-01): media consent approvals need a sign-in proof. The runtime role
-- reaches classroom consent only through the signed wrapper.
REVOKE ALL ON FUNCTION eduos_media_consent_verify() FROM eduos_app;
REVOKE EXECUTE ON FUNCTION eduos_classroom_media_consent(uuid, uuid, text) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_media_signing_sha256(uuid, uuid), eduos_classroom_media_signing_sha256(uuid, uuid),
  eduos_classroom_media_consent_signed(uuid, uuid, text, uuid) TO eduos_app;

-- 252 (SIGN-01): family consent agreements need a sign-in proof.
REVOKE ALL ON FUNCTION eduos_wellbeing_consent_verify(), eduos_sharing_consent_verify(), eduos_association_consent_verify() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_wellbeing_signing_sha256(uuid, text), eduos_sharing_signing_sha256(uuid, text),
  eduos_association_signing_sha256(uuid, uuid) TO eduos_app;

-- 259 (OPS-11 slice 5a): the volunteer role. Certified and assigned, ended and never deleted; the guards set who and when.
GRANT SELECT ON volunteer_certifications, activity_volunteers TO eduos_app;
GRANT INSERT (district_id, school_id, user_id, expires_on, certified_by) ON volunteer_certifications TO eduos_app;
GRANT UPDATE (ended_at) ON volunteer_certifications TO eduos_app;
GRANT INSERT (district_id, school_id, activity_id, user_id, assigned_by) ON activity_volunteers TO eduos_app;
GRANT UPDATE (ended_at) ON activity_volunteers TO eduos_app;
REVOKE DELETE, TRUNCATE ON volunteer_certifications, activity_volunteers FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_volunteer_certification_guard(), eduos_activity_volunteer_guard(), eduos_close_to_volunteer(regclass) FROM eduos_app;
-- 258 (OPS-11 slice 2b): fees and waivers. Set and ended, never deleted; the guards set who and when.
GRANT SELECT ON school_program_fees, program_fee_waivers TO eduos_app;
GRANT INSERT (activity_id, district_id, school_id, amount_cents, updated_by) ON school_program_fees TO eduos_app;
GRANT UPDATE (amount_cents) ON school_program_fees TO eduos_app;
GRANT INSERT (district_id, school_id, activity_id, student_id, waived_cents, reason, granted_by) ON program_fee_waivers TO eduos_app;
GRANT UPDATE (ended_at) ON program_fee_waivers TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_program_fees, program_fee_waivers FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_program_fee_guard(), eduos_fee_waiver_guard() FROM eduos_app;
-- 257 (OPS-11 slice 3b): the missing-child alerts. The job (a definer) opens them; a parent changes only the reply.
GRANT SELECT ON activity_missing_alerts TO eduos_app;
GRANT UPDATE (parent_status) ON activity_missing_alerts TO eduos_app;
REVOKE INSERT, DELETE, TRUNCATE ON activity_missing_alerts FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_missing_alert_guard() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_missing_child_due(timestamptz, integer), eduos_missing_child_stage(uuid, uuid, text) TO eduos_app;
-- 256 (OPS-11 slice 4): drop-off and pick-up records. Insert-only; the guard sets who and when.
GRANT SELECT ON activity_movements TO eduos_app;
GRANT INSERT (district_id, school_id, activity_id, movement_date, student_id, kind, pickup_event_id, recorded_by) ON activity_movements TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON activity_movements FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_activity_movement_guard() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_child_on_activity_today(uuid, uuid, date), eduos_pickup_release_ok(uuid, uuid, date) TO eduos_app;
-- 255 (OPS-11 slice 3a): the day's roll. Marked and corrected, never deleted; the guard sets who and when.
GRANT SELECT ON activity_day_roll TO eduos_app;
GRANT INSERT (district_id, school_id, activity_id, roll_date, student_id, status, marked_by) ON activity_day_roll TO eduos_app;
GRANT UPDATE (status) ON activity_day_roll TO eduos_app;
REVOKE DELETE, TRUNCATE ON activity_day_roll FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_day_roll_guard() FROM eduos_app;
-- 254 (SIGN-01 slice 6): the retention purge is owner-only; the runtime role cannot delete proofs.
REVOKE ALL ON FUNCTION eduos_retention_feature_signing(jsonb) FROM eduos_app;
-- 253 (SIGN-01 slice 5)
REVOKE ALL ON FUNCTION eduos_attestation_verify() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_attestation_signing_sha256(uuid, uuid, date, date) TO eduos_app;
-- 227 (SAFE-07 / TRN-08): the school's dismissal and transport crew. Rows are
-- added and removed (never deleted) by the school's principal or vice principal.
GRANT SELECT, INSERT ON school_dismissal_crew TO eduos_app;
GRANT UPDATE (removed_by, removal_reason) ON school_dismissal_crew TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_dismissal_crew FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_crew_manager(uuid), eduos_dismissal_crew(uuid), eduos_crew_member_eligible(uuid, uuid, uuid, text),
  eduos_crew_learners(text), eduos_pickup_record_release(uuid, uuid, boolean, boolean, uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_dismissal_crew_guard() FROM eduos_app;

-- 228 (OPS-09 slice 1): meal service at the line. Lunch staff record and void
-- (RLS and the guard trigger enforce who, where, which day and the lifecycle);
-- no runtime deletion, and only the void columns can change.
GRANT SELECT, INSERT ON meal_service_records TO eduos_app;
GRANT UPDATE (status, voided_by, void_reason) ON meal_service_records TO eduos_app;
REVOKE DELETE, TRUNCATE ON meal_service_records FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_meal_staff(uuid), eduos_meal_reader(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_meal_service_guard() FROM eduos_app;

-- 229 (TRN-02): reassigning a route's driver. The trigger function is never
-- called directly; the eligibility check is what the API asks first.
GRANT EXECUTE ON FUNCTION eduos_transport_driver_eligible(uuid, uuid, uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_transport_route_driver_guard() FROM eduos_app;

-- 230 (OPS-10 slice 1): a learner's confidential meal-price category. The
-- district sets it (insert, then end the previous row); the learner's principal
-- reads it. Only the end column can change; nothing is deleted at runtime.
GRANT SELECT, INSERT ON meal_eligibility TO eduos_app;
GRANT UPDATE (ended_by) ON meal_eligibility TO eduos_app;
REVOKE DELETE, TRUNCATE ON meal_eligibility FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_meal_eligibility_manager(), eduos_meal_eligibility_reader(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_meal_eligibility_guard() FROM eduos_app;

-- 231 (TRN-03): the rider-assignment guard is a trigger function only.
REVOKE ALL ON FUNCTION eduos_transport_rider_guard() FROM eduos_app;

-- 232 (TRN-07): the inspection guard is a trigger function only.
REVOKE ALL ON FUNCTION eduos_transport_inspection_guard() FROM eduos_app;

-- 233 (OPS-10 slice 2): meal prices per school, service and category. The
-- district sets them (insert, then end the previous row); the school's lunch
-- staff and leaders read them. Only the end column changes; nothing is deleted.
GRANT SELECT, INSERT ON meal_prices TO eduos_app;
GRANT UPDATE (ended_by) ON meal_prices TO eduos_app;
REVOKE DELETE, TRUNCATE ON meal_prices FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_meal_price_guard() FROM eduos_app;

-- 234 (OPS-10 slice 3a): meal accounts are an append-only ledger. Runtime
-- inserts deposits and district corrections; charges come from the serve and
-- void trigger. Nothing is updated or deleted at runtime.
-- Internal notes are write-only for the runtime role, including family sessions.
GRANT SELECT (id, district_id, school_id, student_id, kind, amount_cents, meal_record_id, recorded_by, recorded_at),
  INSERT ON meal_account_entries TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON meal_account_entries FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_meal_account_guard(), eduos_meal_charge() FROM eduos_app;

-- 235 (OPS-10 slice 3b): who to tell when a served meal takes an account below zero.
GRANT EXECUTE ON FUNCTION eduos_meal_balance_notice(uuid) TO eduos_app;

-- 241 (APP-14 1.11): staff access reviews. Windows and standings are append-only;
-- a proposal is only confirmed or declined. Who, when and the account come from the database.
GRANT SELECT ON access_review_windows, access_review_standings TO eduos_app;
GRANT INSERT (district_id, school_id, kind, opened_by) ON access_review_windows TO eduos_app;
GRANT INSERT (district_id, membership_id, standing, state, window_id, set_by) ON access_review_standings TO eduos_app;
GRANT UPDATE (state, decided_by) ON access_review_standings TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON access_review_windows FROM eduos_app;
REVOKE DELETE, TRUNCATE ON access_review_standings FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_access_standing(uuid), eduos_access_reviewer(memberships) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_access_review_guard(), eduos_access_review_apply(), eduos_membership_review_hold() FROM eduos_app;

-- 260 (OPS-11 slice 5b-1): the volunteer's limited roster. A definer; it checks the caller is an assigned, certified volunteer.
GRANT EXECUTE ON FUNCTION eduos_volunteer_roster(uuid) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_volunteer_activities() TO eduos_app;

-- 262 (OPS-03): staff onboarding and offboarding checklists. Who and when come from the database; nothing is deleted.
GRANT SELECT ON employee_checklists, employee_checklist_items TO eduos_app;
GRANT INSERT (district_id, user_id, kind, opened_by) ON employee_checklists TO eduos_app;
GRANT UPDATE (closed_at) ON employee_checklists TO eduos_app;
GRANT INSERT (district_id, checklist_id, item_key) ON employee_checklist_items TO eduos_app;
GRANT UPDATE (done_at) ON employee_checklist_items TO eduos_app;
REVOKE DELETE, TRUNCATE ON employee_checklists, employee_checklist_items FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_checklist_item_keys(text), eduos_checklist_lead(uuid), eduos_has_active_staff_access(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_employee_checklist_guard(), eduos_employee_checklist_item_guard() FROM eduos_app;

-- 261 (OPS-11 slice 5b-2): a volunteer marks the roll and records drop-offs through these; each checks the caller is an assigned, certified volunteer.
GRANT EXECUTE ON FUNCTION eduos_volunteer_mark(uuid, uuid, text), eduos_volunteer_drop_off(uuid, uuid) TO eduos_app;

-- 263 (OPS-04): staff credentials. Who and when come from the database; a credential is ended, never deleted.
GRANT SELECT ON staff_credentials TO eduos_app;
GRANT INSERT (district_id, user_id, kind, expires_on, recorded_by) ON staff_credentials TO eduos_app;
GRANT UPDATE (ended_at) ON staff_credentials TO eduos_app;
REVOKE DELETE, TRUNCATE ON staff_credentials FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_staff_credential_guard() FROM eduos_app;
-- 264 (OPS-04 reminders): the job (a definer) writes the reminder rows; the runtime role has no table access.
GRANT EXECUTE ON FUNCTION eduos_credential_reminders_due(timestamptz, integer), eduos_credential_reminder_stage(uuid, uuid, text) TO eduos_app;
-- 286 (SAFE-08): the runtime can ask the owner job for due checks and stage one reminder; ledger remains owner-only.
GRANT EXECUTE ON FUNCTION eduos_contact_check_reminders_due(integer), eduos_contact_check_reminder_stage(uuid, uuid) TO eduos_app;
-- 266 (SAFE-10 slice 1): drill schedules. A schedule ends once (cancelled or completed); the guard sets who and when.
GRANT SELECT ON safety_drill_schedules TO eduos_app;
GRANT INSERT (district_id, school_id, kind, scheduled_for) ON safety_drill_schedules TO eduos_app;
GRANT UPDATE (status, incident_id) ON safety_drill_schedules TO eduos_app;
REVOKE DELETE, TRUNCATE ON safety_drill_schedules FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_safety_drill_guard() FROM eduos_app;
-- 267 (SAFE-08 slice 1): emergency contact checks. Append-only; the guard sets the school, who and when.
GRANT SELECT ON emergency_contact_checks TO eduos_app;
GRANT SELECT ON emergency_contact_change_markers TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_emergency_contact_effective_change(uuid, uuid) TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON emergency_contact_change_markers FROM eduos_app;
GRANT INSERT (district_id, student_id, kind) ON emergency_contact_checks TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON emergency_contact_checks FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_emergency_contact_check_guard() FROM eduos_app;
-- 268 (TRN-05 slice 1): transport incident reports. Reporters name only the facts; the guard sets school and who; only the status and follow-up note change; never deleted.
GRANT SELECT ON transport_incident_reports TO eduos_app;
GRANT INSERT (district_id, route_id, run_id, kind, summary, riders_on_board, occurred_at) ON transport_incident_reports TO eduos_app;
GRANT UPDATE (status, follow_up_note) ON transport_incident_reports TO eduos_app;
REVOKE DELETE, TRUNCATE ON transport_incident_reports FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_transport_incident_guard() FROM eduos_app;
-- 269 (SAFE-10 slice 2): school emergency plans. Append-only versions; the guard sets version, who and when.
GRANT SELECT ON safety_school_plans TO eduos_app;
GRANT INSERT (district_id, school_id, kind, title, body) ON safety_school_plans TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON safety_school_plans FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_safety_plan_guard() FROM eduos_app;
-- 274 (SAFE-10 slice 3): append-only approvals; the guard sets approver and time.
GRANT SELECT ON safety_school_plan_approvals TO eduos_app;
GRANT INSERT (district_id, school_id, plan_id) ON safety_school_plan_approvals TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON safety_school_plan_approvals FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_safety_plan_approval_guard() FROM eduos_app;
-- 270 (OPS-08 slice 1): school supply requests. The guard sets school, requester, stamps; only the status and decision note change; never deleted.
GRANT SELECT ON school_supply_requests TO eduos_app;
GRANT INSERT (district_id, item, quantity, reason) ON school_supply_requests TO eduos_app;
GRANT UPDATE (status, decision_note) ON school_supply_requests TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_supply_requests FROM eduos_app;
-- 295 (OPS-08 slice 3): immutable association to an independently submitted FIN-13 request.
GRANT SELECT, INSERT ON school_supply_purchase_links TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON school_supply_purchase_links FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_school_supply_purchase_link_guard() FROM eduos_app;
-- 275 (OPS-08 slice 2): principal-managed, school-local supply delegations; revocation is permanent.
GRANT SELECT ON school_supply_delegations TO eduos_app;
GRANT INSERT (district_id, school_id, vice_principal_user_id, granted_by) ON school_supply_delegations TO eduos_app;
GRANT UPDATE (revoked_at, revoked_by) ON school_supply_delegations TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_supply_delegations FROM eduos_app;

-- 272 (HSP-04 slice 3a): outside learning sites a school's principal has approved. Never deleted.
GRANT SELECT ON school_external_sites TO eduos_app;
GRANT INSERT (district_id, title, url, provider, notes) ON school_external_sites TO eduos_app;
GRANT UPDATE (status, decision_note) ON school_external_sites TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_external_sites FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_site_approver(uuid) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_text_names_student(uuid, text), eduos_supply_approver(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_supply_request_guard() FROM eduos_app;

-- 277 (TRN-01 slice 2): the transport coverage audit. SECURITY INVOKER, so the
-- caller's own RLS decides what it counts; it refuses anyone but the school's
-- principal or vice principal and the superintendent.
GRANT EXECUTE ON FUNCTION eduos_transport_coverage_gaps(uuid, smallint) TO eduos_app;

-- 278 (OPS-16 slice 3): each school's minimum request count for supply analytics. The guard sets school, setter and time; only the principal writes. Never deleted.
GRANT SELECT ON school_supply_settings TO eduos_app;
GRANT INSERT (district_id, school_id, min_supply_requests) ON school_supply_settings TO eduos_app;
GRANT UPDATE (min_supply_requests) ON school_supply_settings TO eduos_app;
REVOKE DELETE, TRUNCATE ON school_supply_settings FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_school_supply_settings_guard() FROM eduos_app;

-- PHOTO-01 slice 1 (db/280): a student's profile photo. The runtime role has no direct access to
-- the photo table; every read and write goes through these functions, which check the caller.
GRANT SELECT ON district_student_photo_settings TO eduos_app;
GRANT INSERT (district_id, enabled, set_by) ON district_student_photo_settings TO eduos_app;
GRANT UPDATE (enabled, set_by, set_at) ON district_student_photo_settings TO eduos_app;
REVOKE DELETE, TRUNCATE ON district_student_photo_settings FROM eduos_app;
REVOKE ALL ON student_profile_photos FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_student_photo_begin(uuid, uuid, text, text, bigint, text, text, text), eduos_student_photo_set(uuid, text, bigint, text, text, int, int),
  eduos_student_photo_decide(uuid, text), eduos_student_photo_get(uuid), eduos_student_photo_status(uuid), eduos_student_photos_for(uuid[]) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_student_photo_reader(uuid, uuid), eduos_student_photo_approver(uuid) FROM eduos_app;

-- PHOTO-01 slice 4 (db/325): district and school restrictions. Definer-only table; the stricter rule wins.
REVOKE ALL ON student_photo_restrictions FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_student_photo_restrictions(), eduos_student_photo_restrict(text, boolean, uuid) TO eduos_app;
REVOKE ALL ON student_photo_withdrawals FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_student_photo_withdraw(uuid, boolean), eduos_student_photo_withdrawn(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_student_photo_place_open(uuid, text) FROM eduos_app;

-- PHOTO-01 slice 7a (db/407): an adult's own profile photo. Definer-only table; every read and write goes through these functions.
REVOKE ALL ON user_profile_photos FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_user_photo_begin(uuid, uuid, text, text, bigint, text, text, text), eduos_user_photo_set(uuid, text, bigint, text, text, int, int),
  eduos_user_photo_decide(uuid, text), eduos_user_photo_withdraw(uuid), eduos_user_photo_get(uuid), eduos_user_photo_status(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_user_photo_reader(uuid, uuid) FROM eduos_app;

-- PHOTO-01 slice 7b (db/408): the pickup crew sees an authorized guardian; a rider's family can ask for the driver's photo.
GRANT EXECUTE ON FUNCTION eduos_user_photos_for(uuid[]), eduos_pickup_adult_photo(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_user_photo_at_pickup(uuid) FROM eduos_app;

-- PHOTO-01 slice 5 (db/326): the weekly missing-photo notice. Owner job; the ledger table has no direct grant.
REVOKE ALL ON student_photo_missing_notices FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_photo_missing_due(integer), eduos_photo_missing_stage(uuid, uuid) TO eduos_app;

-- PHOTO-01 slice 7c (db/409): the weekly neutral notice to an adult with no photo. Owner job; the ledger table has no direct grant.
REVOKE ALL ON user_photo_missing_notices FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_user_photo_missing_due(integer), eduos_user_photo_missing_stage(uuid, uuid) TO eduos_app;

-- SAFE-06 slices 1-2: table access remains closed; callers use guarded functions only.
REVOKE ALL ON district_safety_leads, district_safety_alerts, district_safety_alert_schools,
  school_safety_messages, school_safety_notices, school_safety_notice_schools,
  district_notice_settings, district_calendar_notices, district_calendar_notice_schools FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_district_alert_sender(), eduos_district_safety_lead_set(uuid, boolean), eduos_district_safety_leads(),
  eduos_district_alert_start(text, boolean, uuid[], timestamptz), eduos_district_alert_clear(uuid), eduos_district_alerts_for_me(),
  eduos_safe06_school_principal(uuid), eduos_safe06_district_sender(), eduos_school_message_add(text,text),
  eduos_school_message_retire(uuid), eduos_school_message_catalog(), eduos_school_message_recipients(), eduos_school_notice_send(text,uuid[]),
  eduos_school_notice_clear(uuid), eduos_school_notices_for_me(), eduos_district_notice_settings_get(),
  eduos_district_notice_settings_set(text,text[]), eduos_district_calendar_notice_create(text,date,date,uuid[]),
  eduos_district_calendar_notice_cancel(uuid), eduos_district_calendar_notices_for_me(date,date) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_district_alert_recipients(uuid) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_district_calendar_notice_recipients(uuid) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_safe06_school_notice_sender(uuid) TO eduos_app;


-- FIN-13b: read is tenant/school-scoped by forced RLS; all writes pass through
-- SECURITY DEFINER transitions so the runtime role cannot forge actors or state.
GRANT SELECT ON financial_control_actions, financial_control_events TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON financial_control_actions, financial_control_events FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_financial_control_actor_scope(uuid,uuid),
  eduos_financial_control_submit(uuid,text,text,uuid,bigint,text,jsonb,text),
  eduos_financial_control_decide(uuid,boolean,text),
  eduos_financial_control_execute(uuid,text,jsonb),
  eduos_financial_control_reconcile(uuid,jsonb,text),
  eduos_financial_control_cancel(uuid,text) TO eduos_app;

-- FIN-02: school budgets are read under forced tenant/school RLS; every write
-- is a guarded SECURITY DEFINER transition, so the runtime role cannot edit
-- lines on an approved budget or forge the submitter/approver.
GRANT SELECT ON school_budgets, school_budget_lines TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON school_budgets, school_budget_lines FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_school_budget_scope(uuid,uuid),
  eduos_school_budget_is_district_finance(uuid),
  eduos_school_budget_create(uuid,text),
  eduos_school_budget_add_line(uuid,integer,text,text,bigint),
  eduos_school_budget_update_line(uuid,uuid,text,text,bigint),
  eduos_school_budget_delete_line(uuid,uuid),
  eduos_school_budget_submit(uuid),
  eduos_school_budget_decide(uuid,boolean,text) TO eduos_app;

-- OPS-07a: immutable purchase requests reference a FIN-13 purchasing action.
GRANT SELECT ON purchase_requests TO eduos_app;
GRANT INSERT (id, district_id, school_id, requested_by, title, vendor_name, justification, amount_cents, currency, financial_control_id)
  ON purchase_requests TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON purchase_requests FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_purchase_request_guard() FROM eduos_app;

-- OPS-07b: district procurement vendor directory; identity is immutable, status only.
GRANT SELECT ON procurement_vendors TO eduos_app;
GRANT INSERT (district_id, name, website, contact_name, contact_email, phone, notes) ON procurement_vendors TO eduos_app;
GRANT UPDATE (status) ON procurement_vendors TO eduos_app;
REVOKE DELETE, TRUNCATE ON procurement_vendors FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_procurement_vendor_actor_scope(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_procurement_vendor_guard() FROM eduos_app;

-- OPS-07c: vendor selection is immutable and scoped to the purchasing request.
GRANT SELECT, INSERT (district_id, request_id, vendor_id) ON purchase_request_vendor_links TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON purchase_request_vendor_links FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_purchase_request_vendor_link_guard() FROM eduos_app;


-- HSP-03b slice 1: operator registry operations are exposed only through
-- SECURITY DEFINER functions that verify the authenticated user and operator membership.
GRANT EXECUTE ON FUNCTION eduos_ps_operator_contexts(uuid), eduos_ps_operator_create(uuid,text,text),
  eduos_ps_operator_add_school(uuid,uuid,uuid), eduos_ps_operator_end_school(uuid,uuid,uuid),
  eduos_ps_operator_overview(uuid,uuid), eduos_ps_operator_schools(uuid,uuid) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_ps_operator_roles(uuid), eduos_ps_operator_can_manage(uuid) TO eduos_app;
-- HSP-03b slice 2: the group's people. The invitations table has no direct grant.
GRANT EXECUTE ON FUNCTION eduos_ps_operator_people(uuid), eduos_ps_operator_invite(uuid,text,text,text),
  eduos_ps_operator_revoke_invitation(uuid,uuid), eduos_ps_operator_accept(uuid,text,text),
  eduos_ps_operator_remove_person(uuid,uuid) TO eduos_app;

-- OPS-07d: quote and line-item rows are append-only; totals are checked by
-- deferred database constraints before the transaction can commit.
GRANT SELECT, INSERT ON purchase_quotes, purchase_quote_line_items TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON purchase_quotes, purchase_quote_line_items FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_purchase_quote_guard(), eduos_purchase_quote_line_guard(),
  eduos_purchase_quote_total_check() FROM eduos_app;

-- I18N-01 slice 1 (db/293): each person's own language choice; the row policy limits it to the caller.
GRANT SELECT ON user_language_preferences TO eduos_app;
GRANT INSERT (user_id, district_id, language) ON user_language_preferences TO eduos_app;
GRANT UPDATE (language, updated_at) ON user_language_preferences TO eduos_app;
REVOKE DELETE, TRUNCATE ON user_language_preferences FROM eduos_app;


-- OPS-07e: purchase orders are issued once from approved requests and immutable quotes.
GRANT SELECT, INSERT ON purchase_orders TO eduos_app;
REVOKE UPDATE, DELETE, TRUNCATE ON purchase_orders FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_purchase_order_guard() FROM eduos_app;

-- FIN-04 slice 1: links are read under forced RLS; the only write path is the
-- guarded function that locks the approved budget line and checks who is asking.
GRANT SELECT ON purchase_request_budget_lines TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON purchase_request_budget_lines FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_purchase_budget_committed(uuid),
  eduos_purchase_budget_link(uuid, uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_purchase_budget_line_guard() FROM eduos_app;

-- FIN-05 slice 1: invoices against issued purchase orders are read under forced
-- RLS; the only write path is the guarded function that locks the order and
-- creates the matching FIN-13 vendor_payment action.
GRANT SELECT ON purchase_order_invoices TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON purchase_order_invoices FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_purchase_order_invoiced(uuid),
  eduos_purchase_order_invoice_record(uuid, text, bigint, text) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_purchase_order_invoice_guard() FROM eduos_app;

-- ATH-03: requests and lifecycle actions keep the membership history.
GRANT SELECT ON school_association_memberships TO eduos_app;
GRANT INSERT (district_id, school_id, association_ref, association_name, activity_scope, membership_class,
  effective_from, effective_to, status, requested_by) ON school_association_memberships TO eduos_app;
GRANT UPDATE (status, approved_by, approval_evidence, withdrawn_by, withdraw_reason)
  ON school_association_memberships TO eduos_app;
REVOKE ALL ON FUNCTION eduos_association_membership_guard() FROM eduos_app;

-- ATH-04: preserve district competition groupings and school placement history.
GRANT SELECT ON athletic_competition_groupings, school_competition_placements TO eduos_app;
GRANT INSERT (district_id, association_ref, grouping_type, name, parent_grouping_id, activity_scope, exclusive,
  effective_from, effective_to, recognition_evidence, recorded_by, status) ON athletic_competition_groupings TO eduos_app;
GRANT UPDATE (status, retired_by, retire_reason) ON athletic_competition_groupings TO eduos_app;
GRANT INSERT (district_id, school_id, grouping_id, activity_id, effective_from, effective_to, basis, basis_evidence,
  requested_by, status) ON school_competition_placements TO eduos_app;
GRANT UPDATE (status, approved_by, withdrawn_by, withdraw_reason) ON school_competition_placements TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_competition_placement_error(uuid,uuid,uuid,uuid,date,date,uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_competition_grouping_guard(), eduos_competition_placement_guard() FROM eduos_app;

-- ATH-08: preserve official credentials and contest assignment history.
GRANT SELECT ON athletic_officials, athletic_official_assignments TO eduos_app;
GRANT INSERT (district_id, association_ref, registration_ref, display_name, activity_scope, certified_from,
  certified_to, certification_evidence, staff_user_id, recorded_by) ON athletic_officials TO eduos_app;
GRANT UPDATE (status, retired_by, retire_reason) ON athletic_officials TO eduos_app;
GRANT INSERT (district_id, school_id, contest_id, official_id, role, requested_by)
  ON athletic_official_assignments TO eduos_app;
GRANT UPDATE (status, approved_by, withdrawn_by, withdraw_reason) ON athletic_official_assignments TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_official_staff_member(uuid,uuid,uuid), eduos_official_contest(uuid),
  eduos_official_approval_error(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_athletic_official_guard(), eduos_athletic_official_assignment_guard(),
  eduos_official_contest_schedule_guard() FROM eduos_app;

-- ATH-05: preserve district rulebook editions and local modification history.
GRANT SELECT ON athletic_rulebooks, athletic_rule_modifications TO eduos_app;
GRANT INSERT (district_id, association_ref, activity_id, season_label, effective_from, effective_to,
  title, edition_label, publisher_url, recorded_by) ON athletic_rulebooks TO eduos_app;
GRANT UPDATE (status, retired_by, retire_reason) ON athletic_rulebooks TO eduos_app;
GRANT INSERT (district_id, rulebook_id, section_ref, summary, rationale, proposed_by)
  ON athletic_rule_modifications TO eduos_app;
GRANT UPDATE (status, approved_by, withdrawn_by, withdraw_reason) ON athletic_rule_modifications TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_rulebook_director(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_athletic_rulebook_guard(), eduos_athletic_rule_modification_guard(),
  eduos_athletic_rule_modification_parent_guard() FROM eduos_app;

-- ATH-09: preserve seasonal team registrations and their lifecycle history.
GRANT SELECT ON athletic_team_registrations TO eduos_app;
GRANT INSERT (district_id, school_id, activity_id, association_ref, membership_id, placement_id,
  head_coach_id, level, effective_from, effective_to, requested_by) ON athletic_team_registrations TO eduos_app;
GRANT UPDATE (status, approved_by, approval_evidence, withdrawn_by, withdraw_reason)
  ON athletic_team_registrations TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_team_registration_error(uuid,uuid,uuid,text,uuid,uuid,uuid,date,date) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_athletic_team_registration_guard() FROM eduos_app;

-- 302: sanctioned contest schedules and versioned district results.
GRANT SELECT ON athletic_contests, athletic_contest_results TO eduos_app;
GRANT INSERT (district_id, school_id, event_id, host_registration_id, opponent_registration_id,
  opponent_name, contest_kind, scheduled_by, championship_id) ON athletic_contests TO eduos_app;
GRANT UPDATE (status, cancelled_by, cancel_reason) ON athletic_contests TO eduos_app;
GRANT INSERT (district_id, school_id, contest_id, home_score, away_score, outcome, reported_by,
  supersedes_id, correction_reason, sanction_ref) ON athletic_contest_results TO eduos_app;
GRANT UPDATE (status, verified_by, verification_evidence) ON athletic_contest_results TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_contest_host_writer(uuid),
  eduos_contest_schedule_error(uuid,uuid,uuid,uuid,uuid), eduos_athletic_contest_guard() TO eduos_app;

-- ATH-11 publishes state championships and records school entries.
GRANT SELECT ON athletic_championships, athletic_championship_entries TO eduos_app;
GRANT INSERT (district_id,association_ref,activity_title,level,classification,name,format,starts_on,ends_on,
  entry_limit,source_evidence,recorded_by) ON athletic_championships TO eduos_app;
GRANT UPDATE (status,cancelled_by,cancel_reason) ON athletic_championships TO eduos_app;
GRANT INSERT (district_id,school_id,championship_id,registration_id,qualification_basis,placement_id,
  qualification_evidence,seed,entered_by) ON athletic_championship_entries TO eduos_app;
GRANT UPDATE (status,confirmed_by,confirmation_evidence,withdrawn_by,withdraw_reason,final_placement,placed_by)
  ON athletic_championship_entries TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_championship_evidence(text), eduos_championship_superintendent(),
  eduos_championship_local_date(uuid,timestamptz),
  eduos_championship_contest_error(uuid,uuid,uuid,uuid) TO eduos_app;

-- ATH-12 records national championships and state-qualified school entries.
GRANT SELECT ON athletic_national_championships, athletic_national_championship_entries TO eduos_app;
GRANT INSERT (district_id,association_ref,activity_title,level,classification,name,format,starts_on,ends_on,
  entry_limit,source_evidence,recorded_by) ON athletic_national_championships TO eduos_app;
GRANT UPDATE (status,cancelled_by,cancel_reason) ON athletic_national_championships TO eduos_app;
GRANT INSERT (district_id,school_id,championship_id,state_entry_id,qualification_basis,qualification_evidence,seed,entered_by)
  ON athletic_national_championship_entries TO eduos_app;
GRANT UPDATE (status,confirmed_by,confirmation_evidence,final_placement,placed_by)
  ON athletic_national_championship_entries TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_national_championship_writer(uuid), eduos_national_championship_guard() TO eduos_app;

-- LRN-02: district state standards and two-person crosswalk.
GRANT SELECT ON state_standard_sets, state_standards, standard_mappings TO eduos_app;
GRANT INSERT (district_id,state_code,subject,title,version,adopted_on,source_url,created_by)
  ON state_standard_sets TO eduos_app;
GRANT INSERT (district_id,set_id,code,grade_level,description) ON state_standards TO eduos_app;
GRANT INSERT (district_id,learning_standard_id,state_standard_id,relation,note,proposed_by)
  ON standard_mappings TO eduos_app;
GRANT UPDATE (status,retire_reason) ON state_standard_sets TO eduos_app;
GRANT UPDATE (status,approved_by,retire_reason) ON standard_mappings TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_state_standards_access(boolean), eduos_state_standard_set_guard(),
  eduos_state_standard_guard(), eduos_standard_mapping_guard() TO eduos_app;

-- LRN-01: structured resource alignment.
GRANT SELECT, INSERT ON learning_resource_alignments TO eduos_app;
GRANT UPDATE (status, approved_by, retired_by, retire_reason) ON learning_resource_alignments TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_resource_alignment_guard() TO eduos_app;

-- LRN-03: course curriculum alignment.
GRANT SELECT, INSERT ON course_curriculum_alignments TO eduos_app;
GRANT UPDATE (status, approved_by, retired_by, retire_reason) ON course_curriculum_alignments TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_course_curriculum_alignment_guard() TO eduos_app;

-- LRN-04 (332): curriculum units, authoring and publishing.
GRANT SELECT ON curriculum_units TO eduos_app;
GRANT INSERT (district_id, course_id, lineage_id, version, supersedes_id, title, summary, body, authored_by)
  ON curriculum_units TO eduos_app;
GRANT UPDATE (title, summary, body, status, returned_by, return_reason, published_by, retired_by, retire_reason)
  ON curriculum_units TO eduos_app;
GRANT UPDATE (school_reviewed_by) ON curriculum_units TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_curriculum_unit_guard(), eduos_curriculum_school_reviewer(uuid) TO eduos_app;
GRANT SELECT, DELETE ON curriculum_unit_standards TO eduos_app;
GRANT INSERT (district_id, unit_id, state_standard_id) ON curriculum_unit_standards TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_curriculum_unit_standard_guard() TO eduos_app;
GRANT INSERT (kind) ON curriculum_units TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_curriculum_full_units_required() TO eduos_app;

-- LRN-05 (309): district assessment item bank.
GRANT SELECT, INSERT ON assessment_bank_items TO eduos_app;
GRANT UPDATE (status, approved_by, retired_by, retire_reason) ON assessment_bank_items TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_assessment_bank_access(boolean), eduos_assessment_bank_guard(),
  eduos_quiz_has_attempts(uuid) TO eduos_app;

-- LRN-08: retire measure definitions and append observations.
GRANT SELECT, INSERT ON support_plan_measures TO eduos_app;
GRANT UPDATE (status, retired_by, retire_reason) ON support_plan_measures TO eduos_app;
GRANT SELECT, INSERT ON support_plan_progress_points TO eduos_app;
-- The runtime must not be able to attach the owner-run trigger to another table.
GRANT EXECUTE ON FUNCTION eduos_intervention_progress_access(uuid, uuid, uuid) TO eduos_app;

-- LRN-10: district CTE programs of study and draft course sequences.
GRANT SELECT ON cte_programs TO eduos_app;
GRANT INSERT (district_id, title, career_cluster, cip_code, description, created_by) ON cte_programs TO eduos_app;
GRANT UPDATE (status, published_by, retired_by, retire_reason) ON cte_programs TO eduos_app;
GRANT SELECT, DELETE ON cte_program_courses TO eduos_app;
GRANT INSERT (program_id, district_id, course_id, sequence_position, course_role, added_by)
  ON cte_program_courses TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_cte_program_guard(), eduos_cte_program_course_guard() TO eduos_app;

GRANT SELECT ON cte_program_participants TO eduos_app;
GRANT INSERT (district_id, school_id, student_id, program_id, started_on, started_by)
  ON cte_program_participants TO eduos_app;
GRANT UPDATE (status, ended_by, end_reason) ON cte_program_participants TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_cte_participant_guard(), eduos_cte_courses_completed(uuid) TO eduos_app;

-- LRN-09 reading proficiency (db/314)
GRANT SELECT ON reading_proficiency_programs, reading_proficiency_bands, reading_screening_results TO eduos_app;
GRANT INSERT (district_id, name, screener_name, grade_min, grade_max, created_by) ON reading_proficiency_programs TO eduos_app;
GRANT UPDATE (status, published_by, retired_by) ON reading_proficiency_programs TO eduos_app;
GRANT INSERT (district_id, program_id, label, min_score, max_score, sort_order) ON reading_proficiency_bands TO eduos_app;
GRANT INSERT (district_id, school_id, student_id, program_id, score, screening_window, school_year, administered_on, recorded_by)
  ON reading_screening_results TO eduos_app;
GRANT UPDATE (voided_by, void_reason) ON reading_screening_results TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_school_year(date), eduos_reading_program_guard(), eduos_reading_band_guard(),
  eduos_reading_result_guard(), eduos_clear_draft_reading_bands(uuid) TO eduos_app;

-- LRN-11 milestone catalog and factual completion records (db/315).
GRANT SELECT ON readiness_milestones, student_readiness_records TO eduos_app;
GRANT INSERT (district_id, code, grade_min, grade_max, created_by) ON readiness_milestones TO eduos_app;
GRANT UPDATE (status, published_by, retired_by) ON readiness_milestones TO eduos_app;
GRANT INSERT (district_id, school_id, student_id, milestone_id, completed_on, recorded_by)
  ON student_readiness_records TO eduos_app;
GRANT UPDATE (voided_by, void_reason) ON student_readiness_records TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_readiness_milestone_guard(), eduos_readiness_record_guard() TO eduos_app;

-- LRN-12 workforce credential catalog and factual attainments (db/316).
GRANT SELECT ON workforce_credentials, student_credential_attainments TO eduos_app;
GRANT INSERT (district_id, credential_code, created_by) ON workforce_credentials TO eduos_app;
GRANT UPDATE (status, published_by, retired_by) ON workforce_credentials TO eduos_app;
GRANT INSERT (district_id, school_id, student_id, credential_id, earned_on, expires_on, verification_code, recorded_by)
  ON student_credential_attainments TO eduos_app;
GRANT UPDATE (voided_by, void_reason_code) ON student_credential_attainments TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_workforce_credential_guard(), eduos_workforce_credential_attainment_guard() TO eduos_app;

-- LRN-13 district continuing education catalog and staff completion records (db/317).
GRANT SELECT ON continuing_education_activities, staff_continuing_education_completions TO eduos_app;
GRANT INSERT (district_id, topic_code, credit_type, credit_amount, delivery_code, provider_code, created_by)
  ON continuing_education_activities TO eduos_app;
GRANT UPDATE (status, published_by, retired_by) ON continuing_education_activities TO eduos_app;
GRANT INSERT (district_id, staff_user_id, activity_id, completed_on, verification_code, recorded_by)
  ON staff_continuing_education_completions TO eduos_app;
GRANT UPDATE (voided_by, void_reason_code) ON staff_continuing_education_completions TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_continuing_education_staff(), eduos_continuing_education_manager(),
  eduos_continuing_education_target(uuid, boolean),
  eduos_continuing_education_lock_staff(uuid, uuid, uuid, boolean) TO eduos_app;

-- FIN-11. Decision actors and balances are set by triggers.
GRANT SELECT ON grant_awards, grant_expenditures TO eduos_app;
GRANT INSERT (school_id, grant_code, title, grantor_name, fiscal_year, awarded_cents,
  currency, starts_on, ends_on, reporting_due_on, notes), UPDATE (status) ON grant_awards TO eduos_app;
GRANT INSERT (grant_id, amount_cents, purpose, category, financial_action_id) ON grant_expenditures TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_grant_decision() TO eduos_app;

-- 336 (WATCH-01 slice 1): viewer accounts. No table grants: the runtime role
-- signs viewers in and reads their sessions only through these definers.
GRANT EXECUTE ON FUNCTION eduos_viewer_begin_login(text,text,text,text,integer), eduos_viewer_take_login(text,text),
  eduos_viewer_sign_in(text,text,text,text,text,text,text,integer,integer,text), eduos_viewer_session(text,integer),
  eduos_viewer_sign_out(text), eduos_ctx_viewer() TO eduos_app;
-- 337 (WATCH-01 slice 1b): viewer passkeys, definers only like 336.
GRANT EXECUTE ON FUNCTION eduos_viewer_passkey_challenge(text,text,uuid), eduos_viewer_passkey_take_challenge(text,text,uuid),
  eduos_viewer_passkey_add(uuid,text,jsonb,integer,bigint,text), eduos_viewer_passkeys(uuid), eduos_viewer_passkey_remove(uuid,uuid),
  eduos_viewer_passkey_key(text), eduos_viewer_passkey_sign_in(uuid,bigint,text,text,integer,integer,text) TO eduos_app;
-- 340 (WATCH-01 slice 2): the district's public-streams switch and the viewer catalog definer.
GRANT UPDATE (public_streams_allowed) ON district_stream_settings TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_public_streams_allowed(uuid), eduos_viewer_event_catalog(integer) TO eduos_app;

-- 344 (TRN-04): only the closing fields can change.
GRANT SELECT, INSERT ON transport_substitute_handoffs TO eduos_app;
GRANT UPDATE (status, ended_by, ended_at) ON transport_substitute_handoffs TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_handoff_manager(uuid), eduos_transport_substitute_active(uuid),
  eduos_transport_is_substitute(), eduos_substitute_riders(uuid[]) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_transport_handoff_run_guard() FROM eduos_app;
-- 350 (WATCH-01 slice 3): a viewer's buyer row, where a pass can be bought, and where each order lives.
-- The runtime role writes viewer_pass_orders rows (its own viewer only, by row security) and reads them through the definer.
GRANT INSERT ON viewer_pass_orders TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_viewer_buyer_user(uuid), eduos_viewer_pass_orders(uuid), eduos_viewer_pass_place(uuid,uuid) TO eduos_app;

-- ATH-14 part B slice 1 (db/345): open challenges and games between districts
-- on this deployment. Settings are written by the superintendent; challenges
-- and the accepting side's game row by the athletic director; who changes
-- which game field is checked by its guard. Messages, the posting side's game
-- row and every field from the other district are written only by
-- eduos_athletic_challenge_deliver.
GRANT SELECT, INSERT ON athletic_exchange_settings TO eduos_app;
GRANT UPDATE (enabled, state_model, closed_retention_days, state_rule_reference, share_eligibility, changed_by, changed_at) ON athletic_exchange_settings TO eduos_app;
GRANT SELECT ON athletic_challenges, athletic_cross_district_games, athletic_challenge_messages TO eduos_app;
GRANT INSERT (id, district_id, school_id, activity_id, registration_id, school_name, sport, level, association_ref, gender_division, grouping_name,
  window_from, window_to, home_away, note, contact, posted_by, envelope, sha256) ON athletic_challenges TO eduos_app;
GRANT UPDATE (status, reason_code, closed_by) ON athletic_challenges TO eduos_app;
GRANT INSERT (district_id, school_id, challenge_ref, game_ref, other_district_id, other_school_name, other_contact, own_contact,
  is_host, proposed_starts_at, registration_id, own_confirmed_by) ON athletic_cross_district_games TO eduos_app;
GRANT UPDATE (status, reason_code, own_confirmed_by, own_approved_by, closed_by, contest_id) ON athletic_cross_district_games TO eduos_app;
REVOKE DELETE, TRUNCATE ON athletic_exchange_settings, athletic_challenges, athletic_cross_district_games, athletic_challenge_messages FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_athletic_challenge_guard(), eduos_athletic_cross_district_game_guard(),
  eduos_athletic_challenge_board(), eduos_athletic_challenge_deliver(text,uuid,jsonb,text,text) TO eduos_app;

-- ATH-14 part B slice 3 (db/346): the other team's roster, name and eligible
-- only. The receiving school's athletic director reads it; only
-- eduos_athletic_roster_deliver writes it and eduos_athletic_roster_withdraw_all
-- removes it.
GRANT SELECT ON athletic_cross_district_rosters TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON athletic_cross_district_rosters FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_athletic_eligibility_shared(uuid), eduos_athletic_roster_deliver(uuid,jsonb,text),
  eduos_athletic_roster_withdraw_all() TO eduos_app;

-- ATH-14 part B slice 2 (db/421): the host's verified score, read by the visiting district's own leaders;
-- only eduos_athletic_score_deliver writes it. The retention function runs as the owner from src/retention.js.
GRANT SELECT ON athletic_cross_district_scores TO eduos_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON athletic_cross_district_scores FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_athletic_score_deliver(uuid,jsonb,text) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_retention_feature_athletic_exchange(jsonb) FROM eduos_app;

-- ATH-14 part C step A (db/347): the athletic trainer role, closed by default
-- like the volunteer. The closing helper runs only in migrations.
REVOKE ALL ON FUNCTION eduos_close_to_athletic_trainer(regclass) FROM eduos_app;

-- ATH-14 part C step B (db/348): the district sports slip. Definer-only, like
-- the Health Office: the superintendent writes and closes a season's slip, a
-- guardian signs it for their own child. eduos_sports_slip_granted is read only
-- inside the medical-card definers.
REVOKE ALL ON district_sports_slips, district_sports_slip_signatures FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_sports_slip_guard(), eduos_sports_slip_granted(uuid, uuid, date) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_sports_slip_write(text, date, date, text), eduos_sports_slip_close(uuid), eduos_sports_slips(),
  eduos_sports_slip_family(), eduos_sports_slip_sign(uuid, uuid, text, text, text, uuid) TO eduos_app;
-- SIGN-01: a guardian's yes on the slip needs a fresh sign-in proof (db/372 replaces
-- the unsigned eduos_sports_slip_sign). The hash is the signing route's, for its own child only.
GRANT EXECUTE ON FUNCTION eduos_sports_slip_signing_sha256(uuid, uuid) TO eduos_app;

-- ATH-14 part C step C (db/349): medical action cards for traveling teams.
-- Definer-only, like the Health Office: no table access. The helpers run only
-- inside the definers; the athletic_trainer role reaches nothing else.
REVOKE ALL ON athletic_game_trainers, athletic_sent_medical_cards, athletic_received_medical_cards FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_athletic_game_agreed(athletic_cross_district_games), eduos_athletic_game_pair(athletic_cross_district_games),
  eduos_athletic_school_tz(uuid, uuid), eduos_athletic_card_expiry(athletic_cross_district_games), eduos_athletic_game_day(athletic_cross_district_games),
  eduos_athletic_card_sender(athletic_cross_district_games), eduos_athletic_card_receiver(athletic_cross_district_games),
  eduos_athletic_card_send_refusal(athletic_cross_district_games, uuid), eduos_athletic_card_still_valid(uuid, uuid),
  eduos_athletic_card_log(uuid, uuid, text, uuid, integer), eduos_retention_feature_medical_cards(jsonb) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_athletic_medical_card_games(), eduos_athletic_medical_card_athletes(uuid),
  eduos_athletic_medical_card_prepare(uuid, uuid), eduos_athletic_medical_card_deliver(uuid, uuid, uuid, jsonb, text, text),
  eduos_athletic_medical_cards(uuid), eduos_athletic_medical_card_treated(uuid), eduos_athletic_medical_card_follow_ups(),
  eduos_athletic_medical_card_log_updated(uuid), eduos_athletic_game_trainer(uuid), eduos_athletic_game_trainer_set(uuid, uuid) TO eduos_app;
-- 351 (WATCH-01 slice 4): where a viewer can watch an event (its district and school, while its stream is public).
GRANT EXECUTE ON FUNCTION eduos_viewer_event_place(uuid,uuid) TO eduos_app;

-- ATH-14 part C follow-up (db/353): an athletic trainer reads its own school's
-- athletes' shared action cards. Definer-only; no table.
GRANT EXECUTE ON FUNCTION eduos_athletic_home_cards() TO eduos_app;
-- 354 (WATCH-01 slice 5): a viewer's phone sign-in (native handoff), definers only like 336.
GRANT EXECUTE ON FUNCTION eduos_viewer_begin_login(text,text,text,text,integer,text,text), eduos_viewer_native_handoff(text,text,text,text,text,text,text,integer),
  eduos_viewer_native_redeem(text,text,text,text,integer,integer) TO eduos_app;

-- ATH-14 state association accounts, slice 1 (db/355). Outside every district
-- tenant and definer-only, like WATCH-01 viewer accounts: no table access.
-- The public page and list need no session; the district definers check the
-- caller is a superintendent or district IT; the staff definers take the
-- viewer's id. The helpers run only inside the definers.
REVOKE ALL ON state_associations, state_association_vouches, state_association_titles, state_association_staff,
  state_association_chairs, state_association_audit_events FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_state_association_audit_fixed(), eduos_state_association_log(uuid,text,uuid,text,text),
  eduos_state_association_district_leader(), eduos_state_association_member(uuid,uuid), eduos_state_association_require_admin(uuid,uuid),
  eduos_state_association_keep_admin(uuid) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_state_associations_public(), eduos_state_association_page(uuid), eduos_state_associations_district(),
  eduos_state_association_propose(text,text,text,text,text,text[],text,text), eduos_state_association_vouch(uuid),
  eduos_state_association_viewer(uuid), eduos_state_association_accept(uuid,uuid), eduos_state_association_admin(uuid,uuid),
  eduos_state_association_set_page(uuid,uuid,text,text,date,text[]), eduos_state_association_title_add(uuid,uuid,text,text),
  eduos_state_association_title_set(uuid,uuid,uuid,text,text), eduos_state_association_staff_add(uuid,uuid,text,text,uuid),
  eduos_state_association_staff_remove(uuid,uuid,uuid,text), eduos_state_association_chair_add(uuid,uuid,uuid,text,text),
  eduos_state_association_chair_remove(uuid,uuid,uuid), eduos_state_association_my_contact(uuid,uuid),
  eduos_state_association_set_my_contact(uuid,uuid,boolean,boolean,boolean,text,text) TO eduos_app;

-- ATH-14 state associations, slice 2 (db/357): district links, state-overseen
-- games and the association's roster. Definer-only: no table access, and the
-- runtime role can't set a game's overseen_by (no column grant). The district
-- definers check the superintendent or the game's athletic director; the
-- staff definer takes the viewer's id. The helpers and the purge run only
-- inside the definers or as the owner.
REVOKE ALL ON district_association_links, state_association_games, state_association_rosters FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_district_association_superintendent(), eduos_athletic_association_shared(uuid,uuid,uuid),
  eduos_athletic_association_send_refusal(athletic_cross_district_games), eduos_athletic_association_granted(athletic_cross_district_games),
  eduos_retention_feature_association_rosters(jsonb) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_district_association_links(), eduos_district_association_link(uuid), eduos_district_association_unlink(uuid),
  eduos_athletic_association_oversight(uuid), eduos_athletic_association_oversee(uuid,uuid,boolean), eduos_athletic_association_roster_athletes(uuid),
  eduos_athletic_association_roster_deliver(uuid,jsonb,text), eduos_state_association_overseen_games(uuid,uuid) TO eduos_app;

-- ATH-14 state associations, slice 3 (db/359): the association's officials and
-- their playoff assignments (owner-only), and each district's received copies
-- (district tenant, definer-only). No table access and no column grant on the
-- playoff mark. The staff definers take the viewer's id and check the Officials
-- or admin group; the district reader checks the game's own school.
REVOKE ALL ON state_association_officials, state_association_official_assignments, athletic_association_officials_received FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_state_association_require_officials(uuid,uuid),
  eduos_state_association_official_message_ok(jsonb,uuid,uuid,text,text,text) FROM eduos_app;
-- The ATH-08 assignment guard runs as the caller and asks this definer whether the contest is an overseen playoff game.
GRANT EXECUTE ON FUNCTION eduos_official_contest_playoff(uuid), eduos_athletic_association_officials(uuid), eduos_state_association_officials(uuid,uuid),
  eduos_state_association_official_add(uuid,uuid,text,text,text[],date,date), eduos_state_association_official_retire(uuid,uuid,uuid,text),
  eduos_state_association_playoff_games(uuid,uuid), eduos_state_association_official_assign(uuid,uuid,uuid,uuid,text,jsonb),
  eduos_state_association_official_unassign(uuid,uuid,uuid,uuid,text,jsonb) TO eduos_app;
-- ATH-13 sanctions, slice 1 (db/369): the member list and sanctions (owner-only),
-- and each district's received copies (district tenant, definer-only). No table
-- access. The district definers check the superintendent, the school's principal
-- or athletic director, or the named coach; the staff definers take the viewer's
-- id and check the athletics or admin group. The helpers and triggers run only
-- inside the definers or as the owner.
REVOKE ALL ON state_association_members, state_association_sanctions, state_association_sanction_versions, state_association_sanction_events,
  athletic_sanctions_received, athletic_sanction_messages_received FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_athletic_sanction_history_fixed(), eduos_athletic_sanction_coach(uuid,uuid,text), eduos_district_association_member_schools(uuid,text),
  eduos_athletic_contest_result_sanction_guard(), eduos_athletic_sanction_notify(), eduos_state_association_require_athletics(uuid,uuid),
  eduos_state_association_sanction_message(uuid,text,text), eduos_state_association_sanction_version_add(uuid,uuid,integer,text,jsonb,uuid),
  eduos_state_association_sanction_deliver(uuid,uuid,text,text,jsonb,uuid) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_district_association_members_preview(uuid,text),
  eduos_district_association_members_send(uuid,text,jsonb), eduos_athletic_association_notices(), eduos_state_association_sanctions(uuid,uuid),
  eduos_state_association_sanction_issue(uuid,uuid,uuid,uuid,text,uuid,uuid,text,text,jsonb,jsonb),
  eduos_state_association_sanction_amend(uuid,uuid,uuid,jsonb,text,jsonb,jsonb),
  eduos_state_association_sanction_change(uuid,uuid,uuid,text,text,jsonb) TO eduos_app;
-- ATH-13 appeals, slice 2 (db/383): each appeal and its history on the association's side
-- (owner-only) and on the district's (district tenant, definer-only). No table access.
-- The district definers check the superintendent or the sanctioned school's principal
-- (filing and withdrawing) and answer every other reader through slice 1's notices rule;
-- the staff definers take the viewer's id and check the athletics or admin group
-- (hearing date) or the admin group, never the version's issuer (decision). db/383
-- replaces the slice 1 amend with one more argument (the superseded appeal's message).
REVOKE ALL ON state_association_sanction_appeals, state_association_sanction_appeal_events,
  athletic_sanction_appeals, athletic_sanction_appeal_messages FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_athletic_sanction_appeal_filer(uuid), eduos_athletic_sanction_appeal_message(uuid,uuid,text,text),
  eduos_athletic_sanction_appeal_target(uuid), eduos_athletic_sanction_appeal_send(uuid,text,text,jsonb),
  eduos_state_association_appeal_message(uuid,text,text), eduos_state_association_appeal_deliver(uuid,uuid,text,text,jsonb,uuid) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_athletic_sanction_appeal_file(uuid,uuid,text,jsonb), eduos_athletic_sanction_appeal_withdraw(uuid,text,jsonb),
  eduos_athletic_sanction_appeals(), eduos_state_association_appeals(uuid,uuid), eduos_state_association_appeal_hearing(uuid,uuid,uuid,date,jsonb),
  eduos_state_association_appeal_decide(uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb) TO eduos_app;
-- 356 (WATCH-01 slice 6): the livestream credentials of one live stream in the caller's district, to sign its playback address.
GRANT EXECUTE ON FUNCTION eduos_stream_playback_secret(uuid) TO eduos_app;

-- COX-01 (db/358): no raw table grants; only role-scoped projections and commands.
REVOKE ALL ON classroom_exchange_schools, classroom_exchange_lots,
  classroom_exchange_claims, classroom_exchange_events FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_cox_actor(), eduos_cox_enabled(uuid,uuid),
  eduos_cox_sync_school(), eduos_cox_network_label(text), eduos_cox_pair(uuid,uuid,uuid,uuid,text) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_cox_can_save(), eduos_cox_catalog_ids() TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_cox_remove_favorite(uuid) TO eduos_app;
GRANT SELECT, INSERT ON classroom_exchange_favorites TO eduos_app;
GRANT SELECT, INSERT, UPDATE (search, category, condition), DELETE ON classroom_exchange_saved_searches TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_cox_dashboard(), eduos_cox_set_school(uuid,boolean,boolean),
  eduos_cox_command(text,uuid,uuid,jsonb) TO eduos_app;
-- COX-03C1: only the guarded district review command; no raw access.
GRANT EXECUTE ON FUNCTION eduos_cox_review_pickup(uuid,uuid,text) TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_cox_resolve_pickup(uuid,uuid,text) TO eduos_app;

-- 360 (WATCH-01 slice 7): the crew's blur flag. Definer-only table; the lead sets flags, the event's crew reads the list.
REVOKE ALL ON event_stream_blur_flags FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_stream_blur_lead(uuid), eduos_stream_blur_crew(uuid) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_stream_blur_set(uuid, uuid, boolean), eduos_stream_blur_list(uuid) TO eduos_app;
-- 361 (WATCH-01 slice 7): recorded shows. Definer-only table; the lead publishes and withdraws, the gate reads what can be watched.
REVOKE ALL ON event_stream_recordings FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_viewer_recording_catalog_rows() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_stream_recording_available(uuid), eduos_stream_recording_publish(uuid, text, timestamptz, boolean),
  eduos_stream_recording_withdraw(uuid), eduos_stream_recording_history(uuid), eduos_viewer_recording_catalog(integer),
  eduos_viewer_recording_place(uuid, uuid) TO eduos_app;
-- 365 (WATCH-01 slice 8): star ratings and show stats. Definer-only table; a pass holder sets their own stars, viewers read totals.
REVOKE ALL ON event_show_ratings FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_show_rating_pass(uuid), eduos_viewer_show_stats_rows() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_show_rate(uuid, integer), eduos_show_my_rating(uuid), eduos_viewer_show_stats() TO eduos_app;
-- 368 (WATCH-01 slice 9): refund helpers. Definer-only tables; the lead names helpers and decides, a helper asks.
REVOKE ALL ON viewer_refund_delegates, viewer_refund_requests FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_viewer_refund_helper() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_viewer_refund_delegate_set(uuid, uuid, timestamptz, boolean), eduos_viewer_refund_delegates(uuid),
  eduos_viewer_sales(uuid), eduos_viewer_refund_request(uuid), eduos_viewer_refund_requests(uuid),
  eduos_viewer_refund_decide(uuid, boolean) TO eduos_app;
-- 436 (FIN-13): a second person on refunds. Definer-only delegate table; the leader check and the trigger stay inside the database.
REVOKE ALL ON refund_delegates FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_refund_leader(uuid, uuid), eduos_refund_may_confirm(uuid, uuid), eduos_refund_second_person() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_refund_delegate_set(uuid, uuid, timestamptz, boolean), eduos_refund_delegates(uuid),
  eduos_refund_ask(uuid), eduos_refund_requests_open(), eduos_refund_decide(uuid, text) TO eduos_app;

-- COX-04 dispatch runs without a signed-in actor. Only the owner accesses stamps.
REVOKE ALL ON classroom_exchange_reminders FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_cox_staff(uuid,uuid,uuid) FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_cox_event_notices(uuid,uuid,uuid), eduos_cox_stage_reminders(timestamptz) TO eduos_app;

GRANT EXECUTE ON FUNCTION eduos_ho_form_retention(integer), eduos_physical_form_school(uuid,boolean),
  eduos_add_physical_form(uuid,text,integer,text,text), eduos_physical_forms(uuid), eduos_review_physical_form(uuid,uuid),
  eduos_physical_link(uuid,text), eduos_open_physical_form(text) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_retention_feature_physical_forms(jsonb) FROM eduos_app;

-- 374 (LRN-06 slice 1): course groups and assignment versions. Learners and
-- families never read these tables; they get their own version's values from
-- eduos_learner_version_of. Quiz questions are removed only by the definer.
GRANT SELECT, INSERT, DELETE ON course_groups, course_group_members TO eduos_app;
GRANT UPDATE (name, archived_at, updated_at) ON course_groups TO eduos_app;
GRANT SELECT, INSERT ON assignment_versions TO eduos_app;
GRANT UPDATE (instructions, due_at, updated_at) ON assignment_versions TO eduos_app;
REVOKE TRUNCATE ON course_groups, course_group_members, assignment_versions FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_assignment_current_version(uuid, uuid), eduos_quiz_items_of(uuid), eduos_assignment_version_stamp() FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_course_group_teacher(uuid), eduos_course_group_reader(uuid), eduos_course_group_member_ok(uuid, uuid, uuid),
  eduos_assignment_version_group_ok(uuid, uuid), eduos_attempt_item_version(uuid), eduos_learner_version_of(uuid, uuid, boolean),
  eduos_quiz_item_visible(uuid, uuid), eduos_assignment_version_has_work(uuid), eduos_assignment_version_remove(uuid, boolean) TO eduos_app;

-- 375 (HD-02): support requests. A requester writes their own, then only closes
-- one or replies to it; nothing is edited or deleted.
REVOKE ALL ON support_requests, support_request_replies FROM eduos_app;
GRANT SELECT ON support_requests, support_request_replies TO eduos_app;
-- By column: status, reference and times are always the database's own on insert.
GRANT INSERT (district_id, school_id, requester_user_id, category, impact, subject, description) ON support_requests TO eduos_app;
GRANT INSERT (district_id, request_id, author_user_id, body) ON support_request_replies TO eduos_app;
GRANT UPDATE (status, updated_at) ON support_requests TO eduos_app;
-- 376 (LRN-06 follow-ups): a course's learners' own version due dates in one query, for the gradebook.
GRANT EXECUTE ON FUNCTION eduos_course_version_dues(uuid, uuid[]) TO eduos_app;

-- 379 FIN-05 purchase order receiving
GRANT SELECT ON purchase_order_receipts TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_purchase_order_receipt_record(uuid,integer,integer,text,uuid,text) TO eduos_app;

-- 380 (HD-04): the support queue. resolved_at is set only by the guard trigger.
GRANT UPDATE (priority, assignee_user_id, escalated_at) ON support_requests TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_support_staff(uuid, timestamptz) TO eduos_app;

-- 384 (ATH-07D): return-to-play holds. The ho_rtp_* tables have no grants; these definers are the only way in.
GRANT EXECUTE ON FUNCTION eduos_rtp_rules(), eduos_rtp_save_rules(text[],text[]), eduos_rtp_place(uuid,text), eduos_rtp_holds(uuid),
  eduos_rtp_family(uuid), eduos_rtp_held(uuid), eduos_rtp_step(uuid,date), eduos_rtp_lift(uuid,text,text,integer,text),
  eduos_rtp_note_link(uuid,text), eduos_open_rtp_note(text), eduos_rtp_notice_targets(uuid) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_rtp_guard(), eduos_rtp_coach_of(uuid), eduos_retention_feature_rtp_holds(jsonb) FROM eduos_app;
-- 400 (ATH-07): the job's 30-day expiry notice. The function refuses any signed-in session; the stamps have no grant.
REVOKE ALL ON physical_expiry_notices FROM eduos_app;
GRANT EXECUTE ON FUNCTION eduos_physical_expiry_stage(timestamptz, integer) TO eduos_app;

-- 385 (TRN-06 slice 1): bus eligibility rules and decisions. The tables have no grants; these definers are the only way in.
GRANT EXECUTE ON FUNCTION eduos_trn_elig_learner(uuid), eduos_trn_elig_rules(), eduos_trn_elig_save_rules(jsonb,text[],text[],boolean,text),
  eduos_trn_elig_decide(uuid,text,text,text,text,numeric), eduos_trn_elig_history(uuid), eduos_trn_elig_rider_check(uuid,uuid),
  eduos_trn_elig_unmatched(uuid), eduos_trn_elig_unmatched_counts() TO eduos_app;
REVOKE ALL ON FUNCTION eduos_trn_valid_limits(jsonb), eduos_trn_elig_guard(), eduos_trn_elig_manager(uuid), eduos_trn_elig_current(uuid,uuid),
  eduos_retention_feature_trn_eligibility(jsonb) FROM eduos_app;

-- 388 (TRN-06 slice 2): the learner's home address, a closed record. The table has no grants; these definers are the only way in.
GRANT EXECUTE ON FUNCTION eduos_trn_addr_get(uuid), eduos_trn_addr_set(uuid,text,text,text,text) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_trn_addr_school(uuid), eduos_trn_addr_on_leave() FROM eduos_app;

-- 389 (TRN-06 slice 3): guardian requests and the one second look. The tables have no grants; these definers are the only way in.
GRANT EXECUTE ON FUNCTION eduos_trn_req_file(uuid,text,text,text,text,text,text,text), eduos_trn_req_can(uuid), eduos_trn_req_list(uuid), eduos_trn_req_open(uuid),
  eduos_trn_req_notice(uuid), eduos_trn_second_look_ask(uuid,uuid,text), eduos_trn_second_look_list(uuid), eduos_trn_second_look_open(),
  eduos_trn_second_look_answer(uuid,text,text,text,text,numeric) TO eduos_app;
REVOKE ALL ON FUNCTION eduos_trn_req_answer(uuid,uuid,uuid,text,timestamptz), eduos_trn_req_guardians(uuid), eduos_trn_req_staff(uuid),
  eduos_retention_feature_trn_requests(jsonb) FROM eduos_app;

-- 394 (HD-05): totals only, for /metrics.
GRANT EXECUTE ON FUNCTION eduos_support_backlog() TO eduos_app;

-- 399 (TRN-07): a work order is opened, then closed once; never deleted. The
-- guard is a trigger function only.
GRANT SELECT ON transport_work_orders TO eduos_app;
GRANT INSERT (district_id, school_id, bus_label, inspection_id, title, detail, opened_by) ON transport_work_orders TO eduos_app;
GRANT UPDATE (status, resolution) ON transport_work_orders TO eduos_app;
REVOKE DELETE, TRUNCATE ON transport_work_orders FROM eduos_app;
REVOKE ALL ON FUNCTION eduos_transport_work_order_guard() FROM eduos_app;

-- 404 (SAFE-06): a school's own uncleared notices (the function checks the sender).
GRANT EXECUTE ON FUNCTION eduos_school_notices_sent() TO eduos_app;

-- 414 (LRN-09 to LRN-12): a learner and their linked guardians read the learner's own records. The function
-- checks the reader; the tables stay staff-only.
GRANT EXECUTE ON FUNCTION eduos_family_learning_records(uuid) TO eduos_app;

-- 415 (VISIT-01 slice 1): the visitor desk. The policies and guard triggers decide who; a visit is only ever
-- signed out, never edited or deleted, and a named person is only ever taken off.
GRANT SELECT, INSERT ON school_visitor_staff, school_visits TO eduos_app;
GRANT UPDATE (removed_by) ON school_visitor_staff TO eduos_app;
GRANT UPDATE (signed_out_by) ON school_visits TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_visitor_staff_roles(), eduos_visitor_desk(uuid), eduos_visitor_staff_member(uuid, uuid, boolean),
  eduos_visitor_hosts(text), eduos_visits_suspended(uuid) TO eduos_app;

-- 416 (VISIT-01 slice 2): the no-entry list and the office's decision. The name check runs in a trigger as the owner,
-- so the runtime role gets neither the matching functions nor school_visit_matches: it reads a match through eduos_visit_matches().
GRANT SELECT, INSERT ON school_no_entry_list TO eduos_app;
GRANT UPDATE (removed_by) ON school_no_entry_list TO eduos_app;
GRANT UPDATE (office_check, decided_by) ON school_visits TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_no_entry_keeper(uuid), eduos_visit_decider(uuid), eduos_visit_deciders(uuid), eduos_visit_matches(uuid), eduos_name_words(text) TO eduos_app;

-- 417 (VISIT-01 slice 3): a roster mark is only ever added; the roster and the latest marks are read through eduos_visitor_roster().
GRANT INSERT ON school_visit_marks TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_visitor_roster_reader(uuid), eduos_visitor_roster_access(uuid), eduos_visitor_roster(uuid) TO eduos_app;

-- 418 (VISIT-01 slice 4): the school's badge choice, and the warnings. The runtime role can't read school_visit_warnings:
-- the deciders read theirs through eduos_visit_warnings(), and the server learns only whom to tell.
GRANT SELECT, INSERT ON school_visitor_settings TO eduos_app;
GRANT UPDATE (badge, set_by, set_at) ON school_visitor_settings TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_save_custody_visitor_desk(uuid, boolean), eduos_visit_warnings(), eduos_visit_warned(uuid) TO eduos_app;

-- 419 (VISIT-01 slice 5): the runtime role can't read school_visit_id_images; each function checks who is asking.
GRANT EXECUTE ON FUNCTION eduos_visit_id_viewer(uuid), eduos_visit_takes_id_image(uuid), eduos_visit_id_image_sending(uuid), eduos_add_visit_id_image(uuid, text, integer, text),
  eduos_visit_id_image(uuid), eduos_visit_id_images() TO eduos_app;

-- 420 (VISIT-01 slice 6): the front-desk tablet. The code and key hashes are never readable; the desk may write a tablet visit's ID check once.
GRANT SELECT (id, district_id, school_id, code_expires_at, made_by, made_at, paired_at, removed_by, removed_at) ON school_visitor_tablets TO eduos_app;
GRANT INSERT (district_id, school_id, code_hash, made_by) ON school_visitor_tablets TO eduos_app;
GRANT UPDATE (removed_by) ON school_visitor_tablets TO eduos_app;
GRANT UPDATE (id_type, host_user_id, id_checked_by) ON school_visits TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_visitor_tablet_pair(text, text), eduos_visitor_tablet(text), eduos_visitor_tablet_sign_in(text, uuid, text, text, text, text) TO eduos_app;

-- 422 (VISIT-01, the state offender list): the superintendent's switch. The runtime role can't read the state's copy or a match:
-- the deciders read theirs through eduos_visit_state_matches(), and the last three functions are the server's daily copy.
GRANT SELECT, INSERT ON district_offender_list_settings TO eduos_app;
GRANT UPDATE (enabled, set_by, set_at) ON district_offender_list_settings TO eduos_app;
GRANT EXECUTE ON FUNCTION eduos_visit_state_matches(uuid), eduos_offender_list_status(), eduos_offender_lists_due(), eduos_offender_list_store(text, jsonb),
  eduos_offender_list_failed(text, text) TO eduos_app;

-- 426 (OPS-11): the coordinator's mark that they saw photo ID showing a volunteer is an adult, written once when certifying.
GRANT INSERT (adult_id_seen) ON volunteer_certifications TO eduos_app;

-- 434 (APP-02): parent-teacher appointments. No table grant: only these functions. eduos_appointment_ok is
-- called from them alone.
GRANT EXECUTE ON FUNCTION eduos_appointment_offer(date, time, time, text), eduos_appointment_withdraw(uuid),
  eduos_appointment_open_times(uuid), eduos_appointment_book(uuid, uuid), eduos_appointment_cancel(uuid),
  eduos_appointment_list() TO eduos_app;

-- 435 (I18N-01): translation setup. No table grant: only these functions.
GRANT EXECUTE ON FUNCTION eduos_translation_for_student(uuid), eduos_translation_set(uuid, uuid, boolean, text, integer),
  eduos_translation_mine(), eduos_translation_off(uuid) TO eduos_app;
