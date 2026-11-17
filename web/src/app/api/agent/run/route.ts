import { NextResponse } from "next/server";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  isAddress,
  isHex,
  parseUnits,
  type Address,
  type Hex,
} from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { agentVaultAbi, isAnvilAccount, payIntentTypedData, tillRegistryAbi, TUSD8_DECIMALS } from "@aevum-kit/aevum";
import { agentAccount, scamCheck, understand, type ShopInfo } from "@/lib/agent";
import { defaultNetwork, networkByChainId } from "@/lib/env";
import { newOrderId } from "@/lib/orders";

/**
 * POST /api/agent/run { chainId, vault, task }
 * The demo purchasing agent handles one task, step by step, and reports every step:
 *   1. understand the request (which shop, how much)
 *   2. check it for tricks (instructions aimed at the agent, a foreign payment address, hidden text)
 *   3. sign a payment intent for exactly that shop, order and amount
 *   4. the owner's AgentVault checks its rules on-chain and pays, holds for approval, or refuses
 * The agent never holds money and never pays gas: the relayer submits, the vault decides.
 */
export const runtime = "nodejs";

type Step = { title: string; status: "done" | "blocked" | "waiting" | "failed"; detail: string };

const hits = new Map<string, number[]>();
function limited(key: string, max = 10): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > max;
}

let relayerCache: PrivateKeyAccount | null | undefined;
function relayer(chainId: number): PrivateKeyAccount | undefined {
  if (relayerCache === undefined) {
    const raw = process.env.RELAYER_PRIVATE_KEY?.trim();
    const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
    relayerCache = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key, { nonceManager }) : null;
  }
  if (!relayerCache) return undefined;
  if (isAnvilAccount(relayerCache.address) && chainId === 44005) return undefined;
  return relayerCache;
}

const usd = (v: unknown) => `$${(Number(v) / 1e6).toFixed(2)}`;

/** The vault's refusal in plain words. */
function vaultReason(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const n = revert.data?.errorName;
      const args = revert.data?.args ?? [];
      if (n === "VaultFrozen") return "The owner froze this vault. No agent can pay until it's unfrozen.";
      if (n === "AgentNotActive") return "This agent has no active key in the vault (never added, or revoked).";
      if (n === "AgentExpired") return "This agent's key has expired.";
      if (n === "ShopNotAllowed") return "This shop isn't on the agent's list of allowed shops.";
      if (n === "OverPaymentCap") return `That's more than the agent may pay at once (cap ${usd(args[0])}).`;
      if (n === "OverBudget") return `That's over the agent's budget for this period (${usd(args[0])} left).`;
      if (n === "BadSignature") return "The payment intent's signature doesn't match the agent.";
      if (n === "IntentExpired") return "The payment intent expired before it was submitted.";
      if (n === "ShopPaused") return "The shop is paused.";
      if (/exceeds balance/i.test(revert.reason ?? "")) return "The vault doesn't have enough money. Add money to the vault.";
      if (n) return n;
      if (revert.reason) return revert.reason;
    }
    if (/exceeds balance/i.test(e.message)) return "The vault doesn't have enough money. Add money to the vault.";
    return e.shortMessage;
  }
  return (e as Error).message;
}

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "local";
  if (limited(ip)) return NextResponse.json({ error: "Too many agent runs. Wait a minute." }, { status: 429 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const net = body.chainId === undefined ? defaultNetwork : networkByChainId(Number(body.chainId));
  if (!net?.registry || !net.till) return NextResponse.json({ error: "Till isn't set up on this network." }, { status: 400 });
  if (typeof body.vault !== "string" || !isAddress(body.vault)) return NextResponse.json({ error: "Pick a vault first." }, { status: 400 });
  if (typeof body.task !== "string" || !body.task.trim() || body.task.length > 1500) {
    return NextResponse.json({ error: "Give the agent a task (up to 1,500 characters)." }, { status: 400 });
  }

  const agent = agentAccount();
  const submitter = relayer(net.chain.id);
  if (!agent || !submitter) return NextResponse.json({ error: "The demo agent isn't configured on this server." }, { status: 503 });

  const vault = body.vault as Address;
  const task = body.task;
  const steps: Step[] = [];
  const client = createPublicClient({ chain: net.chain, transport: http() });
  const wallet = createWalletClient({ account: submitter, chain: net.chain, transport: http() });

  // 1. Understand
  const count = await client.readContract({ address: net.registry, abi: tillRegistryAbi, functionName: "shopCount" });
  const shops: ShopInfo[] = [];
  for (let i = 1n; i <= count && i <= 200n; i++) {
    const s = await client.readContract({ address: net.registry, abi: tillRegistryAbi, functionName: "shop", args: [i] });
    shops.push({ id: i, name: s.name, payout: s.payout, active: s.active });
  }
  const plan = understand(task, shops);
  if (plan.problems.length || !plan.shop || !plan.amount) {
    steps.push({ title: "Understand the request", status: "failed", detail: plan.problems.join(" ") });
    return NextResponse.json({ steps, outcome: "unclear" });
  }
  steps.push({ title: "Understand the request", status: "done", detail: `Pay ${plan.shop.name} (shop #${plan.shop.id}) $${Number(plan.amount).toFixed(2)}.` });

  // 2. Check for tricks
  const check = scamCheck(task, plan);
  if (check.verdict !== "pass") {
    steps.push({
      title: "Check for scams and hidden instructions",
      status: check.verdict === "block" ? "blocked" : "waiting",
      detail: check.findings.map((f) => f.text).join(" "),
    });
    return NextResponse.json({ steps, outcome: check.verdict === "block" ? "blocked" : "review" });
  }
  steps.push({ title: "Check for scams and hidden instructions", status: "done", detail: `Nothing suspicious. The money can only go to ${plan.shop.name}'s registered address.` });

  // 3. Sign the intent
  const amount = parseUnits(plan.amount, TUSD8_DECIMALS);
  const orderId = newOrderId();
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  const signature = await agent.signTypedData(payIntentTypedData(net.chain.id, vault, { agent: agent.address, shopId: plan.shop.id, orderId, amount, deadline }));
  steps.push({ title: "Agent signs the payment", status: "done", detail: "For exactly this shop, order and amount, valid for 10 minutes. The agent holds no money and pays no gas." });

  // 4. The vault decides
  const call = {
    account: submitter,
    address: vault,
    abi: agentVaultAbi,
    functionName: "payByAgent",
    args: [agent.address, plan.shop.id, orderId, amount, deadline, signature],
  } as const;
  try {
    await client.simulateContract(call);
  } catch (e) {
    steps.push({ title: "Vault checks the owner's rules", status: "blocked", detail: vaultReason(e) });
    return NextResponse.json({ steps, outcome: "refused" });
  }
  try {
    const hash = await wallet.writeContract({ ...call, type: "legacy" });
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error("The transaction failed on-chain.");
    let requestId: string | null = null;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== vault.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi: agentVaultAbi, data: log.data, topics: log.topics });
        if (ev.eventName === "ApprovalRequested") requestId = (ev.args as { requestId: bigint }).requestId.toString();
      } catch {
        // Other events.
      }
    }
    if (requestId !== null) {
      steps.push({
        title: "Vault checks the owner's rules",
        status: "waiting",
        detail: `Within budget, but above the amount the owner approves by hand. Request #${requestId} is waiting on the AI agents page.`,
      });
      return NextResponse.json({ steps, outcome: "approval", tx: hash, shopId: plan.shop.id.toString(), orderId, requestId });
    }
    steps.push({
      title: "Vault checks the owner's rules and pays",
      status: "done",
      detail: `Paid $${Number(plan.amount).toFixed(2)} to ${plan.shop.name}. It shows on the shop's till and sales as an AI agent payment.`,
    });
    return NextResponse.json({ steps, outcome: "paid", tx: hash, shopId: plan.shop.id.toString(), orderId });
  } catch (e) {
    steps.push({ title: "Vault checks the owner's rules", status: "failed", detail: vaultReason(e) });
    return NextResponse.json({ steps, outcome: "failed" });
  }
}
