# ENG-04 brief: external resources and syllabus (home-school first, then district and school)

Status: agreed with the owner 2026-12-07. Scope for slice 1 below; later slices need their own PR and this brief updated.

## 1. Problem
- **Problem:** A parent cannot set up outside learning sites (Khan Academy, IXL, ABCmouse, Acellus, PowerHomeschool, or any other) as part of a course, cannot write a syllabus for it, and cannot grade the work against that syllabus afterwards.
- **Users and context:** home-school family owner and co-educators (parents); the learner sees what the parent assigns. Later: district and private-school teachers.
- **Current behavior:** `family_courses` and `family_work` (score, grade label, `external` source, voiding) exist (db/161). There is no resource link, no syllabus, and nothing ties a graded piece of work to a planned item. District has a reviewed catalog (`/api/resources`, db learning resources) but no syllabus.
- **Desired outcome:** the parent adds external sites, writes a syllabus for a course, assigns both to a learner, and later applies grades to syllabus items.

## 2. Decisions (owner, 2026-12-07)
1. The same capability is later offered to districts and schools.
2. Link-out only. EduOS stores **no** vendor passwords and pulls **no** vendor progress or data. The parent signs in on the vendor's own site, checks the work there, and records the grade in EduOS by hand.
3. No built-in list of sites. Every site is added by the parent. Examples appear in help text only.
4. The parent writes the syllabus first and applies grades later.

## 3. Scope
**Slice 1 (home-school API and data, no screens):**
- `family_resources`: title, `https` URL, optional provider name, notes, optional course; archive (never delete).
- `family_syllabus_items`: per course, ordered; title, kind, optional due date, optional planned points, optional resource, notes; status `planned` or `graded`.
- Grading a syllabus item writes a normal `family_work` row (existing score rules, voiding) and links it to the item, so reports and exports already include it.
- Owner and co-educator may write; a viewer reads; a learner sees only the resources and items for courses the parent has shared with that learner.
- Audit events carry ids and counts only. Resource URLs and notes never go into audit detail or notifications.

**Slice 2:** learner-facing read (what the learner may see and open).
**Slice 3:** district and private school: teachers write a syllabus per course; external sites go through the existing catalog review (license review, publish) rather than free entry, since a district may not share student data with an unapproved vendor.

**Out of scope:** storing vendor logins, single sign-on, LTI launch (`docs/LTI-ADVANTAGE-THIRD-PARTY.md` covers that), progress import, scraping, any screen (the owner builds web and Flutter screens).

## 4. Acceptance
- A parent adds a resource with an `https` URL; `http`, `javascript:`, `data:`, URLs with embedded credentials, and over-long values are 400.
- A syllabus item belongs to one course of one family; another family's course or learner is 404.
- A viewer cannot write; a co-educator cannot be given more than the owner allows; a learner cannot write.
- Grading an item twice is refused; voiding the linked work returns the item to `planned`.
- Another family, a district user and an anonymous caller get no read of any resource or item (RLS plus route test).

## 5. Safety and governance
Forced RLS and a `tenant_isolation` policy on both tables; no DELETE grant; grants only in `runtime_grants.template.sql`; per-account limiter after `requireSession`; CSRF on writes; no vendor gets student data from EduOS (link-out only). The resource URL is shown to the parent and learner only; it is never sent in a notification.
