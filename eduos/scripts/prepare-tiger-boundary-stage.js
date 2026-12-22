// DIR-06F5F4: offline proof-to-staging bridge. No database, writes to a
// published release, or caller-supplied success flag.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { adaptTiger, tigerArchiveUrl } from "./adapt-tiger-boundaries.js";

const LIMITS = { manifest: 64 * 1024, federal: 128 * 1024 * 1024, archive: 256 * 1024 * 1024,
  export: 1024 * 1024 * 1024, crosswalk: 16 * 1024 * 1024 };
const INVENTORY = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/School/MapServer/";
const LAYERS = { unified: 10, secondary: 11, elementary: 12 };
const verifier = fileURLToPath(new URL("./verify_tiger_completeness.py", import.meta.url));
const sha256 = /^[a-f0-9]{64}$/;

function readBounded(path, max) {
  const stat = statSync(path);
  if (!stat.isFile() || !stat.size || stat.size > max) throw Error("Input size outside limits");
  const data = readFileSync(path);
  if (!data.length || data.length > max) throw Error("Input size outside limits");
  return data;
}

try {
  if (process.argv.length !== 9)
    throw Error("Usage: node prepare-tiger-boundary-stage.js manifest federal archive export crosswalk inventory count");
  const [manifestFile, federal, archive, exported, crosswalk, inventory, count] = process.argv.slice(2).map(p => resolve(p));
  const manifest = JSON.parse(readBounded(manifestFile, LIMITS.manifest));
  const { jurisdiction, kind, sourceUrl, inventorySourceUrl, hashes } = manifest;
  const expectedUrl = tigerArchiveUrl(jurisdiction, kind);
  if (sourceUrl !== expectedUrl || inventorySourceUrl !== INVENTORY + LAYERS[kind] + "/query")
    throw Error("Archive and inventory scope must match the reviewed jurisdiction and layer");
  for (const k of ["federal", "archive", "export", "crosswalk", "inventory", "count"])
    if (typeof hashes?.[k] !== "string" || !sha256.test(hashes[k])) throw Error("Reviewed SHA-256 required: " + k);
  const stem = expectedUrl.split("/").at(-1).slice(0, -4);
  // The verifier reads and validates actual input files, not supplied evidence flags.
  const proof = JSON.parse(execFileSync("python3", ["-EsB", verifier, stem, archive, exported, inventory, count,
    "--archive-sha256", hashes.archive, "--inventory-sha256", hashes.inventory,
    "--count-sha256", hashes.count, "--source-url", inventorySourceUrl],
  { encoding: "utf8", timeout: 300000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
  if (proof.layer !== stem || proof.archiveSha256 !== hashes.archive || proof.exportSha256 !== hashes.export ||
      proof.inventorySha256 !== hashes.inventory || proof.inventoryCountSha256 !== hashes.count ||
      proof.inventorySourceUrl !== inventorySourceUrl || proof.archiveIntegrityVerified !== true ||
      proof.conversionVerified !== true || proof.sourceInventoryMatchVerified !== true ||
      proof.sourceCompletenessVerified !== false || proof.sourceAuthenticityVerified !== false ||
      proof.productionAuthorized !== false)
    throw Error("Verifier evidence does not match the reviewed inputs or approval boundary");

  // Re-read and hash-check bytes in adaptTiger: changes between proof and staging
  // cannot retain the same reviewed digest. Existing crosswalk/topology checks remain.
  const staged = adaptTiger({federalBytes: readBounded(federal, LIMITS.federal),
    archiveBytes: readBounded(archive, LIMITS.archive), exportBytes: readBounded(exported, LIMITS.export),
    crosswalkBytes: readBounded(crosswalk, LIMITS.crosswalk), manifest});
  console.log(JSON.stringify({ ...staged, inventoryEvidence: proof, archiveIntegrityVerified: true,
    conversionVerified: true, sourceInventoryMatchVerified: true, sourceCompletenessVerified: false,
    sourceAuthenticityVerified: false, productionAuthorized: false }));
} catch (error) {
  console.error("Offline boundary staging refused:", error.stderr?.toString().trim() || error.message);
  process.exitCode = 1;
}
