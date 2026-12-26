# SEC-09: quantum-safe cryptography requirements and plan

ENG-04 brief with an ENG-05 plan. **Status: approved by the owner on 23 December 2026 ("Use all 8", section 9). All nine slices are built. Slice 3 merged on the owner's own OK ("No nodes, merge it", 23 December 2026), and slice 9 merges only on it.** Inventory taken from `main` at `2917e3f` on 23 December 2026. It continues #400, which moved the web edge to quantum-safe key exchange and noted "App-level X25519/Ed25519/RS256 not yet migrated".

## 1. The problem

- **Problem:** A large quantum computer could break the public-key methods EduOS uses: Ed25519, X25519, RSA and P-256. Two different things then go wrong.
  - **Key exchange:** someone who copies encrypted data today could read it later. This risk exists now, for any data that stays sensitive for years. A child's name, school and pick-up adults do.
  - **Signatures:** someone could forge a district's, a school node's or Master Control's signature. This starts only once such a computer exists, but a signature that must be believed for decades, like a student's history file, has to be replaced before then.
- **Why now:** NIST's final IR 8547 (27 October 2026) deprecates RSA, ECDSA, EdDSA and elliptic-curve key agreement after 2030 and disallows them after 2035 [1]. On 2 December 2026 the NSA told operators of national security systems to speed up their move, citing recent findings that affect some systems in use [2]. One respected cryptographer reads that advisory as meaning 256-bit elliptic curves, which include Ed25519 and X25519, may already be weaker than believed. The NSA has not said so [3][4]. EduOS isn't a national security system and none of these dates binds a school district by itself. They are the best planning dates available.
- **Users and context:** districts, homeschool families and private schools; the operators of Master Control and of EDEN school nodes; state associations; stream viewers with passkeys.
- **Current behavior:** section 3 lists every use.
- **Desired outcome:** everything EduOS signs or encrypts for itself holds up against a quantum computer, old signed files still open, and what depends on others is listed with what has to happen first.

### What this would protect, and what it wouldn't

It would protect: the sealed copy of a school's data kept for its partner node, teacher files on USB drives, phone-app traffic to the server, and the signatures on policies, exchange reports, eligibility attestations, association messages, student history files, teacher packages and school nodes.

It would **not** make EduOS as a whole quantum proof:

- Anything already copied stays as exposed as it is today. New encryption can't reach back.
- Website certificates, app-store signatures, passkeys held by phones, and sign-in tokens from a district's identity provider change only when their makers change them (section 3C and 3D).
- It does nothing about stolen passwords, a compromised server or a leaked secret.
- It is not a compliance claim. No FIPS validation, audit or certification is part of this work.

## 2. Scope

- **In scope:** the signing and sealing code EduOS owns (section 3A and 3B), the Node and Flutter versions that carry the new methods, the columns too small for the new keys, tests and docs.
- **Out of scope:** new features on any signed file, automatic key rotation, hardware key storage, certificates, store signing, staging, CodeQL and provider credentials.
- **Dependencies:** Node 24 or later (section 4). No new app dependency.
- **Authority:** unchanged. Nobody gains or loses the right to sign, send, read, approve or revoke anything. Row-level security and grants stay as they are.

## 3. Inventory: every public-key use on `main`

"Must hold for" is how long the signature must be believable or the contents must stay secret.

### 3A. Signatures EduOS makes and checks itself

| # | What it protects | Where | Today | Must hold for | Decision |
|---|---|---|---|---|---|
| 1 | School node identity: root, district and node certificates, signed requests, signed bundles (EDEN) | `src/eden/crypto.js`; used by `hub.js`, `node.js`, `runtime.js`, `authority-cli.js` | Ed25519 | Root 10 years, district 2 years, node 1 year; requests 5 minutes | Add ML-DSA-65 beside Ed25519 (slice 3) |
| 2 | Policy bundles from Master Control | `src/federation/policy-bundle.js`, `key-ring.js`; `src/master-control/app.js`, `integrity.js`, `security.js`, `verify.js`, `security-check.js` | Ed25519 | Until the next release, then as a record | Add ML-DSA-65 (slice 4) |
| 3 | Federal district list from Master Control | `src/federation/district-directory.js`, `src/federal-directory-routes.js` | Ed25519, same key as 2 | About a year | Add ML-DSA-65 (slice 4) |
| 4 | Exchange agreement terms from Master Control | `src/federation/exchange.js` (`signTerms`, `verifyTerms`) | Ed25519, same key as 2 | The agreement | Add ML-DSA-65 (slice 4) |
| 5 | District exchange reports to Master Control | `src/federation/exchange.js` (`signEnvelope`, `checkEnvelope`), `src/exchange-routes.js` | Ed25519 | Years, as a record | Add ML-DSA-65 (slice 5) |
| 6 | Athlete eligibility attestations | `src/federation/eligibility.js`, `src/association-attestation-routes.js` | Ed25519, same key as 5 | 1 to 30 days | Add ML-DSA-65 (slice 5) |
| 7 | Game challenges, rosters, travelling medical cards, association sanctions, appeals and officials | `src/federation/challenge.js`; `athletic-challenge-routes.js`, `athletic-medical-card-routes.js`, `state-association-routes.js` | Ed25519, same key as 5 | A season; appeals and sanctions longer | Comes with 5 through the shared code. Low risk: the same server signs and checks these |
| 8 | Student history files between districts | `src/history-transfer.js`; `history-transfer-routes.js`, `history-import-routes.js` | Ed25519; the receiving office confirms a fingerprint by phone | **Decades** | Add ML-DSA-65 (slice 6). The longest-lived signature EduOS makes |
| 9 | Portable teacher packages | `src/portfolio-package.js`; `portfolio-routes.js`, `storage-routes.js` | Ed25519 | A career | Add ML-DSA-65 (slice 6) |
| 10 | Operator approvals for NCES imports and boundary publication | `scripts/nces-import-authorization.js`, `scripts/boundary-publication-authorization.js` | Ed25519, signed offline | 24 hours at most | Require an ML-DSA-65 key instead (slice 7) |
| 11 | Wallet credentials (Open Badges) | `src/wallet/vc.js`, `src/wallet-routes.js` | Ed25519 (`eddsa-jcs-2022`, `did:key`) | **Decades** | Check the credential against the school's own record now (slice 8). Leave the signature format until W3C finishes: its quantum-resistant suites are a first draft marked "do not use it in any production setting" [5] |

### 3B. Encryption keys EduOS makes itself

| # | What it protects | Where | Today | Must hold for | Decision |
|---|---|---|---|---|---|
| 12 | DECN continuity and return packages: learners' names, numbers and grades, staff, rosters, bus riders, pick-up adults, passes and restrictions | `seal` and `open` in `src/eden/crypto.js`; `src/eden/node.js`; stored in `eden_continuity_packages` and `eden_failovers` (`db/015`) | X25519, HKDF-SHA256, AES-256-GCM | **A childhood and longer** | Add ML-KEM-768 (slice 3). The only children's data EduOS itself encrypts with a breakable key |
| 13 | Teacher package files on an approved drive | `src/portfolio-file.js`, `src/storage-routes.js`; key in `storage_devices` (`db/114`) | X25519, HKDF-SHA256, AES-256-GCM | A career. Lessons, with student names screened out | Add ML-KEM-768 (slice 6) |

For 12, the district server keeps only the newest package per node, and the connection that carries it already uses quantum-safe key exchange in production (section 4). What's left is someone who copies that row, or a database backup holding it, and waits.

### 3C. Signatures others require

EduOS can't change these alone. Each waits for the named party.

| Use | Where | Today | What has to happen first |
|---|---|---|---|
| Learning tool launches, tool tokens, key set (LTI 1.3) | `src/lti.js` | RS256 | The tools and 1EdTech's security framework accept ML-DSA. I couldn't confirm its approved algorithm list |
| District and viewer sign-in tokens | `src/oidc.js`, `src/viewer-auth.js`, `src/master-control/oidc.js` | RS256, ES256 | A provider signs with ML-DSA. `jose` 6.3.1, already installed, supports it (RFC 9964), so it becomes a change to three allow-lists |
| Sign in with Apple client secret | `src/viewer-auth.js` | ES256 | Apple |
| Phone notifications | `src/push.js` | ES256 (Apple), RS256 (Google) | Apple and Google |
| Stream playback addresses | `src/stream-playback.js` | RS256 | Mux |
| Viewer passkeys | `src/webauthn.js`, `src/viewer-auth.js`, `public/watch/watch.js`, `db/337` | ES256, RS256 | **Partly EduOS's.** 1Password and Dashlane already make ML-DSA passkeys; Apple, Google and Windows don't yet [6]. EduOS refuses them today, because `COSE_ALGS`, `coseToJwk` and the `db/337` check allow only the two old kinds. Slice 7 lets them in |

All of these except passkeys are signatures that last minutes to an hour, so a future quantum computer can't make use of old ones.

### 3D. Connections, hosting and stores

| Use | Where | State |
|---|---|---|
| Browser to server | Caddy 2.10 in `docker-compose.yml`, `deploy/school-node/compose.yml`, `edge-platform/eduos/quadlet/eduos-school-edge.container` | **Key exchange already quantum-safe** when the browser supports it: X25519MLKEM768 is on by default [7] and `dev/smoke.mjs` proves the edge offers it. Older browsers still get the old kind |
| Server and node outgoing HTTPS | Node | **Already offers it.** Default Node 22.24 and 24.24 clients connected to a test server that accepts only X25519MLKEM768. Whether it's used depends on the other side |
| **Phone, tablet and Windows app to server** | `mobile/flutter/lib/core/api_client.dart` (Dart's own HTTP client), Flutter pinned in three workflows | **Closed by slice 2.** With Flutter 3.24.5 (Dart 3.5.4) the app was refused by a test server that accepts only X25519MLKEM768; with 3.47.9 (Dart 3.13.7 [8]) it connects. App versions installed before the upgrade still use the old kind |
| Server to a remote database | `src/db.js` | The default setup keeps the database on a private network with no TLS. For a remote one, PostgreSQL 16 allows a single curve; PostgreSQL 18 accepts a list, which needs setting [9]. Hosting's choice |
| Website certificates | Caddy and Let's Encrypt | Waits for the certificate authority. Let's Encrypt aims to offer quantum-safe certificates in early February 2027, with no firm date [10] |
| Remote maintenance (SSH) | `edge-platform/eduos/butane/*.bu`, `scripts/eduos-edge-config.py` | Key exchange is quantum-safe by default from OpenSSH 10.0. OpenSSH's own page lists no quantum-safe login keys yet [11] |
| App signing | Android, iOS, Windows, Roku workflows | The stores and platforms. Android 17 can check a second ML-DSA signature [12]. Store signing is on the launch-readiness list, not here |
| Node identity service (SPIFFE) and image signing (cosign) | `edge-platform/eduos/authority/*.py`, `edge-platform/eduos/.github/workflows/build-eduos.yml` | The first is a stub and the second sits in a nested folder GitHub doesn't run. Nothing to change until they're real |
| Saved sign-in on Android | `flutter_secure_storage` | An RSA key in the phone's own key store wraps an AES key. Reaching it needs the phone itself |

### 3E. Already fine

| Use | Where | Why |
|---|---|---|
| SHA-256 hashes: ledger chain, file checks, token and session hashes | 86 call sites across server, web and tools; no MD5 or SHA-1 found | NIST doesn't expect to move away from SHA-2 [1] |
| HMAC-SHA256: CSRF, webhooks, stream tokens, S3 requests, derived ids and keys | 18 call sites | Same |
| AES-256-GCM: stored provider credentials, launch hints, both sealed formats | `src/commerce/secrets.js`, `src/integrations/secrets.js`, `src/lti.js`, 3B above | Same for AES |
| Browser offline queue | `public/app/app.js` | AES-256 key that never leaves the browser |
| Pick-up pass codes | `src/safety-model.js` | scrypt; no public-key step |
| Random tokens and links | `crypto.randomBytes`, 16 to 32 bytes | Long enough |

Tests and demo tools also use RSA, P-256 and Ed25519 (`dev/dev-idp.js`, `dev/lti-tool.js`, `scripts/dev-up.sh`, `test/helpers/fake-passkey.js`). They follow whatever they stand in for.

## 4. The replacement, and what the runtime supports

| Job | Replacement | Standard |
|---|---|---|
| Signing | **ML-DSA-65 next to Ed25519**; both must pass | FIPS 204 [13]; NIST accepts two signatures together when at least one is approved [1] |
| Key exchange | **ML-KEM-768 next to X25519**; both secrets go into the existing HKDF | FIPS 203 [14]; combining is approved in SP 800-227 [15] |

Keeping the old method alongside costs little and means a flaw found later in the newer method doesn't leave EduOS with nothing. It also lets a district that hasn't upgraded keep checking the Ed25519 half.

Measured here, on Node 24.24.0 with OpenSSL 3.5.10:

| | Result |
|---|---|
| Node 22.24.0 (what EduOS ran before slice 1) | **Refuses** `ml-dsa-65` and `ml-kem-768` key types, though its OpenSSL is the same version |
| Node 24.24.0 | Makes, signs, checks, seals and opens with both. No package needed |
| Same 32-character secret, new label | Gives the same ML-DSA-65 key every time, so EduOS still stores no private key and **no new secret has to be set** |
| Speed | About 0.8 ms to sign, 0.15 ms to check |
| Size in base64 | Signature 4,412 characters (Ed25519: 88); public key 2,632 (60); ML-KEM public key 1,608 (60) |
| Existing tests | All 1,744 unit tests give the same result on both (1,743 pass, 1 is skipped) |

Node 22 support ends on 30 April 2027 whatever happens here. Node 24 runs to 30 April 2028 and Node 26 to 30 April 2029 [16].

**Not chosen:** a new library (Node has the methods); ML-DSA-87 and ML-KEM-1024 (meant for national security systems, about 40% larger signatures, see question 3); SLH-DSA for the root certificate (a third method to maintain for one certificate); X.509 for school nodes (a rewrite this doesn't need).

## 5. How it works

**Signed files (slices 4 to 6).** Seven modules repeat the same sign-and-check lines. They move to one shared pair of functions in `src/federation/policy-bundle.js`, where the others already get `canonical`, `sha256` and `parsePublicKey`. The signature gains one field and nothing else changes:

```json
"signature": { "alg": "Ed25519", "keyFingerprint": "…", "sha256": "…", "value": "…",
               "pq": { "alg": "ML-DSA-65", "keyFingerprint": "…", "value": "…" } }
```

- **Older EduOS versions keep working.** They read `alg`, `keyFingerprint`, `sha256` and `value` and ignore `pq`: today's `verifyBundle` accepted a bundle with the extra field, and today's key ring read the Ed25519 half of a key pair. The database checks on these messages look only at `sha256`.
- **A signer's public key becomes a pair,** both keys joined by a dot, in the same settings and columns as today (`MC_POLICY_PUBLIC_KEY`, an agreement's producer key). The key ring already accepts several keys, so districts can add the pair before Master Control starts using it.
- **Removing the new signature must not help an attacker.** Once EduOS knows a signer's pair, a file from that signer without a valid `pq` part is refused (`missing_quantum_safe_signature`), never treated as an old file. Every slice has a test for this.
- **Fingerprints people compare cover both keys.** Master Control and exchange keys are pasted, so their fingerprint shows both parts, joined by a dot like the keys. The first part, unchanged from before, still names the key in the registry, in signatures and in `MC_POLICY_REVOKED_KEYS`: nothing already recorded or revoked changes meaning. A history file's fingerprint is read over the phone, so slice 6 gives it one 32-character number computed from both.

**School nodes (slice 3).** Certificates, requests, bundles and sealed packages go to a version 2 that carries both signing keys and both sealing keys. Sealing uses a fresh X25519 key and an ML-KEM-768 encapsulation. Both shared secrets, both public keys and both exchange values go into HKDF, because NIST warns that mixing only the secrets loses protection [15]. The root key is made again offline and each node enrols again.

**Teacher drive files (slice 6).** The unlock code stays 52 characters. EduOS derives both private keys from it, so nobody types a longer code. A drive approved before the change keeps opening its old files with its old code, and needs approving once more to get a quantum-safe one.

**Wallet (slice 8).** The verify page already asks the school's database whether a credential is active. It will also compare the achievement, type and issue date with that record. A forged file then fails even if its signature passes. The holder's name isn't compared, so someone who could forge a signature could still put another name on a real credential they have a copy of. Comparing it means letting the public verify endpoint read the learner's name, which is a separate decision.

## 6. Old signatures and stored data

- **Old signed files keep opening.** EduOS keeps checking Ed25519-only files from a signer whose pair it doesn't have, and shows "signed with the older method" on the student history and teacher package screens.
- **Nothing old is re-signed or rewritten.** A new signature today can't prove what was true then. Accepted imports already record when they were checked and by whom.
- **Sending again:** a district that wants a stronger copy of a history file can make the transfer again. The old copy can't be recalled.
- **Stored continuity packages** are replaced by the next hourly send. Database backups made before then still hold the old kind until the operator's own backup retention removes them.
- **Cut-off:** 31 December 2027 (question 4) is the last day EduOS accepts Ed25519-only files, counted until it has ended everywhere. After it, a server that still knows only Master Control's older key refuses new policy files until its operator adds the two-part key. Files accepted before then, and Master Control's own records, stay as they are. A code change moves the date (`OLDER_SIGNATURE_ENDS`).

## 7. Slices

One PR each, from `main`, in this order. Migration numbers are taken when each PR opens, because other PRs are adding migrations at the same time.

| Slice | Outcome | Blocked by | Database | Rollback |
|---|---|---|---|---|
| 1. Node 24 (**built**) | Server, Master Control, nodes and CI run Node 24. `Dockerfile` digests, `package.json` engines, seven workflow entries, `AGENTS.md` and the docs that name Node 22. No crypto change | Nothing | None | Previous image |
| 2. Flutter upgrade (**built**) | Phone, tablet and Windows apps use quantum-safe key exchange. A CI step connects the app's own HTTP client to a server that accepts nothing else | Independent | None | Previous version pin |
| 3. School nodes (**built**) | Items 1 and 12 | 1 | Wider key columns on `eden_nodes` | Nodes enrol again on the old version |
| 4. Master Control signing (**built**) | Items 2, 3 and 4, and the shared functions | 1 | Wider `signing_keys.public_key` in Master Control | Older versions ignore the new field |
| 5. District signing (**built**) | Items 5, 6 and 7 | 4 | None found | Same as 4 |
| 6. History and teacher files (**built**) | Items 8, 9 and 13. May split in two if the diff is large | 4 | Wider columns on `portfolio_packages` and `storage_devices` | Same as 4; new drive files need the new version |
| 7. Passkeys and import approvals (**built**) | ML-DSA passkeys accepted; item 10 | 1 | `db/337` algorithm and key-type checks | Viewers fall back to an older passkey or provider sign-in |
| 8. Wallet record check (**built**) | Item 11 | Independent | One function returns three more fields | Previous function |
| 9. Cut-off (**built**) | Ed25519-only files refused | 3 to 6, and the date in question 4 | None | Revert the PR |

Slices 1 and 2 are toolchain moves and carry the most regression risk, so each lands alone. A merge isn't a rollout: Master Control's operator still has to publish the new key pair and districts still have to add it, using the FED-08 rotation steps that already exist.

The roadmap row goes in with slice 1.

## 8. Acceptance and verification

| Requirement | Evidence |
|---|---|
| Both signatures are needed once a pair is known | Unit tests per format: valid; Ed25519 half altered; ML-DSA half altered; `pq` removed; `pq` from another key. Only the first passes |
| Old files still open; old versions still read new files | Files signed by today's code are saved as test data and checked by the new code, and the reverse |
| A secret always gives the same key | A fixed test secret with its expected fingerprint, so a Node or OpenSSL update can't change keys unnoticed |
| Sealed packages need both keys | Opening with either private key wrong fails, and so does changing either exchange value |
| Only the partner node can open a package | Existing `test/integration/eden-decn.test.js` cases, plus a third node with a valid certificate |
| Revoked and unknown keys are refused | `key-ring.test.js` and `key-rotation.test.js`, repeated with pairs |
| No role gains access | Existing row-level security, grants, route and role tests run unchanged; new columns need no new grants |
| Upgrade keeps data | `upgrade-path.test.js` with an `eden_nodes` row from before. The columns on `portfolio_packages` and `storage_devices` are newer than that test's starting release, and their migration only raises a length limit |
| Phones use quantum-safe key exchange | The slice 2 CI connection |
| Screens | Wording only: "signed with the older method". Browser smoke with axe. The phone app has no screen for these files, so it has no such words to test |

Governance: forced row-level security, tenant boundaries and least privilege are untouched. No data goes to anyone new. Logs and audit events keep carrying fingerprints and never keys or contents. None of the blocked capabilities is involved.

## 9. Owner's answers (23 December 2026)

The owner answered "Use all 8", which takes the suggested answer to each question below. Slice 3 (school nodes) and slice 9 (cut-off) still wait for the owner's OK before they merge.

The questions as asked:

1. **Which Node version?** Node 24 (suggested): the smallest step, tested here, supported to April 2028. Or Node 26: supported a year longer, but a bigger jump that hasn't been tested.
2. **Old and new methods together, or only the new?** Together (suggested), for the reasons in section 4.
3. **How strong?** ML-DSA-65 with ML-KEM-768 (suggested), the level NIST recommends as the default for key exchange [1]. Or the largest sizes, which the NSA requires for national security systems.
4. **When does EduOS stop accepting files signed only the old way?** 31 December 2027 (suggested), three years ahead of NIST's 2030 date because of this month's warnings. Until then they open with a notice.
5. **Is any real district or school node running EDEN today?** The plan assumes none (suggested), so slice 3 replaces the format and nodes enrol again. If one is live, slice 3 also needs a period where both formats work.
6. **Upgrade Flutter as part of this?** Yes, as slice 2 (suggested). It closes the largest gap but touches every phone screen. Or leave it for the mobile work already under way.
7. **Accept quantum-safe passkeys from stream viewers now?** Yes, in slice 7 (suggested). Few people have one yet.
8. **How do these PRs merge?** On green for slices 1, 2, 4, 5, 6, 7 and 8, with 3 and 9 waiting for you (suggested), because 3 replaces the node keys and 9 starts refusing files.

## 10. Not verified

- Flutter, browser, Docker and the `verify-eduos` skill weren't run here. Each slice's PR says what ran for it.
- Slice 2: the iOS and Windows builds. CI compiles Android only, and the iOS simulator job is switched off.
- The NSA advisory itself couldn't be opened. Its content here comes from the NSA's press release and two independent readings [2][3][4].
- Whether any district, node or signed file exists in real use (question 5).
- What 1EdTech, Apple, Google and Mux plan.

## Sources

Read on 23 December 2026.

1. NIST IR 8547, final, October 2026: https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8547.pdf
2. NSA press release, 2 December 2026: https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/
3. PQC Security on the advisory, 4 December 2026: https://pqc-security.org/articles/nsa-december-2026-post-quantum-advisory-elliptic-curves
4. Filippo Valsorda, "What to Make of the NSA Advisory": https://words.filippo.io/nsa-advisory/
5. W3C Quantum-Resistant Cryptosuites v1.0, First Public Working Draft, 16 June 2026: https://www.w3.org/TR/2026/WD-vc-di-quantum-resistant-1.0-20260616/
6. Corbado, passkey support for ML-DSA, updated 20 December 2026: https://www.corbado.com/blog/are-passkeys-quantum-safe
7. Caddy 2.10.0 release notes: https://newreleases.io/project/github/caddyserver/caddy/release/v2.10.0 and RFC 10024: https://www.rfc-editor.org/info/rfc10024/
8. Dart changelog: https://github.com/dart-lang/sdk/blob/main/CHANGELOG.md
9. PostgreSQL 16: https://www.postgresql.org/docs/16/runtime-config-connection.html and 18: https://www.postgresql.org/docs/18/runtime-config-connection.html
10. Let's Encrypt, 3 December 2026: https://letsencrypt.org/2026/12/03/crypto-algorithms
11. OpenSSH post-quantum page: https://www.openssh.org/pq.html
12. Android APK Signature Scheme v3.2: https://source.android.com/docs/security/features/apksigning/v3-2
13. FIPS 204: https://csrc.nist.gov/pubs/fips/204/final
14. FIPS 203: https://csrc.nist.gov/pubs/fips/203/final
15. NIST SP 800-227, September 2025: https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-227.pdf
16. Node.js release schedule: https://github.com/nodejs/Release/blob/main/schedule.json; crypto API, with ML-DSA from 24.6 and ML-KEM from 24.7: https://nodejs.org/docs/latest-v24.x/api/crypto.html
