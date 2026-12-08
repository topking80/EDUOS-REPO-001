# Identity federation: acceptance tests (FED-04)

Criteria are from `docs/architecture/federation/fed-04-identity-federation.md` (at the repository root). The integration tests start the real Master Control server on PostgreSQL with fake OIDC providers (`test/integration/master-control.test.js`); the unit test is in `test/master-control.test.js`.

| Criterion | Test |
|---|---|
| The configured provider exists as `primary` from start-up | integration "trusted providers are registered by whoever governs their scope, after discovery confirms them" (the provider list is `["primary"]`) |
| The primary provider can't be suspended | same test (409) |
| A state can't vouch for the platform; a district can't register the state's provider; a state can't register a district's | same test (403 each) |
| Registration checks discovery first | same test (a dead issuer gives 422 `discovery failed`) |
| An invitation signs the invitee in once, on the provider it names | integration "invitations provision an account on first sign-in, with the provider's MFA and domain rules, once" (a second person using the code gets 403; the wrong provider gets 403; the account then signs in normally) |
| `requireMfa` refuses a sign-in with no second factor | same test (403 without `mfa` in `amr`) |
| `allowedEmailDomains` refuses another domain | same test (403 for `gmail.com`) |
| A provider vouches only inside its scope: an invitation or assignment outside it is a 422 | same test (`outside what tx-idp may vouch for`; `outside what this person's identity provider may vouch for`) |
| A district provider's accounts can hold district roles but never state roles | same test |
| An invitation is honored only while the inviter can still give the role, and again once they can | integration "an invitation is honored only while the inviter can still give the role; it can be revoked" |
| A pending invitation can be revoked; invitations list as pending, revoked, accepted or expired | same test (pending and revoked), and the expired-invitation test below |
| An expired invitation is refused and listed as expired | integration "an expired invitation is refused and listed as expired" (added with this document) |
| Disabling an account ends its sessions at once and blocks sign-in | integration "an invitation is honored only while…" (401 on the next request; 403 on sign-in) |
| Nobody re-enables themselves; a district doesn't manage a state's accounts | integration "account lifecycle: self-service limits, provider suspension, and stale-account review" (`cannot_enable_yourself`; 403) |
| Suspending a provider ends every session it vouched for and removes its sign-in option | same test (401; the option gives 404) |
| The stale-account review lists people you manage who hold roles but never signed in or haven't recently, and only those you manage | same test |
| Registration, invitations, disabling, enabling, status changes and revocations are in the audit log | same test (each action name is present) |
| Operator sign-out and logout work for who may and refuse the rest | integration "assignment revoke, node close, operator sign-out, logout, dataset list and health each work for who may, and refuse the rest" |
| A rotated provider secret takes effect at once, even at the same length, and can come from a mounted file | unit "a rotated provider secret takes effect at once, even at the same length, and can come from a mounted file" |

## Not covered by a test

- That a refused sign-in is audited with its reason (`mfa_required`, `email_domain_not_allowed`): the tests check the refusal, and the audit check lists only the actions above.
- That Master Control refuses to start when `MC_OIDC_ISSUER` no longer matches the stored primary issuer.
- That a production provider issuer must be https.
- That `retired` is final (`retired_is_final`).
- The invitation expiry limits (1–30 days, default 7) at creation.
- That anyone may disable their own account or sign themselves out (only `cannot_enable_yourself` is tested).
- That client secrets are never stored or logged (the unit test shows a rotated secret is used, not that none is persisted).
- SAML and SCIM are not built (the document says so).
