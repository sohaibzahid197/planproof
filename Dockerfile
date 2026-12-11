# Planproof production image: Node 24 runs the TypeScript sources natively (type stripping),
# so there is no build step. Production dependencies only, installed from the lockfile.
FROM node:24.23.0-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:24.23.0-bookworm-slim
ENV NODE_ENV=production \
    PORT=8787 \
    PLANPROOF_DB=/data/planproof.db \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY console ./console
COPY policies ./policies
RUN mkdir -p /data && chown node:node /data
# Never run as root. Secrets arrive at runtime from Secret Manager, never via the image.
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
STOPSIGNAL SIGTERM
CMD ["node", "src/cli/main.ts", "serve"]
