# HD-06A — Supervised assistance architecture

**Status:** Proposed for product, security and privacy review. This document approves no provider, interface deployment, or change to a user's permissions.  
**Baseline:** EduOS main at `8176758`.  
**Owner for approval:** EduOS product/engineering owner and designated district privacy and security reviewers.

## Decision

Keep the most useful ideas from [OpenAI's ChatGPT Skydive](https://openai.com/index/meet-skydive/): visible progress, on-screen guidance, immediate interruption, and checking actions before they occur. Adapt them into the existing [Help Desk walkthroughs](HELP-DESK-ROADMAP.md) and [Help Desk Agent](HELP-DESK-AGENT.md), not a separate assistant or desktop-control product.

ChatGPT Skydive is the design reference, not the similarly named network analyzer. OpenAI's [Skydive system card](https://deploymentsafety.openai.com/gpt-6-1-terra/skydive) describes the desktop experience; its [public Computer Use API](https://developers.openai.com/api/docs/guides/tools-computer-use) is separately documented. Neither becomes a dependency of this design. EduOS does not need a desktop feed to show a teacher where to click inside EduOS.

## First workflow: teach a staff member to find accessibility help

In an isolated, synthetic EdOS web workspace, an authorized staff user opens **Help → Show me how** and selects **Find accessibility settings**. The walkthrough announces the next step, points to a registered Help control and waits for the staff member. It then shows the documented way to open Display settings; the actual navigation is done by the staff member. The guide never modifies a preference. Stop is always visible, returns focus to Help, and leaves the app in its current state. If a target is absent, the same instructions appear as a plain-text list. No AI, tenant data, audio, third-party connection, or ticket backend is needed to prove the flow.

## Boundaries and components

| Component | Owns | Cannot do |
|---|---|---|
| Help UI and walkthrough player (HD-01) | Show one step, highlight a registered semantic target, announce progress, pause and stop | Dispatch clicks or keys, follow a URL supplied by content, inspect DOM text or form values, or ask for clipboard or device access |
| Published walkthrough catalog (HD-01) | Versioned, reviewed step IDs, audience, supported surface and release, instruction text, and registered target IDs | Execute scripts; attach record IDs; grant an action, privilege, or cross-tenant scope |
| Session and action policy | Resolve the signed-in actor, active org/school and role server-side for scoped content; check audience, release and enabled state; reject anything outside the fixed allowlist | Trust a client-provided role, model output, selector, simulated click, or guessed tenant ID |
| Optional later Help Desk Agent (HD-06B onward) | Suggest a published guide or explain an approved help article, with source and version; in a later ticket slice, prepare a preview the user can submit | Drive a browser, read private records, request a new permission, or call a write tool. It remains separate from Christie. |
| Existing EdOS screens and future Help Desk ticket API | Handle the user's own navigation or explicit submission through normal authorization and, for writes, CSRF | Treat an approval in the walkthrough or model output as proof of authorization |

```text
Staff starts Help → session/audience check → approved guide
  → local step renderer (text + registered target)
  → staff acts in ordinary EdOS UI → next step or verified finish
Stop / sign-out / role or school change → discard guide session and pending step
```

### Session lifecycle and data flow

- **Start:** One explicit user action, one guide, one actor/context and one catalog version. Only the server may resolve identity and tenant entitlements. The renderer receives no user or organization identifiers in step payloads, only permitted guide/step/target IDs, rendered instructions and version. The synthetic prototype uses a fixture catalog and makes no new service calls.
- **While guiding:** Keep only guide ID, step ID and an in-memory session generation. One current step at a time. Registered targets come from app code, not article text or a prompt. Advance on the user's explicit Next or an exact, non-sensitive app event. Manual input always takes precedence. If no verifying event exists, label the guide complete at the user's direction; do not assert a setting changed.
- **Interrupt:** Stop, Escape, route departure outside the guide, sign-out, context change, loss of authorization, or version mismatch cancels the guide and invalidates pending work. Check the current generation before rendering any late response. No background continuation or replay on refresh. Pausing leaves only the current in-memory step and makes no requests. Emergency workflows are out of scope and remain usable without assistance.
- **Data:** No screen capture, microphone, camera, transcript, general DOM content, clipboard, custom keystroke logging, desktop controller, credential access, or cross-app session. The synthetic prototype persists no session data. Any later audit persistence is limited to authorized, district-scoped operational events and requires a reviewed purpose, retention and deletion schedule; never log prompts or record data.
- **Future provider gate:** No provider or free-form prompt in the first slice. A later provider must be separately approved under HD-06A for the exact fields, purpose, retention, residency, contract, security and district enablement. [Existing staff AI egress settings](AI-PROVIDER-EGRESS.md) do not authorize this flow. An unavailable provider must not disable ordinary help.

## Acceptance evidence before runtime approval

| Scenario | Required evidence |
|---|---|
| Staff completes the synthetic guide | Browser test through the Help entry shows the right control, keyboard navigation, progress text, and no changed preference |
| Missing control, route changes, reduced motion | Browser/axe checks; instructions remain useful without animation or a highlight; focus stays predictable and Stop is keyboard-accessible |
| Stop wins over a late callback | Deterministic race test: stop, then resolve the pending step; the old step does not render, navigate or resume |
| User signs out, loses role, or switches school | Synthetic negative tests: old guide is cancelled, old requests cannot continue, and no other school or district content is returned |
| Untrusted guide text or target | Unknown IDs fail closed; test that text cannot select controls, open arbitrary destinations or create actions |
| No capture, persistence or vendor access | Browser request and storage assertions verify no new provider traffic, no permission prompt, and no guide session in persistent browser storage |
| Sensitive workflow | No handoff to classroom monitoring, attendance, grading, health, custody, finance, emergency controls, or messaging; changes remain human-only through ordinary authorized screens |

## Delivery and rollback

1. **HD-06A (this architecture):** Review with product, security and privacy. No provider, runtime, data approval, or launch is implied.
2. **HD-01:** Build the one synthetic web walkthrough as the smallest prototype of the existing player, behind a default-off test entry. It must satisfy the acceptance checks before any staff pilot. Complete the existing HD-01 web/Flutter contract separately; this proposal does not claim app parity.
3. **HD-06B/C and later:** Only after approved HD-06A decisions and a verified catalog/player, evaluate grounded guide suggestions and the Help Desk Agent UI. Keep typed operations advisory. Ticket escalation follows HD-06E and the existing ticket contract: show the exact minimal summary, then have the user submit it. No inherited provider access or automatic escalation.

Containment is to disable the guide entry and invalidate active sessions; ordinary Help remains available. The architecture PR ships no code, migration, flags, or infrastructure and has nothing to roll back at runtime.
