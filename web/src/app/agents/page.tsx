"use client";

import { LoginButton } from "@/components/LoginButton";
import { addressUrl, agentVaultAbi, agentVaultFactoryAbi, erc20Abi, TUSD8_ADDRESS, tusd8Domain } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatUnits, isAddress, parseAbi, parseSignature, parseUnits, type Address } from "viem";
import { useAccount, useConfig, useReadContract, useReadContracts } from "wagmi";
import { readContract, signTypedData, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { explain } from "@/lib/errors";
import { money, orderLabel, short } from "@/lib/money";
import { useNetwork } from "@/lib/network";
import { useShops } from "@/lib/shops";

const DAY = 86_400;
const permitAbi = parseAbi(["function nonces(address owner) view returns (uint256)"]);
const PERMIT_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

type Policy = { active: boolean; anyShop: boolean; validUntil: bigint; periodSeconds: bigint; maxPerPayment: bigint; budgetPerPeriod: bigint; approvalAbove: bigint };
type Req = { agent: Address; createdAt: bigint; status: number; shopId: bigint; orderId: `0x${string}`; amount: bigint };

export default function AgentsPage() {
  const { net } = useNetwork();
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;
  const { shops } = useShops();

  const vaults = useReadContract({
    address: net.vaultFactory,
    abi: agentVaultFactoryAbi,
    functionName: "vaultsOf",
    args: address ? [address] : undefined,
    chainId: net.chain.id,
    query: { enabled: Boolean(net.vaultFactory && address) },
  });
  const list = vaults.data as readonly Address[] | undefined;
  const vault = list && list.length ? list[list.length - 1] : undefined;

  const demoAgent = useQuery({
    queryKey: ["demo-agent"],
    queryFn: async () => ((await (await fetch("/api/agent")).json()) as { address: Address | null }).address,
  });
  const [agentInput, setAgentInput] = useState("");
  useEffect(() => {
    if (demoAgent.data && !agentInput) setAgentInput(demoAgent.data);
  }, [demoAgent.data, agentInput]);
  const agent = isAddress(agentInput) ? (agentInput as Address) : undefined;

  const state = useReadContracts({
    contracts: vault
      ? [
          { address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [vault], chainId: net.chain.id },
          { address: vault, abi: agentVaultAbi, functionName: "frozen", chainId: net.chain.id },
          { address: vault, abi: agentVaultAbi, functionName: "requestCount", chainId: net.chain.id },
          ...(agent
            ? [
                { address: vault, abi: agentVaultAbi, functionName: "policyOf", args: [agent], chainId: net.chain.id },
                { address: vault, abi: agentVaultAbi, functionName: "remainingBudget", args: [agent], chainId: net.chain.id },
              ]
            : []),
        ]
      : ([] as unknown[]),
    query: { enabled: Boolean(vault), refetchInterval: 5000 },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  const balance = state.data?.[0]?.result as bigint | undefined;
  const frozen = state.data?.[1]?.result as boolean | undefined;
  const requestCount = Number((state.data?.[2]?.result as bigint | undefined) ?? 0n);
  const policy = state.data?.[3]?.result as Policy | undefined;
  const remaining = state.data?.[4]?.result as bigint | undefined;

  const requests = useReadContracts({
    contracts: vault
      ? Array.from({ length: requestCount }, (_, i) => ({ address: vault, abi: agentVaultAbi, functionName: "request" as const, args: [BigInt(i)] as const, chainId: net.chain.id }))
      : [],
    query: { enabled: Boolean(vault) && requestCount > 0, refetchInterval: 5000 },
  });
  const pending = (requests.data ?? []).map((r, i) => ({ id: BigInt(i), r: r.result as Req | undefined })).filter((x) => x.r?.status === 1);

  const [budget, setBudget] = useState("5");
  const [cap, setCap] = useState("2");
  const [approveAbove, setApproveAbove] = useState("1");
  const [days, setDays] = useState("30");
  const [allowed, setAllowed] = useState<Record<string, boolean>>({});
  const [fund, setFund] = useState("1");
  const myBalanceRead = useReadContract({
    address: TUSD8_ADDRESS,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: net.chain.id,
    query: { enabled: Boolean(address), refetchInterval: 10_000 },
  });
  const myBalance = myBalanceRead.data as bigint | undefined;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Which shops this agent may pay, as saved in the vault.
  const allowedReads = useReadContracts({
    contracts:
      vault && agent
        ? shops.map((s) => ({ address: vault, abi: agentVaultAbi, functionName: "allowedShop" as const, args: [agent, s.id] as const, chainId: net.chain.id }))
        : [],
    query: { enabled: Boolean(vault && agent && shops.length) },
  });

  // Fill the form with the rules saved on-chain, once per agent (and again after each save),
  // so the boxes show what the vault enforces rather than defaults.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!agent || !policy || !allowedReads.data) return;
    const key = `${agent}:${policy.validUntil}:${policy.budgetPerPeriod}:${policy.maxPerPayment}:${policy.approvalAbove}:${allowedReads.data.map((r) => String(r.result)).join()}`;
    if (key === loadedFor) return;
    setLoadedFor(key);
    if (!policy.active) return;
    setBudget(formatUnits(policy.budgetPerPeriod, 6));
    setCap(formatUnits(policy.maxPerPayment, 6));
    setApproveAbove(formatUnits(policy.approvalAbove, 6));
    setDays(String(Math.max(1, Math.ceil((Number(policy.validUntil) - Date.now() / 1000) / DAY))));
    setAllowed(Object.fromEntries(shops.map((s, i) => [s.id.toString(), allowedReads.data![i]?.result === true])));
  }, [agent, policy, allowedReads.data, shops, loadedFor]);

  async function send(label: string, write: () => Promise<`0x${string}`>) {
    setBusy(label);
    setError(null);
    try {
      const hash = await write();
      await waitForTransactionReceipt(config, { hash, chainId: net.chain.id });
      void vaults.refetch();
      void state.refetch();
      void requests.refetch();
      void allowedReads.refetch();
      void myBalanceRead.refetch();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(null);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = (args: any) => writeContract(config, { ...args, chainId: net.chain.id, type: "legacy" });

  function buildRules() {
    const shopIds = Object.entries(allowed)
      .filter(([, on]) => on)
      .map(([id]) => BigInt(id));
    const policy = {
      active: true,
      anyShop: shopIds.length === 0,
      validUntil: BigInt(Math.floor(Date.now() / 1000) + Number(days || "30") * DAY),
      periodSeconds: BigInt(7 * DAY),
      maxPerPayment: parseUnits(cap || "0", 6),
      budgetPerPeriod: parseUnits(budget || "0", 6),
      approvalAbove: parseUnits(approveAbove || "0", 6),
    };
    return { policy, shopIds };
  }

  function saveRules() {
    if (!vault || !agent) return;
    const { policy, shopIds } = buildRules();
    void send("rules", () => w({ address: vault, abi: agentVaultAbi, functionName: "setAgent", args: [agent, policy, shopIds] }));
  }

  /** Open the vault, give the agent its rules and move money in: one signature and one transaction. */
  function setUp() {
    if (!agent || !address || !net.vaultFactory) return;
    const { policy, shopIds } = buildRules();
    if (policy.maxPerPayment > policy.budgetPerPeriod) {
      setError("Max per payment can't be more than the weekly budget.");
      return;
    }
    const amount = parseUnits(fund || "0", 6);
    if (myBalance !== undefined && amount > myBalance) {
      setError(`You have $${money(myBalance)} in your wallet. Start with less.`);
      return;
    }
    const factory = net.vaultFactory;
    void send("setup", async () => {
      let v = 0;
      let r: `0x${string}` = `0x${"0".repeat(64)}`;
      let sg: `0x${string}` = r;
      let deadline = 0n;
      if (amount > 0n) {
        // A permit signature lets the vault factory move the money in the same transaction.
        deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
        const nonce = await readContract(config, { address: TUSD8_ADDRESS, abi: permitAbi, functionName: "nonces", args: [address], chainId: net.chain.id });
        const signature = await signTypedData(config, {
          account: address,
          domain: tusd8Domain(net.chain.id, TUSD8_ADDRESS),
          types: PERMIT_TYPES,
          primaryType: "Permit",
          message: { owner: address, spender: factory, value: amount, nonce, deadline },
        });
        const parts = parseSignature(signature);
        v = Number(parts.v ?? BigInt(27 + (parts.yParity ?? 0)));
        r = parts.r;
        sg = parts.s;
      }
      return w({ address: factory, abi: agentVaultFactoryAbi, functionName: "createVaultWithAgent", args: [agent, policy, shopIds, amount, deadline, v, r, sg] });
    });
  }

  const ruleFields = (
    <>
            <div className="grid-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
              <label className="field">
                <span>Weekly budget ($)</span>
                <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
              </label>
              <label className="field">
                <span>Max per payment ($)</span>
                <input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
              </label>
              <label className="field">
                <span>Ask me above ($)</span>
                <input inputMode="decimal" value={approveAbove} onChange={(e) => setApproveAbove(e.target.value)} />
              </label>
              <label className="field">
                <span>Key works for (days)</span>
                <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
              </label>
            </div>
            <div className="field">
              <span>Shops it may pay (tick none to allow any registered shop)</span>
              <div className="row" style={{ gap: 8 }}>
                {shops.map((s) => (
                  <label key={s.id.toString()} className="chip-check">
                    <input type="checkbox" checked={Boolean(allowed[s.id.toString()])} onChange={(e) => setAllowed({ ...allowed, [s.id.toString()]: e.target.checked })} />
                    {s.name} <span className="fine">#{s.id.toString()}</span>
                  </label>
                ))}
              </div>
            </div>
    </>
  );

  if (!isConnected) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 560, margin: "48px auto" }}>
          <h1>AI agents</h1>
          <p className="lede">Give an AI agent money to buy with, inside rules it can&apos;t break. Log in to start.</p>
          <LoginButton big />
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">AI agents</p>
          <h1>Let an agent buy for you, safely</h1>
          <p className="lede">
            Your agent gets a limited key, not your wallet. The vault enforces its budget, its allowed shops and its expiry on-chain, and asks you before any big payment.
          </p>
        </div>
        {vault && (
          <Link className="btn ghost" href="/agents/console">
            Open agent console →
          </Link>
        )}
      </div>

      {!vault ? (
        <section className="card stack" style={{ maxWidth: 640, marginTop: 24 }}>
          <h2>Set up your AI agent</h2>
          <p className="fine">
            Choose how much it may spend and where. You can change any of this later, freeze it, or take the money back at any time.
          </p>
          <label className="field">
            <span>Agent{demoAgent.data && agent?.toLowerCase() === demoAgent.data.toLowerCase() ? " (Till's demo purchasing agent)" : ""}</span>
            <input value={agentInput} onChange={(e) => setAgentInput(e.target.value.trim())} placeholder="0x…" />
          </label>
          {ruleFields}
          <label className="field">
            <span>Money to start with ($){myBalance !== undefined ? ` · you have $${money(myBalance)}` : ""}</span>
            <input inputMode="decimal" value={fund} onChange={(e) => setFund(e.target.value.replace(/[^\d.]/g, ""))} />
          </label>
          <button type="button" className="btn big block" disabled={!onChain || !agent || Boolean(busy) || !net.vaultFactory} onClick={setUp}>
            {busy === "setup" ? "Setting up…" : "Set up agent"}
          </button>
        </section>
      ) : (
        <div className="row" style={{ marginTop: 24 }}>
          <section className="card stack" style={{ flex: "1 1 340px" }} aria-label="Vault">
            <div className="row-between">
              <h2>Vault</h2>
              <span className={`status-pill ${frozen ? "warn" : "good"}`}>{frozen ? "Frozen" : "Active"}</span>
            </div>
            <div style={{ fontSize: 40, fontWeight: 700 }}>${balance !== undefined ? money(balance) : "…"}</div>
            <p className="fine">
              {net.hasExplorer ? (
                <a href={addressUrl(vault)} target="_blank" rel="noreferrer">
                  {short(vault)}
                </a>
              ) : (
                short(vault)
              )}{" "}
              · money your agents may spend
            </p>
            <div className="row" style={{ gap: 8 }}>
              <input className="inline-input" inputMode="decimal" aria-label="Amount" value={fund} onChange={(e) => setFund(e.target.value.replace(/[^\d.]/g, ""))} />
              <button
                type="button"
                className="btn small"
                disabled={Boolean(busy) || !fund}
                onClick={() => void send("fund", () => w({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "transfer", args: [vault, parseUnits(fund, 6)] }))}
              >
                {busy === "fund" ? "Adding…" : "Add money"}
              </button>
              <button
                type="button"
                className="btn small ghost"
                disabled={Boolean(busy) || !fund || !address}
                onClick={() => void send("withdraw", () => w({ address: vault, abi: agentVaultAbi, functionName: "withdraw", args: [address, parseUnits(fund, 6)] }))}
              >
                {busy === "withdraw" ? "Taking out…" : "Take out"}
              </button>
            </div>
            <button
              type="button"
              className={`btn block ${frozen ? "" : "warn"}`}
              disabled={Boolean(busy)}
              onClick={() => void send("freeze", () => w({ address: vault, abi: agentVaultAbi, functionName: "setFrozen", args: [!frozen] }))}
            >
              {busy === "freeze" ? "Saving…" : frozen ? "Unfreeze vault" : "Freeze vault: stop every agent now"}
            </button>

            <h2 style={{ marginTop: 8 }}>Waiting for your approval</h2>
            {pending.length === 0 ? (
              <p className="fine">Nothing waiting. Payments above your approval limit appear here.</p>
            ) : (
              pending.map(({ id, r }) => (
                <div key={id.toString()} className="shop-row">
                  <div className="row-between">
                    <span>
                      <strong>${money(r!.amount)}</strong> to {shops.find((s) => s.id === r!.shopId)?.name ?? `shop #${r!.shopId}`} · {orderLabel(r!.orderId)}
                    </span>
                    <span style={{ display: "flex", gap: 8 }}>
                      <button type="button" className="btn small" disabled={Boolean(busy)} onClick={() => void send(`ok-${id}`, () => w({ address: vault, abi: agentVaultAbi, functionName: "approve", args: [id] }))}>
                        {busy === `ok-${id}` ? "Paying…" : "Approve"}
                      </button>
                      <button type="button" className="btn small ghost" disabled={Boolean(busy)} onClick={() => void send(`no-${id}`, () => w({ address: vault, abi: agentVaultAbi, functionName: "reject", args: [id] }))}>
                        Reject
                      </button>
                    </span>
                  </div>
                  <p className="fine">Requested by agent {short(r!.agent)}</p>
                </div>
              ))
            )}
          </section>

          <section className="card stack" style={{ flex: "1.3 1 420px" }} aria-label="Agent rules">
            <h2>Agent rules</h2>
            <p className="fine">These boxes show the rules saved in your vault. Change any of them and click Update rules.</p>
            <label className="field">
              <span>Agent address{demoAgent.data && agent?.toLowerCase() === demoAgent.data.toLowerCase() ? " (Till's demo purchasing agent)" : ""}</span>
              <input value={agentInput} onChange={(e) => setAgentInput(e.target.value.trim())} placeholder="0x…" />
            </label>
            {policy?.active ? (
              <div className="notice good" role="status">
                <strong>
                  Key active · ${remaining !== undefined ? money(remaining) : "…"} of ${money(policy.budgetPerPeriod)} left this week
                </strong>
                <span>
                  Up to ${money(policy.maxPerPayment)} a payment · you approve anything over ${money(policy.approvalAbove)} · {policy.anyShop ? "any shop" : "listed shops only"} · works until{" "}
                  {new Date(Number(policy.validUntil) * 1000).toLocaleDateString("en-US")}
                </span>
              </div>
            ) : (
              agent && <p className="fine">This agent has no key yet. Set its rules and give it one.</p>
            )}
            {ruleFields}
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn big" style={{ flex: 1 }} disabled={!agent || Boolean(busy)} onClick={saveRules}>
                {busy === "rules" ? "Saving…" : policy?.active ? "Update rules" : "Give agent a key"}
              </button>
              {policy?.active && agent && (
                <button type="button" className="btn big ghost" disabled={Boolean(busy)} onClick={() => void send("revoke", () => w({ address: vault, abi: agentVaultAbi, functionName: "revokeAgent", args: [agent] }))}>
                  {busy === "revoke" ? "Revoking…" : "Revoke key"}
                </button>
              )}
            </div>
          </section>
        </div>
      )}
      {error && (
        <div className="notice bad" role="alert" style={{ marginTop: 16 }}>
          <strong>That didn&apos;t work</strong>
          <span>{error}</span>
        </div>
      )}
    </main>
  );
}
