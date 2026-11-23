import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
const dir = mkdtempSync(join(tmpdir(), "till-unit-"));
process.env.TILL_DB_FILE = join(dir, "test.sqlite");
process.env.AGENT_LOG_FILE = join(dir, "legacy.jsonl");
process.env.ORDER_SECRET = "unit-test-secret-never-used-outside-tests";
const { reserveLimits, releaseLimit, clientIp } = await import("../src/lib/limits");
const { claimRun, saveRun } = await import("../src/lib/agentRequests");
const { readSession, sessionToken, sameOrigin, requireOwner } = await import("../src/lib/ownerAuth");
const { unambiguousAmount } = await import("../src/lib/invoice");
const { db } = await import("../src/lib/store");
after(() => { db().close(); rmSync(dir, { recursive: true, force: true }); });

test("bare invoice IDs and quantities cannot become totals; ambiguous monetary amounts are held", () => {
  assert.equal(unambiguousAmount("Invoice #114, 20 pairs, total $12.50."), "12.50");
  assert.equal(unambiguousAmount("Invoice #114, 20 pairs"), undefined);
  assert.equal(unambiguousAmount("Deposit $5 and total $20"), undefined);
  assert.equal(unambiguousAmount("$12.345"), undefined);
  assert.equal(unambiguousAmount("$1234567"), undefined);
  assert.equal(unambiguousAmount("2 pairs, 10 tUSD8"), "10.00");
});
test("limits reserve all buckets atomically and concurrent requests cannot exceed the wallet cap", async () => {
  const buckets = [{ key: "wallet", max: 1, window: 10000 }, { key: "global", max: 2, window: 10000 }];
  const results = await Promise.all(Array.from({ length: 20 }, () => Promise.resolve().then(() => reserveLimits(buckets))));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal((db().prepare("SELECT COUNT(*) AS n FROM limits WHERE bucket='global'").get() as { n: number }).n, 1);
  releaseLimit(results.find(Boolean)!);
  assert.ok(reserveLimits(buckets));
});
test("caller-supplied forwarding headers do not bypass quotas", () => {
  delete process.env.TRUSTED_IP_HEADER;
  assert.equal(clientIp(new Request("http://till.test", { headers: { "x-forwarded-for": "fake" } })), "unknown");
});
test("payment request IDs survive retries, reject changed details, and fence stale workers", () => {
  const first = claimRun("invoice-1", "original", 1000);
  assert.equal(first.state, "claimed");
  assert.equal(claimRun("invoice-1", "original", 1001).state, "busy");
  assert.equal(claimRun("invoice-1", "changed", 1002).state, "conflict");
  const replacement = claimRun("invoice-1", "original", 400000);
  assert.equal(replacement.state, "claimed");
  assert.throws(() => saveRun("invoice-1", first.run), /another worker/);
  replacement.run.result = { steps: [], outcome: "paid" };
  saveRun("invoice-1", replacement.run, true);
  assert.equal(claimRun("invoice-1", "original").state, "done");
});
test("owner session rejects tampering, expiry, wrong scope and cross-origin actions", async () => {
  const address = "0x1111111111111111111111111111111111111111";
  const vault = "0x2222222222222222222222222222222222222222";
  const token = sessionToken({ address, vault, chainId: 44005, expires: Date.now() + 10000 });
  assert.equal(readSession(token)?.address, address);
  assert.equal(readSession(token + "x"), null);
  assert.equal(readSession(sessionToken({ address, vault, chainId: 44005, expires: 1 })), null);
  assert.throws(() => sameOrigin(new Request("http://till.test/api", { method: "POST", headers: { origin: "http://evil.test" } })), /own website/);
  await assert.rejects(requireOwner(new Request("http://till.test/api", { headers: { cookie: `till_owner=${token}` } }), 31337, vault), /Verify ownership/);
});

test("completed requests and reservations are visible in a fresh process", () => {
  const run = claimRun("restart-invoice", "hash");
  run.run.result = { steps: [], outcome: "paid" };
  saveRun("restart-invoice", run.run, true);
  assert.ok(reserveLimits([{ key: "restart-gas", max: 1, window: 60000 }]));
  const child = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    import { claimRun } from './src/lib/agentRequests.ts';
    import { reserveLimits } from './src/lib/limits.ts';
    assert.equal(claimRun('restart-invoice', 'hash').state, 'done');
    assert.equal(reserveLimits([{key:'restart-gas',max:1,window:60000}]), null);
  `], { encoding: "utf8", env: process.env });
  assert.equal(child.status, 0, child.stderr);
});
test("legacy audit records import once and remain scoped to their card", async () => {
  const vault = "0x1111111111111111111111111111111111111111";
  writeFileSync(process.env.AGENT_LOG_FILE!, JSON.stringify({ at: 1, chainId: 44005, vault, key: "legacy", task: "Old invoice", outcome: "paid", reason: "confirmed" }) + "\n");
  const { tasksFor } = await import("../src/lib/agentLog");
  assert.equal(tasksFor(44005, vault).length, 1);
  assert.equal(tasksFor(44005, vault).length, 1);
  assert.equal(tasksFor(31337, vault).length, 0);
});
