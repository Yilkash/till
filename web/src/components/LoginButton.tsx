"use client";

import { usePrivy, useWallets, type ConnectedWallet } from "@privy-io/react-auth";
import { useSetActiveWallet } from "@privy-io/wagmi";
import { useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { short } from "@/lib/money";

const PICK = "till:wallet";

/** The wallet the person picked in the menu, if any (lower-case address). */
export function preferredWallet(): string | null {
  try {
    return localStorage.getItem(PICK);
  } catch {
    return null;
  }
}
function remember(address: string | null) {
  try {
    if (address) localStorage.setItem(PICK, address.toLowerCase());
    else localStorage.removeItem(PICK);
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
}

function walletName(w: ConnectedWallet): string {
  if (w.walletClientType === "privy") return "Till wallet";
  if (w.walletClientType === "metamask") return "MetaMask";
  if (w.walletClientType === "rabby_wallet") return "Rabby";
  return "Browser wallet";
}

/**
 * Someone who logged in with Google or email always gets a Till wallet, even if an existing wallet
 * (say MetaMask) was linked to the account earlier.
 */
export function EnsureTillWallet() {
  const { ready, authenticated, user, createWallet } = usePrivy();
  const tried = useRef(false);
  useEffect(() => {
    if (!ready || !authenticated || tried.current) return;
    const social = Boolean(user?.google || user?.email);
    const hasTill = user?.linkedAccounts.some((a) => a.type === "wallet" && "walletClientType" in a && a.walletClientType === "privy");
    if (!social || hasTill) return;
    tried.current = true;
    void createWallet().catch(() => undefined);
  }, [ready, authenticated, user, createWallet]);
  return null;
}

/** Log in with Google, email or a wallet. Logged in: who you are, which wallet is in use, switch, log out. */
export function LoginButton({ label = "Log in", big = false }: { label?: string; big?: boolean }) {
  const { ready, authenticated, login, logout, user } = usePrivy();
  const { wallets } = useWallets();
  const { setActiveWallet } = useSetActiveWallet();
  const { address } = useAccount();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!ready) {
    return (
      <button type="button" className={`btn ${big ? "big block" : "small"}`} disabled>
        …
      </button>
    );
  }
  if (!authenticated) {
    return (
      <button type="button" className={`btn ${big ? "big block" : "small"}`} onClick={() => login()}>
        {label}
      </button>
    );
  }

  const email = user?.google?.email ?? user?.email?.address;
  const who = user?.google?.name?.split(" ")[0] ?? (email ? email.split("@")[0] : address ? short(address) : "Account");
  const active = wallets.find((w) => address && w.address.toLowerCase() === address.toLowerCase());
  const usable = wallets.filter((w) => w.type === "ethereum");

  return (
    <div className="account" ref={box}>
      <button type="button" className="btn small ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
        {who}
        {active && active.walletClientType !== "privy" ? ` · ${walletName(active)}` : ""} ▾
      </button>
      {open && (
        <div className="account-menu" role="menu">
          {usable.map((w) => {
            const isActive = active?.address === w.address;
            return (
              <button
                key={w.address}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                onClick={() => {
                  if (isActive) {
                    void navigator.clipboard?.writeText(w.address);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                    return;
                  }
                  remember(w.address);
                  void setActiveWallet(w);
                  setOpen(false);
                }}
              >
                <span>
                  {isActive ? "● " : "○ "}
                  {walletName(w)}
                </span>
                <span className="fine">{isActive && copied ? "Copied" : short(w.address)}</span>
              </button>
            );
          })}
          {usable.length > 1 && <p className="fine" style={{ margin: "4px 12px 6px" }}>Shops and vaults belong to one wallet. Pick the one you use for them.</p>}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              remember(null);
              void logout();
            }}
          >
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
