import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createPublicClient, createWalletClient, http, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { defineChain } from "viem";
import { agentVaultAbi, tillRegistryAbi, erc20Abi } from "@aevum-kit/aevum";

const dir = mkdtempSync(join(tmpdir(), "till-flows-"));
process.env.TILL_DB_FILE = join(dir, "test.sqlite");
process.env.AGENT_LOG_FILE = join(dir, "old.jsonl");
process.env.ORDER_SECRET = "integration-only-secret-never-use-in-production";
process.env.NEXT_PUBLIC_NETWORKS = "local";
process.env.ANTHROPIC_API_KEY = "";
process.env.RELAYER_PRIVATE_KEY = `0x${"11".repeat(32)}`;
process.env.AGENT_PRIVATE_KEY = `0x${"22".repeat(32)}`;
const owner = privateKeyToAccount(`0x${"33".repeat(32)}`);
const stranger = privateKeyToAccount(`0x${"44".repeat(32)}`);
const relayer = privateKeyToAccount(process.env.RELAYER_PRIVATE_KEY as Hex);
const agent = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as Hex);
let anvil: ChildProcess;
let url: string;
let vault: Address;
let registry: Address;
let token: Address;
let cookie: string;
let client: ReturnType<typeof createPublicClient>;
let wallet: ReturnType<typeof createWalletClient>;
let runAgentTask: typeof import("../src/lib/agentRun").runAgentTask;
let sessionRoute: typeof import("../src/app/api/owner/session/route");
let links: typeof import("../src/app/api/inbox/link/route");
let auth: typeof import("../src/lib/ownerAuth");
let inbox: typeof import("../src/lib/inbox");
let stores: typeof import("../src/lib/store");
const origin = "http://till.test";
const req = (path: string, body?: unknown, session?: string) => new Request(origin + path, { method: body === undefined ? "GET" : "POST", headers: { origin, "content-type": "application/json", ...(session ? { cookie: session } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const artifact = (name: string) => JSON.parse(readFileSync(resolve(`../contracts/out/${name}.sol/${name}.json`), "utf8"));

before(async () => {
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  url = `http://127.0.0.1:${port}`;
  anvil = spawn("anvil", ["--port", String(port), "--host", "127.0.0.1", "--hardfork", "shanghai", "--silent"], { stdio: "ignore" });
  const chain = defineChain({ id: 31337, name: "Isolated test", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [url] } } });
  client = createPublicClient({ chain, transport: http(url, { retryCount: 0 }), pollingInterval: 20 });
  wallet = createWalletClient({ account: owner, chain, transport: http(url) });
  for (let i = 0; ; i++) {
    try { await client.getBlockNumber(); break; } catch (e) { if (i === 100) throw e; await new Promise((r) => setTimeout(r, 25)); }
  }
  for (const account of [owner, relayer, stranger]) await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_setBalance", params: [account.address, `0x${parseEther("100").toString(16)}`] }) });
  async function deploy(name: string, args: unknown[] = []) {
    const a = artifact(name);
    const hash = await wallet.deployContract({ account: owner, chain, abi: a.abi, bytecode: a.bytecode.object as Hex, args });
    return (await client.waitForTransactionReceipt({ hash })).contractAddress!;
  }
  token = await deploy("MockUSD8");
  registry = await deploy("TillRegistry");
  const till = await deploy("Till", [token, registry]);
  vault = await deploy("AgentVault", [token, till, owner.address]);
  process.env.NEXT_PUBLIC_TILL_LOCAL = till;
  process.env.NEXT_PUBLIC_REGISTRY_LOCAL = registry;
  // Import configuration only after deploying the isolated fixtures.
  const env = await import("../src/lib/env");
  env.defaultNetwork.chain.rpcUrls.default.http = [url];
  env.defaultNetwork.chain.id = 31337;
  await write(registry, tillRegistryAbi, "registerShop", ["Supplier", owner.address]);
  await write(token, artifact("MockUSD8").abi, "mint", [vault, 100_000_000n]);
  await write(vault, agentVaultAbi, "setAgent", [agent.address, { active: true, anyShop: true, validUntil: BigInt(Math.floor(Date.now() / 1000) + 86400), periodSeconds: 604800n, maxPerPayment: 20_000_000n, budgetPerPeriod: 100_000_000n, approvalAbove: 10_000_000n }, []]);
  ({ runAgentTask } = await import("../src/lib/agentRun"));
  sessionRoute = await import("../src/app/api/owner/session/route");
  links = await import("../src/app/api/inbox/link/route");
  auth = await import("../src/lib/ownerAuth");
  inbox = await import("../src/lib/inbox");
  stores = await import("../src/lib/store");
}, { timeout: 30000 });
// Fixtures use ABI artifacts, so the helper deliberately accepts arbitrary contract ABI entries.
async function write(address: Address, abi: any, functionName: string, args: any[]) {
  const hash = await wallet.writeContract({ account: owner, chain: wallet.chain, address, abi, functionName, args });
  assert.equal((await client.waitForTransactionReceipt({ hash })).status, "success");
}
after(() => { anvil?.kill(); stores?.db().close(); rmSync(dir, { recursive: true, force: true }); });

test("anonymous owner APIs reject requests before agent work or history reads", async () => {
  const agentRoute = await import("../src/app/api/agent/run/route");
  const history = await import("../src/app/api/agent/history/route");
  assert.equal((await agentRoute.POST(req("/api/agent/run", { chainId: 31337, vault, task: "Pay shop #1 $1", requestId: "anonymous" }))).status, 401);
  assert.equal((await links.GET(req(`/api/inbox/link?chainId=31337&vault=${vault}`))).status, 401);
  assert.equal((await history.GET(req(`/api/agent/history?chainId=31337&vault=${vault}`))).status, 401);
});
test("owner verifies once; signatures cannot be replayed and a stranger cannot sign", async () => {
  const c = await (await sessionRoute.POST(req("/api/owner/session", { address: owner.address, chainId: 31337, vault }))).json();
  const wrong = await stranger.signMessage({ message: c.message });
  assert.equal((await sessionRoute.POST(req("/api/owner/session", { nonce: c.nonce, signature: wrong }))).status, 403);
  const signature = await owner.signMessage({ message: c.message });
  const verified = await sessionRoute.POST(req("/api/owner/session", { nonce: c.nonce, signature }));
  assert.equal(verified.status, 200);
  cookie = verified.headers.get("set-cookie")!.split(";")[0];
  assert.equal((await sessionRoute.POST(req("/api/owner/session", { nonce: c.nonce, signature }))).status, 401);
  assert.equal((await auth.requireOwner(req("/api/private", undefined, cookie), 31337, vault)).address, owner.address);
});
test("bill links rotate and revoke without granting anonymous link creation", async () => {
  const first = await (await links.GET(req(`/api/inbox/link?chainId=31337&vault=${vault}`, undefined, cookie))).json();
  assert.equal((await inbox.readInboxToken(first.token))?.vault, vault.toLowerCase());
  const rotated = await (await links.POST(req("/api/inbox/link", { chainId: 31337, vault }, cookie))).json();
  assert.notEqual(rotated.token, first.token);
  assert.equal(await inbox.readInboxToken(first.token), null);
  const deletion = new Request(origin + "/api/inbox/link", { method: "DELETE", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify({ chainId: 31337, vault }) });
  assert.equal((await links.DELETE(deletion)).status, 200);
  assert.equal(await inbox.readInboxToken(rotated.token), null);
});
test("a lost RPC send response is reconciled without a second payment", async () => {
  const input = { chainId: 31337, vault, task: "Pay Supplier (shop #1). Total $1.00.", requestId: "lost-send", source: "console" as const };
  const fetchOriginal = globalThis.fetch;
  let sends = 0;
  globalThis.fetch = async (resource, options) => {
    const response = await fetchOriginal(resource, options);
    const payload = typeof options?.body === "string" ? JSON.parse(options.body) : undefined;
    if (payload?.method === "eth_sendRawTransaction") {
      sends++;
      // The node accepted the transaction, but the client receives an RPC error instead of its hash.
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: payload.id, error: { code: -32602, message: "Simulated lost send response" } }), { headers: { "content-type": "application/json" } });
    }
    return response;
  };
  let first;
  try { first = await runAgentTask(input); } finally { globalThis.fetch = fetchOriginal; }
  assert.equal((first.body as any).outcome, "pending");
  assert.ok(sends >= 1);
  const balance = await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner.address] });
  const retried = await runAgentTask(input);
  assert.equal((retried.body as any).outcome, "paid");
  assert.equal(await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner.address] }), balance);
  assert.equal((await runAgentTask({ ...input, task: "Pay shop #1 $2" })).status, 409);
});
test("concurrent retries create only one approval request", async () => {
  const input = { chainId: 31337, vault, task: "Pay shop #1. Total $11.00", requestId: "approval-1", source: "console" as const };
  const results = await Promise.all([runAgentTask(input), runAgentTask(input), runAgentTask(input)]);
  assert.ok(results.some((r) => (r.body as any).outcome === "approval"));
  assert.equal(await client.readContract({ address: vault, abi: agentVaultAbi, functionName: "requestCount" }), 1n);
  assert.equal((await runAgentTask(input)).status, 200);
  assert.equal(await client.readContract({ address: vault, abi: agentVaultAbi, functionName: "requestCount" }), 1n);
});
test("retry after owner approval reports the confirmed payment", async () => {
  await write(vault, agentVaultAbi, "approve", [0n]);
  const r = await runAgentTask({ chainId: 31337, vault, task: "Pay shop #1. Total $11.00", requestId: "approval-1", source: "console" });
  assert.equal((r.body as any).outcome, "paid");
});
test("structured invoice amount wins over amounts in the supplier note", async () => {
  const r = await runAgentTask({ chainId: 31337, vault, task: "Bill from shop #1. Amount due: $2.00. Note: previous balance $9.", requestId: "invoice-114", invoice: { shopId: "1", amount: "2.00" }, source: "inbox" });
  assert.equal((r.body as any).outcome, "paid");
});
test("shop IDs above 200 remain payable without scanning the registry", async () => {
  await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_setStorageAt", params: [registry, `0x${"00".repeat(32)}`, `0x${200n.toString(16).padStart(64, "0")}`] }) });
  await write(registry, tillRegistryAbi, "registerShop", ["New supplier", owner.address]);
  const r = await runAgentTask({ chainId: 31337, vault, task: "Pay shop #201. Total $0.20", requestId: "shop-201", source: "console" });
  assert.equal((r.body as any).outcome, "paid");
});
test("ownership transfer invalidates both a session and previously issued bill links", async () => {
  const link = await (await links.GET(req(`/api/inbox/link?chainId=31337&vault=${vault}`, undefined, cookie))).json();
  await write(vault, artifact("AgentVault").abi, "transferOwnership", [stranger.address]);
  await assert.rejects(auth.requireOwner(req("/api/private", undefined, cookie), 31337, vault), /no longer owns/);
  assert.equal(await inbox.readInboxToken(link.token), null);
});

test("the ERC-8004 identity check accepts only the agent key linked to the agent ID", async () => {
  const { checkAgentIdentity } = await import("../src/lib/agentIdentity");
  const a = artifact("TillAgentRegistry");
  const hash = await wallet.deployContract({ account: owner, chain: wallet.chain, abi: a.abi, bytecode: a.bytecode.object as Hex, args: [] });
  const identity = (await client.waitForTransactionReceipt({ hash })).contractAddress!;
  await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_setBalance", params: [agent.address, `0x${parseEther("1").toString(16)}`] }) });
  const send = async (from: typeof owner, functionName: string, args: unknown[]) => {
    const w = createWalletClient({ account: from, chain: wallet.chain, transport: http(url) });
    const tx = await w.writeContract({ account: from, chain: wallet.chain, address: identity, abi: a.abi, functionName, args });
    assert.equal((await client.waitForTransactionReceipt({ hash: tx })).status, "success");
  };
  await send(agent, "register", []); // agent #1: registered by the agent key itself, so it's the linked wallet
  await send(owner, "register", []); // agent #2: someone else's identity
  assert.equal(await checkAgentIdentity(client, identity, 1n, agent.address), "verified");
  assert.equal(await checkAgentIdentity(client, identity, 1n, stranger.address), "mismatch", "another key can't claim agent #1");
  assert.equal(await checkAgentIdentity(client, identity, 2n, agent.address), "mismatch", "the agent can't claim someone else's identity");
  await send(agent, "transferFrom", [agent.address, owner.address, 1n]);
  assert.equal(await checkAgentIdentity(client, identity, 1n, agent.address), "mismatch", "a transferred identity no longer vouches for the old key");
  const offline = createPublicClient({ chain: wallet.chain!, transport: http("http://127.0.0.1:1", { retryCount: 0 }) });
  assert.equal(await checkAgentIdentity(offline, identity, 1n, agent.address), "unreachable", "an unreachable registry fails closed");
});
