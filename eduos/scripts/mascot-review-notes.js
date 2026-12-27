// MSW-02: local notes for humans. No agent or display integration.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { verifyMascotPreview } from "./verify-mascot-preview.js";

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// MSW-06: the attribution below applies only to this exact fictional fixture.
// Never infer authorship from a structurally valid scene.
function frameCredit(bytes, sourceSha256, beat) {
  if (sourceSha256 !== "aab55f2e7fbc690bcfab62a103f5c8986fa7ec12e8049fa65771717ea100f069") throw new Error();
  const renderer = fileURLToPath(new URL("./verify-mascot-preview.js", import.meta.url));
  const frame = spawnSync(process.execPath, [renderer, "--frame", beat],
    { input: bytes, env: {}, timeout: 5000, maxBuffer: 64 * 1024 });
  if (frame.status !== 0 || !frame.stdout.length || frame.stderr.length) throw new Error();
  return {
    status: "draft-awaiting-human-review",
    attribution: "EduOS Mascot Wars fictional scene (#1041) and geometric preview (#1113)",
    sourceSha256, beat: Number(beat), svgSha256: sha256(frame.stdout), svgBytes: frame.stdout.length,
    rightsVerified: false, mediaSafetyVerified: false, publicationAuthorized: false
  };
}

function notes(bytes, beatNumber) {
  const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  verifyMascotPreview(json);
  const sourceSha256 = sha256(bytes);
  if (beatNumber !== undefined) return frameCredit(bytes, sourceSha256, beatNumber);
  const { beats } = JSON.parse(json);
  const pending = new Map();
  const studies = [];
  const cues = beats.map(({ actor, effect, prop }, index) => {
    const beat = index + 1;
    if (effect === "recover") {
      pending.get(actor).neutralAt = beat;
      pending.delete(actor);
    } else {
      const study = { actor, expression: effect, startsAt: beat };
      studies.push(study);
      pending.set(actor, study);
    }
    return { beat, actor, effect, prop, stillInPose: [...pending.keys()] };
  });
  const draft = { sourceSha256, status: "draft-awaiting-human-review" };
  return {
    leo: {
      ...draft,
      artsQuestions: [
        "In what order do the expressions appear? Which beats overlap?",
        "How do pose and expression communicate the joke without harm?",
        "Compare each start with its recovery. Does that performer visibly return to neutral?"
      ],
      studies
    },
    anna: {
      ...draft,
      operatorNote: "Manual preview only. Compare each beat in order and check who remains in pose. No display or playback.",
      cues
    }
  };
}

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--frame-credit")) throw new Error();
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 8192) throw new Error();
    chunks.push(chunk);
  }
  console.log(JSON.stringify(notes(Buffer.concat(chunks), args[1]), null, 2));
} catch {
  console.error("Mascot review notes refused: expected a valid fictional Rule 00 scene on stdin");
  process.exitCode = 1;
}
