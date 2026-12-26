// SEC-02: the "broad policy" rule the integration coverage test relies on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isBroad, isOwnerOnly, isDistrictPinned } from "./integration/rls-coverage-rules.js";

test("district, school, role and owner checks are broad; anything naming a person or a per-student function is not", () => {
  for (const q of [
    "(district_id = (NULLIF(current_setting('app.district_id'::text, true), ''::text))::uuid)",
    "(eduos_is_table_owner() OR (district_id = eduos_ctx_district()))",
    "((district_id = (NULLIF(current_setting('app.district_id'::text, true), ''::text))::uuid) AND ((school_id = (NULLIF(current_setting('app.school_id'::text, true), ''::text))::uuid) OR (current_setting('app.role'::text, true) = ANY (ARRAY['superintendent'::text, 'it_admin'::text]))))",
    // A column that isn't a person's picks rows, not people: everyone in the district still reads every student's.
    "((district_id = eduos_ctx_district()) AND (archived_at IS NULL))",
    "((district_id = eduos_ctx_district()) AND (status = 'active'::text))",
    null,
  ]) assert.equal(isBroad(q), true, q);
  for (const q of [
    "(eduos_is_table_owner() OR eduos_can_see_submission(assignment_id, student_id))",
    "((district_id = eduos_ctx_district()) AND (guardian_user_id = (NULLIF(current_setting('app.user_id'::text, true), ''::text))::uuid))",
    "(eduos_is_table_owner() OR eduos_can_see_learning(school_id, student_id))",
    "((eduos_ctx_role() = 'parent'::text) AND (token_hash = NULLIF(current_setting('app.invitation_token_hash'::text, true), ''::text)))",
    "(EXISTS ( SELECT 1 FROM course_seats s WHERE (s.id = seat_id)))",
  ]) assert.equal(isBroad(q), false, q);
});

test("a policy that only lets the table owner through grants the runtime role nothing", () => {
  assert.equal(isOwnerOnly("eduos_is_table_owner()"), true);
  assert.equal(isOwnerOnly("(eduos_is_table_owner() OR (district_id = eduos_ctx_district()))"), false);
  assert.equal(isOwnerOnly(null), false);
});

test("B6: a read policy is pinned to the district only if every OR branch is owner-only or checks the district", () => {
  for (const q of [
    "(district_id = (NULLIF(current_setting('app.district_id'::text, true), ''::text))::uuid)",
    "(eduos_is_table_owner() OR (district_id = eduos_ctx_district()))",
    "((district_id = eduos_ctx_district()) AND (school_id = eduos_ctx_school()))",
  ]) assert.equal(isDistrictPinned(q), true, q);
  for (const q of [
    null, "true", "eduos_is_table_owner()",
    "(eduos_ctx_role() = 'superintendent'::text)",
    "((district_id = eduos_ctx_district()) OR (eduos_ctx_role() = 'it_admin'::text))",
    "(((district_id = eduos_ctx_district()) OR true) AND (school_id = eduos_ctx_school()))",
  ]) assert.equal(isDistrictPinned(q), false, q);
});
