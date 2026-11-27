# Third-party notices

Till is MIT licensed (see [LICENSE](LICENSE)) and builds on QDay's [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT, © 2026 PQA Labs) along with the open-source projects below.
None of their code is copied into this repository: the Solidity libraries are git submodules that keep
their own LICENSE files, and the JavaScript packages are installed from npm.

## Solidity libraries (`contracts/lib`, git submodules)

| Project | Version | License | Source |
|---|---|---|---|
| forge-std | v1.9.6 | MIT or Apache-2.0 | https://github.com/foundry-rs/forge-std |
| OpenZeppelin Contracts | v5.1.0 | MIT | https://github.com/OpenZeppelin/openzeppelin-contracts |

## JavaScript packages (direct dependencies)

| Package | Version | License | Used in |
|---|---|---|---|
| next | 16.4.6 | MIT | web |
| react, react-dom | 19.2.0 | MIT | web |
| @privy-io/react-auth | 3.52.0 | Apache-2.0 | web |
| @privy-io/wagmi | 4.0.20 | Apache-2.0 | web |
| wagmi | 2.19.5 | MIT | web |
| @tanstack/react-query | 5.90.2 | MIT | web |
| viem | 2.57.12 | MIT | web, examples, packages/aevum |
| @anthropic-ai/sdk | 1.5.0 | Apache-2.0 | web |
| zod | 4.6.7 | MIT | web |
| lucide-react | 1.67.0 | ISC | web |
| qrcode | 1.5.4 | MIT | web |
| @solana/kit | 3.0.3 | MIT | web (Privy peer) |
| @solana-program/memo, system, token | 0.8.0 / 0.8.1 / 0.6.0 | Apache-2.0 | web (Privy peer) |
| tsx | 4.23.15 | MIT | web, examples (dev) |
| typescript | 5.9.3 | Apache-2.0 | all (dev) |

Their own dependencies carry their own licenses. To list them all, run `pnpm licenses list` in the repo root.
