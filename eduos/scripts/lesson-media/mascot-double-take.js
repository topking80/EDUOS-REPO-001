// MSW-26. Choose the cast and the order of the opening pair.
import { verifyMascotPreview } from "../verify-mascot-preview.js";

const args = process.argv.slice(2);
if (args.length !== 1 || !/^[0-3]$/.test(args[0])) {
  console.error("Choose one seed: 0, 1, 2 or 3.");
  process.exitCode = 1;
} else {
  const seed = Number(args[0]);
  const [lead, partner] = seed < 2 ? ["mascot-a", "mascot-b"] : ["mascot-b", "mascot-a"];
  const reveal = { actor: lead, effect: "silly-pose", prop: "paper-star" };
  const reaction = { actor: partner, effect: "comic-surprise", prop: "none" };
  const recover = actor => ({ actor, effect: "recover", prop: "none" });
  const beats = [
    ...(seed % 2 ? [reaction, reveal] : [reveal, reaction]),
    recover(partner),
    { actor: partner, effect: "confetti-burst", prop: "confetti" },
    recover(lead),
    recover(partner),
  ];
  const scene = JSON.stringify({ version: 1, scope: "fictional-preview", beats }, null, 2);
  verifyMascotPreview(scene);
  console.log(scene);
}
