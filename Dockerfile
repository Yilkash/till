# Till web app. Railway (and any Docker host) builds this file. Run ONE instance with a persistent
# volume at /data: SQLite and the relayer's nonce manager are single-host by design (see README).
FROM node:22-bookworm-slim

RUN corepack enable
WORKDIR /app

# Install dependencies first, so code changes don't reinstall them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/aevum/package.json packages/aevum/
COPY web/package.json web/
COPY examples/package.json examples/
RUN pnpm install --frozen-lockfile --filter web...

COPY packages/aevum packages/aevum
COPY web web

# Next.js bakes NEXT_PUBLIC_* settings into the browser bundle at build time, so they must be build
# args. They are public by design (contract addresses, the Privy app ID). Never pass secrets here.
ARG NEXT_PUBLIC_NETWORKS
ARG NEXT_PUBLIC_TILL_AEVUM
ARG NEXT_PUBLIC_REGISTRY_AEVUM
ARG NEXT_PUBLIC_VAULT_FACTORY_AEVUM
ARG NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM
ARG NEXT_PUBLIC_PRIVY_APP_ID
ARG NEXT_PUBLIC_WC_PROJECT_ID
ARG NEXT_PUBLIC_REPO_URL
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter web build

ENV NODE_ENV=production \
    TILL_DB_FILE=/data/till.sqlite \
    AGENT_LOG_FILE=/data/agent-log.jsonl
# Next.js listens on $PORT (Railway sets it); 3070 when run elsewhere.
ENV PORT=3070
EXPOSE 3070
CMD ["pnpm", "--filter", "web", "start", "-H", "0.0.0.0"]
