"use client";

import { usePrivy } from "@privy-io/react-auth";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { short } from "@/lib/money";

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

/** Log in with Google, email or a wallet. Logged in: who you are, your wallet address, log out. */
export function LoginButton({ label = "Log in", big = false, variant }: { label?: string; big?: boolean; variant?: "text" }) {
  const { ready, authenticated, login, logout, user } = usePrivy();
  const { address } = useAccount();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (ready) return;
    // Only the big button explains itself on its own; the small header button waits for a click.
    if (!big) return;
    const t = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(t);
  }, [ready, big]);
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
    // Never a dead grey button: say what's happening, and what to do if it takes too long.
    return (
      <span className={big ? "login-wait big" : "login-wait"}>
        <button type="button" className={`btn ${big ? "big block" : "small"}`} aria-busy="true" onClick={() => setSlow(true)}>
          {big ? label : "Log in"}
        </button>
        {slow && (
          <span className="login-hint" role="status">
            Login is still loading. Refresh the page, or try a private window (some browser extensions block it).
          </span>
        )}
      </span>
    );
  }
  if (!authenticated && variant === "text") {
    return (
      <button type="button" className="link-btn nav-signin" onClick={() => login()}>
        {label}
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
  const who = email ?? (address ? short(address) : "Account");

  return (
    <div className="account" ref={box}>
      <button type="button" className="btn small ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
        {who} ▾
      </button>
      {open && (
        <div className="account-menu" role="menu">
          {address && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void navigator.clipboard?.writeText(address);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              <span>Wallet</span>
              <span className="fine">{copied ? "Copied" : short(address)}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              // Back to the home page, except a customer in the middle of paying stays on the payment page.
              void fetch("/api/owner/session", { method: "DELETE" }).then(() => logout()).then(() => {
                if (!pathname.startsWith("/pay/")) router.push("/");
              });
            }}
          >
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
