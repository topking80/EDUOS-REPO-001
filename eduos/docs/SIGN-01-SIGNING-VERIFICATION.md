# User verification for signings (SIGN-01, ENG-04 brief)

Status: **decided** (owner, 6 December). Slice 1 built; later slices listed in section 5.

## 1. Problem

The owner's rule: "All signings should use user verification to establish custody of the agreement." Today a parent signs a permission slip, a consent or an attestation with a signed-in session and a typed name. A session left open, or a shared device, is enough to sign for someone else. The aim: the person at the screen must prove they are the signed-in user at the moment they sign, and the proof must be tied to the exact agreement.

## 2. Decisions (owner, 6 December)

1. **Mechanism:** a fresh sign-in at the moment of signing, with the district's own sign-in provider. No new dependency. A passkey with device verification (WebAuthn) was offered and not chosen.
2. **Scope:** every signing route, now, in slices. Screens that sign today stop working until the owner updates them to ask for the verification first (the web and Flutter apps are the owner's).

## 3. How it works

1. The signed-in person asks `POST /api/signing/verifications` with the kind of agreement and what they are signing (for a permission slip: the slip, the learner and the decision). The server works out the hash of those exact terms in the database and returns the sign-in provider's address (`authorizeUrl`, with `prompt=login` and `max_age=0`).
2. The person's browser goes there and signs in again. The callback checks that the provider's subject is the signed-in user, that the provider reports an `auth_time` after the request began, and that the session is still live. It records one `signing_verifications` row (ten minutes to use) and returns the browser to `/` or `/app/` with `?verification=<id>`. No session is created or changed.
3. The signing route sends `verificationId` with the signature. The signature's insert trigger consumes the verification: it must be the caller's own, from this session, for this kind and these exact terms, unused and unexpired. Direct SQL as the runtime role gets the same refusal (23514).
4. The signature keeps the verification's id, so it shows when and how the person was verified (`method`, `authenticated_at`, `verified_at`). No names, no free text.

## 4. Slice 1 (this change)

- `db/249_signing_verifications.sql`, `src/signing-routes.js`, the callback in `src/auth.js`.
- First signing covered: guardian permission-slip signatures (`POST /api/permission-slips/:id/sign` now needs `verificationId`).
- Native apps: the phone app sends `next: "native"` with its `appRedirect` (exactly one of `NATIVE_APP_REDIRECT_URIS`, the native sign-in list), and the proof comes back on that redirect (`db/395`). The proof alone does nothing: a signature also needs the session that asked for it.
- Retention: unused or expired verifications hold only IDs and a hash. A purge of old unreferenced rows is not built yet.

## 5. Later slices

Media consents (done in slice 3, `db/251`: approvals only, since denying or withdrawing protects the child and never waits on a sign-in; `db/053`, `db/057`, `db/223`), wellbeing, athlete-sharing and association consents (done in slice 4, `db/252`: yes only; opting out and revoking never wait; `db/063`, `db/115`, `db/159`), eligibility attestations (done in slice 5, `db/253`: the athletic director certifies; withdrawing never waits), the ATH-14 district sports slip (`db/372`: a guardian's yes for one child on one slip version; declining, which also withdraws a yes, never waits; the slip is signed through a definer, so the definer consumes the proof), trip permissions (done in slice 2, `db/250`; OPS-11 slice 2a, which waits for this), and any signing added later. Each slice adds its kind to `src/signing-routes.js` and a trigger like `eduos_slip_signature_verify`.

Web app (13 December, audit fix): `withSigning()` in `public/app/app.js` asks for the verification, sends the person to the sign-in, and on return (`/app/?verification=…`) keeps the proof in memory and reopens the screen; the next press signs. Wired for permission slips, eligibility attestations, wellbeing opt-ins, a family's yes to the athletic association, MaxPreps or Hudl sharing, and the district sports slip. The Flutter family forms screen does the same through the system browser for permission slips, wellbeing opt-ins, sports and association sharing and the district sports slip; backing out sends nothing. Its staff and other signing screens have no signing action.

Retention (slice 6, `db/254`): the nightly job purges proofs never used after `RETENTION_SIGNING_VERIFICATION_DAYS` (default 30), and used proofs once no signed record points at them (found from the foreign keys, so new slices need no change here).
