"use client";

import { PrivyProvider, type ConnectedWallet, type User } from "@privy-io/react-auth";
import { WagmiProvider } from "@privy-io/wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { GasHelper } from "@/components/GasHelper";
import { EnsureTillWallet } from "@/components/LoginButton";
import { defaultNetwork, networks } from "@/lib/env";
import { NetworkProvider } from "@/lib/network";
import { wagmiConfig } from "@/lib/wagmi";

/**
 * One login, one wallet. Logged in with Google or email: your Till wallet only, even if MetaMask is
 * also connected in this browser. Logged in with a wallet: that wallet only.
 */
function chooseWallet({ wallets, user }: { wallets: ConnectedWallet[]; user: User | null }) {
  if (!user) return undefined;
  if (user.google || user.email) return wallets.find((w) => w.walletClientType === "privy");
  const own = user.wallet?.address.toLowerCase();
  return wallets.find((w) => w.address.toLowerCase() === own);
}

const privyAppId = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <PrivyProvider
      appId={privyAppId}
      config={{
        loginMethods: ["google", "email", "wallet"],
        appearance: {
          theme: "#15171c",
          accentColor: "#0257FF",
          logo: "/till-logo.svg",
          landingHeader: "Log in or create an account",
          loginMessage: "Take and make payments in digital dollars. Nothing to install, no fees.",
          showWalletLoginFirst: false,
          walletChainType: "ethereum-only",
          walletList: ["metamask", "rabby_wallet", "detected_wallets"],
        },
        // People who log in with Google or email get a wallet automatically, and Till's own buttons
        // replace the wallet's pop-ups: one tap on "Pay" or "Register" is the confirmation.
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" }, showWalletUIs: false },
        defaultChain: defaultNetwork.chain,
        supportedChains: networks.map((n) => n.chain),
      }}
    >
      <QueryClientProvider client={queryClient}>
        <WagmiProvider config={wagmiConfig} setActiveWalletForWagmi={chooseWallet}>
          <NetworkProvider>
            <EnsureTillWallet />
            <GasHelper />
            {children}
          </NetworkProvider>
        </WagmiProvider>
      </QueryClientProvider>
    </PrivyProvider>
  );
}
