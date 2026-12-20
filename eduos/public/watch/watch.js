// WATCH-01 slice 1: the viewer's page. Sign in with Google, Apple or Microsoft
// (src/viewer-auth.js), see who you're signed in as, and sign out. State stays in memory.
const $ = id => document.getElementById(id);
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
  $("account").hidden = true; $("signin").hidden = false;
}

async function load() {
  try {
    const r = await get("/api/viewer/me");
    if (r.status === 200) {
      const { data } = await r.json();
      $("name").textContent = data.displayName; $("email").textContent = data.email; $("via").textContent = data.signedInWith || "";
      $("signin").hidden = true; $("account").hidden = false;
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

load();
