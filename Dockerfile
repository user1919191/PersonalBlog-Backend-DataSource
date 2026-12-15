FROM node:20.19.5-alpine3.21 AS test

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY src ./src
COPY scripts ./scripts
COPY test ./test

RUN npm run check && npm test && touch /test-passed

FROM node:20.19.5-alpine3.21 AS runtime

WORKDIR /app

COPY package.json package-lock.json ./
COPY --from=test /test-passed /app/.test-passed
RUN npm ci --omit=dev --ignore-scripts \
    && npm cache clean --force

COPY --chown=node:node src ./src
COPY --chown=node:node scripts ./scripts

RUN mkdir -p /app/data && chown node:node /app/data

ENV NODE_ENV=production \
    SYNC_STATE_DIR=/app/data

USER node

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD ["node", "scripts/healthcheck.mjs"]

CMD ["node", "src/worker.mjs"]
