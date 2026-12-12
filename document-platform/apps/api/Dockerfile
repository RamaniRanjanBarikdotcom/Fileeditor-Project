FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS build

WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      openssl \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/blog-studio-api/package.json apps/blog-studio-api/package.json
COPY packages ./packages
RUN --mount=type=cache,id=toolsuite-pnpm-store,target=/root/.local/share/pnpm/store,sharing=locked \
    corepack pnpm install --frozen-lockfile --filter @docconv/blog-studio-api...

COPY apps/api ./apps/api
RUN corepack pnpm db:generate \
    && corepack pnpm --filter @docconv/api... run build

COPY apps/blog-studio-api/main.cjs apps/blog-studio-api/main.cjs

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS runtime-base
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable
ENV COREPACK_HOME=/opt/corepack
COPY --from=build /root/.cache/node/corepack /opt/corepack
COPY --from=build --chown=node:node /app /app
USER node

FROM runtime-base AS blog-runtime
EXPOSE 4203
CMD ["node", "apps/blog-studio-api/main.cjs"]

FROM runtime-base AS api-runtime
EXPOSE 4201
CMD ["node", "apps/api/dist/main.js"]
