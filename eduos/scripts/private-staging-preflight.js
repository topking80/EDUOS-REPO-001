// INF-03: validate the effective Compose model, not the overlay text.
// stdin may contain secrets. Never echo the input, values, or parser errors.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The optional test sign-in provider (docker-compose.staging-idp.yml): these two must match it.
const IDP_ISSUER = "https://idp.localhost:8443/realms/eduos-rehearsal";
const IDP_IMAGE = /^keycloak\/keycloak:[\d.]+@sha256:[0-9a-f]{64}$/;

export function checkPrivateStaging(model) {
  const errors = [];
  const fail = message => errors.push(message);
  const s = model?.services;
  if (!s || typeof s !== "object" || Array.isArray(s)) return ["Missing Compose services"];
  if (model.name !== "eduos-private-staging") fail("Wrong staging project");
  for (const name of ["db", "migrate", "app", "edge"]) {
    if (!s[name]) fail("Missing required service: " + name);
  }
  for (const [name, service] of Object.entries(s)) {
    if (!service || typeof service !== "object") { fail("Invalid service"); continue; }
    const allowed = ["db", "migrate", "app", "edge", "retention", "notify", "webhooks", "arrival-alerts", "idp"];
    if (!allowed.includes(name)) fail("Unexpected service");
    if (["retention", "notify", "webhooks", "arrival-alerts"].includes(name) &&
        (service.profiles?.length !== 1 || service.profiles[0] !== "ops")) fail("Operator jobs must be opt-in");
    if (service.network_mode || service.privileged || service.container_name) fail("Unsafe service isolation");
    if (name !== "edge" && (service.ports?.length || service.ports && !Array.isArray(service.ports))) fail("Non-edge published port");
  }
  if (s.idp) {
    if (!IDP_IMAGE.test(s.idp.image)) fail("Test sign-in provider must be the pinned Keycloak image");
    if (Object.keys(s.idp.networks || {}).join(",") !== "idp_net" || model.networks?.idp_net?.internal !== true)
      fail("Test sign-in provider must stay on its own internal network");
    for (const name of ["app", "migrate"]) {
      if (s[name]?.environment?.OIDC_ISSUER !== IDP_ISSUER) fail("App and bootstrap must use the test sign-in provider");
    }
  }
  const ports = s.edge?.ports;
  const p = Array.isArray(ports) && ports[0];
  if (!p || ports.length !== 1 || p.host_ip !== "127.0.0.1" ||
      String(p.published) !== "8443" || Number(p.target) !== 443 ||
      p.protocol !== "tcp" || (p.mode && p.mode !== "ingress")) fail("Edge must publish only loopback TCP 8443 to 443");
  if (model.networks?.backend?.internal !== true ||
      Object.keys(s.db?.networks || {}).join(",") !== "backend") fail("Database must remain on the internal backend network");
  for (const name of ["eduos-db", "eduos-caddy-data", "eduos-caddy-config"]) {
    const volume = model.volumes?.[name];
    if (!volume || volume.external || volume.name !== "eduos-private-staging_" + name || volume.driver_opts)
      fail("Staging volumes must be isolated and project-owned");
  }
  const dbMounts = s.db?.volumes;
  if (!Array.isArray(dbMounts) || dbMounts.filter(v => v.target === "/var/lib/postgresql/data").length !== 1 ||
      !dbMounts.some(v => v.type === "volume" && v.source === "eduos-db" && v.target === "/var/lib/postgresql/data"))
    fail("Database must use the staging data volume");
  if (s.app?.image !== "eduos-app:private-staging" || s.migrate?.image !== "eduos-app:private-staging")
    fail("Staging must use its own app image tag");
  if (s.edge?.environment?.EDUOS_SITE_ADDRESS !== "localhost" ||
      s.edge?.environment?.EDUOS_UPSTREAM !== "app:8080") fail("Edge must route localhost to staging app");
  for (const [name, role] of [["app", "eduos_app"], ["migrate", "eduos_owner"]]) {
    try {
      const url = new URL(s[name]?.environment?.DATABASE_URL);
      if (url.protocol !== "postgres:" || url.hostname !== "db" || url.port !== "5432" ||
          url.pathname !== "/eduos" || url.username !== role || url.search || url.hash)
        fail("Database target or role does not match staging");
    } catch {
      fail("Database target or role does not match staging");
    }
  }
  const required = {
    NODE_ENV: "production", PUBLIC_ORIGIN: "https://localhost:8443",
    OIDC_REDIRECT_URI: "https://localhost:8443/auth/callback", EDUOS_DEMO_MODE: "false",
    NOTIFY_EMAIL_ADAPTER: "off", NOTIFY_SMS_ADAPTER: "off", NOTIFY_PUSH_ADAPTER: "off",
    WEBHOOK_DISPATCH_INTERVAL_SECONDS: "0", COMMERCE_LIVE_PAYMENTS_ENABLED: "false",
    COMMERCE_RECONCILE_INTERVAL_SECONDS: "0",
    SIS_SYNC_DISPATCH_ENABLED: "false", WEATHER_ALERTS_INTERVAL_SECONDS: "0", OFFENDER_LIST_CHECK_SECONDS: "0",
    AI_ALLOW_EXTERNAL_PROVIDER: "false", CHRISTIE_ALLOW_EXTERNAL_PROVIDER: "false"
  };
  for (const [key, value] of Object.entries(required)) {
    if (s.app?.environment?.[key] !== value) fail("Unsafe or missing staging setting: " + key);
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let errors;
  try {
    errors = checkPrivateStaging(JSON.parse(readFileSync(0, "utf8")));
  } catch {
    errors = ["Invalid effective Compose JSON"];
  }
  if (errors.length) {
    for (const error of errors) console.error("HOLD: " + error);
    process.exitCode = 1;
  } else {
    console.log("PASS: private staging Compose configuration only; host and pilot acceptance remain unverified.");
  }
}
