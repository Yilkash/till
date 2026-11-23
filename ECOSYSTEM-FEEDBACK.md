# Feedback for QDay: building on Aevum testnet

What we ran into while building Till (17 Nov 2026 onward), in the hope it helps the next builders. It covers the good parts too.

## What worked well

- **tUSD8 supports EIP-3009 and EIP-2612.** This made gas-free customer payments (`receiveWithAuthorization`) and one-transaction card setup (`permit`) easy. It's the best part of the stack.
- **The starter kit's relayer example** was a solid base for gas-free payments.
- **Fast answers in Discord.** The team (PQA-Morris) clarified the bundler, session keys, x402 and ERC-8004 within a day.

## Things that slowed us down

| Issue | What we saw | What helped / suggestion |
|---|---|---|
| **`eth_getLogs` is limited to 1,000 blocks** | Reading a shop's sales history needs many paged calls | We page in 1,000-block windows from the deploy block. Suggestion: document this prominently, or raise the limit. |
| **Shanghai EVM** | Our metadata check falsely flagged a Cancun opcode (BLOBBASEFEE) inside the CBOR metadata bytes | Build with `cbor_metadata = false` and `bytecode_hash = "none"`, and check bytecode for Cancun opcodes. Suggestion: add a note on this to the starter kit. |
| **Account-abstraction contracts are deployed but unusable** | EntryPoint v0.7, ZeroDev Kernel v3.1 (factory and staker), a budget-policy module and several paymasters are on-chain, but there's no public bundler | We followed the team's advice: plain wallets + EIP-3009 + our own spending-limit contract. Suggestion: say in the guide that these exist but aren't open, so builders don't spend time on them. |
| **The ERC-8004 registry on-chain isn't for builders** | An IdentityRegistry with ~1,700 agents exists, but the team said it's internal and no registry is officially provided | We deployed our own ERC-8004 identity registry (`TillAgentRegistry`). Suggestion: update the guide, which lists ERC-8004 as evidence (the team said they'd clarify). |
| **Faucet access** | The web faucet asks for mainnet ETH/USDC, which many builders (including us) don't have | The Discord `/faucet` command worked (1 tQDAY + 5 tUSD8). Suggestion: link it from the guide, and offer a bigger tUSD8 drip for demos where judges pay with fresh wallets. |
| **Explorer contract verification** | Source verification was unavailable while we built | We list addresses with the source commit instead. |

## Small wishes

- A **public tUSD8 drip for judges**, so a demo where "a new user pays with Google login" doesn't depend on the builder's own balance.
- A **list of known contracts on Aevum** (tUSD8, EntryPoint, registries) with their status: open to builders, or internal.
