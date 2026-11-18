"use client";

import { PrivyProvider, type ConnectedWallet, type User } from "@privy-io/react-auth";
import { WagmiProvider } from "@privy-io/wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { GasHelper } from "@/components/GasHelper";
import { EnsureTillWallet, preferredWallet } from "@/components/LoginButton";
import { defaultNetwork, networks } from "@/lib/env";
import { NetworkProvider } from "@/lib/network";
import { wagmiConfig } from "@/lib/wagmi";

/**
 * Which wallet the app uses. Someone who logged in with Google or email uses their Till wallet,
 * even if MetaMask is also connected in this browser, unless they picked another one in the menu.
 * Someone who logged in with a wallet uses that wallet.
 */
function chooseWallet({ wallets, user }: { wallets: ConnectedWallet[]; user: User | null }) {
  const picked = preferredWallet();
  const chosen = picked && wallets.find((w) => w.address.toLowerCase() === picked);
  if (chosen) return chosen;
  const social = Boolean(user?.google || user?.email);
  const till = wallets.find((w) => w.walletClientType === "privy");
  return (social && till) || wallets[0];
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
          theme: "dark",
          accentColor: "#0257FF",
          landingHeader: "Log in to Till",
          showWalletLoginFirst: false,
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
