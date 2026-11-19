"use client";

import { LoginButton } from "@/components/LoginButton";
import { addressUrl, tillRegistryAbi } from "@aevum-kit/aevum";
import Link from "next/link";
import { X402Link } from "@/components/X402Link";
import { useState } from "react";
import { isAddress, type Address } from "viem";
import { useAccount, useConfig } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { explain } from "@/lib/errors";
import { short } from "@/lib/money";
import { useNetwork } from "@/lib/network";
import { useShops } from "@/lib/shops";

export default function ShopsPage() {
  const { net } = useNetwork();
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;
  const { mine, refetch } = useShops();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cashier, setCashier] = useState<Record<string, string>>({});

  async function send(label: string, write: () => Promise<`0x${string}`>) {
    setBusy(label);
    setError(null);
    try {
      const hash = await write();
      await waitForTransactionReceipt(config, { hash, chainId: net.chain.id });
      refetch();
      return true;
    } catch (e) {
      setError(explain(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function register() {
    if (!address || !net.registry || !name.trim()) return;
    const ok = await send("register", () =>
      writeContract(config, { address: net.registry!, abi: tillRegistryAbi, functionName: "registerShop", args: [name.trim(), address], chainId: net.chain.id, type: "legacy" }),
    );
    if (ok) {
      setName("");
      setAdding(false);
    }
  }

  const [adding, setAdding] = useState(false);
  const showForm = mine.length === 0 || adding;

  if (!isConnected) {
    return (
      <main className="shell">
        <section className="card stack setup-card">
          <h1>Set up your shop</h1>
          <p className="lede">Log in to create your shop. It takes a minute.</p>
          <LoginButton big label="Log in to start" />
        </section>
      </main>
    );
  }

  const form = (
    <section className="card stack" style={{ maxWidth: 560 }} aria-label="Create a shop">
      <label className="field">
        <span>Shop name</span>
        <input
          value={name}
          maxLength={60}
          placeholder="e.g. Ada's Bakery"
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && name.trim() && void register()}
        />
      </label>
      <p className="fine">Customers see this name when they pay. Payments go straight to your Till wallet{address ? ` (${short(address)})` : ""}.</p>
      <div className="row" style={{ gap: 10 }}>
        <button type="button" className="btn" disabled={!onChain || !name.trim() || Boolean(busy)} onClick={register}>
          {busy === "register" ? "Creating…" : "Create shop"}
        </button>
        {mine.length > 0 && (
          <button type="button" className="btn ghost" onClick={() => setAdding(false)}>
            Cancel
          </button>
        )}
      </div>
    </section>
  );

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <h1>{mine.length === 0 ? "Set up your shop" : "My shop"}</h1>
          <p className="lede">{mine.length === 0 ? "Give it a name and you can start taking payments." : "Payments can only go to your account, never to an address someone types in."}</p>
        </div>
        {mine.length > 0 && !adding && (
          <button type="button" className="btn ghost small" onClick={() => setAdding(true)}>
            Add a shop
          </button>
        )}
      </div>

      {showForm && form}

      {mine.length > 0 && (
        <section className="card stack" aria-label="Your shops">
          {mine.map((s) => (
            <div key={s.id.toString()} className="shop-item">
              <div className="activity-row" style={{ padding: "4px 0" }}>
                <span className="avatar" aria-hidden="true">{s.name.slice(0, 1).toUpperCase()}</span>
                <span className="activity-text">
                  <strong>{s.name}</strong>
                  <span>
                    {s.active ? "Taking payments" : "Paused"} · money goes to{" "}
                    {net.hasExplorer ? (
                      <a href={addressUrl(s.payout)} target="_blank" rel="noreferrer">
                        {short(s.payout)}
                      </a>
                    ) : (
                      short(s.payout)
                    )}
                    {s.owned ? "" : " · you're a cashier"}
                  </span>
                </span>
                <Link className="btn small" href="/till" onClick={() => localStorage.setItem("till:shop", s.id.toString())}>
                  Checkout
                </Link>
              </div>
              <X402Link
                path={`/api/x402/shops/${s.id}?amount=1.00&note=order`}
                hint="Any AI agent can buy from this shop over x402. Change amount and note; the agent signs with its own wallet (no gas) and the sale shows in your Sales with a receipt."
              />
              {s.owned && (
                <details className="more">
                  <summary>Settings</summary>
                  <div className="stack" style={{ gap: 14 }}>
                    <div className="row-between">
                      <span className="fine">{s.active ? "Pause the shop to stop new payments." : "The shop is paused."}</span>
                      <button
                        type="button"
                        className="btn small ghost"
                        disabled={Boolean(busy)}
                        onClick={() =>
                          send(`active-${s.id}`, () =>
                            writeContract(config, { address: net.registry!, abi: tillRegistryAbi, functionName: "setActive", args: [s.id, !s.active], chainId: net.chain.id, type: "legacy" }),
                          )
                        }
                      >
                        {busy === `active-${s.id}` ? "Saving…" : s.active ? "Pause shop" : "Reopen shop"}
                      </button>
                    </div>
                    <label className="field">
                      <span>
                        Add a cashier <span className="hint">(their Till wallet address)</span>
                      </span>
                      <span className="row" style={{ gap: 8 }}>
                        <input
                          className="inline-input mono"
                          placeholder="0x…"
                          value={cashier[s.id.toString()] ?? ""}
                          onChange={(e) => setCashier({ ...cashier, [s.id.toString()]: e.target.value })}
                        />
                        <button
                          type="button"
                          className="btn small ghost"
                          disabled={Boolean(busy) || !isAddress(cashier[s.id.toString()] ?? "")}
                          onClick={async () => {
                            const who = cashier[s.id.toString()] as Address;
                            const ok = await send(`op-${s.id}`, () =>
                              writeContract(config, { address: net.registry!, abi: tillRegistryAbi, functionName: "setOperator", args: [s.id, who, true], chainId: net.chain.id, type: "legacy" }),
                            );
                            if (ok) setCashier({ ...cashier, [s.id.toString()]: "" });
                          }}
                        >
                          {busy === `op-${s.id}` ? "Adding…" : "Add"}
                        </button>
                      </span>
                    </label>
                  </div>
                </details>
              )}
            </div>
          ))}
        </section>
      )}

      {error && (
        <div className="notice bad" role="alert">
          <strong>That didn&apos;t work</strong>
          <span>{error}</span>
        </div>
      )}
    </main>
  );
}
