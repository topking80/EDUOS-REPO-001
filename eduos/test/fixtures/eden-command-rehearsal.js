// Test-only, synthetic EDEN text-command rehearsal. Not an app or authorization adapter.
const COMMAND = "show me how to find accessibility settings";
const GUIDE = "accessibility";
const VERSION = 1;
const KEYS = ["session", "district", "school", "role", "membershipRole", "surface", "version", "enabled", "incident"];
const STEPS = ["help", "display"];

function allowed(c) {
  return !!c && [c.session, c.district, c.school].every(s => typeof s === "string" && s.length > 0) &&
    c.role === "teacher" && c.membershipRole === "teacher" && c.surface === "me" &&
    c.version === VERSION && c.enabled === true && c.incident === false;
}
const context = c => Object.fromEntries(KEYS.map(key => [key, c[key]]));
const same = (a, b) => KEYS.every(key => a[key] === b[key]);

// Inputs represent fixture-owned observations; no network, persistence, audio,
// OS action, actual click, arbitrary destination, or new app permission.
export function createCommandRehearsal() {
  let generation = 0, pending = null;
  function stop() {
    generation++;
    pending = null;
    return { status: "stopped" };
  }
  function current(id, observed, now) {
    if (!pending || id !== pending.id) return false;
    if (!allowed(observed) || !same(pending.context, observed) || !Number.isFinite(now) || now < pending.startedAt || now >= pending.expiresAt) {
      stop();
      return false;
    }
    return true;
  }
  function propose({ text, final, observed, now }) {
    stop(); // An edited or partial command invalidates the earlier readback.
    if (final !== true) return { status: "incomplete" };
    if (!allowed(observed) || typeof text !== "string" || text.length > 120 || !Number.isFinite(now) ||
       text.trim().toLowerCase() !== COMMAND) return { status: "refused" };
    const id = Object.freeze({ generation });
    pending = { id, context: context(observed), startedAt: now, expiresAt: now + 30_000, index: -1 };
    return { status: "preview", id, readback: text.trim(), guide: GUIDE, version: VERSION,
      steps: [...STEPS], instruction: "This only shows reviewed Help steps. You open Help and Display yourself." };
  }
  function start({ id, observed, now, decision, source }) {
    if (!current(id, observed, now)) return { status: "stale" };
    if (decision !== "start" || source !== "user") return { status: "refused" };
    if (pending.index !== -1) return { status: "refused" };
    pending.index = 0;
    return { status: "manual_step", target: STEPS[0] };
  }
  function observe({ id, observed, now, target, open, source }) {
    if (!current(id, observed, now)) return { status: "stale" };
    if (pending.index < 0 || source !== "app" || open !== true || target !== STEPS[pending.index]) return { status: "unverified" };
    pending.index++;
    if (pending.index < STEPS.length) return { status: "manual_step", target: STEPS[pending.index] };
    stop();
    return { status: "verified", guide: GUIDE };
  }
  return { propose, start, observe, stop };
}
