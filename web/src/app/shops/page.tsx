"use client";

import { LoginButton } from "@/components/LoginButton";
import { addressUrl, tillRegistryAbi } from "@aevum-kit/aevum";
import Link from "next/link";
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
  const preview = name.trim() || "Your shop";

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
    <section className={`card setup-card${mine.length ? "" : " first"}`} aria-label="Create a shop">
      <div className="setup-grid">
        <div className="stack">
          <div>
            <h1 style={{ fontSize: mine.length ? 26 : undefined }}>{mine.length ? "Add another shop" : "Name your shop"}</h1>
            <p className="lede">This is the name customers see when they pay you.</p>
          </div>
          <label className="field">
            <span>Shop name</span>
            <input
              value={name}
              maxLength={60}
              placeholder="Ada's Bakery"
              autoFocus
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && name.trim() && void register()}
            />
          </label>
          <button type="button" className="btn big block" disabled={!onChain || !name.trim() || Boolean(busy)} onClick={register}>
            {busy === "register" ? "Creating your shop…" : "Create shop"}
          </button>
          <p className="fine">
            Payments go straight to your Till wallet{address ? ` (${short(address)})` : ""}. Nobody else can change where your money goes.
          </p>
          {mine.length > 0 && (
            <button type="button" className="link-btn" onClick={() => setAdding(false)}>
              Cancel
            </button>
          )}
        </div>

        <div className="setup-preview" aria-hidden="true">
          <p className="fine">What customers see</p>
          <div className="mini-pay">
            <span className="shop-avatar">{preview.slice(0, 1).toUpperCase()}</span>
            <span className="fine">You&apos;re paying</span>
            <strong>{preview}</strong>
            <span className="mini-amount">$12.50</span>
            <span className="mini-btn">Pay $12.50</span>
          </div>
        </div>
      </div>
    </section>
  );

  return (
    <main className="shell">
      {mine.length > 0 && (
        <div className="page-head">
          <div>
            <h1>{mine.length === 1 ? "Your shop" : "Your shops"}</h1>
            <p className="lede">Payments can only go to your account, never to an address someone types in.</p>
          </div>
          {!adding && (
            <button type="button" className="btn ghost" onClick={() => setAdding(true)}>
              + Add another shop
            </button>
          )}
        </div>
      )}

      {showForm && form}

      {mine.length > 0 && (
        <div className="shop-cards">
          {mine.map((s) => (
            <section key={s.id.toString()} className="card shop-card" aria-label={s.name}>
              <div className="shop-card-top">
                <span className="shop-avatar">{s.name.slice(0, 1).toUpperCase()}</span>
                <div style={{ minWidth: 0 }}>
                  <h2 className="shop-card-name">{s.name}</h2>
                  <span className={`status-pill ${s.active ? "good" : "warn"}`}>{s.active ? "Open" : "Paused"}</span>
                </div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <Link className="btn" href="/till" onClick={() => localStorage.setItem("till:shop", s.id.toString())}>
                  Take a payment
                </Link>
                <Link className="btn ghost" href="/dashboard" onClick={() => localStorage.setItem("till:shop", s.id.toString())}>
                  Sales
                </Link>
              </div>
              <p className="fine">
                Money goes to{" "}
                {net.hasExplorer ? (
                  <a href={addressUrl(s.payout)} target="_blank" rel="noreferrer">
                    {short(s.payout)}
                  </a>
                ) : (
                  short(s.payout)
                )}
                {s.owned ? " · you own this shop" : " · you're a cashier here"}
              </p>
              {s.owned && (
                <details className="more">
                  <summary>Settings</summary>
                  <div className="stack" style={{ gap: 12 }}>
                    <div className="row-between">
                      <span>{s.active ? "Taking payments" : "Not taking payments"}</span>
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
                        Add a cashier <span className="hint">(their Till wallet address, so they can take payments for you)</span>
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
            </section>
          ))}
        </div>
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
