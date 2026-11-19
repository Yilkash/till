"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { useAccount } from "wagmi";
import { networks } from "@/lib/env";
import { LoginButton } from "./LoginButton";
import { useNetwork } from "@/lib/network";

// Logged out: a short tour of the home page. Logged in: the app.
const tour = [
  { href: "/#how", label: "How it works" },
  { href: "/#ai", label: "AI agents" },
  { href: "/#safety", label: "Safety" },
];
const links = [
  { href: "/", label: "Dashboard" },
  { href: "/till", label: "Checkout" },
  { href: "/dashboard", label: "Sales" },
  { href: "/agents", label: "AI agent" },
  { href: "/shops", label: "My shop" },
];

export function Header() {
  const pathname = usePathname();
  // The menu is for shop owners: it only appears once you are logged in.
  const { authenticated } = usePrivy();
  const { isConnected, chainId } = useAccount();
  const { net, select, switchingTo, switchError } = useNetwork();
  const wrongNetwork = isConnected && chainId !== net.chain.id && !switchingTo;
  // A customer paying at a shop sees only the brand: no shop menu, no network picker.
  const customer = pathname.startsWith("/pay/") || pathname.startsWith("/receipt/") || pathname.startsWith("/bill/");
  if (customer) {
    return (
      <header className="topbar">
        <div className="shell">
          <span className="brand">
            <span className="brand-mark-t" aria-hidden="true">T</span>
            <span className="brand-name">Till<span className="brand-dot">.</span></span>
          </span>
          {/* Shop staff open receipts to refund, so they can connect here. */}
          {pathname.startsWith("/receipt/") && (
            <div className="topbar-end">
              <LoginButton />
            </div>
          )}
        </div>
      </header>
    );
  }

  return (
    <>
      <header className="topbar">
        <div className="shell">
          <Link href="/" className="brand">
            <span className="brand-mark-t" aria-hidden="true">T</span>
            <span className="brand-name">Till<span className="brand-dot">.</span></span>
          </Link>
          {!authenticated && (
            <nav className="nav pill" aria-label="About Till">
              {tour.map((l) => (
                <a key={l.href} href={l.href}>
                  {l.label}
                </a>
              ))}
            </nav>
          )}
          {authenticated && (
          <nav className="nav pill" aria-label="Main">
            {links.map((l) => {
              const active = l.href === "/" ? pathname === "/" : pathname.startsWith(l.href);
              return (
                <Link key={l.href} href={l.href} aria-current={active ? "page" : undefined}>
                  {l.label}
                </Link>
              );
            })}
          </nav>
          )}
          <div className="topbar-end">
            {networks.length > 1 && (
              <div className="net-switch" role="radiogroup" aria-label="Network">
                {networks.map((n) => (
                  <button
                    key={n.key}
                    type="button"
                    role="radio"
                    aria-checked={n.key === net.key}
                    disabled={Boolean(switchingTo)}
                    title={`${n.chain.name} · chain ${n.chain.id}`}
                    onClick={() => select(n.key)}
                  >
                    <span className={`net-dot ${n.key}`} aria-hidden="true" />
                    {n.label}
                  </button>
                ))}
              </div>
            )}
            {authenticated ? (
              <LoginButton />
            ) : (
              <>
                <LoginButton variant="text" label="Sign in" />
                <LoginButton label="Get started" />
              </>
            )}
          </div>
        </div>
      </header>
      <NetworkBanners />
    </>
  );
}

/** Network notices (switching, wrong network). Shown under the top bar, or at the top of the app area. */
export function NetworkBanners() {
  const { isConnected, chainId } = useAccount();
  const { net, select, switchingTo, switchError } = useNetwork();
  const wrongNetwork = isConnected && chainId !== net.chain.id && !switchingTo;
  return (
    <>
      {switchingTo && (
        <div className="banner info" role="status">
          <div className="shell">
            <span>
              Switching to <strong>{switchingTo.chain.name}</strong>. If you use MetaMask, confirm it there.
            </span>
          </div>
        </div>
      )}
      {switchError && !switchingTo && (
        <div className="banner" role="alert">
          <div className="shell">
            <span>{switchError}</span>
          </div>
        </div>
      )}
      {wrongNetwork && (
        <div className="banner" role="alert">
          <div className="shell">
            <span>
              Your wallet is on a different network. Till uses <strong>{net.chain.name} ({net.chain.id})</strong>.
            </span>
            <button type="button" className="btn warn small" onClick={() => select(net.key)}>
              Switch network
            </button>
          </div>
        </div>
      )}
    </>
  );
}
