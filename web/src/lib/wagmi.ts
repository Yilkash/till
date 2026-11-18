import { createConfig } from "@privy-io/wagmi";
import type { Chain } from "viem";
import { http, type Transport } from "wagmi";
import { networks } from "./env";

// Privy supplies the wallets: an embedded wallet for people who log in with Google or email,
// and MetaMask or another browser wallet for people who already have one.
const chains = networks.map((n) => n.chain) as [Chain, ...Chain[]];

export const wagmiConfig = createConfig({
  chains,
  transports: Object.fromEntries(chains.map((c) => [c.id, http()])) as Record<number, Transport>,
  ssr: true,
});
