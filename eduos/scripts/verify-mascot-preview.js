// MSW-01: local structural check for an original fictional Rule 00 preview.
// Optional static review frame only. No media safety or publication approval.
import { createHash } from "node:crypto";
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

// MSW-17: one-based exposure sheet. Validate every hold, including later
// ones, before resolving a single frame. Never expand holds into frames.
function previewSelection(args) {
  if (args.length === 2 && args[0] === "--frame" && /^[1-9][0-9]?$/.test(args[1])) return { beat: Number(args[1]) };
  if (args.length !== 3 || args[0] !== "--scrub" || !/^[1-9][0-9]{0,4}$/.test(args[1]) ||
      args[2].length > MAX_BEATS * 4 - 1) throw refused();
  const holds = args[2].split(",");
  if (holds.length > MAX_BEATS || !holds.every(n => /^[1-9][0-9]{0,2}$/.test(n))) throw refused();
  let frame = Number(args[1]);
  for (const [index, hold] of holds.entries()) {
    frame -= Number(hold);
    if (frame <= 0) return { beat: index + 1, holdCount: holds.length };
  }
  throw refused();
}

// Only called after the complete scene, including later recoveries, passes.
function reviewFrame(beats, number, sourceSha256) {
  if (number > beats.length) throw refused();
  const active = new Map();
  for (const beat of beats.slice(0, number)) {
    if (beat.effect === "recover") active.delete(beat.actor);
    else active.set(beat.actor, beat);
  }
  // MSW-03: pose and prop may change, but the fictional silhouette and colour stay fixed.
  const performers = [
    { actor: "mascot-a", name: "A", x: 200, radius: 58, color: "#f1b15b" },
    { actor: "mascot-b", name: "B", x: 560, radius: 32, color: "#77d5c9" }
  ];
  const label = beat => {
    if (!beat) return "Neutral";
    if (beat.effect === "comic-surprise") return "Comic surprise";
    if (beat.effect === "confetti-burst") return "Confetti burst";
    return beat.prop === "paper-star" ? "Silly pose with paper star" : "Silly pose";
  };
  function mascot({ actor, name, x, radius, color }) {
    const beat = active.get(actor);
    const silly = beat?.effect === "silly-pose", surprised = beat?.effect === "comic-surprise";
    return `<g data-actor="${actor}" data-pose="${beat?.effect ?? "neutral"}" data-prop="${beat?.prop ?? "none"}" transform="translate(${x} 192)">
      <ellipse cy="79" rx="77" ry="9" fill="#11100d"/>
      <g transform="rotate(${silly ? -16 : 0})">
        <path d="M-23 49v22h-11 M23 49v22h11 M-45 0l-29 ${silly ? -32 : 27} M45 0l29 ${silly || surprised ? -32 : 27}"
          stroke="${color}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <rect x="-58" y="-58" width="116" height="116" rx="${radius}" fill="${color}"/>
        <g fill="#171208">
          <ellipse cx="-20" cy="-9" rx="6" ry="9"/>
          ${silly ? '<path d="M13 -7q7 -10 14 0" stroke="#171208" stroke-width="5" fill="none"/>' : '<ellipse cx="20" cy="-9" rx="6" ry="9"/>'}
          ${surprised ? '<circle cy="20" r="10"/>' : '<path d="M-16 12Q0 39 16 12Z"/>'}
        </g>
      </g>
      ${beat?.prop === "paper-star" ? '<path fill="#ffe29b" d="M74 -102l7 15 17 2-13 12 4 17-15-8-15 8 4-17-13-12 17-2Z"/>' : ""}
      ${surprised ? '<path d="M-18 -73l-8 -14 M0 -76v-18 M18 -73l8 -14" stroke="#ffe29b" stroke-width="5"/>' : ""}
      ${beat?.prop === "confetti" ? '<path d="M-92 -29l-8 -10 M-69 -70l10 -8 M-26 -84l-4 -13 M29 -78l8 -11 M80 -58l13 6 M98 -6l-7 12" stroke="#77d5c9" stroke-width="8"/>' : ""}
      <text y="129" text-anchor="middle" font-size="19">${name} · ${label(beat)}</text>
    </g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="400" viewBox="0 0 760 400" role="img" aria-labelledby="title desc" data-source-sha256="${sourceSha256}">
    <title id="title">Mascot Wars · Beat ${number} of ${beats.length}</title>
    <desc id="desc">Fictional placeholders. ${performers.map(({ name, actor }) => `${name}: ${label(active.get(actor))}.`).join(" ")} Human review required.</desc>
    <rect width="760" height="400" fill="#1b1914"/>
    <g font-family="DejaVu Sans, sans-serif" fill="#f8f2e5">
      <text x="32" y="48" font-size="24" font-weight="bold">Mascot Wars</text>
      <text x="380" y="47" text-anchor="middle" font-size="16" fill="#c9bea7">Scene ${sourceSha256.slice(0, 12)}</text>
      <text x="728" y="48" text-anchor="end" font-size="20" fill="#ffe29b">Beat ${number} / ${beats.length}</text>
      <path d="M32 70H728 M32 347H728" stroke="#4a402c"/>
      ${performers.map(mascot).join("\n")}
      <text x="380" y="379" text-anchor="middle" font-size="16" fill="#c9bea7">Rule 00 · Local review only · Safety unverified · Publication not authorized</text>
    </g>
  </svg>`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const selection = args.length ? previewSelection(args) : null;
    const chunks = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) throw refused();
      chunks.push(chunk);
    }
    const source = Buffer.concat(chunks);
    const json = new TextDecoder("utf-8", { fatal: true }).decode(source);
    const receipt = verifyMascotPreview(json);
    if (selection) {
      if (selection.holdCount !== undefined && selection.holdCount !== receipt.beatCount) throw refused();
      const digest = createHash("sha256").update(source).digest("hex");
      console.log(reviewFrame(JSON.parse(json).beats, selection.beat, digest));
    } else console.log(JSON.stringify(receipt));
  } catch {
    // No input, filenames, scene labels, or other private content in output.
    console.error("Mascot preview refused: invalid Rule 00 fictional fixture");
    process.exitCode = 1;
  }
}
