// SEC-09: proves the app's HTTPS offers the quantum-safe key exchange. The server
// here accepts X25519MLKEM768 and nothing else, so an older client can't connect.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "eduos-tls-"));
const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
try {
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", key, "-out", cert], { stdio: "pipe" });
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert), ecdhCurve: "X25519MLKEM768", minVersion: "TLSv1.3" },
    (_req, res) => res.end("ok"));
  await new Promise((ok) => server.listen(0, "localhost", ok));
  const client = spawn("dart", ["run", fileURLToPath(new URL("quantum_safe_client.dart", import.meta.url)), String(server.address().port), cert], { stdio: "inherit" });
  process.exitCode = await new Promise((ok, fail) => client.on("error", fail).on("close", (code) => ok(code ?? 1)));
  server.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
