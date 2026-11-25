FROM node:22.22.0-bookworm-slim AS dependencies

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/backend/package.json ./packages/backend/package.json
RUN pnpm install --filter hs-sf-backend... --frozen-lockfile --prod

FROM node:22.22.0-bookworm-slim AS runtime

ENV NODE_ENV=production
RUN apt-get update \
    && apt-get install -y --no-install-recommends default-mysql-client \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=dependencies /app/packages/backend/node_modules ./packages/backend/node_modules
COPY package.json pnpm-workspace.yaml ./
COPY --chown=node:node packages/backend/package.json ./packages/backend/package.json
COPY --chown=node:node packages/backend/src ./packages/backend/src
COPY --chown=node:node packages/backend/scripts ./packages/backend/scripts
COPY --chown=node:node packages/backend/orthanc/orthanc.production.json ./packages/backend/orthanc/orthanc.production.json

RUN mkdir -p packages/backend/uploads packages/backend/orthanc/bin/Configuration \
    && chown -R node:node packages/backend/uploads packages/backend/orthanc

USER node
WORKDIR /app/packages/backend
EXPOSE 3001 2575 11112

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/healthz').then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))"

CMD ["sh", "-c", "node scripts/migratePacs.js && node scripts/renderOrthancConfig.js && exec node src/index.js"]
