// WATCH-01 slice 1: the viewer's page. Sign in with Google, Apple or Microsoft
// (src/viewer-auth.js), see who you're signed in as, and sign out. Slice 1b:
// passkeys (add, remove, sign in with one). State stays in memory.
const $ = id => document.getElementById(id);
const hasPasskeys = typeof window.PublicKeyCredential === "function" && !!navigator.credentials;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), c => c.charCodeAt(0));
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const csrf = async () => { const t = await get("/api/csrf"); return t.ok ? (await t.json()).csrfToken : ""; };
const send = async (path, body, token) => {
  const r = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", ...(token ? { "X-CSRF-Token": token } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const say = text => { $("status").textContent = text; };
const get = path => fetch(path, { credentials: "same-origin", headers: { accept: "application/json" } });

async function showSignIn(schoolAccount) {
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
  $("account").hidden = true; $("events").hidden = true; $("passkeys").hidden = true; $("signin").hidden = false;
}

const money = (cents, currency) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);
async function showEvents() {
  const r = await get("/api/viewer/events");
  const list = r.ok ? (await r.json()).data : [];
  $("eventList").replaceChildren(...list.map(e => {
    const li = document.createElement("li");
    const title = document.createElement("strong"); title.textContent = e.title;
    const when = document.createElement("span"); when.className = "when";
    const price = e.passes.length ? `Pass from ${money(Math.min(...e.passes.map(p => p.priceCents)), e.passes[0].currency)}` : e.access === "free" ? "Free" : "Passes not on sale yet";
    when.textContent = `${e.school} · ${new Date(e.startsAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · ${price}`;
    li.append(title, when);
    if (e.live) { const live = document.createElement("span"); live.className = "live"; live.textContent = "Live now"; li.append(live); }
    return li;
  }));
  $("noEvents").hidden = list.length > 0;
  $("events").hidden = false;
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
      await Promise.all([showEvents(), showPasskeys()]);
      return;
    }
    await showSignIn(r.status === 403);
  } catch { say("You're offline. EduOS needs a connection to sign you in."); }
}

$("signout").addEventListener("click", async () => {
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
