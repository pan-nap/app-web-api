FROM node:22.22.0-bookworm-slim AS build

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/backend/package.json ./packages/backend/package.json
COPY packages/emr/package.json ./packages/emr/package.json
COPY packages/web/package.json ./packages/web/package.json
RUN pnpm install --filter hs-sf-web... --frozen-lockfile

COPY packages/emr ./packages/emr
COPY packages/web ./packages/web
# Keep vue-tsc as a separate CI gate; this stage produces the deployable Vite bundle.
RUN pnpm --filter hs-sf-web build-only

FROM nginx:1.30.4-alpine AS runtime

COPY packages/web/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/packages/web/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
