# syntax=docker/dockerfile:1

# ---- Stage 1: install production dependencies -------------------------------
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

# ---- Stage 2: slim runtime image --------------------------------------------
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
# App configuration (override at deploy time)
ENV PORT=3000 \
    REDIS_URL=redis://redis:6379 \
    CACHE_TTL_SECONDS=60 \
    SLOW_OP_DELAY_MS=500

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

# Run as the unprivileged 'node' user that ships with the official image
USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
