import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  http,
  isAddress,
  isHex,
  parseUnits,
  type Address,
  type Hex,
} from "viem";
import { nonceManager, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { agentVaultAbi, erc8004Aevum, erc8004IdentityAbi, isAnvilAccount, payIntentTypedData, tillAbi, tillRegistryAbi, TUSD8_DECIMALS } from "@aevum-kit/aevum";
import { agentAccount, scamCheck } from "@/lib/agent";
import { agentModel, analyse } from "@/lib/agentBrain";
import { defaultNetwork, networkByChainId } from "@/lib/env";
import { newOrderId } from "@/lib/orders";
import { recordTask, taskKey } from "@/lib/agentLog";
import { claimRun, fingerprint, saveRun, type AgentResult, type AgentStep } from "./agentRequests";
import { agentShops } from "./agentShops";

/**
 * POST /api/agent/run { chainId, vault, task }
 * The demo purchasing agent handles one task, step by step, and reports every step:
 *   1. understand the request (which shop, how much)
 *   2. check it for tricks (instructions aimed at the agent, a foreign payment address, hidden text)
 *   3. sign a payment intent for exactly that shop, order and amount
 *   4. the owner's AgentVault checks its rules on-chain and pays, holds for approval, or refuses
 * The agent never holds money and never pays gas: the relayer submits, the vault decides.
 */

type Step = AgentStep;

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

export interface AgentRunInput {
  chainId?: number;
  vault: string;
  task: string;
  requestId: string;
  invoice?: { shopId: string; amount: string };
  /** Where the task came from: the owner's console, or a supplier's bill link. */
  source?: "console" | "inbox";
}
export type AgentRunResult = { status: number; body: AgentResult | { error: string } };

/** The agent's whole pipeline for one task (identity, reading, scam check, signing, the card's rules). */
export async function runAgentTask(input: AgentRunInput): Promise<AgentRunResult> {
  const net = input.chainId === undefined ? defaultNetwork : networkByChainId(Number(input.chainId));
  if (!net?.registry || !net.till) return ({ status: 400, body: { error: "Till isn't set up on this network." } });
  if (typeof input.vault !== "string" || !isAddress(input.vault)) return ({ status: 400, body: { error: "Pick a vault first." } });
  if (typeof input.task !== "string" || !input.task.trim() || input.task.length > 1500) {
    return ({ status: 400, body: { error: "Give the agent a task (up to 1,500 characters)." } });
  }

  const agent = agentAccount();
  const submitter = relayer(net.chain.id);
  if (!agent || !submitter) return ({ status: 503, body: { error: "The demo agent isn't configured on this server." } });

  const vault = input.vault as Address;
  const task = input.task;
  const steps: Step[] = [];

  if (typeof input.requestId !== "string" || !/^[a-zA-Z0-9:_-]{1,100}$/.test(input.requestId)) return { status: 400, body: { error: "Supply a stable request or invoice ID (up to 100 letters, digits, dashes or underscores)." } };
  const key = taskKey(net.chain.id, vault, `${input.source ?? "console"}:${input.invoice?.shopId ?? ""}:${input.requestId}`);
  const claimed = claimRun(key, fingerprint({ task, invoice: input.invoice ?? null }));
  if (claimed.state === "conflict") return { status: 409, body: { error: "This request ID already belongs to another invoice. Use the original details or a new invoice ID." } };
  if (claimed.state === "done") return { status: 200, body: claimed.run.result! };
  if (claimed.state === "busy") return { status: 200, body: { steps: [], outcome: "pending", tx: claimed.run.tx } };
  const run = claimed.run;
  const finish = (result: AgentResult) => {
    run.result = result;
    saveRun(key, run, true);
    const last = result.steps.at(-1);
    recordTask({ at: Date.now(), chainId: net.chain.id, vault: vault.toLowerCase(), key,
      task: task.replace(/\s+/g, " ").trim().slice(0, 300), outcome: result.outcome,
      reason: last ? `${last.title}: ${last.detail}` : "", tx: result.tx,
      shopId: result.shopId, orderId: result.orderId, source: input.source ?? "console" });
    return { status: 200, body: result };
  };
  const pending = (detail: string): AgentRunResult => {
    saveRun(key, run, true);
    recordTask({ at: Date.now(), chainId: net.chain.id, vault, key, task: task.slice(0, 300), outcome: "pending", reason: detail, tx: run.tx, shopId: run.intent?.shopId, orderId: run.intent?.orderId, source: input.source ?? "console" });
    return { status: 200, body: { steps: [{ title: "Confirm payment", status: "waiting", detail }], outcome: "pending", tx: run.tx, shopId: run.intent?.shopId, orderId: run.intent?.orderId } };
  };
  const client = createPublicClient({ chain: net.chain, transport: http() });
  const wallet = createWalletClient({ account: submitter, chain: net.chain, transport: http() });
  try {
    if (!run.intent) {
      // 0. Who is paying: the agent's identity must check out in Till's ERC-8004 agent registry on Aevum.
      if (net.chain.id === 44005) {
        try {
          const wallet = await client.readContract({ address: erc8004Aevum.identityRegistry, abi: erc8004IdentityAbi, functionName: "getAgentWallet", args: [erc8004Aevum.tillAgentId] });
          if (wallet.toLowerCase() !== agent.address.toLowerCase()) {
            steps.push({ title: "Check the agent's identity", status: "blocked", detail: `ERC-8004 agent #${erc8004Aevum.tillAgentId} doesn't belong to this agent's key. Nothing was signed.` });
            return finish({ steps, outcome: "blocked" });
          }
          steps.push({ title: "Check the agent's identity", status: "done", detail: `Verified agent #${erc8004Aevum.tillAgentId} in Till's ERC-8004 agent registry on Aevum.` });
        } catch {
          steps.push({ title: "Check the agent's identity", status: "failed", detail: "Couldn't reach the ERC-8004 registry just now. Try again." });
          return finish({ steps, outcome: "failed" });
        }
      }

      // 1. Understand
      const shops = await agentShops(net, task, input.invoice?.shopId);
      const analysis = await analyse(task, shops);
      let { plan, check } = analysis;
      const { source, summary, note } = analysis;
      if (input.invoice) {
        // Structured supplier fields are the payment instruction. The AI only checks the text for risk.
        plan = { shop: shops.find((s) => s.id.toString() === input.invoice!.shopId), amount: input.invoice.amount, note: task, problems: [] };
        const rules = scamCheck(task, plan);
        const findings = [...check.findings, ...rules.findings];
        check = { findings, verdict: findings.some((f) => f.level === "block") ? "block" : findings.length ? "review" : "pass" };
      }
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

      // Refresh the chosen shop after cached name discovery and before signing.
      const fresh = await client.readContract({ address: net.registry, abi: tillRegistryAbi, functionName: "shop", args: [plan.shop.id] });
      if (!fresh.active) return finish({ steps: [{ title: "Check shop", status: "blocked", detail: "This shop is paused." }], outcome: "refused" });
      const amount = parseUnits(plan.amount, TUSD8_DECIMALS);
      const orderId = newOrderId();
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
      const signature = await agent.signTypedData(payIntentTypedData(net.chain.id, vault, { agent: agent.address, shopId: plan.shop.id, orderId, amount, deadline }));
      const digest = await client.readContract({ address: vault, abi: agentVaultAbi, functionName: "intentDigest", args: [agent.address, plan.shop.id, orderId, amount, deadline] });
      try {
        await client.simulateContract({ account: submitter, address: vault, abi: agentVaultAbi, functionName: "payByAgent", args: [agent.address, plan.shop.id, orderId, amount, deadline, signature] });
      } catch (e) {
        return finish({ steps: [...steps, { title: "Check limits", status: "blocked", detail: vaultReason(e) }], outcome: "refused" });
      }
      run.intent = { agent: agent.address, shopId: plan.shop.id.toString(), amount: amount.toString(), orderId, deadline: deadline.toString(), signature, digest };
      // This write must succeed before any transaction can be broadcast.
      saveRun(key, run);
    }
  const intent = run.intent;
  const shopId = BigInt(intent.shopId);
  const done = (outcome: "paid" | "approval", requestId?: string) => finish({
    steps: [...steps, { title: outcome === "paid" ? "Payment confirmed" : "Waiting for your OK", status: outcome === "paid" ? "done" : "waiting", detail: outcome === "paid" ? "This invoice is paid. It will not be paid again on retry." : "Approve or decline this payment on the spending card page." }],
    outcome, tx: run.tx, shopId: intent.shopId, orderId: intent.orderId, requestId,
  });
  async function reconcile(): Promise<AgentRunResult | undefined> {
    const payment = await client.readContract({ address: net!.till!, abi: tillAbi, functionName: "paymentOf", args: [shopId, intent.orderId] });
    if (payment.payer.toLowerCase() === vault.toLowerCase() && payment.amount === BigInt(intent.amount)) return done("paid");
    const used = await client.readContract({ address: vault, abi: agentVaultAbi, functionName: "intentUsed", args: [intent.digest] });
    if (used) {
      const count = await client.readContract({ address: vault, abi: agentVaultAbi, functionName: "requestCount" });
      for (let i = count; i > 0n; i--) {
        const r = await client.readContract({ address: vault, abi: agentVaultAbi, functionName: "request", args: [i - 1n] });
        if (r.orderId === intent.orderId && r.shopId === shopId) {
          if (r.status === 3) return finish({ steps: [{ title: "Owner declined", status: "blocked", detail: "The owner declined this invoice." }], outcome: "refused", shopId: intent.shopId, orderId: intent.orderId });
          return done("approval", (i - 1n).toString());
        }
      }
      return pending("The signed instruction was used. Checking its on-chain result; do not create a new invoice.");
    }
  }
  const existing = await reconcile();
  if (existing) return existing;
  if (run.tx) {
    const receipt = await client.getTransactionReceipt({ hash: run.tx }).catch(() => null);
    if (!receipt) return pending("The transaction is still pending. Retry this same request to check its status.");
    if (receipt.status === "success") return (await reconcile()) ?? pending("Confirming the on-chain result.");
    // A confirmed revert cannot have paid. Retry the exact same signed intent only.
    delete run.tx;
    saveRun(key, run);
  }
  if (BigInt(intent.deadline) < (await client.getBlock()).timestamp) return finish({ steps: [{ title: "Payment expired", status: "blocked", detail: "This saved instruction expired without payment. Create a new request if you still want to pay." }], outcome: "refused", shopId: intent.shopId, orderId: intent.orderId });
  const call = { account: submitter, address: vault, abi: agentVaultAbi, functionName: "payByAgent",
    args: [intent.agent, shopId, intent.orderId, BigInt(intent.amount), BigInt(intent.deadline), intent.signature] } as const;
  try { await client.simulateContract(call); }
  catch (e) {
    const recovered = await reconcile();
    return recovered ?? pending(`This invoice has not been confirmed: ${vaultReason(e)}. Retry the same invoice after resolving the issue.`);
  }
  run.tx = await wallet.writeContract({ ...call, type: "legacy" });
  saveRun(key, run);
  await client.waitForTransactionReceipt({ hash: run.tx });
  return (await reconcile()) ?? pending("Waiting for confirmation. Retry this same request to check again.");
  } catch (e) {
    if (run.intent) return pending("Confirmation is unavailable. Your saved payment instruction will be reused when you retry; do not create a replacement invoice.");
    steps.push({ title: "Read request", status: "failed", detail: vaultReason(e) });
    // Before signing, transient failures can safely be retried under the same request ID.
    saveRun(key, run, true);
    return { status: 503, body: { steps, outcome: "failed" } };
  }
}
