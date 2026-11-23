"use client";

import { usePrivy } from "@privy-io/react-auth";
import { ChartLine, Copy, LayoutDashboard, LogOut, ScanLine, Sparkles, Store } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { short } from "@/lib/money";
import { Header, NetworkBanners } from "./Header";
import { LoginButton } from "./LoginButton";


const NAV = [
  { href: "/", label: "Dashboard", icon: <LayoutDashboard size={19} strokeWidth={1.8} aria-hidden /> },
  { href: "/till", label: "Checkout", icon: <ScanLine size={19} strokeWidth={1.8} aria-hidden /> },
  { href: "/dashboard", label: "Sales", icon: <ChartLine size={19} strokeWidth={1.8} aria-hidden /> },
  { href: "/agents", label: "AI agent", icon: <Sparkles size={19} strokeWidth={1.8} aria-hidden /> },
  { href: "/shops", label: "My shop", icon: <Store size={19} strokeWidth={1.8} aria-hidden /> },
];

/**
 * Logged-in shop owners get the app: a sidebar on the left (a tab bar at the bottom on phones).
 * Visitors and customers paying at a shop get the simple top bar instead.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { ready, authenticated, user, logout } = usePrivy();
  const customer = pathname.startsWith("/pay/") || pathname.startsWith("/receipt/") || pathname.startsWith("/bill/");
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
      <Sidebar pathname={pathname} email={email} onLogout={async () => { await fetch("/api/owner/session", { method: "DELETE" }); await logout(); }} />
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
            <Copy size={14} aria-hidden />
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
            <LogOut size={18} strokeWidth={1.8} aria-hidden />
          </button>
        </div>
      </div>
    </aside>
  );
}
