# Master Control administration: acceptance tests (FED-03)

Criteria are from `docs/architecture/federation/fed-03-master-control.md` (at the repository root). The integration tests start the real Master Control server on PostgreSQL as its own login (`test/integration/master-control.test.js`); the unit tests are in `test/master-control.test.js`.

| Criterion | Test |
|---|---|
| Master Control's database login can't read EduOS tables, and can't edit the audit log | integration "its database login can't read EduOS tables, and it refuses to start if it could" (`permission denied` on `public.students` and `public.users`; the audit log update is refused) |
| It refuses to start if its login can reach a table outside its schema | same test (a grant on `public.students` makes start-up fail with `can reach tables outside its schema`) |
| It imports none of EduOS's database, config or sign-in modules | unit "Master Control doesn't import EduOS's database, config or sign-in modules" |
| Only registered operators sign in; a change needs the CSRF token | integration "only registered operators sign in; changes need the CSRF token" (a stranger gets 403; a write without the token gets 403) |
| The first platform operator is created once | the suite's `before` step (the bootstrap script run a second time exits non-zero) |
| The platform enrols state authorities, districts and schools; a district needs a tenant reference and its state's jurisdiction | integration "the platform enrols state authorities, districts and schools; the model check refuses bad shapes" (422 with `tenant_ref is required` and `must share its parent's jurisdiction`) |
| Platform and state roles need `federation.roles.assign`; district roles only the district assigns, except its first superintendent, who is audited as `bootstrap: first_district_superintendent` | integration "platform/state roles use federation.roles.assign; district roles only the district assigns, apart from its first superintendent" and the audit test |
| The state can't staff a district; a role must fit the node's kind | same test (403, and 422 for a district role at a school) |
| Nobody assigns a role to themselves | same test (`cannot_assign_yourself`) |
| No one in Master Control reaches student records; student data can't be delegated outside its district | integration "no one in Master Control reaches student records" (platform and state are denied; the delegation is a 422) |
| A district can hand a specific job to its state for a time and take it back; only what was handed over is allowed; a delegate can't pass on authority they don't hold | integration "a district can hand its state a specific job for a while, and take it back" (`not_your_authority`) |
| Nobody delegates to themselves | integration "nobody delegates authority to themselves" (`cannot_delegate_to_yourself`; added with this document) |
| A state lock holds against its districts; a policy can only be set where the catalog allows; a new version replaces the old from its start date | integration "policies: the state locks staff MFA; the district can't undo it; quotas stay with the district" |
| Every decision is audited in a hash chain that shows tampering | integration "every decision is in a hash-chained audit log that shows tampering"; unit "audit hashes are canonical and change when any field changes" |
| A revocation needs a reason and can't be backdated; revoking twice is 409, and someone without the right gets 403 rather than "already revoked" | integration "assignment revoke, node close, operator sign-out, logout, dataset list and health each work for who may, and refuse the rest" |
| Closing a node, signing an operator out, logging out and the health endpoint work for who may and refuse the rest | same test |
| The console loads under a strict content security policy (`default-src 'self'`, `frame-ancestors 'none'`) | integration "the console loads with a strict content security policy" |
| The shipped catalog is the FED-02 contract's catalog | unit "the catalog shipped with the app is the FED-02 contract's catalog" |

## Not covered by a test

- The visibility rules of `GET nodes` and `GET nodes/:id` (a caller sees only nodes related to their roles; role holders show only with `audit.view` or a role-assigning capability there).
- That two changes at once run one after the other (each change runs in a serialized transaction); no concurrency test exists.
- The session cookie's attributes (`eduos_mc`, path `/mc`) and the `MC_RATE_LIMIT_PER_MINUTE` limiter. (The sign-in and per-account change limits are tested in `test/integration/master-control.test.js`.)
- Re-delegation limits beyond the "not your authority" case (the FED-02 engine's own unit tests cover the engine).
