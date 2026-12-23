// ATH-14 state association accounts, slice 1: the association's page. Public side:
// active associations by state and one association's page (GET /api/associations).
// Private side, for association staff signed in with a viewer account (WATCH-01):
// accept an invitation, keep the page, its titles, staff and district chairs (admin
// group only), and choose what of your own contact the public page shows. Slice 2: the
// Eligibility and admin groups read the rosters districts sent for games the association
// oversees (name, school, grade, eligible; nothing else). Slice 3: the Officials and admin groups keep the
// association's officials list and assign them to the playoff games it oversees. ATH-13 slice 1: the Athletics and admin
// groups issue, amend, rescind and close sanctions against member schools, teams and adult coaches from the member lists
// linked districts sent, and mark a fine paid or waived (a record only; no money moves). ATH-13 slice 2: the same groups read
// each sanction's appeals and set the hearing date; only the admin group decides (upheld, reduced, overturned), never the
// staff member who issued the appealed version (the server refuses it, and the buttons aren't shown). State stays in memory.
const $ = id => document.getElementById(id);
const hasPasskeys = typeof window.PublicKeyCredential === "function" && !!navigator.credentials;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), c => c.charCodeAt(0));
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const get = path => fetch(path, { credentials: "same-origin", headers: { accept: "application/json" } });
const getData = async path => { const r = await get(path); return r.ok ? (await r.json()).data : null; };
const csrf = async () => { const t = await get("/api/csrf"); return t.ok ? (await t.json()).csrfToken : ""; };
const send = async (path, body, token) => {
  const r = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", ...(token ? { "X-CSRF-Token": token } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const say = text => { $("status").textContent = text; };
// Builds an element; text is always set as text, and null/false children are skipped.
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k === "checked" || k === "selected") e[k] = Boolean(v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid instanceof Node ? kid : String(kid));
  return e;
}
const enc = encodeURIComponent;
const STATES = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  AS: "American Samoa", GU: "Guam", MP: "Northern Mariana Islands", PR: "Puerto Rico", VI: "U.S. Virgin Islands" };
const stateName = code => STATES[code] || code;
const GROUPS = { admin: "Association admin", athletics: "Athletics", officials: "Officials", eligibility: "Eligibility", staff: "Staff (listed only)" };
const STAFF_STATUS = { invited: "Invited", active: "Active", removed: "Removed" };
const ERRORS = { last_admin: "The association needs at least one active admin. Make someone else an admin first.", association_not_found: "That association's page isn't open.",
  forbidden: "Only the association's admins can do this.", invite_not_found: "That invitation isn't for the email you signed in with.",
  not_playoff: "That game isn't a playoff game any more, so the host school assigns its officials.",
  official_not_certified: "That official isn't active and certified on the game's day. Check their certified dates.",
  already_assigned: "That official is already assigned to this game.",
  target_not_member: "That school or team isn't on the district's member list any more. Reload the page.", invalid_terms: "Check the terms for this kind of sanction and the appeal date.",
  invalid_sanction: "Check who the sanction is against: a coach suspension names a coach, and a forfeit or postseason ban names a team.",
  not_in_force: "That sanction was rescinded or closed, so it can't change.", already_marked: "That fine is already marked.", sanction_not_found: "That sanction wasn't found. Reload the page.",
  appeal_not_open: "That appeal isn't open any more. Reload the page.", appeal_not_found: "That appeal wasn't found. Reload the page.",
  already_set: "The hearing is already on that day.", invalid_hearing: "Choose a hearing date of today or later.", already_decided: "That appeal is already decided.",
  issuer_cannot_decide: "You issued this version, so another admin decides its appeal.", admin_group_required: "Only the association's admin group decides appeals.",
  appeal_changed: "The district filed or closed an appeal meanwhile. Reload the page.", invalid_decision: "Choose a decision and give a reason." };
const refused = (res, fallback) => ERRORS[res.body?.error] || fallback;
const https = v => /^https:\/\/[^\s]+$/i.test(v);
const outLink = (href, text) => https(href || "") ? el("a", { href, target: "_blank", rel: "noopener noreferrer nofollow" }, text, el("span", { class: "sr" }, " (opens in a new tab)")) : null;
const day = d => d ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T12:00:00` : d).toLocaleDateString(undefined, { dateStyle: "medium" }) : "";
const sportsText = list => (list || []).join(", ");
const sportsList = v => v.split(",").map(s => s.trim()).filter(Boolean);
const LEVELS = { varsity: "Varsity", junior_varsity: "Junior varsity", freshman: "Freshman", middle_school: "Middle school" };
const when = d => d ? new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
// Slice 2: the groups that read overseen games' rosters.
const ROSTER_GROUPS = new Set(["eligibility", "admin"]);
// Slice 3: the groups that keep the officials list and assign officials to playoff games.
const OFFICIALS_GROUPS = new Set(["officials", "admin"]);
const ROLES = { referee: "Referee", umpire: "Umpire", judge: "Judge", line: "Line judge", other: "Other" };
const OFFICIAL_STATUS = { active: "Active", retired: "Retired" };
// ATH-13 slice 1: the groups that issue and change sanctions.
const SANCTION_GROUPS = new Set(["athletics", "admin"]);
const SANCTION_KINDS = { warning: "Warning", fine: "Fine (recorded only)", probation: "Probation", forfeit: "Forfeit of one game", postseason_ban: "Postseason ban", coach_suspension: "Coach suspension" };
const SANCTION_TARGETS = { school: "The school", team: "A team", coach: "A coach on a team" };
const SANCTION_REASONS = { ineligible_participant: "Ineligible participant", conduct: "Conduct", rule_violation: "Rule violation", administrative: "Administrative", other: "Other" };
const SANCTION_STATUS = { in_force: "In force", rescinded: "Rescinded", closed: "Closed" };
const SANCTION_CHANGES = { issued: "Issued", amended: "Amended", rescinded: "Rescinded", closed: "Closed", fine_paid: "Fine marked paid", fine_waived: "Fine waived" };
const FINE_STATUS = { unpaid: "Not paid", paid: "Paid", waived: "Waived" };
// ATH-13 slice 2: appeals.
const APPEAL_STATUS = { open: "Open", withdrawn: "Withdrawn by the district", decided: "Decided", superseded: "Closed by an amendment" };
const APPEAL_DECISIONS = { upheld: "Upheld", reduced: "Reduced (a new version)", overturned: "Overturned (rescinded)" };
const APPEAL_CHANGES = { filed: "Filed by the district", withdrawn: "Withdrawn by the district", hearing_set: "Hearing set", decided: "Decided", superseded: "Closed by an amendment" };
const money = cents => (cents / 100).toLocaleString(undefined, { style: "currency", currency: "USD" });

// ---------- public side ----------
async function showList() {
  const list = await getData("/api/associations");
  if (!list) { say("Couldn't load the associations. Try again."); return; }
  // The server orders by state, then name: one heading per state.
  const byState = new Map();
  for (const a of list) byState.set(a.state, [...(byState.get(a.state) || []), a]);
  $("assocList").replaceChildren(...[...byState].map(([code, items]) => [el("h3", {}, stateName(code)),
    el("ul", { class: "list" }, items.map(a => el("li", {}, el("a", { href: `#${enc(a.id)}` }, `${a.name} (${a.shortName})`))))]).flat());
  $("noAssoc").hidden = list.length > 0;
  $("page").hidden = true; $("list").hidden = false;
}

async function showPage(id) {
  const r = await get(`/api/associations/${enc(id)}`);
  if (!r.ok) { say(r.status === 404 ? "That association's page isn't open. Pick one from the list." : "Couldn't load the page. Try again."); await showList(); return; }
  const a = (await r.json()).data;
  $("pageh").textContent = `${a.name} (${a.shortName})`;
  const contact = s => [s.name, s.email, s.phone].filter(Boolean).join(" · ");
  $("pageBody").replaceChildren(
    el("dl", {}, el("dt", {}, "State"), el("dd", {}, stateName(a.state)), a.website ? [el("dt", {}, "Website"), el("dd", {}, outLink(a.website, a.website))] : null,
      a.sports?.length ? [el("dt", {}, "Sports"), el("dd", {}, sportsText(a.sports))] : null),
    el("h3", {}, "Staff"),
    a.staff?.length ? el("ul", { class: "list" }, a.staff.map(s => el("li", {}, el("strong", {}, s.title), contact(s) ? el("span", { class: "when" }, contact(s)) : null))) : el("p", { class: "note" }, "No staff listed yet."),
    a.staffPageUrl ? el("p", { class: "note" }, "Titles as the association lists them on ", outLink(a.staffPageUrl, "its staff page"), a.staffPageReadOn ? `, read on ${day(a.staffPageReadOn)}.` : ".") : null,
    el("h3", {}, "District chairs"),
    a.chairs?.length ? el("ul", { class: "list" }, a.chairs.map(c => el("li", {}, el("strong", {}, `${c.sport}, ${c.grouping}`), el("span", { class: "when" }, c.name || "Name not shown")))) : el("p", { class: "note" }, "No district chairs listed yet."),
    el("p", { class: "note" }, "A name, email or phone shows only when that person chose to show it. Links open the association's own site in a new tab."));
  $("list").hidden = true; $("page").hidden = false; $("page").focus();
}

const route = () => { let id = ""; try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* a malformed hash shows the list */ } return id ? showPage(id) : showList(); };
window.addEventListener("hashchange", () => { route().catch(() => say("You're offline. EduOS needs a connection to show this page.")); });

// ---------- sign-in (the WATCH-01 viewer sign-in, as /watch/ starts it) ----------
async function showSignIn(schoolAccount) {
  $("school").hidden = !schoolAccount;
  const list = (await getData("/api/viewer/providers")) || [];
  const links = list.map(p => el("a", { class: "button", href: `/auth/viewer/${enc(p.id)}/login` }, `Continue with ${p.label}`));
  $("providers").replaceChildren(...(links.length ? links : [el("p", {}, "Sign-in isn't turned on yet. Check back soon.")]));
  $("passkeySignIn").hidden = !hasPasskeys;
  for (const id of ["account", "invites", "noMembership"]) $(id).hidden = true;
  $("memberships").replaceChildren();
  $("signin").hidden = false;
}

// ---------- private side ----------
async function showStaff() {
  const d = await getData("/api/viewer/associations");
  if (!d) { say("Couldn't load your associations. Try again."); return; }
  $("inviteList").replaceChildren(...d.invites.map(i => el("li", {}, el("span", {}, el("strong", {}, i.name), el("span", { class: "when" }, i.title)),
    el("button", { type: "button", "aria-label": `Accept the invitation from ${i.name}`, onclick: e => accept(i, e.currentTarget) }, "Accept"))));
  $("invites").hidden = d.invites.length === 0;
  $("memberships").replaceChildren(...d.memberships.map((m, n) => membership(m, `m${n}`)));
  $("noMembership").hidden = d.memberships.length > 0 || d.invites.length > 0;
}

async function accept(i, b) {
  b.disabled = true;
  try {
    const res = await send(`/api/viewer/associations/invites/${enc(i.staffId)}/accept`, {}, await csrf());
    if (res.status !== 200) { say(refused(res, "Couldn't accept the invitation. Try again.")); return; }
    say(`You're on ${i.name}'s staff.`);
    await showStaff();
  } catch { say("You're offline. Try again when you're connected."); }
  finally { b.disabled = false; }
}

function membership(m, p) {
  const section = el("section", { class: "card", "aria-labelledby": `${p}-h` },
    el("h2", { id: `${p}-h` }, `${m.name} (${m.shortName})`),
    el("p", { class: "note" }, `${m.title} · ${GROUPS[m.roleGroup] || m.roleGroup} · ${stateName(m.state)}`));
  const admin = m.admin ? el("div", { id: `${p}-admin`, tabindex: "-1" }) : null;
  const games = ROSTER_GROUPS.has(m.roleGroup) ? el("div", { id: `${p}-games` }) : null;
  const officials = OFFICIALS_GROUPS.has(m.roleGroup) ? el("div", { id: `${p}-officials`, tabindex: "-1" }) : null;
  const sanctions = SANCTION_GROUPS.has(m.roleGroup) ? el("div", { id: `${p}-sanctions`, tabindex: "-1" }) : null;
  const contact = el("div", { id: `${p}-contact` });
  section.append(...[games, officials, sanctions, admin, contact].filter(Boolean));
  if (sanctions) sanctionsArea(sanctions, m, p).catch(() => say("You're offline. Try again when you're connected."));
  if (games) overseenGames(games, m, p).catch(() => say("You're offline. Try again when you're connected."));
  if (officials) officialsArea(officials, m, p).catch(() => say("You're offline. Try again when you're connected."));
  if (admin) adminArea(admin, m, p).catch(() => say("You're offline. Try again when you're connected."));
  myContact(contact, m, p).catch(() => say("You're offline. Try again when you're connected."));
  return section;
}

// The rosters districts sent for games this association oversees: four fields per athlete, nothing else.
async function overseenGames(box, m, p) {
  const list = await getData(`/api/viewer/associations/${enc(m.associationId)}/overseen-games`);
  const roster = r => el("table", {},
    el("caption", {}, r.school, el("span", { class: "when" }, `Sent ${when(r.sentAt)}`)),
    el("thead", {}, el("tr", {}, ["Name", "School", "Grade", "Eligible"].map(t => el("th", { scope: "col" }, t)))),
    el("tbody", {}, (r.athletes || []).length ? r.athletes.map(a => el("tr", {}, el("td", {}, a.name), el("td", {}, a.school), el("td", {}, a.grade ?? ""), el("td", {}, a.eligible ? "Eligible" : "Not eligible")))
      : el("tr", {}, el("td", { colspan: 4 }, "No athletes on this roster."))));
  box.replaceChildren(el("h3", { id: `${p}-games-h` }, "Overseen games"),
    el("p", { class: "note" }, "Games your association oversees and the rosters each district sent: each athlete's name, school, grade and whether they're eligible, for athletes whose guardian signed the district sports slip. Each roster is deleted the day after the game, or at once if the district unlinks."),
    !list ? el("p", { class: "note" }, "Couldn't load the overseen games.")
      : list.length ? el("ul", { class: "list" }, list.map(g => el("li", { class: "block" },
        el("h4", {}, `${g.sport}, ${LEVELS[g.level] || g.level}`),
        el("p", { class: "when" }, `${when(g.startsAt)} · ${g.hostSchool} hosts ${g.otherSchool}`),
        (g.rosters || []).length ? g.rosters.map(roster) : el("p", { class: "note" }, "No roster sent yet."))))
        : el("p", { class: "note" }, "No overseen games. A host school's athletic director marks a game between districts for your association to oversee."));
}

// One POST from the admin (or officials) area: says what happened, then redraws the area.
async function adminPost(box, m, p, path, body, done, failed, redraw = adminArea) {
  try {
    const res = await send(`/api/viewer/associations/${enc(m.associationId)}${path}`, body, await csrf());
    if (res.status !== 200 && res.status !== 201) { say(refused(res, failed)); return false; }
    say(done);
    await redraw(box, m, p); box.focus();
    return true;
  } catch { say("You're offline. Try again when you're connected."); return false; }
}
const field = (id, label, input) => [el("label", { for: id }, label), input];
const groupSelect = (id, value, label) => el("select", { id, ...(label ? { "aria-label": label } : {}) },
  Object.entries(GROUPS).map(([v, t]) => el("option", { value: v, selected: v === value }, t)));
const submitting = handler => async e => { e.preventDefault(); const b = e.currentTarget.querySelector("button[type=submit]"); if (b) b.disabled = true;
  try { await handler(e); } finally { if (b?.isConnected) b.disabled = false; } };
// The same inline step as the app's reasonForm: the button's slot turns into a short form until confirmed or cancelled.
function inlineConfirm(slot, { label, reason, confirm }, onConfirm) {
  const back = [...slot.childNodes];
  const input = reason ? el("input", { "aria-label": label, required: true, minlength: 1, maxlength: 500, placeholder: label }) : null;
  slot.replaceChildren(el("form", { class: "row", onsubmit: submitting(async () => { if (input && !input.value.trim()) return input.focus(); await onConfirm(input?.value.trim()); }) },
    input || el("span", {}, label), el("button", { type: "submit" }, confirm), el("button", { type: "button", class: "secondary", onclick: () => { slot.replaceChildren(...back); back[0]?.focus?.(); } }, "Cancel")));
  (input || slot.querySelector("button[type=submit]")).focus();
}

async function adminArea(box, m, p) {
  const d = await getData(`/api/viewer/associations/${enc(m.associationId)}/admin`);
  if (!d) { box.replaceChildren(el("p", { class: "note" }, "Couldn't load the administration area.")); return; }
  const post = (path, body, done, failed) => adminPost(box, m, p, path, body, done, failed);
  const a = d.association;

  const pg = { website: el("input", { id: `${p}-web`, type: "url", inputmode: "url", required: true, maxlength: 2000, value: a.website || "" }),
    staffPage: el("input", { id: `${p}-sp`, type: "url", inputmode: "url", required: true, maxlength: 2000, value: a.staffPageUrl || "" }),
    readOn: el("input", { id: `${p}-read`, type: "date", required: true, value: a.staffPageReadOn || "" }),
    sports: el("input", { id: `${p}-sports`, maxlength: 2000, value: sportsText(a.sports), "aria-describedby": `${p}-sports-help` }) };
  const pageForm = el("form", { class: "stack", onsubmit: submitting(async () => {
      if (!https(pg.website.value.trim()) || !https(pg.staffPage.value.trim())) return say("Both addresses must start with https://.");
      const sports = sportsList(pg.sports.value);
      if (sports.length > 30) return say("List at most 30 sports.");
      await post("/page", { website: pg.website.value.trim(), staffPageUrl: pg.staffPage.value.trim(), staffPageReadOn: pg.readOn.value, sports }, "Saved the page.", "Couldn't save the page. Check the fields.");
    }) },
    el("h3", {}, "The page"), field(`${p}-web`, "Website", pg.website), field(`${p}-sp`, "Staff page address", pg.staffPage),
    field(`${p}-read`, "Date you read the staff page", pg.readOn), field(`${p}-sports`, "Sports", pg.sports),
    el("p", { id: `${p}-sports-help`, class: "note" }, "Separate them with commas, like Football, Soccer, Track."), el("button", { type: "submit" }, "Save the page"));

  const titleRow = (t, n) => {
    const name = el("input", { id: `${p}-t${n}`, required: true, maxlength: 120, value: t.title });
    const group = groupSelect(`${p}-t${n}-g`, t.roleGroup);
    return el("li", { class: "block" }, el("form", { class: "stack", onsubmit: submitting(() => post(`/titles/${enc(t.id)}`, { title: name.value.trim(), roleGroup: group.value }, `Saved ${name.value.trim()}.`, "Couldn't save the title.")) },
      field(`${p}-t${n}`, "Title", name), field(`${p}-t${n}-g`, `What ${t.title} can do in EduOS`, group), el("button", { type: "submit", "aria-label": `Save title ${t.title}` }, "Save")));
  };
  const nt = { title: el("input", { id: `${p}-nt`, required: true, maxlength: 120 }), group: groupSelect(`${p}-nt-g`, "staff") };
  const titles = el("div", { class: "stack" }, el("h3", {}, "Titles"),
    el("p", { class: "note" }, "Use the titles from your own staff page. Each title does one kind of EduOS work; Staff (listed only) appears on the page with no EduOS access."),
    d.titles.length ? el("ul", { class: "list" }, d.titles.map(titleRow)) : el("p", { class: "note" }, "No titles yet."),
    el("form", { class: "stack", onsubmit: submitting(() => post("/titles", { title: nt.title.value.trim(), roleGroup: nt.group.value }, `Added ${nt.title.value.trim()}.`, "Couldn't add the title.")) },
      el("h4", {}, "Add a title"), field(`${p}-nt`, "Title", nt.title), field(`${p}-nt-g`, "What it can do in EduOS", nt.group), el("button", { type: "submit" }, "Add title")));

  const staffRow = s => el("li", {}, el("span", {}, el("strong", {}, s.displayName), el("span", { class: "when" }, [s.title, GROUPS[s.roleGroup] || s.roleGroup, s.email, STAFF_STATUS[s.status] || s.status].filter(Boolean).join(" · "))),
    s.status === "removed" ? null : el("span", {}, el("button", { type: "button", class: "secondary", "aria-label": `Remove ${s.displayName}`,
      onclick: e => inlineConfirm(e.currentTarget.parentNode, { label: `Why remove ${s.displayName}?`, reason: true, confirm: "Remove" },
        reason => post(`/staff/${enc(s.id)}/remove`, { reason }, `Removed ${s.displayName}.`, `Couldn't remove ${s.displayName}.`)) }, "Remove")));
  const ns = { name: el("input", { id: `${p}-ns`, required: true, maxlength: 160, autocomplete: "off" }), email: el("input", { id: `${p}-ns-e`, type: "email", required: true, maxlength: 320, autocomplete: "off" }),
    title: el("select", { id: `${p}-ns-t`, required: true }, d.titles.map(t => el("option", { value: t.id }, `${t.title} (${GROUPS[t.roleGroup] || t.roleGroup})`))) };
  const staff = el("div", { class: "stack" }, el("h3", {}, "Staff"),
    d.staff.length ? el("ul", { class: "list" }, d.staff.map(staffRow)) : el("p", { class: "note" }, "No staff yet."),
    d.titles.length ? el("form", { class: "stack", onsubmit: submitting(() => post("/staff", { displayName: ns.name.value.trim(), email: ns.email.value.trim().toLowerCase(), titleId: ns.title.value },
        `Invited ${ns.name.value.trim()}. They sign in on this page with that email and accept.`, "Couldn't send the invitation. Check the fields.")) },
      el("h4", {}, "Invite staff"), field(`${p}-ns`, "Name", ns.name), field(`${p}-ns-e`, "Work email they sign in with", ns.email), field(`${p}-ns-t`, "Title", ns.title),
      el("button", { type: "submit" }, "Invite")) : el("p", { class: "note" }, "Add a title before you invite staff."));

  const active = d.staff.filter(s => s.status === "active");
  const chairRow = c => el("li", {}, el("span", {}, el("strong", {}, `${c.sport}, ${c.grouping}`), el("span", { class: "when" }, c.name)),
    el("span", {}, el("button", { type: "button", class: "secondary", "aria-label": `Remove chair ${c.sport}, ${c.grouping}`,
      onclick: e => inlineConfirm(e.currentTarget.parentNode, { label: `Remove ${c.name} as chair?`, confirm: "Remove" },
        () => post(`/chairs/${enc(c.id)}/remove`, {}, "Removed the chair.", "Couldn't remove the chair.")) }, "Remove")));
  const nc = { staff: el("select", { id: `${p}-nc`, required: true }, active.map(s => el("option", { value: s.id }, s.displayName))),
    sport: el("input", { id: `${p}-nc-s`, required: true, maxlength: 60 }), grouping: el("input", { id: `${p}-nc-g`, required: true, maxlength: 80, placeholder: "District 12-5A" }) };
  const chairs = el("div", { class: "stack" }, el("h3", {}, "District chairs"),
    el("p", { class: "note" }, "A chair holds one sport for one district grouping."),
    d.chairs.length ? el("ul", { class: "list" }, d.chairs.map(chairRow)) : el("p", { class: "note" }, "No chairs yet."),
    active.length ? el("form", { class: "stack", onsubmit: submitting(() => post("/chairs", { staffId: nc.staff.value, sport: nc.sport.value.trim(), grouping: nc.grouping.value.trim() }, "Added the chair.", "Couldn't add the chair. Check the fields.")) },
      el("h4", {}, "Add a chair"), field(`${p}-nc`, "Staff member", nc.staff), field(`${p}-nc-s`, "Sport", nc.sport), field(`${p}-nc-g`, "District grouping", nc.grouping),
      el("button", { type: "submit" }, "Add chair")) : null);

  box.replaceChildren(el("h3", { class: "area" }, "Administration"), pageForm, titles, staff, chairs);
}

// Slice 3: the association's officials (adults: name, registration number, sports, certified dates; no contact details)
// and the playoff games it oversees, where it assigns them. The host school handles every other game's officials.
async function officialsArea(box, m, p) {
  const base = `/api/viewer/associations/${enc(m.associationId)}`;
  const [list, games] = await Promise.all([getData(`${base}/officials`), getData(`${base}/playoff-games`)]);
  const post = (path, body, done, failed) => adminPost(box, m, p, path, body, done, failed, officialsArea);
  const withReason = (slot, label, confirm, onReason) => inlineConfirm(slot, { label, reason: true, confirm }, reason => {
    if (reason.length < 3) { say("Give a reason of at least 3 characters."); return undefined; }
    return onReason(reason);
  });

  const officialRow = o => el("li", {}, el("span", {}, el("strong", {}, o.name),
      el("span", { class: "when" }, [`Registration ${o.registrationRef}`, sportsText(o.sports), `Certified ${day(o.certifiedFrom)} to ${day(o.certifiedTo)}`, OFFICIAL_STATUS[o.status] || o.status].join(" · "))),
    o.status === "active" ? el("span", {}, el("button", { type: "button", class: "secondary", "aria-label": `Retire ${o.name}`,
      onclick: e => withReason(e.currentTarget.parentNode, `Why retire ${o.name}?`, "Retire",
        reason => post(`/officials/${enc(o.id)}/retire`, { reason }, `Retired ${o.name}.`, `Couldn't retire ${o.name}.`)) }, "Retire")) : null);
  const no = { name: el("input", { id: `${p}-no`, required: true, maxlength: 200, autocomplete: "off" }),
    ref: el("input", { id: `${p}-no-r`, required: true, maxlength: 100, autocomplete: "off" }),
    sports: el("input", { id: `${p}-no-s`, required: true, maxlength: 2000, "aria-describedby": `${p}-no-s-help` }),
    from: el("input", { id: `${p}-no-f`, type: "date", required: true }), to: el("input", { id: `${p}-no-t`, type: "date", required: true }) };
  const addForm = el("form", { class: "stack", onsubmit: submitting(async () => {
      const sports = sportsList(no.sports.value);
      if (!sports.length || sports.length > 30 || sports.some(s => s.length > 60)) return say("List 1 to 30 sports, each up to 60 characters.");
      if (no.to.value < no.from.value) return say("The certified-to date can't be before the certified-from date.");
      await post("/officials", { name: no.name.value.trim(), registrationRef: no.ref.value.trim(), sports, certifiedFrom: no.from.value, certifiedTo: no.to.value },
        `Added ${no.name.value.trim()}.`, "Couldn't add the official. Check the fields.");
    }) },
    el("h4", {}, "Add an official"), field(`${p}-no`, "Name", no.name), field(`${p}-no-r`, "Registration number", no.ref), field(`${p}-no-s`, "Sports", no.sports),
    el("p", { id: `${p}-no-s-help`, class: "note" }, "Separate them with commas, like Football, Soccer."),
    field(`${p}-no-f`, "Certified from", no.from), field(`${p}-no-t`, "Certified to", no.to), el("button", { type: "submit" }, "Add official"));

  const active = (list || []).filter(o => o.status === "active");
  const gameItem = (g, n) => {
    const q = `${p}-pg${n}`, label = `${g.sport}, ${g.hostSchool} hosts ${g.otherSchool}`;
    const who = el("select", { id: q, required: true }, active.map(o => el("option", { value: o.id }, `${o.name} (${o.registrationRef}), certified to ${day(o.certifiedTo)}`)));
    const role = el("select", { id: `${q}-role` }, Object.entries(ROLES).map(([v, t]) => el("option", { value: v }, t)));
    const path = `/playoff-games/${enc(g.gameRef)}/assignments`;
    return el("li", { class: "block" }, el("h4", {}, `${g.sport}, ${LEVELS[g.level] || g.level}`),
      el("p", { class: "when" }, `${when(g.startsAt)} · ${g.hostSchool} hosts ${g.otherSchool}`),
      (g.assignments || []).length ? el("ul", { class: "list" }, g.assignments.map(a => el("li", {},
        el("span", {}, el("strong", {}, a.name), el("span", { class: "when" }, ROLES[a.role] || a.role)),
        el("span", {}, el("button", { type: "button", class: "secondary", "aria-label": `Remove ${a.name} from ${label}`,
          onclick: e => withReason(e.currentTarget.parentNode, `Why remove ${a.name}?`, "Remove",
            reason => post(`${path}/${enc(a.id)}/remove`, { reason }, `Removed ${a.name}. Both districts are told.`, `Couldn't remove ${a.name}.`)) }, "Remove")))))
        : el("p", { class: "note" }, "No officials assigned yet."),
      active.length ? el("form", { class: "stack", onsubmit: submitting(() => {
          const name = active.find(o => o.id === who.value)?.name || "the official";
          return post(path, { officialId: who.value, role: role.value }, `Assigned ${name} as ${ROLES[role.value]}. Both districts are told.`, "Couldn't assign the official.");
        }) },
        field(q, "Official", who), field(`${q}-role`, "Role", role), el("button", { type: "submit", "aria-label": `Assign an official to ${label}` }, "Assign"))
        : el("p", { class: "note" }, "Add an active official above to assign one."));
  };

  box.replaceChildren(el("h3", {}, "Officials"),
    el("p", { class: "note" }, "Your association's officials, all adults: name, registration number, sports and certified dates. No contact details are kept."),
    !list ? el("p", { class: "note" }, "Couldn't load the officials.") : list.length ? el("ul", { class: "list" }, list.map(officialRow)) : el("p", { class: "note" }, "No officials yet. Add one below."),
    addForm,
    el("h3", {}, "Playoff games"),
    el("p", { class: "note" }, "Playoff games your association oversees. You assign their officials; the host school handles every other game's. Each change is sent to both districts with the official's name and role only."),
    !games ? el("p", { class: "note" }, "Couldn't load the playoff games.")
      : games.length ? el("ul", { class: "list" }, games.map(gameItem))
        : el("p", { class: "note" }, "No playoff games. A host school's athletic director marks a game between districts as a playoff game your association oversees."));
}

// ATH-13 slice 1: sanctions against member schools, teams and adult coaches. Never a student. Each change is signed and
// sent to the district at once; a fine is a record only.
function termsFields(q, kind, cur = {}) {
  const f = {}, rows = [];
  const add = (key, label, input) => { f[key] = input; rows.push(field(`${q}-${key}`, label, input)); };
  if (kind === "fine") {
    add("amount", "Amount in dollars", el("input", { id: `${q}-amount`, type: "number", min: "0.01", step: "0.01", required: true, value: cur.fineAmountCents ? (cur.fineAmountCents / 100).toFixed(2) : "" }));
    add("due", "Due on", el("input", { id: `${q}-due`, type: "date", required: true, value: cur.fineDueOn || "" }));
  }
  if (["probation", "coach_suspension"].includes(kind)) add("starts", "Starts on", el("input", { id: `${q}-starts`, type: "date", required: true, value: cur.startsOn || "" }));
  if (kind === "probation") add("ends", "Ends on", el("input", { id: `${q}-ends`, type: "date", required: true, value: cur.endsOn || "" }));
  if (kind === "coach_suspension") {
    add("ends", "Ends on (or give a number of games)", el("input", { id: `${q}-ends`, type: "date", value: cur.endsOn || "" }));
    add("games", "Number of games (or give an end date)", el("input", { id: `${q}-games`, type: "number", min: 1, max: 100, step: 1, value: cur.games ?? "" }));
  }
  if (kind === "forfeit") {
    add("gameOn", "Game day", el("input", { id: `${q}-gameOn`, type: "date", required: true, value: cur.gameOn || "" }));
    add("opponent", "Opponent", el("input", { id: `${q}-opponent`, required: true, maxlength: 200, value: cur.gameOpponent || "" }));
  }
  add("reason", "Reason", el("select", { id: `${q}-reason` }, Object.entries(SANCTION_REASONS).map(([v, t]) => el("option", { value: v, selected: v === cur.reasonCode }, t))));
  add("summary", "Summary (no student names)", el("textarea", { id: `${q}-summary`, required: true, minlength: 3, maxlength: 500, rows: 3 }, cur.summary || ""));
  add("appealBy", "Appeal by", el("input", { id: `${q}-appealBy`, type: "date", required: true, value: cur.appealBy || "" }));
  // The terms the kind takes, or null after saying what's missing.
  const read = () => {
    const t = { reasonCode: f.reason.value, summary: f.summary.value.trim(), appealBy: f.appealBy.value };
    if (t.summary.length < 3 || !t.appealBy) { say("Give a summary of at least 3 characters and an appeal date."); return null; }
    if (f.amount) { const c = Math.round(Number(f.amount.value) * 100); if (!(c >= 1)) { say("Give the fine's amount."); return null; } t.fineAmountCents = c; t.fineDueOn = f.due.value; }
    if (f.starts) t.startsOn = f.starts.value;
    if (f.ends?.value) t.endsOn = f.ends.value;
    if (f.games?.value) t.games = Number(f.games.value);
    if (kind === "coach_suspension" && Boolean(t.endsOn) === Boolean(t.games)) { say("Give either an end date or a number of games."); return null; }
    if (f.gameOn) { t.gameOn = f.gameOn.value; t.gameOpponent = f.opponent.value.trim(); }
    return t;
  };
  return { rows, read };
}
const sanctionTarget = s => s.targetKind === "coach" ? `${s.coachName}, ${s.teamSport} ${LEVELS[s.teamLevel] || s.teamLevel}, ${s.schoolName}`
  : s.targetKind === "team" ? `${s.schoolName} ${s.teamSport}, ${LEVELS[s.teamLevel] || s.teamLevel}` : s.schoolName;
const sanctionTerms = s => [s.startsOn ? `From ${day(s.startsOn)}` : null, s.endsOn ? `to ${day(s.endsOn)}` : null, s.games ? `${s.games} game${s.games === 1 ? "" : "s"}` : null,
  s.fineAmountCents ? `${money(s.fineAmountCents)} due ${day(s.fineDueOn)}, ${FINE_STATUS[s.fineStatus] || s.fineStatus}` : null,
  s.gameOn ? `Game on ${day(s.gameOn)} against ${s.gameOpponent}` : null].filter(Boolean).join(" · ");

async function sanctionsArea(box, m, p) {
  const d = await getData(`/api/viewer/associations/${enc(m.associationId)}/sanctions`);
  const post = (path, body, done, failed) => adminPost(box, m, p, path, body, done, failed, sanctionsArea);
  if (!d) { box.replaceChildren(el("h3", {}, "Sanctions"), el("p", { class: "note" }, "Couldn't load the sanctions.")); return; }
  const schools = d.members.flatMap(x => x.schools.map(s => ({ ...s, districtId: x.districtId })));

  const f = { school: el("select", { id: `${p}-ns-school`, required: true }, schools.map((s, n) => el("option", { value: n }, s.name))),
    target: el("select", { id: `${p}-ns-target` }, Object.entries(SANCTION_TARGETS).map(([v, t]) => el("option", { value: v }, t))),
    team: el("select", { id: `${p}-ns-team` }), coach: el("input", { id: `${p}-ns-coach`, maxlength: 160, autocomplete: "off" }),
    kind: el("select", { id: `${p}-ns-kind` }, Object.entries(SANCTION_KINDS).map(([v, t]) => el("option", { value: v }, t))) };
  const teamRow = el("div", { class: "stack" }, field(`${p}-ns-team`, "Team", f.team)), coachRow = el("div", { class: "stack" }, field(`${p}-ns-coach`, "Coach's name", f.coach));
  const termsBox = el("div", { class: "stack" });
  let terms = null;
  const redraw = () => {
    const sc = schools[Number(f.school.value)];
    f.team.replaceChildren(...(sc?.teams || []).map(t => el("option", { value: t.teamRef }, `${t.sport}, ${LEVELS[t.level] || t.level}`)));
    teamRow.hidden = f.target.value === "school"; coachRow.hidden = f.target.value !== "coach";
    terms = termsFields(`${p}-ns`, f.kind.value); termsBox.replaceChildren(...terms.rows.flat());
  };
  for (const x of [f.school, f.target, f.kind]) x.addEventListener("change", redraw);
  const issueForm = schools.length ? el("form", { class: "stack", onsubmit: submitting(async () => {
      const sc = schools[Number(f.school.value)], kind = f.kind.value, target = f.target.value, t = terms.read();
      if (!t) return;
      if ((kind === "coach_suspension") !== (target === "coach")) return say("A coach suspension names a coach, and only a suspension can.");
      if (["forfeit", "postseason_ban"].includes(kind) && target !== "team") return say("A forfeit or postseason ban names a team.");
      if (target !== "school" && !f.team.value) return say("Choose the team.");
      if (target === "coach" && !f.coach.value.trim()) return say("Type the coach's name.");
      await post("/sanctions", { districtId: sc.districtId, targetKind: target, schoolRef: sc.schoolRef, ...(target !== "school" ? { teamRef: f.team.value } : {}),
        ...(target === "coach" ? { coachName: f.coach.value.trim() } : {}), kind, terms: t }, `Issued. ${sc.name}'s district has it now.`, "Couldn't issue the sanction. Check the fields.");
    }) },
    el("h4", {}, "Issue a sanction"), field(`${p}-ns-school`, "Member school", f.school), field(`${p}-ns-target`, "Against", f.target), teamRow, coachRow,
    field(`${p}-ns-kind`, "Kind", f.kind), termsBox,
    el("p", { class: "note" }, "A fine is recorded only: the school pays the association directly. Never name a student."), el("button", { type: "submit" }, "Issue"))
    : el("p", { class: "note" }, "No member schools yet. A linked district's superintendent sends its member list from EduOS.");
  if (schools.length) redraw();

  const withReason = (slot, label, confirm, onReason) => inlineConfirm(slot, { label, reason: true, confirm }, reason => {
    if (reason.length < 3) { say("Give a reason of at least 3 characters."); return undefined; }
    return onReason(reason);
  });
  const amendForm = (slot, s, n) => {
    const back = [...slot.childNodes], q = `${p}-am${n}`, tf = termsFields(q, s.sanctionKind, s);
    const why = el("input", { id: `${q}-why`, required: true, minlength: 3, maxlength: 500 });
    slot.replaceChildren(el("form", { class: "stack", onsubmit: submitting(async () => {
        const t = tf.read();
        if (!t) return;
        if (why.value.trim().length < 3) { say("Give a reason of at least 3 characters."); return why.focus(); }
        await post(`/sanctions/${enc(s.id)}/amend`, { terms: t, reason: why.value.trim() }, "Amended. The district has the new version.", "Couldn't amend the sanction. Check the fields.");
      }) }, el("h4", {}, "Amend"), ...tf.rows, field(`${q}-why`, "Why amend it", why), el("button", { type: "submit" }, "Save new version"),
      el("button", { type: "button", class: "secondary", onclick: () => { slot.replaceChildren(...back); back[0]?.focus?.(); } }, "Cancel")));
    slot.querySelector("select, input, textarea")?.focus();
  };
  // One appeal: its grounds and history; the hearing date for an open one; the decision for an admin who didn't issue that version.
  const appealItem = (s, label, a, q) => {
    const path = `/appeals/${enc(a.id)}`, name = `the appeal of ${label}, version ${a.version}`;
    const decideBy = (decision, reason) => post(`${path}/decide`, { decision, reason }, `Decided: ${APPEAL_DECISIONS[decision]}. The district is told.`, "Couldn't record the decision.");
    const reduceForm = slot => {
      const back = [...slot.childNodes], tf = termsFields(`${q}-r`, s.sanctionKind, s);
      const why = el("input", { id: `${q}-r-why`, required: true, minlength: 3, maxlength: 500 });
      slot.replaceChildren(el("form", { class: "stack", onsubmit: submitting(async () => {
          const t = tf.read();
          if (!t) return;
          if (why.value.trim().length < 3) { say("Give a reason of at least 3 characters."); return why.focus(); }
          await post(`${path}/decide`, { decision: "reduced", reason: why.value.trim(), terms: t }, "Reduced. The district has the new version.", "Couldn't record the decision. Check the fields.");
        }) }, el("h5", {}, "Reduce: the new terms"), ...tf.rows, field(`${q}-r-why`, "Why reduce it", why), el("button", { type: "submit" }, "Save decision"),
        el("button", { type: "button", class: "secondary", onclick: () => { slot.replaceChildren(...back); back[0]?.focus?.(); } }, "Cancel")));
      slot.querySelector("select, input, textarea")?.focus();
    };
    const hearingOn = el("input", { id: `${q}-hearing`, type: "date", required: true, value: a.hearingOn || "" });
    const act = (text, aria, onclick) => el("span", {}, el("button", { type: "button", class: "secondary", "aria-label": `${aria} ${name}`, onclick }, text));
    return el("li", { class: "block" }, el("h5", {}, `Appeal of version ${a.version}`),
      el("p", { class: "when" }, [APPEAL_STATUS[a.status] || a.status, `Filed ${when(a.filedAt)}`, a.hearingOn ? `Hearing ${day(a.hearingOn)}` : null,
        a.decision ? APPEAL_DECISIONS[a.decision] || a.decision : null, a.delivering ? null : "The district unlinked, so changes no longer reach it"].filter(Boolean).join(" · ")),
      el("p", {}, `Grounds: ${a.grounds}`),
      el("ul", { class: "list" }, (a.history || []).map(x => el("li", {}, `${APPEAL_CHANGES[x.change] || x.change}${x.decision ? `: ${APPEAL_DECISIONS[x.decision] || x.decision}` : ""}`
        + `${x.change === "hearing_set" && x.hearingOn ? ` for ${day(x.hearingOn)}` : ""}, ${when(x.at)}${x.note ? `: ${x.note}` : ""}`))),
      a.status === "open" ? el("form", { class: "row", onsubmit: submitting(async () => {
          if (!hearingOn.value) return hearingOn.focus();
          await post(`${path}/hearing`, { hearingOn: hearingOn.value }, `Hearing set for ${day(hearingOn.value)}. The district is told.`, "Couldn't set the hearing.");
        }) }, field(`${q}-hearing`, "Hearing date", hearingOn), el("button", { type: "submit" }, a.hearingOn ? "Move hearing" : "Set hearing")) : null,
      a.status === "open" && a.canDecide ? el("div", { class: "row" },
        act("Uphold", "Uphold", e => withReason(e.currentTarget.parentNode, "Why uphold it?", "Uphold", reason => decideBy("upheld", reason))),
        act("Reduce", "Reduce", e => reduceForm(e.currentTarget.closest("li"))),
        act("Overturn", "Overturn", e => withReason(e.currentTarget.parentNode, "Why overturn it? The sanction is rescinded", "Overturn", reason => decideBy("overturned", reason))))
        : a.status === "open" ? el("p", { class: "note" }, a.issuedByYou ? "You issued this version, so another admin decides its appeal." : "The association's admin group decides appeals.") : null);
  };
  const item = (s, n) => {
    const label = `${SANCTION_KINDS[s.sanctionKind] || s.sanctionKind}: ${sanctionTarget(s)}`, path = `/sanctions/${enc(s.id)}`;
    const act = (text, aria, onclick) => el("button", { type: "button", class: "secondary", "aria-label": `${aria} ${label}`, onclick }, text);
    return el("li", { class: "block" }, el("h4", {}, label),
      el("p", { class: "when" }, [SANCTION_STATUS[s.status] || s.status, SANCTION_REASONS[s.reasonCode] || s.reasonCode, `Version ${s.version}`, `Appeal by ${day(s.appealBy)}`,
        s.delivering ? null : "The district unlinked, so changes no longer reach it"].filter(Boolean).join(" · ")),
      el("p", {}, s.summary), sanctionTerms(s) ? el("p", { class: "note" }, sanctionTerms(s)) : null,
      el("ul", { class: "list" }, (s.history || []).map(x => el("li", {}, `${SANCTION_CHANGES[x.change] || x.change}, version ${x.version}, ${when(x.at)}${x.note ? `: ${x.note}` : ""}`))),
      s.status === "in_force" ? el("div", { class: "row" },
        el("span", {}, act("Amend", "Amend", e => amendForm(e.currentTarget.closest("li"), s, n))),
        el("span", {}, act("Rescind", "Rescind", e => withReason(e.currentTarget.parentNode, "Why rescind it?", "Rescind",
          reason => post(`${path}/rescind`, { reason }, "Rescinded. The district is told.", "Couldn't rescind it.")))),
        el("span", {}, act("Close", "Close", e => withReason(e.currentTarget.parentNode, "Why close it? For example, served", "Close",
          reason => post(`${path}/close`, { reason }, "Closed. The district is told.", "Couldn't close it.")))),
        s.sanctionKind === "fine" && s.fineStatus === "unpaid" ? [
          el("span", {}, act("Mark paid", "Mark paid:", e => withReason(e.currentTarget.parentNode, "How was it paid? For example, check number", "Mark paid",
            reason => post(`${path}/fine`, { mark: "paid", reason }, "Marked paid. The district is told.", "Couldn't mark it.")))),
          el("span", {}, act("Waive", "Waive", e => withReason(e.currentTarget.parentNode, "Why waive it?", "Waive",
            reason => post(`${path}/fine`, { mark: "waived", reason }, "Waived. The district is told.", "Couldn't waive it."))))] : null) : null,
      (s.appeals || []).length ? el("ul", { class: "list", "aria-label": `Appeals: ${label}` }, s.appeals.map((a, k) => appealItem(s, label, a, `${p}-ap${n}-${k}`))) : null);
  };

  box.replaceChildren(el("h3", {}, "Sanctions"),
    el("p", { class: "note" }, "Sanctions against member schools, their teams and adult coaches, from the member lists linked districts sent (names only). Each change is signed and sent to that district at once. EduOS records them only: nothing changes eligibility or entries."),
    el("p", { class: "note" }, "A district may appeal each version by its appeal date. Set the hearing date here; only the admin group decides, and never the person who issued that version. Amending a sanction closes its open appeal."),
    d.sanctions.length ? el("ul", { class: "list" }, d.sanctions.map(item)) : el("p", { class: "note" }, "No sanctions recorded."),
    issueForm);
}

async function myContact(box, m, p) {
  const c = (await getData(`/api/viewer/associations/${enc(m.associationId)}/my-contact`)) || {};
  const check = (id, label, on) => { const i = el("input", { id, type: "checkbox", checked: on }); return [i, el("div", { class: "check" }, i, el("label", { for: id }, label))]; };
  const [showName, nameRow] = check(`${p}-c-name`, "Show my name", c.showName), [showEmail, emailRow] = check(`${p}-c-email`, "Show my work email", c.showEmail),
    [showPhone, phoneRow] = check(`${p}-c-phone`, "Show my work phone", c.showPhone);
  const workEmail = el("input", { id: `${p}-c-we`, type: "email", maxlength: 320, autocomplete: "email", value: c.workEmail || "" });
  const workPhone = el("input", { id: `${p}-c-wp`, type: "tel", maxlength: 30, autocomplete: "tel", value: c.workPhone || "" });
  box.replaceChildren(el("form", { class: "stack", onsubmit: submitting(async () => {
      if (showEmail.checked && !workEmail.value.trim()) { say("Type a work email to show it."); return workEmail.focus(); }
      if (showPhone.checked && !workPhone.value.trim()) { say("Type a work phone to show it."); return workPhone.focus(); }
      try {
        const res = await send(`/api/viewer/associations/${enc(m.associationId)}/my-contact`, { showName: showName.checked, showEmail: showEmail.checked, showPhone: showPhone.checked,
          workEmail: workEmail.value.trim().toLowerCase() || null, workPhone: workPhone.value.trim() || null }, await csrf());
        say(res.status === 200 ? "Saved. The public page shows only what you turned on." : refused(res, "Couldn't save your contact. Check the fields."));
      } catch { say("You're offline. Try again when you're connected."); }
    }) },
    el("h3", {}, "My contact on the public page"),
    el("p", { class: "note" }, `The page always shows your title, ${m.title}. Your name, work email and work phone show only if you turn them on. Only you can change this.`),
    nameRow, field(`${p}-c-we`, "Work email", workEmail), emailRow, field(`${p}-c-wp`, "Work phone", workPhone), phoneRow,
    el("button", { type: "submit" }, "Save my contact")));
}

async function load() {
  try {
    await route();
    const r = await get("/api/viewer/me");
    if (r.status === 200) {
      const { data } = await r.json();
      $("name").textContent = data.displayName; $("email").textContent = data.email;
      $("signin").hidden = true; $("account").hidden = false;
      await showStaff();
      return;
    }
    await showSignIn(r.status === 403);
  } catch { say("You're offline. EduOS needs a connection to show this page."); }
}

$("signout").addEventListener("click", async () => {
  const button = $("signout"); button.disabled = true;
  try {
    const token = await csrf();
    const r = await fetch("/auth/logout", { method: "POST", credentials: "same-origin", headers: { "X-CSRF-Token": token || "" } });
    if (r.status !== 204 && r.status !== 401) { say("Couldn't sign out. Try again."); return; }
    await showSignIn(false);
    say("Signed out.");
    $("signin").focus();
  } catch { say("You're offline. Try again when you're connected."); }
  finally { button.disabled = false; }
});

$("passkeySignIn").addEventListener("click", async () => {
  const button = $("passkeySignIn"); button.disabled = true;
  try {
    const opts = await send("/auth/viewer/passkey/options", {});
    if (opts.status !== 200) { say("Couldn't start passkey sign-in. Try again."); return; }
    const o = opts.body.data;
    const cred = await navigator.credentials.get({ publicKey: { challenge: bytes(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: o.userVerification } });
    const r = cred.response;
    const res = await send("/auth/viewer/passkey", { credential: { id: cred.id, rawId: b64(cred.rawId), type: cred.type, response: {
      clientDataJSON: b64(r.clientDataJSON), authenticatorData: b64(r.authenticatorData), signature: b64(r.signature), ...(r.userHandle ? { userHandle: b64(r.userHandle) } : {}) } } });
    if (res.status !== 200) { say("That passkey didn't sign you in. Try another way."); return; }
    await load(); say("Signed in."); $("account").focus();
  } catch (e) { say(e?.name === "NotAllowedError" ? "Passkey sign-in was cancelled." : "Couldn't sign in with a passkey. Try another way."); }
  finally { button.disabled = false; }
});

load();
