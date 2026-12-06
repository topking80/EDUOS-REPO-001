# B9: District SSO and roster sync — plan

**Status:** plan only. No code, dependency or setting changes until the owner approves it.
**Owner decisions needed:** the five marked **Decision** below.
**Related:**
- `docs/INTEGRATIONS.md`: OneRoster, Ed-Fi and PowerSchool, class rosters, and the broker section.
- `docs/SIS-SCHEDULED-SYNC.md`.
- Code: `src/auth.js`, `src/oidc.js`, `src/admin-routes.js` (`canManage`), `src/integrations/`.
- The B6 findings on `memberships` (PR #401).

## Finding: what's already there

| Need | On main |
|---|---|
| Google / Microsoft sign-in | EduOS signs in with **any OpenID Connect provider** (`OIDC_ISSUER`, …). Entra ID's missing `email_verified` is handled (`OIDC_EMAIL_VERIFICATION=entra`). A district can put Keycloak, Entra, Google Workspace or a SAML bridge in front (`INTEGRATIONS.md`, "District sign-in through Keycloak or another broker"). |
| Roles stay EduOS's | **EduOS never takes roles from the identity provider.** Sign-in looks up `users(oidc_issuer, oidc_subject)` and an active `memberships` row. Provisioning is closed: "Email alone is not identity" (`src/auth.js`). |
| Role checks | `canManage()`: a superintendent manages any role, an IT admin a fixed list, a principal only their school's list. Nobody grants themselves a role, and an SRO needs the district SRO policy. Every grant is audited. |
| Student roster sync | OneRoster 1.1/1.2, Ed-Fi and PowerSchool connectors. Each needs connector approval by a **different** district lead, a preview dry run, and two-person schedule approval. |
| Class rosters | Teachers are matched to existing EduOS teachers by email at the same school. **No accounts are created.** Ambiguous matches go to a person. |

The B9 brief is "feed `memberships` without bypassing the existing role checks". The gaps below are where today's design makes districts do that by hand, and what a feed would have to respect.

## Gaps

### 1. One identity provider per deployment

`OIDC_ISSUER` is one value per deployment. A self-hosted district sets it to its own Google or Entra tenant, so that case is fine. A **hosted** deployment serving several districts can't give each district its own Google or Entra tenant directly.

Two ways to fix it:

- **(a) A broker as the one issuer:**
  - Keycloak, self-hosted: one identity provider per district, or one realm per district behind a front realm.
  - Or WorkOS SSO (SaaS): one connection per district.

  **No EduOS code change.** That's the documented path.
- **(b) Several issuers in EduOS:** a `district_identity_providers` table (issuer, client ID, a secret reference, an allowed Google `hd` or Entra `tid`). `/auth/login` would take a district hint (host name or a district picker). `oidc.js` already validates one issuer; it would cache one metadata and JWKS per issuer.

**Decision 1:** recommended **(a) Keycloak now**, and (b) only if hosted districts outgrow one broker. Either way, choose before districts go live (see the next section).

**Subject stability.** Accounts bind to `(oidc_issuer, oidc_subject)`, so **changing the issuer later re-keys every account.** The subject also differs by provider:
- Google's `sub` is the stable account ID.
- Entra's `sub` is pairwise per application, while `oid` is the tenant-wide user ID.
- A broker issues its own subject.

Moving a district from direct Google to Keycloak means every user has to be mapped again. The plan's PR would add a short "choosing the issuer" note to `INTEGRATIONS.md`.

### 2. Staff accounts are created one by one

An administrator creates each staff user (`POST /api/users`) and types that person's OIDC subject, which they usually don't know before the person's first sign-in. For a district with 2,000 staff, that blocks rollout. `INTEGRATIONS.md` lists it under "Not yet: staff accounts from these systems".

**Proposed: staff proposals, not provisioning.**

1. **Read.** A connector that's already approved reads staff: OneRoster `/teachers` (ClassLink Roster Server is OneRoster), Ed-Fi `staffs` or PowerSchool `/staff`, which SIS-04 already reads. Or, see Decision 3, a directory feed.
2. **Propose.** Each person becomes a row in a new `staff_account_proposals` table: district, school, external ID, display name, work email, and the **proposed role, `teacher` only**. Nothing is created yet. The table gets forced RLS, `tenant_isolation`, restrictive school scope and the chief-of-staff lockout; INSERT goes to the sync's service identity only.
3. **Approve.** A principal approves proposals for their own school, or an IT admin or superintendent for any school, through the **same `canManage()` checks and audit** as `POST /api/users`. Approving creates the user (no subject yet) and the membership. The sync never grants a role by itself, and never proposes `principal`, `it_admin`, `superintendent`, `chief_of_staff`, `sro`, `nurse` or `counselor`: those stay manual.
4. **Bind on first sign-in**, the security-sensitive step. An approved account with no subject binds to the first sign-in only if all of these hold:
   - the issuer is the district's;
   - the email is verified under the existing `OIDC_EMAIL_VERIFICATION` rule;
   - the email matches exactly;
   - the token's Google `hd` or Entra `tid` matches the district's configured domain or tenant;
   - the proposal was approved within the last 30 days.

   The bind is audited, and the IT admin sees it.

   **Decision 2:** accept this narrow email-based first bind, or keep subjects typed by hand.
   - *Against:* the code says email alone isn't identity. That's why this needs the domain or tenant check, a verified email and a prior human approval, not email alone.
   - *For:* without it, gap 2 isn't solved.

### 3. Directory feeds: WorkOS, Clever, ClassLink

- **ClassLink:** SSO is OIDC (gap 1 covers it) and rostering is OneRoster (the existing connector). **No new code.**
- **Clever:** SSO is OAuth 2 / OIDC (gap 1). Rostering uses Clever's own API, not OneRoster, so it needs a **new connector**. Most Clever districts can also export OneRoster through their SIS.
- **WorkOS Directory Sync** (SCIM from Google/Entra/Okta): a SaaS vendor that would hold the staff directory (names, emails, groups). No student data is needed, but it's still third-party sharing that needs approval.

**Decision 3:** which feed first. Recommended: the existing OneRoster connector, for ClassLink and OneRoster-capable SIS. Add Clever or WorkOS only for a named district that needs it, after vendor review.

### 4. Leavers keep access until someone notices

When staff leave, their EduOS membership stays active until an administrator removes it.

**Proposed:**
- When an approved connector's staff feed stops listing someone for two consecutive syncs, set their sync-created membership to `inactive` and audit it. Removing access is the safe direction.
- Outage guard, mirroring the class-roster rule: if a sync would deactivate more than 10% of a school's synced staff, it stops and tells the IT admin instead.
- Memberships a person granted by hand are never touched.

**Decision 4:** whether to automate this, or keep it manual with a "no longer in the SIS" report.

### 5. `memberships` is guarded by the API only (B6 finding)

`memberships` has RLS enabled but not forced, with a permissive `USING (true)` policy (db/186), so the database doesn't stop a buggy sync from writing another district's membership.

**Proposed:** approval goes through a `SECURITY DEFINER` function, `eduos_approve_staff_proposal(proposal_id)`. It re-checks in SQL:
- the caller's role and school with `eduos_ctx_role()`, never an owner-trusting helper;
- the proposal's district against `eduos_ctx_district()`;
- the role is `teacher`.

It has a fixed `search_path`, `REVOKE ALL … FROM PUBLIC`, and a grant only in the template. Direct-SQL negative tests cover: another district, another school for a principal, self-approval, and an elevated role.

**Decision 5:** do this alone, or with the wider `memberships` tightening that B6 left open.

## Delivery (after decisions)

1. **Docs:** an issuer-choice note in `INTEGRATIONS.md` (Decision 1). No code.
2. **Staff proposals:** migration, definer function, grants, the read side in the existing connectors, approval routes, and the web and Flutter approval screens. Every RLS and permission path gets a negative test. This is the large PR; scope it with ENG-04 first.
3. **First-sign-in binding**, if Decision 2 is yes.
4. **Leaver deactivation**, if Decision 4 is yes.
5. **Multi-issuer (gap 1b)**, only if needed.

## Not in scope

- Taking roles, groups or school assignments from the identity provider.
- Creating parent or pupil accounts from a directory. Families join through EduOS's own consent flows.
- Moving students between schools from a feed: no automatic student transfers.
- Writing anything back to the SIS or the directory.
