FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS build

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages ./packages
RUN --mount=type=cache,id=toolsuite-pnpm-store,target=/root/.local/share/pnpm/store,sharing=locked \
    corepack pnpm install --frozen-lockfile --filter web...

COPY apps/web ./apps/web
ARG INTERNAL_API_URL=http://api:4201
ARG BLOG_STUDIO_API_URL
ENV BLOG_STUDIO_API_URL=${BLOG_STUDIO_API_URL}
ENV INTERNAL_API_URL=${INTERNAL_API_URL}
# Build every workspace package the web app depends on (in dependency order),
# then the app itself, so a new shared package needs no Dockerfile change.
RUN corepack pnpm --filter "web^..." run build \
    && corepack pnpm --filter web run build

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS runtime
WORKDIR /app
COPY --from=build --chown=node:node /app /app
ENV NODE_ENV=production
USER node
EXPOSE 5173
WORKDIR /app/apps/web
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "5173"]
