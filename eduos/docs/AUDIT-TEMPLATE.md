# Audit template (ENG-02)

Use this for a repository or subsystem audit, by a person or a coding agent. It adapts [Ponytail](https://github.com/DietrichGebert/ponytail)'s audit method (MIT, see `THIRD-PARTY-NOTICES.md`) and adds EduOS's own checks. An audit is a report and changes no code; fixes go in their own pull requests, one item each.

## 1. Map first

- Say what you're auditing: a folder, a subsystem (for example "Health Office" or "Class Share"), or the whole repo.
- Read its README or design doc, the migrations, the routes, the web and Flutter screens, and the tests.
- State the expected load: one school, a district, many districts at once. Judge scale against that.
- Trace the main flows end to end: where data comes in, what's stored, who can read it, where it leaves (notifications, exports, integrations, logs).
- Go deep where a mistake costs the most: children's data, health, safety, money, authorization, background jobs. Say which parts you didn't read.

## 2. Look for

1. **Bug:** a wrong result, a crash, or a missed edge case: empty, zero, the last item, time zones and school-local dates, daylight saving, a caller that disagrees with what a function returns.
2. **Risk:**
   - **access:** a role, school, family or district that can read or write what it shouldn't (IDOR, a missing restrictive policy, a definer that trusts the owner);
   - **injection;**
   - **secrets** in code or logs;
   - **data loss:** errors swallowed, writes outside a transaction, a transaction that rolls back an audit.
3. **Scale:** check-then-write races, work repeated by every process, lists that only grow, a query per item, per-process state that must be shared, limiters that count everyone together.
4. **Missing test:** risky logic (authorization, money, health, safety, data writes, a bug fix) with no test that fails when it breaks, especially **negative** tests run as the runtime role.
5. **Speed:** big slowdowns are problems; small wins are suggestions.
6. **Lean:** dead code, duplicated helpers, a dependency doing what a few lines can, an abstraction with one use.

### EduOS checks (every audit)

- Every table: `FORCE ROW LEVEL SECURITY`, `tenant_isolation`, the Chief of Staff closure, and no widened policy (`rls-coverage.test.js`).
- Every definer: `SET search_path`, an explicit `GRANT EXECUTE`, its own district and role checks, and no call to an owner-trusting helper.
- Every route: session or a PUBLIC entry (`route-inventory.test.js`); CSRF on writes; limiters after `requireSession`; `no-store` on sensitive responses.
- Every new permission: a negative test (another school, another district, another family, a revoked link, a custody restriction, a stale session).
- Notifications, logs, exports and error messages: no sensitive words or identifiers beyond what the recipient may see.
- Media and attachments: ClamAV, private storage, one-time or short-lived links, retention and legal holds.
- Consent and retention: set by the district, never assumed; nothing claims to meet a law.
- The blocked capabilities and the governance rules in `AGENTS.md`.

## 3. Check before you report

- Every finding needs a concrete case: "this role, with this request, gets this data" or "this input leads to this wrong result". No case, no finding.
- Before calling code unused, grep the whole tree, including tests, fixtures and string references.
- A `shortcut:` comment that names its limit is a decision, not a finding, unless the expected load already crosses it.
- Propose the smallest fix that works.

## 4. Report

Plain English, short sentences. Explain a technical term the first time.

Start with **What this does:** in two or three sentences, and the load you assumed.

Then the findings, numbered across all groups (at most 20; say how many smaller ones you left out):

- **Must fix:** a bug, an access or data-loss risk, or something that breaks at the expected load.
- **Should fix:** risky code without a test, real slowness, duplication, code that shouldn't exist.
- **Nice to have:** small improvements.

Each finding has five parts, one or two sentences each:

> 3. **Rate limit shared by every account** (`src/example-routes.js:L40`)
>    - **What this is:** The upload route limits each account to 30 uploads a minute.
>    - **Problem:** The limiter runs before `requireSession`, so `req.actor` is unset and every caller shares one counter. One learner can block uploads for the district.
>    - **Who is affected:** every account using the route.
>    - **Fix:** Move the limiter after `requireSession`. One line.
>    - **If we skip it:** Anyone can deny the route to everyone.

End with:

- **Verdict:** one line: healthy, or what to fix first.
- **Not checked:** what you didn't read or couldn't run.
