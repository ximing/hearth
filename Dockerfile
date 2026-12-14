FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN npm install -g pnpm@10.22.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
COPY apps/mobile/package.json apps/mobile/
COPY apps/server/package.json apps/server/

FROM base AS build
RUN pnpm --filter @hearth/server install --frozen-lockfile
COPY apps/server/tsconfig.json apps/server/
COPY apps/server/src apps/server/src
RUN pnpm --filter @hearth/server build

FROM base AS prod
RUN pnpm --filter @hearth/server install --prod --frozen-lockfile

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=13210
COPY --from=prod /app/node_modules ./node_modules
COPY --from=prod /app/apps/server ./apps/server
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY deploy/health.cjs ./
USER node
EXPOSE 13210
HEALTHCHECK --interval=25s --start-period=25s --timeout=8s --retries=3 CMD ["node","health.cjs"]
CMD ["node","apps/server/dist/index.js"]
