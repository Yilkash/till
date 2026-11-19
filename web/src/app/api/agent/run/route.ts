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
import { agentVaultAbi, erc8004Aevum, erc8004IdentityAbi, isAnvilAccount, payIntentTypedData, tillRegistryAbi, TUSD8_DECIMALS } from "@aevum-kit/aevum";
import { agentAccount, type ShopInfo } from "@/lib/agent";
import { agentModel, analyse } from "@/lib/agentBrain";
import { defaultNetwork, networkByChainId } from "@/lib/env";
import { newOrderId } from "@/lib/orders";
import { recentDuplicate, recordTask, taskKey } from "@/lib/agentLog";

const DUPLICATE_WINDOW_MS = 5 * 60_000;
const inFlight = new Map<string, number>();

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
      if (n === "VaultFrozen") return "You paused the spending card. Unpause it to let your agent pay.";
      if (n === "AgentNotActive") return "This agent isn't allowed to use the card (never added, or stopped).";
      if (n === "AgentExpired") return "The card has expired for this agent. Set new limits to renew it.";
      if (n === "ShopNotAllowed") return "This shop isn't on the list of places your agent may buy from.";
      if (n === "OverPaymentCap") return `That's more than your agent may pay at once (your limit is ${usd(args[0])}).`;
      if (n === "OverBudget") return `That's more than your agent has left to spend on this card (${usd(args[0])} left).`;
      if (n === "BadSignature") return "The request didn't come from your agent.";
      if (n === "IntentExpired") return "The request took too long and expired. Try again.";
      if (n === "ShopPaused") return "The shop is paused.";
      if (/exceeds balance/i.test(revert.reason ?? "")) return "There isn't enough money on the card. Add some on the AI agent page.";
      if (n) return n;
      if (revert.reason) return revert.reason;
    }
    if (/exceeds balance/i.test(e.message)) return "There isn't enough money on the card. Add some on the AI agent page.";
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

  // Every answer is logged (the audit trail), and the same order to the same card can't pay twice.
  const key = taskKey(net.chain.id, vault, task);
  const finish = (result: { steps: Step[]; outcome: string; tx?: string; shopId?: string; orderId?: string; requestId?: string }) => {
    inFlight.delete(key);
    const last = result.steps[result.steps.length - 1];
    recordTask({
      at: Date.now(),
      chainId: net.chain.id,
      vault: vault.toLowerCase(),
      key,
      task: task.replace(/\s+/g, " ").trim().slice(0, 300),
      outcome: result.outcome,
      reason: last ? `${last.title}: ${last.detail}` : "",
      tx: result.tx,
      shopId: result.shopId,
      orderId: result.orderId,
    });
    return NextResponse.json(result);
  };
  if (Date.now() - (inFlight.get(key) ?? 0) < 120_000) {
    return NextResponse.json({ steps: [{ title: "Check for duplicates", status: "waiting", detail: "This exact order is already being handled. Wait a moment." }], outcome: "duplicate" });
  }
  const dup = recentDuplicate(key, DUPLICATE_WINDOW_MS);
  if (dup) {
    const mins = Math.max(1, Math.round((Date.now() - dup.at) / 60_000));
    return finish({
      steps: [{ title: "Check for duplicates", status: "blocked", detail: `You sent this exact order ${mins} min ago and it ${dup.outcome === "paid" ? "was paid" : "is waiting for your OK"}. It won't be paid twice. To buy again, change the order or wait 5 minutes.` }],
      outcome: "duplicate",
      tx: dup.tx,
    });
  }
  inFlight.set(key, Date.now());
  const client = createPublicClient({ chain: net.chain, transport: http() });
  const wallet = createWalletClient({ account: submitter, chain: net.chain, transport: http() });

  // 0. Who is paying: the agent's identity must check out in QDay's ERC-8004 registry.
  if (net.chain.id === 44005) {
    try {
      const wallet = await client.readContract({ address: erc8004Aevum.identityRegistry, abi: erc8004IdentityAbi, functionName: "getAgentWallet", args: [erc8004Aevum.tillAgentId] });
      if (wallet.toLowerCase() !== agent.address.toLowerCase()) {
        steps.push({ title: "Check the agent's identity", status: "blocked", detail: `ERC-8004 agent #${erc8004Aevum.tillAgentId} doesn't belong to this agent's key. Nothing was signed.` });
        return finish({ steps, outcome: "blocked" });
      }
      steps.push({ title: "Check the agent's identity", status: "done", detail: `Verified agent #${erc8004Aevum.tillAgentId} in QDay's ERC-8004 registry.` });
    } catch {
      steps.push({ title: "Check the agent's identity", status: "failed", detail: "Couldn't reach the ERC-8004 registry just now. Try again." });
      return finish({ steps, outcome: "failed" });
    }
  }

  // 1. Understand
  const count = await client.readContract({ address: net.registry, abi: tillRegistryAbi, functionName: "shopCount" });
  const shops: ShopInfo[] = [];
  for (let i = 1n; i <= count && i <= 200n; i++) {
    const s = await client.readContract({ address: net.registry, abi: tillRegistryAbi, functionName: "shop", args: [i] });
    shops.push({ id: i, name: s.name, payout: s.payout, active: s.active });
  }
  const { plan, check, source, summary, note } = await analyse(task, shops);
  const reader = source === "ai" ? `Read by AI (${agentModel()})` : "Read with basic rules";

  // 2. Check for tricks first: a scam is a scam even when the request is unclear.
  if (check.verdict === "block") {
    steps.push({ title: "Read the request", status: "done", detail: `${reader}${summary ? `: ${summary}` : "."}${note ? ` ${note}` : ""}` });
    steps.push({ title: "Check for scams", status: "blocked", detail: check.findings.map((f) => f.text).join(" ") });
    return finish({ steps, outcome: "blocked" });
  }
  if (plan.problems.length || !plan.shop || !plan.amount) {
    steps.push({ title: "Read the request", status: "failed", detail: `${plan.problems.join(" ")}${note ? ` ${note}` : ""}` });
    return finish({ steps, outcome: "unclear" });
  }
  steps.push({
    title: "Read the request",
    status: "done",
    detail: `${reader}: pay ${plan.shop.name} (shop #${plan.shop.id}) $${Number(plan.amount).toFixed(2)}.${note ? ` ${note}` : ""}`,
  });
  if (check.verdict === "review") {
    steps.push({ title: "Check for scams", status: "waiting", detail: check.findings.map((f) => f.text).join(" ") });
    return finish({ steps, outcome: "review" });
  }
  steps.push({ title: "Check for scams", status: "done", detail: `Nothing suspicious. The money can only go to ${plan.shop.name}.` });

  // 3. Sign the intent
  const amount = parseUnits(plan.amount, TUSD8_DECIMALS);
  const orderId = newOrderId();
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  const signature = await agent.signTypedData(payIntentTypedData(net.chain.id, vault, { agent: agent.address, shopId: plan.shop.id, orderId, amount, deadline }));
  steps.push({ title: "Ask the spending card to pay", status: "done", detail: "For this shop and this amount only. Your agent never holds your money." });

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
    steps.push({ title: "Check your limits", status: "blocked", detail: vaultReason(e) });
    return finish({ steps, outcome: "refused" });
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
        title: "Check your limits",
        status: "waiting",
        detail: `It's within your weekly limit, but over the amount you want to OK yourself. It's waiting for you on the AI agent page.`,
      });
      return finish({ steps, outcome: "approval", tx: hash, shopId: plan.shop.id.toString(), orderId, requestId });
    }
    steps.push({
      title: "Check your limits and pay",
      status: "done",
      detail: `Paid $${Number(plan.amount).toFixed(2)} to ${plan.shop.name}. It shows in their sales as an AI agent payment.`,
    });
    return finish({ steps, outcome: "paid", tx: hash, shopId: plan.shop.id.toString(), orderId });
  } catch (e) {
    steps.push({ title: "Check your limits", status: "failed", detail: vaultReason(e) });
    return finish({ steps, outcome: "failed" });
  }
}
