import { activityText } from "./lesson-activities.js";
import { practiceCopy } from "./lesson-practice.js";
import { storyboardCopy } from "./lesson-storyboard.js";

export function sourceLabel(s) {
  return s.title + " · " + s.org + " · " + s.rights + (s.note ? " · " + s.note : "");
}
export function lessonText(d, teacher) {
  return (d.title.trim() || "Untitled lesson") + "\n\n" + lessonBody(d, teacher);
}

export function lessonOmissions(d) {
  const omitted = [];
  if (d.activity) omitted.push({ fractions: d.activityChoice === "thirds" ? "interactive fraction model" : "interactive fraction model and video", sound: "interactive tones and audio",
    seasons: "interactive seasons model" }[d.activity]);
  if (d.storyboard.length) omitted.push("storyboard visuals and playback");
  if (d.practice) omitted.push("interactive practice checks");
  return omitted;
}

export function lessonBody(d, teacher) {
  const body = [
    [d.subject, d.grade ? "Grade " + d.grade : "", d.minutes ? d.minutes + " min" : ""]
      .filter(Boolean)
      .join(" · "),
  ];
  const parts = teacher
    ? [
        ["Unit or standard", "standard"],
        ["Learning objective", "objective"],
        ["Teacher plan", "plan"],
        ["Student directions", "student"],
        ["Exit ticket", "exit"],
        ["Teacher answer key or rubric (teacher only)", "key"],
      ]
    : [
        ["Learning objective", "objective"],
        ["Student directions", "student"],
        ["Exit ticket", "exit"],
      ];
  for (const [lab, k] of parts) if (d[k].trim()) body.push(lab + "\n" + d[k]);
  const activity = activityText(d.activity, d.activityChoice);
  if (activity) body.push([activity.title, activity.directions, "On paper: " + activity.print].join("\n"));
  const transcript = storyboardCopy(d.storyboard, teacher);
  if (transcript) body.push(transcript);
  const exercise = practiceCopy(d.practice, teacher);
  if (exercise) body.push(exercise);
  if (d.sources.length)
    body.push(
      "Sources\n" +
        d.sources
          .map(
            (s) => sourceLabel(s) + "\n" + s.url + (teacher && s.policy ? "\nRights: " + s.policy : ""),
          )
          .join("\n\n"),
    );
  return body.join("\n\n") + "\n";
}

// A source collection contains citations, not imported works or lesson/answer text.
export function sourceCollectionText(sources) {
  return ["Teacher source collection",
    "Links only. Review each exact edition and reuse terms before copying or adapting content.",
    ...sources.map(s => sourceLabel(s) + "\n" + s.url + (s.policy ? "\nRights: " + s.policy : "")),
  ].join("\n\n") + "\n";
}

// RTF text only: no embedded objects, fields, hyperlinks, or macros.
// Escape every control character and encode Unicode as signed UTF-16 units.
export function editableRtf(text) {
  const encoded = text.replace(/\r\n?/g, "\n").replace(/[\s\S]/g, ch => {
    if (ch === "\n") return "\\par\n";
    if (ch === "\t") return "\\tab ";
    if ("\\{}".includes(ch)) return "\\" + ch;
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127) return "";
    if (code <= 126) return ch;
    return "\\u" + (code > 32767 ? code - 65536 : code) + "?";
  });
  return "{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0{\\fonttbl{\\f0 Arial;}}\n" +
    "\\f0\\fs24\\paperw12240\\paperh15840\\margl1080\\margr1080\\margt1080\\margb1080\n" +
    encoded + "\n}";
}
