# LRN-12 workforce credentialing

Slice 1 delivers the database and staff API. An attainment is a factual record
that authorized staff verified a student earned an industry-recognized
credential. The slice uses fixed codes throughout. It excludes free-text names,
notes, labels, comments, issuer details and certificate numbers. It excludes
exam scores, pass rates, rankings, readiness or employability scores,
predictions, profiling, career matching or steering, recommendations and
per-student roll-ups. Staff can list a student's individual records.

## API contract

All routes below are under `/api/learning`.

| Method and path | Input or behavior |
|---|---|
| GET `/workforce-credentials` | Lists the district catalog. |
| POST `/workforce-credentials` | Creates a draft from `credential_code`. |
| GET `/workforce-credentials/:id` | Reads a catalog entry. |
| POST `/workforce-credentials/:id/publish` | Publishes a draft. |
| POST `/workforce-credentials/:id/retire` | Retires a published entry. |
| GET `/workforce-credentials/:id/attainments` | Lists visible attainments with optional `school_id` and `school_year` filters. |
| POST `/workforce-credentials/:id/attainments` | Records an attainment from `student_id`, `earned_on`, optional `expires_on` and `verification_code`. |
| GET `/students/:studentId/workforce-credentials` | Lists visible attainments for a live student. |
| POST `/workforce-credential-attainments/:id/void` | Voids a record once using `reason_code`. |

Catalog access matches LRN-11. Active eligible district staff read and district
superintendents write. Active superintendents manage records in their district.
Principals, vice principals and counselors manage records at their own school.
Each district can have one draft or published entry per code. Catalog responses
derive the category and label from the code.

| Credential code | Category | Label |
|---|---|---|
| `osha_10_general_industry` | `safety` | OSHA 10-Hour General Industry |
| `osha_10_construction` | `safety` | OSHA 10-Hour Construction |
| `cpr_first_aid_aed` | `safety` | CPR, First Aid and AED |
| `certified_nursing_assistant` | `health_science` | Certified Nursing Assistant |
| `pharmacy_technician` | `health_science` | Certified Pharmacy Technician |
| `emergency_medical_responder` | `health_science` | Emergency Medical Responder |
| `comptia_a_plus` | `information_technology` | CompTIA A+ |
| `comptia_it_fundamentals` | `information_technology` | CompTIA IT Fundamentals+ |
| `cisco_ccst` | `information_technology` | Cisco Certified Support Technician |
| `microsoft_office_specialist` | `business` | Microsoft Office Specialist |
| `nccer_core` | `construction_trades` | NCCER Core Curriculum |
| `aws_welding_certification` | `manufacturing` | AWS Certified Welder |
| `nims_machining_level_1` | `manufacturing` | NIMS Machining Level I |
| `ase_entry_level` | `transportation` | ASE Entry-Level Certification |
| `servsafe_food_handler` | `hospitality` | ServSafe Food Handler |
| `servsafe_manager` | `hospitality` | ServSafe Food Protection Manager |
| `adobe_certified_professional` | `arts_media` | Adobe Certified Professional |

A published entry and a live student enrolled at the recording school are
required. Dates use YYYY-MM-DD. The earned date cannot be after the current UTC
date. Expiry, when supplied, must be later than the earned date.
The school year is derived from the earned date with a July boundary.
Verification codes are `certificate_viewed`, `issuer_portal_verified` and
`issuer_report_received`. Only one unvoided attainment per student and catalog
entry is allowed. Retirement preserves prior attainments.

Voiding keeps the original record and allows replacement while the credential
is published. The reason codes are `duplicate`, `incorrect_record`,
`entered_in_error`, `wrong_student`, `wrong_credential`, `duplicate_record`
and `issuer_revoked`.

Writes require CSRF and audit resource IDs. Invalid input, including unknown
keys or codes, gets 400. Out-of-scope targets get 404 for callers eligible to use
the route. State conflicts get 409. Responses omit absent optional fields.
Staff learner records exports include visible attainments and void history.
The district catalog is excluded. Learner-records deletion sweeps attainments
under the existing retention controls. Both database purge entry points require
an active district superintendent and refuse active student history holds and
district policy holds. The database has no access to the application's signing
key revocation list. It checks the newest effective bundle per signing key and
keeps a hold in force when a different key's bundle would clear it.
EDEN node pruning and DECN handback use their existing authorization and pre-316 retention rules.

Web and Flutter screens, notifications, family reads and wallet issuance are
outside this slice.

Slice 2 adds the screens. On the web Student support view the superintendent
adds a draft from a credential code, publishes it and retires it; principals,
vice principals, counselors and the superintendent find a student by name in
the students they manage, record an attainment, list a credential's records by
school year and void one with a reason code. The phone screen, from the Staffing
tab, lists the catalog and a credential's records for the same roles and voids
one. Both name a student and show only the record's dates, school year,
verification and void reason.

Slice 3 adds the reads for the learner and the family (db/412,
`eduos_workforce_family_records`): `GET /api/my/workforce-credentials` for the
learner and `GET /api/family/children/:studentId/workforce-credentials` for a
linked parent or guardian. Each returns the live attainments as `credential_code`,
`category`, `label`, `earned_on`, optional `expires_on` and `school_year`, newest
first. The recorder, ids, verification code and voided records are never returned.
A parent is refused where the school extends a custody restriction to the parent
app and once the student holds their own rights (as for Student History); the
learner's own list continues. Anyone else gets 404. Screens are not part of this slice.
