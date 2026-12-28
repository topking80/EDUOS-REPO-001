import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkPrivateStaging } from "../scripts/private-staging-preflight.js";

function fixture() {
  return {
    name: "eduos-private-staging",
    networks: { backend: { internal: true } },
    volumes: Object.fromEntries(["eduos-db", "eduos-caddy-data", "eduos-caddy-config"]
      .map(n => [n, { name: "eduos-private-staging_" + n }])),
    services: {
      db: { networks: { backend: {} }, volumes: [
        { type: "volume", source: "eduos-db", target: "/var/lib/postgresql/data" }
      ] },
      migrate: { image: "eduos-app:private-staging", environment: { DATABASE_URL: "postgres://eduos_owner:fixture@db:5432/eduos" } },
      app: { image: "eduos-app:private-staging", environment: {
        DATABASE_URL: "postgres://eduos_app:fixture@db:5432/eduos",
        NODE_ENV: "production", PUBLIC_ORIGIN: "https://localhost:8443",
        OIDC_REDIRECT_URI: "https://localhost:8443/auth/callback", EDUOS_DEMO_MODE: "false",
        NOTIFY_EMAIL_ADAPTER: "off", NOTIFY_SMS_ADAPTER: "off", NOTIFY_PUSH_ADAPTER: "off",
        WEBHOOK_DISPATCH_INTERVAL_SECONDS: "0", COMMERCE_LIVE_PAYMENTS_ENABLED: "false",
        COMMERCE_RECONCILE_INTERVAL_SECONDS: "0", SIS_SYNC_DISPATCH_ENABLED: "false",
        WEATHER_ALERTS_INTERVAL_SECONDS: "0", OFFENDER_LIST_CHECK_SECONDS: "0", AI_ALLOW_EXTERNAL_PROVIDER: "false",
        CHRISTIE_ALLOW_EXTERNAL_PROVIDER: "false"
      } },
      edge: { environment: { EDUOS_SITE_ADDRESS: "localhost", EDUOS_UPSTREAM: "app:8080" },
        ports: [{ host_ip: "127.0.0.1", published: "8443", target: 443, protocol: "tcp", mode: "ingress" }] }
    }
  };
}

test("isolated effective staging configuration passes", () => assert.deepEqual(checkPrivateStaging(fixture()), []));
for (const [name, mutate, expected] of [
  ["public edge", m => m.services.edge.ports[0].host_ip = "0.0.0.0", /Edge must publish/],
  ["implicit all-interface port", m => delete m.services.edge.ports[0].host_ip, /Edge must publish/],
  ["appended base port", m => m.services.edge.ports.push({ published: "80", target: 80 }), /Edge must publish/],
  ["database port", m => m.services.db.ports = [{ published: "5432", target: 5432 }], /Non-edge published/],
  ["wrong project", m => m.name = "eduos", /Wrong staging project/],
  ["external volume", m => m.volumes["eduos-db"].external = true, /volumes must be isolated/],
  ["wrong data mount", m => m.services.db.volumes[0].source = "production-db", /Database must use/],
  ["shared image", m => m.services.app.image = "eduos-app:local", /own app image tag/],
  ["host networking", m => m.services.app.network_mode = "host", /Unsafe service isolation/],
  ["database exposure", m => m.services.db.networks.edge_net = {}, /internal backend/],
  ["dev IdP", m => m.services.devidp = {}, /Unexpected service/],
  ["active job without profile", m => m.services.webhooks = {}, /Operator jobs must be opt-in/],
  ["arrival alerts without profile", m => m.services["arrival-alerts"] = {}, /Operator jobs must be opt-in/],
  ["live email", m => m.services.app.environment.NOTIFY_EMAIL_ADAPTER = "smtp", /NOTIFY_EMAIL_ADAPTER/],
  ["live payments", m => m.services.app.environment.COMMERCE_LIVE_PAYMENTS_ENABLED = "true", /COMMERCE_LIVE_PAYMENTS_ENABLED/],
  ["webhook dispatch", m => m.services.app.environment.WEBHOOK_DISPATCH_INTERVAL_SECONDS = "60", /WEBHOOK_DISPATCH_INTERVAL_SECONDS/],
  ["SIS sync", m => delete m.services.app.environment.SIS_SYNC_DISPATCH_ENABLED, /SIS_SYNC_DISPATCH_ENABLED/],
  ["state offender list fetch", m => delete m.services.app.environment.OFFENDER_LIST_CHECK_SECONDS, /OFFENDER_LIST_CHECK_SECONDS/],
  ["weather fetch", m => delete m.services.app.environment.WEATHER_ALERTS_INTERVAL_SECONDS, /WEATHER_ALERTS_INTERVAL_SECONDS/],
  ["external AI", m => m.services.app.environment.AI_ALLOW_EXTERNAL_PROVIDER = "true", /AI_ALLOW_EXTERNAL_PROVIDER/],
  ["external Christie", m => m.services.app.environment.CHRISTIE_ALLOW_EXTERNAL_PROVIDER = "true", /CHRISTIE_ALLOW/],
  ["foreign database", m => m.services.app.environment.DATABASE_URL = "postgres://eduos_app:SECRET-FIXTURE@production:5432/eduos", /Database target/],
  ["owner runtime", m => m.services.app.environment.DATABASE_URL = "postgres://eduos_owner:fixture@db:5432/eduos", /Database target/],
  ["foreign upstream", m => m.services.edge.environment.EDUOS_UPSTREAM = "production:8080", /Edge must route/],
  ["foreign redirect", m => m.services.app.environment.OIDC_REDIRECT_URI = "https://prod.example/auth/callback", /OIDC_REDIRECT_URI/]
]) {
  test("rejects " + name, () => {
    const m = fixture();
    mutate(m);
    assert.match(checkPrivateStaging(m).join("\n"), expected);
  });
}
function idpFixture() {
  const m = fixture();
  const issuer = "https://idp.localhost:8443/realms/eduos-rehearsal";
  m.networks.idp_net = { internal: true };
  m.services.idp = { image: "keycloak/keycloak:26.8.4@sha256:" + "a".repeat(64), networks: { idp_net: null } };
  m.services.app.environment.OIDC_ISSUER = issuer;
  m.services.migrate.environment.OIDC_ISSUER = issuer;
  return m;
}
test("the bundled test sign-in provider passes", () => assert.deepEqual(checkPrivateStaging(idpFixture()), []));
for (const [name, mutate, expected] of [
  ["unpinned provider image", m => m.services.idp.image = "keycloak/keycloak:latest", /pinned Keycloak image/],
  ["the dev provider under the provider's name", m => m.services.idp.image = "eduos-devtools:local", /pinned Keycloak image/],
  ["provider near the database", m => m.services.idp.networks.backend = null, /own internal network/],
  ["provider with a way out", m => m.networks.idp_net.internal = false, /own internal network/],
  ["published provider port", m => m.services.idp.ports = [{ published: "8080", target: 8080 }], /Non-edge published/],
  ["app trusting another provider", m => m.services.app.environment.OIDC_ISSUER = "https://idp.example", /test sign-in provider/],
  ["bootstrap on another provider", m => delete m.services.migrate.environment.OIDC_ISSUER, /test sign-in provider/]
]) {
  test("rejects " + name, () => {
    const m = idpFixture();
    mutate(m);
    assert.match(checkPrivateStaging(m).join("\n"), expected);
  });
}
test("the rehearsal realm commits no secret and matches the staging address", async () => {
  const { readFileSync } = await import("node:fs");
  const realm = JSON.parse(readFileSync(new URL("../deploy/staging-idp/realm.json", import.meta.url)));
  const [client] = realm.clients;
  assert.equal(client.secret, "${OIDC_CLIENT_SECRET}");
  assert.deepEqual(client.redirectUris, ["https://localhost:8443/auth/callback"]);
  assert.equal(client.directAccessGrantsEnabled, false);
  assert.equal(realm.registrationAllowed, false);
  for (const user of realm.users) {
    assert.match(user.email, /@example\.test$/);
    assert.deepEqual(user.credentials.map(c => c.value), ["${EDUOS_REHEARSAL_PASSWORD}"]);
  }
});

test("CLI fails closed without printing rejected input or secrets", () => {
  const script = fileURLToPath(new URL("../scripts/private-staging-preflight.js", import.meta.url));
  for (const input of ["not-json SECRET-FIXTURE", JSON.stringify({ ...fixture(), name: "SECRET-FIXTURE" })]) {
    const result = spawnSync(process.execPath, [script], { input, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /HOLD/);
    assert.doesNotMatch(result.stdout + result.stderr, /SECRET-FIXTURE/);
  }
});

test("actual Compose merge removes public bindings and retains separate storage", async t => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const binary = process.env.EDUOS_TEST_COMPOSE_BIN || "docker";
  const prefix = process.env.EDUOS_TEST_COMPOSE_BIN ? [] : ["compose"];
  const version = spawnSync(binary, [...prefix, "version"], { encoding: "utf8" });
  if (version.status !== 0 && !process.env.CI && !process.env.EDUOS_TEST_COMPOSE_BIN) {
    t.skip("Docker Compose unavailable"); return;
  }
  assert.equal(version.status, 0, "Compose is required for the rendered configuration check");
  const dir = mkdtempSync(join(tmpdir(), "eduos-compose-fixture-"));
  try {
    const envFile = join(dir, "fixture.env");
    writeFileSync(envFile, "POSTGRES_PASSWORD=fixture-admin\nEDUOS_OWNER_PASSWORD=fixture-owner\nEDUOS_APP_PASSWORD=fixture-app\nSIS_SYNC_DISPATCH_ENABLED=true\nAI_ALLOW_EXTERNAL_PROVIDER=true\nOIDC_CLIENT_SECRET=fixture-client\nEDUOS_REHEARSAL_PASSWORD=fixture-person\n", { mode: 0o600 });
    const cwd = fileURLToPath(new URL("../", import.meta.url));
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, EDUOS_ENV_FILE: envFile };
    const result = spawnSync(binary, [...prefix, "--env-file", envFile, "-p", "eduos-private-staging",
      "-f", "docker-compose.yml", "-f", "docker-compose.staging.yml", "--profile", "edge", "config", "--format", "json"],
      { cwd, env, encoding: "utf8" });
    assert.equal(result.status, 0, "Compose rendering failed");
    assert.deepEqual(checkPrivateStaging(JSON.parse(result.stdout)), []);
    const withIdp = spawnSync(binary, [...prefix, "--env-file", envFile, "-p", "eduos-private-staging",
      "-f", "docker-compose.yml", "-f", "docker-compose.staging.yml", "-f", "docker-compose.staging-idp.yml", "--profile", "edge", "config", "--format", "json"],
      { cwd, env, encoding: "utf8" });
    assert.equal(withIdp.status, 0, "Compose rendering with the test sign-in provider failed");
    const rendered = JSON.parse(withIdp.stdout);
    assert.deepEqual(checkPrivateStaging(rendered), []);
    assert.ok(rendered.services.idp, "the overlay adds the provider");
    assert.deepEqual(rendered.services.edge.networks.edge_net.aliases, ["idp.localhost"]);
    const unsafe = spawnSync(binary, [...prefix, "--env-file", envFile, "-p", "eduos-private-staging",
      "-f", "docker-compose.yml", "--profile", "edge", "config", "--format", "json"],
      { cwd, env, encoding: "utf8" });
    assert.equal(unsafe.status, 0);
    assert.match(checkPrivateStaging(JSON.parse(unsafe.stdout)).join("\n"), /Edge must publish/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
