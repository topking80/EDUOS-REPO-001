// MSW-02: local notes for humans. No agent or display integration.
import { createHash } from "node:crypto";
import { verifyMascotPreview } from "./verify-mascot-preview.js";

function notes(bytes) {
  const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  verifyMascotPreview(json);
  const { beats } = JSON.parse(json);
  const sourceSha256 = createHash("sha256").update(bytes).digest("hex");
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
  if (process.argv.length !== 2) throw new Error();
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 8192) throw new Error();
    chunks.push(chunk);
  }
  console.log(JSON.stringify(notes(Buffer.concat(chunks)), null, 2));
} catch {
  console.error("Mascot review notes refused: expected a valid fictional Rule 00 scene on stdin");
  process.exitCode = 1;
}
