// Is this server's clock right? Asks a time server (SNTP, RFC 4330) and
// reports how far off the clock is.
//
// EduOS can't set the clock: the host does that (chrony, systemd-timesyncd or
// the cloud provider's time service), and every container shares the host's
// clock. EduOS checks it when a district is set up (src/bootstrap-district.js
// refuses a clock that's off) and then on a schedule while it runs, and shows
// the result to the superintendent and IT administrator. A wrong clock breaks
// sign-in (token times), and stamps attendance, health visits and audit
// records with the wrong time.
//
//   TIME_SERVER                  default pool.ntp.org; "off" turns the checks off
//   TIME_CHECK_INTERVAL_MINUTES  default 15; 0 checks only at start-up
//   CLOCK_MAX_OFFSET_MS          default 2000; more than this is "off"
import dgram from "node:dgram";
import dns from "node:dns/promises";
import net from "node:net";

export const DEFAULT_TIME_SERVER = "pool.ntp.org";
/** The running server's monitor (src/server.js), read by GET /api/admin/district-place. */
export const clockState = { monitor: null };
export const DEFAULT_MAX_OFFSET_MS = 2000;
const NTP_EPOCH_OFFSET = 2208988800; // seconds from 1900-01-01 to 1970-01-01

const toNtp = (ms, buf, at) => {
  const secs = Math.floor(ms / 1000) + NTP_EPOCH_OFFSET;
  buf.writeUInt32BE(secs >>> 0, at);
  buf.writeUInt32BE(Math.floor(((ms % 1000) / 1000) * 2 ** 32) >>> 0, at + 4);
};
const fromNtp = (buf, at) => (buf.readUInt32BE(at) - NTP_EPOCH_OFFSET) * 1000 + (buf.readUInt32BE(at + 4) / 2 ** 32) * 1000;

/** host, host:port, an address, or [IPv6]:port. Null when it isn't one. */
function parseServer(value) {
  if (typeof value !== "string" || value.length > 253) return null;
  if (net.isIP(value)) return { host: value, port: 123 };
  const m = /^\[([0-9a-f:.]+)\](?::(\d+))?$/i.exec(value) || /^([^:\[\]]+)(?::(\d+))?$/.exec(value);
  if (!m) return null;
  const port = m[2] === undefined ? 123 : Number(m[2]);
  if (!(port >= 1 && port <= 65535)) return null;
  const host = m[1];
  const ok = net.isIP(host) !== 0 || /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(host);
  return ok ? { host, port } : null;
}
/** A host[:port] a time server can be: a DNS name or an address, no scheme. */
export const validTimeServer = value => parseServer(value) !== null;

/**
 * One SNTP exchange. Resolves { offsetMs, delayMs }: offsetMs > 0 means this
 * clock is behind the server. Rejects on timeout, a malformed or unsynchronised
 * reply, or a reply that doesn't answer our request.
 */
export async function sntpQuery(server, { timeoutMs = 3000, now = () => Date.now(), lookup = (h) => dns.lookup(h) } = {}) {
  const parsed = parseServer(server);
  if (!parsed) throw new Error("invalid_time_server");
  const { host, port } = parsed;
  const { address, family } = net.isIP(host) ? { address: host, family: net.isIP(host) } : await lookup(host);
  const socket = dgram.createSocket(family === 6 ? "udp6" : "udp4");
  try {
    return await new Promise((resolve, reject) => {
      const request = Buffer.alloc(48);
      request[0] = 0x23; // leap 0, version 4, mode 3 (client)
      const t1 = now();
      toNtp(t1, request, 40); // our transmit time; the server echoes it as "originate"
      const timer = setTimeout(() => reject(new Error("time_server_timeout")), timeoutMs);
      socket.on("error", e => { clearTimeout(timer); reject(e); });
      socket.on("message", msg => {
        const t4 = now();
        if (msg.length < 48) return;
        const mode = msg[0] & 0x07, leap = msg[0] >> 6, stratum = msg[1];
        // Only an answer to this request counts (its originate is our transmit).
        if (!msg.subarray(24, 32).equals(request.subarray(40, 48))) return;
        clearTimeout(timer);
        if (mode !== 4 || leap === 3 || stratum < 1 || stratum > 15) return reject(new Error("time_server_not_synchronised"));
        const t2 = fromNtp(msg, 32), t3 = fromNtp(msg, 40);
        resolve({ offsetMs: Math.round(((t2 - t1) + (t3 - t4)) / 2), delayMs: Math.max(0, Math.round((t4 - t1) - (t3 - t2))) });
      });
      socket.send(request, Number(port), address, e => { if (e) { clearTimeout(timer); reject(e); } });
    });
  } finally { socket.close(); }
}

/** The clock's state against a time server, never throwing: { server, ok, offsetMs, checkedAt, error }. */
export async function checkClock({ server = DEFAULT_TIME_SERVER, maxOffsetMs = DEFAULT_MAX_OFFSET_MS, ...options } = {}) {
  const checkedAt = new Date().toISOString();
  try {
    const { offsetMs, delayMs } = await sntpQuery(server, options);
    return { server, ok: Math.abs(offsetMs) <= maxOffsetMs, offsetMs, delayMs, maxOffsetMs, checkedAt, error: null };
  } catch (e) {
    // Unreachable isn't "wrong": it means we couldn't check.
    return { server, ok: null, offsetMs: null, delayMs: null, maxOffsetMs, checkedAt, error: e.message === "time_server_timeout" || e.message === "time_server_not_synchronised" || e.message === "invalid_time_server" ? e.message : "time_server_unreachable" };
  }
}

/** Plain words for an operator or the Account page. */
export function describeClock(c) {
  if (!c) return "Not checked yet.";
  if (c.ok === null) return `Couldn't reach the time server ${c.server} (${c.error}), so the clock wasn't checked.`;
  const secs = (Math.abs(c.offsetMs) / 1000).toFixed(1);
  return c.ok ? `The clock is right: within ${secs} s of ${c.server}.`
    : `The clock is ${secs} s ${c.offsetMs > 0 ? "behind" : "ahead of"} ${c.server}. Turn on time sync on the host (chrony or systemd-timesyncd) and check again.`;
}

/**
 * Checks now and then every intervalMinutes (0: only now), keeping the latest
 * result. Logs when the clock is off, or comes right again.
 */
export function startClockMonitor({ server, intervalMinutes = 15, maxOffsetMs = DEFAULT_MAX_OFFSET_MS, log = console, check = checkClock } = {}) {
  let latest = null, timer = null, started = 0, published = 0;
  const run = async () => {
    const sequence = ++started;
    const result = await check({ server, maxOffsetMs });
    // A slow earlier check must not replace a newer observation, even if the wall clock changed.
    if (sequence < published) return latest;
    const before = latest;
    published = sequence;
    latest = result;
    if (latest.ok === false && before?.ok !== false) log.warn?.(`Clock check: ${describeClock(latest)}`);
    else if (latest.ok === true && before?.ok === false) log.info?.(`Clock check: ${describeClock(latest)}`);
    else if (latest.ok === null && before?.ok !== null) log.warn?.(`Clock check: ${describeClock(latest)}`);
    return latest;
  };
  const first = run().catch(() => null);
  if (intervalMinutes > 0) { timer = setInterval(() => { run().catch(() => {}); }, intervalMinutes * 60_000); timer.unref?.(); }
  return { latest: () => latest, ready: first, checkNow: run, stop: () => clearInterval(timer) };
}
