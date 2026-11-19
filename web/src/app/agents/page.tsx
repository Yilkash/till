"use client";

import { LoginButton } from "@/components/LoginButton";
import { addressUrl, agentVaultAbi, agentVaultFactoryAbi, erc20Abi, TUSD8_ADDRESS, tusd8Domain } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpFromLine, BadgeCheck, Ban, Nfc, Sparkles, Check, CircleHelp, CopyX, Hourglass, Pause, Play, ShieldX, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { formatUnits, isAddress, parseAbi, parseSignature, parseUnits, type Address } from "viem";
import { useAccount, useConfig, useReadContract, useReadContracts } from "wagmi";
import { readContract, signTypedData, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { explain } from "@/lib/errors";
import { money, orderLabel, short } from "@/lib/money";
import { useNetwork } from "@/lib/network";
import { useMyVault } from "@/lib/vault";
import { useShops } from "@/lib/shops";

const DAY = 86_400;
/** A one-time card's budget period: longer than any expiry, so the budget never refills. */
const ONCE_PERIOD = 400 * DAY;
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

  const vaults = useMyVault();
  const vault = vaults.vault;

  const demoAgent = useQuery({
    queryKey: ["demo-agent"],
    queryFn: async () => ((await (await fetch("/api/agent")).json()) as { address: Address | null }).address,
  });
  const identity = useQuery({
    queryKey: ["demo-agent-identity"],
    queryFn: async () => ((await (await fetch("/api/agent")).json()) as { erc8004?: { registry: string; agentId: string; verified: boolean } }).erc8004 ?? null,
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
  // "ongoing": weekly budget. "once": one purchase at one shop, up to one amount, for a few hours.
  const [mode, setMode] = useState<"ongoing" | "once">("ongoing");
  const [onceShop, setOnceShop] = useState("");
  const [onceAmount, setOnceAmount] = useState("1");
  const [onceHours, setOnceHours] = useState("24");
  const [allowed, setAllowed] = useState<Record<string, boolean>>({});
  const [fund, setFund] = useState("1");
  const [moneyMode, setMoneyMode] = useState<"add" | "take" | null>(null);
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
    if (policy.periodSeconds >= ONCE_PERIOD) {
      setMode("once");
      setOnceAmount(formatUnits(policy.maxPerPayment, 6));
      setOnceShop(shops.find((s, i) => allowedReads.data![i]?.result === true)?.id.toString() ?? "");
      setOnceHours(String(Math.max(1, Math.ceil((Number(policy.validUntil) - Date.now() / 1000) / 3600))));
      return;
    }
    setMode("ongoing");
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
    if (mode === "once") {
      // One purchase: budget = cap = the amount, one shop, expires in hours, never refills before then.
      const amount = parseUnits(onceAmount || "0", 6);
      return {
        policy: {
          active: true,
          anyShop: false,
          validUntil: BigInt(Math.floor(Date.now() / 1000) + Math.max(1, Number(onceHours || "24")) * 3600),
          periodSeconds: BigInt(ONCE_PERIOD),
          maxPerPayment: amount,
          budgetPerPeriod: amount,
          approvalAbove: amount,
        },
        shopIds: onceShop ? [BigInt(onceShop)] : [],
      };
    }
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
    if (mode === "once" && !onceShop) {
      setError("Pick the shop for the one-time card.");
      return;
    }
    const { policy, shopIds } = buildRules();
    void send("rules", () => w({ address: vault, abi: agentVaultAbi, functionName: "setAgent", args: [agent, policy, shopIds] }));
  }

  /** Open the vault, give the agent its rules and move money in: one signature and one transaction. */
  function setUp() {
    if (!agent || !address || !net.vaultFactory) return;
    if (mode === "once" && !onceShop) {
      setError("Pick the shop for the one-time card.");
      return;
    }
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

  const allowedNames = shops.filter((s) => allowed[s.id.toString()]).map((s) => s.name);

  const ruleFields = (
    <>
      <div className="segmented" role="radiogroup" aria-label="Card type">
        <button type="button" role="radio" aria-checked={mode === "ongoing"} onClick={() => setMode("ongoing")}>
          Ongoing card
        </button>
        <button type="button" role="radio" aria-checked={mode === "once"} onClick={() => setMode("once")}>
          One-time card
        </button>
      </div>
      {mode === "once" ? (
        <>
          <div className="grid-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
            <label className="field">
              <span>Up to</span>
              <span className="money-input">
                <input inputMode="decimal" value={onceAmount} onChange={(e) => setOnceAmount(e.target.value.replace(/[^\d.]/g, ""))} />
              </span>
              <span className="help">One purchase</span>
            </label>
            <label className="field">
              <span>Works for (hours)</span>
              <input inputMode="numeric" value={onceHours} onChange={(e) => setOnceHours(e.target.value.replace(/\D/g, ""))} />
            </label>
          </div>
          <div className="field">
            <span>At this shop only</span>
            <div className="row" style={{ gap: 8 }}>
              {shops.map((x) => (
                <label key={x.id.toString()} className="chip-check">
                  <input type="radio" name="once-shop" checked={onceShop === x.id.toString()} onChange={() => setOnceShop(x.id.toString())} />
                  {x.name}
                </label>
              ))}
            </div>
          </div>
          <p className="fine">Your agent can spend up to this amount at this shop, once. When it&apos;s spent or the time runs out, the card stops working. Enforced on-chain.</p>
        </>
      ) : (
      <>
      <div className="grid-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
        <label className="field">
          <span>Weekly spending limit</span>
          <span className="money-input">
            <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </span>
          <span className="help">Per week</span>
        </label>
        <label className="field">
          <span>Most it can pay at once</span>
          <span className="money-input">
            <input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
          </span>
          <span className="help">Per bill</span>
        </label>
        <label className="field">
          <span>Ask me before paying over</span>
          <span className="money-input">
            <input inputMode="decimal" value={approveAbove} onChange={(e) => setApproveAbove(e.target.value)} />
          </span>
          <span className="help">Needs your OK above this</span>
        </label>
        <label className="field">
          <span>Card works for (days)</span>
          <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
      </div>
      <div className="field">
        <span>
          Where it can buy <span className="hint">(none = any shop)</span>
        </span>
        <div className="row" style={{ gap: 8 }}>
          {shops.map((s) => (
            <label key={s.id.toString()} className="chip-check">
              <input type="checkbox" checked={Boolean(allowed[s.id.toString()])} onChange={(e) => setAllowed({ ...allowed, [s.id.toString()]: e.target.checked })} />
              {s.name}
            </label>
          ))}
        </div>
      </div>
      </>
      )}
    </>
  );

  const agentField = (
    <details className="more">
      <summary>Which agent{demoAgent.data && agent?.toLowerCase() === demoAgent.data.toLowerCase() ? ": Till's demo shopping agent" : ""}</summary>
      <label className="field">
        <span>
          Agent ID <span className="hint">(the address your AI agent signs with)</span>
        </span>
        <input className="mono" value={agentInput} onChange={(e) => setAgentInput(e.target.value.trim())} placeholder="0x…" />
      </label>
    </details>
  );

  if (!isConnected) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 560, margin: "48px auto" }}>
          <h1>Your AI agent</h1>
          <p className="lede">Let an AI agent restock for you, with a spending card that has limits you set. Log in to start.</p>
          <LoginButton big />
        </div>
      </main>
    );
  }

  const spentPct = policy?.active && remaining !== undefined && policy.budgetPerPeriod > 0n ? Number((remaining * 100n) / policy.budgetPerPeriod) : 0;

  return (
    <main className="shell agent-page">
      <div className="page-head no-rule">
        <div>
          <p className="eyebrow">AI agent</p>
          <h1>{vault ? "Your agent's card" : "Give your AI agent a spending card"}</h1>
          {identity.data?.verified && (
            <a
              className="verified"
              href={`https://explorer-test.qday.info/token/${identity.data.registry}/instance/${identity.data.agentId}`}
              target="_blank"
              rel="noreferrer"
              title="Registered in QDay's ERC-8004 agent identity registry"
            >
              <BadgeCheck size={16} aria-hidden /> Verified agent #{identity.data.agentId} · ERC-8004
            </a>
          )}
        </div>
        {vault && (
          <Link className="btn" href="/agents/console">
            <Sparkles size={18} aria-hidden /> Give it a task
          </Link>
        )}
      </div>

      {!vault ? (
        <section className="card stack" style={{ maxWidth: 680 }}>
          <h2>Set the limits</h2>
          {ruleFields}
          <label className="field">
            <span>
              Put on the card now <span className="hint">{myBalance !== undefined ? `(you have $${money(myBalance)})` : ""}</span>
            </span>
            <span className="money-input">
              <input inputMode="decimal" value={fund} onChange={(e) => setFund(e.target.value.replace(/[^\d.]/g, ""))} />
            </span>
          </label>
          <button type="button" className="btn big block" disabled={!onChain || !agent || Boolean(busy) || !net.vaultFactory} onClick={setUp}>
            {busy === "setup" ? "Creating the card…" : "Create spending card"}
          </button>
        </section>
      ) : (
        <div className="row card-cols">
          <section className="stack" style={{ flex: "1 1 360px" }} aria-label="Spending card">
            <div className={`agent-card${frozen ? " frozen" : ""}`} aria-label="Agent card">
              <div className="ac-top">
                <span className="ac-brand">
                  <i>T</i>Till.
                </span>
                <span className="ac-kind">{frozen ? "PAUSED" : policy?.active && policy.periodSeconds >= ONCE_PERIOD ? "ONE-TIME CARD" : "AGENT CARD"}</span>
              </div>
              <div className="ac-number">••••&nbsp; ••••&nbsp; ••••&nbsp; {vault.slice(-4).toUpperCase()}</div>
              <div className="ac-mid">
                <div className="ac-field">
                  <span>WORKS UNTIL</span>
                  <strong>
                    {policy?.active
                      ? new Date(Number(policy.validUntil) * 1000).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit" })
                      : "--/--"}
                  </strong>
                </div>
                <div className="ac-field">
                  <span>AGENT</span>
                  <strong>#{identity.data?.agentId ?? "—"}</strong>
                </div>
              </div>
              <div className="ac-bottom">
                <div className="ac-field">
                  <span>CARDHOLDER</span>
                  <strong>Till Shopping Agent</strong>
                </div>
                <Nfc className="ac-nfc" size={30} strokeWidth={1.6} aria-hidden />
              </div>
            </div>

            <div className="ac-actions">
              <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => setMoneyMode(moneyMode === "add" ? null : "add")}>
                <ArrowDownToLine size={16} aria-hidden /> Add money
              </button>
              <button type="button" className="btn ghost" disabled={Boolean(busy)} onClick={() => setMoneyMode(moneyMode === "take" ? null : "take")}>
                <ArrowUpFromLine size={16} aria-hidden /> Take back
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={Boolean(busy)}
                onClick={() => void send("freeze", () => w({ address: vault, abi: agentVaultAbi, functionName: "setFrozen", args: [!frozen] }))}
              >
                {frozen ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />} {busy === "freeze" ? "Saving…" : frozen ? "Unpause" : "Pause"}
              </button>
            </div>

            {moneyMode && (
              <div className="card money-row">
                <span className="money-input">
                  <input className="field-input" inputMode="decimal" aria-label="Amount" autoFocus value={fund} onChange={(e) => setFund(e.target.value.replace(/[^\d.]/g, ""))} />
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={Boolean(busy) || !(Number(fund) > 0) || (moneyMode === "take" && !address)}
                  onClick={() =>
                    void send(moneyMode === "add" ? "fund" : "withdraw", () =>
                      moneyMode === "add"
                        ? w({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "transfer", args: [vault, parseUnits(fund, 6)] })
                        : w({ address: vault, abi: agentVaultAbi, functionName: "withdraw", args: [address, parseUnits(fund, 6)] }),
                    ).then(() => setMoneyMode(null))
                  }
                >
                  {busy === "fund" ? "Adding…" : busy === "withdraw" ? "Taking back…" : moneyMode === "add" ? "Add to card" : "Take back"}
                </button>
                <button type="button" className="btn ghost" onClick={() => setMoneyMode(null)}>
                  Cancel
                </button>
              </div>
            )}

            <div className="card ac-balance">
              <span className="fine">{policy?.active && policy.periodSeconds >= ONCE_PERIOD ? "Left on this one-time card" : "Left to spend this week"}</span>
              <strong className="money-big">${policy?.active && remaining !== undefined ? money(remaining) : "0.00"}</strong>
              {policy?.active && (
                <div className="progress" style={{ marginTop: 8 }} aria-hidden="true">
                  <span style={{ width: `${spentPct}%` }} />
                </div>
              )}
              <span className="fine" style={{ marginTop: 6 }}>
                On the card: ${balance !== undefined ? money(balance) : "…"}
                {myBalance !== undefined ? ` · in your wallet: $${money(myBalance)}` : ""}
              </span>
            </div>

            {pending.length > 0 && (
            <div className="card stack">
              <h2>Waiting for your OK</h2>
              {(
                pending.map(({ id, r }) => (
                  <div key={id.toString()} className="shop-row">
                    <div className="row-between">
                      <span>
                        <strong>${money(r!.amount)}</strong> to {shops.find((s) => s.id === r!.shopId)?.name ?? `shop #${r!.shopId}`}
                        <span className="fine"> · {orderLabel(r!.orderId)}</span>
                      </span>
                      <span style={{ display: "flex", gap: 8 }}>
                        <button type="button" className="btn small" disabled={Boolean(busy)} onClick={() => void send(`ok-${id}`, () => w({ address: vault, abi: agentVaultAbi, functionName: "approve", args: [id] }))}>
                          {busy === `ok-${id}` ? "Paying…" : "Approve"}
                        </button>
                        <button type="button" className="btn small ghost" disabled={Boolean(busy)} onClick={() => void send(`no-${id}`, () => w({ address: vault, abi: agentVaultAbi, functionName: "reject", args: [id] }))}>
                          Decline
                        </button>
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
            )}
          </section>

          <div className="stack right-col" style={{ flex: "1.2 1 420px" }}>
          <section className="card stack" aria-label="Limits">
            <h2>Limits</h2>
            {policy?.active && policy.periodSeconds >= ONCE_PERIOD ? (
              <div className="rule-list">
                <div>
                  <span>One-time card</span>
                  <strong>{remaining === 0n ? "Used" : "Ready"}</strong>
                </div>
                <div>
                  <span>Up to</span>
                  <strong>${money(policy.maxPerPayment)}</strong>
                </div>
                <div>
                  <span>At</span>
                  <strong style={{ fontSize: 15 }}>{allowedNames.join(", ") || "One shop"}</strong>
                </div>
                <div>
                  <span>Until</span>
                  <strong style={{ fontSize: 15 }}>{new Date(Number(policy.validUntil) * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</strong>
                </div>
              </div>
            ) : policy?.active ? (
              <div className="rule-list">
                <div>
                  <span>Each week</span>
                  <strong>${money(policy.budgetPerPeriod)}</strong>
                </div>
                <div>
                  <span>Most at once</span>
                  <strong>${money(policy.maxPerPayment)}</strong>
                </div>
                <div>
                  <span>Asks you over</span>
                  <strong>${money(policy.approvalAbove)}</strong>
                </div>
                <div>
                  <span>Where</span>
                  <strong style={{ fontSize: 15 }}>{policy.anyShop ? "Any shop" : allowedNames.join(", ") || "Picked shops"}</strong>
                </div>
              </div>
            ) : (
              <p className="notice warn">Your agent can&apos;t use this card yet. Set its limits below.</p>
            )}
            <details className="more" open={!policy?.active}>
              <summary>Change the limits</summary>
              <div className="stack">
                {ruleFields}
                {agentField}
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn big" style={{ flex: 1 }} disabled={!agent || Boolean(busy)} onClick={saveRules}>
                    {busy === "rules" ? "Saving…" : policy?.active ? "Save limits" : "Turn on the card"}
                  </button>
                  {policy?.active && agent && (
                    <button type="button" className="btn big danger" disabled={Boolean(busy)} onClick={() => void send("revoke", () => w({ address: vault, abi: agentVaultAbi, functionName: "revokeAgent", args: [agent] }))}>
                      {busy === "revoke" ? "Stopping…" : "Stop this agent"}
                    </button>
                  )}
                </div>
              </div>
            </details>
          </section>
          {vault && <BillLink chainId={net.chain.id} vault={vault} />}
          </div>
        </div>
      )}
      {vault && <AgentActivity chainId={net.chain.id} vault={vault} shopName={(id) => shops.find((x) => x.id.toString() === id)?.name ?? `shop #${id}`} />}
      {error && (
        <div className="notice bad" role="alert">
          <strong>That didn&apos;t work</strong>
          <span>{error}</span>
        </div>
      )}
    </main>
  );
}

type HistoryEntry =
  | { kind: "task"; at: number; task: string; outcome: string; reason: string; tx?: string; shopId?: string; orderId?: string; source?: string }
  | { kind: "chain"; at: number | null; event: string; tx: string; args: Record<string, string | boolean> };

const OUTCOME: Record<string, { label: string; cls: string; icon: ReactNode }> = {
  paid: { label: "Paid", cls: "ok", icon: <Check size={16} strokeWidth={2.5} /> },
  approval: { label: "Waiting for your OK", cls: "warn", icon: <Hourglass size={15} /> },
  refused: { label: "Stopped by your limits", cls: "bad", icon: <Ban size={15} /> },
  blocked: { label: "Stopped: looked like a scam", cls: "bad", icon: <ShieldX size={16} /> },
  duplicate: { label: "Not paid twice", cls: "warn", icon: <CopyX size={15} /> },
  unclear: { label: "Didn't understand", cls: "warn", icon: <CircleHelp size={15} /> },
  failed: { label: "Something went wrong", cls: "bad", icon: <X size={16} /> },
};

/** The card's audit trail: every task the agent was given (including blocked ones) and every on-chain event. */
function AgentActivity({ chainId, vault, shopName }: { chainId: number; vault: Address; shopName: (id: string) => string }) {
  const history = useQuery({
    queryKey: ["agent-history", chainId, vault],
    refetchInterval: 10_000,
    queryFn: async () => ((await (await fetch(`/api/agent/history?chainId=${chainId}&vault=${vault}`)).json()) as { entries?: HistoryEntry[] }).entries ?? [],
  });
  const usd = (v: string | boolean | undefined) => `$${money(BigInt(String(v ?? "0")))}`;
  const when = (t: number | null) => (t ? new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "…");

  function describe(e: Extract<HistoryEntry, { kind: "chain" }>): { title: string; icon: ReactNode; cls: string } | null {
    switch (e.event) {
      case "AgentPaid":
        return { title: `Paid ${usd(e.args.amount)} to ${shopName(String(e.args.shopId))}`, icon: <Check size={16} strokeWidth={2.5} />, cls: "ok" };
      case "ApprovalRequested":
        return { title: `Asked for your OK: ${usd(e.args.amount)} to ${shopName(String(e.args.shopId))}`, icon: <Hourglass size={15} />, cls: "warn" };
      case "RequestDecided":
        return { title: e.args.approved ? "You approved a payment" : "You declined a payment", icon: e.args.approved ? <Check size={16} /> : <X size={16} />, cls: e.args.approved ? "ok" : "bad" };
      case "AgentSet":
        return { title: "Limits saved", icon: <SlidersHorizontal size={15} />, cls: "" };
      case "AgentRevoked":
        return { title: "Agent stopped", icon: <Ban size={15} />, cls: "bad" };
      case "Frozen":
        return { title: e.args.frozen ? "Card paused" : "Card unpaused", icon: e.args.frozen ? <Pause size={15} /> : <Play size={15} />, cls: "" };
      case "Withdrawn":
        return { title: `Took back ${usd(e.args.amount)}`, icon: <ArrowUpFromLine size={15} />, cls: "" };
      default:
        return null;
    }
  }

  const all = (history.data ?? []).filter((e) => e.kind === "task" || describe(e) !== null);
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? all : all.slice(0, 3);
  return (
    <section className="card stack" aria-label="Activity">
      <div className="row-between">
        <h2>Activity</h2>
        <span className="fine">Latest first</span>
      </div>
      {history.isLoading ? (
        <p className="fine">Reading the card&apos;s history…</p>
      ) : all.length === 0 ? (
        <p className="empty">Nothing yet. Give your agent a task to see it here.</p>
      ) : (
        <div className="activity">
          {rows.map((e, i) => {
            if (e.kind === "task") {
              const o = OUTCOME[e.outcome] ?? OUTCOME.failed!;
              const reason = e.reason.includes(": ") ? e.reason.slice(e.reason.indexOf(": ") + 2) : e.reason;
              return (
                <div key={`t${i}`} className="activity-row audit">
                  <span className={`chip ${o.cls}`} aria-hidden="true">
                    {o.icon}
                  </span>
                  <span className="activity-text">
                    <strong>
                      {o.label} <span className="tag">{e.source === "inbox" ? "From bill link" : "Agent task"}</span>
                    </strong>
                    <span className="audit-line" title={`"${e.task}" · ${reason}`}>
                      &ldquo;{e.task}&rdquo; · {reason}
                    </span>
                  </span>
                  <span className="audit-when">
                    {when(e.at)}
                    {e.tx && (
                      <a href={`https://explorer-test.qday.info/tx/${e.tx}`} target="_blank" rel="noreferrer">
                        Proof
                      </a>
                    )}
                  </span>
                </div>
              );
            }
            const d = describe(e);
            if (!d) return null;
            return (
              <div key={`c${i}`} className="activity-row audit">
                <span className={`chip ${d.cls}`} aria-hidden="true">
                  {d.icon}
                </span>
                <span className="activity-text">
                  <strong>
                    {d.title} <span className="tag">On-chain</span>
                  </strong>
                </span>
                <span className="audit-when">
                  {when(e.at)}
                  <a href={`https://explorer-test.qday.info/tx/${e.tx}`} target="_blank" rel="noreferrer">
                    Proof
                  </a>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {all.length > 3 && (
        <button type="button" className="link-btn" style={{ alignSelf: "center" }} onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show less" : `Show all (${all.length})`}
        </button>
      )}
    </section>
  );
}

/** The card's bill link: suppliers send bills here and the agent handles them on its own. */
function BillLink({ chainId, vault }: { chainId: number; vault: Address }) {
  const link = useQuery({
    queryKey: ["bill-link", chainId, vault],
    queryFn: async () => ((await (await fetch(`/api/inbox/link?chainId=${chainId}&vault=${vault}`)).json()) as { token?: string }).token ?? null,
  });
  const [copied, setCopied] = useState(false);
  const url = link.data && typeof window !== "undefined" ? `${window.location.origin}/bill/${link.data}` : "";
  return (
    <section className="card stack" aria-label="Bill link" style={{ gap: 12 }}>
      <div>
        <h2>Bill link</h2>
        <p className="fine" style={{ marginTop: 4 }}>
          Suppliers send bills here. Your agent pays them within your limits.
        </p>
      </div>
      <div className="link-row">
        <input className="inline-input mono" readOnly value={url || "…"} aria-label="Bill link" onFocus={(e) => e.target.select()} />
        <button
          type="button"
          className="btn small"
          disabled={!url}
          onClick={() => {
            void navigator.clipboard?.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </section>
  );
}
