import { measuredHarmonics } from "./lesson-media/harmonics-data.js";
import { quarters } from "./lesson-media/quarters.js";

const folder = "/app/lesson-media/";
const clip = "equivalent-fractions.mp4";
const sounds = [["base", "Tone A: base only"], ["layered", "Tone B: added harmonics"]];
const element = (tag, text = "") => Object.assign(document.createElement(tag), { textContent: text });

export function pauseLessonMedia() {
  document.querySelectorAll(".lesson-media :is(audio, video)").forEach(media => media.pause());
}

function player(type, filename, label, panel) {
  const media = element(type);
  const feedback = element("p");
  feedback.setAttribute("role", "status");
  media.controls = true;
  media.preload = "none";
  media.setAttribute("aria-label", label);
  if (type === "video") media.playsInline = true;
  media.addEventListener("play", () => {
    panel.querySelectorAll("audio, video").forEach(other => {
      if (other !== media) other.pause();
    });
  });
  media.addEventListener("error", () => {
    feedback.textContent = "Media unavailable. Use the text explanation.";
  });
  panel.addEventListener("toggle", () => {
    if (!panel.open) media.pause();
    else if (!media.hasAttribute("src")) media.src = folder + filename;
  });
  return [media, feedback];
}

export function addLessonMedia(out, activity, choice) {
  const fraction = activity === "fractions" && choice === "halves";
  const harmonic = activity === "sound" && choice === "high";
  const motion = activity === "fractions" && choice === "quarters";
  if (!fraction && !harmonic && !motion) return;
  const panel = element("details");
  panel.className = "lesson-media no-print";
  if (motion) {
    const sample = "motion-sample/";
    const [video, feedback] = player("video", sample + "quarters.mp4", "Three quarters and six eighths", panel);
    const track = element("track");
    Object.assign(track, { kind: "captions", srclang: "en", label: "English", default: true,
      src: folder + sample + "captions.vtt" });
    video.append(track);
    panel.append(element("summary", "Optional animation · Silent, no audio track"), video, feedback);
    const transcript = element("section");
    transcript.className = "lesson-stills";
    transcript.append(element("h4", "Still images and transcript"));
    for (const [i, scene] of quarters.entries()) {
      const image = element("img");
      image.src = folder + sample + "stills/scene-0" + (i + 1) + ".png";
      image.alt = "";
      transcript.append(element("h5", scene.title + " · " + scene.seconds + " seconds"), image,
        element("p", scene.narration), element("p", "Caption: " + scene.caption));
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) out.append(transcript, panel);
    else out.append(panel, transcript);
    return;
  }
  if (fraction) {
    panel.append(element("summary", "Worked example: one half is two fourths"),
      ...player("video", clip, "Silent fraction demonstration", panel),
      element("p", "Two bars are the same length. Divide the first into halves and shade one half. Divide the second into fourths and shade two fourths. The shaded ends line up: the pieces are smaller, but the share of the whole is the same."));
  } else {
    panel.append(element("summary", "Listen and compare measured harmonics"),
      element("p", "Both samples have the same 440 Hz base pitch. Tone B adds weaker harmonics, which changes the sound without changing that base pitch."));
    for (const [key, label] of sounds) {
      const bands = element("ul");
      for (const {hz, percent} of measuredHarmonics[key]) {
        bands.append(element("li", percent === 0
          ? hz + " Hz: not detected at this precision"
          : hz + " Hz: " + percent + "% of the 440 Hz amplitude"));
      }
      panel.append(element("h4", label), ...player("audio", "tone-" + key + ".wav", label, panel), bands);
    }
  }
  out.append(panel);
}
