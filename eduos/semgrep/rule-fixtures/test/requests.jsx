// Fixtures for the test rules in semgrep/eduos-gates.yml. Under a test/ directory
// (those rules only scan tests), and .jsx so `node --test` doesn't run it.

it("floating requests", async () => {
  // ruleid: eduos.test.unawaited-request
  fetch(`${base}/api/health`);
  // ruleid: eduos.test.unawaited-request
  client.query("UPDATE runs SET status = 'completed'");
  // ruleid: eduos.test.unawaited-request
  as("t1")("POST", "/api/things", { a: 1 });
  // ruleid: eduos.test.unawaited-request
  for (const r of [as("t1")("GET", "/a"), as("t2")("GET", "/a")]) await r;

  // ok: eduos.test.unawaited-request
  await fetch(`${base}/api/health`);
  // ok: eduos.test.unawaited-request
  const pending = as("t1")("POST", "/api/things", { a: 1 });
  // ok: eduos.test.unawaited-request
  for (const r of await Promise.all([as("t1")("GET", "/a"), as("t2")("GET", "/a")])) assert.equal(r.status, 403);
  // ok: eduos.test.unawaited-request
  helmet({ contentSecurityPolicy: {} })({}, res, () => {});
  // ok: eduos.test.unawaited-request
  const post = body => fetch(`${base}/api/x`, { method: "POST", body });
  await pending; await post("{}");
});

it("the PR #381 race", async () => {
  let done = false;
  // ruleid: eduos.test.then-without-rejection-handler
  const release = c2.query("UPDATE handoffs SET status = 'released'").then(() => { done = true; });
  // ok: eduos.test.then-without-rejection-handler
  const fixed = c2.query("UPDATE handoffs SET status = 'released'").then(() => ({ ok: true }), error => ({ ok: false, error }));
  await sleep(40);
  await release; await fixed;
});
