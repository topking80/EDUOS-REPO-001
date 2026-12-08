# Jurisdiction and association registry: acceptance tests (FED-01)

Criteria are the "Acceptance criteria for this foundation" in `docs/architecture/federation/jurisdiction-association-registry.md` (at the repository root). The tests are in `test/federation-registry.test.js`. They check the checked-in seed (`registry-seed.v0.1.json`) and schema; they do not check the seed's facts against the real associations' constitutions or statutes (see below).

| Criterion | Test |
|---|---|
| All 54 jurisdiction IDs exist exactly once | "federation registry contains all 54 US jurisdictions exactly once" |
| DC, PR, VI and AS are not misclassified as states | "jurisdiction kinds distinguish states, DC, Puerto Rico, and territories" |
| Canonical IDs are unique even where acronyms collide | "organization canonical IDs are unique while acronym aliases may collide" (MHSAA in MI and MS; WIAA in WA and WI) |
| The American Samoa predecessor is historical, not a second current operator | "special jurisdiction organization boundaries are preserved" (`us-as-ashssa-historical` is inactive; the department's office is a government office) |
| DCSAA and DCIAA are distinct organizations | same test (an independent association and a school-system league) |
| U.S. Virgin Islands island-level bodies are separate and unverified | same test (`unverified_governance` for both island associations) |
| Puerto Rico's PRHSAA is scoped to private schools and sits in Puerto Rico only | "Iowa keeps IHSAA and IGHSAU as two organizations; Puerto Rico's PRHSAA is scoped to private schools; CIF Sections stay a separate record" (added with this document) |
| Iowa supports IHSAA and IGHSAU as separate organizations | same test (two IDs, both current, each with its own scope) |
| California's CIF Sections are a separate regional record, not folded into the state body or districts | same test (the record exists as a `regional_association`) |
| Relationships reference known organizations and never point to themselves | "organization relationships resolve to known canonical IDs" |
| Relationship IDs are unique and effective date ranges are valid | "organization relationship IDs are unique and effective date ranges are valid" |
| Predecessor and successor relationships have no cycles | "predecessor-successor relationships cannot contain directed cycles" |
| Memberships are unique, reference canonical organizations, and none is invented for an unverified school | "membership records use unique IDs and reference canonical organizations"; "membership seed does not fabricate unverified school affiliations" |
| A scoped, effective-dated school affiliation is accepted; a membership can't carry an "unrestricted student records" status | "membership schema accepts a scoped, effective-dated school affiliation" |
| The seed conforms to the declared schema, which declares the 2020-12 contract and the required arrays | "registry seed conforms to the declared schema's structural constraints"; "registry JSON Schema declares the 2020-12 contract and required arrays" |
| The in-app state index and the registry name the same state athletic association | "the in-app state index and the federation registry name the same state athletic association" |
| Reviewed corrections hold: sources are the organization's own | "reviewed corrections hold: sources are the organization's own, and governance matches primary sources" |

## Not covered by a test

- CIF sections, leagues and the state body as linked records: the seed holds the section record but no relationship, so only the model exists (`relationship_model_only`).
- An organization that belongs to more than one jurisdiction: the schema allows it, and the seed tests don't exercise it.
- That an association membership gives no access to education records: the membership schema offers only calendar and directory entitlements, and a made-up status is refused, but no test goes through an API, because the registry has no API that exposes education records.
- Verifying the seed against primary sources (constitutions, bylaws and statutes). The registry document says the 50-state research is first-pass and several records are marked `directory_seed_source_review_required`. This needs a human review and is not an automated test.
- District and school onboarding in Master Control: see `docs/FED-03-ACCEPTANCE.md`. National aggregate reporting: see `docs/FED-06-ACCEPTANCE.md`.
