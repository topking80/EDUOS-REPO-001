import { addLessonMedia, pauseLessonMedia } from "./lesson-media.js";

const comparisons = {
  halves: ["1/2", "2/4", "Which fraction has the larger pieces? Are the total shaded lengths different?"],
  thirds: ["2/3", "4/6", "How many sixths fit in each third? Explain why the total shaded length stays the same."],
  quarters: ["3/4", "6/8", "Which number changes when each piece is split in two? What does not change?"],
};
const orbit = {
  march: ["March equinox", "Neither hemisphere tilts toward the Sun more than the other."],
  june: ["June solstice", "The Northern Hemisphere tilts toward the Sun; the Southern Hemisphere tilts away."],
  september: ["September equinox", "Neither hemisphere tilts toward the Sun more than the other."],
  december: ["December solstice", "The Southern Hemisphere tilts toward the Sun; the Northern Hemisphere tilts away."],
};
const sounds = {
  plain: ["Simple tone", [1, 0, 0, 0]],
  rich: ["Tone with harmonics", [1, 0.46, 0.31, 0.16]],
};
export const activities = {
  fractions: {
    title: "Build equivalent fractions", label: "Math · Model and practice",
    choices: Object.fromEntries(Object.entries(comparisons).map(([id, [a,b]]) => [id,`${a} and ${b}`])),
    directions: ([a,b,q]) => `Divide two same-length bars into equal pieces. Shade ${a} on the first and ${b} on the second. ${q}`,
    print: ([a,b,q]) => `Draw and shade ${a} and ${b} on equal-length bars. ${q}`,
  },
  sound: {
    title: "See the sound", label: "Music and science · Compare",
    choices: { low: "220 Hz base pitch", high: "440 Hz base pitch" },
    directions: (hz) => `Compare two synthetic tones with a base frequency of ${hz} Hz. What is the same? What changes when higher harmonics are added?`,
    print: (hz) => `Tone A contains only ${hz} Hz. Tone B also contains ${hz*2}, ${hz*3} and ${hz*4} Hz, each weaker than the base tone. What stays the same? What changes?`,
  },
  seasons: {
    title: "Why seasons reverse", label: "Earth science · Explore a model",
    choices: Object.fromEntries(Object.entries(orbit).map(([id,[name]]) => [id,name])),
    directions: ([name]) => `Start at the ${name}. Compare the solstices without changing the direction of Earth's axis. Which hemisphere receives more direct sunlight in each case?`,
    print: () => "Sketch the June and December positions on opposite sides of the Sun. Draw parallel tilted axes. Mark which hemisphere tilts toward the Sun in each drawing. The model is not to scale.",
  },
};

export function activityText(id, choice) {
  if (!Object.hasOwn(activities, id) || !Object.hasOwn(activities[id].choices, choice)) return null;
  const template = activities[id];
  const data = id === "fractions" ? comparisons[choice] : id === "sound" ? (choice === "low" ? 220 : 440) : orbit[choice];
  return { title: template.title, directions: template.directions(data), print: template.print(data), data };
}
const el = (tag, text = "") => Object.assign(document.createElement(tag), { textContent: text });
function button(label, fn) {
  const b = el("button", label);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
}
function status() {
  const p = el("p");
  p.setAttribute("role", "status");
  return p;
}
function controls() {
  const line = el("div");
  line.className = "buttons";
  return line;
}
function tiles(fraction, selected) {
  const [filled, size] = fraction.split("/").map(Number);
  const row = el("div");
  row.className = "activity-tiles";
  for (let i = 0; i < size; i++) row.append(el("span", i < (selected ?? filled) ? "●" : "○"));
  row.setAttribute("aria-hidden", "true");
  return row;
}
function fractions(out, [a, b]) {
  const [n, d] = b.split("/").map(Number);
  let selected = 0;
  const result = status(), answer = tiles(b, selected), count = status();
  const line = controls(), subtract = button("Remove one piece", () => change(-1)), add = button("Shade one piece", () => change(1));
  function change(delta) {
    selected += delta;
    answer.replaceChildren(...tiles(b, selected).children);
    count.textContent = `Your bar: ${selected} of ${d} pieces shaded.`;
    add.disabled = selected === d;
    subtract.disabled = selected === 0;
    if (delta > 0 && add.disabled) subtract.focus();
    if (delta < 0 && subtract.disabled) add.focus();
    result.textContent = "";
  }
  change(0);
  line.append(subtract, add, button("Check shaded length", () => {
    result.textContent = selected === n ? "Same length. Both bars shade the same share of the whole." : "Different lengths. Change the number of shaded pieces and compare again.";
  }));
  out.append(el("p", "Example bar: " + a), tiles(a), count, answer, line, result);
}
function seasons(out, start) {
  const label = el("label", "Position in Earth's orbit"), select = el("select"), result = status();
  for (const [id, [name]] of Object.entries(orbit)) select.add(new Option(name, id));
  select.value = start;
  const svg = (tag, attrs) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    return element;
  };
  const diagram = svg("svg", {viewBox: "0 0 260 160", "aria-hidden": "true", class: "activity-orbit"});
  const earth = svg("g", {});
  earth.append(svg("circle", {r: 11, fill: "none", stroke: "currentColor", "stroke-width": 2}),
    svg("line", {x1: 7, y1: 15, x2: -7, y2: -15, stroke: "currentColor", "stroke-width": 2}));
  const sun = svg("text", {x: 130, y: 85, "text-anchor": "middle", fill: "currentColor"});
  sun.textContent = "Sun";
  diagram.append(svg("ellipse", {cx: 130, cy: 80, rx: 96, ry: 51, fill: "none", stroke: "currentColor"}), sun, earth);
  const positions = { march: [108,30], june: [226,80], september: [152,130], december: [34,80] };
  function update() {
    const [x,y] = positions[select.value];
    earth.setAttribute("transform", `translate(${x} ${y})`);
    result.textContent = orbit[select.value][1];
  }
  select.addEventListener("change", update);
  label.append(select);
  update();
  out.append(el("p", "Keep the direction of Earth's tilt fixed as you move through the orbit."), label, diagram, result);
}
let soundContext;
export function stopActivityAudio() {
  pauseLessonMedia();
  stopSyntheticTone();
}
function stopSyntheticTone() {
  if (!soundContext) return;
  void soundContext.close().catch(() => {});
  soundContext = null;
}
function sound(out, hz) {
  const result = status();
  for (const [label, mix] of Object.values(sounds)) {
    const buttonLabel = "Play " + label.toLowerCase();
    const bands = el("ul");
    bands.className = "activity-bands";
    for (const [i, strength] of mix.entries()) {
      if (!strength) continue;
      const band = el("li", `${hz * (i + 1)} Hz · ${Math.round(strength * 100)}% of base amplitude`);
      const meter = el("meter");
      meter.max = 1;
      meter.value = strength;
      meter.setAttribute("aria-hidden", "true");
      band.append(meter);
      bands.append(band);
    }
    out.append(el("h4", label), bands,
      button(buttonLabel, async () => {
        stopActivityAudio();
        try {
          const context = new AudioContext();
          soundContext = context;
          result.textContent = "Starting audio…";
          let timeout;
          try {
            await Promise.race([
              context.resume(),
              new Promise((_, reject) => { timeout = setTimeout(reject, 1000); }),
            ]);
          } catch {
            if (soundContext === context) {
              stopActivityAudio();
              result.textContent = "Audio unavailable. Use the frequency lists to compare the tones.";
            }
            return;
          } finally {
            clearTimeout(timeout);
          }
          if (soundContext !== context) return;
          const now = context.currentTime, volume = context.createGain();
          volume.gain.setValueAtTime(0, now);
          volume.gain.linearRampToValueAtTime(0.1, now + 0.05);
          volume.gain.setValueAtTime(0.1, now + 0.75);
          volume.gain.linearRampToValueAtTime(0, now + 0.85);
          volume.connect(context.destination);
          let last;
          for (const [i, strength] of mix.entries()) {
            if (!strength) continue;
            const voice = context.createOscillator(), gain = context.createGain();
            voice.frequency.value = hz * (i + 1);
            gain.gain.value = strength;
            voice.connect(gain).connect(volume);
            voice.start(now);
            voice.stop(now + 0.86);
            last = voice;
          }
          last.onended = () => { if (soundContext === context) stopActivityAudio(); };
          result.textContent = "Playing " + label.toLowerCase() + ".";
        } catch {
          result.textContent = "Audio unavailable. Use the frequency lists to compare the tones.";
        }
      }));
  }
  out.append(result);
}
export function renderActivity(id, choice, text) {
  const section = el("section"), interactive = el("div");
  interactive.className = "activity-model no-print";
  const fallback = el("p", "On paper: " + text.print);
  section.append(el("h3", text.title), el("p", text.directions), interactive, fallback);
  if (id === "fractions") fractions(interactive, text.data);
  if (id === "seasons") seasons(interactive, choice);
  if (id === "sound") sound(interactive, text.data);
  addLessonMedia(interactive, id, choice);
  interactive.addEventListener("play", stopSyntheticTone, true);
  return section;
}
