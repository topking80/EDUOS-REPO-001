import manifest from "./social-studies.json" with { type: "json" };
import { cleanText, HttpError, keysOnly } from "./role-app-util.js";

function archiveUrl(value) {
  if (typeof value !== "string" || value.length > 500 || /[\s\p{Cc}<>"\\]/u.test(value)) return false;
  return /^https:\/\/www\.archives\.gov(:443)?\//.test(value) && URL.canParse(value);
}

export function validateManifest(input) {
  const invalid = problem => { throw new HttpError(400, "invalid_manifest", { problem }); };
  if (!keysOnly(input, ["manifestId", "subject", "source", "checked", "note", "status", "entries"])
      || input.manifestId !== "social-studies" || input.subject !== "Social studies" || input.status !== "proposed"
      || input.checked !== "2026-12-23" || input.note !== "Agent source check 2026-12-23, not a district approval"
      || !Array.isArray(input.entries) || !input.entries.length || input.entries.length > 50
      || Buffer.byteLength(JSON.stringify(input)) > 65536) invalid("Invalid manifest metadata or size");
  const { entries, manifestId, ...common } = input;
  const seen = new Set();
  return entries.map((entry, index) => {
    const fail = reason => invalid(`${entry?.id ?? index + 1}: ${reason}`);
    if (!keysOnly(entry, ["id", "title", "url", "rights", "rightsUrl", "use", "license"])) fail("Invalid entry fields");
    const { id, ...fields } = entry;
    if (typeof id !== "string" || !/^[a-z0-9-]{1,80}$/.test(id)) fail("Invalid ID");
    if (seen.has(id)) fail("Duplicate ID");
    seen.add(id);
    if (common.source !== "National Archives") fail("Unknown source");
    for (const key of ["url", "rightsUrl"]) if (!archiveUrl(entry[key])) fail(`Unsafe ${key}`);
    for (const [key, max] of [["title", 200], ["rights", 1000], ["license", 120]]) {
      const value = entry[key];
      if (!cleanText(value, max, 2) || value !== value.trim() || /\p{Cc}/u.test(value)) fail(`Invalid ${key}`);
    }
    if (!["link_only", "redistributable"].includes(entry.use)) fail("Invalid use");
    if (entry.use === "redistributable" && entry.license !== "Public domain") fail("Unsupported licence");
    return { id, provenance: { ...common, ...fields } };
  });
}

export function resourceManifest(body) {
  if (!keysOnly(body, ["manifestId"]) || body.manifestId !== manifest.manifestId) throw new HttpError(400, "unknown_manifest");
  return validateManifest(manifest);
}
