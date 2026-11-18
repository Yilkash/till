"use client";

import { PrivyProvider } from "@privy-io/react-auth";
import { WagmiProvider } from "@privy-io/wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { GasHelper } from "@/components/GasHelper";
import { defaultNetwork, networks } from "@/lib/env";
import { NetworkProvider } from "@/lib/network";
import { wagmiConfig } from "@/lib/wagmi";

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
        <WagmiProvider config={wagmiConfig}>
          <NetworkProvider>
            <GasHelper />
            {children}
          </NetworkProvider>
        </WagmiProvider>
      </QueryClientProvider>
    </PrivyProvider>
  );
}
