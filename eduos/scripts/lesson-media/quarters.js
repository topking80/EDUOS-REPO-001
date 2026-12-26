import { quarters } from "../../public/app/lesson-media/quarters.js";

const cues = [
  "Pause and ask which part is unshaded.",
  "Invite the group to count the new pieces."
];

export const fixture = {
  fixtureId: "quarters",
  audioMode: "silent",
  scenes: quarters.map((scene, i) => ({ ...scene, cue: cues[i] }))
};
