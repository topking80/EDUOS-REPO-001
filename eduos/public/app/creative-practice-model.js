export const states = Object.freeze(["Idle", "Greet", "Explain"]);
export const events = Object.freeze(["Wave", "Ask", "Finish"]);
const ruleSources = Object.freeze({ Wave: "Idle", Ask: "Greet", Finish: "Explain" });

export function buildStateRules(destinations) {
  if (!Array.isArray(destinations) || destinations.length !== events.length ||
      Array.from(destinations).some(value => !states.includes(value))) return null;
  return Object.fromEntries(events.map((event, i) => [event, destinations[i]]));
}

export function nextState(state, event, rules) {
  if (!states.includes(state) || !events.includes(event) || !rules ||
      state !== ruleSources[event] || !states.includes(rules[event])) return state;
  return rules[event];
}

export function stateTrace(rules) {
  return events.reduce((trace, event) =>
    [...trace, nextState(trace.at(-1), event, rules)], ["Idle"]);
}

const integer = (value, min, max) => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

export function validateTransform(position, yaw, scale) {
  return Array.isArray(position) && position.length === 3 && Array.from(position).every(v => integer(v, -5, 5)) &&
    [0, 90, 180, 270].includes(yaw) &&
    Array.isArray(scale) && scale.length === 3 && Array.from(scale).every(v => integer(v, 1, 3));
}

export function matchesExhibit(position, yaw, scale) {
  return validateTransform(position, yaw, scale) && position.every((v, i) => v === [2, 1, -1][i]) &&
    yaw === 90 && scale.every((v, i) => v === [2, 1, 1][i]);
}

export const timelineScenes = Object.freeze(["Question", "Demonstrate", "Review"]);
export function makeTimeline(seconds, fps = 24) {
  if (!Array.isArray(seconds) || seconds.length !== timelineScenes.length ||
      Array.from(seconds).some(v => !integer(v, 1, 5)) || ![12, 24, 30].includes(fps)) return null;
  let frame = 0;
  return seconds.map((duration, i) => {
    const startFrame = frame;
    frame += duration * fps;
    return { title: timelineScenes[i], startFrame, endFrame: frame };
  });
}

export function sceneAtFrame(timeline, frame) {
  return Array.isArray(timeline) && Number.isInteger(frame) ?
    timeline.find(scene => scene.startFrame <= frame && frame < scene.endFrame) ?? null : null;
}
