// ATH-14 (db/355): the platform operator activates a pending state association
// after checking out of band that the account belongs to that association.
// Run as the database owner, like the migrations:
//   DATABASE_URL=<owner URL> node scripts/activate-state-association.js <association-id>
// Writes an audit event with actor 'platform_operator'.
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function activateStateAssociation(client, id) {
  if (!UUID.test(id || "")) throw new Error("usage: activate-state-association.js <association-id>");
  await client.query("BEGIN");
  try {
    const { rows: [a] } = await client.query("SELECT status FROM state_associations WHERE id=$1 FOR UPDATE", [id]);
    if (!a) throw new Error("association not found");
    if (a.status !== "pending") throw new Error(`can't activate an association that is ${a.status}`);
    await client.query("UPDATE state_associations SET status='active', activated_at=now(), activated_by='platform_operator' WHERE id=$1", [id]);
    await client.query("INSERT INTO state_association_audit_events(association_id, actor, action) VALUES ($1, 'platform_operator', 'activated')", [id]);
    await client.query("COMMIT");
    return { id, status: "active" };
  } catch (e) { await client.query("ROLLBACK"); throw e; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (!UUID.test(process.argv[2] || "")) { console.error("usage: activate-state-association.js <association-id>"); process.exit(2); }
  const client = new pg.Client(process.env.DATABASE_URL);
  try { await client.connect(); console.log(JSON.stringify(await activateStateAssociation(client, process.argv[2]))); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
  finally { await client.end().catch(() => {}); }
}
