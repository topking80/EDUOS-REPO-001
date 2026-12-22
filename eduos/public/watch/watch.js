// WATCH-01 slice 1: the viewer's page. Sign in with Google, Apple or Microsoft
// (src/viewer-auth.js), see who you're signed in as, and sign out. Slice 1b:
// passkeys (add, remove, sign in with one). Slice 5: buy a pass, see your
// passes and open a stream (src/viewer-passes.js, src/viewer-watch.js). Slice 6: play the
// streaming service's signed address in the browser's own video player, renewed while watching.
// State stays in memory.
const $ = id => document.getElementById(id);
const hasPasskeys = typeof window.PublicKeyCredential === "function" && !!navigator.credentials;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), c => c.charCodeAt(0));
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const csrf = async signal => { const t = await get("/api/csrf", { signal }); return t.ok ? (await t.json()).csrfToken : ""; };
const send = async (path, body, token, signal, method = "POST") => {
  const r = await fetch(path, { signal, method, credentials: "same-origin", headers: { "content-type": "application/json", ...(token ? { "X-CSRF-Token": token } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const say = text => { $("status").textContent = text; };
// A message stays until the next press, so it never covers the page for long.
document.addEventListener("click", e => { if (e.target.closest("button")) say(""); }, true);
const get = (path, opts) => fetch(path, { ...opts, credentials: "same-origin", headers: { accept: "application/json" } });

async function showSignIn(schoolAccount) {
  stopPlayer();
  $("school").hidden = !schoolAccount;
  const r = await get("/api/viewer/providers");
  const list = r.ok ? (await r.json()).data : [];
  const links = list.map(p => {
    const a = document.createElement("a");
    a.className = "button"; a.href = `/auth/viewer/${encodeURIComponent(p.id)}/login`; a.textContent = `Continue with ${p.label}`;
    return a;
  });
  $("providers").replaceChildren(...(links.length ? links : [Object.assign(document.createElement("p"), { textContent: "Sign-in isn't turned on yet. Check back soon." })]));
  $("passkeySignIn").hidden = !hasPasskeys;
  for (const id of ["account", "events", "recordings", "popular", "newShows", "mypasses", "checkout", "player", "passkeys"]) $(id).hidden = true;
  $("signin").hidden = false;
}

const money = (cents, currency) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);
const PASS_NAMES = { stream_pass: "Event pass", season_stream_pass: "Season pass" };
const STATUS = { paid: "Paid", payment_pending: "Waiting for payment", refunded: "Refunded", refund_pending: "Refund in progress", cancelled: "Not paid" };
const REFUSED = {
  stream_pass_required: "You need a pass to watch this event.",
  stream_live_kill_switch_off: "The school hasn't started this stream yet. Try again closer to the start.",
  media_consent_masking_required: "The school is still getting this stream ready. Try again soon.",
  stream_not_found: "This stream isn't open to viewers right now.",
  recording_not_found: "The school has taken this recording down.",
  invalid_rating: "Pick from 1 to 5 stars.",
  pass_not_available: "That pass isn't on sale right now.",
  ticket_capacity_exceeded: "That pass is sold out.",
  paid_ticketing_not_configured: "This school isn't selling passes online yet.",
  price_below_fees: "This school isn't selling passes online yet."
};
const refused = (body, fallback) => REFUSED[body?.error] || fallback;
const button = (text, label, onClick, cls) => {
  const b = document.createElement("button"); b.type = "button"; b.textContent = text; if (cls) b.className = cls;
  b.setAttribute("aria-label", label); b.addEventListener("click", () => onClick(b)); return b;
};
let pending = null;

/** Opens the checkout or player card inside the event whose button was pressed. */
const openUnder = (card, b) => { b.closest("li").append(card); card.hidden = false; card.focus(); };
/** Closes that card and puts focus back on its event (the first button, Watch). */
const closeCard = card => { card.hidden = true; card.closest("li").querySelector("button").focus(); };

const day = d => new Date(d).toLocaleDateString(undefined, { dateStyle: "medium" });

const stars = r => r?.count ? ` · ★ ${r.average.toFixed(1)} (${r.count} ${r.count === 1 ? "rating" : "ratings"})` : "";

/** One show: its title, when, price and stars (db/365), Watch and its passes. */
function row(e) {
  const recorded = e.recorded;
  {
    const li = document.createElement("li"); li.dataset.event = e.eventId;
    const title = document.createElement("strong"); title.textContent = e.title;
    const when = document.createElement("span"); when.className = "when";
    const price = e.passes.length ? `Pass from ${money(Math.min(...e.passes.map(p => p.priceCents)), e.passes[0].currency)}` : e.access === "free" ? "Free" : "Passes not on sale yet";
    when.textContent = recorded
      ? `${e.school} · Recorded ${day(e.startsAt)}${e.availableUntil ? ` · Watch until ${day(e.availableUntil)}` : ""} · ${price}`
      : `${e.school} · ${new Date(e.startsAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · ${price}`;
    when.textContent += stars(e.rating);
    li.append(title, when);
    if (e.live) { const live = document.createElement("span"); live.className = "live"; live.textContent = "Live now"; li.append(live); }
    const actions = document.createElement("div"); actions.className = "actions";
    actions.append(button("Watch", `Watch ${recorded ? "the recording of " : ""}${e.title}`, b => watch(e, b)));
    for (const p of e.passes) {
      const name = PASS_NAMES[p.kind] || "Pass", cost = money(p.priceCents, p.currency);
      const text = `Buy ${name.toLowerCase()}, ${cost}`;
      actions.append(button(text, `${text}, for ${e.title}`, b => buy(e, p, b), "secondary"));
    }
    li.append(actions);
    return li;
  }
}

/** Upcoming events, or with recorded true the recorded shows (WATCH-01 db/361). */
async function showEvents(recorded = false) {
  const r = await get(recorded ? "/api/viewer/recordings" : "/api/viewer/events");
  const list = r.ok ? (await r.json()).data.map(e => ({ ...e, recorded })) : [];
  // The two cards may sit inside an old list item: keep them in the page.
  $("events").after($("checkout"), $("player"));
  $(recorded ? "recordingList" : "eventList").replaceChildren(...list.map(row));
  $(recorded ? "noRecordings" : "noEvents").hidden = list.length > 0;
  $(recorded ? "recordings" : "events").hidden = false;
}

/** The Popular and New lists (db/365); a list with nothing in it stays hidden. */
async function showShows() {
  const r = await get("/api/viewer/shows");
  const d = r.ok ? (await r.json()).data : { popular: [], new: [] };
  for (const [id, items] of [["popular", d.popular], ["newShows", d.new]]) {
    $(`${id}List`).replaceChildren(...items.map(row));
    $(id).hidden = items.length === 0;
  }
}

/** A Rate list on each show the viewer holds a paid pass for; only pass holders can rate (db/365). */
async function offerRatings(passes) {
  const held = new Set(passes.filter(p => p.status === "paid").map(p => p.eventId));
  for (const li of document.querySelectorAll(".events li[data-event]")) {
    if (!held.has(li.dataset.event) || li.querySelector("select.rate")) continue;
    const title = li.querySelector("strong").textContent;
    const pick = document.createElement("select"); pick.className = "rate"; pick.setAttribute("aria-label", `Your stars for ${title}`);
    pick.append(new Option("Rate this show", ""), ...[5, 4, 3, 2, 1].map(n => new Option(`${"★".repeat(n)} ${n} of 5`, String(n))));
    pick.addEventListener("change", async () => {
      if (!pick.value) return;
      try {
        const res = await send(`/api/viewer/events/${encodeURIComponent(li.dataset.event)}/rating`, { stars: Number(pick.value) }, await csrf(), undefined, "PUT");
        say(res.status === 200 ? `Thanks. You gave ${title} ${pick.value} of 5 stars.` : refused(res.body, "Couldn't save your rating. Try again."));
      } catch { say("You're offline. Try again when you're connected."); }
    });
    li.querySelector(".actions").append(pick);
  }
}

async function showPasses() {
  const r = await get("/api/viewer/passes");
  const list = r.ok ? (await r.json()).data : [];
  $("passList").replaceChildren(...list.map(p => {
    const li = document.createElement("li");
    const title = document.createElement("strong"); title.textContent = p.title;
    const when = document.createElement("span"); when.className = "when";
    when.textContent = `${PASS_NAMES[p.passKind] || "Pass"} · ${p.school} · ${money(p.totalCents, p.currency)} · ${STATUS[p.status] || p.status}`;
    li.append(title, when);
    return li;
  }));
  $("noPasses").hidden = list.length > 0;
  $("mypasses").hidden = false;
  return list;
}

async function buy(e, p, b) {
  b.disabled = true;
  try {
    // A new key per press; a retry of the same press would reuse it, but nothing here retries.
    const res = await send("/api/viewer/passes", { ticketTypeId: p.ticketTypeId, idempotencyKey: `watch-${crypto.randomUUID()}` }, await csrf());
    if (res.status !== 201) { say(refused(res.body, "Couldn't start buying the pass. Try again.")); return; }
    const pay = res.body.data.payment;
    // A hosted payment page (PayPal, Square, Bitcoin) sends the viewer back here with ?commerce_return=.
    if (pay?.redirectUrl) { location.assign(pay.redirectUrl); return; }
    if (!pay?.sandbox) { say("Couldn't open the payment page. Try again."); return; }
    pending = { orderId: res.body.data.order.id, title: e.title };
    $("checkoutWhat").textContent = `${PASS_NAMES[p.kind] || "Pass"} for ${e.title}: ${money(p.priceCents, p.currency)}.`;
    openUnder($("checkout"), b);
  } catch { say("You're offline. Try again when you're connected."); }
  finally { b.disabled = false; }
}

async function confirmPass(orderId, body) {
  const res = await send(`/api/viewer/passes/${encodeURIComponent(orderId)}/confirm`, body, await csrf());
  const status = res.body?.data?.status;
  if (status === "succeeded") return `Paid. Receipt ${res.body.data.receipt.number}.`;
  if (status === "pending") return "The payment is still going through. Check Your passes in a minute.";
  if (status === "declined") return "The payment didn't go through. Nothing was charged.";
  if (status === "expired") return res.body.data.reason || "The pass was held for a few minutes and has been released. Start again to buy.";
  return "Couldn't finish the payment. Try again.";
}

const NO_SERVICE = "Your pass works. The video plays here once the school connects its streaming service.";
// HLS plays natively in Safari, on iPhone and Android, and in newer Chrome; Firefox needs another browser.
const NO_HLS = "Your pass works, but this browser can't play the stream. Try Safari or Chrome, or the EduOS app.";
let streamGen = 0, streamAbort = null;
const selectionKey = e => e ? `${e.eventId}:${e.recorded ? "recording" : "live"}` : null;
let current = null, renew = null, lastRetry = 0;

/** Hides the video and stops it: a hidden video keeps playing its sound. */
function hideVideo() {
  const v = $("video"); v.pause(); v.removeAttribute("src"); v.load(); v.hidden = true;
}

function stopPlayer() {
  streamGen++;
  streamAbort?.abort();
  streamAbort = null;
  clearTimeout(renew); renew = null; current = null;
  hideVideo();
}

function showVideo(playback, keepPlaying) {
  const v = $("video");
  if (!playback?.hlsUrl) { hideVideo(); $("playerNote").textContent = NO_SERVICE; return; }
  if (!v.canPlayType("application/vnd.apple.mpegurl")) { hideVideo(); $("playerNote").textContent = NO_HLS; return; }
  $("playerNote").textContent = "";
  v.hidden = false;
  // A renewal leaves a playing video alone; the new address is used if it stops.
  if (!keepPlaying || v.error || !v.getAttribute("src")) v.src = playback.hlsUrl;
}

/** Asks the school's stream check again; a refusal (refund, stream off, closed to the public) stops the video. */
async function openStream(e, renewing) {
  if (!renewing) stopPlayer();
  streamAbort?.abort();
  const controller = streamAbort = new AbortController();
  const gen = streamGen, key = selectionKey(e);
  const isStale = () => gen !== streamGen || controller.signal.aborted || (renewing && selectionKey(current) !== key);
  let res;
  try {
    const token = await csrf(controller.signal);
    if (isStale()) return null;
    res = await send(`/api/viewer/events/${encodeURIComponent(e.eventId)}/${e.recorded ? "recording/" : ""}access`, {}, token, controller.signal);
    if (isStale()) return null;
  } catch (err) {
    if (err.name === "AbortError" || isStale()) return null;
    throw err;
  }
  if (res.status !== 200) {
    if (renewing) { stopPlayer(); $("playerNote").textContent = refused(res.body, "The stream has stopped."); }
    else say(refused(res.body, "Couldn't open the stream. Try again."));
    return null;
  }
  const d = res.body.data, until = new Date(d.expiresAt).toLocaleTimeString(undefined, { timeStyle: "short" });
  current = e;
  $("playerWhat").textContent = `${e.recorded ? "Recording of " : ""}${e.title}, ${e.school}. This view is good until ${until}; it renews while you watch.`;
  showVideo(d.playback, renewing);
  clearTimeout(renew);
  if (isStale()) return null;
  renew = setTimeout(() => {
    if (gen === streamGen && selectionKey(current) === key) openStream(e, true).catch(() => {});
  }, Math.max(30_000, Date.parse(d.expiresAt) - Date.now() - 60_000));
  return d;
}

async function watch(e, b) {
  b.disabled = true;
  try {
    if (!await openStream(e, false) || selectionKey(current) !== selectionKey(e)) return;
    openUnder($("player"), b);
  } catch { say("You're offline. Try again when you're connected."); }
  finally { b.disabled = false; }
}

$("video").addEventListener("error", () => {
  // An expired or refused address: ask once more, at most every 30 seconds.
  if (!current || Date.now() - lastRetry < 30_000) return;
  lastRetry = Date.now();
  openStream(current, true).catch(() => {});
});

$("payTest").addEventListener("click", async () => {
  if (!pending) return;
  const b = $("payTest"); b.disabled = true;
  try {
    say(await confirmPass(pending.orderId, { testOutcome: "sandbox_success" }));
    pending = null; closeCard($("checkout"));
    await offerRatings(await showPasses());
  } catch { say("You're offline. Try again when you're connected."); }
  finally { b.disabled = false; }
});
$("payCancel").addEventListener("click", () => { pending = null; closeCard($("checkout")); say("Not bought. The pass is released in a few minutes."); });
$("playerClose").addEventListener("click", () => { stopPlayer(); closeCard($("player")); });

/** Back from a hosted payment page: confirm that payment, then show the passes. */
async function finishReturn(passes) {
  const q = new URLSearchParams(location.search), paymentId = q.get("commerce_return");
  if (!paymentId) return;
  history.replaceState(null, "", location.pathname);
  const pass = passes.find(p => p.paymentId === paymentId);
  if (!pass || pass.status !== "payment_pending") return;
  if (q.get("commerce_cancel")) { say("Payment cancelled. Nothing was charged."); return; }
  say(await confirmPass(pass.orderId, {}));
  await offerRatings(await showPasses());
}

async function showPasskeys() {
  if (!hasPasskeys) return;
  const r = await get("/api/viewer/passkeys");
  const list = r.ok ? (await r.json()).data : [];
  $("passkeyList").replaceChildren(...list.map(p => {
    const li = document.createElement("li");
    const name = document.createElement("span"); name.textContent = p.name;
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "secondary"; remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove passkey ${p.name}`);
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      const res = await send(`/api/viewer/passkeys/${encodeURIComponent(p.id)}/remove`, {}, await csrf());
      say(res.status === 204 ? `Removed ${p.name}.` : "Couldn't remove the passkey. Try again.");
      await showPasskeys(); $("passkeys").focus();
    });
    li.append(name, remove);
    return li;
  }));
  $("passkeys").hidden = false;
}

async function load() {
  try {
    const r = await get("/api/viewer/me");
    if (r.status === 200) {
      const { data } = await r.json();
      $("name").textContent = data.displayName; $("email").textContent = data.email; $("via").textContent = data.signedInWith || "";
      $("signin").hidden = true; $("account").hidden = false;
      const [, passes] = await Promise.all([showEvents(), showPasses(), showPasskeys(), showEvents(true), showShows()]);
      await offerRatings(passes);
      await finishReturn(passes);
      return;
    }
    await showSignIn(r.status === 403);
  } catch { say("You're offline. EduOS needs a connection to sign you in."); }
}

$("signout").addEventListener("click", async () => {
  stopPlayer();
  const button = $("signout"); button.disabled = true;
  try {
    const t = await get("/api/csrf");
    const { csrfToken } = t.ok ? await t.json() : {};
    const r = await fetch("/auth/logout", { method: "POST", credentials: "same-origin", headers: { "X-CSRF-Token": csrfToken || "" } });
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

$("addPasskey").addEventListener("click", async () => {
  const name = $("passkeyName").value.trim();
  if (!name) { say("Give the passkey a name, like My phone."); $("passkeyName").focus(); return; }
  const button = $("addPasskey"); button.disabled = true;
  try {
    const token = await csrf();
    const opts = await send("/api/viewer/passkeys/options", {}, token);
    if (opts.status === 403 && opts.body.error === "recent_sign_in_required") { say("To add a passkey, sign out and sign in with Google, Apple or Microsoft first."); return; }
    if (opts.status !== 200) { say("Couldn't start adding a passkey. Try again."); return; }
    const o = opts.body.data;
    const cred = await navigator.credentials.create({ publicKey: { ...o, challenge: bytes(o.challenge), user: { ...o.user, id: bytes(o.user.id) } } });
    const res = await send("/api/viewer/passkeys", { name, credential: { id: cred.id, rawId: b64(cred.rawId), type: cred.type,
      response: { clientDataJSON: b64(cred.response.clientDataJSON), attestationObject: b64(cred.response.attestationObject) } } }, token);
    say(res.status === 201 ? `Added ${name}.` : res.body.error === "passkey_limit_reached" ? "You have 10 passkeys, the most allowed. Remove one first." : "Couldn't add the passkey. Try again.");
    await showPasskeys();
  } catch (e) { say(e?.name === "NotAllowedError" ? "Adding the passkey was cancelled." : "Couldn't add the passkey. Try again."); }
  finally { button.disabled = false; }
});

load();
