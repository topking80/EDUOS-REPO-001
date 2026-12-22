# DIR-06F5F3 — Offline source inventory comparison

A shapefile and its converted GeoJSON can agree while both omit a district. The
[TIGERweb School service](https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/School/MapServer)
provides a separate inventory candidate: ACS 2025 (January 1, 2025) layers 10
(unified), 11 (secondary), and 12 (elementary). This is not an NCES LEA list.
Geography and NCES agency coverage remain distinct.

## Rehearsal

An operator must independently review that the archive and the TIGERweb inventory
have compatible vintages and scopes. Capture two JSON responses from the same
layer and state: one with all GEOIDs and the state field (no geometry), one with
the count only. For synthetic Alabama unified scope the requested query parameters
would be:

- `where=STATE='01'&outFields=GEOID,STATE&returnGeometry=false&f=json`
- `where=STATE='01'&returnCountOnly=true&f=json`

The state and kind must match the archive stem, for example `tl_2025_01_unsd`.
Retain the full query URLs, capture time, response bytes, reviewer and separately
recorded SHA-256 values. Do not manufacture the inventory from the candidate ZIP
or converted GeoJSON. A truncated response, a missing layer, an empty inventory,
or an incorrect count does not pass. If a layer needs pagination or is legitimately
empty, stop for explicit review; that case is not supported by this slice.

Run from the repository root, with local input paths and the reviewed hashes:

```sh
python3 eduos/scripts/verify_tiger_completeness.py tl_2025_01_unsd \
  layer.zip converted.geojson features.json count.json \
  --archive-sha256 "$ARCHIVE_SHA" --inventory-sha256 "$FEATURES_SHA" \
  --count-sha256 "$COUNT_SHA" \
  --source-url https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/School/MapServer/10/query
```

The command rechecks the byte-pinned original archive and geometry conversion,
rejects foreign or duplicate identifiers and compares exact GEOID sets, not
just feature counts. Output contains the source and export hashes and the
`sourceInventoryMatchVerified` result. A nonzero exit produces no success
record. This is a per-layer comparison, not a nationwide coverage claim.

An operator-supplied source URL and hash do not prove who produced the bytes.
Consequently `sourceCompletenessVerified`, `sourceAuthenticityVerified` and
`productionAuthorized` remain false even when the comparison passes. No signed
release, ingestion, CI integration, real inventory collection, or authorization
changes are part of this slice. Future DIR-06F5F4/F5G evidence and approvals must
bind retained independent sources and their scope to the publication gate.
Existing conversion limitations, including antimeridian split rings, remain.

## Tests

`python3 -m unittest discover -s eduos/scripts -p 'test_*tiger*.py'` runs archive,
conversion and inventory tests. The inventory cases use fictional geometry and
GEOIDs; they include matching count but wrong identity and an archive/export that
both omit the same feature. The official service schema is a design reference,
not proof that its real state responses have been exercised.


## DIR-06F5F4 — Prepare an unpublished staging candidate

From the repository root, run the integrated gate with the retained original
files and reviewed manifest:

```sh
node eduos/scripts/prepare-tiger-boundary-stage.js \
  manifest.json federal.csv layer.zip converted.geojson crosswalk.csv features.json count.json
```

The manifest uses the existing TIGER adapter fields (`jurisdiction`, `kind`,
`sourceUrl`, `reportingYear`, `reviewReference` and `hashes` for federal, archive,
export and crosswalk) plus `inventorySourceUrl` and the separately reviewed
`hashes.inventory` and `hashes.count`. All six hashes refer to the exact input
bytes. The command runs the Python verifier itself, matches its evidence to
the same hashes and scope, then runs the existing NCES crosswalk and topology
adapter. On refusal it emits no staging candidate. A successful result remains
unpublished and carries the original inventory evidence; source authenticity,
national completeness and production authorization are still false.

CI runs the synthetic archive, actual GDAL conversion and cross-language
staging tests in the `directory-boundary-verifier` job. Ubuntu's signed
package repositories supply the CI-only converter; the version is logged.
This is not a pinned production toolchain, acquisition approval, or evidence
from a real state. The standalone lower-level adapter remains available for
legacy draft-only workflows; do not treat its output as proof of conversion.
