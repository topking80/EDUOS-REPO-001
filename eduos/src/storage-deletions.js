// IMP-02 (db/199): remove files queued when a learner's records were deleted.
// Runs right after the deletion commits, and again in the nightly retention
// run for anything left (no bucket configured, or a removal that failed).
// The caller supplies a client already in the district's context.
export async function drainStorageDeletions(client, storage, { limit = 500 } = {}) {
  const out = { removed: 0, failed: 0, waiting: 0 };
  const due = (await client.query("SELECT id, storage_key FROM eduos_storage_deletions_due($1)", [limit])).rows;
  if (!storage) { out.waiting = due.length; return out; }
  for (const d of due) {
    let error = null;
    try { await storage.remove(d.storage_key); } catch (e) { error = String(e?.code || e?.message || "remove_failed"); }
    await client.query("SELECT eduos_storage_deletion_result($1,$2)", [d.id, error]);
    if (error) out.failed++; else out.removed++;
  }
  return out;
}
