// FED-03: start Master Control (`npm run mc:start`). Separate process, port,
// database login and OIDC client from EduOS.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { createDb, assertSeparated } from "./db.js";
import { providerRegistry, ensurePrimaryProvider } from "./identity.js";
import { createApp } from "./app.js";

export async function start(cfg = loadConfig()) {
  const db = createDb(cfg);
  await assertSeparated(db);
  await ensurePrimaryProvider(db, cfg);
  const app = createApp({ cfg, db, providers: providerRegistry(cfg) });
  const server = await new Promise((resolve, reject) => { const s = app.listen(cfg.port, error => error ? reject(error) : resolve(s)); });
  console.log(`master control listening on ${server.address().port}`);
  const stop = async () => { server.close(); await db.end(); };
  process.once("SIGTERM", () => stop().then(() => process.exit(0)));
  return { server, db, stop };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  start().catch(e => { console.error(e.message); process.exit(1); });
}
