import rateLimit from "express-rate-limit";
import { appendAudit } from "./audit.js";
import { loadModel, today } from "./model.js";

const capability = "platform.config.manage";
const serviceKey = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const districtId = /^[a-z0-9][a-z0-9-]{1,79}$/;
const entitlementId = /^ent-[0-9a-f]{16}$/;
const allocationId = /^ca-[0-9a-f]{16}$/;

function matches(value, pattern, max) {
  return typeof value === "string" && value.length <= max && pattern.test(value) && value === value.trim();
}

export function validDate(value) {
  if (!matches(value, /^\d{4}-\d{2}-\d{2}$/, 10) || value.startsWith("0000")) return false;
  const parsed = new Date(value);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

export function integerString(value) {
  if (Number.isSafeInteger(value) && value >= 0) return String(value);
  if (matches(value, /^(0|[1-9][0-9]{0,18})$/, 19) && BigInt(value) <= 9223372036854775807n) return value;
  return null;
}

const object = value => value && typeof value === "object" && !Array.isArray(value);
const fields = (value, ...keys) => object(value) && Object.keys(value).every(k => keys.includes(k));
const clean = row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
const entitlementColumns = `id, district_node_id, service_key, granted_by, revoked_by, revoked_at, revoke_reason, to_char(effective_from, 'YYYY-MM-DD') AS effective_from, to_char(effective_to, 'YYYY-MM-DD') AS effective_to`;
const allocationColumns = `id, service_key, to_char(period_start, 'YYYY-MM-DD') AS period_start,
  to_char(period_end, 'YYYY-MM-DD') AS period_end, total_cents, currency, basis, status,
  recorded_by, recorded_at, approved_by, approved_at, voided_by, voided_at, void_reason`;

export function registerServiceCatalog(app, { db, requireOperator, platformDecision, HttpError, id, text }) {
  const limit = rateLimit({ windowMs: 60_000, limit: 60, keyGenerator: req => req.principal, standardHeaders: true, legacyHeaders: false,
    message: { error: "rate_limited" } });
  const demand = (condition, code, status = 400) => { if (!condition) throw new HttpError(status, code); };
  const one = async (c, sql, args, code = "not_found", status = 404) => {
    const { rows: [row] } = await c.query(sql, args);
    demand(row, code, status);
    return clean(row);
  };
  const reason = body => {
    demand(fields(body, "reason") && text(body.reason, 500, 3) && !body.reason.includes("\0"), "reason_required");
    return body.reason.trim();
  };
  const reject = e => {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.code } };
    if (e.code === "23505") return { status: 409, body: { error: "already_exists" } };
    if (e.code === "23P01") return { status: 409, body: { error: "entitlement_overlap" } };
    if (["23514", "22003", "23503"].includes(e.code)) return { status: 400, body: { error: "invalid_service_record" } };
    throw e;
  };
  const route = (method, path, targetType, action, handler, status = 200) => {
    app[method](`/mc/api/${path}`, requireOperator, limit, async (req, res, next) => {
      try {
        const out = await db.tx(async c => {
          const model = await loadModel(c);
          const decision = platformDecision(model, req.principal);
          const base = { actor: req.principal, action, target_type: targetType, capability };
          if (!decision.allowed) {
            if (action) await appendAudit(c, { ...base, decision: "denied", reason: decision.reason });
            return { status: 403, body: { error: "not_authorized" } };
          }
          await c.query("SELECT set_config('mc.principal_id', $1, true)", [req.principal]);
          if (action) await c.query("SAVEPOINT service_change");
          let data;
          try {
            data = await handler(req, c);
          } catch (e) {
            const failure = reject(e);
            if (action) {
              await c.query("ROLLBACK TO SAVEPOINT service_change");
              await appendAudit(c, { ...base, decision: failure.status === 403 ? "denied" : "rejected", reason: failure.body.error });
            }
            return failure;
          }
          if (action) {
            const { seq } = await appendAudit(c, { ...base, target_id: data.id ?? data.key, node_id: data.district_node_id,
              decision: "allowed", basis: decision.basis });
            data.auditSeq = seq;
          }
          return { status, body: { data } };
        });
        res.setHeader("Cache-Control", "no-store");
        res.status(out.status).json(out.body);
      } catch (e) { next(e); }
    });
  };

  route("post", "service-catalog", "service", "create_service", async ({ body }, c) => {
    demand(fields(body, "key", "name", "description", "billingUnit") && matches(body.key, serviceKey, 64)
      && text(body.name, 200) && text(body.description, 1000) && !body.name.includes("\0") && !body.description.includes("\0")
      && ["flat", "per_student"].includes(body.billingUnit), "invalid_service");
    return one(c, "INSERT INTO service_catalog(key, name, description, billing_unit) VALUES ($1,$2,$3,$4) RETURNING *",
      [body.key, body.name.trim(), body.description.trim(), body.billingUnit]);
  }, 201);

  route("post", "service-catalog/:key/retire", "service", "retire_service", async ({ params, body }, c) => {
    demand(matches(params.key, serviceKey, 64), "invalid_service_key");
    return one(c, "UPDATE service_catalog SET status='retired', retired_at=now(), retire_reason=$2 WHERE key=$1 AND status='active' RETURNING *",
      [params.key, reason(body)], "active_service_required", 409);
  });

  route("post", "districts/:districtId/service-entitlements", "service_entitlement", "grant_service_entitlement", async ({ params, body, principal }, c) => {
    demand(matches(params.districtId, districtId, 80) && fields(body, "serviceKey", "effectiveFrom", "effectiveTo")
      && matches(body.serviceKey, serviceKey, 64) && validDate(body.effectiveFrom)
      && (body.effectiveTo === undefined || (validDate(body.effectiveTo) && body.effectiveTo >= body.effectiveFrom)), "invalid_entitlement");
    return one(c, `INSERT INTO service_entitlements(id, district_node_id, service_key, effective_from, effective_to, granted_by)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${entitlementColumns}`,
    [id("ent"), params.districtId, body.serviceKey, body.effectiveFrom, body.effectiveTo, principal]);
  }, 201);

  route("post", "service-entitlements/:id/revoke", "service_entitlement", "revoke_service_entitlement", async ({ params, body, principal }, c) => {
    demand(matches(params.id, entitlementId, 20), "invalid_entitlement_id");
    return one(c, `UPDATE service_entitlements SET revoked_by=$2, revoke_reason=$3
      WHERE id=$1 AND revoked_at IS NULL RETURNING ${entitlementColumns}`, [params.id, principal, reason(body)], "revocable_entitlement_required", 409);
  });

  route("get", "districts/:districtId/service-entitlements", null, null, async ({ params }, c) => {
    demand(matches(params.districtId, districtId, 80), "invalid_district");
    await one(c, "SELECT id FROM nodes WHERE id=$1 AND kind='district'", [params.districtId], "district_not_found");
    const { rows } = await c.query(`SELECT ${entitlementColumns} FROM service_entitlements WHERE district_node_id=$1 ORDER BY effective_from, id`, [params.districtId]);
    return rows.map(clean);
  });

  const lines = async (c, allocation) => {
    const { rows } = await c.query(`SELECT district_node_id, weight, share_cents FROM cost_allocation_lines
      WHERE allocation_id=$1 ORDER BY district_node_id COLLATE "C"`, [allocation.id]);
    return { ...allocation, lines: rows };
  };

  route("post", "cost-allocations", "cost_allocation", "record_cost_allocation", async ({ body, principal }, c) => {
    demand(fields(body, "serviceKey", "periodStart", "periodEnd", "totalCents", "currency", "basis", "studentCounts")
      && matches(body.serviceKey, serviceKey, 64) && validDate(body.periodStart) && validDate(body.periodEnd)
      && body.periodStart <= body.periodEnd && body.periodEnd < today() && [undefined, "USD"].includes(body.currency)
      && ["equal", "per_student"].includes(body.basis), "invalid_allocation");
    const cents = integerString(body.totalCents);
    demand(cents && cents !== "0", "invalid_total_cents");
    let counts = null;
    if (body.basis === "per_student") {
      demand(object(body.studentCounts), "invalid_student_counts");
      const entries = Object.entries(body.studentCounts).map(([district, count]) => [district, integerString(count)]);
      demand(entries.every(([district, count]) => matches(district, districtId, 80) && count !== null)
        && entries.some(([, count]) => count !== "0"), "invalid_student_counts");
      counts = JSON.stringify(Object.fromEntries(entries));
    } else demand(body.studentCounts === undefined, "invalid_student_counts");
    const allocation = await one(c, `INSERT INTO cost_allocations(id, service_key, period_start, period_end, total_cents, basis, student_counts, recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${allocationColumns}`,
    [id("ca"), body.serviceKey, body.periodStart, body.periodEnd, cents, body.basis, counts, principal]);
    return lines(c, allocation);
  }, 201);

  route("post", "cost-allocations/:id/approve", "cost_allocation", "approve_cost_allocation", async ({ params, body, principal }, c) => {
    demand(matches(params.id, allocationId, 19) && (body === undefined || fields(body)), "invalid_approval");
    const allocation = await one(c, "SELECT status, recorded_by FROM cost_allocations WHERE id=$1", [params.id]);
    demand(allocation.recorded_by !== principal, "different_operator_required", 403);
    demand(allocation.status === "draft", "draft_required", 409);
    return one(c, `UPDATE cost_allocations SET status='approved', approved_by=$2 WHERE id=$1 AND status='draft' RETURNING ${allocationColumns}`,
      [params.id, principal], "draft_required", 409);
  });

  route("post", "cost-allocations/:id/void", "cost_allocation", "void_cost_allocation", async ({ params, body, principal }, c) => {
    demand(matches(params.id, allocationId, 19), "invalid_allocation_id");
    return one(c, `UPDATE cost_allocations SET status='void', voided_by=$2, void_reason=$3 WHERE id=$1 AND status<>'void' RETURNING ${allocationColumns}`,
      [params.id, principal, reason(body)], "voidable_allocation_required", 409);
  });

  route("get", "cost-allocations/:id", null, null, async ({ params }, c) => {
    demand(matches(params.id, allocationId, 19), "invalid_allocation_id");
    return lines(c, await one(c, `SELECT ${allocationColumns} FROM cost_allocations WHERE id=$1`, [params.id]));
  });

  route("get", "cost-allocations", null, null, async ({ query }, c) => {
    demand(fields(query, "before") && (query.before === undefined || matches(query.before, allocationId, 19)), "invalid_cursor");
    const { rows } = await c.query(`SELECT ${allocationColumns} FROM cost_allocations WHERE ($1::text IS NULL OR id < $1)
      ORDER BY id DESC LIMIT 200`, [query.before]);
    return rows.map(clean);
  });
}
