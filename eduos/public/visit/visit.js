// VISIT-01: the front-desk sign-in tablet. It holds no staff sign-in: its key is a cookie this script can't read, and
// the server answers only whether to wait. Nothing about a visitor stays on the screen or on the device.
const $ = id => document.getElementById(id);
const TYPES = [["parent_guardian", "Parent or guardian"], ["contractor", "Contractor"], ["volunteer", "Volunteer"], ["guest_speaker", "Guest speaker"], ["delivery", "Delivery"], ["other", "Other"]];
const REASONS = [["meeting", "Meeting"], ["drop_off", "Dropping off or collecting an item"], ["delivery", "Delivery"], ["repair", "Repair or maintenance"], ["volunteering", "Volunteering"], ["classroom_visit", "Classroom visit"], ["event", "School event"], ["other", "Other"]];
const PLACES = [["front_office", "Front office"], ["health_office", "Health office"], ["counseling", "Counseling"], ["cafeteria", "Cafeteria"], ["library", "Library"], ["gym", "Gym"], ["classroom", "Classroom"], ["facilities", "Facilities"], ["other", "Somewhere else"]];
for (const [id, list] of [["type", TYPES], ["reason", REASONS], ["place", PLACES]]) $(id).append(new Option("Choose one", ""), ...list.map(([v, l]) => new Option(l, v)));

const show = id => { for (const s of ["pair", "paused", "entry", "done"]) $(s).hidden = s !== id; };
const say = text => { $("message").textContent = text; };
let requestId = crypto.randomUUID(), backTimer = 0, sending = false;

async function call(method, path = "", body) {
  const r = await fetch(`/api/visitor-tablet${path}`, { method, credentials: "same-origin", cache: "no-store",
    headers: body ? { "content-type": "application/json", "x-eduos-visitor-tablet": "1" } : {}, body: body && JSON.stringify(body) });
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(answer.error || "failed"), { status: r.status });
  return answer.data;
}
function clear() { clearTimeout(backTimer); $("visitForm").reset(); requestId = crypto.randomUUID(); say(""); }

async function check() {
  if (sending || !$("done").hidden) return;
  try {
    const t = await call("GET");
    $("school").textContent = t.schoolName;
    if (t.suspended) { clear(); show("paused"); } else if ($("entry").hidden) { show("entry"); }
    say("");
  } catch (e) {
    if (e.status === 401) { $("school").textContent = ""; show("pair"); } else say("No connection. Please see the front desk.");
  }
}
$("pairForm").addEventListener("submit", async e => {
  e.preventDefault(); say("");
  try { await call("POST", "/pair", { code: $("code").value }); $("code").value = ""; await check(); }
  catch (x) { say(x.status === 400 ? "That code isn't valid. Codes last ten minutes and work once." : "Couldn't set up. Try again."); }
});
$("visitForm").addEventListener("submit", async e => {
  e.preventDefault(); if (sending) return;
  sending = true; say("");
  try {
    const { outcome } = await call("POST", "/visits", { requestId, visitorName: $("name").value.trim(), visitorType: $("type").value, reason: $("reason").value, destination: $("place").value });
    clear();
    $("doneh").textContent = outcome === "waiting" ? "Please wait for the office" : "You're signed in";
    $("doneText").textContent = outcome === "waiting" ? "Please stay at the front office. Someone will be with you." : "Please show your ID at the front desk, and sign out there when you leave.";
    show("done"); $("done").focus();
    backTimer = setTimeout(back, 20000); // the next visitor starts with an empty form
  } catch (x) {
    if (x.status === 401 || x.status === 409) { sending = false; clear(); await check(); }
    else say(x.status === 400 ? "Please check your name and choose from each list." : "Couldn't sign you in. Please see the front desk.");
  }
  sending = false;
});
function back() { clear(); show("entry"); $("name").focus(); check(); }
$("next").addEventListener("click", back);
// A form left half filled is cleared after two minutes, so the next person doesn't see it.
let idle = 0;
$("visitForm").addEventListener("input", () => { clearTimeout(idle); idle = setTimeout(() => { if (!sending) clear(); }, 120000); });
setInterval(check, 30000);
check();
