// MSW-01: local structural check for an original fictional Rule 00 preview.
// This is not a renderer, content classifier, or publication authorization.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 8192;
const MAX_BEATS = 32;
const actors = new Set(["mascot-a", "mascot-b"]);
const effects = new Map([
  ["comic-surprise", new Set(["none"])],
  ["silly-pose", new Set(["none", "paper-star"])],
  ["confetti-burst", new Set(["confetti"])],
  ["recover", new Set(["none"])]
]);
const fields = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const refused = () => new Error("Invalid Rule 00 fictional preview");

export function verifyMascotPreview(json) {
  if (typeof json !== "string" || Buffer.byteLength(json) > MAX_BYTES) throw refused();
  const scene = JSON.parse(json);
  // These fixtures have no free text, escapes or whitespace-containing values.
  // Reject duplicate JSON keys instead of silently accepting their last value.
  if (json.replace(/[\t\r\n ]/g, "") !== JSON.stringify(scene)) throw refused();
  if (!fields(scene, ["version", "scope", "beats"]) || scene.version !== 1 ||
      scene.scope !== "fictional-preview" || !Array.isArray(scene.beats) ||
      scene.beats.length < 2 || scene.beats.length > MAX_BEATS) throw refused();

  const pending = new Set();
  for (const beat of scene.beats) {
    if (!fields(beat, ["actor", "effect", "prop"]) || !actors.has(beat.actor) ||
        !effects.get(beat.effect)?.has(beat.prop)) throw refused();
    // Effects apply only to the named fictional performer, never a target.
    // Every temporary comic state must return to neutral explicitly.
    if (beat.effect === "recover") {
      if (!pending.delete(beat.actor)) throw refused();
    } else {
      if (pending.has(beat.actor)) throw refused();
      pending.add(beat.actor);
    }
  }
  if (pending.size) throw refused();
  return { version: 1, structureValid: true, beatCount: scene.beats.length,
    mediaSafetyVerified: false, publicationAuthorized: false };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw refused();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) throw refused();
      chunks.push(chunk);
    }
    const json = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    console.log(JSON.stringify(verifyMascotPreview(json)));
  } catch {
    // No input, filenames, scene labels, or other private content in output.
    console.error("Mascot preview refused: invalid Rule 00 fictional fixture");
    process.exitCode = 1;
  }
}
