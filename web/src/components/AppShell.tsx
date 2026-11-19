"use client";

import { usePrivy } from "@privy-io/react-auth";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { short } from "@/lib/money";
import { Header, NetworkBanners } from "./Header";
import { LoginButton } from "./LoginButton";

const ic = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

const NAV = [
  { href: "/", label: "Dashboard", icon: <svg {...ic}><rect x="3" y="3" width="8" height="8" rx="2" /><rect x="13" y="3" width="8" height="5" rx="2" /><rect x="13" y="10" width="8" height="11" rx="2" /><rect x="3" y="13" width="8" height="8" rx="2" /></svg> },
  { href: "/till", label: "Take a payment", icon: <svg {...ic}><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2" /></svg> },
  { href: "/dashboard", label: "Sales", icon: <svg {...ic}><path d="M4 19h16M7 15l4-4 3 3 5-6" /></svg> },
  { href: "/agents", label: "AI agent", icon: <svg {...ic}><rect x="5" y="8" width="14" height="11" rx="3" /><path d="M12 4v4M9 13h.01M15 13h.01M10 16h4" /></svg> },
  { href: "/shops", label: "My shop", icon: <svg {...ic}><path d="M4 9.5 5.5 4h13L20 9.5M4 9.5V20h16V9.5M4 9.5c0 1.4 1.1 2.5 2.7 2.5S9.3 10.9 9.3 9.5c0 1.4 1.2 2.5 2.7 2.5s2.7-1.1 2.7-2.5c0 1.4 1.1 2.5 2.6 2.5S20 10.9 20 9.5M10 20v-4h4v4" /></svg> },
];

/**
 * Logged-in shop owners get the app: a sidebar on the left (a tab bar at the bottom on phones).
 * Visitors and customers paying at a shop get the simple top bar instead.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { ready, authenticated, user, logout } = usePrivy();
  const customer = pathname.startsWith("/pay/") || pathname.startsWith("/receipt/");
  if (!ready || !authenticated || customer) {
    return (
      <>
        <Header />
        {children}
      </>
    );
  }
  const email = user?.google?.email ?? user?.email?.address;
  return (
    <div className="app">
      <Sidebar pathname={pathname} email={email} onLogout={logout} />
      <div className="app-main">
        <div className="app-mobilebar">
          <Link href="/" className="brand">
            <span className="brand-mark-t" aria-hidden="true">T</span>
            <span className="brand-name">Till<span className="brand-dot">.</span></span>
          </Link>
          <LoginButton />
        </div>
        <NetworkBanners />
        {children}
      </div>
    </div>
  );
}

export function Sidebar({ pathname, email, onLogout }: { pathname: string; email?: string; onLogout: () => Promise<void> }) {
  const { address } = useAccount();
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  return (
    <aside className="sidebar" aria-label="Till">
      <Link href="/" className="brand side-brand">
        <span className="brand-mark-t" aria-hidden="true">T</span>
        <span className="brand-name">Till<span className="brand-dot">.</span></span>
      </Link>
      <nav className="side-nav" aria-label="Main">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} aria-current={isActive(n.href) ? "page" : undefined}>
            {n.icon}
            <span>{n.label}</span>
          </Link>
        ))}
      </nav>
      <div className="side-foot">
        {address && (
          <button
            type="button"
            className="side-wallet"
            title="Copy your wallet address"
            onClick={() => {
              void navigator.clipboard?.writeText(address);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            <span>Wallet</span>
            <span className="mono">{copied ? "Copied" : short(address)}</span>
          </button>
        )}
        <div className="side-user">
          <span className="avatar" aria-hidden="true">{(email ?? "U").slice(0, 1).toUpperCase()}</span>
          <span className="side-email" title={email}>{email ?? "Your account"}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Log out"
            title="Log out"
            onClick={() => void onLogout().then(() => router.push("/"))}
          >
            <svg {...ic}><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" /></svg>
          </button>
        </div>
      </div>
    </aside>
  );
}
